export interface IDrillInput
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

export type DrillRow = IDrillBand | IDrillStrip;

export interface IDrillLayout
{
  slots: { index: number; label: string; x: number; files: string[] }[];
  rows: DrillRow[];
  home: Map<string, { x: number; y: number; z: number }>;
  hidden: Map<string, { band: string; x: number; y: number; z: number }>;
  returns: { path: string; slot: number }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
}

export interface IFolderNode
{
  path: string;
  label: string;
  level: number;
  files: string[];
  children: IFolderNode[];
  count: number;
}

const FILE_SPACING = 0.5;
const BAND_DEPTH = 0.5;

export function folderTree(files: readonly string[], folderOf: (path: string) => string): IFolderNode[]
{
  interface Raw { path: string; files: string[]; children: Map<string, Raw> }
  const make = (path: string): Raw => ({ path, files: [], children: new Map() });
  const root = make("");
  for (const file of new Set(files))
  {
    const folder = folderOf(file);
    let at = root;
    let path = "";
    if (folder !== "") for (const segment of folder.split("/"))
    {
      path = path === "" ? segment : path + "/" + segment;
      let next = at.children.get(segment);
      if (!next) { next = make(path); at.children.set(segment, next); }
      at = next;
    }
    at.files.push(file);
  }
  const convert = (raw: Raw, parentPath: string, level: number): IFolderNode =>
  {
    let node = raw;
    while (node.files.length === 0 && node.children.size === 1) node = [...node.children.values()][0];
    const label = (parentPath === "" ? node.path : node.path.slice(parentPath.length + 1)) + "/";
    const kids = [...node.children.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((child) => convert(child, node.path, level + 1));
    const count = node.files.length + kids.reduce((sum, kid) => sum + kid.count, 0);
    return { path: node.path, label, level, files: node.files, children: kids, count };
  };
  const tops: IFolderNode[] = [];
  if (root.files.length > 0) tops.push({ path: "", label: "(root)", level: 0, files: root.files, children: [], count: root.files.length });
  const kids = [...root.children.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const kid of kids) tops.push(convert(kid, "", 0));
  return tops;
}

export function defaultOpen(files: readonly string[], folderOf: (path: string) => string): Set<string>
{
  return new Set(folderTree(files, folderOf).map((node) => node.path));
}

export function drillLayout(input: IDrillInput): IDrillLayout
{
  const slotWidth = input.slotWidth ?? 2.2;
  const stripDepth = input.stripDepth ?? 1.6;

  const seen = new Set<string>();
  const returns: { path: string; slot: number }[] = [];
  const groups: { label: string; files: string[] }[] = [];
  input.steps.forEach((step, index) =>
  {
    const own: string[] = [];
    for (const path of step.files)
    {
      if (seen.has(path))
      {
        if (!own.includes(path) && !returns.some((one) => one.path === path && one.slot === index)) returns.push({ path, slot: index });
        continue;
      }
      seen.add(path);
      own.push(path);
    }
    groups.push({ label: String(index + 1), files: own });
  });
  const rest = input.files.filter((path) => !seen.has(path));
  if (rest.length > 0) groups.push({ label: "·", files: [...new Set(rest)] });

  const everyFile = groups.flatMap((group) => group.files);
  const tops = folderTree(everyFile, input.folderOf);
  const open = new Set(input.open ?? tops.map((node) => node.path));
  const parentOf = new Map<string, IFolderNode | null>();
  const nodeOf = new Map<string, IFolderNode>();
  const index = (node: IFolderNode, parent: IFolderNode | null): void =>
  {
    nodeOf.set(node.path, node);
    parentOf.set(node.path, parent);
    for (const child of node.children) index(child, node);
  };
  for (const top of tops) index(top, null);
  const chain = (node: IFolderNode): IFolderNode[] =>
  {
    const list: IFolderNode[] = [];
    for (let at: IFolderNode | null = node; at; at = parentOf.get(at.path) ?? null) list.unshift(at);
    return list;
  };
  const chosen = input.step ?? null;
  if (chosen !== null)
    for (const path of input.steps[chosen]?.files ?? [])
    {
      const node = nodeOf.get(input.folderOf(path));
      if (node) for (const one of chain(node)) open.add(one.path);
    }

  const spread = (count: number, size: number, middle: number): number[] =>
    Array.from({ length: count }, (_, i) => middle + (i - (count - 1) / 2) * size);
  const slotXs = spread(groups.length, slotWidth, input.center.x);
  const slots: IDrillLayout["slots"] = groups.map((group, i) => ({ index: i, label: group.label, x: slotXs[i], files: group.files }));
  const perRow = Math.max(1, Math.floor(slotWidth / FILE_SPACING));
  const anchorX = slotXs.length > 0 ? slotXs[0] : input.center.x;

  const rows: DrillRow[] = [];
  const cellsOf = new Map<string, { slot: number; paths: string[] }[]>();
  let cursor = 0;
  const emit = (node: IFolderNode): void =>
  {
    const isOpen = open.has(node.path);
    rows.push({ kind: "band", folder: node.path, label: node.label, level: node.level, open: isOpen, count: node.count, z: cursor + BAND_DEPTH / 2, depth: BAND_DEPTH, anchor: { x: anchorX, y: 0.05, z: cursor + BAND_DEPTH / 2 } });
    cursor += BAND_DEPTH;
    if (!isOpen) return;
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
    for (const child of node.children) emit(child);
  };
  for (const top of tops) emit(top);

  const shift = input.center.z - cursor / 2;
  for (const row of rows)
  {
    row.z += shift;
    if (row.kind === "band") row.anchor.z += shift;
  }
  const rowOf = new Map<string, IDrillStrip>();
  const bandOf = new Map<string, IDrillBand>();
  for (const row of rows) { if (row.kind === "strip") rowOf.set(row.folder, row); else bandOf.set(row.folder, row); }

  const home = new Map<string, { x: number; y: number; z: number }>();
  for (const [folder, cells] of cellsOf)
  {
    const strip = rowOf.get(folder)!;
    for (const cell of cells)
    {
      const x = slotXs[cell.slot];
      const lines = Math.ceil(cell.paths.length / perRow);
      for (let r = 0; r < lines; r++)
      {
        const line = cell.paths.slice(r * perRow, (r + 1) * perRow);
        const spacing = Math.max(FILE_SPACING, Math.min(FILE_SPACING * 1.6, slotWidth / line.length));
        const z = strip.z + (r - (lines - 1) / 2) * FILE_SPACING;
        line.forEach((path, i) => home.set(path, { x: x + (i - (line.length - 1) / 2) * spacing, y: input.layerY(path), z }));
      }
    }
  }

  const hidden = new Map<string, { band: string; x: number; y: number; z: number }>();
  for (const path of everyFile)
  {
    if (home.has(path)) continue;
    const node = nodeOf.get(input.folderOf(path));
    const folded = node ? chain(node).find((one) => !open.has(one.path)) : undefined;
    const band = folded ? bandOf.get(folded.path) : undefined;
    if (band) hidden.set(path, { band: band.folder, ...band.anchor });
  }

  let minX = input.center.x, maxX = input.center.x, minZ = input.center.z, maxZ = input.center.z, maxY = 0;
  if (slots.length > 0)
  {
    minX = slotXs[0] - slotWidth / 2;
    maxX = slotXs[slotXs.length - 1] + slotWidth / 2;
  }
  if (rows.length > 0)
  {
    const first = rows[0], last = rows[rows.length - 1];
    minZ = first.z - first.depth / 2;
    maxZ = last.z + last.depth / 2;
  }
  for (const point of home.values())
  {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
    maxY = Math.max(maxY, point.y);
  }
  return { slots, rows, home, hidden, returns, bounds: { minX, maxX, minZ, maxZ, maxY } };
}

/**
 * Sets the operations on trays: each stands on the tray of its principal subsystem, and an operation
 * with no subsystem stands alone.
 * @param subsystemOf the subsystem an operation stands on, or null when its files sit in none
 */
export function trayOperations(names: readonly string[], subsystemOf: (name: string) => string | null): { subsystem: string | null; names: string[] }[]
{
  const result: { subsystem: string | null; names: string[] }[] = [];
  const bySubsystem = new Map<string, { subsystem: string | null; names: string[] }>();
  for (const name of names)
  {
    const subsystem = subsystemOf(name);
    if (subsystem === null) { result.push({ subsystem: null, names: [name] }); continue; }
    let entry = bySubsystem.get(subsystem);
    if (!entry) { entry = { subsystem, names: [] }; bySubsystem.set(subsystem, entry); result.push(entry); }
    entry.names.push(name);
  }
  return result;
}

export type DrillLevel = "codespace" | "subsystem" | "operation";

export function drillCrumbs(path: { subsystem: string | null; operation: string | null; file: string | null }, subsystemOf: (name: string) => string | null, root = "Codespace"): { label: string; pop: DrillLevel }[]
{
  const crumbs: { label: string; pop: DrillLevel }[] = [{ label: root, pop: "codespace" }];
  const declared = path.operation === null ? null : subsystemOf(path.operation);
  const subsystem = path.subsystem ?? declared;
  if (subsystem !== null) crumbs.push({ label: subsystem, pop: "subsystem" });
  if (path.operation !== null) crumbs.push({ label: path.operation, pop: "operation" });
  if (path.operation !== null && path.file !== null) crumbs.push({ label: path.file.split("/").pop() ?? path.file, pop: "operation" });
  return crumbs;
}

type StepOps = Record<string, { steps?: readonly { files: readonly string[] }[] }>;

export function hubFiles(ops: StepOps, share = 0.5, min = 3): Map<string, string[]>
{
  const names = Object.keys(ops);
  const users = new Map<string, string[]>();
  for (const name of names)
    for (const path of new Set((ops[name].steps ?? []).flatMap((step) => step.files)))
      users.set(path, [...(users.get(path) ?? []), name]);
  const hubs = new Map<string, string[]>();
  for (const [path, list] of users)
    if (list.length >= min && list.length >= names.length * share) hubs.set(path, list);
  return hubs;
}

export const DefaultScatter = 3;

// A file's zone is its folder cut to two levels, so `src/repo/deep/x.ts` counts toward `src/repo`.
export function zoneOf(folder: string): string
{
  return folder.split("/").slice(0, 2).join("/");
}

export function folderLensLayout(ops: StepOps & Record<string, { files?: readonly string[] }>, folderOf: (path: string) => string, scatter = DefaultScatter): { zones: { folder: string; operations: string[] }[]; scattered: string[] }
{
  const byZone = new Map<string, string[]>();
  const scattered: string[] = [];
  for (const [name, op] of Object.entries(ops))
  {
    const files = new Set([...(op.files ?? []), ...(op.steps ?? []).flatMap((step) => step.files)]);
    const zones = new Set([...files].map((path) => zoneOf(folderOf(path))));
    for (const zone of zones) byZone.set(zone, [...(byZone.get(zone) ?? []), name]);
    if (zones.size > scatter) scattered.push(name);
  }
  const zones = [...byZone].map(([folder, operations]) => ({ folder, operations }))
    .sort((a, b) => (b.operations.length - a.operations.length) || a.folder.localeCompare(b.folder));
  return { zones, scattered };
}
