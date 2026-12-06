// The map's pure layout, colour, visibility, and picking rules, kept free of the scene, the DOM,
// and the mutable world so they can be tested under node. The state wraps these with its own data.

import { ancestorFolders } from "./filter.js";

// Blends two hex colours, t from 0 for the first to 1 for the second. A wire takes the answer to step back.
export function mixHex(a: string, b: string, t: number): string
{
  const parse = (hex: string): [number, number, number] =>
  {
    const n = Number.parseInt(hex.startsWith("#") ? hex.slice(1) : hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const channel = (low: number, high: number) => Math.round(low + (high - low) * t).toString(16).padStart(2, "0");
  return "#" + channel(ar, br) + channel(ag, bg) + channel(ab, bb);
}

// A cool-to-warm ramp by line count, so the big files stand out.
export function sizeColor(lines: number): string
{
  return mixHex("#24476b", "#f0b03e", Math.min(1, Math.sqrt(Math.max(0, lines) / 500)));
}

interface IVectorLike
{
  x: number
  y: number
  z: number
}

export function folderOf(path: string): string
{
  const cut = path.lastIndexOf("/");
  return cut < 0 ? "" : path.slice(0, cut);
}

export function labelFor(layer: string): string
{
  return layer.replace(/[-_]+/g, " ");
}

const FOLDER_HUES = ["#58a6ff", "#d2a8ff", "#ffa657", "#56d4dd", "#e3b341", "#f778ba", "#7ee787", "#ff7b72"];

// A steady colour for the folder a path lives in, so neighbours read as one set.
export function folderColor(path: string): string
{
  const folder = folderOf(path);
  let hash = 0;
  for (const ch of folder) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return FOLDER_HUES[hash % FOLDER_HUES.length];
}

export function layerRank(layer: string, shownLayers: readonly string[]): number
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

export function isFileVisible(path: string, state: IVisibilityState): boolean
{
  // A file's own eye wins over its folder, so any file can be brought back.
  if (state.shownFiles.has(path)) return true;
  if (state.hiddenFiles.has(path)) return false;
  // Loose top-level files (readme, package files) count as extras.
  if (!state.extrasShown && !path.includes("/")) return false;
  // Every folder above the file, and the root itself, must be open.
  for (const dir of [...ancestorFolders(path), ""])
  {
    if (state.hiddenFolders.has(dir) || state.hiddenByExtras(dir)) return false;
  }
  return true;
}

export function nodeMatchesFilters(filePaths: readonly string[], matches: (path: string) => boolean): boolean
{
  return filePaths.some(matches);
}

export function rayBox(o: IVectorLike, d: IVectorLike, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): number | null
{
  let near = -Infinity, far = Infinity;
  const slab = (origin: number, dir: number, lo: number, hi: number): boolean =>
  {
    if (Math.abs(dir) < 1e-9) return origin >= lo && origin <= hi;
    let t1 = (lo - origin) / dir, t2 = (hi - origin) / dir;
    if (t1 > t2) { const swap = t1; t1 = t2; t2 = swap; }
    near = Math.max(near, t1); far = Math.min(far, t2);
    return far >= near;
  };
  if (!slab(o.x, d.x, minX, maxX) || !slab(o.y, d.y, minY, maxY) || !slab(o.z, d.z, minZ, maxZ)) return null;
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
export function designTrace(
  data: Record<string, { files?: readonly string[] }>,
  operations: Record<string, { reads: readonly string[]; writes: readonly string[]; steps: readonly { text: string; files: readonly string[] }[] }>,
  name: string): IDesignTrace
{
  const held = new Set(data[name]?.files ?? []);
  const hop = (op: string): IDesignTraceHop =>
    ({ op, steps: operations[op]!.steps.filter((step) => step.files.some((path) => held.has(path))).map((step) => step.text) });
  const names = Object.keys(operations);
  return {
    comesFrom: names.filter((op) => operations[op]!.writes.includes(name)).map(hop),
    goesTo: names.filter((op) => operations[op]!.reads.includes(name)).map(hop),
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
export function designFilterView(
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
    for (const name of names) view.operations.add(name);
    for (const name of dataNames) view.data.add(name);
    return view;
  }
  for (const name of names)
  {
    const op = operations[name]!;
    if ([...op.files, ...(op.steps ?? []).flatMap((step) => step.files)].some(drawn))
    {
      view.operations.add(name);
      for (const item of [...op.reads, ...op.writes]) if (item in data) view.data.add(item);
    }
  }
  return view;
}

// Where the camera should aim to hold several points at once: the middle of their box, and a distance far
// enough that the widest side fits the narrower of the screen's two directions.
export function designFraming(points: readonly { x: number; y: number; z: number }[], fov: number, aspect: number, minRadius: number): { center: { x: number; y: number; z: number }; radius: number } | null
{
  if (points.length === 0) return null;
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const p of points)
  {
    lo.x = Math.min(lo.x, p.x); hi.x = Math.max(hi.x, p.x);
    lo.y = Math.min(lo.y, p.y); hi.y = Math.max(hi.y, p.y);
    lo.z = Math.min(lo.z, p.z); hi.z = Math.max(hi.z, p.z);
  }
  const center = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 };
  const half = Math.hypot(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) / 2 + 1.5;
  const reach = Math.tan(fov / 2) * Math.min(1, aspect);
  return { center, radius: Math.max(minRadius, half / Math.max(reach, 0.1)) };
}
export function gaugeNames(names: readonly string[], only: ReadonlySet<string> | readonly string[] | null): string[]
{
  if (only === null) return [...names];
  const keep = new Set(only);
  return names.filter((name) => keep.has(name));
}
