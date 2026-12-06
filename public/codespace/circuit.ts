interface ICircuitPoint
{
  x: number;
  z: number;
}

interface ICircuitInput
{
  port: ICircuitPoint;
  targets: readonly ICircuitPoint[];
  lane?: number;
}

interface ICircuit
{
  lines: ICircuitPoint[][];
  pads: ICircuitPoint[];
}

const Lane = 0.16;
const Corner = 0.22;
const Same = 1e-3;

export function RouteCircuit(input: ICircuitInput): ICircuit
{
  const { port, targets } = input;
  if (targets.length === 0)
  {
    return { lines: [], pads: [] };
  }
  const trunkX = port.x + (input.lane ?? 0) * Lane;
  const rows = new Map<number, number[]>();
  for (const target of targets)
  {
    const key = Math.round(target.z / Same);
    const row = rows.get(key);
    if (row !== undefined)
    {
      row.push(target.x);
    }
    else
    {
      rows.set(key, [target.x]);
    }
  }
  const zs = [...rows.keys()].map((key) => key * Same).sort((a, b) => a - b);
  const farZ = Math.max(zs[zs.length - 1], port.z);
  const pads: ICircuitPoint[] = [{ x: port.x, z: port.z }];
  const lines: ICircuitPoint[][] = [];

  const trunk: ICircuitPoint[] = [{ x: port.x, z: port.z }];
  if (Math.abs(trunkX - port.x) > Same)
  {
    trunk.push({ x: trunkX, z: port.z });
  }

  const farXs = (rows.get(Math.round(zs[zs.length - 1] / Same)) ?? []).map((x) => x - trunkX).filter((dx) => Math.abs(dx) > Same);
  const sides = new Set(farXs.map((dx) => Math.sign(dx)));
  const lastRow = zs[zs.length - 1] >= port.z - Same;
  const chamfer = lastRow && sides.size === 1 && farXs.length === 1 && Math.abs(farXs[0]) > Corner * 2 && farZ - port.z > Corner * 2;

  for (const z of zs)
  {
    const xs = rows.get(Math.round(z / Same)) ?? [];
    const leftEdge = Math.min(trunkX, ...xs), rightEdge = Math.max(trunkX, ...xs);
    const isFar = Math.abs(z - zs[zs.length - 1]) < Same;
    if (isFar && chamfer)
    {
      const dir = Math.sign(farXs[0]);
      trunk.push({ x: trunkX, z: z - Corner }, { x: trunkX + dir * Corner, z }, { x: xs.find((x) => Math.abs(x - trunkX) > Same) ?? trunkX, z });
      pads.push({ x: trunk[trunk.length - 1].x, z });
      continue;
    }
    if (z > port.z + Same || Math.abs(z - port.z) <= Same)
    {
      pads.push({ x: trunkX, z });
    }
    if (leftEdge < trunkX - Same)
    {
      lines.push([{ x: trunkX, z }, { x: leftEdge, z }]);
    }
    if (rightEdge > trunkX + Same)
    {
      lines.push([{ x: trunkX, z }, { x: rightEdge, z }]);
    }
    for (const x of xs)
    {
      if (Math.abs(x - trunkX) > Same)
      {
        pads.push({ x, z });
      }
      else
      {
        pads.push({ x: trunkX, z });
      }
    }
  }
  if (!chamfer && farZ > trunk[trunk.length - 1].z + Same)
  {
    trunk.push({ x: trunkX, z: farZ });
  }
  lines.unshift(trunk);
  return { lines: lines.filter((line) => line.length >= 2), pads };
}

export function UsingFiles(
  dataFiles: readonly string[],
  candidates: readonly string[],
  edges: readonly (readonly [string, string])[],
): string[]
{
  const defining = new Set(dataFiles);
  const importers = new Set<string>();
  for (const [importer, imported] of edges)
  {
    if (defining.has(imported))
    {
      importers.add(importer);
    }
  }
  return candidates.filter((path) => defining.has(path) || importers.has(path));
}
