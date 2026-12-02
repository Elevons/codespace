export interface IDrillInput
{
  steps: readonly { text: string; files: readonly string[] }[];
  files: readonly string[];
  layerY: (path: string) => number;
  folderOf: (path: string) => string;
  center: { x: number; z: number };
  slotWidth?: number;
  stripDepth?: number;
}

export interface IDrillLayout
{
  slots: { index: number; label: string; x: number; files: string[] }[];
  strips: { folder: string; z: number; depth: number }[];
  home: Map<string, { x: number; y: number; z: number }>;
  returns: { path: string; slot: number }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
}

const FILE_SPACING = 0.5;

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

  const folders: string[] = [];
  for (const group of groups) for (const path of group.files)
  {
    const folder = input.folderOf(path);
    if (!folders.includes(folder)) folders.push(folder);
  }

  // Slots and strips are centred on the given centre.
  const spread = (count: number, size: number, middle: number): number[] =>
    Array.from({ length: count }, (_, i) => middle + (i - (count - 1) / 2) * size);
  const slotXs = spread(groups.length, slotWidth, input.center.x);
  const stripZs = spread(folders.length, stripDepth, input.center.z);

  const slots: IDrillLayout["slots"] = groups.map((group, index) => ({ index, label: group.label, x: slotXs[index], files: group.files }));
  const strips: IDrillLayout["strips"] = folders.map((folder, i) => ({ folder, z: stripZs[i], depth: stripDepth }));
  const home = new Map<string, { x: number; y: number; z: number }>();

  for (const slot of slots)
  {
    const cells = new Map<string, string[]>();
    for (const path of slot.files)
    {
      const folder = input.folderOf(path);
      cells.set(folder, [...(cells.get(folder) ?? []), path]);
    }
    for (const [folder, paths] of cells)
    {
      const z = strips[folders.indexOf(folder)].z;
      const spacing = Math.max(FILE_SPACING, Math.min(FILE_SPACING * 1.6, slotWidth / paths.length));
      paths.forEach((path, i) => home.set(path, { x: slot.x + (i - (paths.length - 1) / 2) * spacing, y: input.layerY(path), z }));
    }
  }

  let minX = input.center.x, maxX = input.center.x, minZ = input.center.z, maxZ = input.center.z, maxY = 0;
  if (slots.length > 0)
  {
    minX = slotXs[0] - slotWidth / 2;
    maxX = slotXs[slotXs.length - 1] + slotWidth / 2;
  }
  if (strips.length > 0)
  {
    minZ = strips[0].z - stripDepth / 2;
    maxZ = strips[strips.length - 1].z + stripDepth / 2;
  }
  for (const point of home.values())
  {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
    maxY = Math.max(maxY, point.y);
  }
  return { slots, strips, home, returns, bounds: { minX, maxX, minZ, maxZ, maxY } };
}

export function groupOperations(ops: Record<string, { group?: string }>): { group: string | null; names: string[] }[]
{
  const result: { group: string | null; names: string[] }[] = [];
  const byGroup = new Map<string, { group: string | null; names: string[] }>();
  for (const [name, op] of Object.entries(ops))
  {
    const group = op.group?.trim() ? op.group.trim() : null;
    if (group === null) { result.push({ group: null, names: [name] }); continue; }
    let entry = byGroup.get(group);
    if (!entry) { entry = { group, names: [] }; byGroup.set(group, entry); result.push(entry); }
    entry.names.push(name);
  }
  return result;
}

export type DrillLevel = "campus" | "group" | "operation";

export function drillCrumbs(path: { group: string | null; operation: string | null; file: string | null }, ops: Record<string, { group?: string }>, root = "Codespace"): { label: string; pop: DrillLevel }[]
{
  const crumbs: { label: string; pop: DrillLevel }[] = [{ label: root, pop: "campus" }];
  const declared = path.operation === null ? undefined : ops[path.operation]?.group?.trim();
  const group = path.group ?? (declared ? declared : null);
  if (group !== null) crumbs.push({ label: group, pop: "group" });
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
