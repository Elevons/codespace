export interface ICodespaceInput
{
  operations: readonly { name: string; subsystem: string | null; files: number }[];
  open?: { name: string; width: number; depth: number } | null;
  box?: number;
  gap?: number;
  trayPad?: number;
  trayGap?: number;
}

export interface ICodespaceLayout
{
  trays: { subsystem: string | null; x: number; z: number; width: number; depth: number }[];
  buildings: Map<string, { x: number; z: number; width: number; depth: number; height: number }>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

function buildingHeight(files: number): number
{
  return Math.min(3.2, Math.max(1.6, 1.6 + files * 0.08));
}

interface ITrayPlan
{
  subsystem: string | null;
  width: number;
  depth: number;
  cells: { name: string; dx: number; dz: number; width: number; depth: number; height: number }[];
}

function planTray(subsystem: string | null, members: { name: string; files: number }[], input: ICodespaceInput, box: number, gap: number, pad: number): ITrayPlan
{
  const cols = Math.ceil(Math.sqrt(members.length));
  const rows = Math.ceil(members.length / cols);
  const sizes = members.map((one) => (input.open && input.open.name === one.name ? { width: input.open.width, depth: input.open.depth } : { width: box, depth: box }));
  const colWidth = new Array<number>(cols).fill(0);
  const rowDepth = new Array<number>(rows).fill(0);
  sizes.forEach((size, i) =>
  {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colWidth[c] = Math.max(colWidth[c], size.width);
    rowDepth[r] = Math.max(rowDepth[r], size.depth);
  });
  const colStart: number[] = [];
  let x = pad;
  for (const w of colWidth)
  {
    colStart.push(x);
    x += w + gap;
  }
  const rowStart: number[] = [];
  let z = pad;
  for (const d of rowDepth)
  {
    rowStart.push(z);
    z += d + gap;
  }
  const width = colWidth.reduce((a, b) => a + b, 0) + gap * (cols - 1) + pad * 2;
  const depth = rowDepth.reduce((a, b) => a + b, 0) + gap * (rows - 1) + pad * 2;
  const cells = members.map((one, i) =>
  {
    const c = i % cols;
    const r = Math.floor(i / cols);
    return {
      name: one.name,
      dx: colStart[c] + colWidth[c] / 2,
      dz: rowStart[r] + rowDepth[r] / 2,
      width: sizes[i].width,
      depth: sizes[i].depth,
      height: buildingHeight(one.files)
    };
  });
  return { subsystem, width, depth, cells };
}

export function codespaceLayout(input: ICodespaceInput): ICodespaceLayout
{
  const box = input.box ?? 2.6;
  const gap = input.gap ?? 0.9;
  const pad = input.trayPad ?? 0.8;
  const trayGap = input.trayGap ?? 2.4;

  // An operation with no subsystem stands alone on its own tray; the others share the tray of their subsystem.
  const order: string[] = [];
  const bySubsystem = new Map<string, { subsystem: string | null; members: { name: string; files: number }[] }>();
  for (const op of input.operations)
  {
    const key = op.subsystem === null ? "\u0000" + op.name : op.subsystem;
    let entry = bySubsystem.get(key);
    if (!entry)
    {
      entry = { subsystem: op.subsystem, members: [] };
      bySubsystem.set(key, entry);
      order.push(key);
    }
    entry.members.push({ name: op.name, files: op.files });
  }
  const plans = order.map((key) => { const entry = bySubsystem.get(key)!; return planTray(entry.subsystem, entry.members, input, box, gap, pad); });

  const cols = Math.max(1, Math.ceil(Math.sqrt(plans.length)));
  const rows = Math.ceil(plans.length / cols);
  const colWidth = new Array<number>(cols).fill(0);
  const rowDepth = new Array<number>(rows).fill(0);
  plans.forEach((plan, i) =>
  {
    colWidth[i % cols] = Math.max(colWidth[i % cols], plan.width);
    rowDepth[Math.floor(i / cols)] = Math.max(rowDepth[Math.floor(i / cols)], plan.depth);
  });
  const colStart: number[] = [];
  let x = 0;
  for (const w of colWidth)
  {
    colStart.push(x);
    x += w + trayGap;
  }
  const rowStart: number[] = [];
  let z = 0;
  for (const d of rowDepth)
  {
    rowStart.push(z);
    z += d + trayGap;
  }
  const totalWidth = plans.length ? x - trayGap : 0;
  const totalDepth = plans.length ? z - trayGap : 0;

  const trays: ICodespaceLayout['trays'] = [];
  const buildings: ICodespaceLayout['buildings'] = new Map();
  plans.forEach((plan, i) =>
  {
    const left = colStart[i % cols] + (colWidth[i % cols] - plan.width) / 2 - totalWidth / 2;
    const front = rowStart[Math.floor(i / cols)] + (rowDepth[Math.floor(i / cols)] - plan.depth) / 2 - totalDepth / 2;
    trays.push({ subsystem: plan.subsystem, x: left + plan.width / 2, z: front + plan.depth / 2, width: plan.width, depth: plan.depth });
    for (const cell of plan.cells)
    {
      buildings.set(cell.name, { x: left + cell.dx, z: front + cell.dz, width: cell.width, depth: cell.depth, height: cell.height });
    }
  });

  return {
    trays,
    buildings,
    bounds: { minX: -totalWidth / 2, maxX: totalWidth / 2, minZ: plans.length ? -totalDepth / 2 : 0, maxZ: totalDepth / 2 }
  };
}

export interface IDataEntry { name: string; users: { x: number; z: number }[] }

export const DATA_SPACING = 1.6;
const DATA_GAP = 2.4;

export function dataCells(bounds: ICodespaceLayout['bounds'], entries: readonly IDataEntry[]): { cells: { name: string; x: number; z: number }[]; bounds: ICodespaceLayout['bounds'] }
{
  const count = entries.length;
  if (count === 0) return { cells: [], bounds };
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const pitch = DATA_SPACING * Math.sqrt(3) / 2;
  const centreX = (bounds.minX + bounds.maxX) / 2;
  const raw: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++)
  {
    const r = Math.floor(i / cols), c = i % cols;
    raw.push({ x: (c - (cols - 1) / 2) * DATA_SPACING + (r % 2 ? DATA_SPACING / 2 : 0), z: bounds.minZ - DATA_GAP - r * pitch });
  }
  const shift = centreX - raw.reduce((sum, cell) => sum + cell.x, 0) / count;
  const cells = raw.map((cell) => ({ x: cell.x + shift, z: cell.z }));
  // Column by column, nearest the trays first, so neighbours in a column share operations that sit near one another.
  const slots = cells.map((_cell, i) => i).sort((a, b) => cells[a].x - cells[b].x || cells[b].z - cells[a].z || a - b);
  const meanOf = (entry: IDataEntry): number => entry.users.reduce((sum, user) => sum + user.x, 0) / entry.users.length;
  const order = entries.map((_entry, i) => i).sort((a, b) =>
  {
    const ea = entries[a], eb = entries[b];
    if ((ea.users.length === 0) !== (eb.users.length === 0)) return ea.users.length === 0 ? 1 : -1;
    return (ea.users.length ? meanOf(ea) - meanOf(eb) : 0) || a - b;
  });
  const placed = order.map((entryIndex, k) => ({ name: entries[entryIndex].name, x: cells[slots[k]].x, z: cells[slots[k]].z }));
  const half = DATA_SPACING / 2;
  return {
    cells: placed,
    bounds: {
      minX: Math.min(bounds.minX, ...cells.map((cell) => cell.x - half)),
      maxX: Math.max(bounds.maxX, ...cells.map((cell) => cell.x + half)),
      minZ: bounds.minZ - DATA_GAP - (rows - 1) * pitch - half,
      maxZ: bounds.maxZ
    }
  };
}
