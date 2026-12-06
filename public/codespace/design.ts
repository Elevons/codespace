import { S, V3, scene, camera, canvas, colorFor, layerRank, CODESPACE_ALPHA, CODESPACE_FOV, CITY_FOV, DEFAULT_ALPHA, DEFAULT_BETA, render, renderEdges, fileIndex, glow, hasFilters, inScene, revealFiles, filePath } from "../core/state.js";
import type { CamGoal } from "../core/types.js";
import { centerView, clearOfPanel, buildLayerPlanes, setDesignBounds, sceneryMeshes, registerPulseHost } from "../render/meshes.js";
import { build } from "../render/city.js";
import { pickFile, coverBoxes, showOnly } from "../render/boxes.js";
import { buildSlabs, type ISlabs } from "../render/slabs.js";
import { Batch } from "../render/batch.js";
import { traceThrough, TRACE_LIFT, TRACE_GAP } from "../render/edges.js";
import { revealOutliner, renderOutliner, select, selectFile } from "../panels/panels.js";
import { openDiff } from "../panels/diff.js";
import { pickFloor } from "../render/floors.js";
import { drillLayout, drillCrumbs, trayOperations, defaultOpen, FILE_BLOCK, type DrillLevel, type IDrillLayout } from "./drill.js";
import { buildProjection, dashPolyline, RimCyan, type IProjection } from "./projection.js";
import { routeCircuit, usingFiles } from "./circuit.js";
import { setSpin } from "../panels/controls.js";
import { stableClaimer, type ICandidate, type IScreenBox } from "../core/declutter.js";
import { codespaceLayout, dataCells, type ICodespaceLayout } from "./codespace.js";
import { designTrace, designFilterView, designFraming, folderColor, folderOf, type IDesignFilterView, type IDesignTraceHop } from "../core/rules.js";
import { spreadOfFiles, subsystemOfPath, type ISubsystemSpread } from "../core/subsystems.js";
import { api } from "../net/endpoint.js";
import type { IHistoryAnswer } from "../data/history.js";
import { agentVisible, registerAgentHost, AGENT_COLORS, cityDrawn } from "../render/agent.js";
import type { IAnchor, IDrawn, IPointerGroup } from "../core/pointers.js";
import type { IFollowGoal } from "../core/follow.js";
import "./codespacestyle.js";

const Box = 2.6;
const BuildingGap = 1.3;
const GoldHex = "#e3b341";
const Gold = BABYLON.Color3.FromHexString(GoldHex);
const Amber = new BABYLON.Color4(1, 0.69, 0.16, 1);
const EdgeBase = new BABYLON.Color4(0.62, 0.8, 1, 1);
const EdgeHot = new BABYLON.Color4(0.4, 0.95, 1, 1);
const SideColor = BABYLON.Color3.FromHexString("#1b2533");
const RoofColor = BABYLON.Color3.FromHexString("#2d3d54");
const TrayTints = ["#3fe0ff", "#4d8dff", "#a78bfa", "#8b98a8", "#3fcf9f", "#e08bd0"];
const GreyTint = "#8b98a8";
// See-through things share one queue, ordered first by this number where a mesh gives one, and by a single
// distance per mesh where it does not (Babylon's default). A tray plate is the floor the campus stands on,
// so it takes a low number: at the default it can land after the projection's own floor markings and paint
// its 0.88 over them, which is what makes a step's dotted lines go faint.
const TrayOrder = 1;

// Milliseconds the pointer may cross empty ground between buildings before a map hover clears, so a sweep
// over several does not flash the whole campus dim and bright again.
const HoverGrace = 150;

// The campus draws its buildings and its data hexagons as thin instances: one mesh per look, with the
// place and the colour of every copy in a buffer. A repository of a few hundred operations is then a
// handful of draws, where a mesh, a material, and an edges renderer apiece cost a few hundred.
type SpotLook = "plain" | "changed" | "dim";
type SpotState = SpotLook | "pooled";
type DatumLook = "unlit" | "lit" | "ghost";

// One thin-instanced mesh of the campus and the buffer that holds its copies.
interface Field
{
  mesh: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
  batch: Batch;
}

// A building that stands out on its own (the hovered or open operation, or one a live edit pulses) is
// a real mesh, not a copy: an outline colour and width belong to a mesh, so each one carries its own.
interface PooledBox
{
  mesh: BABYLON.Mesh;
  spot: Spot | null;
  worn: [number, number, number] | null;
}

// The colour a building takes when it warms to `to`, as one multiplier per channel over its own baked
// colours: the same blend paintBuilding wrote into the vertex colours, now one number for a copy.
function tintOver(base: BABYLON.Color3, to: BABYLON.Color3, k: number): BABYLON.Color3
{
  return new BABYLON.Color3(1 + k * (to.r / base.r - 1), 1 + k * (to.g / base.g - 1), 1 + k * (to.b / base.b - 1));
}

const ChurnTint = tintOver(SideColor, Gold, 1);
const PulseTint = tintOver(SideColor, BABYLON.Color3.FromHexString("#3fb950"), 1);

interface Spot
{
  name: string;
  subsystem: string | null;
  files: string[];
  count: number;
  goalX: number;
  goalZ: number;
  x: number;
  z: number;
  height: number;
  sink: number;
  sinkGoal: number;
  slot: number;
  look: SpotState | null;
  worn: [number, number, number] | null;
  roof: HTMLElement;
  badge: HTMLElement;
  changed: number;
}

interface Tray
{
  subsystem: string | null;
  tint: string;
  goal: { x: number; z: number; w: number; d: number };
  x: number;
  z: number;
  w: number;
  d: number;
  plate: BABYLON.Mesh;
  edge: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
  tag: HTMLElement | null;
  blocker: BABYLON.Mesh | null;
}

interface Datum
{
  name: string;
  goalX: number;
  goalZ: number;
  x: number;
  z: number;
  slot: number;
  look: DatumLook | null;
  tag: HTMLElement;
}

interface Pin
{
  el: HTMLElement;
  at: () => BABYLON.Vector3 | null;
  offset: string;
  angle?: (project: (point: BABYLON.Vector3) => { x: number; y: number }) => number;
  file?: string;
  datum?: string;
  last?: string;
}

interface Codespace
{
  spots: Spot[];
  trays: Tray[];
  data: Datum[];
  owner: Map<string, Spot>;
  buildings: Map<SpotLook, Field>;
  pool: PooledBox[];
  dataFields: Map<DatumLook, Field>;
  meshes: BABYLON.Mesh[];
  materials: BABYLON.Material[];
  bounds: ICodespaceLayout["bounds"];
  version: number;
}

type Lens = "design" | "folders" | "churn";
const Lenses: [Lens, string][] = [["design", "Design"], ["folders", "Folders"], ["churn", "Churn"]];
let lens: Lens = "design";
const trail: { subsystem: string | null; operation: string | null } = { subsystem: null, operation: null };

let codespace: Codespace | null = null;
let layoutKey = "";
let hiddenScenery: BABYLON.Mesh[] = [];
let filterView: IDesignFilterView | null = null;
const opShown = (name: string): boolean => filterView === null || filterView.operations.has(name);
const dataShown = (name: string): boolean => filterView === null || filterView.data.has(name);
const sizes = new WeakMap<import("../core/types.js").FileRecord, { rest: BABYLON.Vector3; block: BABYLON.Vector3; mine: BABYLON.Vector3 }>();

// The footprint a file takes in an open operation's projection: its city size, capped to fit the
// shelf pitch so crowded blocks never overlap (drill.ts, FILE_BLOCK). Its height is left alone, so
// the layers still stack by a file's line count.
function blockOf(rest: BABYLON.Vector3): BABYLON.Vector3
{
  return new V3(Math.min(rest.x, FILE_BLOCK), rest.y, Math.min(rest.z, FILE_BLOCK));
}

// A file's box height, from the size the map gave it, or a small default before it is sized.
function fileHeightOf(path: string): number
{
  const rec = S.fileRecords.get(path);
  return rec ? sizes.get(rec)?.rest.y ?? 0.6 : 0.6;
}

// Maps every layer holding one of these files to its band, in rank order: consecutive band numbers,
// so the layers the operation uses stack one above the next with nothing between them.
function layerBands(files: Iterable<string>): Map<string, number>
{
  const ranks = new Map<string, number>();
  for (const path of files)
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined && !ranks.has(layer)) ranks.set(layer, layerRank(layer));
  }
  const ordered = [...ranks.entries()].sort((a, b) => a[1] - b[1]).map(([layer]) => layer);
  return new Map(ordered.map((layer, band) => [layer, band]));
}

// One gap for every pair of drawn layers, taken from the spread slider so the design view moves with
// every other view. It never drops below half again the tallest file's height, so no box, being at
// most the tallest file, can reach the plane of the layer above it.
function layerGapFor(files: Iterable<string>): number
{
  let tallest = 0;
  for (const path of files) tallest = Math.max(tallest, fileHeightOf(path));
  return Math.max(S.layerGap, tallest * 1.5);
}

// The height of a layer's plane: its band times the gap, or zero for a file that declares no layer.
function planeOf(bands: ReadonlyMap<string, number>, gap: number, layer: string | undefined): number
{
  return layer === undefined ? 0 : (bands.get(layer) ?? 0) * gap;
}
let pins: Pin[] = [];
let heat = new Map<string, number>();
let enterPending = false;
let instantEnter = true;
let pendingDesign: string | null = new URLSearchParams(location.search).get("operation");
let pendingOpen: { kind: "operation" | "subsystem" | "datum"; name: string } | null = null;

const overlay = document.createElement("div");
overlay.id = "design-labels";
overlay.hidden = true;
const cityLabels = document.getElementById("labels");
if (cityLabels) cityLabels.after(overlay); else document.body.appendChild(overlay);

const hasOperations = (): boolean => Object.keys(S.DESIGN.operations).length > 0;
let spreads: { design: typeof S.DESIGN; defs: typeof S.SUBSYSTEM_DEFS; byName: Map<string, ISubsystemSpread> } | null = null;
function spreadOf(name: string): ISubsystemSpread
{
  if (spreads === null || spreads.design !== S.DESIGN || spreads.defs !== S.SUBSYSTEM_DEFS) spreads = { design: S.DESIGN, defs: S.SUBSYSTEM_DEFS, byName: new Map() };
  let spread = spreads.byName.get(name);
  if (!spread)
  {
    spread = spreadOfFiles(S.SUBSYSTEM_DEFS, operationFiles(name));
    spreads.byName.set(name, spread);
  }
  return spread;
}
// The tray an operation stands on: the subsystem owning most of its files, or null when none owns any.
const subsystemOf = (name: string): string | null => spreadOf(name).principal ?? null;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K]
{
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function cssColor(color: BABYLON.Color3): string
{
  return "rgb(" + [color.r, color.g, color.b].map((c) => Math.round(c * 255)).join(",") + ")";
}

function operationFiles(name: string): string[]
{
  const op = S.DESIGN.operations[name];
  return op ? [...new Set([...op.files, ...op.steps.flatMap((step) => step.files)])] : [];
}

const isChanged = (path: string): boolean => (S.FILE_CHANGES.get(path) ?? 0) > 0;

function pin(element: HTMLElement, at: () => BABYLON.Vector3 | null, offset = "-50%,-50%", angle?: Pin["angle"]): Pin
{
  overlay.appendChild(element);
  const one = { el: element, at, offset, angle };
  pins.push(one);
  return one;
}

function unpin(list: Pin[]): void
{
  for (const one of list) one.el.remove();
  pins = pins.filter((one) => !list.includes(one));
}

function paintBuilding(mesh: BABYLON.Mesh, side: BABYLON.Color3, roof: BABYLON.Color3): void
{
  const normals = mesh.getVerticesData("normal");
  if (!normals) return;
  const colors: number[] = [];
  for (let i = 0; i < normals.length / 3; i++)
  {
    const nx = normals[i * 3], ny = normals[i * 3 + 1];
    const base = ny > 0.5 ? roof : side;
    const shade = ny > 0.5 ? 1 : Math.abs(nx) > 0.5 ? (nx > 0 ? 1 : 0.78) : 0.9;
    colors.push(base.r * shade, base.g * shade, base.b * shade, 1);
  }
  mesh.setVerticesData("color", colors, true);
}

const pinned = (value: number): number => Math.round(value * 100) / 100;

let signedDesign: typeof S.DESIGN | null = null;
let signedDefs: typeof S.SUBSYSTEM_DEFS | null = null;
let signedText = "";
function designSignature(): string
{
  if (signedDesign === S.DESIGN && signedDefs === S.SUBSYSTEM_DEFS) return signedText;
  signedDesign = S.DESIGN;
  signedDefs = S.SUBSYSTEM_DEFS;
  signedText = designText();
  return signedText;
}

function designText(): string
{
  const ops = Object.entries(S.DESIGN.operations).map(([name, op]) => name + ":" + (subsystemOf(name) ?? "") + ":" + op.files.length);
  return ops.join("|") + "#" + Object.keys(S.DESIGN.data).join("|");
}

function buildCodespace(): Codespace | null
{
  const names = Object.keys(S.DESIGN.operations);
  if (names.length === 0) return null;
  const meshes: BABYLON.Mesh[] = [];
  const materials: BABYLON.Material[] = [];
  const keep = (mesh: BABYLON.Mesh, material: BABYLON.Material, glowing = false): void =>
  {
    mesh.material = material;
    mesh.isPickable = false;
    if (!glowing) glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    materials.push(material);
  };
  const flat = (name: string, color: BABYLON.Color3, alpha: number): BABYLON.StandardMaterial =>
  {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = BABYLON.Color3.Black();
    material.emissiveColor = color;
    material.specularColor = BABYLON.Color3.Black();
    material.disableLighting = true;
    material.alpha = alpha;
    material.backFaceCulling = false;
    return material;
  };

  const trayKeys = trayOperations(names, subsystemOf);
  const named = trayKeys.map((entry) => entry.subsystem).filter((subsystem) => subsystem !== null);
  const tintOf = (subsystem: string | null): string => subsystem === null ? GreyTint : TrayTints[named.indexOf(subsystem) % TrayTints.length];

  const initial = codespaceLayout({
    operations: names.map((name) => ({ name, subsystem: subsystemOf(name), files: S.DESIGN.operations[name].files.length })),
    box: Box,
    gap: BuildingGap,
  });

  const half = Math.max(initial.bounds.maxX - initial.bounds.minX, initial.bounds.maxZ - initial.bounds.minZ) / 2 + 22;
  const cx = (initial.bounds.minX + initial.bounds.maxX) / 2, cz = (initial.bounds.minZ + initial.bounds.maxZ) / 2;
  const floor = BABYLON.MeshBuilder.CreateGround("codespace-floor", { width: half * 2, height: half * 2 }, scene);
  floor.position.set(cx, -0.04, cz);
  keep(floor, flat("codespace-floor", BABYLON.Color3.FromHexString("#0a1220"), 1));
  const gridLines: BABYLON.Vector3[][] = [], gridColors: BABYLON.Color4[][] = [];
  const gridColor = new BABYLON.Color4(0.5, 0.68, 1, 0.07);
  for (let offset = -half; offset <= half; offset += 2)
  {
    gridLines.push([new V3(cx + offset, -0.03, cz - half), new V3(cx + offset, -0.03, cz + half)], [new V3(cx - half, -0.03, cz + offset), new V3(cx + half, -0.03, cz + offset)]);
    gridColors.push([gridColor, gridColor], [gridColor, gridColor]);
  }
  const grid = BABYLON.MeshBuilder.CreateLineSystem("codespace-grid", { lines: gridLines, colors: gridColors, useVertexAlpha: true }, scene);
  grid.isPickable = false;
  meshes.push(grid);

  // One prototype and one buffer for each look a building wears, so a campus of any size is four draws.
  // The outline is what tells them apart, and an instance cannot carry an outline colour of its own.
  const buildings = new Map<SpotLook, Field>();
  const buildingField = (look: SpotLook, edges: BABYLON.Color4, width: number): Field =>
  {
    const name = "codespace-building-" + look;
    const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
    const material = new BABYLON.StandardMaterial(name, scene);
    material.disableLighting = true;
    material.emissiveColor = BABYLON.Color3.White();
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    mesh.material = material;
    mesh.metadata = { field: "spot", look };
    paintBuilding(mesh, SideColor, RoofColor);
    mesh.enableEdgesRendering();
    mesh.edgesWidth = width;
    mesh.edgesColor = new BABYLON.Color4(edges.r, edges.g, edges.b, edges.a);
    glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    materials.push(material);
    const field: Field = { mesh, material, batch: new Batch(mesh, { plain: true, pickable: true }) };
    field.batch.resize(names.length);
    buildings.set(look, field);
    return field;
  };
  buildingField("plain", EdgeBase, 5);
  buildingField("changed", Amber, 5);
  buildingField("dim", new BABYLON.Color4(EdgeBase.r, EdgeBase.g, EdgeBase.b, 0.34), 5);

  const owner = new Map<string, Spot>();
  const spots: Spot[] = names.map((name, slot) =>
  {
    const roof = el("button", name, "cp-roof");
    roof.classList.add("quiet");
    roof.type = "button";
    roof.title = S.DESIGN.operations[name].summary ?? "";
    roof.addEventListener("pointerenter", () => { hoverFromMap = false; setHovered({ kind: "op", name }); });
    roof.addEventListener("pointerleave", () => clearHovered("op", name));
    roof.addEventListener("click", (event) => { event.stopPropagation(); choose("op", name); });
    const badge = el("div", "", "cp-badge");
    const spot: Spot = { name, subsystem: subsystemOf(name), files: operationFiles(name), count: S.DESIGN.operations[name].files.length, goalX: 0, goalZ: 0, x: 0, z: 0, height: 1.6, sink: 0, sinkGoal: 0, slot, look: null, worn: null, roof, badge, changed: 0 };
    for (const path of spot.files) if (!owner.has(path)) owner.set(path, spot);
    return spot;
  });
  for (const spot of spots)
  {
    pin(spot.roof, () => spot.sink > 0.6 ? null : new V3(spot.x, 0.05 + spot.height * (1 - spot.sink), spot.z));
    pin(spot.badge, () => spot.changed === 0 || spot.sink > 0.3 ? null : new V3(spot.x, 0.05 + spot.height * 0.42, spot.z - Box / 2));
  }

  const trays: Tray[] = trayKeys.map(({ subsystem }) =>
  {
    const tint = BABYLON.Color3.FromHexString(tintOf(subsystem));
    const plate = BABYLON.MeshBuilder.CreateGround("codespace-tray", { width: 1, height: 1 }, scene);
    const material = flat("codespace-tray", BABYLON.Color3.FromHexString("#0d1726"), 0.88);
    keep(plate, material);
    plate.alphaIndex = TrayOrder;
    const loop = [new V3(-0.5, 0, -0.5), new V3(0.5, 0, -0.5), new V3(0.5, 0, 0.5), new V3(-0.5, 0, 0.5), new V3(-0.5, 0, -0.5)];
    const edge = BABYLON.MeshBuilder.CreateLineSystem("codespace-tray-edge", { lines: [loop], colors: [loop.map(() => new BABYLON.Color4(tint.r, tint.g, tint.b, 0.85))], useVertexAlpha: true }, scene);
    edge.isPickable = false;
    meshes.push(edge);
    const tray: Tray = { subsystem, tint: tintOf(subsystem), goal: { x: 0, z: 0, w: 1, d: 1 }, x: 0, z: 0, w: 1, d: 1, plate, edge, material, tag: null, blocker: null };
    if (subsystem !== null)
    {
      // The tray's name is a plain label: a tap over the tray is answered by the wall below it, so
      // an HTML label never swallows a tap meant for a building or for the wall itself.
      const tag = el("div", subsystem, "cp-tray");
      tag.title = subsystem;
      tag.style.setProperty("--c", tray.tint);
      tray.tag = tag;
      // An invisible wall over the whole tray, as tall as its buildings. While the subsystem is
      // closed it takes the tap, so its concepts are reached through it; opening the subsystem
      // takes the wall down, and closing the subsystem puts it back.
      const wall = BABYLON.MeshBuilder.CreateBox("codespace-blocker", { size: 1 }, scene);
      const wallMaterial = new BABYLON.StandardMaterial("codespace-blocker", scene);
      wallMaterial.alpha = 0;
      wallMaterial.disableDepthWrite = true;
      wall.material = wallMaterial;
      // Nothing is ever seen of a wall: it is only there to take a tap for its closed subsystem, so it
      // is kept out of the draw and stays pickable, which a pick's own predicate decides.
      wall.isVisible = false;
      wall.metadata = { blocker: subsystem };
      wall.isPickable = false;
      glow.addExcludedMesh(wall);
      meshes.push(wall);
      materials.push(wallMaterial);
      tray.blocker = wall;
      const front = (): BABYLON.Vector3 => new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z);
      pin(tag, front, "-50%,-50%", (project) =>
      {
        const a = project(new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z + tray.d / 2)), b = project(new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z - tray.d / 2));
        const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
        return angle > 90 || angle < -90 ? angle + 180 : angle;
      });
    }
    return tray;
  });

  // A hexagon's alpha is most of its reading and an instance cannot carry one, so it gets one mesh per
  // level: the quiet resting one, the one a chosen operation lights, and the ghost a filter leaves.
  const dataFields = new Map<DatumLook, Field>();
  const datumField = (look: DatumLook, alpha: number): Field =>
  {
    const name = "codespace-data-" + look;
    const mesh = BABYLON.MeshBuilder.CreateCylinder(name, { height: 0.3, diameter: 1.3, tessellation: 6 }, scene);
    const material = new BABYLON.StandardMaterial(name, scene);
    material.emissiveColor = Gold;
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    material.alpha = alpha;
    mesh.material = material;
    mesh.metadata = { field: "datum" };
    meshes.push(mesh);
    materials.push(material);
    const field: Field = { mesh, material, batch: new Batch(mesh, { plain: true, pickable: true }) };
    field.batch.resize(Object.keys(S.DESIGN.data).length);
    dataFields.set(look, field);
    return field;
  };
  datumField("unlit", 0.35);
  datumField("lit", 1);
  datumField("ghost", 0.1);

  const data: Datum[] = Object.keys(S.DESIGN.data).map((name, slot) =>
  {
    const tag = el("button", name, "cp-data");
    tag.classList.add("quiet");
    tag.type = "button";
    tag.title = S.DESIGN.data[name]?.summary ?? "";
    tag.addEventListener("pointerenter", () => { hoverFromMap = false; setHovered({ kind: "datum", name }); });
    tag.addEventListener("pointerleave", () => clearHovered("datum", name));
    tag.addEventListener("click", (event) => { event.stopPropagation(); choose("datum", name); });
    const datum: Datum = { name, goalX: 0, goalZ: 0, x: 0, z: 0, slot, look: null, tag };
    pin(tag, () => new V3(datum.x, 0.1, datum.z), "-50%,16px").datum = name;
    return datum;
  });

  const made: Codespace = { spots, trays, data, owner, buildings, pool: [], dataFields, meshes, materials, bounds: initial.bounds, version: 0 };
  return made;
}

function disposeCodespace(): void
{
  disposeBoard();
  clearOpPulses();
  if (!codespace) return;
  for (const mesh of codespace.meshes) mesh.dispose();
  for (const material of codespace.materials) material.dispose();
  overlay.replaceChildren();
  agentShown = "";
  litTrays.clear();
  pins = [];
  fileTags = [];
  projectionKey = "";
  projectedView = null;
  codespace = null;
}

let openFoot: { name: string; width: number; depth: number; ox: number; oz: number } | null = null;
let openKey = "";
let openFolders: Set<string> | null = null;

function placeGoals(at: Codespace, snap: boolean): void
{
  const open = trail.operation !== null && openFoot !== null && openFoot.name === trail.operation ? openFoot : null;
  const out = codespaceLayout({
    operations: at.spots.map((spot) => ({ name: spot.name, subsystem: spot.subsystem, files: spot.count })),
    open: open ? { name: open.name, width: open.width, depth: open.depth } : null,
    box: Box,
    gap: BuildingGap,
  });
  for (const spot of at.spots)
  {
    const cell = out.buildings.get(spot.name);
    if (!cell) continue;
    spot.goalX = cell.x; spot.goalZ = cell.z; spot.height = cell.height;
    spot.sinkGoal = open !== null && open.name === spot.name ? 1 : 0;
    if (snap) { spot.x = cell.x; spot.z = cell.z; spot.sink = spot.sinkGoal; }
  }
  out.trays.forEach((one, i) =>
  {
    const tray = at.trays[i];
    if (!tray) return;
    tray.goal = { x: one.x, z: one.z, w: one.width, d: one.depth };
    if (snap) { tray.x = one.x; tray.z = one.z; tray.w = one.width; tray.d = one.depth; }
  });
  const users = (name: string): { x: number; z: number }[] => at.spots
    .filter((spot) => { const op = S.DESIGN.operations[spot.name]; return op !== undefined && (op.reads.includes(name) || op.writes.includes(name)); })
    .map((spot) => ({ x: spot.goalX, z: spot.goalZ }));
  const block = dataCells(out.bounds, at.data.map((datum) => ({ name: datum.name, users: users(datum.name) })));
  for (const cell of block.cells)
  {
    const datum = at.data.find((one) => one.name === cell.name);
    if (!datum) continue;
    datum.goalX = cell.x; datum.goalZ = cell.z;
    if (snap) { datum.x = cell.x; datum.z = cell.z; }
  }
  const bounds = block.bounds;
  at.bounds = bounds;
  at.version++;
  glideForce = true;
  setDesignBounds({ min: new V3(bounds.minX - 2, 0, bounds.minZ - 2), max: new V3(bounds.maxX + 2, 4, bounds.maxZ + 2) });
}

// The world box of the open operation's projection: the operation alone, not the whole campus.
// The drill layout is already placed at the operation's spot, so its box needs no offset.
function openOperationBounds(at: Codespace, view: ICurrentDrill): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  if (trail.operation === null || openFoot === null || openFoot.name !== trail.operation) return null;
  if (!at.spots.some((one) => one.name === trail.operation)) return null;
  const box = view.box;
  return { min: new V3(box.minX, 0, box.minZ), max: new V3(box.maxX, box.height, box.maxZ) };
}

// The strip of the map a phone still shows when a sheet is open: below the top bar, above the sheet
// and the tab bar. A framed operation fits into it rather than into the whole canvas.
function phoneBand(): { top: number; bottom: number } | null
{
  if (!phoneQuery.matches) return null;
  const height = canvas.clientHeight;
  const top = (document.getElementById("topbar")?.offsetHeight ?? 38) + 8;
  const sheet = document.getElementById("design-list");
  const tabs = document.getElementById("mtabs");
  const edges = [sheet, tabs].map((one) => one !== null && one.offsetHeight > 0 ? one.getBoundingClientRect().top - 8 : height);
  const bottom = Math.min(height, ...edges);
  if (bottom - top < 120) return null;
  return { top, bottom };
}

// Fits a set of world points into a strip of the screen: it returns the aim and the distance that put
// them there, with a margin. The camera's angles are the design view's, so the picture is solved
// directly instead of measured from a scene that is still gliding to its place.
function fitStrip(points: readonly { x: number; y: number; z: number }[], top: number, bottom: number): { centre: BABYLON.Vector3; radius: number } | null
{
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (points.length === 0 || width <= 0 || height <= 0) return null;
  const fov = camera.fov, wide = width / height, flat = Math.tan(fov / 2);
  const f = new V3(-Math.cos(CODESPACE_ALPHA) * Math.sin(DEFAULT_BETA), -Math.cos(DEFAULT_BETA), -Math.sin(CODESPACE_ALPHA) * Math.sin(DEFAULT_BETA));
  const cross = (a: BABYLON.Vector3, b: BABYLON.Vector3): BABYLON.Vector3 => new V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  const dot = (a: BABYLON.Vector3, b: BABYLON.Vector3): number => a.x * b.x + a.y * b.y + a.z * b.z;
  const across = cross(V3.Up(), f); across.normalize();
  const up = cross(f, across); up.normalize();
  const topN = 1 - (2 * top) / height, bottomN = 1 - (2 * bottom) / height;
  const seen = (centre: BABYLON.Vector3, radius: number): { minX: number; minY: number; maxX: number; maxY: number } | null =>
  {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points)
    {
      const v = new V3(p.x - centre.x, p.y - centre.y, p.z - centre.z).add(f.scale(radius));
      const depth = dot(v, f);
      if (depth <= 0.05) return null;
      const x = dot(v, across) / (depth * flat * wide), y = dot(v, up) / (depth * flat);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return { minX, minY, maxX, maxY };
  };
  let centre = new V3(points.reduce((s, p) => s + p.x, 0) / points.length, points.reduce((s, p) => s + p.y, 0) / points.length, points.reduce((s, p) => s + p.z, 0) / points.length);
  let radius = 20;
  for (let step = 0; step < 10; step++)
  {
    const rect = seen(centre, radius);
    if (!rect) { radius *= 1.5; continue; }
    const spanX = Math.max(0.001, rect.maxX - rect.minX), spanY = Math.max(0.001, rect.maxY - rect.minY);
    const grow = Math.min(1.8 / spanX, ((topN - bottomN) * 0.9) / spanY);
    radius = Math.max(6, radius / grow);
    const now = seen(centre, radius);
    if (now === null) continue;
    const shiftX = ((now.minX + now.maxX) / 2) * radius * flat * wide;
    const shiftY = -(((topN + bottomN) / 2) - (now.minY + now.maxY) / 2) * radius * flat;
    centre = centre.add(across.scale(shiftX)).add(up.scale(shiftY));
  }
  return { centre, radius };
}

// Opening an operation frames that operation's own projection, the way a chosen building is framed:
// on a phone it fits the strip above the sheet, so the sheet never covers it.
function frameOpenOperation(view: ICurrentDrill): void
{
  if (codespace === null) return;
  const box = openOperationBounds(codespace, view);
  if (!box) return;
  const points: { x: number; y: number; z: number }[] = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) points.push({ x, y, z });
  const band = phoneBand();
  if (band !== null)
  {
    const fit = fitStrip(points, band.top, band.bottom);
    if (fit !== null) { focusTo({ target: fit.centre, radius: fit.radius, alpha: CODESPACE_ALPHA, beta: DEFAULT_BETA }); return; }
  }
  const frame = designFraming(points, camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (!frame) return;
  focusTo({ target: clearOfPanel(new V3(frame.center.x, frame.center.y, frame.center.z), frame.radius, CODESPACE_ALPHA), radius: frame.radius, alpha: CODESPACE_ALPHA, beta: DEFAULT_BETA });
}

// The invisible walls: one per subsystem tray, the size of the tray and the height of its tallest
// building. A closed subsystem's wall takes the tap; an open one's is out of the way.
function syncBlockers(at: Codespace): void
{
  const tall = new Map<string, number>();
  const shown = new Set<string>();
  for (const spot of at.spots)
  {
    if (spot.subsystem === null) continue;
    tall.set(spot.subsystem, Math.max(tall.get(spot.subsystem) ?? 0.6, spot.height));
    if (opShown(spot.name)) shown.add(spot.subsystem);
  }
  for (const tray of at.trays)
  {
    const wall = tray.blocker;
    if (wall === null || tray.subsystem === null) continue;
    // Stand clear above the tallest building: a building's own top face is lifted a little, and a
    // wall of exactly that height would let a tap on that face reach the building.
    const height = (tall.get(tray.subsystem) ?? 0.6) + 0.6;
    wall.scaling.set(Math.max(0.001, tray.w), height, Math.max(0.001, tray.d));
    wall.position.set(tray.x, height / 2, tray.z);
    const up = trail.subsystem !== tray.subsystem && shown.has(tray.subsystem);
    wall.setEnabled(up);
    wall.isPickable = up;
    wall.metadata = { blocker: tray.subsystem, up };
  }
}

let lastGlide = performance.now();
let glideForce = true;
function glide(at: Codespace): boolean
{
  const now = performance.now();
  const share = 1 - Math.pow(0.0004, Math.min(0.1, (now - lastGlide) / 1000));
  lastGlide = now;
  let moved = glideForce;
  glideForce = false;
  const step = (from: number, to: number): number =>
  {
    const next = Math.abs(to - from) < 0.002 ? to : from + (to - from) * share;
    if (next !== from) moved = true;
    return next;
  };
  for (const spot of at.spots)
  {
    spot.x = step(spot.x, spot.goalX); spot.z = step(spot.z, spot.goalZ); spot.sink = step(spot.sink, spot.sinkGoal);
  }
  for (const tray of at.trays)
  {
    tray.x = step(tray.x, tray.goal.x); tray.z = step(tray.z, tray.goal.z); tray.w = step(tray.w, tray.goal.w); tray.d = step(tray.d, tray.goal.d);
  }
  for (const datum of at.data)
  {
    datum.x = step(datum.x, datum.goalX); datum.z = step(datum.z, datum.goalZ);
  }
  if (!moved) return false;
  for (const tray of at.trays)
  {
    tray.plate.scaling.set(tray.w, 1, tray.d);
    tray.plate.position.set(tray.x, 0, tray.z);
    tray.edge.scaling.set(tray.w, 1, tray.d);
    tray.edge.position.set(tray.x, 0.01, tray.z);
  }
  return true;
}

// What each chosen thing lights: a hovered or opened operation lights its data, a data entry its operations.
type Choice = { kind: "op" | "datum"; name: string } | null;
let active: Choice = null;
let hovered: Choice = null;
let chosenStep: number | null = null;
let hoverFromMap = false;
let gapSince: number | null = null;

function setHovered(next: Choice): void
{
  gapSince = null;
  hovered = next;
  if (active === null) applyActive();
}

function clearHovered(kind: "op" | "datum", name: string): void
{
  if (hovered !== null && hovered.kind === kind && hovered.name === name)
  {
    gapSince = null;
    hovered = null;
    if (active === null) applyActive();
  }
}

function choose(kind: "op" | "datum", name: string): void
{
  if (active !== null && active.kind === kind && active.name === name) { setActive(null); return; }
  setActive({ kind, name });
}

function spotlightNow(): Set<string> | null
{
  if (trail.operation !== null)
  {
    const subsystem = subsystemOf(trail.operation);
    return new Set(subsystem === null ? [trail.operation] : Object.keys(S.DESIGN.operations).filter((name) => subsystemOf(name) === subsystem));
  }
  if (trail.subsystem !== null) return new Set(Object.keys(S.DESIGN.operations).filter((name) => subsystemOf(name) === trail.subsystem));
  return null;
}

// The operations a chosen hexagon's data runs between: what a hover lights alongside it.
function relatedNames(focus: Choice): Set<string>
{
  if (focus?.kind !== "datum") return new Set();
  const trace = designTrace(S.DESIGN.data, S.DESIGN.operations, focus.name);
  return new Set([...trace.comesFrom, ...trace.goesTo].map((hop) => hop.op));
}

// What the sheet and the labels say about the choice. The buildings and hexagons themselves are drawn
// from it every frame, in placeCampus, so a hover is followed by the map without either waiting.
function applyActive(): void
{
  if (!codespace) return;
  const focus = active ?? hovered;
  const operation = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : undefined;
  const related = relatedNames(focus);
  const lit = spotlightNow();
  for (const spot of codespace.spots)
  {
    const ghost = !opShown(spot.name);
    const scoped = lit === null || lit.has(spot.name);
    const touched = focus === null || (focus.kind === "op" ? focus.name === spot.name : related.has(spot.name));
    const hot = focus?.kind === "op" && focus.name === spot.name;
    spot.roof.classList.toggle("hot", hot);
    spot.roof.classList.toggle("faded", !ghost && (!scoped || !touched));
    spot.roof.classList.toggle("ghost", ghost);
    // A roof name waits for a hover or a click on its building, or for its subsystem to be open.
    const roofNamed = (focus?.kind === "op" && focus.name === spot.name) || trail.operation === spot.name || (trail.subsystem !== null && spot.subsystem === trail.subsystem);
    // The name shows on a hover, but it takes a click only once its subsystem is open: a tap on a
    // closed building passes through the name to the gate below it, so a concept is still reached
    // through its group whether the tap lands on the name or on the body.
    const roofOpen = trail.operation === spot.name || (trail.subsystem !== null && spot.subsystem === trail.subsystem);
    spot.roof.classList.toggle("quiet", !roofNamed);
    spot.roof.classList.toggle("blocked", roofNamed && !roofOpen);
    spot.badge.classList.toggle("faded", !scoped);
  }
  for (const tray of codespace.trays)
  {
    const dim = lit !== null && !codespace.spots.some((spot) => spot.subsystem === tray.subsystem && lit.has(spot.name));
    tray.material.alpha = dim ? 0.35 : 0.88;
    tray.tag?.classList.toggle("faded", dim);
  }
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  const openOp = trail.operation !== null ? S.DESIGN.operations[trail.operation] : undefined;
  const openNames = new Set<string>([...(openOp?.reads ?? []), ...(openOp?.writes ?? [])]);
  for (const datum of codespace.data)
  {
    const ghost = !dataShown(datum.name);
    const on = !ghost && focus !== null && named.has(datum.name);
    datum.tag.classList.toggle("lit", on);
    datum.tag.classList.toggle("ghost", ghost);
    // A hexagon's name waits for a hover or a click on it, or for its open operation to use it.
    const datumNamed = (focus?.kind === "datum" && focus.name === datum.name) || openNames.has(datum.name);
    datum.tag.classList.toggle("quiet", !datumNamed);
    // A hexagon waits for a subsystem to be open before it takes a click, as a building does.
    datum.tag.classList.toggle("blocked", datumNamed && trail.subsystem === null && trail.operation === null);
  }
  syncBoards();
  document.querySelectorAll<HTMLElement>("#design-list .index-op[data-op]").forEach((row) =>
  {
    row.classList.toggle("hl", focus?.kind === "op" && row.dataset.op === focus.name);
  });
}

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
let openBox: { minX: number; maxX: number; minZ: number } | null = null;
let openHome: ReadonlyMap<string, { x: number; y: number; z: number }> | null = null;
let openHidden: ReadonlyMap<string, { band: string; x: number; y: number; z: number }> = new Map();
let homeVersion = 0;
const TraceY = 0.09;

function traceMeshes(port: BABYLON.Vector3, datum: Datum, kind: "reads" | "writes", lane: number): BABYLON.Mesh[]
{
  if (!openHome) return [];
  const files = S.DESIGN.data[datum.name]?.files ?? [];
  const users = usingFiles(files, [...openHome.keys(), ...openHidden.keys()], S.FILE_EDGES);
  const targets: { x: number; z: number }[] = [];
  const folded = new Map<string, { x: number; z: number; count: number }>();
  for (const path of users)
  {
    const home = openHome.get(path);
    if (home) { targets.push({ x: home.x, z: home.z }); continue; }
    const band = openHidden.get(path);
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
  if (!codespace) return [];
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
    const tray = codespace.trays.find((one) => one.subsystem === other);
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

function disposeBoard(): void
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
  if (trail.operation === spot.name && openBox !== null)
    return new V3(openBox.minX + (openBox.maxX - openBox.minX) * (kind === "reads" ? 0.18 : 0.82), 0.16, openBox.minZ);
  return new V3(spot.goalX + sign * 0.62, 0.02 + spot.height * 0.4, spot.goalZ - Box / 2 - 0.06);
}

function dataTop(datum: Datum): BABYLON.Vector3
{
  return new V3(datum.goalX, 0.36, datum.goalZ);
}

function syncBoards(): void
{
  if (!codespace) return;
  const focus = active ?? hovered;
  const key = (focus ? focus.kind + ":" + focus.name : "") + "|" + codespace.version + "|" + (openBox ? [openBox.minX, openBox.maxX, openBox.minZ].map(pinned).join(",") : "") + "|" + homeVersion + "|" + (filterView ? "f" : "");
  if (key === boardKey) return;
  disposeBoard();
  boardKey = key;
  if (!focus) return;
  const datumOf = new Map(codespace.data.map((datum) => [datum.name, datum]));
  const spotOf = new Map(codespace.spots.map((spot) => [spot.name, spot]));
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
    if (trail.operation === spot.name && openBox !== null) quiet.push(...traceMeshes(port, datum, kind, lane));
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

// The Churn lens tints each building by how much change its files hold.
function lensHeat(): Map<string, number>
{
  return lens === "churn" ? heat : new Map<string, number>();
}

// The buildings and the trays the agent is working on, in its own colours, with the flicker it shows in.
let agentBuildings = new Map<string, { tint: BABYLON.Color3; k: number }>();

// How much of a live edit's pulse is left on an operation's building, 0 when none is running.
function pulseShare(name: string, now: number): number
{
  let left = 0;
  for (const one of opPulses)
  {
    if (one.spot.name !== name) continue;
    const age = one.start < 0 ? 0 : Math.max(0, now - one.start);
    left = Math.max(left, 1 - age / OpPulseLife);
  }
  return left;
}

const tintColor = (base: BABYLON.Color3, r: number, g: number, b: number): BABYLON.Color3 => new BABYLON.Color3(base.r * r, base.g * g, base.b * b);

// The pooled building for the n-th standout this pass, made on first need and kept for the campus's life.
function pooledBox(at: Codespace, n: number): PooledBox
{
  const have = at.pool[n];
  if (have) return have;
  const name = "codespace-building-pooled-" + n;
  const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
  const material = new BABYLON.StandardMaterial(name, scene);
  material.disableLighting = true;
  material.emissiveColor = BABYLON.Color3.White();
  material.diffuseColor = BABYLON.Color3.Black();
  material.specularColor = BABYLON.Color3.Black();
  mesh.material = material;
  mesh.metadata = { field: "pool" };
  mesh.isPickable = true;
  paintBuilding(mesh, SideColor, RoofColor);
  mesh.enableEdgesRendering();
  mesh.edgesColor = new BABYLON.Color4(EdgeHot.r, EdgeHot.g, EdgeHot.b, EdgeHot.a);
  glow.addExcludedMesh(mesh);
  at.meshes.push(mesh);
  at.materials.push(material);
  const box: PooledBox = { mesh, spot: null, worn: null };
  at.pool.push(box);
  return box;
}

// Writes the campus into its buffers: every building and hexagon into the look it wears now, at the
// place it stands. A copy is written only when its place or its look has changed, so a settled campus
// sends nothing to the GPU.
function placeCampus(at: Codespace, moved: boolean): void
{
  const now = performance.now();
  const focus = active ?? hovered;
  const related = relatedNames(focus);
  const lit = spotlightNow();
  const values = lensHeat();
  const most = Math.max(1, ...values.values());
  const operation = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : undefined;
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  let wrote = moved;

  for (const box of at.pool) box.spot = null;
  let pooled = 0;

  for (const spot of at.spots)
  {
    const tall = Math.max(0.001, spot.height * (1 - spot.sink));
    if (spot.sink > 0.985)
    {
      if (spot.look !== null) { for (const field of at.buildings.values()) field.batch.hide(spot.slot); spot.look = null; spot.worn = null; wrote = true; }
      continue;
    }
    const ghost = !opShown(spot.name);
    const scoped = lit === null || lit.has(spot.name);
    const touched = focus === null || (focus.kind === "op" ? focus.name === spot.name : related.has(spot.name));
    const on = focus?.kind === "op" && focus.name === spot.name;
    const pulse = pulseShare(spot.name, now);
    const standout = on || pulse > 0;
    const look: SpotLook = ghost || !scoped || !touched ? "dim" : spot.changed > 0 ? "changed" : "plain";
    // How much of its own colour the building keeps: a ghost of a filter stands far back, a building
    // outside the open subsystem less, one the choice does not touch a little.
    let r = 1, g = 1, b = 1;
    if (ghost) { r = g = b = 0.22; }
    else if (!scoped) { r = g = b = 0.45; }
    else if (!touched) { r = g = b = 0.62; }
    const churn = (values.get(spot.name) ?? 0) / most;
    if (churn > 0) { const k = churn * 0.8; r *= 1 + k * (ChurnTint.r - 1); g *= 1 + k * (ChurnTint.g - 1); b *= 1 + k * (ChurnTint.b - 1); }
    if (pulse > 0) { const k = (1 - pulse) ** 2; r *= 1 + k * (PulseTint.r - 1); g *= 1 + k * (PulseTint.g - 1); b *= 1 + k * (PulseTint.b - 1); }
    const agent = agentBuildings.get(spot.name);
    if (agent !== undefined) { r *= 1 + agent.k * (agent.tint.r - 1); g *= 1 + agent.k * (agent.tint.g - 1); b *= 1 + agent.k * (agent.tint.b - 1); }
    const wasLook = spot.look;
    if (standout)
    {
      if (wasLook !== "pooled") { for (const field of at.buildings.values()) field.batch.hide(spot.slot); wrote = true; }
      const box = pooledBox(at, pooled++);
      box.spot = spot;
      box.mesh.setEnabled(true);
      box.mesh.position.set(spot.x, 0.02 + tall / 2, spot.z);
      box.mesh.scaling.set(Box, tall, Box);
      box.mesh.computeWorldMatrix(true); // a pick before the next render must see this transform, not the stale one
      const worn = box.worn;
      if (worn === null || worn[0] !== r || worn[1] !== g || worn[2] !== b)
      {
        paintBuilding(box.mesh, tintColor(SideColor, r, g, b), tintColor(RoofColor, r, g, b));
        box.worn = [r, g, b];
      }
      const edge = box.mesh.edgesColor;
      const hot = pulse > 0 ? OpPulseGreen : EdgeHot;
      edge.r = hot.r; edge.g = hot.g; edge.b = hot.b; edge.a = pulse > 0 ? 0.85 : 1;
      box.mesh.edgesWidth = pulse > 0 ? 5 + 5 * pulse : 8;
      spot.look = "pooled";
      spot.worn = null;
      continue;
    }
    if (wasLook !== look) for (const [name, field] of at.buildings) if (name !== look) field.batch.hide(spot.slot);
    const worn = spot.worn;
    if (moved || wasLook !== look || worn === null || worn[0] !== r || worn[1] !== g || worn[2] !== b)
    {
      const field = at.buildings.get(look)!;
      field.batch.place(spot.slot, spot.x, 0.02 + tall / 2, spot.z, Box, tall, Box);
      field.batch.paint(spot.slot, r, g, b);
      spot.worn = [r, g, b];
      spot.look = look;
      wrote = true;
    }
  }
  for (const box of at.pool) if (box.spot === null) box.mesh.setEnabled(false);
  for (const datum of at.data)
  {
    const ghost = !dataShown(datum.name);
    const on = !ghost && focus !== null && named.has(datum.name);
    const look: DatumLook = ghost ? "ghost" : on ? "lit" : "unlit";
    if (datum.look !== look) for (const [name, field] of at.dataFields) if (name !== look) field.batch.hide(datum.slot);
    if (moved || datum.look !== look)
    {
      const scale = on ? 1.18 : 1;
      at.dataFields.get(look)!.batch.place(datum.slot, datum.x, 0.18, datum.z, scale, 1, scale);
      datum.look = look;
      wrote = true;
    }
  }
  for (const field of at.buildings.values()) { field.batch.flush(); if (wrote) field.batch.refreshBounds(); }
  for (const field of at.dataFields.values()) { field.batch.flush(); if (wrote) field.batch.refreshBounds(); }
}

// A live edit draws its ring on the owning operation in the design view: a green ring rises from the
// building while the building's own fill warms to the edit's colour and settles back, which placeCampus
// reads from the pulse. The city's own ring, on the folder's floor, is left to meshes.ts.
interface OpPulse { spot: Spot; ring: BABYLON.Mesh; material: BABYLON.StandardMaterial; start: number }
const opPulses: OpPulse[] = [];
let pendingPulses: string[] = [];
const OpPulseGreen = BABYLON.Color3.FromHexString("#3fb950");
const OpPulseLife = 2.5;

// A live edit also moves a line count, which is part of the campus key, so the campus often rebuilds in
// the same breath as the pulse. The path is therefore held, and taken up on whatever campus stands next,
// rather than tied to the buildings that are about to be replaced.
function pulseOperation(path: string): void
{
  pendingPulses.push(path);
}

function startOpPulse(path: string): void
{
  // The pulse host is only called while the campus is drawn; a build may still be pending.
  if (codespace === null) return;
  const spot = codespace.owner.get(path);
  if (spot === undefined) return;
  // The open operation's own building has sunk away; its slabs stand in for it, so leave it be.
  if (spot.sink > 0.5) return;
  const ring = BABYLON.MeshBuilder.CreateTorus("op-pulse:" + path, { diameter: 1, thickness: 0.03, tessellation: 32 }, scene);
  ring.isPickable = false;
  glow.addExcludedMesh(ring);
  const material = new BABYLON.StandardMaterial("op-pulse", scene);
  material.disableLighting = true;
  material.emissiveColor = OpPulseGreen;
  material.alpha = 0.9;
  ring.material = material;
  opPulses.push({ spot, ring, material, start: -1 });
}

function clearOpPulses(): void
{
  for (const pulse of opPulses) pulse.ring.dispose();
  opPulses.length = 0;
}

// Leaving the design view abandons a pulse that was never drawn.
function dropPendingPulses(): void
{
  pendingPulses = [];
}

function updateOpPulses(now: number): void
{
  if (pendingPulses.length > 0)
  {
    for (const path of pendingPulses) startOpPulse(path);
    pendingPulses = [];
  }
  for (let i = opPulses.length - 1; i >= 0; i--)
  {
    const pulse = opPulses[i];
    if (pulse.start < 0) pulse.start = now;
    const age = now - pulse.start;
    if (age > OpPulseLife)
    {
      pulse.ring.dispose();
      opPulses.splice(i, 1);
      continue;
    }
    const t = age / OpPulseLife;
    const tall = pulse.spot.height * (1 - pulse.spot.sink);
    pulse.ring.position.set(pulse.spot.x, 0.06 + tall, pulse.spot.z);
    const scale = 1.4 + t * 3.2;
    pulse.ring.scaling.set(scale, 1, scale);
    pulse.material.alpha = 0.9 * (1 - t);
  }
}

registerPulseHost({ pulse: pulseOperation });

async function loadChurn(): Promise<void>
{
  const answer = await fetch(api("history"));
  if (!answer.ok) return;
  const body = await answer.json() as IHistoryAnswer;
  heat = new Map();
  if (!codespace) return;
  for (const spot of codespace.spots)
  {
    const mine = new Set(spot.files);
    heat.set(spot.name, body.commits.filter((commit) => commit.files.some((path) => mine.has(path))).length);
  }
  if (lens === "churn" && codespace !== null) placeCampus(codespace, true);
}

// ---- the sheet ----

const list = document.createElement("aside");
list.id = "design-list";
list.className = "panel";
list.hidden = true;
const listHead = document.createElement("div");
listHead.className = "cl-head";
const listBody = document.createElement("div");
listBody.className = "cl-body";
list.append(listHead, listBody);
const dockRight = document.getElementById("dock-right");
const rightTabs = document.getElementById("dock-right-tabs");
const outlinerShow = document.getElementById("outliner-show");
const phoneQuery = window.matchMedia("(max-width: 720px)");

function mountSheet(): void
{
  if (phoneQuery.matches || !dockRight)
  {
    if (list.parentNode !== document.body) document.body.appendChild(list);
  }
  else if (rightTabs && rightTabs.parentNode === dockRight)
  {
    if (list.parentNode !== dockRight) rightTabs.after(list);
  }
  else if (list.parentNode !== dockRight) dockRight.prepend(list);
}
mountSheet();
phoneQuery.addEventListener("change", () => { mountSheet(); if (S.designZoom) renderSheet(); });

function setRightTab(next: "design" | "outliner"): void
{
  document.body.classList.toggle("rtab-design", S.designZoom && next === "design");
  document.body.classList.toggle("rtab-outliner", S.designZoom && next === "outliner");
  rightTabs?.querySelectorAll<HTMLButtonElement>("[data-rtab]").forEach((btn) =>
  {
    btn.setAttribute("aria-selected", String(btn.dataset.rtab === next));
  });
  if (outlinerShow) outlinerShow.textContent = S.designZoom && next === "design" ? "Design" : "Outliner";
}
rightTabs?.addEventListener("click", (event) =>
{
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-rtab]");
  if (btn?.dataset.rtab === "design" || btn?.dataset.rtab === "outliner") setRightTab(btn.dataset.rtab);
});
window.addEventListener("codespace:right-tab", (event) =>
{
  const want = (event as CustomEvent<string>).detail;
  if (S.designZoom && (want === "design" || want === "outliner")) setRightTab(want);
});

const leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg");
leaders.id = "design-leaders";
leaders.setAttribute("hidden", "");
document.body.appendChild(leaders);
const pointers: { path: string; row: HTMLElement; line: SVGLineElement }[] = [];

function section(title: string): HTMLElement
{
  const block = el("section");
  block.appendChild(el("h4", title));
  listBody.appendChild(block);
  return block;
}

function chips(parent: HTMLElement, kind: "op" | "datum", names: string[]): void
{
  const row = el("div", "", "chips");
  for (const name of names)
  {
    const chip = el("button", name, kind === "datum" ? "chip datum" : "chip");
    chip.type = "button";
    chip.addEventListener("click", () => setActive({ kind, name }));
    chip.addEventListener("pointerenter", () => setHovered({ kind, name }));
    chip.addEventListener("pointerleave", () => clearHovered(kind, name));
    row.appendChild(chip);
  }
  parent.appendChild(row);
}

function hops(parent: HTMLElement, items: IDesignTraceHop[]): void
{
  const rows = el("ul", "", "hops");
  for (const item of items)
  {
    const row = el("li");
    const open = el("button", item.op, "chip");
    open.type = "button";
    open.title = "Open this operation";
    open.addEventListener("click", () => setActive({ kind: "op", name: item.op }));
    row.appendChild(open);
    for (const text of item.steps) row.appendChild(el("p", text, "hop-step"));
    rows.appendChild(row);
  }
  parent.appendChild(rows);
}

// A phone shows the walkthrough in a sheet over the map; this folds it to its title bar.
function foldControl(): HTMLElement
{
  const fold = el("button", opFolded ? "▴" : "▾", "cl-fold");
  fold.type = "button";
  fold.title = opFolded ? "Show the walkthrough" : "Fold the walkthrough";
  fold.setAttribute("aria-label", fold.title);
  fold.setAttribute("aria-expanded", opFolded ? "false" : "true");
  fold.addEventListener("click", (event) => { event.stopPropagation(); opFolded = !opFolded; renderSheet(); });
  return fold;
}

function head(name: string, color: string, leave: () => void): void
{
  const header = el("header");
  const back = el("button", "←", "cl-back");
  back.type = "button";
  back.title = "All design";
  back.setAttribute("aria-label", "Back to all design");
  back.addEventListener("click", leave);
  header.appendChild(back);
  const title = el("strong", name);
  title.style.setProperty("--op", color);
  header.appendChild(title);
  if (phoneQuery.matches) header.appendChild(foldControl());
  listHead.appendChild(header);
}

function addLeader(row: HTMLElement, path: string, color: string): void
{
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("stroke", color);
  leaders.appendChild(line);
  pointers.push({ path, row, line });
}

function openFile(path: string): void
{
  const [node, file] = fileIndex(path);
  if (node >= 0) selectFile(node, file);
}

function designFiles(choice: NonNullable<Choice>): string[]
{
  if (choice.kind === "op") return operationFiles(choice.name);
  return S.DESIGN.data[choice.name]?.files ?? [];
}

function setActive(next: Choice): void
{
  if (next !== null && next.kind === "op") { openOperation(next.name); return; }
  if (trail.operation !== null) closeOperation();
  active = next;
  chosenStep = null;
  hoverStep = null;
  if (next !== null)
  {
    if (revealFiles(designFiles(next))) { build(); renderOutliner(); }
    if (!phoneQuery.matches) { setRightTab("design"); revealOutliner(); }
  }
  renderSheet();
  if (next !== null) frameChoice(next);
}

// The design view answers a choice by going there: opening a building or a hexagon is a camera
// instruction, not the map drifting on its own, so it moves even when the Camera option is off. That
// option governs the city view, where a map moving under the reader is what it was added for.
function focusTo(goal: CamGoal): void
{
  S.camGoal = goal;
}

// Brings the chosen building or hexagon towards the middle of the canvas — on a phone into the upper
// half, since the sheet covers the lower.
function frameChoice(choice: NonNullable<Choice>): void
{
  if (!codespace) return;
  let point: BABYLON.Vector3 | null = null;
  if (choice.kind === "op")
  {
    const spot = codespace.spots.find((candidate) => candidate.name === choice.name);
    if (spot) point = new V3(spot.goalX, spot.height / 2, spot.goalZ);
  }
  else
  {
    const datum = codespace.data.find((candidate) => candidate.name === choice.name);
    if (datum) point = new V3(datum.goalX, 0.2, datum.goalZ);
  }
  if (!point) return;
  const a = camera.alpha, b = camera.beta;
  const up = new V3(-Math.cos(a) * Math.cos(b), Math.sin(b), -Math.sin(a) * Math.cos(b));
  const lift = camera.radius * Math.tan(camera.fov / 2) * 0.5;
  focusTo({ target: point.subtract(up.scale(lift)), radius: camera.radius });
}

function setChosenStep(index: number | null): void
{
  chosenStep = index;
  renderSheet();
  projection?.highlight(index);
}

function renderSheet(): void
{
  pointers.length = 0;
  listHead.replaceChildren();
  listBody.replaceChildren();
  leaders.replaceChildren();
  const spot = active?.kind === "op" ? codespace?.spots.find((candidate) => candidate.name === active!.name) : undefined;
  const datum = active?.kind === "datum" ? codespace?.data.find((candidate) => candidate.name === active!.name) : undefined;
  const showIndex = !spot && !datum && S.designZoom && codespace !== null;
  list.hidden = !spot && !datum && !showIndex;
  if (!spot && !datum) leaders.setAttribute("hidden", ""); else leaders.removeAttribute("hidden");
  list.classList.toggle("index", showIndex);
  const phone = phoneQuery.matches;
  const foldedNow = phone && (spot !== undefined || datum !== undefined ? opFolded : showIndex && !indexOpen);
  list.classList.toggle("folded", foldedNow);
  listBody.hidden = foldedNow && spot === undefined;
  listHead.hidden = spot !== undefined;
  if (spot) renderOperation(spot);
  else if (datum) renderData(datum.name);
  else { active = null; if (showIndex) renderIndex(codespace!); }
  applyActive();
}

let indexOpen = false, opFolded = false;
function renderIndex(at: Codespace): void
{
  const ops = at.spots.filter((spot) => opShown(spot.name));
  const shownData = at.data.filter((datum) => dataShown(datum.name));
  const filtering = filterView !== null && filterView.filtering;
  if (phoneQuery.matches)
  {
    const counts = filtering
      ? "showing " + ops.length + " of " + filterView!.totalOperations + " operations · " + shownData.length + " of " + filterView!.totalData + " data"
      : ops.length + " operations · " + at.data.length + " data";
    const toggle = el("button", counts + " " + (indexOpen ? "▾" : "▴"), "index-toggle");
    toggle.type = "button";
    toggle.addEventListener("click", () => { indexOpen = !indexOpen; renderSheet(); });
    listHead.appendChild(toggle);
    if (!indexOpen) return;
  }
  else
  {
    const counts = filtering
      ? ops.length + "/" + filterView!.totalOperations + " ops · " + shownData.length + "/" + filterView!.totalData + " data"
      : ops.length + " ops · " + at.data.length + " data";
    listHead.appendChild(el("span", "Design", "panel-title"));
    listHead.appendChild(el("span", counts, "cl-count"));
  }
  const opList = el("div", "", "index-list");
  for (const spot of ops)
  {
    const row = el("button", "", "index-op");
    row.type = "button";
    row.dataset.op = spot.name;
    row.style.setProperty("--op", at.trays.find((tray) => tray.subsystem === spot.subsystem)?.tint ?? GreyTint);
    row.appendChild(el("span", spot.name));
    row.appendChild(el("small", String(spot.count)));
    row.addEventListener("click", () => setActive({ kind: "op", name: spot.name }));
    row.addEventListener("pointerenter", () => setHovered({ kind: "op", name: spot.name }));
    row.addEventListener("pointerleave", () => clearHovered("op", spot.name));
    opList.appendChild(row);
  }
  section("Operations").appendChild(opList);
  chips(section("Data"), "datum", shownData.map((datum) => datum.name));
}

function folderLabel(folder: string): string
{
  return folder === "" ? "(root)" : folder + "/";
}

function whereOf(paths: string[]): string
{
  const folders = [...new Set(paths.map(folderOf))];
  if (folders.length === 0) return "";
  if (folders.length === 1) return folderLabel(folders[0]);
  return folders.map((folder) => folder.split("/").pop() || "(root)").join(" + ");
}

// An operation reads as a sheet: what it takes in and puts out, the folders it spans, then one card per step.
function renderOperation(spot: Spot): void
{
  const op = S.DESIGN.operations[spot.name];
  const known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const sheet = el("div", "", "op-sheet");
  const top = el("div", "", "op-head");
  const back = el("button", "←", "op-back");
  back.type = "button";
  back.title = "Back to the map";
  back.setAttribute("aria-label", "Back to the map");
  back.addEventListener("click", () => stepBack());
  top.append(back, el("h2", spot.name, "op-title"));
  if (phoneQuery.matches) top.appendChild(foldControl());
  sheet.appendChild(top);

  const files = known(operationFiles(spot.name));
  const folders = [...new Set(files.map(folderOf))];
  const sub = [spot.subsystem, files.length + (files.length === 1 ? " file" : " files"), folders.length + (folders.length === 1 ? " folder zone" : " folder zones")].filter((part) => part !== null);
  sheet.appendChild(el("div", sub.join(" · "), "op-sub"));

  if (op && (op.reads.length > 0 || op.writes.length > 0))
  {
    const io = el("div", "", "op-io");
    for (const [kind, names] of [["reads", op.reads], ["writes", op.writes]] as const)
      for (const name of names)
      {
        const chip = el("span", "", "io-chip " + kind);
        chip.append(el("b", kind === "reads" ? "READS" : "WRITES"), document.createTextNode(" " + name));
        chip.addEventListener("click", () => setActive({ kind: "datum", name }));
        chip.addEventListener("pointerenter", () => setHovered({ kind: "datum", name }));
        chip.addEventListener("pointerleave", () => clearHovered("datum", name));
        io.appendChild(chip);
      }
    sheet.appendChild(io);
  }

  if (folders.length > 0)
  {
    const zones = el("div", "", "op-zones");
    zones.appendChild(el("span", "ZONES", "zones-label"));
    for (const folder of folders)
    {
      const chip = el("span", "", "zone-chip");
      const dot = el("i", "", "dot");
      dot.style.setProperty("--c", folderColor(folder + "/x"));
      chip.title = folder;
      chip.append(dot, el("span", folderLabel(folder), "zone-name"));
      zones.appendChild(chip);
    }
    sheet.appendChild(zones);
  }

  const steps = op && op.steps.length > 0 ? op.steps.map((step) => ({ text: step.text, files: known(step.files) })) : [{ text: "Files", files }];
  const stepList = el("ol", "", "op-steps");
  steps.forEach((entry, index) =>
  {
    const row = el("li", "", "op-step");
    const on = chosenStep === index;
    const changed = entry.files.filter(isChanged);
    row.classList.toggle("on", on);
    row.classList.toggle("changed", changed.length > 0);
    row.appendChild(el("span", index + 1 + ".", "n"));
    row.appendChild(el("span", entry.text, "text"));
    const where = whereOf(entry.files);
    const whereText = where + (changed.length > 0 ? " · " + changed.length + " changed" : "");
    const whereEl = el("span", whereText, "where");
    whereEl.title = whereText;
    row.appendChild(whereEl);
    if (on)
    {
      const pills = el("div", "", "step-files");
      for (const path of entry.files)
      {
        const pill = el("button", path.split("/").pop() ?? path, "file-pill");
        pill.type = "button";
        pill.title = path + (S.FILE_SUMMARIES.get(path) ? "\n" + S.FILE_SUMMARIES.get(path) : "");
        pill.addEventListener("click", (event) => { event.stopPropagation(); openFile(path); });
        pills.appendChild(pill);
        addLeader(pill, path, "#3fe0ff");
        if (isChanged(path))
        {
          const mini = el("button", "diff", "diff-btn mini");
          mini.type = "button";
          mini.title = "Show the change in " + path;
          mini.addEventListener("click", (event) => { event.stopPropagation(); openDiff([path]); });
          pills.appendChild(mini);
        }
      }
      if (changed.length > 0)
      {
        const diff = el("button", "Diff · " + changed.length + (changed.length === 1 ? " file" : " files"), "diff-btn");
        diff.type = "button";
        diff.title = "Show what changed in this step's files since the last commit";
        diff.addEventListener("click", (event) => { event.stopPropagation(); openDiff(changed); });
        pills.appendChild(diff);
      }
      row.appendChild(pills);
    }
    row.addEventListener("click", () => setChosenStep(on ? null : index));
    row.addEventListener("pointerenter", () => { hoverStep = index; projection?.highlight(index); });
    row.addEventListener("pointerleave", () => { hoverStep = null; projection?.highlight(chosenStep); });
    stepList.appendChild(row);
  });
  sheet.appendChild(stepList);

  if (op && op.rules.length > 0)
  {
    const rules = el("ul", "", "op-rules");
    for (const rule of op.rules) rules.appendChild(el("li", rule));
    sheet.appendChild(rules);
  }
  const foot = el("div", "", "op-foot");
  foot.append(el("span", "Scroll slabs to inspect blocks"), el("span", "Esc back to codespace"));
  sheet.appendChild(foot);
  listBody.appendChild(sheet);
}

function renderData(name: string): void
{
  const datum = S.DESIGN.data[name];
  head(name, cssColor(Gold), () => setActive(null));
  if (datum?.summary) listBody.appendChild(el("p", datum.summary));
  if (datum?.layer) listBody.appendChild(el("p", "Held in the " + datum.layer + " layer", "meta"));
  const trace = designTrace(S.DESIGN.data, S.DESIGN.operations, name);
  if (trace.comesFrom.length > 0) hops(section("Comes from"), trace.comesFrom);
  if (trace.goesTo.length > 0) hops(section("Goes to"), trace.goesTo);
  const held = datum?.files ?? [];
  if (held.length > 0)
  {
    const rows = el("ul", "", "files shown");
    for (const path of held)
    {
      const row = el("li", path.split("/").pop() ?? path);
      row.title = path + (S.FILE_SUMMARIES.get(path) ? "\n" + S.FILE_SUMMARIES.get(path) : "");
      row.addEventListener("click", () => openFile(path));
      rows.appendChild(row);
      if (S.fileRecords.has(path)) addLeader(row, path, cssColor(Gold));
    }
    section("Files").appendChild(rows);
  }
  if (datum && (datum.rules?.length ?? 0) > 0)
  {
    const rules = el("ul", "", "rules");
    for (const rule of datum.rules!) rules.appendChild(el("li", rule));
    section("Rules").appendChild(rules);
  }
}

function placeLeaders(transform: BABYLON.Matrix, viewport: BABYLON.Viewport): void
{
  if (pointers.length === 0) return;
  const box = list.getBoundingClientRect();
  if (box.width === 0 || box.height === 0)
  {
    for (const { line } of pointers) line.style.display = "none";
    return;
  }
  const bodyBox = listBody.getBoundingClientRect();
  const midX = (box.left + box.right) / 2;
  // On a phone the sheet is a bar across the bottom, so a leader leaves the row itself and runs up to
  // the map. On desktop the sheet is a side column, so the line starts at the edge facing the file.
  const bottomBar = phoneQuery.matches;
  const rows = pointers.map(({ path, row, line }) => ({ path, line, rowBox: row.getBoundingClientRect() }));
  for (const { path, line, rowBox } of rows)
  {
    const rec = S.fileRecords.get(path);
    const hidden = !rec || rowBox.bottom < bodyBox.top || rowBox.top > bodyBox.bottom;
    line.style.display = hidden ? "none" : "";
    if (hidden) continue;
    const p = V3.Project(rec.shape.position, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    line.setAttribute("x1", String(bottomBar ? (rowBox.left + rowBox.right) / 2 : (p.x < midX ? box.left : box.right)));
    line.setAttribute("y1", String(bottomBar ? rowBox.top : Math.min(rowBox.bottom, Math.max(rowBox.top, (rowBox.top + rowBox.bottom) / 2))));
    line.setAttribute("x2", p.x.toFixed(1));
    line.setAttribute("y2", p.y.toFixed(1));
  }
}

// ---- the map's pointer ----

type Meta = { op?: string; datum?: string; blocker?: string; up?: boolean; field?: "spot" | "datum" | "pool"; look?: string } | null;

// What a pick landed on. A building or a hexagon is one mesh of copies, so the mesh names the kind and
// the copy's own index names the thing; every other mesh answers for itself.
function pickMeta(mesh: BABYLON.Mesh, index: number): Meta
{
  const meta = mesh.metadata as Meta;
  if (meta === null) return null;
  if (meta.field === "spot")
  {
    if (index < 0) return meta;
    const spot = codespace?.spots[index];
    return spot !== undefined && spot.look === meta.look && spot.sink < 0.985 && opShown(spot.name) ? { op: spot.name } : null;
  }
  if (meta.field === "pool")
  {
    const spot = codespace?.pool.find((box) => box.mesh === mesh)?.spot;
    return spot != null && spot.sink < 0.985 && opShown(spot.name) ? { op: spot.name } : null;
  }
  if (meta.field === "datum")
  {
    if (index < 0) return meta;
    const datum = codespace?.data[index];
    return datum !== undefined && dataShown(datum.name) ? { datum: datum.name } : null;
  }
  return meta;
}

export function designHover(x: number, y: number): void
{
  if (!S.designZoom || !codespace) return;
  const hit = scene.pick(x, y, (mesh, index) =>
  {
    const meta = pickMeta(mesh, index);
    if (meta === null) return false;
    if (meta.field !== undefined) return true;
    return meta.op !== undefined || meta.datum !== undefined;
  });
  const meta = hit.hit ? pickMeta(hit.pickedMesh, hit.thinInstanceIndex) : null;
  const next: Choice = meta?.op !== undefined ? { kind: "op", name: meta.op } : meta?.datum !== undefined ? { kind: "datum", name: meta.datum } : null;
  if (next === null)
  {
    if (hoverFromMap && gapSince === null) gapSince = performance.now();
    return;
  }
  gapSince = null;
  hoverFromMap = true;
  if (next.kind !== hovered?.kind || next.name !== hovered?.name) setHovered(next);
}

export function designTap(): boolean
{
  if (!S.designZoom) return false;
  if (pickFloor(scene.pointerX, scene.pointerY) !== null) return false;
  const file = pickFile(scene.pointerX, scene.pointerY);
  if (file) { selectFile(file.node, file.file); return true; }
  const hit = scene.pick(scene.pointerX, scene.pointerY, (mesh, index) =>
  {
    // A custom predicate replaces Babylon's own enabled/pickable checks; a wall taken down for an
    // open subsystem says so in its metadata, and must not answer a tap.
    const meta = pickMeta(mesh, index);
    if (meta === null) return false;
    if (meta.field !== undefined) return true;
    if (meta.blocker !== undefined) return meta.up === true;
    return meta.op !== undefined ? opShown(meta.op) : meta.datum !== undefined && dataShown(meta.datum);
  });
  const meta = hit.hit ? pickMeta(hit.pickedMesh, hit.thinInstanceIndex) : null;
  // A closed subsystem's wall takes the tap and opens that subsystem. A data hexagon has no tray,
  // so it waits for any subsystem to be open.
  if (meta?.blocker !== undefined) { openSubsystem(meta.blocker); return true; }
  if (meta?.datum !== undefined) { if (trail.subsystem !== null) choose("datum", meta.datum); return true; }
  if (meta?.op !== undefined)
  {
    const subsystem = subsystemOf(meta.op);
    if (subsystem !== null && trail.subsystem !== subsystem) { openSubsystem(subsystem); return true; }
    setActive({ kind: "op", name: meta.op });
    return true;
  }
  const folder = folderUnderPointer();
  if (folder !== null) { toggleFolder(folder); return true; }
  const tray = trayAt();
  if (tray !== null && tray.subsystem !== null) { openSubsystem(tray.subsystem); return true; }
  stepBack();
  return true;
}

function groundUnderPointer(): { x: number; z: number } | null
{
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, BABYLON.Matrix.IdentityReadOnly, camera);
  if (Math.abs(ray.direction.y) < 1e-6) return null;
  const t = -ray.origin.y / ray.direction.y;
  if (t < 0) return null;
  return { x: ray.origin.x + ray.direction.x * t, z: ray.origin.z + ray.direction.z * t };
}

// The strips are merged meshes that cannot be picked, so the folder under the pointer is found on the ground plane.
function folderUnderPointer(): string | null
{
  if (!projection || trail.operation === null) return null;
  const at = groundUnderPointer();
  return at === null ? null : projection.folderAt(at.x, at.z);
}

export function designOverFolder(): boolean
{
  return S.designZoom && folderUnderPointer() !== null;
}

function trayAt(): Tray | null
{
  if (!codespace) return null;
  const at = groundUnderPointer();
  if (at === null) return null;
  const x = at.x, z = at.z;
  return codespace.trays.find((tray) => Math.abs(x - tray.goal.x) <= tray.goal.w / 2 && Math.abs(z - tray.goal.z) <= tray.goal.d / 2) ?? null;
}

const tagSizes = new WeakMap<HTMLElement, { w: number; h: number }>();
let shownTags = new Set<string>();
let shownNames = new Set<string>();
let hoverStep: number | null = null;

function stepFiles(): Set<string>
{
  const index = hoverStep ?? chosenStep;
  const op = trail.operation === null ? undefined : S.DESIGN.operations[trail.operation];
  return new Set(index === null || !op ? [] : op.steps[index]?.files ?? []);
}

const plainSizes = new WeakMap<HTMLElement, { w: number; h: number; key: string }>();
const claimTags = stableClaimer();
const claimNames = stableClaimer();
const claimPlain = stableClaimer();

function sizeOf(element: HTMLElement): { w: number; h: number }
{
  let size = tagSizes.get(element);
  if (!size || size.w === 0) { size = { w: element.offsetWidth, h: element.offsetHeight }; tagSizes.set(element, size); }
  return size;
}

export function placeDesignLabels(): void
{
  if (overlay.hidden) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(width, height);
  const project = (point: BABYLON.Vector3): BABYLON.Vector3 => V3.Project(point, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
  const taken: IScreenBox[] = [];
  const files: { one: Pin; x: number; y: number; depth: number }[] = [];
  const names: { one: Pin; x: number; y: number; depth: number }[] = [];
  // Reads (sizes) come first and writes after, so a frame forces at most one layout.
  const placed: { one: Pin; p: BABYLON.Vector3 | null }[] = [];
  const plain: { one: Pin; p: BABYLON.Vector3 }[] = [];
  for (const one of pins)
  {
    // A name that is put away is not drawn at all: no projection, no claiming, no transform. On a
    // repository of a few hundred operations most of the pins are put away on any one frame, so this
    // is where the frame goes; a pin that comes back is placed by the same call that reveals it.
    if (one.el.classList.contains("quiet") || one.el.style.display === "none")
    {
      if (one.el.style.visibility !== "hidden") one.el.style.visibility = "hidden";
      continue;
    }
    if (one.el.style.visibility !== "") one.el.style.visibility = "";
    const point = one.at();
    const p = point === null ? null : project(point);
    placed.push({ one, p });
    if (p !== null && one.file === undefined && one.datum === undefined && one.offset === "-50%,-50%") plain.push({ one, p });
    else if (p !== null && (one.file !== undefined || one.datum !== undefined)) sizeOf(one.el);
  }
  // The tray names (and any roof name a hover revealed) are the map's own furniture. A narrow canvas
  // packs the trays together, so they claim their boxes the way the file and data names do, and a name
  // that loses its place is culled rather than drawn over its neighbour.
  if (plain.length > 0)
  {
    const candidates: ICandidate[] = plain.map(({ one, p }) =>
    {
      const key = one.el.className + "|" + one.el.textContent;
      let size = plainSizes.get(one.el);
      if (!size || size.key !== key || size.w === 0) { size = { w: one.el.offsetWidth, h: one.el.offsetHeight, key }; plainSizes.set(one.el, size); }
      return { key, box: { left: p.x - size.w / 2, right: p.x + size.w / 2, top: p.y - size.h / 2, bottom: p.y + size.h / 2 }, tier: 0, shown: true, depth: p.z };
    });
    const kept = claimPlain(candidates, []);
    for (const { one } of plain) one.el.classList.toggle("culled", !kept.has(one.el.className + "|" + one.el.textContent));
    for (const candidate of candidates) if (kept.has(candidate.key)) taken.push(candidate.box);
  }
  for (const { one, p } of placed)
  {
    if (p === null) { if (one.el.style.visibility !== "hidden") one.el.style.visibility = "hidden"; continue; }
    if (one.el.style.visibility !== "") one.el.style.visibility = "";
    const transformText = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(" + one.offset + ")" + (one.angle ? " rotate(" + one.angle(project).toFixed(1) + "deg)" : "");
    if (transformText !== one.last) { one.el.style.transform = transformText; one.last = transformText; }
    if (one.file !== undefined) files.push({ one, x: p.x, y: p.y, depth: p.z });
    else if (one.datum !== undefined) names.push({ one, x: p.x, y: p.y, depth: p.z });
  }
  if (files.length > 0)
  {
    const selected = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
    const inStep = stepFiles();
    const candidates: ICandidate[] = files.map(({ one, x, y, depth }) =>
    {
      const path = one.file as string;
      const size = sizeOf(one.el);
      return {
        key: path,
        box: { left: x - size.w / 2, right: x + size.w / 2, top: y - size.h, bottom: y },
        tier: path === selected ? 0 : inStep.has(path) ? 1 : isChanged(path) ? 2 : 3,
        shown: shownTags.has(path),
        depth,
      };
    });
    const kept = claimTags(candidates, taken);
    if (kept !== shownTags) for (const { one } of files) one.el.classList.toggle("culled", !kept.has(one.file as string));
    shownTags = kept;
  }
  if (names.length > 0)
  {
    const focus = active ?? hovered;
    const op = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : trail.operation !== null ? S.DESIGN.operations[trail.operation] : undefined;
    const wired = new Set([...(op?.reads ?? []), ...(op?.writes ?? [])]);
    const candidates: ICandidate[] = names.filter(({ one }) => !one.el.classList.contains("quiet")).map(({ one, x, y, depth }) =>
    {
      const name = one.datum as string;
      const size = sizeOf(one.el);
      return {
        key: name,
        box: { left: x - size.w / 2, right: x + size.w / 2, top: y + 16, bottom: y + 16 + size.h },
        tier: focus?.kind === "datum" && focus.name === name ? 0 : wired.has(name) ? 1 : 2,
        shown: shownNames.has(name),
        depth,
      };
    });
    const kept = claimNames(candidates, taken);
    if (kept !== shownNames) for (const { one } of names) one.el.classList.toggle("culled", !kept.has(one.datum as string));
    shownNames = kept;
  }
  projection?.place(transform, viewport);
  placeLeaders(transform, viewport);
}

// ---- every frame ----

function filterSignature(): string
{
  return hasFilters() ? [...S.outliner.subsystems].sort().join(",") + "/" + [...S.outliner.layers].sort().join(",") + "/" + (S.tagFilter ?? "") + "/" + (S.isolatedFiles?.size ?? "") : "";
}

let changesRef: typeof S.FILE_CHANGES | null = null;
let liftedFor: IDrillLayout | null | undefined;
let targetsFor: { drill: IDrillLayout | null; records: number; first: unknown; routed: boolean } | null = null;

let gaugeFor: { on: boolean; home: unknown; layers: unknown } | null = null;
function syncGaugeLayers(): void
{
  const on = S.designZoom && lens === "design";
  const home = on && trail.operation !== null ? openHome : null;
  if (gaugeFor !== null && gaugeFor.on === on && gaugeFor.home === home && gaugeFor.layers === S.FILE_LAYERS) return;
  gaugeFor = { on, home, layers: S.FILE_LAYERS };
  if (!on) { S.gaugeOnly = null; return; }
  const only = new Set<string>();
  if (home !== null)
    for (const path of home.keys()) { const layer = S.FILE_LAYERS.get(path); if (layer !== undefined) only.add(layer); }
  S.gaugeOnly = [...only];
}

export function designTargets(): void
{
  syncGaugeLayers();
  if (gapSince !== null && (!S.designZoom || performance.now() - gapSince >= HoverGrace))
  {
    hoverFromMap = false;
    setHovered(null);
  }
  if (!S.designZoom) return;
  const key = S.graphSignature + "|" + S.fileRecords.size + "|" + filterSignature() + "|" + designSignature();
  const rebuilt = codespace === null || key !== layoutKey;
  if (rebuilt)
  {
    filterView = designFilterView(S.DESIGN.data, S.DESIGN.operations, hasFilters(), inScene);
    const closing = trail.operation;
    disposeCodespace();
    codespace = buildCodespace();
    layoutKey = key;
    openKey = "";
    openFoot = null;
    changesRef = null;
    liftedFor = undefined;
    targetsFor = null;
    if (codespace) placeGoals(codespace, true);
    if (closing !== null && codespace === null) trail.operation = null;
    renderSheet();
  }
  if (!codespace) return;
  setScenery(false);
  syncOpen(codespace);
  const glided = glide(codespace);
  syncBlockers(codespace);
  const view = currentDrill(codespace);
  const drill = view?.drill ?? null;
  const first = S.fileRecords.values().next().value?.target;
  const routed = S.trace !== null;
  const stale = targetsFor === null || targetsFor.drill !== drill || targetsFor.records !== S.fileRecords.size || targetsFor.first !== first || routed || targetsFor.routed;
  if (rebuilt || glided || stale)
  {
    targetsFor = { drill, records: S.fileRecords.size, first, routed };
    for (const rec of S.fileRecords.values())
    {
      const home = view?.drill.home.get(rec.path);
      let size = sizes.get(rec);
      if (!size) { size = { rest: rec.targetSize, block: blockOf(rec.targetSize), mine: new V3(0.02, 0.02, 0.02) }; sizes.set(rec, size); }
      else if (rec.targetSize !== size.mine && rec.targetSize !== size.rest && rec.targetSize !== size.block) { size = { rest: rec.targetSize, block: blockOf(rec.targetSize), mine: size.mine }; sizes.set(rec, size); }
      if (home) { rec.target.set(home.x, home.y, home.z); rec.targetSize = size.block; continue; }
      const owner = codespace.owner.get(rec.path);
      rec.target.set(owner ? owner.x : 0, 0.5, owner ? owner.z : 0);
      rec.targetSize = size.mine;
    }
  }
  if (rebuilt || liftedFor !== drill)
  {
    liftedFor = drill;
    showOnly(new Set(view ? view.drill.home.keys() : []));
  }
  syncProjection(view);
  syncSlabs(drill);
  syncCrumbs();
  syncAgent();
  if (rebuilt || S.FILE_CHANGES !== changesRef)
  {
    changesRef = S.FILE_CHANGES;
    for (const spot of codespace.spots)
    {
      spot.changed = spot.files.filter(isChanged).length;
      spot.badge.textContent = spot.changed + " chg";
    }
    applyActive();
  }
  if (rebuilt)
  {
    buildLayerPlanes();
    if (enterPending)
    {
      enterPending = false;
      camera.alpha = CODESPACE_ALPHA;
      camera.beta = DEFAULT_BETA;
      if (instantEnter) frameCentroid(codespace); else centerView(false);
      instantEnter = false;
      if (S.camGoal) S.camGoal.alpha = CODESPACE_ALPHA;
    }
  }
  if (pendingDesign !== null)
  {
    const wanted = pendingDesign.toLowerCase();
    const name = Object.keys(S.DESIGN.operations).find((one) => one.toLowerCase() === wanted);
    pendingDesign = null;
    if (name) openOperation(name);
  }
  if (pendingOpen !== null)
  {
    const wanted = pendingOpen;
    pendingOpen = null;
    applyOpen(wanted.kind, wanted.name);
  }
  updateOpPulses(performance.now());
  // The buildings and hexagons follow the glide, the lenses, the filters, and the agent in one pass.
  placeCampus(codespace, rebuilt || glided);
}

// ---- the agent ----

let agentShown = "";
let agentStepKey = "";
let agentProjection: IProjection | null = null;
let agentFoldersFor: IProjection | null = null;
const litTrays = new Set<Tray>();
const TrayBase = BABYLON.Color3.FromHexString("#0d1726");

// The operations that name a file, in the order the map lists them.
function operationsNaming(path: string): { name: string; subsystem: string | null; shown: boolean }[]
{
  if (!codespace) return [];
  const found: { name: string; subsystem: string | null; shown: boolean }[] = [];
  for (const spot of codespace.spots) if (spot.files.includes(path)) found.push({ name: spot.name, subsystem: spot.subsystem, shown: opShown(spot.name) });
  return found;
}

function agentDrawn(): IDrawn
{
  return {
    ...cityDrawn,
    campus: lens !== "folders",
    operation: trail.operation,
    subsystem: trail.subsystem,
    fileBox: (path) => trail.operation !== null && openHome !== null && openHome.has(path) && S.fileRecords.has(path) && inScene(path),
    headerOfFolder: (folder) => trail.operation !== null && projectedView !== null && projectedView.drill.rows.some((row) => row.kind === "band" && row.folder === folder) ? folder : null,
    headerOf: (path) => trail.operation === null ? null : openHidden.get(path)?.band ?? null,
    operationsNaming,
    hasTray: (subsystem) => codespace?.trays.some((tray) => tray.subsystem === subsystem) ?? false,
    subsystemOf: (path) => subsystemOfPath(S.SUBSYSTEM_DEFS, path) ?? null,
  };
}

// Where an agent's pointer lands on the campus, when the thing is a building, a tray, or a folder header.
function agentWorld(anchor: IAnchor): BABYLON.Vector3 | null
{
  if (!codespace) return null;
  if (anchor.kind === "building")
  {
    const spot = codespace.spots.find((one) => one.name === anchor.name);
    return spot === undefined || spot.sink > 0.6 ? null : new V3(spot.x, 0.1 + spot.height * (1 - spot.sink), spot.z);
  }
  if (anchor.kind === "tray")
  {
    const tray = codespace.trays.find((one) => one.subsystem === anchor.name);
    return tray === undefined ? null : new V3(tray.x, 0.15, tray.z);
  }
  if (anchor.kind === "header" && trail.operation !== null && projectedView !== null)
  {
    const row = projectedView.drill.rows.find((one) => one.kind === "band" && one.folder === anchor.name);
    return row !== undefined && row.kind === "band" ? new V3(row.anchor.x, row.anchor.y, row.anchor.z) : null;
  }
  return null;
}

// The operation, or failing that the subsystem, that a file is in: what following the agent opens.
function agentGoal(given: string): IFollowGoal | null
{
  if (!codespace || lens === "folders") return null;
  const path = given.replace(/\/+$/, "");
  const naming = operationsNaming(path).filter((one) => one.shown);
  const open = trail.operation === null ? undefined : naming.find((one) => one.name === trail.operation);
  const op = open ?? naming[0];
  if (op !== undefined) return { kind: "operation", name: op.name };
  if (operationsNaming(path).length > 0) return null;
  const subsystem = subsystemOfPath(S.SUBSYSTEM_DEFS, path);
  return subsystem !== undefined && codespace.trays.some((tray) => tray.subsystem === subsystem) ? { kind: "subsystem", name: subsystem } : null;
}

// Makes the buildings, trays, and folder headers under the agent's pointers glow in its colours. A
// building warms in its own fill, since a copy of its mesh cannot carry an outline colour of its own.
function lightAgent(groups: readonly IPointerGroup[]): void
{
  if (!codespace) return;
  const spots = new Map<string, BABYLON.Color3>(), trays = new Map<string, BABYLON.Color3>(), folders = new Set<string>();
  for (const group of groups)
  {
    const color = BABYLON.Color3.FromHexString(AGENT_COLORS[group.kind] ?? AGENT_COLORS.read);
    if (group.anchor.kind === "building" && !spots.has(group.anchor.name)) spots.set(group.anchor.name, color);
    else if (group.anchor.kind === "tray" && !trays.has(group.anchor.name)) trays.set(group.anchor.name, color);
    else if (group.anchor.kind === "header") folders.add(group.anchor.name);
  }
  const key = [...spots.keys()].join("|") + "#" + [...trays.keys()].join("|") + "#" + [...folders].join("|");
  if (key !== agentShown || projection !== agentFoldersFor)
  {
    agentShown = key;
    agentFoldersFor = projection;
    applyActive();
    projection?.agentFolders(folders);
    for (const tray of [...litTrays]) if (!trays.has(tray.subsystem ?? "")) { tray.material.emissiveColor = TrayBase; litTrays.delete(tray); }
  }
  const t = 0.5 + 0.5 * Math.sin(performance.now() / 260);
  agentBuildings = new Map();
  for (const spot of codespace.spots)
  {
    const color = spots.get(spot.name);
    if (color === undefined || spot.sink >= 0.3 || !opShown(spot.name)) continue;
    agentBuildings.set(spot.name, { tint: tintOver(SideColor, color, 1), k: 0.3 + 0.3 * t });
  }
  for (const tray of codespace.trays)
  {
    const color = tray.subsystem === null ? undefined : trays.get(tray.subsystem);
    if (color === undefined) continue;
    litTrays.add(tray);
    const mix = 0.22 + 0.18 * t;
    tray.material.emissiveColor = new BABYLON.Color3(TrayBase.r + (color.r - TrayBase.r) * mix, TrayBase.g + (color.g - TrayBase.g) * mix, TrayBase.b + (color.b - TrayBase.b) * mix);
  }
}

function syncAgent(): void
{
  const path = lens !== "folders" && agentVisible() ? S.agentCursor : null;
  const op = trail.operation === null ? undefined : S.DESIGN.operations[trail.operation];
  const stepIndexes = new Set<number>();
  if (op !== undefined && path !== null) op.steps.forEach((step, index) => { if (step.files.includes(path)) stepIndexes.add(index); });
  const stepKey = (trail.operation ?? "") + "|" + [...stepIndexes].join(",") + "|" + listBody.childElementCount;
  if (stepKey !== agentStepKey || agentProjection !== projection)
  {
    agentStepKey = stepKey;
    agentProjection = projection;
    projection?.agent(stepIndexes);
    listBody.querySelectorAll<HTMLElement>(".op-step").forEach((row, index) => row.classList.toggle("agent", stepIndexes.has(index)));
  }
}

// Follow drills the way the map's own press does, and on this page only: the subsystem first, then the operation.
registerAgentHost({
  drawn: agentDrawn,
  world: agentWorld,
  goalOf: agentGoal,
  open: (goal) => designOpen(goal.kind, goal.name),
  light: lightAgent,
});

function setScenery(visible: boolean): void
{
  if (!visible)
  {
    const all = sceneryMeshes();
    hiddenScenery = hiddenScenery.filter((mesh) => all.includes(mesh));
    for (const mesh of all) if (!hiddenScenery.includes(mesh)) { mesh.setEnabled(false); hiddenScenery.push(mesh); }
    return;
  }
  for (const mesh of hiddenScenery) mesh.setEnabled(true);
  hiddenScenery = [];
}

// ---- the open operation's projection ----

let projection: IProjection | null = null;
let projectionKey = "";
let framePending = false;
let slabs: ISlabs | null = null;
let slabsFor = "";
let fileTags: Pin[] = [];

interface ICurrentDrill { id: string; drill: IDrillLayout; box: { minX: number; maxX: number; minZ: number; maxZ: number; height: number } }

interface IDrillMemo
{
  name: string; op: unknown; x: number; z: number; open: unknown; step: number | null; gap: number;
  records: number; first: unknown; design: unknown; layers: unknown; order: unknown; result: IDrillLayout | null;
}
const drillMemo: IDrillMemo[] = [];

function drillFor(name: string, center: { x: number; z: number }): IDrillLayout | null
{
  const op = S.DESIGN.operations[name];
  if (!op) return null;
  const first = S.fileRecords.values().next().value;
  const hit = drillMemo.find((one) => one.name === name && one.op === op && one.x === center.x && one.z === center.z && one.open === openFolders && one.step === chosenStep
    && one.records === S.fileRecords.size && one.first === first && one.design === S.DESIGN && one.layers === S.FILE_LAYERS && one.order === S.LAYERS && one.gap === S.layerGap);
  if (hit) return hit.result;
  const result = computeDrill(name, op, center);
  drillMemo.unshift({ name, op, x: center.x, z: center.z, open: openFolders, step: chosenStep, gap: S.layerGap, records: S.fileRecords.size, first, design: S.DESIGN, layers: S.FILE_LAYERS, order: S.LAYERS, result });
  drillMemo.length = Math.min(drillMemo.length, 4);
  return result;
}

function computeDrill(name: string, op: (typeof S.DESIGN.operations)[string], center: { x: number; z: number }): IDrillLayout | null
{
  const known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const drawn = known(operationFiles(name));
  const bands = layerBands(drawn);
  const gap = layerGapFor(drawn);
  const layerY = (path: string): number => planeOf(bands, gap, S.FILE_LAYERS.get(path)) + fileHeightOf(path) / 2;
  return drillLayout({ steps: op.steps.map((step) => ({ text: step.text, files: known(step.files) })), files: known(operationFiles(name)), layerY, folderOf, center, open: openFolders ?? undefined, step: chosenStep });
}

function toggleFolder(folder: string): void
{
  const name = trail.operation;
  if (name === null) return;
  const next = new Set(openFolders ?? defaultOpen(operationFiles(name).filter((path) => S.fileRecords.has(path)), folderOf));
  if (next.has(folder)) next.delete(folder); else next.add(folder);
  openFolders = next;
  render();
}

const boxOf = (bounds: IDrillLayout["bounds"]): ICurrentDrill["box"] => ({ minX: bounds.minX - 0.4, maxX: bounds.maxX + 0.4, minZ: bounds.minZ - 1, maxZ: bounds.maxZ + 0.4, height: Math.max(3, bounds.maxY + 2.5) });

// The projection's footprint takes the building's cell, so the layout is worked out again with it.
function syncOpen(at: Codespace): void
{
  const name = trail.operation;
  const sig = name === null ? "" : name + "|" + chosenStep + "|" + (openFolders ? [...openFolders].join(",") : "*");
  if (sig === openKey) return;
  openKey = sig;
  if (name === null) { openFoot = null; openBox = null; placeGoals(at, false); return; }
  const flat = drillFor(name, { x: 0, z: 0 });
  if (!flat) { closeOperation(); return; }
  const box = boxOf(flat.bounds);
  openFoot = { name, width: box.maxX - box.minX, depth: box.maxZ - box.minZ, ox: (box.minX + box.maxX) / 2, oz: (box.minZ + box.maxZ) / 2 };
  placeGoals(at, false);
}

let currentMemo: ICurrentDrill | null = null;

function currentDrill(at: Codespace): ICurrentDrill | null
{
  const name = trail.operation;
  if (name === null || openFoot === null || openFoot.name !== name) { openBox = null; return null; }
  const spot = at.spots.find((candidate) => candidate.name === name);
  if (!spot) { closeOperation(); return null; }
  const drill = drillFor(name, { x: spot.goalX - openFoot.ox, z: spot.goalZ - openFoot.oz });
  if (!drill) { closeOperation(); return null; }
  const fresh = currentMemo === null || currentMemo.drill !== drill;
  if (fresh) currentMemo = { id: "op:" + name, drill, box: boxOf(drill.bounds) };
  if (fresh || openBox === null) openBox = { minX: currentMemo!.box.minX, maxX: currentMemo!.box.maxX, minZ: currentMemo!.box.minZ };
  return currentMemo;
}

let projectedView: ICurrentDrill | null = null;

function syncProjection(view: ICurrentDrill | null): void
{
  if (view !== null && view === projectedView && projectionKey !== "") return;
  if (view === null && projection === null && fileTags.length === 0 && openHome === null) { projectedView = null; return; }
  projectedView = view;
  if (view === null)
  {
    if (projection) { projection.dispose(); projection = null; projectionKey = ""; }
    unpin(fileTags);
    fileTags = [];
    if (openHome !== null) { openHome = null; openHidden = new Map(); homeVersion++; syncBoards(); }
    return;
  }
  const drill = view.drill, box = view.box;
  const key = view.id + "|" + JSON.stringify([box, drill.rows, drill.slots.map((slot) => [slot.x, slot.label]), [...drill.home], [...drill.hidden]]);
  if (key === projectionKey) return;
  projectionKey = key;
  openHome = drill.home;
  openHidden = drill.hidden;
  homeVersion++;
  syncBoards();
  projection?.dispose();
  unpin(fileTags);
  fileTags = [];
  const stepZ = box.minZ + 0.5;
  const drawn = [...drill.home.keys(), ...drill.hidden.keys()];
  const bands = layerBands(drawn);
  const gap = layerGapFor(drawn);
  projection = buildProjection(scene, box, RimCyan, {
    rows: drill.rows.map((row) => ({ ...row, color: folderColor(row.folder + "/x") })),
    toggle: toggleFolder,
    slots: drill.slots,
    stepZ,
    layers: [...bands].map(([name, band]) => ({ name: name.toUpperCase(), y: band * gap, color: colorFor(name) })),
    returns: drill.returns.flatMap((back) =>
    {
      const to = drill.home.get(back.path), slot = drill.slots[back.slot];
      return to && slot ? [{ from: { x: slot.x, y: 0.05, z: stepZ }, to }] : [];
    }),
    drops: [...drill.home.values()].map((spot) => ({ x: spot.x, y: spot.y, z: spot.z })),
  });
  projection.highlight(chosenStep);
  for (const path of drill.home.keys())
  {
    const changed = isChanged(path);
    const tag = el("button", "", "cp-file" + (changed ? " changed" : ""));
    tag.type = "button";
    if (changed)
    {
      const chg = el("span", "CHANGED", "chg");
      chg.title = "Show the change in " + path;
      chg.addEventListener("click", (event) => { event.stopPropagation(); openDiff([path]); });
      tag.appendChild(chg);
    }
    tag.appendChild(el("span", path.split("/").pop() ?? path, "name"));
    tag.title = path + (S.FILE_SUMMARIES.get(path) ? "\n" + S.FILE_SUMMARIES.get(path) : "");
    tag.addEventListener("click", (event) => { event.stopPropagation(); openFile(path); });
    const filePin = pin(tag, () =>
    {
      const rec = S.fileRecords.get(path);
      return rec ? new V3(rec.shape.position.x, rec.shape.position.y + rec.shape.scaling.y / 2 + 0.05, rec.shape.position.z) : null;
    }, "-50%,-100%");
    filePin.file = path;
    fileTags.push(filePin);
  }
  if (framePending)
  {
    framePending = false;
    frameOpenOperation(view);
    if (S.camGoal) S.camGoal.alpha = CODESPACE_ALPHA;
  }
}

let slabsDrill: IDrillLayout | null = null;
function syncSlabs(view: IDrillLayout | null): void
{
  const id = trail.operation === null ? null : "op:" + trail.operation;
  if (view === null || id === null) { dropSlabs(); return; }
  if (slabs === null || slabsDrill !== view)
  {
    slabsDrill = view;
    const shown = id + "|" + [...view.home.keys()].join("\n");
    if (slabs !== null && slabsFor === shown) { syncSlabsAt(view); return; }
    slabs?.dispose();
    slabsFor = shown;
    slabsSeen = "";
    slabs = buildSlabs([...view.home.keys()], () => { slabsSeen = ""; if (slabs) coverBoxes(slabs.covered()); }, new Set([...view.home.keys()].filter(isChanged)));
  }
  syncSlabsAt(view);
}

let slabsSeen = "";
function syncSlabsAt(view: IDrillLayout): void
{
  const chosen = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  let sum = 0;
  for (const path of view.home.keys())
  {
    const rec = S.fileRecords.get(path);
    if (rec) sum += rec.shape.position.x * 1.1 + rec.shape.position.y * 1.7 + rec.shape.position.z * 2.3 + rec.shape.scaling.y * 3.1 + rec.shape.scaling.x * 5.3;
  }
  const seen = (chosen ?? "") + "|" + sum;
  if (seen === slabsSeen) return;
  slabsSeen = seen;
  slabs?.sync(chosen);
}

function dropSlabs(): void
{
  if (slabs === null) return;
  slabs.dispose();
  slabs = null;
  slabsFor = "";
  slabsDrill = null;
  slabsSeen = "";
  coverBoxes(new Set());
}

// ---- going in and out ----

// The first look is centred on the middle of all the buildings, at a distance that frames every one.
function frameCentroid(at: Codespace): void
{
  if (at.spots.length === 0) { centerView(true); return; }
  const cx = at.spots.reduce((sum, spot) => sum + spot.goalX, 0) / at.spots.length;
  const cz = at.spots.reduce((sum, spot) => sum + spot.goalZ, 0) / at.spots.length;
  const points = at.spots.flatMap((spot) => [0, spot.height].flatMap((y) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: spot.goalX + sx * Box / 2, y, z: spot.goalZ + sz * Box / 2 })))));
  for (const datum of at.data) for (const y of [0, 0.4]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) points.push({ x: datum.goalX + sx * 0.8, y, z: datum.goalZ + sz * 0.8 });
  const mirrored = points.map((p) => ({ x: 2 * cx - p.x, y: p.y, z: 2 * cz - p.z }));
  const frame = designFraming([...points, ...mirrored], camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (!frame) { centerView(true); return; }
  const radius = frame.radius * 0.95;
  const target = clearOfPanel(new V3(cx, frame.center.y, cz), radius, CODESPACE_ALPHA);
  camera.target.copyFrom(target);
  camera.radius = radius;
  S.camGoal = null;
}

function frameSubsystem(name: string | null): void
{
  if (!codespace) return;
  const members = name === null ? [] : codespace.spots.filter((spot) => spot.subsystem === name);
  const points = members.flatMap((spot) => [0, spot.height].flatMap((y) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: spot.goalX + sx * Box / 2, y, z: spot.goalZ + sz * Box / 2 })))));
  const frame = designFraming(points, camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (frame) { focusTo({ target: clearOfPanel(new V3(frame.center.x, frame.center.y, frame.center.z), frame.radius, CODESPACE_ALPHA), radius: frame.radius, alpha: CODESPACE_ALPHA, beta: DEFAULT_BETA }); return; }
  centerView(false);
  if (S.camGoal) S.camGoal.alpha = CODESPACE_ALPHA;
}

// The canvas changed size: the map re-fits, so a window that shrank does not leave the campus hanging
// off its edge. Whatever is open is re-framed the way opening it framed it in the first place, and the
// move is a glide, not a jump.
export function designResized(): void
{
  if (!S.designZoom || codespace === null) return;
  if (trail.operation !== null) { framePending = true; return; }
  if (trail.subsystem !== null) { frameSubsystem(trail.subsystem); return; }
  centerView(false);
}

function openSubsystem(name: string): void
{
  if (trail.subsystem === name && trail.operation === null) return;
  if (trail.operation !== null) closeOperation();
  if (active !== null) setActive(null);
  trail.subsystem = name;
  frameSubsystem(name);
  applyActive();
  render();
}

function closeSubsystem(): void
{
  if (trail.subsystem === null) return;
  trail.subsystem = null;
  frameSubsystem(null);
  applyActive();
  render();
}

function closeOperation(): void
{
  if (trail.operation === null) return;
  trail.operation = null;
  if (active?.kind === "op") active = null;
  chosenStep = null;
  hoverStep = null;
  openFolders = null;
  framePending = false;
  projection?.dispose();
  projection = null;
  projectionKey = "";
  projectedView = null;
  unpin(fileTags);
  fileTags = [];
  dropSlabs();
  if (S.selectedFile >= 0) select(-1);
  frameSubsystem(trail.subsystem);
  renderSheet();
  render();
}

function openOperation(name: string): void
{
  if (!codespace || !codespace.spots.some((spot) => spot.name === name)) return;
  if (trail.operation === name) { closeOperation(); return; }
  if (trail.operation !== null) closeOperation();
  active = { kind: "op", name };
  trail.operation = name;
  trail.subsystem = subsystemOf(name);
  openFolders = null;
  chosenStep = null;
  hoverStep = null;
  framePending = true;
  projectionKey = "";
  projectedView = null;
  if (revealFiles(operationFiles(name))) { build(); renderOutliner(); }
  if (!phoneQuery.matches) { setRightTab("design"); revealOutliner(); }
  renderSheet();
  render();
}

// Opens what a tool named, the way a press on the map would, but without the gate over a subsystem:
// a tool asks for the thing itself. A repeat of what is already open is left alone, so a page that is
// told twice does not close it by accident.
function applyOpen(kind: "operation" | "subsystem" | "datum" | "root", name: string): void
{
  if (kind === "root")
  {
    if (active !== null) setActive(null);
    closeOperation();
    closeSubsystem();
    return;
  }
  if (kind === "subsystem")
  {
    if (trail.subsystem !== name || trail.operation !== null) openSubsystem(name);
    return;
  }
  if (kind === "operation")
  {
    if (trail.operation === name) return;
    const subsystem = subsystemOf(name);
    if (subsystem !== null && trail.subsystem !== subsystem) openSubsystem(subsystem);
    setActive({ kind: "op", name });
    return;
  }
  if (active?.kind !== "datum" || active.name !== name) setActive({ kind: "datum", name });
}

// A tool or the chat opens something on the campus. The campus may not be built yet, so the open waits
// for the build that draws it, the same way the ?operation= address does.
function designOpen(kind: "operation" | "subsystem" | "datum" | "root", name: string): void
{
  if (!hasOperations()) return;
  if (kind !== "root" && (!S.designZoom || codespace === null)) { enterDesign(); pendingOpen = { kind, name }; return; }
  applyOpen(kind, name);
}

// Switches from the city to the campus of operations, whichever way the page is looking at it.
function enterDesign(): void
{
  if (lens === "folders") setLens("design");
  else if (!S.designZoom) enterCodespace();
}

// Back out one level: an open file, then the opened operation, then the chosen data, then the open subsystem.
function stepBack(): boolean
{
  if (S.selectedFile >= 0)
  {
    select(-1);
    if (trail.operation !== null) { framePending = true; projectionKey = ""; projectedView = null; }
    return true;
  }
  if (trail.operation !== null) { closeOperation(); return true; }
  if (active !== null) { setActive(null); return true; }
  if (trail.subsystem !== null) { closeSubsystem(); return true; }
  return false;
}

function popTo(level: DrillLevel): void
{
  if (S.selectedFile >= 0) select(-1);
  if (level === "operation") return;
  if (trail.operation !== null) closeOperation();
  if (active !== null) setActive(null);
  if (level === "codespace") closeSubsystem();
  renderSheet();
}

const floatingCrumbs = document.createElement("div");
floatingCrumbs.id = "design-crumbs";
floatingCrumbs.hidden = true;
document.body.appendChild(floatingCrumbs);
let crumbsKey = "";

function syncCrumbs(): void
{
  if (!hasOperations()) return;
  const host = document.getElementById("crumbs") ?? floatingCrumbs;
  const file = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  const items = drillCrumbs({ subsystem: trail.subsystem, operation: trail.operation, file }, subsystemOf, S.repoName);
  const signature = JSON.stringify(items) + (host === floatingCrumbs ? "f" : "");
  if (signature === crumbsKey) return;
  crumbsKey = signature;
  floatingCrumbs.hidden = host !== floatingCrumbs || items.length < 2;
  host.replaceChildren();
  items.forEach((item, i) =>
  {
    if (i > 0) host.appendChild(el("span", "/", "crumb-sep"));
    const here = i === items.length - 1;
    const crumb = el("a", item.label, "crumb" + (item.pop === "subsystem" ? " subsystem" : "") + (here ? " here" : ""));
    if (!here) crumb.addEventListener("click", () => popTo(item.pop));
    host.appendChild(crumb);
  });
}

// ---- the map and the city ----

const lensBar = document.getElementById("lens-bar") ?? (() =>
{
  const bar = document.createElement("div");
  bar.id = "design-lens";
  document.body.appendChild(bar);
  return bar;
})();
lensBar.hidden = true;

function renderLensBar(): void
{
  lensBar.hidden = !hasOperations();
  lensBar.replaceChildren();
  for (const [value, text] of Lenses)
  {
    const choice = el("button", text, "lens-btn");
    choice.type = "button";
    choice.dataset.lens = value;
    choice.setAttribute("aria-pressed", String(lens === value));
    choice.addEventListener("click", () => setLens(value));
    lensBar.appendChild(choice);
  }
}

function setLens(next: Lens): void
{
  if (next === lens) return;
  const fromCity = lens === "folders";
  lens = next;
  clearHint();
  if (next === "folders") leaveCodespace();
  else
  {
    if (fromCity) enterCodespace();
    if (next === "churn") { flashHint("Churn: each building is tinted by the commits that touched its files, over the last 400."); void loadChurn(); }
  }
  renderLensBar();
}

function enterCodespace(): void
{
  if (S.designZoom || !hasOperations()) return;
  S.designZoom = true;
  document.body.classList.add("design-zoom");
  overlay.hidden = false;
  camera.fov = CODESPACE_FOV;
  scene.fogDensity = 0.0012;
  setSpin(false);
  if (rightTabs) rightTabs.hidden = false;
  setRightTab("design");
  hovered = null;
  active = null;
  codespace = null;
  enterPending = true;
  designTargets();
  renderEdges();
  render();
}

function leaveCodespace(): void
{
  if (!S.designZoom) return;
  closeOperation();
  trail.subsystem = null;
  S.designZoom = false;
  document.body.classList.remove("design-zoom", "rtab-design", "rtab-outliner");
  overlay.hidden = true;
  camera.fov = CITY_FOV;
  scene.fogDensity = 0.007;
  if (rightTabs) rightTabs.hidden = true;
  if (outlinerShow) outlinerShow.textContent = "Outliner";
  for (const rec of S.fileRecords.values())
  {
    rec.target.copyFrom(rec.terrace);
    const size = sizes.get(rec);
    if (size && (rec.targetSize === size.mine || rec.targetSize === size.block)) rec.targetSize = size.rest;
    sizes.delete(rec);
  }
  showOnly(null);
  liftedFor = undefined;
  active = null;
  hovered = null;
  syncCrumbs();
  renderSheet();
  disposeCodespace();
  dropPendingPulses();
  filterView = null;
  setDesignBounds(null);
  setScenery(true);
  buildLayerPlanes();
  centerView(false);
  if (S.camGoal) S.camGoal.alpha = DEFAULT_ALPHA;
  renderEdges();
  render();
}

let hintTimer = 0;

function clearHint(): void
{
  clearTimeout(hintTimer);
  const hint = document.getElementById("design-hint");
  if (hint) hint.hidden = true;
}

function flashHint(text: string): void
{
  let hint = document.getElementById("design-hint");
  if (!hint) { hint = document.createElement("div"); hint.id = "design-hint"; document.body.appendChild(hint); }
  hint.textContent = text;
  hint.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => { hint!.hidden = true; }, 5000);
}

document.addEventListener("keydown", (event) =>
{
  if (event.key !== "Escape" || !S.designZoom) return;
  if ((event.target as HTMLElement).closest?.("input, textarea, select")) return;
  if (stepBack()) event.stopPropagation();
}, true);

// The map is the page whenever the design has operations; with none, the city stays, with a hint.
let hinted = false;
window.addEventListener("codespace:built", () =>
{
  if (hasOperations())
  {
    if (!S.designZoom && lens !== "folders") enterCodespace();
    renderLensBar();
    return;
  }
  if (S.designZoom) { lens = "design"; leaveCodespace(); }
  lensBar.hidden = true;
  if (!hinted && S.fileRecords.size > 0)
  {
    hinted = true;
    flashHint("Describe this repository's design and the city becomes a codespace.");
  }
});

// A tool or the chat can open a thing on the campus, or choose which map to draw, and every page follows.
window.addEventListener("codespace:design-open", (event) =>
{
  const detail = (event as CustomEvent<{ kind: "operation" | "subsystem" | "datum" | "root"; name: string }>).detail;
  designOpen(detail.kind, detail.name);
});
window.addEventListener("codespace:design-lens", (event) => setLens((event as CustomEvent<Lens>).detail));
