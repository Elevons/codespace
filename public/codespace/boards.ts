import { S } from "../core/state.js";
import { V3, scene, glow } from "../render/scene.js";
import { traceThrough, TRACE_LIFT, TRACE_GAP } from "../render/edges.js";
import { dashPolyline, RimCyan } from "./projection.js";
import { routeCircuit, usingFiles } from "./circuit.js";
import { designTrace } from "../core/rules.js";
import { Box, spreadOf, trail } from "./designconst.js";
import { D, Datum, Gold, Pin, Spot, dataShown, el, pin, unpin } from "./designstate.js";

const pinned = (value: number): number => Math.round(value * 100) / 100;

// The links between a data hexagon and an operation's port: circuit-board traces, flat runs with cut
// corners just above the trays, rather than arcs over the campus.
const GoldMaterials = new Map<number, BABYLON.StandardMaterial>();
function goldMaterial(alpha: number): BABYLON.StandardMaterial
{
  let material = GoldMaterials.get(alpha);
  if (!material)
  {
    material = new BABYLON.StandardMaterial("codespace-gold", scene);
    material.emissiveColor = Gold;
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    material.disableLighting = true;
    material.alpha = alpha;
    material.freeze();
    GoldMaterials.set(alpha, material);
  }
  return material;
}

// A board route: the trace rises from the port to a routing level just above the trays, runs in
// straight lines with cut corners, and drops onto the hexagon — the shape the import wires use, so a
// data path reads as a circuit-board trace rather than an arc over the campus. Links that share a
// port run side by side, `lane` apart, like a bus.
function boardPath(port: BABYLON.Vector3, top: BABYLON.Vector3, lane: number): BABYLON.Vector3[]
{
  const alongX = Math.abs(top.x - port.x) >= Math.abs(top.z - port.z);
  const height = Math.max(port.y, top.y) + TRACE_LIFT;
  const corridor = (alongX ? (port.z + top.z) / 2 : (port.x + top.x) / 2) + lane * TRACE_GAP;
  const points = traceThrough(port, top, height, corridor, alongX);
  return trimPath(points);
}

// Takes out the points that repeat, so a short route never makes a tube with a zero-length step.
function trimPath(points: BABYLON.Vector3[]): BABYLON.Vector3[]
{
  const kept = points.filter((point, index) => index === 0 || V3.DistanceSquared(points[index - 1], point) > 1e-6);
  return kept.length >= 2 ? kept : [];
}

function arrowHead(tip: BABYLON.Vector3, from: BABYLON.Vector3): BABYLON.Mesh
{
  const head = BABYLON.MeshBuilder.CreateCylinder("codespace-arrow", { height: 0.4, diameterTop: 0, diameterBottom: 0.24, tessellation: 8 }, scene);
  const direction = tip.subtract(from).normalize();
  const rotation = new BABYLON.Quaternion();
  BABYLON.Quaternion.FromUnitVectorsToRef(V3.Up(), direction, rotation);
  head.rotationQuaternion = rotation;
  head.position.copyFrom(tip.subtract(direction.scale(0.2)));
  head.material = goldMaterial(1);
  head.isPickable = false;
  return head;
}

function boardMesh(points: BABYLON.Vector3[], dashed: boolean, radius = 0.05): BABYLON.Mesh[]
{
  const pieces = dashed ? dashPolyline(points, 0.5, 0.34) : [points];
  const tubes = pieces.filter((piece) => piece.length >= 2).map((piece) => BABYLON.MeshBuilder.CreateTube("codespace-board", { path: piece, radius, tessellation: 5 }, scene));
  if (tubes.length === 0) return [];
  const merged = tubes.length > 1 ? BABYLON.Mesh.MergeMeshes(tubes, true) : tubes[0];
  if (!merged) return [];
  merged.material = goldMaterial(1);
  merged.isPickable = false;
  return [merged];
}

let boardMeshes: BABYLON.Mesh[] = [];
let boardPins: Pin[] = [];
let boardKey = "";
const TraceY = 0.09;

function traceMeshes(port: BABYLON.Vector3, datum: Datum, kind: "reads" | "writes", lane: number): BABYLON.Mesh[]
{
  if (!D.open.openHome) return [];
  const files = S.DESIGN.data[datum.name]?.files ?? [];
  const users = usingFiles(files, [...D.open.openHome.keys(), ...D.open.openHidden.keys()], S.FILE_EDGES);
  const targets: { x: number; z: number }[] = [];
  const folded = new Map<string, { x: number; z: number; count: number }>();
  for (const path of users)
  {
    const home = D.open.openHome.get(path);
    if (home) { targets.push({ x: home.x, z: home.z }); continue; }
    const band = D.open.openHidden.get(path);
    if (!band) continue;
    const one = folded.get(band.band);
    if (one) one.count++; else folded.set(band.band, { x: band.x, z: band.z, count: 1 });
  }
  for (const one of folded.values())
  {
    targets.push({ x: one.x, z: one.z });
    if (one.count > 1) boardPins.push(pin(el("div", "\u00d7" + one.count, "cp-port"), () => new V3(one.x, TraceY, one.z), "12px,-50%"));
  }
  const circuit = routeCircuit({ port: { x: port.x, z: port.z }, targets, lane });
  if (circuit.lines.length === 0) return [];
  const made: BABYLON.Mesh[] = [];
  const tubes: BABYLON.Mesh[] = [];
  for (const line of circuit.lines)
  {
    const points = line.map((p) => new V3(p.x, TraceY, p.z));
    const pieces = kind === "reads" ? dashPolyline(points, 0.3, 0.2) : [points];
    for (const piece of pieces) if (piece.length >= 2) tubes.push(BABYLON.MeshBuilder.CreateTube("codespace-trace", { path: piece, radius: 0.028, tessellation: 4 }, scene));
  }
  const pads = circuit.pads.map((p) =>
  {
    const pad = BABYLON.MeshBuilder.CreateCylinder("codespace-trace-pad", { height: 0.03, diameter: 0.17, tessellation: 10 }, scene);
    pad.position.set(p.x, TraceY, p.z);
    return pad;
  });
  const merged = BABYLON.Mesh.MergeMeshes([...tubes, ...pads], true);
  if (!merged) return made;
  merged.material = goldMaterial(1);
  merged.isPickable = false;
  glow.addExcludedMesh(merged);
  made.push(merged);
  return made;
}

// The link from a building to each other subsystem its files touch: a dashed cyan line to that subsystem's tray.
let linkMeshes: BABYLON.Mesh[] = [];
let linkMaterial: BABYLON.StandardMaterial | null = null;
function subsystemLinks(spot: Spot): BABYLON.Mesh[]
{
  if (!D.view.codespace) return [];
  linkMaterial ??= (() =>
  {
    const material = new BABYLON.StandardMaterial("codespace-link", scene);
    material.emissiveColor = RimCyan;
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    material.disableLighting = true;
    material.alpha = 0.85;
    return material;
  })();
  const made: BABYLON.Mesh[] = [];
  for (const other of spreadOf(spot.name).others)
  {
    const tray = D.view.codespace.trays.find((one) => one.subsystem === other);
    if (!tray) continue;
    const from = new V3(spot.goalX, 0.05 + spot.height, spot.goalZ), to = new V3(tray.goal.x, 0.14, tray.goal.z);
    const mid = new V3((from.x + to.x) / 2, Math.max(from.y, to.y) + 0.8 + V3.Distance(from, to) * 0.12, (from.z + to.z) / 2);
    const points: BABYLON.Vector3[] = [];
    for (let i = 0; i <= 24; i++)
    {
      const t = i / 24, u = 1 - t;
      points.push(new V3(u * u * from.x + 2 * u * t * mid.x + t * t * to.x, u * u * from.y + 2 * u * t * mid.y + t * t * to.y, u * u * from.z + 2 * u * t * mid.z + t * t * to.z));
    }
    const tubes = dashPolyline(points, 0.45, 0.3).filter((piece) => piece.length >= 2)
      .map((piece) => BABYLON.MeshBuilder.CreateTube("codespace-link", { path: piece, radius: 0.04, tessellation: 4 }, scene));
    const merged = tubes.length > 1 ? BABYLON.Mesh.MergeMeshes(tubes, true) : tubes[0];
    if (!merged) continue;
    merged.material = linkMaterial;
    merged.isPickable = false;
    glow.addExcludedMesh(merged);
    made.push(merged);
  }
  return made;
}

export function disposeBoard(): void
{
  for (const mesh of linkMeshes) mesh.dispose();
  linkMeshes = [];
  for (const mesh of boardMeshes) mesh.dispose();
  boardMeshes = [];
  unpin(boardPins);
  boardPins = [];
  boardKey = "";
}

// A port sits on the front face of a building, or on the front edge of its projection while it is open.
function portAt(spot: Spot, kind: "reads" | "writes"): BABYLON.Vector3
{
  const sign = kind === "reads" ? -1 : 1;
  if (trail.operation === spot.name && D.open.openBox !== null)
    return new V3(D.open.openBox.minX + (D.open.openBox.maxX - D.open.openBox.minX) * (kind === "reads" ? 0.18 : 0.82), 0.16, D.open.openBox.minZ);
  return new V3(spot.goalX + sign * 0.62, 0.02 + spot.height * 0.4, spot.goalZ - Box / 2 - 0.06);
}

function dataTop(datum: Datum): BABYLON.Vector3
{
  return new V3(datum.goalX, 0.36, datum.goalZ);
}

export function syncBoards(): void
{
  if (!D.view.codespace) return;
  const focus = D.hover.active ?? D.hover.hovered;
  const key = (focus ? focus.kind + ":" + focus.name : "") + "|" + D.view.codespace.version + "|" + (D.open.openBox ? [D.open.openBox.minX, D.open.openBox.maxX, D.open.openBox.minZ].map(pinned).join(",") : "") + "|" + D.open.homeVersion + "|" + (D.view.filterView ? "f" : "");
  if (key === boardKey) return;
  disposeBoard();
  boardKey = key;
  if (!focus) return;
  const datumOf = new Map(D.view.codespace.data.map((datum) => [datum.name, datum]));
  const spotOf = new Map(D.view.codespace.spots.map((spot) => [spot.name, spot]));
  const links: { spot: Spot; datum: Datum; kind: "reads" | "writes" }[] = [];
  if (focus.kind === "op")
  {
    const op = S.DESIGN.operations[focus.name];
    const spot = spotOf.get(focus.name);
    if (spot && op)
    {
      linkMeshes = subsystemLinks(spot);
      for (const name of op.reads) { const datum = datumOf.get(name); if (datum && dataShown(name)) links.push({ spot, datum, kind: "reads" }); }
      for (const name of op.writes) { const datum = datumOf.get(name); if (datum && dataShown(name)) links.push({ spot, datum, kind: "writes" }); }
    }
  }
  else
  {
    const datum = datumOf.get(focus.name);
    const trace = designTrace(S.DESIGN.data, S.DESIGN.operations, focus.name);
    if (datum)
    {
      for (const hop of trace.comesFrom) { const spot = spotOf.get(hop.op); if (spot) links.push({ spot, datum, kind: "writes" }); }
      for (const hop of trace.goesTo) { const spot = spotOf.get(hop.op); if (spot) links.push({ spot, datum, kind: "reads" }); }
    }
  }
  const quiet: BABYLON.Mesh[] = [];
  const ports = new Set<string>();
  const lanes = new Map<string, number>();
  for (const { spot, datum, kind } of links)
  {
    const port = portAt(spot, kind);
    const top = dataTop(datum);
    const portKey = spot.name + kind;
    const lane = lanes.get(portKey) ?? 0;
    // The route is built port-to-datum, then reversed for a read so its arrow still lands on the port.
    const routed = boardPath(port, top, lane);
    const points = kind === "reads" ? [...routed].reverse() : routed;
    if (points.length < 2) continue;
    boardMeshes.push(...boardMesh(points, kind === "reads", 0.04));
    boardMeshes.push(arrowHead(points[points.length - 1], points[points.length - 2]));
    if (trail.operation === spot.name && D.open.openBox !== null) quiet.push(...traceMeshes(port, datum, kind, lane));
    lanes.set(portKey, lane + 1);
    if (ports.has(portKey)) continue;
    ports.add(portKey);
    const block = BABYLON.MeshBuilder.CreateBox("codespace-port", { width: 0.56, height: 0.3, depth: 0.14 }, scene);
    block.position.copyFrom(port);
    block.material = goldMaterial(1);
    block.isPickable = false;
    boardMeshes.push(block);
    if (focus.kind === "op")
    {
      const label = el("div", kind === "reads" ? "READS" : "WRITES", "cp-port");
      boardPins.push(pin(label, () => port, kind === "reads" ? "calc(-100% - 12px),-50%" : "12px,-50%"));
    }
  }
  // The glowing board traces, arrows and ports are one draw, and the quiet traces another.
  const joined = (list: BABYLON.Mesh[]): BABYLON.Mesh[] =>
  {
    if (list.length < 2) return list;
    const merged = BABYLON.Mesh.MergeMeshes(list, true);
    return merged ? [merged] : list;
  };
  const quietOne = joined(quiet);
  for (const mesh of quietOne) glow.addExcludedMesh(mesh);
  boardMeshes = [...joined(boardMeshes), ...quietOne];
  for (const mesh of boardMeshes) { mesh.material = goldMaterial(1); mesh.isPickable = false; mesh.doNotSyncBoundingInfo = true; mesh.freezeWorldMatrix(); }
}
