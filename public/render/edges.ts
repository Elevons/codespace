import { Chosen, S, ChosenFilePath, FilePath, MatchesFilters, HasFilters, InScene, InSpotLayer, IsDesign } from "../core/state.js";
import { MixHex } from "../core/rules.js";
import { V3, scene, GlowMaterial, MaterialFor } from "./scene.js";
import { SlateHex, PulseGreenHex } from "../core/tags.js";
import { RouteFolderHues, RouteRuns, RunLine } from "./route.js";
import type { IFileRecord } from "../core/types.js";

const STRIP_WIDTH = 1.25;

interface IEdge
{
  user: BABYLON.Vector3;
  used: BABYLON.Vector3;
  trace?: BABYLON.Vector3[];
  broken: boolean;
  state: string;
  dim?: boolean;
  bow?: number;
}

interface ITether
{
  points: BABYLON.Vector3[];
  hue: string;
  routed: boolean;
  faded?: boolean;
  lit?: boolean;
}

let edgeLines: BABYLON.Mesh | null = null;
let tetherLines: BABYLON.Mesh | null = null;
let edgeShapes: BABYLON.Mesh[] = [];
let tetherShapes: BABYLON.Mesh[] = [];

interface IFlow { edge: IEdge; bow: number; hex: string }
let flowEdges: IFlow[] = [];
const flowDots: BABYLON.Mesh[] = [];
const flowHexes: string[] = [];
let flowTime = 0;

// The point on a gentle arch from start to end, bowed upward so bundles read as strands.
export function ArchPoint(start: BABYLON.Vector3, end: BABYLON.Vector3, bow: number, t: number): BABYLON.Vector3
{
  const mid = V3.Center(start, end);
  mid.y += bow;
  const u = 1 - t;
  return new V3(
    u * u * start.x + 2 * u * t * mid.x + t * t * end.x,
    u * u * start.y + 2 * u * t * mid.y + t * t * end.y,
    u * u * start.z + 2 * u * t * mid.z + t * t * end.z);
}

// The point at t along an edge, from the imported end to the user: along its circuit trace when it
// has one, else on a plain arch.
function EdgePoint(edge: IEdge, bow: number, t: number): BABYLON.Vector3
{
  if (t >= 1) return edge.user.clone();
  if (edge.trace !== undefined) return PolylinePoint(edge.trace, t);
  return ArchPoint(edge.used, edge.user, bow, t);
}

// The point a fraction t of the way along a run of straight segments, by length.
function PolylinePoint(points: BABYLON.Vector3[], t: number): BABYLON.Vector3
{
  let total = 0;
  for (let index = 1; index < points.length; index++) total += V3.Distance(points[index - 1], points[index]);
  let left = Math.max(0, Math.min(1, t)) * total;
  for (let index = 1; index < points.length; index++)
  {
    const length = V3.Distance(points[index - 1], points[index]);
    if (left <= length && length > 0) return points[index - 1].add(points[index].subtract(points[index - 1]).scale(left / length));
    left -= length;
  }
  return points[points.length - 1].clone();
}

/* --------------------------------------------------- circuit traces ---- */

// A chosen folder's imports are drawn like the traces on a circuit board, so many of them stay
// readable: each rises straight up from its pad to a routing level just above the plates, runs in
// straight lines with cut corners, and drops straight onto the other pad. The traces between the
// chosen folder and one other folder share a corridor and run side by side, like a bus; each bus
// runs at its own small height, so buses that cross pass over one another instead of merging.
const TRACE_LIFT = 0.3, TRACE_LAYER = 0.06, TRACE_GAP = 0.1, TRACE_CHAMFER = 0.3;

function RouteTraces(edges: IEdge[], groups: string[]): void
{
  const buses = new Map<string, number[]>();
  for (const [index, key] of groups.entries())
  {
    const bus = buses.get(key);
    if (bus !== undefined) bus.push(index);
    else buses.set(key, [index]);
  }
  let layer = 0;
  for (const members of buses.values())
  {
    // The bus runs along whichever way its two ends lie farther apart, in a corridor halfway between
    // them the other way, and lifts one routing layer above the bus before it.
    let dx = 0, dz = 0, middle = 0;
    for (const index of members)
    {
      const { used, user } = edges[index];
      dx += Math.abs(user.x - used.x);
      dz += Math.abs(user.z - used.z);
    }
    const alongX = dx >= dz;
    for (const index of members) middle += alongX ? (edges[index].used.z + edges[index].user.z) / 2 : (edges[index].used.x + edges[index].user.x) / 2;
    middle /= members.length;
    // Lanes are ordered by where each trace starts across the bus, so neighbours never cross.
    const ordered = [...members].sort((first, second) => alongX ? edges[first].used.z - edges[second].used.z : edges[first].used.x - edges[second].used.x);
    for (const [lane, index] of ordered.entries())
    {
      const edge = edges[index];
      const corridor = middle + (lane - (ordered.length - 1) / 2) * TRACE_GAP;
      const height = Math.max(edge.used.y, edge.user.y) + TRACE_LIFT + layer * TRACE_LAYER;
      edge.trace = TraceThrough(edge.used, edge.user, height, corridor, alongX);
    }
    layer++;
  }
}

function TraceThrough(from: BABYLON.Vector3, to: BABYLON.Vector3, height: number, corridor: number, alongX: boolean): BABYLON.Vector3[]
{
  const corners = alongX
    ? [new V3(from.x, height, from.z), new V3(from.x, height, corridor), new V3(to.x, height, corridor), new V3(to.x, height, to.z)]
    : [new V3(from.x, height, from.z), new V3(corridor, height, from.z), new V3(corridor, height, to.z), new V3(to.x, height, to.z)];
  // Drop corners that do not turn, so a trace already on its corridor is one straight run.
  const level: BABYLON.Vector3[] = [];
  for (const point of corners) if (level.length === 0 || V3.Distance(level[level.length - 1], point) > 1e-3) level.push(point);
  const cut: BABYLON.Vector3[] = [level[0]];
  for (let index = 1; index < level.length - 1; index++)
  {
    const before = level[index - 1], at = level[index], after = level[index + 1];
    const into = at.subtract(before), out = after.subtract(at);
    const radius = Math.min(TRACE_CHAMFER, V3.Distance(before, at) / 2, V3.Distance(at, after) / 2);
    cut.push(at.subtract(into.normalize().scale(radius)), at.add(out.normalize().scale(radius)));
  }
  if (level.length > 1) cut.push(level[level.length - 1]);
  return [from.clone(), ...cut, to.clone()];
}

// The middle of a file box's top, where a route's or an import graph's wire meets it.
function TopOf(record: IFileRecord): BABYLON.Vector3
{
  const position = record.shape.position;
  return new V3(position.x, position.y + record.shape.scaling.y / 2 + 0.03, position.z);
}

// Whether one file using another points up the layers the repository declares.
function PointsUp(userPath: string, usedPath: string): boolean
{
  const user = S.FILE_LAYERS.get(userPath), used = S.FILE_LAYERS.get(usedPath);
  return user !== undefined && used !== undefined && S.LAYERS.indexOf(user) < S.LAYERS.indexOf(used);
}

// Whether the map shows a route or set of files. An explanation alone (marks with no files) changes no wire.
function HasRoute(): boolean
{
  return S.trace !== null && S.trace.paths.length > 0;
}

// The import wires, drawn only for what is chosen so the map stays readable. A chosen folder's
// imports in and out are one strand per file import, from the imported file's tether pad to the pad
// of the file that uses it; between folders the strand follows the folder tree, so a folder's imports
// from one region travel together and fan out to their files. Chosen files' own imports arch
// straight from box to box instead, with nothing drawn on the pads; with several chosen, every one
// of their imports is drawn. Nothing chosen draws no wires, and while a route is shown a chosen file's wires reach only the route's files; the layer breaks
// (collectBreaks) still show. A chosen file shows only its own imports, not its folder's as well.
// Without declared layers, an import into a folder nested deeper is drawn as a break; with them,
// it is a file using a higher layer.
function CollectEdges(chosen: ReadonlySet<string> | null, folderChosen: boolean): IEdge[]
{
  const result: IEdge[] = [];
  // A chosen block keeps the wires it names bright and starts them at its own floor; the rest fade.
  const openPath = chosen !== null ? FilePath(Chosen.node, Chosen.file) : null;
  const openReport = openPath === null ? undefined : S.BLOCKS.get(openPath);
  const chosenBlock = openReport !== undefined && Chosen.block >= 0 ? openReport.blocks[Chosen.block] : undefined;
  const brightImports = new Set(chosenBlock?.imports ?? []);
  const usedAnchor = openReport?.blocks.find((block) => block.kind !== "import");
  const onUsedAnchor = chosenBlock !== undefined && chosenBlock === usedAnchor;
  // The bus each chosen folder's wire joins: its direction and the folder at its other end.
  const busOf: string[] = [];
  if (folderChosen || chosen !== null)
  {
    for (const [from, to] of S.FILE_EDGES)
    {
      const userRecord = S.fileRecords.get(from), usedRecord = S.fileRecords.get(to);
      if (userRecord === undefined || usedRecord === undefined || !InScene(from) || !InScene(to)) continue;
      // A folder's wires are the imports crossing its edge; a file's are its own, inside its folder too.
      let state: string;
      if (chosen !== null)
      {
        if (chosen.has(from) === false && chosen.has(to) === false) continue;
        // While a route is shown, a chosen file keeps only its wires to the route's own files, so the
        // route is not lost under wires to files it does not visit.
        if (HasRoute() && (S.trace!.set.has(from) === false || S.trace!.set.has(to) === false)) continue;
        state = chosen.has(from) ? "out" : "in";
      }
      else
      {
        if (userRecord.node === usedRecord.node || (userRecord.node !== Chosen.node && usedRecord.node !== Chosen.node)) continue;
        state = userRecord.node === Chosen.node ? "out" : "in";
      }
      const user = S.NODES[userRecord.node], used = S.NODES[usedRecord.node];
      if (user === undefined || used === undefined || user.hidden || used.hidden || user.cx === undefined || used.cx === undefined) continue;
      const broken = S.LAYERS.length > 0 ? PointsUp(from, to) : user.rank < used.rank;
      // A chosen file's wires join its floors when it is open, and its box until then,
      // with nothing drawn on the folder pads. A chosen block dims the wires that are not its own.
      if (chosen !== null)
      {
        let dim = false;
        if (chosenBlock !== undefined && openPath !== null)
        {
          if (from === openPath) dim = brightImports.has(to) === false;
          else if (to === openPath) dim = onUsedAnchor === false;
          else dim = true;
        }
        const user = dim === false && chosenBlock !== undefined && from === openPath && S.floorAnchors?.chosen !== null && S.floorAnchors?.chosen !== undefined
          ? S.floorAnchors.chosen
          : WireEnd(userRecord, "user");
        result.push({ user, used: WireEnd(usedRecord, "used", from), broken, state, dim });
        continue;
      }
      const userPad = FootOf(userRecord), usedPad = FootOf(usedRecord);
      if (userPad === null || usedPad === null) continue;
      result.push({ user: userPad, used: usedPad, broken, state });
      busOf.push(state + ":" + (state === "out" ? usedRecord.node : userRecord.node));
    }
    if (folderChosen) RouteTraces(result, busOf);
  }

  // The files on a shown route also keep the imports between them, so the route reads as a
  // line graph, not only a chain. The blue wires sit under the green steps of the route.
  if (HasRoute() && S.trace!.set.size > 1)
  {
    for (const [from, to] of S.FILE_EDGES)
    {
      if (from === to || S.trace!.set.has(from) === false || S.trace!.set.has(to) === false) continue;
      const userRecord = S.fileRecords.get(from), usedRecord = S.fileRecords.get(to);
      if (userRecord === undefined || usedRecord === undefined || !InScene(from) || !InScene(to)) continue;
      result.push({ user: TopOf(userRecord), used: TopOf(usedRecord), broken: false, state: "import" });
    }
  }

  // A code path being traced (S.trace): a strand from each file to the next, in order. Each
  // strand leaves the top of one block and lands on the top of the next, arching clear of the
  // blocks between, so its arrowhead sits in view instead of buried in the block's middle.
  if (HasRoute() && S.trace!.trace)
  {
    for (let index = 0; index + 1 < S.trace!.paths.length; index++)
    {
      const from = S.fileRecords.get(S.trace!.paths[index]), to = S.fileRecords.get(S.trace!.paths[index + 1]);
      if (from === undefined || to === undefined || from === to) continue;
      const used = TopOf(from), user = TopOf(to);
      const length = V3.Distance(used, user);
      result.push({ user, used, broken: false, state: "trace",
        bow: Math.min(5, Math.max(1.1, 0.35 * length + 0.6)) });
    }
  }

  return result;
}

// Where one end of a chosen file's wire meets the file: the floor that carries the block
// when the file is open, and the middle of its box otherwise.
function WireEnd(record: IFileRecord, role: "user" | "used", otherPath?: string): BABYLON.Vector3
{
  const anchors = S.floorAnchors;
  if (anchors !== null && anchors.path === record.path)
  {
    // An import into the open file lands on the block that declares the name the importer takes.
    // A function or class is preferred over a constants or types group when it takes several.
    if (role === "used" && otherPath !== undefined)
    {
      const rankOfKind = (kind: string | undefined): number =>
      {
        if (kind === "function" || kind === "class") return 0;
        if (kind === "type") return 1;
        if (kind === "constant") return 2;
        return 3;
      };
      const found = (S.FILE_IMPORT_NAMES.get(otherPath)?.get(record.path) ?? [])
        .map((name) => ({ name, point: anchors.points.get(name), kind: anchors.kinds.get(name) }))
        .filter((item): item is { name: string, point: BABYLON.Vector3, kind: string | undefined } => item.point !== undefined)
        .sort((first, second) => rankOfKind(first.kind) - rankOfKind(second.kind));
      if (found.length > 0) return found[0].point;
    }
    return role === "used" ? anchors.used : anchors.user;
  }
  return record.shape.position;
}

interface IBreak { user: BABYLON.Vector3; used: BABYLON.Vector3; lit: boolean; from: number; to: number }

// Where a file's tether meets its folder's plate: the spot under its box, on the floor.
function FootOf(record: IFileRecord): BABYLON.Vector3 | null
{
  const folder = S.NODES[record.node];
  if (folder === undefined || folder.topY === undefined) return null;
  return new V3(record.shape.position.x, folder.topY + 0.012, record.shape.position.z);
}

// Every file import that points up the declared layers, foot to foot on the folder plates. The
// chosen file's or folder's own breaks are left out, since CollectEdges draws them as its wires.
function CollectBreaks(chosen: ReadonlySet<string> | null, folderChosen: boolean): IBreak[]
{
  const result: IBreak[] = [];
  if (S.LAYERS.length === 0) return result;
  for (const [from, to] of S.FILE_EDGES)
  {
    if (!PointsUp(from, to) || (chosen !== null && (chosen.has(from) || chosen.has(to)))) continue;
    const user = S.fileRecords.get(from), used = S.fileRecords.get(to);
    if (user === undefined || used === undefined) continue;
    if (folderChosen && user.node !== used.node && (user.node === Chosen.node || used.node === Chosen.node)) continue;
    const a = FootOf(user), b = FootOf(used);
    if (a === null || b === null) continue;
    const lit = ((MatchesFilters(from) && InSpotLayer(from)) || (MatchesFilters(to) && InSpotLayer(to))) && !HasRoute() &&
      (S.focusSet === null || S.focusSet.has(user.node) || S.focusSet.has(used.node));
    result.push({ user: a, used: b, lit, from: user.node, to: used.node });
  }
  return result;
}

// The colour of each point along a break's trace, fading in from the imported side to the file that
// uses it, so direction reads without an arrowhead per line.
function BreakTraceColors(points: BABYLON.Vector3[], start: number, end: number): BABYLON.Color4[]
{
  const reach: number[] = [0];
  for (let index = 1; index < points.length; index++) reach.push(reach[index - 1] + V3.Distance(points[index - 1], points[index]));
  const total = reach[reach.length - 1];
  return points.map((_point, index) =>
  {
    const fraction = total > 0 ? reach[index] / total : 1;
    return new BABYLON.Color4(0.97, 0.32, 0.29, start + (end - start) * fraction);
  });
}

// A straight strand from a file down to its folder's floor. A file on a route has been drawn out
// to a clear lane off the city, so its strand drops plumb in the lane and then runs along the floor
// back to the spot it normally stands on, in its folder's route colour, so each lifted file still
// reads as part of its folder. While a route is shown, every other strand fades back.
function CollectTethers(): ITether[]
{
  const tethers: ITether[] = [];
  if (IsDesign()) return tethers;
  const hues = RouteFolderHues();
  const active = HasRoute() || S.focusSet !== null || S.spotLayer !== null || HasFilters();
  for (const record of S.fileRecords.values())
  {
    const folder = S.NODES[record.node];
    if (folder === undefined || folder.topY === undefined) continue;
    const lit = MatchesFilters(record.path) && InSpotLayer(record.path) && (!HasRoute() || S.trace!.set.has(record.path)) && (S.focusSet === null || S.focusSet.has(record.node));
    const position = record.shape.position;
    const bottomY = position.y - record.shape.scaling.y / 2;
    const routed = HasRoute() && S.trace!.trace && S.trace!.set.has(record.path);
    const anchorY = folder.topY;
    if (routed && record.terrace)
    {
      const floor = new V3(position.x, folder.topY, position.z);
      const home = new V3(record.terrace.x, folder.topY, record.terrace.z);
      const points = [new V3(position.x, bottomY, position.z), floor];
      if (V3.Distance(floor, home) > 0.05) points.push(home);
      if (bottomY - folder.topY < 0.05 && points.length < 3) continue;
      tethers.push({ points, hue: hues.get(record.node) || SlateHex, routed: true, lit: true });
      continue;
    }
    if (bottomY - anchorY < 0.05) continue;
    tethers.push({ points: [new V3(position.x, bottomY, position.z), new V3(position.x, anchorY, position.z)], hue: SlateHex,
      routed: false, faded: HasRoute() && S.trace!.trace, lit: active && lit });
  }
  return tethers;
}

// The tethers: a file that floats above the ground is tied straight down to its plate. The map
// draws none; an open projection has its own drop lines.
// They are batched into one line system, because a tube and a disc per file was the single
// heaviest part of a redraw on a large map. Only a routed file keeps its own tube.
function DrawTethers(): void
{
  if (tetherLines !== null) tetherLines.dispose();
  tetherLines = null;
  for (const shape of tetherShapes) shape.dispose();
  tetherShapes = [];
  const pillarLines: BABYLON.Vector3[][] = [], pillarColors: BABYLON.Color4[][] = [];
  const FOOT_SEGMENTS = 10;
  for (const { points, hue, routed, faded, lit } of CollectTethers())
  {
    if (routed)
    {
      const tube = BABYLON.MeshBuilder.CreateTube("tether", { path: points, radius: 0.018, tessellation: 5 }, scene);
      tube.material = MaterialFor(hue, 0.85, 0.5);
      tube.isPickable = false;
      tetherShapes.push(tube);

      const foot = points[points.length - 1];
      const disc = BABYLON.MeshBuilder.CreateDisc("tether-foot", { radius: 0.16, tessellation: 16, sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(foot.x, foot.y + 0.006, foot.z);
      disc.material = MaterialFor(hue, 0.95, 0.6);
      disc.isPickable = false;
      tetherShapes.push(disc);
      continue;
    }

    let alpha = 0.05;
    if (faded) alpha = 0.025;
    else if (lit) alpha = 0.3;
    const shade = new BABYLON.Color4(0.55, 0.64, 0.75, alpha);
    pillarLines.push(points);
    pillarColors.push(points.map(() => shade));
    // A thin ring where the pillar meets the floor, only for the files bright enough to read.
    if (lit && !faded)
    {
      const foot = points[points.length - 1];
      const ring: BABYLON.Vector3[] = [];
      for (let index = 0; index <= FOOT_SEGMENTS; index++)
      {
        const angle = (index / FOOT_SEGMENTS) * Math.PI * 2;
        ring.push(new V3(foot.x + Math.cos(angle) * 0.11, foot.y + 0.006, foot.z + Math.sin(angle) * 0.11));
      }
      pillarLines.push(ring);
      pillarColors.push(ring.map(() => new BABYLON.Color4(0.55, 0.64, 0.75, Math.min(1, alpha * 1.6))));
    }
  }
  if (pillarLines.length > 0)
  {
    tetherLines = BABYLON.MeshBuilder.CreateLineSystem("tethers", { lines: pillarLines, colors: pillarColors, useVertexAlpha: true }, scene);
    tetherLines.isPickable = false;
  }
}

// Under the route's lane, a strip on the floor for each run of steps from one folder, in that
// folder's colour, so the blocks that belong together read as a group where they stand.
function DrawRouteStrips(): void
{
  for (const run of RouteRuns())
  {
    const line = RunLine(run);
    const left: BABYLON.Vector3[] = [], right: BABYLON.Vector3[] = [];
    for (const [index, point] of line.entries())
    {
      const ahead = line[Math.min(index + 1, line.length - 1)], behind = line[Math.max(index - 1, 0)];
      const tangent = ahead.subtract(behind);
      tangent.y = 0;
      if (tangent.lengthSquared() < 1e-6) tangent.set(1, 0, 0);
      tangent.normalize();
      const side = new V3(-tangent.z, 0, tangent.x).scale(STRIP_WIDTH / 2);
      left.push(point.add(side));
      right.push(point.subtract(side));
    }
    const strip = BABYLON.MeshBuilder.CreateRibbon("route-strip", { pathArray: [left, right], sideOrientation: BABYLON.Mesh.DOUBLESIDE }, scene);
    strip.material = MaterialFor(run.hue, 0.16, 0.5);
    strip.isPickable = false;
    tetherShapes.push(strip);
    const rim = BABYLON.MeshBuilder.CreateLines("route-strip-rim", { points: [...left, ...right.slice().reverse(), left[0]] }, scene);
    rim.color = BABYLON.Color3.FromHexString(run.hue);
    rim.alpha = 0.85;
    rim.isPickable = false;
    tetherShapes.push(rim);
  }
}

// Redraws every import: quiet hairlines for the crowd, and solid strands with
// arrowheads for the chosen block's imports and for every layer break.
function RebuildEdges(): void
{
  if (edgeLines !== null) edgeLines.dispose();
  edgeLines = null;
  for (const shape of edgeShapes) shape.dispose();
  edgeShapes = [];
  flowEdges = [];
  DrawTethers();
  if (IsDesign()) return;

  // What is chosen is the same for the wires and the layer breaks, so it is worked out once here.
  const folderChosen = Chosen.node >= 0 && Chosen.file < 0 && !HasRoute();
  const fileChosen = ChosenFilePath();
  const chosen = fileChosen === null ? null : new Set([fileChosen, ...Chosen.extras]);

  // Every wire is for something chosen (a folder, a file, or a route), so each is a solid strand
  // with a travelling dot: green along a route, red for a layer break, blue going out, amber coming in.
  // A wire that belongs to another block when one is chosen is drawn faint, with no travelling dot.
  const lines: BABYLON.Vector3[][] = [], colors: BABYLON.Color4[][] = [];
  for (const edge of CollectEdges(chosen, folderChosen))
  {
    const length = V3.Distance(edge.user, edge.used);
    const bow = edge.bow !== undefined ? edge.bow : Math.min(6, 0.25 * length + 0.3);
    const state = edge.state;
    let hex: string;
    if (state === "trace") hex = PulseGreenHex;
    else if (state === "import") hex = "#79c0ff";
    else if (edge.broken) hex = "#f85149";
    else if (state === "out") hex = "#58a6ff";
    else hex = "#d29922";
    // The route's line graph is a thin stranded hint, with no travelling dot to compete with the steps.
    if (state === "import")
    {
      AddStrand(edge, bow, hex, 0.028);
      continue;
    }
    if (edge.dim === true)
    {
      AddStrand(edge, bow, MixHex(hex, "#000000", 0.35), 0.02);
      continue;
    }
    AddStrand(edge, bow, hex, state === "trace" ? 0.04 : 0.05);
    flowEdges.push({ edge, bow, hex });
  }
  // Layer breaks: a thin red line from tether foot to tether foot, brightening toward the file
  // that uses the import, so direction reads without an arrowhead per line. Each follows the same
  // circuit routing as a chosen folder's traces, so a break bends with the rest of the wiring
  // instead of cutting straight across the plates.
  const breaks = CollectBreaks(chosen, folderChosen);
  const breakEdges: IEdge[] = breaks.map(({ user, used }) => ({ user, used, broken: true, state: "break" }));
  RouteTraces(breakEdges, breaks.map(({ from, to }) => `break:${Math.min(from, to)}>${Math.max(from, to)}`));
  for (const [index, { user, used, lit }] of breaks.entries())
  {
    const base = lit ? 0.85 : 0.08;
    const trace = breakEdges[index].trace ?? [used, user];
    lines.push(trace);
    colors.push(BreakTraceColors(trace, base * 0.35, base));
  }
  if (lines.length > 0)
  {
    edgeLines = BABYLON.MeshBuilder.CreateLineSystem("edges", { lines, colors, useVertexAlpha: true }, scene);
    edgeLines.isPickable = false;
  }

  DrawRouteStrips();
}

// One solid strand from the imported end to the user, with an arrowhead where it is used.
// A trace's strand follows its straight runs exactly; any other is sampled along its curve.
// The strand and its arrowhead are both drawn at half the given radius, a hairline that leaves the map readable.
function AddStrand(edge: IEdge, bow: number, hex: string, given: number): void
{
  const radius = given / 2;
  const path: BABYLON.Vector3[] = [];
  if (edge.trace !== undefined) path.push(...edge.trace);
  else for (let index = 0; index <= 20; index++) path.push(EdgePoint(edge, bow, index / 20));
  const tube = BABYLON.MeshBuilder.CreateTube("strand", { path, radius, tessellation: 6 }, scene);
  tube.material = GlowMaterial(hex);
  tube.isPickable = false;
  edgeShapes.push(tube);

  const tip = path[path.length - 1];
  let before = path[path.length - 2];
  for (let index = path.length - 2; index >= 0 && V3.Distance(path[index], tip) < 1e-3; index--) before = path[Math.max(0, index - 1)];
  const direction = tip.subtract(before).normalize();
  const head = BABYLON.MeshBuilder.CreateCylinder("arrow", { diameterTop: 0, diameterBottom: radius * 7, height: radius * 10, tessellation: 8 }, scene);
  head.material = GlowMaterial(hex);
  head.isPickable = false;
  head.position = tip.subtract(direction.scale(radius * 9));
  const quaternion = new BABYLON.Quaternion();
  head.rotationQuaternion = quaternion;
  BABYLON.Quaternion.FromUnitVectorsToRef(V3.Up(), direction, quaternion);
  edgeShapes.push(head);
}

// Moves one small dot along each solid strand, from the imported side to the side that uses it,
// so an import's direction reads even before you notice the arrowhead.
export function UpdateFlow(seconds: number): void
{
  flowTime += seconds;
  const shownCount = Math.min(flowEdges.length, 64);
  for (let index = 0; index < shownCount; index++)
  {
    const { edge, bow, hex } = flowEdges[index];
    let dot = flowDots[index];
    if (dot === undefined)
    {
      dot = BABYLON.MeshBuilder.CreateSphere("flow", { diameter: 0.14, segments: 6 }, scene);
      dot.isPickable = false;
      flowDots.push(dot);
    }
    if (flowHexes[index] !== hex)
    {
      dot.material = GlowMaterial(hex);
      flowHexes[index] = hex;
    }
    const speed = 0.22 + 0.015 * Math.min(20, V3.Distance(edge.used, edge.user));
    const t = (flowTime * speed + index * 0.137) % 1;
    dot.position.copyFrom(EdgePoint(edge, bow, t));
    dot.isVisible = true;
  }
  for (let index = shownCount; index < flowDots.length; index++) flowDots[index].isVisible = false;
}

export { RebuildEdges, TraceThrough, TRACE_LIFT, TRACE_GAP };
