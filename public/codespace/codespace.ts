interface ICodespaceInput
{
  operations: readonly { name: string; subsystem: string | null; files: number }[];
  open?: { name: string; width: number; depth: number } | null;
  systemOf?: Readonly<Record<string, string>>;
  box?: number;
  gap?: number;
  trayPad?: number;
  trayGap?: number;
  systemPad?: number;
  systemGap?: number;
}

export interface ICodespaceLayout
{
  trays: { subsystem: string | null; x: number; z: number; width: number; depth: number }[];
  systems: { name: string; x: number; z: number; width: number; depth: number }[];
  buildings: Map<string, { x: number; z: number; width: number; depth: number; height: number }>;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

// Packs boxes of the given sizes into a grid as square as it can be, centred in a box of the returned
// size. Each cell is a centre, and `pad` is a margin kept around the whole grid.
function PackGrid(sizes: readonly { w: number; d: number }[], gap: number, pad: number): { cells: { x: number; z: number }[]; width: number; depth: number }
{
  const count = sizes.length;
  if (count === 0)
  {
    return { cells: [], width: 0, depth: 0 };
  }
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.ceil(count / columns);
  const columnWidths = new Array<number>(columns).fill(0);
  const rowDepths = new Array<number>(rows).fill(0);
  for (let index = 0; index < count; index++)
  {
    const column = index % columns, row = Math.floor(index / columns);
    columnWidths[column] = Math.max(columnWidths[column], sizes[index].w);
    rowDepths[row] = Math.max(rowDepths[row], sizes[index].d);
  }
  const columnStarts: number[] = [];
  let x = pad;
  for (const width of columnWidths)
  {
    columnStarts.push(x);
    x += width + gap;
  }
  const rowStarts: number[] = [];
  let z = pad;
  for (const depth of rowDepths)
  {
    rowStarts.push(z);
    z += depth + gap;
  }
  const cells = sizes.map((_size, index) =>
  {
    const column = index % columns, row = Math.floor(index / columns);
    return { x: columnStarts[column] + columnWidths[column] / 2, z: rowStarts[row] + rowDepths[row] / 2 };
  });
  const width = columnWidths.reduce((sum, value) => sum + value, 0) + gap * (columns - 1) + pad * 2;
  const depth = rowDepths.reduce((sum, value) => sum + value, 0) + gap * (rows - 1) + pad * 2;
  return { cells, width, depth };
}

function BuildingHeight(files: number): number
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

function PlanTray(subsystem: string | null, members: { name: string; files: number }[], input: ICodespaceInput, box: number, gap: number, trayPad: number): ITrayPlan
{
  const open = input.open ?? null;
  const columnCount = Math.ceil(Math.sqrt(members.length));
  const rowCount = Math.ceil(members.length / columnCount);
  const sizes = members.map((member) => (open !== null && open.name === member.name ? { width: open.width, depth: open.depth } : { width: box, depth: box }));
  const columnWidths = new Array<number>(columnCount).fill(0);
  const rowDepths = new Array<number>(rowCount).fill(0);

  for (let index = 0; index < sizes.length; index++)
  {
    const columnIndex = index % columnCount;
    const rowIndex = Math.floor(index / columnCount);
    columnWidths[columnIndex] = Math.max(columnWidths[columnIndex], sizes[index].width);
    rowDepths[rowIndex] = Math.max(rowDepths[rowIndex], sizes[index].depth);
  }

  const columnStarts: number[] = [];
  let x = trayPad;
  for (const width of columnWidths)
  {
    columnStarts.push(x);
    x += width + gap;
  }

  const rowStarts: number[] = [];
  let z = trayPad;
  for (const depth of rowDepths)
  {
    rowStarts.push(z);
    z += depth + gap;
  }

  const width = columnWidths.reduce((sum, value) => sum + value, 0) + gap * (columnCount - 1) + trayPad * 2;
  const depth = rowDepths.reduce((sum, value) => sum + value, 0) + gap * (rowCount - 1) + trayPad * 2;
  const cells = members.map((member, index) =>
  {
    const columnIndex = index % columnCount;
    const rowIndex = Math.floor(index / columnCount);
    return {
      name: member.name,
      dx: columnStarts[columnIndex] + columnWidths[columnIndex] / 2,
      dz: rowStarts[rowIndex] + rowDepths[rowIndex] / 2,
      width: sizes[index].width,
      depth: sizes[index].depth,
      height: BuildingHeight(member.files)
    };
  });

  return { subsystem, width, depth, cells };
}

export function CodespaceLayout(input: ICodespaceInput): ICodespaceLayout
{
  const box = input.box ?? 2.6;
  const gap = input.gap ?? 0.9;
  const trayPad = input.trayPad ?? 0.8;
  const trayGap = input.trayGap ?? 2.4;
  const systemPad = input.systemPad ?? 1.6;
  const systemGap = input.systemGap ?? 5;

  // An operation with no subsystem stands alone on its own tray; the others share the tray of their subsystem.
  const order: string[] = [];
  const bySubsystem = new Map<string, { subsystem: string | null; members: { name: string; files: number }[] }>();
  for (const operation of input.operations)
  {
    const key = operation.subsystem === null ? "\u0000" + operation.name : operation.subsystem;
    let entry = bySubsystem.get(key);
    if (entry === undefined)
    {
      entry = { subsystem: operation.subsystem, members: [] };
      bySubsystem.set(key, entry);
      order.push(key);
    }
    entry.members.push({ name: operation.name, files: operation.files });
  }

  const plans = order.map((key) =>
  {
    const entry = bySubsystem.get(key)!;
    return PlanTray(entry.subsystem, entry.members, input, box, gap, trayPad);
  });

  // Trays are gathered into their system, in the order their subsystems appear. A system is a larger
  // plate under its trays; a tray whose subsystem is in no system, and one in no subsystem, stand in
  // one ungrouped cluster with no plate of its own.
  const systemOf = input.systemOf ?? {};
  const clusters: { name: string | null; plans: ITrayPlan[] }[] = [];
  const clusterIndexOf = new Map<string, number>();
  for (const plan of plans)
  {
    const system = plan.subsystem === null ? null : systemOf[plan.subsystem] ?? null;
    const key = system ?? "\u0000";
    let index = clusterIndexOf.get(key);
    if (index === undefined)
    {
      index = clusters.length;
      clusterIndexOf.set(key, index);
      clusters.push({ name: system, plans: [] });
    }
    clusters[index].plans.push(plan);
  }

  // Each cluster is a grid of its trays, with a margin kept for the system plate when it has a name.
  const clusterGrids = clusters.map((cluster) => PackGrid(cluster.plans.map((plan) => ({ w: plan.width, d: plan.depth })), trayGap, cluster.name === null ? 0 : systemPad));

  // The clusters sit in a wider grid, so each system reads as one block.
  const blocks = PackGrid(clusterGrids.map((grid) => ({ w: grid.width, d: grid.depth })), systemGap, 0);
  const totalWidth = blocks.width;
  const totalDepth = blocks.depth;

  // Where each tray and each system stands, in the campus's centred coordinates.
  const trayPlaces = new Map<ITrayPlan, { x: number; z: number }>();
  const systems: ICodespaceLayout['systems'] = [];
  for (let index = 0; index < clusters.length; index++)
  {
    const cluster = clusters[index], grid = clusterGrids[index], centre = blocks.cells[index];
    const originX = centre.x - grid.width / 2 - totalWidth / 2;
    const originZ = centre.z - grid.depth / 2 - totalDepth / 2;
    if (cluster.name !== null)
    {
      systems.push({ name: cluster.name, x: originX + grid.width / 2, z: originZ + grid.depth / 2, width: grid.width, depth: grid.depth });
    }
    for (let slot = 0; slot < cluster.plans.length; slot++)
    {
      trayPlaces.set(cluster.plans[slot], { x: originX + grid.cells[slot].x, z: originZ + grid.cells[slot].z });
    }
  }

  const trays: ICodespaceLayout['trays'] = [];
  const buildings: ICodespaceLayout['buildings'] = new Map();
  for (const plan of plans)
  {
    const place = trayPlaces.get(plan)!;
    trays.push({ subsystem: plan.subsystem, x: place.x, z: place.z, width: plan.width, depth: plan.depth });
    const left = place.x - plan.width / 2, front = place.z - plan.depth / 2;
    for (const cell of plan.cells)
    {
      buildings.set(cell.name, { x: left + cell.dx, z: front + cell.dz, width: cell.width, depth: cell.depth, height: cell.height });
    }
  }

  return {
    trays,
    systems,
    buildings,
    bounds: { minX: -totalWidth / 2, maxX: totalWidth / 2, minZ: plans.length > 0 ? -totalDepth / 2 : 0, maxZ: totalDepth / 2 }
  };
}

export interface IDataEntry
{
  name: string;
  users: { x: number; z: number }[];
}

export const DATA_SPACING = 1.6;
const DATA_GAP = 2.4;

export function DataCells(bounds: ICodespaceLayout['bounds'], entries: readonly IDataEntry[]): { cells: { name: string; x: number; z: number }[]; bounds: ICodespaceLayout['bounds'] }
{
  const count = entries.length;
  if (count === 0)
  {
    return { cells: [], bounds };
  }

  const columnCount = Math.ceil(Math.sqrt(count));
  const rowCount = Math.ceil(count / columnCount);
  const pitch = DATA_SPACING * Math.sqrt(3) / 2;
  const centreX = (bounds.minX + bounds.maxX) / 2;
  const raw: { x: number; z: number }[] = [];

  for (let index = 0; index < count; index++)
  {
    const rowIndex = Math.floor(index / columnCount);
    const columnIndex = index % columnCount;
    raw.push({ x: (columnIndex - (columnCount - 1) / 2) * DATA_SPACING + (rowIndex % 2 ? DATA_SPACING / 2 : 0), z: bounds.minZ - DATA_GAP - rowIndex * pitch });
  }

  const shift = centreX - raw.reduce((sum, cell) => sum + cell.x, 0) / count;
  const cells = raw.map((cell) => ({ x: cell.x + shift, z: cell.z }));
  // Column by column, nearest the trays first, so neighbours in a column share operations that sit near one another.
  const slots = cells.map((_cell, index) => index).sort((a, b) => cells[a].x - cells[b].x || cells[b].z - cells[a].z || a - b);
  const MeanUserX = (entry: IDataEntry): number => entry.users.reduce((sum, user) => sum + user.x, 0) / entry.users.length;
  const order = entries.map((_entry, index) => index).sort((a, b) =>
  {
    const entryA = entries[a], entryB = entries[b];
    if ((entryA.users.length === 0) !== (entryB.users.length === 0))
    {
      return entryA.users.length === 0 ? 1 : -1;
    }
    return (entryA.users.length ? MeanUserX(entryA) - MeanUserX(entryB) : 0) || a - b;
  });

  const placed = order.map((entryIndex, position) => ({ name: entries[entryIndex].name, x: cells[slots[position]].x, z: cells[slots[position]].z }));
  const half = DATA_SPACING / 2;

  return {
    cells: placed,
    bounds: {
      minX: Math.min(bounds.minX, ...cells.map((cell) => cell.x - half)),
      maxX: Math.max(bounds.maxX, ...cells.map((cell) => cell.x + half)),
      minZ: bounds.minZ - DATA_GAP - (rowCount - 1) * pitch - half,
      maxZ: bounds.maxZ
    }
  };
}
