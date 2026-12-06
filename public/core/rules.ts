// The map's pure layout, colour, visibility, and picking rules, kept free of the scene, the DOM,
// and the mutable world so they can be tested under node. The state wraps these with its own data.

import { AncestorFolders } from "./filter.js";

// Blends two hex colours, t from 0 for the first to 1 for the second. A wire takes the answer to step back.
export function MixHex(firstHex: string, secondHex: string, t: number): string
{
  const Parse = (hex: string): [number, number, number] =>
  {
    const value = Number.parseInt(hex.startsWith("#") ? hex.slice(1) : hex, 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  };
  const [firstRed, firstGreen, firstBlue] = Parse(firstHex);
  const [secondRed, secondGreen, secondBlue] = Parse(secondHex);
  const Channel = (low: number, high: number): string => Math.round(low + (high - low) * t).toString(16).padStart(2, "0");
  return "#" + Channel(firstRed, secondRed) + Channel(firstGreen, secondGreen) + Channel(firstBlue, secondBlue);
}

// A cool-to-warm ramp by line count, so the big files stand out.
export function SizeColor(lines: number): string
{
  return MixHex("#24476b", "#f0b03e", Math.min(1, Math.sqrt(Math.max(0, lines) / 500)));
}

interface IVectorLike
{
  x: number
  y: number
  z: number
}

export function FolderOf(path: string): string
{
  const cut = path.lastIndexOf("/");
  return cut < 0 ? "" : path.slice(0, cut);
}

export function LabelFor(layer: string): string
{
  return layer.replace(/[-_]+/g, " ");
}

const FOLDER_HUES = ["#58a6ff", "#d2a8ff", "#ffa657", "#56d4dd", "#e3b341", "#f778ba", "#7ee787", "#ff7b72"];

// A steady colour for the folder a path lives in, so neighbours read as one set.
export function FolderColor(path: string): string
{
  const folder = FolderOf(path);
  let hash = 0;
  for (const character of folder)
  {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return FOLDER_HUES[hash % FOLDER_HUES.length];
}

export function LayerRank(layer: string, shownLayers: readonly string[]): number
{
  return shownLayers.indexOf(layer);
}

interface IVisibilityState
{
  shownFiles: ReadonlySet<string>
  hiddenFiles: ReadonlySet<string>
  hiddenFolders: ReadonlySet<string>
  extrasShown: boolean
  hiddenByExtras: (folder: string) => boolean
}

export function IsFileVisible(path: string, state: IVisibilityState): boolean
{
  // A file's own eye wins over its folder, so any file can be brought back.
  if (state.shownFiles.has(path))
  {
    return true;
  }
  if (state.hiddenFiles.has(path))
  {
    return false;
  }
  // Loose top-level files (readme, package files) count as extras.
  if (!state.extrasShown && !path.includes("/"))
  {
    return false;
  }
  // Every folder above the file, and the root itself, must be open.
  for (const directory of [...AncestorFolders(path), ""])
  {
    if (state.hiddenFolders.has(directory) || state.hiddenByExtras(directory))
    {
      return false;
    }
  }
  return true;
}

export function NodeMatchesFilters(filePaths: readonly string[], matches: (path: string) => boolean): boolean
{
  return filePaths.some(matches);
}

export function RayBox(origin: IVectorLike, direction: IVectorLike, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): number | null
{
  let near = -Infinity, far = Infinity;
  const Slab = (originAxis: number, directionAxis: number, low: number, high: number): boolean =>
  {
    if (Math.abs(directionAxis) < 1e-9)
    {
      return originAxis >= low && originAxis <= high;
    }
    let nearT = (low - originAxis) / directionAxis, farT = (high - originAxis) / directionAxis;
    if (nearT > farT)
    {
      const swap = nearT;
      nearT = farT;
      farT = swap;
    }
    near = Math.max(near, nearT);
    far = Math.min(far, farT);
    return far >= near;
  };
  if (!Slab(origin.x, direction.x, minX, maxX) || !Slab(origin.y, direction.y, minY, maxY) || !Slab(origin.z, direction.z, minZ, maxZ))
  {
    return null;
  }
  return far < 0 ? null : near;
}

export interface IDesignTraceHop
{
  op: string
  // The steps of this operation whose files include one the data entry holds; empty when none can be matched.
  steps: string[]
}

interface IDesignTrace
{
  comesFrom: IDesignTraceHop[]
  goesTo: IDesignTraceHop[]
}

// Where a data entry comes from and where it goes: the operations that write it and those that read it,
// each with the step text that touches the entry's own files, so the sheet can say what happens to it there.
export function DesignTrace(
  data: Record<string, { files?: readonly string[] }>,
  operations: Record<string, { reads: readonly string[]; writes: readonly string[]; steps: readonly { text: string; files: readonly string[] }[] }>,
  name: string): IDesignTrace
{
  const held = new Set(data[name]?.files ?? []);
  const Hop = (operation: string): IDesignTraceHop =>
    ({ op: operation, steps: operations[operation]!.steps.filter((step) => step.files.some((path) => held.has(path))).map((step) => step.text) });
  const names = Object.keys(operations);
  return {
    comesFrom: names.filter((operation) => operations[operation]!.writes.includes(name)).map(Hop),
    goesTo: names.filter((operation) => operations[operation]!.reads.includes(name)).map(Hop),
  };
}

export interface IDesignFilterView
{
  filtering: boolean
  operations: Set<string>
  data: Set<string>
  totalOperations: number
  totalData: number
}

// What stays of the design under the outliner's filters: an operation stays when one of its files is still
// drawn, and data stays when a remaining operation reads or writes it. With no filter on, everything stays.
export function DesignFilterView(
  data: Record<string, unknown>,
  operations: Record<string, { files: readonly string[]; reads: readonly string[]; writes: readonly string[]; steps?: readonly { files: readonly string[] }[] }>,
  filtering: boolean,
  drawn: (path: string) => boolean): IDesignFilterView
{
  const names = Object.keys(operations);
  const dataNames = Object.keys(data);
  const view: IDesignFilterView = { filtering, operations: new Set(), data: new Set(), totalOperations: names.length, totalData: dataNames.length };
  if (!filtering)
  {
    for (const name of names)
    {
      view.operations.add(name);
    }
    for (const name of dataNames)
    {
      view.data.add(name);
    }
    return view;
  }
  for (const name of names)
  {
    const operation = operations[name]!;
    if ([...operation.files, ...(operation.steps ?? []).flatMap((step) => step.files)].some(drawn))
    {
      view.operations.add(name);
      for (const item of [...operation.reads, ...operation.writes])
      {
        if (item in data)
        {
          view.data.add(item);
        }
      }
    }
  }
  return view;
}

// Where the camera should aim to hold several points at once: the middle of their box, and a distance far
// enough that the widest side fits the narrower of the screen's two directions.
export function DesignFraming(points: readonly { x: number; y: number; z: number }[], fov: number, aspect: number, minRadius: number): { center: { x: number; y: number; z: number }; radius: number } | null
{
  if (points.length === 0)
  {
    return null;
  }
  const low = { x: Infinity, y: Infinity, z: Infinity }, high = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const point of points)
  {
    low.x = Math.min(low.x, point.x);
    high.x = Math.max(high.x, point.x);
    low.y = Math.min(low.y, point.y);
    high.y = Math.max(high.y, point.y);
    low.z = Math.min(low.z, point.z);
    high.z = Math.max(high.z, point.z);
  }
  const center = { x: (low.x + high.x) / 2, y: (low.y + high.y) / 2, z: (low.z + high.z) / 2 };
  const half = Math.hypot(high.x - low.x, high.y - low.y, high.z - low.z) / 2 + 1.5;
  const reach = Math.tan(fov / 2) * Math.min(1, aspect);
  return { center, radius: Math.max(minRadius, half / Math.max(reach, 0.1)) };
}
export function GaugeNames(names: readonly string[], only: ReadonlySet<string> | readonly string[] | null): string[]
{
  if (only === null)
  {
    return [...names];
  }
  const keep = new Set(only);
  return names.filter((name) => keep.has(name));
}
