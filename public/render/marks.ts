import { S, IsDesign } from "../core/state.js";
import { ArcPoints, Ellipsis, LinkSlots, MarkSize, PlaceMarks, type IPoint } from "../core/markplace.js";
import { MarkGlyphs, MarkShapes, type MarkShape } from "../data/marks.js";
import type { IFileRecord, ITrace } from "../core/types.js";
import { V3, scene, camera, canvas, MaterialFor, GlowMaterial } from "./scene.js";
import { ROUTE_HUES } from "./route.js";
import { BuildLifts, DisposeLifts, ForgetReports, LiftsOf, LiftVersion } from "./lifts.js";

type Locator = (name: string, out: IPoint) => boolean;

interface IShownMark
{
  mesh: BABYLON.Mesh;
  baseY: number;
  phase: number;
}

type LabelMode = "side" | "center" | "above";

interface IShownLabel
{
  element: HTMLDivElement;
  pos: BABYLON.Vector3;
  mode: LabelMode;
  x: number;
  y: number;
}

interface IBuilt
{
  trace: ITrace;
  nodes: unknown;
  version: number;
  design: boolean;
  records: (IFileRecord | undefined)[];
  coords: Float64Array;
  files: string[];
  fileCoords: Float64Array;
  datums: string[];
  datumCoords: Float64Array;
}

const LinkHex = "#e6edf3";
const LinkRadius = 0.025;
const LinkSegments = 18;
const SpinRate = 0.6;
const BobHeight = 0.05;
const LabelTransform: Record<LabelMode, string> = {
  side: ") translate(10px,-50%)",
  center: ") translate(-50%,-50%)",
  above: ") translate(-50%,-100%)",
};

let locate: Locator = () => false;
let built: IBuilt | null = null;
let marks: IShownMark[] = [];
let meshes: BABYLON.Mesh[] = [];
let labels: IShownLabel[] = [];
let layer: HTMLDivElement | null = null;
let legend: HTMLDivElement | null = null;
let clock = 0;
let lastTrace: ITrace | null = null;
let seen = { alpha: NaN, beta: NaN, radius: NaN, x: NaN, y: NaN, z: NaN, width: 0, height: 0 };
const scratch: IPoint = { x: 0, y: 0, z: 0 };

// The design lens says where it draws a data entry; the shown marks sit on it when it is there.
function SetDatumLocator(find: Locator): void
{
  locate = find;
}

function ShapeMesh(shape: MarkShape): BABYLON.Mesh
{
  const size = MarkSize;
  switch (shape)
  {
    case "sphere": return BABYLON.MeshBuilder.CreateSphere("mark", { diameter: size, segments: 12 }, scene);
    case "cylinder": return BABYLON.MeshBuilder.CreateCylinder("mark", { height: size, diameter: size * 0.8, tessellation: 20 }, scene);
    case "cone": return BABYLON.MeshBuilder.CreateCylinder("mark", { height: size * 1.1, diameterTop: 0, diameterBottom: size, tessellation: 20 }, scene);
    case "torus": return BABYLON.MeshBuilder.CreateTorus("mark", { diameter: size, thickness: size * 0.28, tessellation: 20 }, scene);
    case "capsule": return BABYLON.MeshBuilder.CreateCapsule("mark", { height: size * 1.2, radius: size * 0.32 }, scene);
    default: return BABYLON.MeshBuilder.CreateBox("mark", { size }, scene);
  }
}

// When an explanation names a concept for a shape, every mark of that shape wears the same color for it.
function ConceptColor(trace: ITrace, shape: MarkShape): string | undefined
{
  return trace.concepts[shape] === undefined ? undefined : ROUTE_HUES[MarkShapes.indexOf(shape) % ROUTE_HUES.length];
}

// The key to the shapes of an explanation: each shape worn on the map with the concept it stands for.
function ShowLegend(trace: ITrace): void
{
  const worn = MarkShapes.filter((shape) => trace.concepts[shape] !== undefined && trace.marks.some((mark) => mark.shape === shape));
  if (worn.length === 0)
  {
    return;
  }
  if (legend === null)
  {
    legend = document.createElement("div");
    legend.id = "shown-legend";
    legend.setAttribute("aria-label", "Shapes in this explanation");
    document.body.appendChild(legend);
  }
  legend.textContent = "";
  for (const shape of worn)
  {
    const row = document.createElement("div");
    row.className = "shown-legend-row";
    const glyph = document.createElement("span");
    glyph.className = "glyph";
    glyph.textContent = MarkGlyphs[shape];
    glyph.title = shape;
    glyph.style.color = ConceptColor(trace, shape)!;
    row.appendChild(glyph);
    row.appendChild(document.createTextNode(" " + trace.concepts[shape]!));
    legend.appendChild(row);
  }
}

function LayerOf(): HTMLDivElement
{
  if (layer === null)
  {
    layer = document.createElement("div");
    layer.id = "shown-labels";
    document.body.appendChild(layer);
  }
  return layer;
}

function AddLabel(text: string, pos: BABYLON.Vector3, mode: LabelMode, color: string, title: string): void
{
  const element = document.createElement("div");
  element.className = "shown-label " + mode;
  element.textContent = Ellipsis(text);
  element.title = title;
  element.style.borderLeftColor = color;
  LayerOf().appendChild(element);
  labels.push({ element, pos, mode, x: NaN, y: NaN });
}

function Dispose(): void
{
  DisposeLifts();
  for (const mesh of meshes)
  {
    mesh.dispose();
  }
  for (const label of labels)
  {
    label.element.remove();
  }
  legend?.remove();
  legend = null;
  meshes = [];
  marks = [];
  labels = [];
  built = null;
  seen.alpha = NaN;
}

function Stale(trace: ITrace): boolean
{
  const old = built;
  if (old === null || old.trace !== trace || old.nodes !== S.NODES || old.version !== LiftVersion() || old.design !== IsDesign())
  {
    return true;
  }
  for (const [step, path] of trace.paths.entries())
  {
    const record = S.fileRecords.get(path);
    if (record !== old.records[step])
    {
      return true;
    }
    if (record !== undefined)
    {
      const at = step * 3, target = record.target;
      if (old.coords[at] !== target.x || old.coords[at + 1] !== target.y || old.coords[at + 2] !== target.z)
      {
        return true;
      }
    }
  }
  for (const [index, name] of old.files.entries())
  {
    const at = index * 3, record = S.fileRecords.get(name);
    if (!Object.is(old.fileCoords[at], record?.target.x ?? NaN) || !Object.is(old.fileCoords[at + 1], record?.target.y ?? NaN) || !Object.is(old.fileCoords[at + 2], record?.target.z ?? NaN))
    {
      return true;
    }
  }
  for (const [index, name] of old.datums.entries())
  {
    const found = locate(name, scratch);
    const at = index * 4;
    if ((old.datumCoords[at] === 1) !== found || (found && (old.datumCoords[at + 1] !== scratch.x || old.datumCoords[at + 2] !== scratch.y || old.datumCoords[at + 3] !== scratch.z)))
    {
      return true;
    }
  }
  return false;
}

// Where a row of marks with no anchor on the map waits: out beyond the route's lane, or at the
// map's middle when no route is shown.
function RowPoint(trace: ITrace, records: (IFileRecord | undefined)[]): IPoint
{
  const routed = trace.trace && trace.paths.length >= 2;
  let sumX = 0, count = 0, edge = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const used = routed ? records : [...S.fileRecords.values()];
  for (const record of used)
  {
    if (record === undefined)
    {
      continue;
    }
    const spot = routed ? record.target : record.terrace;
    sumX += spot.x;
    count++;
    edge = Math.max(edge, spot.z);
    minZ = Math.min(minZ, spot.z);
    maxZ = Math.max(maxZ, spot.z);
  }
  if (count === 0)
  {
    return { x: 0, y: 0.6, z: 0 };
  }
  return { x: sumX / count, y: 0.6, z: routed ? edge + 2.6 : (minZ + maxZ) / 2 };
}

function Rebuild(trace: ITrace): void
{
  Dispose();
  const records = trace.paths.map((path) => S.fileRecords.get(path));
  BuildLifts(trace, records);
  const lifts = LiftsOf();
  const coords = new Float64Array(records.length * 3);
  const stepSpots = records.map((record, step): IPoint | null =>
  {
    const lift = lifts.find((one) => one.step === step);
    if (record === undefined)
    {
      return null;
    }
    coords[step * 3] = record.target.x;
    coords[step * 3 + 1] = record.target.y;
    coords[step * 3 + 2] = record.target.z;
    return lift !== undefined ? { x: lift.top.x, y: lift.top.y, z: lift.top.z } : { x: record.target.x, y: record.target.y + record.shape.scaling.y / 2, z: record.target.z };
  });
  for (const lift of lifts)
  {
    AddLabel(lift.block.name, new V3(lift.top.x, lift.top.y + 0.1, lift.top.z), "above", "#79c0ff", lift.path + " · " + lift.block.name);
  }

  const files = [...new Set(trace.marks.flatMap((mark) => "file" in mark.at ? [mark.at.file] : []))];
  const fileCoords = new Float64Array(files.length * 3);
  const fileSpots = new Map<string, IPoint>();
  for (const [index, name] of files.entries())
  {
    const record = S.fileRecords.get(name);
    if (record === undefined)
    {
      continue;
    }
    const spot = { x: record.target.x, y: record.target.y + record.shape.scaling.y / 2, z: record.target.z };
    fileSpots.set(name, spot);
    fileCoords.set([spot.x, spot.y, spot.z], index * 3);
  }
  const datums = [...new Set(trace.marks.flatMap((mark) => "datum" in mark.at ? [mark.at.datum] : []))];
  const datumCoords = new Float64Array(datums.length * 4);
  const datumSpots = new Map<string, IPoint>();
  for (const [index, name] of datums.entries())
  {
    if (locate(name, scratch))
    {
      datumSpots.set(name, { x: scratch.x, y: scratch.y, z: scratch.z });
      datumCoords.set([1, scratch.x, scratch.y, scratch.z], index * 4);
    }
  }
  const placed = PlaceMarks(trace.marks, stepSpots, fileSpots, datumSpots, RowPoint(trace, records));

  const spots = new Map<string, IPoint>();
  const colors = new Map<string, string>();
  for (const [index, mark] of trace.marks.entries())
  {
    const at = placed.get(mark.id)!;
    const color = mark.color ?? ConceptColor(trace, mark.shape) ?? ROUTE_HUES[index % ROUTE_HUES.length];
    const mesh = ShapeMesh(mark.shape);
    mesh.position.set(at.x, at.y, at.z);
    mesh.material = MaterialFor(color, 1, 0.5);
    mesh.isPickable = false;
    if (mark.shape === "torus")
    {
      mesh.rotation.x = 1.1;
    }
    meshes.push(mesh);
    marks.push({ mesh, baseY: at.y, phase: index * 1.7 });
    spots.set(mark.id, at);
    colors.set(mark.id, color);
    AddLabel(mark.means, new V3(at.x, at.y, at.z), "side", color, mark.means);
  }
  AddLinks(trace, spots, colors);
  ShowLegend(trace);
  built = { trace, nodes: S.NODES, version: LiftVersion(), design: IsDesign(), records, coords, files, fileCoords, datums, datumCoords };
}

function AddLinks(trace: ITrace, spots: Map<string, IPoint>, colors: Map<string, string>): void
{
  const slots = LinkSlots(trace.links);
  for (const [index, link] of trace.links.entries())
  {
    const from = spots.get(link.from), to = spots.get(link.to);
    if (from === undefined || to === undefined || link.from === link.to)
    {
      continue;
    }
    const lift = MarkSize * 0.9;
    const path = ArcPoints({ x: from.x, y: from.y + MarkSize * 0.5, z: from.z }, { x: to.x, y: to.y + MarkSize * 0.55, z: to.z }, slots[index], lift, LinkSegments)
      .map((point) => new V3(point.x, point.y, point.z));
    const hex = colors.get(link.from) ?? LinkHex;
    const tube = BABYLON.MeshBuilder.CreateTube("link", { path, radius: LinkRadius, tessellation: 6 }, scene);
    tube.material = GlowMaterial(hex);
    tube.isPickable = false;
    const tip = path[path.length - 1], before = path[path.length - 2];
    const direction = tip.subtract(before).normalize();
    const head = BABYLON.MeshBuilder.CreateCylinder("linkhead", { diameterTop: 0, diameterBottom: LinkRadius * 8, height: LinkRadius * 14, tessellation: 10 }, scene);
    head.material = GlowMaterial(hex);
    head.isPickable = false;
    head.position = tip.subtract(direction.scale(LinkRadius * 7));
    const quaternion = new BABYLON.Quaternion();
    head.rotationQuaternion = quaternion;
    BABYLON.Quaternion.FromUnitVectorsToRef(V3.Up(), direction, quaternion);
    meshes.push(tube, head);
    AddLabel(link.means, path[LinkSegments >> 1].add(new V3(0, 0.12, 0)), "center", hex, link.from + " → " + link.to + ": " + link.means);
  }
}

// Builds the shown block lifts, marks, and links when the show, the map, or a place they stand on
// changes, tears them down when the show ends, and otherwise only turns the marks slowly.
function SyncShown(seconds: number): void
{
  const trace = S.trace;
  if (trace !== lastTrace)
  {
    lastTrace = trace;
    ForgetReports();
  }
  if (trace === null || (trace.marks.length === 0 && trace.blocks.every((name) => name === "")))
  {
    if (built !== null || meshes.length > 0 || LiftsOf().length > 0)
    {
      Dispose();
    }
    return;
  }
  if (Stale(trace))
  {
    Rebuild(trace);
  }
  clock += seconds;
  for (const mark of marks)
  {
    mark.mesh.rotation.y += seconds * SpinRate;
    mark.mesh.position.y = mark.baseY + Math.sin(clock * 1.4 + mark.phase) * BobHeight;
  }
}

// Puts each name beside what it names. Names are placed again only when the camera or the window
// moved, since nothing else about them changes between rebuilds.
function PlaceShownLabels(): void
{
  if (labels.length === 0)
  {
    return;
  }
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const target = camera.target;
  if (seen.alpha === camera.alpha && seen.beta === camera.beta && seen.radius === camera.radius &&
    seen.x === target.x && seen.y === target.y && seen.z === target.z && seen.width === width && seen.height === height)
  {
    return;
  }
  seen = { alpha: camera.alpha, beta: camera.beta, radius: camera.radius, x: target.x, y: target.y, z: target.z, width, height };
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(width, height);
  for (const label of labels)
  {
    const point = V3.Project(label.pos, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    const visible = point.z >= 0 && point.z <= 1;
    label.element.style.display = visible ? "" : "none";
    if (visible)
    {
      label.element.style.transform = "translate(" + point.x.toFixed(1) + "px," + point.y.toFixed(1) + "px" + LabelTransform[label.mode];
    }
  }
}

export { SetDatumLocator, SyncShown, PlaceShownLabels };
