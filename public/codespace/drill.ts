interface IDrillInput
{
  steps: readonly { text: string; files: readonly string[] }[];
  files: readonly string[];
  layerY: (path: string) => number;
  folderOf: (path: string) => string;
  center: { x: number; z: number };
  slotWidth?: number;
  stripDepth?: number;
  open?: ReadonlySet<string>;
  step?: number | null;
}

export interface IDrillBand
{
  kind: "band";
  folder: string;
  label: string;
  level: number;
  open: boolean;
  count: number;
  z: number;
  depth: number;
  anchor: { x: number; y: number; z: number };
}

export interface IDrillStrip
{
  kind: "strip";
  folder: string;
  level: number;
  z: number;
  depth: number;
}

type DrillRow = IDrillBand | IDrillStrip;

export interface IDrillLayout
{
  slots: { index: number; label: string; x: number; files: string[] }[];
  rows: DrillRow[];
  home: Map<string, { x: number; y: number; z: number }>;
  hidden: Map<string, { band: string; x: number; y: number; z: number }>;
  returns: { path: string; slot: number }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
}

interface IFolderNode
{
  path: string;
  label: string;
  level: number;
  files: string[];
  children: IFolderNode[];
  count: number;
}

// The shelf pitch an open operation packs its files on. Every file's home sits at least this far
// from its neighbours in x and z, so the block drawn for a file must fit inside it.
export const FILE_SPACING = 0.5;
// The footprint a file's block takes in a projection. It is smaller than the city's own block
// (FILE_SIZE in core/state.ts, 0.72), because there each file gets a whole treemap cell, while here
// the blocks share one shelf: a block at the city's size would spill over its neighbour.
export const FILE_BLOCK = 0.42;
const BAND_DEPTH = 0.5;

function ComparePaths(left: string, right: string): number
{
  if (left < right)
  {
    return -1;
  }
  if (left > right)
  {
    return 1;
  }
  return 0;
}

export function FolderTree(files: readonly string[], folderOf: (path: string) => string): IFolderNode[]
{
  interface Raw { path: string; files: string[]; children: Map<string, Raw> }
  const MakeNode = (path: string): Raw => ({ path, files: [], children: new Map() });
  const root = MakeNode("");
  for (const file of new Set(files))
  {
    const folder = folderOf(file);
    let at = root;
    let path = "";
    if (folder !== "")
    {
      for (const segment of folder.split("/"))
      {
        path = path === "" ? segment : path + "/" + segment;
        let next = at.children.get(segment);
        if (next === undefined)
        {
          next = MakeNode(path);
          at.children.set(segment, next);
        }
        at = next;
      }
    }
    at.files.push(file);
  }
  const Convert = (raw: Raw, parentPath: string, level: number): IFolderNode =>
  {
    let node = raw;
    while (node.files.length === 0 && node.children.size === 1)
    {
      node = [...node.children.values()][0];
    }
    const label = (parentPath === "" ? node.path : node.path.slice(parentPath.length + 1)) + "/";
    const kids = [...node.children.values()].sort((a, b) => ComparePaths(a.path, b.path)).map((child) => Convert(child, node.path, level + 1));
    const count = node.files.length + kids.reduce((sum, kid) => sum + kid.count, 0);
    return { path: node.path, label, level, files: node.files, children: kids, count };
  };
  const tops: IFolderNode[] = [];
  if (root.files.length > 0)
  {
    tops.push({ path: "", label: "(root)", level: 0, files: root.files, children: [], count: root.files.length });
  }
  const kids = [...root.children.values()].sort((a, b) => ComparePaths(a.path, b.path));
  for (const kid of kids)
  {
    tops.push(Convert(kid, "", 0));
  }
  return tops;
}

function EveryFolder(tops: readonly IFolderNode[]): string[]
{
  const all: string[] = [];
  const Walk = (node: IFolderNode): void =>
  {
    all.push(node.path);
    for (const child of node.children)
    {
      Walk(child);
    }
  };
  for (const top of tops)
  {
    Walk(top);
  }
  return all;
}

export function DefaultOpen(files: readonly string[], folderOf: (path: string) => string): Set<string>
{
  return new Set(EveryFolder(FolderTree(files, folderOf)));
}

export function DrillLayout(input: IDrillInput): IDrillLayout
{
  const slotWidth = input.slotWidth ?? 2.2;
  const stripDepth = input.stripDepth ?? 1.6;
  const seen = new Set<string>();
  const returns: { path: string; slot: number }[] = [];
  const groups: { label: string; files: string[] }[] = [];

  for (let stepIndex = 0; stepIndex < input.steps.length; stepIndex++)
  {
    const step = input.steps[stepIndex];
    const own: string[] = [];
    for (const path of step.files)
    {
      if (seen.has(path))
      {
        if (!own.includes(path) && !returns.some((one) => one.path === path && one.slot === stepIndex))
        {
          returns.push({ path, slot: stepIndex });
        }
        continue;
      }
      seen.add(path);
      own.push(path);
    }
    groups.push({ label: String(stepIndex + 1), files: own });
  }

  const rest = input.files.filter((path) => !seen.has(path));
  if (rest.length > 0)
  {
    groups.push({ label: "·", files: [...new Set(rest)] });
  }

  const everyFile = groups.flatMap((group) => group.files);
  const tops = FolderTree(everyFile, input.folderOf);
  // Every folder starts open, so opening an operation shows every one of its files; folding is a choice
  // the reader makes, and a chosen step holds its own folders open.
  const open = new Set(input.open ?? EveryFolder(tops));
  const parentOf = new Map<string, IFolderNode | null>();
  const nodeOf = new Map<string, IFolderNode>();
  const IndexNode = (node: IFolderNode, parent: IFolderNode | null): void =>
  {
    nodeOf.set(node.path, node);
    parentOf.set(node.path, parent);
    for (const child of node.children)
    {
      IndexNode(child, node);
    }
  };
  for (const top of tops)
  {
    IndexNode(top, null);
  }
  const Chain = (node: IFolderNode): IFolderNode[] =>
  {
    const list: IFolderNode[] = [];
    for (let at: IFolderNode | null = node; at !== null; at = parentOf.get(at.path) ?? null)
    {
      list.unshift(at);
    }
    return list;
  };
  const chosen = input.step ?? null;
  if (chosen !== null)
  {
    for (const path of input.steps[chosen]?.files ?? [])
    {
      const node = nodeOf.get(input.folderOf(path));
      if (node !== undefined)
      {
        for (const one of Chain(node))
        {
          open.add(one.path);
        }
      }
    }
  }

  const Spread = (count: number, size: number, middle: number): number[] =>
    Array.from({ length: count }, (_value, index) => middle + (index - (count - 1) / 2) * size);
  const slotXs = Spread(groups.length, slotWidth, input.center.x);
  const slots: IDrillLayout["slots"] = groups.map((group, index) => ({ index, label: group.label, x: slotXs[index], files: group.files }));
  const perRow = Math.max(1, Math.floor(slotWidth / FILE_SPACING));
  const anchorX = slotXs.length > 0 ? slotXs[0] : input.center.x;

  const rows: DrillRow[] = [];
  const cellsOf = new Map<string, { slot: number; paths: string[] }[]>();
  let cursor = 0;
  const Emit = (node: IFolderNode): void =>
  {
    const isOpen = open.has(node.path);
    rows.push({ kind: "band", folder: node.path, label: node.label, level: node.level, open: isOpen, count: node.count, z: cursor + BAND_DEPTH / 2, depth: BAND_DEPTH, anchor: { x: anchorX, y: 0.05, z: cursor + BAND_DEPTH / 2 } });
    cursor += BAND_DEPTH;
    if (!isOpen)
    {
      return;
    }
    if (node.files.length > 0)
    {
      const own = new Set(node.files);
      const cells = slots.map((slot) => ({ slot: slot.index, paths: slot.files.filter((path) => own.has(path)) })).filter((cell) => cell.paths.length > 0);
      const most = Math.max(...cells.map((cell) => Math.ceil(cell.paths.length / perRow)));
      const depth = Math.max(stripDepth, most * FILE_SPACING + 1);
      cellsOf.set(node.path, cells);
      rows.push({ kind: "strip", folder: node.path, level: node.level, z: cursor + depth / 2, depth });
      cursor += depth;
    }
    for (const child of node.children)
    {
      Emit(child);
    }
  };
  for (const top of tops)
  {
    Emit(top);
  }

  const shift = input.center.z - cursor / 2;
  for (const row of rows)
  {
    row.z = 2 * input.center.z - (row.z + shift);
    if (row.kind === "band")
    {
      row.anchor.z = 2 * input.center.z - (row.anchor.z + shift);
    }
  }
  const rowOf = new Map<string, IDrillStrip>();
  const bandOf = new Map<string, IDrillBand>();
  for (const row of rows)
  {
    if (row.kind === "strip")
    {
      rowOf.set(row.folder, row);
    }
    else
    {
      bandOf.set(row.folder, row);
    }
  }

  const home = new Map<string, { x: number; y: number; z: number }>();
  for (const [folder, cells] of cellsOf)
  {
    const strip = rowOf.get(folder)!;
    for (const cell of cells)
    {
      const x = slotXs[cell.slot];
      const lines = Math.ceil(cell.paths.length / perRow);
      for (let rowIndex = 0; rowIndex < lines; rowIndex++)
      {
        const line = cell.paths.slice(rowIndex * perRow, (rowIndex + 1) * perRow);
        const spacing = Math.max(FILE_SPACING, Math.min(FILE_SPACING * 1.6, slotWidth / line.length));
        const z = strip.z + ((lines - 1) / 2 - rowIndex) * FILE_SPACING;
        for (let index = 0; index < line.length; index++)
        {
          home.set(line[index], { x: x + (index - (line.length - 1) / 2) * spacing, y: input.layerY(line[index]), z });
        }
      }
    }
  }

  const hidden = new Map<string, { band: string; x: number; y: number; z: number }>();
  for (const path of everyFile)
  {
    if (home.has(path))
    {
      continue;
    }
    const node = nodeOf.get(input.folderOf(path));
    const folded = node !== undefined ? Chain(node).find((one) => !open.has(one.path)) : undefined;
    const band = folded !== undefined ? bandOf.get(folded.path) : undefined;
    if (band !== undefined)
    {
      hidden.set(path, { band: band.folder, ...band.anchor });
    }
  }

  let minX = input.center.x;
  let maxX = input.center.x;
  let minZ = input.center.z;
  let maxZ = input.center.z;
  let maxY = 0;
  if (slots.length > 0)
  {
    minX = slotXs[0] - slotWidth / 2;
    maxX = slotXs[slotXs.length - 1] + slotWidth / 2;
  }
  if (rows.length > 0)
  {
    const first = rows[0];
    const last = rows[rows.length - 1];
    minZ = last.z - last.depth / 2;
    maxZ = first.z + first.depth / 2;
  }
  for (const point of home.values())
  {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
    maxY = Math.max(maxY, point.y);
  }
  return { slots, rows, home, hidden, returns, bounds: { minX, maxX, minZ, maxZ, maxY } };
}

export function TrayOperations(names: readonly string[], subsystemOf: (name: string) => string | null): { subsystem: string | null; names: string[] }[]
{
  const result: { subsystem: string | null; names: string[] }[] = [];
  const bySubsystem = new Map<string, { subsystem: string | null; names: string[] }>();
  for (const name of names)
  {
    const subsystem = subsystemOf(name);
    if (subsystem === null)
    {
      result.push({ subsystem: null, names: [name] });
      continue;
    }
    let entry = bySubsystem.get(subsystem);
    if (entry === undefined)
    {
      entry = { subsystem, names: [] };
      bySubsystem.set(subsystem, entry);
      result.push(entry);
    }
    entry.names.push(name);
  }
  return result;
}

export type DrillLevel = "codespace" | "system" | "subsystem" | "operation";

export function DrillCrumbs(path: { system?: string | null; subsystem: string | null; operation: string | null; file: string | null }, subsystemOf: (name: string) => string | null, root = "Codespace", systemOf: (subsystem: string | null) => string | null = () => null): { label: string; pop: DrillLevel }[]
{
  const crumbs: { label: string; pop: DrillLevel }[] = [{ label: root, pop: "codespace" }];
  const declared = path.operation === null ? null : subsystemOf(path.operation);
  const subsystem = path.subsystem ?? declared;
  const system = path.system ?? systemOf(subsystem);
  if (system !== null)
  {
    crumbs.push({ label: system, pop: "system" });
  }
  if (subsystem !== null)
  {
    crumbs.push({ label: subsystem, pop: "subsystem" });
  }
  if (path.operation !== null)
  {
    crumbs.push({ label: path.operation, pop: "operation" });
  }
  if (path.operation !== null && path.file !== null)
  {
    crumbs.push({ label: path.file.split("/").pop() ?? path.file, pop: "operation" });
  }
  return crumbs;
}

export interface ICurrentDrill { id: string; drill: IDrillLayout; box: { minX: number; maxX: number; minZ: number; maxZ: number; height: number } }
