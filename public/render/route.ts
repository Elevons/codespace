import { S } from "../core/state.js";
import { V3 } from "./scene.js";
import { SlateHex } from "../core/tags.js";
import type { IFileRecord, IGraphNode, ITrace } from "../core/types.js";

interface RouteRun
{
  node: number;
  hue: string;
  records: IFileRecord[];
}

// Spreads the files of a shown route along a shallow arc in a clear lane in front of the plan, in
// order, each block held at its own layer's height. The lane sits outside the city's footprint, so
// every block's straight floor strand drops through empty space instead of an unrelated block.
// Files outside the route (and the map when no route is shown) rest back on their own terrace.
// Whether the last frame lifted files onto the route lane, so a settled map can skip this work.
let lifted = false;

function RouteTargets(): void
{
  const trace = S.trace;
  const lifting = trace !== null && trace.trace && trace.paths.length >= 2;

  // With no route shown, and none shown last frame, every file is already home.
  if (!lifting && !lifted)
  {
    return;
  }
  lifted = lifting;

  for (const record of S.fileRecords.values())
  {
    record.target.copyFrom(record.terrace);
  }
  if (!lifting)
  {
    return;
  }

  // Each file is placed once, where the route first reaches it; a later step that comes back to it
  // draws its strand back to the same block.
  const records = [...new Set(trace!.paths)].map((path) => S.fileRecords.get(path)).filter((record): record is IFileRecord => Boolean(record));
  if (records.length < 2)
  {
    return;
  }

  // The plan's middle and its front edge, read from every file's resting spot.
  let min: BABYLON.Vector3 | null = null, max: BABYLON.Vector3 | null = null;
  for (const record of S.fileRecords.values())
  {
    min = min !== null ? V3.Minimize(min, record.terrace) : record.terrace.clone();
    max = max !== null ? V3.Maximize(max, record.terrace) : record.terrace.clone();
  }
  if (min === null)
  {
    return;
  }
  const center = V3.Center(min, max!);
  const span = Math.max(8, records.length * 1.7);
  const frontZ = max!.z + 2.6;

  // A row out along the front, bowed gently away from the city, each block kept at its own layer
  // height, so the order reads as one arc and every straight strand has clear air beneath it.
  for (const [index, record] of records.entries())
  {
    const t = records.length > 1 ? index / (records.length - 1) : 0.5;
    record.target.set(
      center.x + (t - 0.5) * span,
      record.terrace.y,
      frontZ + Math.sin(Math.PI * t) * 0.9);
  }
}

// A colour for each folder holding a file on the shown route, in the order the route first reaches
// it, so a lifted file's strand, its folder's tile, and its folder's name all share one colour.
const ROUTE_HUES = ["#79c0ff", "#d2a8ff", "#ffa657", "#56d4dd", "#e3b341", "#f778ba"];
const NO_HUES = new Map<number, string>();
let hueCache: { trace: ITrace | null; nodes: IGraphNode[] | null; hues: Map<number, string> } =
  { trace: null, nodes: null, hues: NO_HUES };
function RouteFolderHues(): Map<number, string>
{
  const trace = S.trace;
  if (trace === null || !trace.trace)
  {
    return NO_HUES;
  }
  if (hueCache.trace === trace && hueCache.nodes === S.NODES)
  {
    return hueCache.hues;
  }
  const hues = new Map<number, string>();
  for (const path of trace.paths)
  {
    const record = S.fileRecords.get(path);
    if (record !== undefined && !hues.has(record.node))
    {
      hues.set(record.node, ROUTE_HUES[hues.size % ROUTE_HUES.length]);
    }
  }
  // Kept only once the files exist, so a route shown before the map is built is read again.
  if (hues.size > 0)
  {
    hueCache = { trace, nodes: S.NODES, hues };
  }
  return hues;
}

// The shown route cut into runs of consecutive steps from the same folder, each with that folder's
// route colour, so the lane can lay a strip on the floor under every run. A route that leaves a
// folder and comes back gets a second run for it, in the same colour.
function RouteRuns(): RouteRun[]
{
  const trace = S.trace;
  if (trace === null || !trace.trace)
  {
    return [];
  }
  const hues = RouteFolderHues();
  const runs: RouteRun[] = [];
  for (const path of trace.paths)
  {
    const record = S.fileRecords.get(path);
    if (record === undefined)
    {
      continue;
    }
    const last = runs[runs.length - 1];
    if (last !== undefined && last.node === record.node)
    {
      if (!last.records.includes(record))
      {
        last.records.push(record);
      }
    }
    else
    {
      runs.push({ node: record.node, hue: hues.get(record.node) ?? SlateHex, records: [record] });
    }
  }
  return runs;
}

// The middle line of a run's floor strip: under each of its blocks where they stand now, on the
// floor their strands drop to, carried a little past the first and last block.
const STRIP_REACH = 0.65;
function RunLine(run: RouteRun): BABYLON.Vector3[]
{
  const folder = S.NODES[run.node];
  const y = (folder !== undefined && folder.topY !== undefined ? folder.topY : 0) + 0.012;
  const points = run.records.map((record) => new V3(record.shape.position.x, y, record.shape.position.z));
  const first = points[0], last = points[points.length - 1];
  const along = points.length > 1 ? last.subtract(first) : new V3(1, 0, 0);
  if (along.lengthSquared() < 1e-6)
  {
    along.set(1, 0, 0);
  }
  along.normalize();
  return [first.subtract(along.scale(STRIP_REACH)), ...points, last.add(along.scale(STRIP_REACH))];
}

export { ROUTE_HUES, RouteTargets, RouteFolderHues, RouteRuns, RunLine };
