export interface IPlanePoint { x: number; z: number }

export interface IReliefConcept { name: string; system: string; files: readonly string[] }

export interface IReliefLink { from: string; to: string }

export interface IReliefPoint { x: number; z: number; weight: number; sigma?: number }

export interface IReliefBounds { minX: number; maxX: number; minZ: number; maxZ: number }

export interface IReliefField { bounds: IReliefBounds; cells: number; heights: Float32Array }

export interface IReliefContour { level: number; segments: [IPlanePoint, IPlanePoint][] }

export type ReliefLens = "density" | "churn" | "mismatch";

export const ReliefLenses: readonly ReliefLens[] = ["density", "churn", "mismatch"];

export const ReliefSigma = 4.2;

const MIN_GAP = 8.5;
const REST = 9.5;
const ITERATIONS = 300;
const GROUP_TIE = 0.7;
const GROUP_GAP = 28;

export function ReliefLensOf(raw: unknown): ReliefLens
{
  return ReliefLenses.find((lens) => lens === raw) ?? "density";
}

function tiesOf(concepts: readonly IReliefConcept[], links: readonly IReliefLink[]): number[][]
{
  const index = new Map(concepts.map((concept, i) => [concept.name, i]));
  const ties = concepts.map(() => concepts.map(() => 0));
  const sets = concepts.map((concept) => new Set(concept.files));
  const users = new Map<string, number>();
  for (const set of sets) for (const path of set) users.set(path, (users.get(path) ?? 0) + 1);
  for (let i = 0; i < concepts.length; i++)
  {
    for (let j = i + 1; j < concepts.length; j++)
    {
      let shared = 0;
      for (const path of sets[i]) if (sets[j].has(path)) shared += 1 / Math.max(1, users.get(path)! - 1);
      ties[i][j] = ties[j][i] = Math.min(3, shared);
    }
  }
  for (const link of links)
  {
    const a = index.get(link.from), b = index.get(link.to);
    if (a === undefined || b === undefined || a === b) continue;
    ties[a][b] = ties[b][a] = Math.min(3, ties[a][b] + 0.2);
  }
  return ties;
}

export function ReliefGroups(concepts: readonly IReliefConcept[]): number[]
{
  const ties = tiesOf(concepts, []);
  const label = concepts.map((_, i) => i);
  for (let round = 0; round < 12; round++)
  {
    let moved = false;
    for (let i = 0; i < concepts.length; i++)
    {
      const score = new Map<number, number>();
      for (let j = 0; j < concepts.length; j++)
      {
        if (j === i || ties[i][j] < GROUP_TIE) continue;
        score.set(label[j], (score.get(label[j]) ?? 0) + ties[i][j] + (concepts[i].system === concepts[j].system ? 0.4 : 0));
      }
      let best = label[i], top = score.get(label[i]) ?? 0;
      for (const [l, v] of score) if (v > top + 1e-9 || (Math.abs(v - top) < 1e-9 && l < best)) { best = l; top = v; }
      if (best !== label[i]) { label[i] = best; moved = true; }
    }
    if (!moved) break;
  }
  return label;
}

export function ReliefLayout(concepts: readonly IReliefConcept[], links: readonly IReliefLink[], seed: ReadonlyMap<string, IPlanePoint>): Map<string, IPlanePoint>
{
  const n = concepts.length;
  const pos: IPlanePoint[] = concepts.map((concept, i) =>
  {
    const at = seed.get(concept.name);
    if (at) return { x: at.x, z: at.z };
    const angle = i * 2.399963;
    return { x: Math.cos(angle) * 4 * Math.sqrt(i + 1), z: Math.sin(angle) * 4 * Math.sqrt(i + 1) };
  });
  const ties = tiesOf(concepts, links);
  const group = ReliefGroups(concepts);
  for (let iter = 0; iter < ITERATIONS; iter++)
  {
    const fx = new Array<number>(n).fill(0), fz = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++)
    {
      for (let j = i + 1; j < n; j++)
      {
        let dx = pos[j].x - pos[i].x, dz = pos[j].z - pos[i].z;
        let d = Math.hypot(dx, dz);
        if (d < 1e-6) { dx = Math.cos(i * 1.7 + j); dz = Math.sin(i * 1.7 + j); d = 1; }
        const ux = dx / d, uz = dz / d;
        const tie = ties[i][j];
        let pull = 0;
        if (group[i] === group[j])
        {
          if (d > REST) pull = 0.05 * (0.4 + tie) * (d - REST);
        }
        else if (d < GROUP_GAP) pull = -0.07 * (GROUP_GAP - d);
        if (d < MIN_GAP) pull -= (MIN_GAP - d) * 0.45;
        fx[i] += ux * pull; fz[i] += uz * pull;
        fx[j] -= ux * pull; fz[j] -= uz * pull;
      }
    }
    const centres = new Map<string, { x: number; z: number; n: number }>();
    for (let i = 0; i < n; i++)
    {
      const sys = String(group[i]);
      const c = centres.get(sys) ?? { x: 0, z: 0, n: 0 };
      c.x += pos[i].x; c.z += pos[i].z; c.n++;
      centres.set(sys, c);
    }
    for (let i = 0; i < n; i++)
    {
      const c = centres.get(String(group[i]));
      if (c && c.n > 1)
      {
        fx[i] += (c.x / c.n - pos[i].x) * 0.03;
        fz[i] += (c.z / c.n - pos[i].z) * 0.03;
      }
      fx[i] -= pos[i].x * 0.002;
      fz[i] -= pos[i].z * 0.002;
    }
    for (let i = 0; i < n; i++)
    {
      const len = Math.hypot(fx[i], fz[i]);
      const k = len > 1.2 ? 1.2 / len : 1;
      pos[i].x += fx[i] * k * 0.6;
      pos[i].z += fz[i] * k * 0.6;
    }
  }
  let cx = 0, cz = 0;
  for (const p of pos) { cx += p.x; cz += p.z; }
  if (n > 0) { cx /= n; cz /= n; }
  return new Map(concepts.map((concept, i) => [concept.name, { x: pos[i].x - cx, z: pos[i].z - cz }]));
}

export function ReliefBoundsOf(points: readonly IPlanePoint[], pad: number): IReliefBounds
{
  if (points.length === 0) return { minX: -pad, maxX: pad, minZ: -pad, maxZ: pad };
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of points)
  {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  return { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad };
}

export function ReliefVertical(bounds: IReliefBounds): number
{
  return Math.max(10, Math.min(30, 0.32 * Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ)));
}

export function ReliefField(points: readonly IReliefPoint[], bounds: IReliefBounds, cells: number, normalise = true): IReliefField
{
  const size = cells + 1;
  const heights = new Float32Array(size * size);
  const dx = (bounds.maxX - bounds.minX) / cells, dz = (bounds.maxZ - bounds.minZ) / cells;
  let peak = 0;
  for (let j = 0; j < size; j++)
  {
    const z = bounds.minZ + j * dz;
    for (let i = 0; i < size; i++)
    {
      const x = bounds.minX + i * dx;
      let sum = 0;
      for (const p of points)
      {
        const s = p.sigma ?? ReliefSigma;
        const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
        if (d2 > 36 * s * s) continue;
        sum += p.weight * Math.exp(-d2 / (2 * s * s));
      }
      heights[j * size + i] = sum;
      if (sum > peak) peak = sum;
    }
  }
  const scale = normalise ? (peak > 0 ? 1 / peak : 0) : 1;
  for (let k = 0; k < heights.length; k++) heights[k] = Math.min(1, heights[k] * scale);
  return { bounds, cells, heights };
}

export function ReliefHeightAt(field: IReliefField, x: number, z: number): number
{
  const { bounds, cells } = field, size = cells + 1;
  const u = Math.max(0, Math.min(cells - 1e-9, ((x - bounds.minX) / (bounds.maxX - bounds.minX)) * cells));
  const v = Math.max(0, Math.min(cells - 1e-9, ((z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * cells));
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  const h = field.heights;
  const a = h[j * size + i], b = h[j * size + i + 1], c = h[(j + 1) * size + i], d = h[(j + 1) * size + i + 1];
  return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
}

export function ReliefShade(field: IReliefField, vertical: number): Float32Array
{
  const { bounds, cells } = field, size = cells + 1;
  const dx = (bounds.maxX - bounds.minX) / cells, dz = (bounds.maxZ - bounds.minZ) / cells;
  const light = [-0.4, 0.8, -0.45];
  const len = Math.hypot(light[0], light[1], light[2]);
  const shade = new Float32Array(size * size);
  const at = (i: number, j: number): number => field.heights[Math.max(0, Math.min(cells, j)) * size + Math.max(0, Math.min(cells, i))];
  for (let j = 0; j < size; j++)
  {
    for (let i = 0; i < size; i++)
    {
      const sx = ((at(i + 1, j) - at(i - 1, j)) * vertical) / (2 * dx);
      const sz = ((at(i, j + 1) - at(i, j - 1)) * vertical) / (2 * dz);
      const nl = Math.hypot(sx, 1, sz);
      const dot = (-sx * light[0] + light[1] - sz * light[2]) / (nl * len);
      shade[j * size + i] = Math.max(0, Math.min(1, dot));
    }
  }
  return shade;
}

export function ReliefLevels(count: number): number[]
{
  const levels: number[] = [];
  for (let k = 0; k < count; k++)
  {
    const t = k / Math.max(1, count - 1);
    levels.push(0.025 + 0.955 * (1 - (1 - t) ** 1.35));
  }
  return levels;
}

const CASES: number[][][] = [
  [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [], [[0, 2]], [[3, 2]],
  [[2, 3]], [[0, 2]], [], [[1, 2]], [[1, 3]], [[0, 1]], [[3, 0]], [],
];

export function ReliefContours(field: IReliefField, levels: readonly number[]): IReliefContour[]
{
  const { bounds, cells } = field, size = cells + 1;
  const dx = (bounds.maxX - bounds.minX) / cells, dz = (bounds.maxZ - bounds.minZ) / cells;
  const h = field.heights;
  return levels.map((level) =>
  {
    const segments: [IPlanePoint, IPlanePoint][] = [];
    for (let j = 0; j < cells; j++)
    {
      for (let i = 0; i < cells; i++)
      {
        const v = [h[j * size + i], h[j * size + i + 1], h[(j + 1) * size + i + 1], h[(j + 1) * size + i]];
        const x0 = bounds.minX + i * dx, z0 = bounds.minZ + j * dz;
        const corner = [[x0, z0], [x0 + dx, z0], [x0 + dx, z0 + dz], [x0, z0 + dz]];
        let code = 0;
        for (let c = 0; c < 4; c++) if (v[c] >= level) code |= 1 << c;
        let pairs = CASES[code];
        if (code === 5 || code === 10)
        {
          const centreHigh = (v[0] + v[1] + v[2] + v[3]) / 4 >= level;
          if (code === 5) pairs = centreHigh ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
          else pairs = centreHigh ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]];
        }
        const edge = (e: number): IPlanePoint =>
        {
          const a = e, b = (e + 1) % 4;
          const t = (level - v[a]) / (v[b] - v[a]);
          return { x: corner[a][0] + (corner[b][0] - corner[a][0]) * t, z: corner[a][1] + (corner[b][1] - corner[a][1]) * t };
        };
        for (const [p, q] of pairs) segments.push([edge(p), edge(q)]);
      }
    }
    return { level, segments };
  });
}

type Rgb = [number, number, number];

const SLATE: Rgb = [0.3, 0.62, 0.74];
const AMBER: Rgb = [1, 0.7, 0.26];
const HOT: Rgb = [1, 0.72, 0.28];
const ALARM: Rgb = [0.97, 0.36, 0.2];
const GROUND: Rgb = [0.075, 0.095, 0.125];

function mix(a: Rgb, b: Rgb, t: number): Rgb
{
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export function ReliefContourColor(lens: ReliefLens, level: number, heat: number): [number, number, number, number]
{
  if (lens === "churn")
  {
    const c = mix(SLATE.map((v) => v * 0.7) as Rgb, HOT, heat);
    return [c[0], c[1], c[2], 0.3 + 0.65 * heat];
  }
  if (lens === "mismatch")
  {
    const c = mix(SLATE.map((v) => v * 0.55) as Rgb, ALARM, heat);
    return [c[0], c[1], c[2], 0.22 + 0.75 * heat];
  }
  const c = mix(SLATE, AMBER, (level - 0.08) / 0.42);
  return [c[0], c[1], c[2], 0.6 + 0.4 * level];
}

export function ReliefGroundColor(lens: ReliefLens, shade: number, height: number, heat: number): [number, number, number]
{
  const lift = 0.5 + 0.7 * shade;
  const base = mix(GROUND, [0.12, 0.15, 0.19], height);
  let c: Rgb = [base[0] * lift, base[1] * lift, base[2] * lift];
  if (lens === "churn") c = mix(c, [0.95 * (0.45 + shade * 0.55), 0.5 * (0.45 + shade * 0.55), 0.12], heat);
  else if (lens === "mismatch") c = mix(c, [0.85 * (0.45 + shade * 0.55), 0.16, 0.08], heat);
  return c;
}
