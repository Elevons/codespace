export interface ICampusInput
{
  operations: readonly { name: string; group: string | null; files: number }[];
  data: readonly string[];
  open?: { name: string; width: number; depth: number } | null;
  box?: number;
  gap?: number;
  trayPad?: number;
  trayGap?: number;
}

export interface ICampusLayout
{
  trays: { group: string | null; x: number; z: number; width: number; depth: number }[];
  buildings: Map<string, { x: number; z: number; width: number; depth: number; height: number }>;
  bus: { name: string; x: number; z: number }[];
  busLine: { x0: number; x1: number; z: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

const BUS_SPACING = 3.6;

function buildingHeight(files: number): number
{
  return Math.min(3.2, Math.max(1.6, 1.6 + files * 0.08));
}

interface ITrayPlan
{
  group: string | null;
  width: number;
  depth: number;
  cells: { name: string; dx: number; dz: number; width: number; depth: number; height: number }[];
}

function planTray(group: string | null, members: { name: string; files: number }[], input: ICampusInput, box: number, gap: number, pad: number): ITrayPlan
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
  return { group, width, depth, cells };
}

export function campusLayout(input: ICampusInput): ICampusLayout
{
  const box = input.box ?? 2.6;
  const gap = input.gap ?? 0.9;
  const pad = input.trayPad ?? 0.8;
  const trayGap = input.trayGap ?? 2.4;

  const order: (string | null)[] = [];
  const byGroup = new Map<string | null, { name: string; files: number }[]>();
  for (const op of input.operations)
  {
    let list = byGroup.get(op.group);
    if (!list)
    {
      list = [];
      byGroup.set(op.group, list);
      order.push(op.group);
    }
    list.push({ name: op.name, files: op.files });
  }
  const plans = order.map((group) => planTray(group, byGroup.get(group)!, input, box, gap, pad));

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

  const trays: ICampusLayout['trays'] = [];
  const buildings: ICampusLayout['buildings'] = new Map();
  plans.forEach((plan, i) =>
  {
    const left = colStart[i % cols] + (colWidth[i % cols] - plan.width) / 2 - totalWidth / 2;
    const front = rowStart[Math.floor(i / cols)] + (rowDepth[Math.floor(i / cols)] - plan.depth) / 2 - totalDepth / 2;
    trays.push({ group: plan.group, x: left + plan.width / 2, z: front + plan.depth / 2, width: plan.width, depth: plan.depth });
    for (const cell of plan.cells)
    {
      buildings.set(cell.name, { x: left + cell.dx, z: front + cell.dz, width: cell.width, depth: cell.depth, height: cell.height });
    }
  });

  const minX = -totalWidth / 2;
  const maxX = totalWidth / 2;
  const frontZ = -totalDepth / 2;
  const busZ = frontZ - trayGap;
  const count = input.data.length;
  const spacing = Math.max(BUS_SPACING, count ? totalWidth / count : 0);
  const span = spacing * count;
  const bus = input.data.map((name, i) => ({ name, x: -span / 2 + spacing * (i + 0.5), z: busZ }));
  const busLine = count ? { x0: bus[0].x, x1: bus[count - 1].x, z: busZ } : { x0: minX, x1: maxX, z: busZ };

  return {
    trays,
    buildings,
    bus,
    busLine,
    bounds: {
      minX: Math.min(minX, count ? -span / 2 : minX),
      maxX: Math.max(maxX, count ? span / 2 : maxX),
      minZ: plans.length || count ? busZ : 0,
      maxZ: totalDepth / 2
    }
  };
}
