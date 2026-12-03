import { S, V3, scene, camera, canvas, colorFor, layerRank, CAMPUS_ALPHA, CAMPUS_FOV, CITY_FOV, DEFAULT_ALPHA, DEFAULT_BETA, render, renderEdges, fileIndex, glow, hasFilters, inScene, revealFiles, filePath, glideTo } from "../core/state.js";
import { centerView, clearOfPanel, buildLayerPlanes, setConceptBounds, sceneryMeshes } from "../render/meshes.js";
import { build } from "../render/city.js";
import { pickFile, coverBoxes, showOnly } from "../render/boxes.js";
import { buildSlabs, type ISlabs } from "../render/slabs.js";
import { revealOutliner, renderOutliner, select, selectFile } from "../panels/panels.js";
import { pickFloor } from "../render/floors.js";
import { drillLayout, drillCrumbs, defaultOpen, type DrillLevel, type IDrillLayout } from "./drill.js";
import { buildProjection, dashPolyline, RimCyan, type IProjection } from "./projection.js";
import { routeCircuit, usingFiles } from "./circuit.js";
import { setSpin } from "../panels/controls.js";
import { stableClaimer, type ICandidate, type IScreenBox } from "../core/declutter.js";
import { campusLayout, dataCells, type ICampusLayout } from "./campus.js";
import { conceptTrace, conceptFilterView, conceptFraming, folderColor, folderOf, type IConceptFilterView, type IConceptTraceHop } from "../core/rules.js";
import { api } from "../net/endpoint.js";
import type { IHistoryAnswer } from "../data/history.js";
import "./campusstyle.js";

const DrillGap = 1.5;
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

interface Spot
{
  name: string;
  group: string | null;
  files: string[];
  count: number;
  goalX: number;
  goalZ: number;
  x: number;
  z: number;
  height: number;
  sink: number;
  sinkGoal: number;
  mesh: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
  roof: HTMLElement;
  badge: HTMLElement;
  changed: number;
}

interface Tray
{
  group: string | null;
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
}

interface Datum
{
  name: string;
  goalX: number;
  goalZ: number;
  x: number;
  z: number;
  mesh: BABYLON.Mesh;
  material: BABYLON.StandardMaterial;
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

interface Campus
{
  spots: Spot[];
  trays: Tray[];
  data: Datum[];
  owner: Map<string, Spot>;
  meshes: BABYLON.Mesh[];
  materials: BABYLON.Material[];
  bounds: ICampusLayout["bounds"];
  version: number;
}

type Lens = "concepts" | "folders" | "churn" | "stress" | "flow";
const Lenses: [Lens, string][] = [["concepts", "Concepts"], ["folders", "Folders"], ["churn", "Churn"], ["stress", "Stress"], ["flow", "Flow"]];
let lens: Lens = "concepts";
const trail: { group: string | null; operation: string | null } = { group: null, operation: null };

let campus: Campus | null = null;
let layoutKey = "";
let hiddenScenery: BABYLON.Mesh[] = [];
let filterView: IConceptFilterView | null = null;
const opShown = (name: string): boolean => filterView === null || filterView.operations.has(name);
const dataShown = (name: string): boolean => filterView === null || filterView.data.has(name);
const sizes = new WeakMap<import("../core/types.js").FileRecord, { rest: BABYLON.Vector3; mine: BABYLON.Vector3 }>();
let pins: Pin[] = [];
let heat = new Map<string, number>();
let enterPending = false;
let instantEnter = true;
let pendingConcept: string | null = new URLSearchParams(location.search).get("concept");

const overlay = document.createElement("div");
overlay.id = "concept-labels";
overlay.hidden = true;
const cityLabels = document.getElementById("labels");
if (cityLabels) cityLabels.after(overlay); else document.body.appendChild(overlay);

const hasOperations = (): boolean => Object.keys(S.CONCEPTS.operations).length > 0;
const declaredGroup = (name: string): string | null => S.CONCEPTS.operations[name]?.group?.trim() || null;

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
  const op = S.CONCEPTS.operations[name];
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

let signedConcepts: typeof S.CONCEPTS | null = null;
let signedText = "";
function conceptsSignature(): string
{
  if (signedConcepts === S.CONCEPTS) return signedText;
  signedConcepts = S.CONCEPTS;
  signedText = conceptsText();
  return signedText;
}

function conceptsText(): string
{
  const ops = Object.entries(S.CONCEPTS.operations).map(([name, op]) => name + ":" + (op.group ?? "") + ":" + op.files.length);
  return ops.join("|") + "#" + Object.keys(S.CONCEPTS.data).join("|");
}

function buildCampus(): Campus | null
{
  const names = Object.keys(S.CONCEPTS.operations);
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

  const groups: (string | null)[] = [];
  for (const name of names)
  {
    const group = declaredGroup(name);
    if (!groups.includes(group)) groups.push(group);
  }
  const named = groups.filter((group) => group !== null);
  const tintOf = (group: string | null): string => group === null ? GreyTint : TrayTints[named.indexOf(group) % TrayTints.length];

  const initial = campusLayout({
    operations: names.map((name) => ({ name, group: declaredGroup(name), files: S.CONCEPTS.operations[name].files.length })),
    box: Box,
    gap: BuildingGap,
  });

  const half = Math.max(initial.bounds.maxX - initial.bounds.minX, initial.bounds.maxZ - initial.bounds.minZ) / 2 + 22;
  const cx = (initial.bounds.minX + initial.bounds.maxX) / 2, cz = (initial.bounds.minZ + initial.bounds.maxZ) / 2;
  const floor = BABYLON.MeshBuilder.CreateGround("campus-floor", { width: half * 2, height: half * 2 }, scene);
  floor.position.set(cx, -0.04, cz);
  keep(floor, flat("campus-floor", BABYLON.Color3.FromHexString("#0a1220"), 1));
  const gridLines: BABYLON.Vector3[][] = [], gridColors: BABYLON.Color4[][] = [];
  const gridColor = new BABYLON.Color4(0.5, 0.68, 1, 0.07);
  for (let offset = -half; offset <= half; offset += 2)
  {
    gridLines.push([new V3(cx + offset, -0.03, cz - half), new V3(cx + offset, -0.03, cz + half)], [new V3(cx - half, -0.03, cz + offset), new V3(cx + half, -0.03, cz + offset)]);
    gridColors.push([gridColor, gridColor], [gridColor, gridColor]);
  }
  const grid = BABYLON.MeshBuilder.CreateLineSystem("campus-grid", { lines: gridLines, colors: gridColors, useVertexAlpha: true }, scene);
  grid.isPickable = false;
  meshes.push(grid);

  const owner = new Map<string, Spot>();
  const spots: Spot[] = names.map((name) =>
  {
    const mesh = BABYLON.MeshBuilder.CreateBox("campus-building", { size: 1 }, scene);
    const material = new BABYLON.StandardMaterial("campus-building", scene);
    material.disableLighting = true;
    material.emissiveColor = BABYLON.Color3.White();
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    mesh.material = material;
    mesh.metadata = { op: name };
    mesh.isPickable = true;
    paintBuilding(mesh, SideColor, RoofColor);
    mesh.enableEdgesRendering();
    mesh.edgesWidth = 5;
    mesh.edgesColor = EdgeBase;
    glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    materials.push(material);
    const roof = el("button", name, "cp-roof");
    roof.classList.add("quiet");
    roof.type = "button";
    roof.title = S.CONCEPTS.operations[name].summary ?? "";
    roof.addEventListener("pointerenter", () => { hoverFromMap = false; setHovered({ kind: "op", name }); });
    roof.addEventListener("pointerleave", () => clearHovered("op", name));
    roof.addEventListener("click", (event) => { event.stopPropagation(); choose("op", name); });
    const badge = el("div", "", "cp-badge");
    const spot: Spot = { name, group: declaredGroup(name), files: operationFiles(name), count: S.CONCEPTS.operations[name].files.length, goalX: 0, goalZ: 0, x: 0, z: 0, height: 1.6, sink: 0, sinkGoal: 0, mesh, material, roof, badge, changed: 0 };
    for (const path of spot.files) if (!owner.has(path)) owner.set(path, spot);
    return spot;
  });
  for (const spot of spots)
  {
    pin(spot.roof, () => spot.sink > 0.6 ? null : new V3(spot.x, 0.05 + spot.height * (1 - spot.sink), spot.z));
    pin(spot.badge, () => spot.changed === 0 || spot.sink > 0.3 ? null : new V3(spot.x, 0.05 + spot.height * 0.42, spot.z - Box / 2));
  }

  const trays: Tray[] = groups.map((group) =>
  {
    const tint = BABYLON.Color3.FromHexString(tintOf(group));
    const plate = BABYLON.MeshBuilder.CreateGround("campus-tray", { width: 1, height: 1 }, scene);
    const material = flat("campus-tray", BABYLON.Color3.FromHexString("#0d1726"), 0.88);
    keep(plate, material);
    const loop = [new V3(-0.5, 0, -0.5), new V3(0.5, 0, -0.5), new V3(0.5, 0, 0.5), new V3(-0.5, 0, 0.5), new V3(-0.5, 0, -0.5)];
    const edge = BABYLON.MeshBuilder.CreateLineSystem("campus-tray-edge", { lines: [loop], colors: [loop.map(() => new BABYLON.Color4(tint.r, tint.g, tint.b, 0.85))], useVertexAlpha: true }, scene);
    edge.isPickable = false;
    meshes.push(edge);
    const tray: Tray = { group, tint: tintOf(group), goal: { x: 0, z: 0, w: 1, d: 1 }, x: 0, z: 0, w: 1, d: 1, plate, edge, material, tag: null };
    if (group !== null)
    {
      const tag = el("button", group, "cp-tray");
      tag.classList.add("quiet");
      tag.type = "button";
      tag.title = "Open this group";
      tag.style.setProperty("--c", tray.tint);
      tag.addEventListener("click", (event) => { event.stopPropagation(); openGroup(group); });
      tray.tag = tag;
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

  const data: Datum[] = Object.keys(S.CONCEPTS.data).map((name) =>
  {
    const mesh = BABYLON.MeshBuilder.CreateCylinder("campus-data", { height: 0.3, diameter: 1.3, tessellation: 6 }, scene);
    const material = new BABYLON.StandardMaterial("campus-data", scene);
    material.emissiveColor = Gold;
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    material.alpha = 0.35;
    mesh.material = material;
    mesh.isPickable = true;
    mesh.metadata = { datum: name };
    meshes.push(mesh);
    materials.push(material);
    const tag = el("button", name, "cp-data");
    tag.classList.add("quiet");
    tag.type = "button";
    tag.title = S.CONCEPTS.data[name]?.summary ?? "";
    tag.addEventListener("pointerenter", () => { hoverFromMap = false; setHovered({ kind: "datum", name }); });
    tag.addEventListener("pointerleave", () => clearHovered("datum", name));
    tag.addEventListener("click", (event) => { event.stopPropagation(); choose("datum", name); });
    const datum: Datum = { name, goalX: 0, goalZ: 0, x: 0, z: 0, mesh, material, tag };
    pin(tag, () => new V3(datum.x, 0.1, datum.z), "-50%,16px").datum = name;
    return datum;
  });

  const made: Campus = { spots, trays, data, owner, meshes, materials, bounds: initial.bounds, version: 0 };
  return made;
}

function disposeCampus(): void
{
  disposeArcs();
  disposeFlow();
  if (!campus) return;
  for (const mesh of campus.meshes) mesh.dispose();
  for (const material of campus.materials) material.dispose();
  for (const spot of campus.spots) spot.mesh.dispose();
  for (const datum of campus.data) datum.mesh.dispose();
  overlay.replaceChildren();
  pins = [];
  fileTags = [];
  projectionKey = "";
  projectedView = null;
  campus = null;
}

let openFoot: { name: string; width: number; depth: number; ox: number; oz: number } | null = null;
let openKey = "";
let openFolders: Set<string> | null = null;

function placeGoals(at: Campus, snap: boolean): void
{
  const open = trail.operation !== null && openFoot !== null && openFoot.name === trail.operation ? openFoot : null;
  const out = campusLayout({
    operations: at.spots.map((spot) => ({ name: spot.name, group: spot.group, files: spot.count })),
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
    .filter((spot) => { const op = S.CONCEPTS.operations[spot.name]; return op !== undefined && (op.reads.includes(name) || op.writes.includes(name)); })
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
  setConceptBounds({ min: new V3(bounds.minX - 2, 0, bounds.minZ - 2), max: new V3(bounds.maxX + 2, 4, bounds.maxZ + 2) });
}

let lastGlide = performance.now();
let glideForce = true;
function glide(at: Campus): boolean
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
  for (const spot of at.spots)
  {
    const tall = Math.max(0.001, spot.height * (1 - spot.sink));
    spot.mesh.scaling.set(Box, tall, Box);
    spot.mesh.position.set(spot.x, 0.02 + tall / 2, spot.z);
    spot.mesh.setEnabled(spot.sink < 0.985);
  }
  for (const tray of at.trays)
  {
    tray.plate.scaling.set(tray.w, 1, tray.d);
    tray.plate.position.set(tray.x, 0, tray.z);
    tray.edge.scaling.set(tray.w, 1, tray.d);
    tray.edge.position.set(tray.x, 0.01, tray.z);
  }
  for (const datum of at.data) datum.mesh.position.set(datum.x, 0.18, datum.z);
  return true;
}

// What each chosen thing lights: a hovered or opened operation lights its data, a data entry its operations.
type Choice = { kind: "op" | "datum"; name: string } | null;
let active: Choice = null;
let hovered: Choice = null;
let chosenStep: number | null = null;
let hoverFromMap = false;

function setHovered(next: Choice): void
{
  hovered = next;
  if (active === null) applyActive();
}

function clearHovered(kind: "op" | "datum", name: string): void
{
  if (hovered !== null && hovered.kind === kind && hovered.name === name)
  {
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
    const group = declaredGroup(trail.operation);
    return new Set(group === null ? [trail.operation] : Object.keys(S.CONCEPTS.operations).filter((name) => declaredGroup(name) === group));
  }
  if (trail.group !== null) return new Set(Object.keys(S.CONCEPTS.operations).filter((name) => declaredGroup(name) === trail.group));
  return null;
}

function applyActive(): void
{
  if (!campus) return;
  const focus = active ?? hovered;
  const operation = focus?.kind === "op" ? S.CONCEPTS.operations[focus.name] : undefined;
  const trace = focus?.kind === "datum" ? conceptTrace(S.CONCEPTS.data, S.CONCEPTS.operations, focus.name) : null;
  const related = new Set([...(trace?.comesFrom ?? []), ...(trace?.goesTo ?? [])].map((hop) => hop.op));
  const lit = spotlightNow();
  for (const spot of campus.spots)
  {
    const ghost = !opShown(spot.name);
    const scoped = lit === null || lit.has(spot.name);
    const touched = focus === null || (focus.kind === "op" ? focus.name === spot.name : related.has(spot.name));
    const alpha = ghost ? 0.12 : !scoped ? 0.4 : !touched ? 0.55 : 1;
    const hot = focus?.kind === "op" && focus.name === spot.name;
    spot.material.alpha = alpha;
    const base = spot.changed > 0 ? Amber : hot ? EdgeHot : EdgeBase;
    spot.mesh.edgesColor = new BABYLON.Color4(base.r, base.g, base.b, Math.min(1, alpha + 0.1));
    spot.mesh.edgesWidth = hot ? 8 : 5;
    spot.roof.classList.toggle("hot", hot);
    spot.roof.classList.toggle("faded", !ghost && (!scoped || !touched));
    spot.roof.classList.toggle("ghost", ghost);
    // A roof name waits for a hover or a click on its building, or for its group to be open.
    const roofNamed = (focus?.kind === "op" && focus.name === spot.name) || trail.operation === spot.name || (trail.group !== null && spot.group === trail.group);
    spot.roof.classList.toggle("quiet", !roofNamed);
    spot.badge.classList.toggle("faded", !scoped);
  }
  for (const tray of campus.trays)
  {
    const dim = lit !== null && !campus.spots.some((spot) => spot.group === tray.group && lit.has(spot.name));
    tray.material.alpha = dim ? 0.35 : 0.88;
    tray.tag?.classList.toggle("faded", dim);
    // A tray's name shows only while its group is open or one of its columns is hovered or chosen.
    const openTray = trail.group !== null && tray.group === trail.group;
    const focusInTray = focus?.kind === "op" && campus.spots.some((spot) => spot.name === focus.name && spot.group === tray.group);
    tray.tag?.classList.toggle("quiet", !(openTray || focusInTray));
  }
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  const openOp = trail.operation !== null ? S.CONCEPTS.operations[trail.operation] : undefined;
  const openNames = new Set<string>([...(openOp?.reads ?? []), ...(openOp?.writes ?? [])]);
  for (const datum of campus.data)
  {
    const ghost = !dataShown(datum.name);
    const on = !ghost && focus !== null && named.has(datum.name);
    datum.material.alpha = ghost ? 0.1 : on ? 1 : 0.35;
    datum.mesh.scaling.set(on ? 1.18 : 1, 1, on ? 1.18 : 1);
    datum.tag.classList.toggle("lit", on);
    datum.tag.classList.toggle("ghost", ghost);
    // A hexagon's name waits for a hover or a click on it, or for its open operation to use it.
    const datumNamed = (focus?.kind === "datum" && focus.name === datum.name) || openNames.has(datum.name);
    datum.tag.classList.toggle("quiet", !datumNamed);
  }
  syncArcs();
  document.querySelectorAll<HTMLElement>("#concept-list .index-op[data-op]").forEach((row) =>
  {
    row.classList.toggle("hl", focus?.kind === "op" && row.dataset.op === focus.name);
  });
}

// The arcs: tall quadratic curves between a data hexagon and an operation's port.
const GoldMaterials = new Map<number, BABYLON.StandardMaterial>();
function goldMaterial(alpha: number): BABYLON.StandardMaterial
{
  let material = GoldMaterials.get(alpha);
  if (!material)
  {
    material = new BABYLON.StandardMaterial("campus-gold", scene);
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

function arcPoints(a: BABYLON.Vector3, b: BABYLON.Vector3, samples = 28): BABYLON.Vector3[]
{
  const span = V3.Distance(a, b);
  const top = Math.max(a.y, b.y) + 1.4 + span * 0.42;
  const control = new V3((a.x + b.x) / 2, 2 * top - (a.y + b.y) / 2, (a.z + b.z) / 2);
  const points: BABYLON.Vector3[] = [];
  for (let i = 0; i <= samples; i++)
  {
    const t = i / samples, u = 1 - t;
    points.push(new V3(u * u * a.x + 2 * u * t * control.x + t * t * b.x, u * u * a.y + 2 * u * t * control.y + t * t * b.y, u * u * a.z + 2 * u * t * control.z + t * t * b.z));
  }
  return points;
}

function arrowHead(tip: BABYLON.Vector3, from: BABYLON.Vector3): BABYLON.Mesh
{
  const head = BABYLON.MeshBuilder.CreateCylinder("campus-arrow", { height: 0.4, diameterTop: 0, diameterBottom: 0.24, tessellation: 8 }, scene);
  const direction = tip.subtract(from).normalize();
  const rotation = new BABYLON.Quaternion();
  BABYLON.Quaternion.FromUnitVectorsToRef(V3.Up(), direction, rotation);
  head.rotationQuaternion = rotation;
  head.position.copyFrom(tip.subtract(direction.scale(0.2)));
  head.material = goldMaterial(1);
  head.isPickable = false;
  return head;
}

function arcMesh(points: BABYLON.Vector3[], dashed: boolean): BABYLON.Mesh[]
{
  const pieces = dashed ? dashPolyline(points, 0.5, 0.34) : [points];
  const tubes = pieces.filter((piece) => piece.length >= 2).map((piece) => BABYLON.MeshBuilder.CreateTube("campus-arc", { path: piece, radius: 0.05, tessellation: 5 }, scene));
  if (tubes.length === 0) return [];
  const merged = tubes.length > 1 ? BABYLON.Mesh.MergeMeshes(tubes, true) : tubes[0];
  if (!merged) return [];
  merged.material = goldMaterial(1);
  merged.isPickable = false;
  return [merged];
}

let arcMeshes: BABYLON.Mesh[] = [];
let arcPins: Pin[] = [];
let arcKey = "";
let openBox: { minX: number; maxX: number; minZ: number } | null = null;
let openHome: ReadonlyMap<string, { x: number; y: number; z: number }> | null = null;
let openHidden: ReadonlyMap<string, { band: string; x: number; y: number; z: number }> = new Map();
let homeVersion = 0;
const TraceY = 0.09;

function traceMeshes(port: BABYLON.Vector3, datum: Datum, kind: "reads" | "writes", lane: number): BABYLON.Mesh[]
{
  if (!openHome) return [];
  const files = S.CONCEPTS.data[datum.name]?.files ?? [];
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
    if (one.count > 1) arcPins.push(pin(el("div", "\u00d7" + one.count, "cp-port"), () => new V3(one.x, TraceY, one.z), "12px,-50%"));
  }
  const circuit = routeCircuit({ port: { x: port.x, z: port.z }, targets, lane });
  if (circuit.lines.length === 0) return [];
  const made: BABYLON.Mesh[] = [];
  const tubes: BABYLON.Mesh[] = [];
  for (const line of circuit.lines)
  {
    const points = line.map((p) => new V3(p.x, TraceY, p.z));
    const pieces = kind === "reads" ? dashPolyline(points, 0.3, 0.2) : [points];
    for (const piece of pieces) if (piece.length >= 2) tubes.push(BABYLON.MeshBuilder.CreateTube("campus-trace", { path: piece, radius: 0.028, tessellation: 4 }, scene));
  }
  const pads = circuit.pads.map((p) =>
  {
    const pad = BABYLON.MeshBuilder.CreateCylinder("campus-trace-pad", { height: 0.03, diameter: 0.17, tessellation: 10 }, scene);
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

function disposeArcs(): void
{
  for (const mesh of arcMeshes) mesh.dispose();
  arcMeshes = [];
  unpin(arcPins);
  arcPins = [];
  arcKey = "";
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

function syncArcs(): void
{
  if (!campus) return;
  const focus = active ?? hovered;
  const key = (focus ? focus.kind + ":" + focus.name : "") + "|" + campus.version + "|" + (openBox ? [openBox.minX, openBox.maxX, openBox.minZ].map(pinned).join(",") : "") + "|" + homeVersion + "|" + (filterView ? "f" : "");
  if (key === arcKey) return;
  disposeArcs();
  arcKey = key;
  if (!focus) return;
  const datumOf = new Map(campus.data.map((datum) => [datum.name, datum]));
  const spotOf = new Map(campus.spots.map((spot) => [spot.name, spot]));
  const links: { spot: Spot; datum: Datum; kind: "reads" | "writes" }[] = [];
  if (focus.kind === "op")
  {
    const op = S.CONCEPTS.operations[focus.name];
    const spot = spotOf.get(focus.name);
    if (spot && op)
    {
      for (const name of op.reads) { const datum = datumOf.get(name); if (datum && dataShown(name)) links.push({ spot, datum, kind: "reads" }); }
      for (const name of op.writes) { const datum = datumOf.get(name); if (datum && dataShown(name)) links.push({ spot, datum, kind: "writes" }); }
    }
  }
  else
  {
    const datum = datumOf.get(focus.name);
    const trace = conceptTrace(S.CONCEPTS.data, S.CONCEPTS.operations, focus.name);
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
    const from = kind === "reads" ? top : port, to = kind === "reads" ? port : top;
    arcMeshes.push(...arcMesh(arcPoints(from, to), kind === "reads"));
    const points = arcPoints(from, to);
    const tip = kind === "reads" ? points[points.length - 1] : points[points.length - 1];
    arcMeshes.push(arrowHead(tip, points[points.length - 3]));
    const portKey = spot.name + kind;
    if (trail.operation === spot.name && openBox !== null) quiet.push(...traceMeshes(port, datum, kind, lanes.get(portKey) ?? 0));
    lanes.set(portKey, (lanes.get(portKey) ?? 0) + 1);
    if (ports.has(portKey)) continue;
    ports.add(portKey);
    const block = BABYLON.MeshBuilder.CreateBox("campus-port", { width: 0.56, height: 0.3, depth: 0.14 }, scene);
    block.position.copyFrom(port);
    block.material = goldMaterial(1);
    block.isPickable = false;
    arcMeshes.push(block);
    if (focus.kind === "op")
    {
      const label = el("div", kind === "reads" ? "READS" : "WRITES", "cp-port");
      arcPins.push(pin(label, () => port, kind === "reads" ? "calc(-100% - 12px),-50%" : "12px,-50%"));
    }
  }
  // The glowing arcs, arrows and ports are one draw, and the quiet traces another.
  const joined = (list: BABYLON.Mesh[]): BABYLON.Mesh[] =>
  {
    if (list.length < 2) return list;
    const merged = BABYLON.Mesh.MergeMeshes(list, true);
    return merged ? [merged] : list;
  };
  const quietOne = joined(quiet);
  for (const mesh of quietOne) glow.addExcludedMesh(mesh);
  arcMeshes = [...joined(arcMeshes), ...quietOne];
  for (const mesh of arcMeshes) { mesh.material = goldMaterial(1); mesh.isPickable = false; mesh.doNotSyncBoundingInfo = true; mesh.freezeWorldMatrix(); }
}

let flowMesh: BABYLON.Mesh | null = null;
let flowVersion = -1;

function disposeFlow(): void
{
  flowMesh?.dispose();
  flowMesh = null;
  flowVersion = -1;
}

// Every operation's arcs at once, dim, for the Flow lens.
function syncFlow(): void
{
  if (!campus) return;
  if (lens !== "flow") { flowMesh?.setEnabled(false); return; }
  if (flowMesh && flowVersion === campus.version) { flowMesh.setEnabled(true); return; }
  disposeFlow();
  flowVersion = campus.version;
  const lines: BABYLON.Vector3[][] = [], colors: BABYLON.Color4[][] = [];
  const reads = new BABYLON.Color4(0.89, 0.7, 0.26, 0.3), writes = new BABYLON.Color4(0.89, 0.7, 0.26, 0.5);
  const datumOf = new Map(campus.data.map((datum) => [datum.name, datum]));
  for (const spot of campus.spots)
  {
    const op = S.CONCEPTS.operations[spot.name];
    if (!op || !opShown(spot.name)) continue;
    for (const kind of ["reads", "writes"] as const)
      for (const name of op[kind])
      {
        const datum = datumOf.get(name);
        if (!datum || !dataShown(name)) continue;
        const port = new V3(spot.goalX + (kind === "reads" ? -0.4 : 0.4), 0.02 + spot.height * 0.4, spot.goalZ - Box / 2);
        const points = kind === "reads" ? arcPoints(dataTop(datum), port) : arcPoints(port, dataTop(datum));
        const pieces = kind === "reads" ? dashPolyline(points, 0.4, 0.3) : [points];
        for (const piece of pieces) { lines.push(piece); colors.push(piece.map(() => kind === "reads" ? reads : writes)); }
      }
  }
  if (lines.length === 0) return;
  flowMesh = BABYLON.MeshBuilder.CreateLineSystem("campus-flow", { lines, colors, useVertexAlpha: true }, scene);
  flowMesh.isPickable = false;
}

// The Churn and Stress lenses tint each building by how much of the repository's trouble its files hold.
function lensHeat(): Map<string, number>
{
  const result = new Map<string, number>();
  if (!campus) return result;
  if (lens === "churn") return heat;
  if (lens === "stress")
  {
    const rank = (path: string): number => { const layer = S.FILE_LAYERS.get(path); return layer === undefined ? -1 : S.LAYERS.indexOf(layer); };
    const broken = S.FILE_EDGES.filter(([from, to]) => rank(from) >= 0 && rank(to) >= 0 && rank(from) < rank(to));
    for (const spot of campus.spots)
    {
      const mine = new Set(spot.files);
      result.set(spot.name, broken.filter(([from, to]) => mine.has(from) || mine.has(to)).length);
    }
  }
  return result;
}

function paintSpots(): void
{
  if (!campus) return;
  const values = lensHeat();
  const most = Math.max(1, ...values.values());
  const hot = BABYLON.Color3.FromHexString(lens === "stress" ? "#f85149" : "#e3b341");
  for (const spot of campus.spots)
  {
    const t = Math.min(1, (values.get(spot.name) ?? 0) / most) * 0.8;
    const mix = (base: BABYLON.Color3): BABYLON.Color3 => new BABYLON.Color3(base.r + (hot.r - base.r) * t, base.g + (hot.g - base.g) * t, base.b + (hot.b - base.b) * t);
    paintBuilding(spot.mesh, mix(SideColor.scale(1)), mix(RoofColor.scale(1)));
  }
}

async function loadChurn(): Promise<void>
{
  const answer = await fetch(api("history"));
  if (!answer.ok) return;
  const body = await answer.json() as IHistoryAnswer;
  heat = new Map();
  if (!campus) return;
  for (const spot of campus.spots)
  {
    const mine = new Set(spot.files);
    heat.set(spot.name, body.commits.filter((commit) => commit.files.some((path) => mine.has(path))).length);
  }
  if (lens === "churn") paintSpots();
}

// ---- the sheet ----

const list = document.createElement("aside");
list.id = "concept-list";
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
phoneQuery.addEventListener("change", () => { mountSheet(); if (S.conceptZoom) renderSheet(); });

function setRightTab(next: "concepts" | "outliner"): void
{
  document.body.classList.toggle("rtab-concepts", S.conceptZoom && next === "concepts");
  document.body.classList.toggle("rtab-outliner", S.conceptZoom && next === "outliner");
  rightTabs?.querySelectorAll<HTMLButtonElement>("[data-rtab]").forEach((btn) =>
  {
    btn.setAttribute("aria-selected", String(btn.dataset.rtab === next));
  });
  if (outlinerShow) outlinerShow.textContent = S.conceptZoom && next === "concepts" ? "Concepts" : "Outliner";
}
rightTabs?.addEventListener("click", (event) =>
{
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-rtab]");
  if (btn?.dataset.rtab === "concepts" || btn?.dataset.rtab === "outliner") setRightTab(btn.dataset.rtab);
});
window.addEventListener("codespace:right-tab", (event) =>
{
  const want = (event as CustomEvent<string>).detail;
  if (S.conceptZoom && (want === "concepts" || want === "outliner")) setRightTab(want);
});

const leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg");
leaders.id = "concept-leaders";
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

function hops(parent: HTMLElement, items: IConceptTraceHop[]): void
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
  back.title = "All concepts";
  back.setAttribute("aria-label", "Back to all concepts");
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

function conceptFiles(choice: NonNullable<Choice>): string[]
{
  if (choice.kind === "op") return operationFiles(choice.name);
  return S.CONCEPTS.data[choice.name]?.files ?? [];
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
    if (revealFiles(conceptFiles(next))) { build(); renderOutliner(); }
    if (!phoneQuery.matches) { setRightTab("concepts"); revealOutliner(); }
  }
  renderSheet();
  if (next !== null && document.body.classList.contains("phone")) frameChoice(next);
}

// On a phone the sheet covers the lower half, so the chosen building or hexagon is brought into the upper half.
function frameChoice(choice: NonNullable<Choice>): void
{
  if (!campus) return;
  let point: BABYLON.Vector3 | null = null;
  if (choice.kind === "op")
  {
    const spot = campus.spots.find((candidate) => candidate.name === choice.name);
    if (spot) point = new V3(spot.goalX, spot.height / 2, spot.goalZ);
  }
  else
  {
    const datum = campus.data.find((candidate) => candidate.name === choice.name);
    if (datum) point = new V3(datum.goalX, 0.2, datum.goalZ);
  }
  if (!point) return;
  const a = camera.alpha, b = camera.beta;
  const up = new V3(-Math.cos(a) * Math.cos(b), Math.sin(b), -Math.sin(a) * Math.cos(b));
  const lift = camera.radius * Math.tan(camera.fov / 2) * 0.5;
  glideTo({ target: point.subtract(up.scale(lift)), radius: camera.radius });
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
  const spot = active?.kind === "op" ? campus?.spots.find((candidate) => candidate.name === active!.name) : undefined;
  const datum = active?.kind === "datum" ? campus?.data.find((candidate) => candidate.name === active!.name) : undefined;
  const showIndex = !spot && !datum && S.conceptZoom && campus !== null;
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
  else { active = null; if (showIndex) renderIndex(campus!); }
  applyActive();
}

let indexOpen = false, opFolded = false;
function renderIndex(at: Campus): void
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
    listHead.appendChild(el("span", "Concepts", "panel-title"));
    listHead.appendChild(el("span", counts, "cl-count"));
  }
  const opList = el("div", "", "index-list");
  for (const spot of ops)
  {
    const row = el("button", "", "index-op");
    row.type = "button";
    row.dataset.op = spot.name;
    row.style.setProperty("--op", at.trays.find((tray) => tray.group === spot.group)?.tint ?? GreyTint);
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
  const op = S.CONCEPTS.operations[spot.name];
  const known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const sheet = el("div", "", "op-sheet");
  const top = el("div", "", "op-head");
  const back = el("button", "←", "op-back");
  back.type = "button";
  back.title = "Back to the campus";
  back.setAttribute("aria-label", "Back to the campus");
  back.addEventListener("click", () => stepBack());
  top.append(back, el("h2", spot.name, "op-title"));
  if (phoneQuery.matches) top.appendChild(foldControl());
  sheet.appendChild(top);

  const files = known(operationFiles(spot.name));
  const folders = [...new Set(files.map(folderOf))];
  const sub = [spot.group, files.length + (files.length === 1 ? " file" : " files"), folders.length + (folders.length === 1 ? " folder zone" : " folder zones")].filter((part) => part !== null);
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
      chip.append(dot, document.createTextNode(folderLabel(folder)));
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
    row.appendChild(el("span", where + (changed.length > 0 ? " · " + changed.length + " changed" : ""), "where"));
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
  foot.append(el("span", "Scroll slabs to inspect blocks"), el("span", "Esc back to campus"));
  sheet.appendChild(foot);
  listBody.appendChild(sheet);
}

function renderData(name: string): void
{
  const datum = S.CONCEPTS.data[name];
  head(name, cssColor(Gold), () => setActive(null));
  if (datum?.summary) listBody.appendChild(el("p", datum.summary));
  if (datum?.layer) listBody.appendChild(el("p", "Held in the " + datum.layer + " layer", "meta"));
  const trace = conceptTrace(S.CONCEPTS.data, S.CONCEPTS.operations, name);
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
  const rows = pointers.map(({ path, row, line }) => ({ path, line, rowBox: row.getBoundingClientRect() }));
  for (const { path, line, rowBox } of rows)
  {
    const rec = S.fileRecords.get(path);
    const hidden = !rec || rowBox.bottom < bodyBox.top || rowBox.top > bodyBox.bottom;
    line.style.display = hidden ? "none" : "";
    if (hidden) continue;
    const p = V3.Project(rec.shape.position, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    line.setAttribute("x1", String(p.x < midX ? box.left : box.right));
    line.setAttribute("y1", String(Math.min(rowBox.bottom, Math.max(rowBox.top, (rowBox.top + rowBox.bottom) / 2))));
    line.setAttribute("x2", p.x.toFixed(1));
    line.setAttribute("y2", p.y.toFixed(1));
  }
}

// ---- the map's pointer ----

type Meta = { op?: string; datum?: string } | null;

export function conceptHover(x: number, y: number): void
{
  if (!S.conceptZoom || !campus) return;
  const hit = scene.pick(x, y, (mesh) =>
  {
    const meta = mesh.metadata as Meta;
    if (meta?.op !== undefined) return opShown(meta.op);
    return meta?.datum !== undefined && dataShown(meta.datum);
  });
  const meta = hit.hit ? hit.pickedMesh.metadata as Meta : null;
  const next: Choice = meta?.op !== undefined ? { kind: "op", name: meta.op } : meta?.datum !== undefined ? { kind: "datum", name: meta.datum } : null;
  if (next === null && !hoverFromMap) return;
  hoverFromMap = next !== null;
  if (next?.kind !== hovered?.kind || next?.name !== hovered?.name) setHovered(next);
}

export function conceptTap(): boolean
{
  if (!S.conceptZoom) return false;
  if (pickFloor(scene.pointerX, scene.pointerY) !== null) return false;
  const file = pickFile(scene.pointerX, scene.pointerY);
  if (file) { selectFile(file.node, file.file); return true; }
  const hit = scene.pick(scene.pointerX, scene.pointerY, (mesh) =>
  {
    const meta = mesh.metadata as Meta;
    return meta?.op !== undefined ? opShown(meta.op) : meta?.datum !== undefined && dataShown(meta.datum);
  });
  const meta = hit.hit ? hit.pickedMesh.metadata as Meta : null;
  if (meta?.datum !== undefined) { choose("datum", meta.datum); return true; }
  if (meta?.op !== undefined) { setActive({ kind: "op", name: meta.op }); return true; }
  const tray = trayAt();
  if (tray !== null && tray.group !== null) { openGroup(tray.group); return true; }
  stepBack();
  return true;
}

function trayAt(): Tray | null
{
  if (!campus) return null;
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, BABYLON.Matrix.IdentityReadOnly, camera);
  if (Math.abs(ray.direction.y) < 1e-6) return null;
  const t = -ray.origin.y / ray.direction.y;
  if (t < 0) return null;
  const x = ray.origin.x + ray.direction.x * t, z = ray.origin.z + ray.direction.z * t;
  return campus.trays.find((tray) => Math.abs(x - tray.goal.x) <= tray.goal.w / 2 && Math.abs(z - tray.goal.z) <= tray.goal.d / 2) ?? null;
}

const tagSizes = new WeakMap<HTMLElement, { w: number; h: number }>();
let shownTags = new Set<string>();
let shownNames = new Set<string>();
let hoverStep: number | null = null;

function stepFiles(): Set<string>
{
  const index = hoverStep ?? chosenStep;
  const op = trail.operation === null ? undefined : S.CONCEPTS.operations[trail.operation];
  return new Set(index === null || !op ? [] : op.steps[index]?.files ?? []);
}

const plainSizes = new WeakMap<HTMLElement, { w: number; h: number; key: string }>();
const claimTags = stableClaimer();
const claimNames = stableClaimer();

function sizeOf(element: HTMLElement): { w: number; h: number }
{
  let size = tagSizes.get(element);
  if (!size || size.w === 0) { size = { w: element.offsetWidth, h: element.offsetHeight }; tagSizes.set(element, size); }
  return size;
}

export function placeConceptLabels(): void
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
    const point = one.at();
    const p = point === null ? null : project(point);
    placed.push({ one, p });
    if (p !== null && one.file === undefined && one.datum === undefined && one.offset === "-50%,-50%" && one.el.style.display !== "none" && !one.el.classList.contains("quiet")) plain.push({ one, p });
    else if (p !== null && (one.file !== undefined || one.datum !== undefined)) sizeOf(one.el);
  }
  for (const { one, p } of plain)
  {
    const key = one.el.className + "|" + one.el.textContent;
    let size = plainSizes.get(one.el);
    if (!size || size.key !== key || size.w === 0) { size = { w: one.el.offsetWidth, h: one.el.offsetHeight, key }; plainSizes.set(one.el, size); }
    taken.push({ left: p.x - size.w / 2, right: p.x + size.w / 2, top: p.y - size.h / 2, bottom: p.y + size.h / 2 });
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
    const op = focus?.kind === "op" ? S.CONCEPTS.operations[focus.name] : trail.operation !== null ? S.CONCEPTS.operations[trail.operation] : undefined;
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
  return hasFilters() ? [...S.outliner.systems].sort().join(",") + "/" + [...S.outliner.layers].sort().join(",") + "/" + (S.tagFilter ?? "") + "/" + (S.isolatedFiles?.size ?? "") : "";
}

let changesRef: typeof S.FILE_CHANGES | null = null;
let liftedFor: IDrillLayout | null | undefined;
let targetsFor: { drill: IDrillLayout | null; records: number; first: unknown; routed: boolean } | null = null;

let gaugeFor: { on: boolean; home: unknown; layers: unknown } | null = null;
function syncGaugeLayers(): void
{
  const on = S.conceptZoom && lens === "concepts";
  const home = on && trail.operation !== null ? openHome : null;
  if (gaugeFor !== null && gaugeFor.on === on && gaugeFor.home === home && gaugeFor.layers === S.FILE_LAYERS) return;
  gaugeFor = { on, home, layers: S.FILE_LAYERS };
  if (!on) { S.gaugeOnly = null; return; }
  const only = new Set<string>();
  if (home !== null)
    for (const path of home.keys()) { const layer = S.FILE_LAYERS.get(path); if (layer !== undefined) only.add(layer); }
  S.gaugeOnly = [...only];
}

export function conceptTargets(): void
{
  syncGaugeLayers();
  if (!S.conceptZoom) return;
  const key = S.graphSignature + "|" + S.fileRecords.size + "|" + filterSignature() + "|" + conceptsSignature();
  const rebuilt = campus === null || key !== layoutKey;
  if (rebuilt)
  {
    filterView = conceptFilterView(S.CONCEPTS.data, S.CONCEPTS.operations, hasFilters(), inScene);
    const closing = trail.operation;
    disposeCampus();
    campus = buildCampus();
    layoutKey = key;
    openKey = "";
    openFoot = null;
    changesRef = null;
    liftedFor = undefined;
    targetsFor = null;
    if (campus) placeGoals(campus, true);
    if (closing !== null && campus === null) trail.operation = null;
    renderSheet();
  }
  if (!campus) return;
  setScenery(false);
  syncOpen(campus);
  const glided = glide(campus);
  const view = currentDrill(campus);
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
      if (!size) { size = { rest: rec.targetSize, mine: new V3(0.02, 0.02, 0.02) }; sizes.set(rec, size); }
      else if (rec.targetSize !== size.mine && rec.targetSize !== size.rest) { size = { rest: rec.targetSize, mine: size.mine }; sizes.set(rec, size); }
      if (home) { rec.target.set(home.x, home.y, home.z); rec.targetSize = size.rest; continue; }
      const owner = campus.owner.get(rec.path);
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
  syncFlow();
  if (rebuilt || S.FILE_CHANGES !== changesRef)
  {
    changesRef = S.FILE_CHANGES;
    for (const spot of campus.spots)
    {
      spot.changed = spot.files.filter(isChanged).length;
      spot.badge.textContent = spot.changed + " chg";
    }
    paintSpots();
    applyActive();
  }
  if (rebuilt)
  {
    buildLayerPlanes();
    if (enterPending)
    {
      enterPending = false;
      camera.alpha = CAMPUS_ALPHA;
      camera.beta = DEFAULT_BETA;
      if (instantEnter) frameCentroid(campus); else centerView(false);
      instantEnter = false;
      if (S.camGoal) S.camGoal.alpha = CAMPUS_ALPHA;
    }
  }
  if (pendingConcept !== null)
  {
    const wanted = pendingConcept.toLowerCase();
    const name = Object.keys(S.CONCEPTS.operations).find((one) => one.toLowerCase() === wanted);
    pendingConcept = null;
    if (name) openOperation(name);
  }
}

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
  name: string; op: unknown; x: number; z: number; open: unknown; step: number | null;
  records: number; first: unknown; concepts: unknown; layers: unknown; order: unknown; result: IDrillLayout | null;
}
const drillMemo: IDrillMemo[] = [];

function drillFor(name: string, center: { x: number; z: number }): IDrillLayout | null
{
  const op = S.CONCEPTS.operations[name];
  if (!op) return null;
  const first = S.fileRecords.values().next().value;
  const hit = drillMemo.find((one) => one.name === name && one.op === op && one.x === center.x && one.z === center.z && one.open === openFolders && one.step === chosenStep
    && one.records === S.fileRecords.size && one.first === first && one.concepts === S.CONCEPTS && one.layers === S.FILE_LAYERS && one.order === S.LAYERS);
  if (hit) return hit.result;
  const result = computeDrill(name, op, center);
  drillMemo.unshift({ name, op, x: center.x, z: center.z, open: openFolders, step: chosenStep, records: S.fileRecords.size, first, concepts: S.CONCEPTS, layers: S.FILE_LAYERS, order: S.LAYERS, result });
  drillMemo.length = Math.min(drillMemo.length, 4);
  return result;
}

function computeDrill(name: string, op: (typeof S.CONCEPTS.operations)[string], center: { x: number; z: number }): IDrillLayout | null
{
  const known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const layerY = (path: string): number =>
  {
    const layer = S.FILE_LAYERS.get(path);
    const rank = layer === undefined ? -1 : layerRank(layer);
    return (rank < 0 ? 0 : rank * DrillGap) + (sizes.get(S.fileRecords.get(path)!)?.rest.y ?? 0.6) / 2;
  };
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
function syncOpen(at: Campus): void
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

function currentDrill(at: Campus): ICurrentDrill | null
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
    if (openHome !== null) { openHome = null; openHidden = new Map(); homeVersion++; syncArcs(); }
    return;
  }
  const drill = view.drill, box = view.box;
  const key = view.id + "|" + JSON.stringify([box, drill.rows, drill.slots.map((slot) => [slot.x, slot.label]), [...drill.home], [...drill.hidden]]);
  if (key === projectionKey) return;
  projectionKey = key;
  openHome = drill.home;
  openHidden = drill.hidden;
  homeVersion++;
  syncArcs();
  projection?.dispose();
  unpin(fileTags);
  fileTags = [];
  const stepZ = box.minZ + 0.5;
  const layers = new Map<string, number>();
  for (const path of drill.home.keys())
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined && !layers.has(layer)) layers.set(layer, Math.max(0, layerRank(layer)) * DrillGap);
  }
  projection = buildProjection(scene, box, RimCyan, {
    rows: drill.rows.map((row) => ({ ...row, color: folderColor(row.folder + "/x") })),
    toggle: toggleFolder,
    slots: drill.slots,
    stepZ,
    layers: [...layers].map(([name, y]) => ({ name: name.toUpperCase(), y, color: colorFor(name) })),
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
    if (changed) tag.appendChild(el("span", "CHANGED", "chg"));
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
    if (S.followCamera)
    {
      centerView(false);
      if (S.camGoal) S.camGoal.alpha = CAMPUS_ALPHA;
    }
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
function frameCentroid(at: Campus): void
{
  if (at.spots.length === 0) { centerView(true); return; }
  const cx = at.spots.reduce((sum, spot) => sum + spot.goalX, 0) / at.spots.length;
  const cz = at.spots.reduce((sum, spot) => sum + spot.goalZ, 0) / at.spots.length;
  const points = at.spots.flatMap((spot) => [0, spot.height].flatMap((y) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: spot.goalX + sx * Box / 2, y, z: spot.goalZ + sz * Box / 2 })))));
  for (const datum of at.data) for (const y of [0, 0.4]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) points.push({ x: datum.goalX + sx * 0.8, y, z: datum.goalZ + sz * 0.8 });
  const mirrored = points.map((p) => ({ x: 2 * cx - p.x, y: p.y, z: 2 * cz - p.z }));
  const frame = conceptFraming([...points, ...mirrored], camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (!frame) { centerView(true); return; }
  const radius = frame.radius * 0.95;
  const target = clearOfPanel(new V3(cx, frame.center.y, cz), radius, CAMPUS_ALPHA);
  camera.target.copyFrom(target);
  camera.radius = radius;
  S.camGoal = null;
}

function frameGroup(name: string | null): void
{
  if (!campus) return;
  const members = name === null ? [] : campus.spots.filter((spot) => spot.group === name);
  const points = members.flatMap((spot) => [0, spot.height].flatMap((y) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: spot.goalX + sx * Box / 2, y, z: spot.goalZ + sz * Box / 2 })))));
  const frame = conceptFraming(points, camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (frame) { glideTo({ target: clearOfPanel(new V3(frame.center.x, frame.center.y, frame.center.z), frame.radius, CAMPUS_ALPHA), radius: frame.radius, alpha: CAMPUS_ALPHA, beta: DEFAULT_BETA }); return; }
  if (!S.followCamera) return;
  centerView(false);
  if (S.camGoal) S.camGoal.alpha = CAMPUS_ALPHA;
}

function openGroup(name: string): void
{
  if (trail.group === name && trail.operation === null) return;
  if (trail.operation !== null) closeOperation();
  if (active !== null) setActive(null);
  trail.group = name;
  frameGroup(name);
  applyActive();
  render();
}

function closeGroup(): void
{
  if (trail.group === null) return;
  trail.group = null;
  frameGroup(null);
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
  frameGroup(trail.group);
  renderSheet();
  render();
}

function openOperation(name: string): void
{
  if (!campus || !campus.spots.some((spot) => spot.name === name)) return;
  if (trail.operation === name) { closeOperation(); return; }
  if (trail.operation !== null) closeOperation();
  active = { kind: "op", name };
  trail.operation = name;
  trail.group = declaredGroup(name);
  openFolders = null;
  chosenStep = null;
  hoverStep = null;
  framePending = true;
  projectionKey = "";
  projectedView = null;
  if (revealFiles(operationFiles(name))) { build(); renderOutliner(); }
  if (!phoneQuery.matches) { setRightTab("concepts"); revealOutliner(); }
  renderSheet();
  render();
}

// Back out one level: an open file, then the opened operation, then the chosen data, then the open group.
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
  if (trail.group !== null) { closeGroup(); return true; }
  return false;
}

function popTo(level: DrillLevel): void
{
  if (S.selectedFile >= 0) select(-1);
  if (level === "operation") return;
  if (trail.operation !== null) closeOperation();
  if (active !== null) setActive(null);
  if (level === "campus") closeGroup();
  renderSheet();
}

const floatingCrumbs = document.createElement("div");
floatingCrumbs.id = "concept-crumbs";
floatingCrumbs.hidden = true;
document.body.appendChild(floatingCrumbs);
let crumbsKey = "";

function syncCrumbs(): void
{
  if (!hasOperations()) return;
  const host = document.getElementById("crumbs") ?? floatingCrumbs;
  const file = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  const items = drillCrumbs({ group: trail.group, operation: trail.operation, file }, S.CONCEPTS.operations, S.repoName);
  const signature = JSON.stringify(items) + (host === floatingCrumbs ? "f" : "");
  if (signature === crumbsKey) return;
  crumbsKey = signature;
  floatingCrumbs.hidden = host !== floatingCrumbs || items.length < 2;
  host.replaceChildren();
  items.forEach((item, i) =>
  {
    if (i > 0) host.appendChild(el("span", "/", "crumb-sep"));
    const here = i === items.length - 1;
    const crumb = el("a", item.label, "crumb" + (item.pop === "group" ? " group" : "") + (here ? " here" : ""));
    if (!here) crumb.addEventListener("click", () => popTo(item.pop));
    host.appendChild(crumb);
  });
}

// ---- the campus and the city ----

const lensBar = document.getElementById("lens-bar") ?? (() =>
{
  const bar = document.createElement("div");
  bar.id = "concept-lens";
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
  if (next === "folders") leaveCampus();
  else
  {
    if (fromCity) enterCampus();
    paintSpots();
    syncFlow();
    if (next === "churn") { flashHint("Churn: each building is tinted by the commits that touched its files, over the last 400."); void loadChurn(); }
    if (next === "stress") flashHint("Stress: each building is tinted by the layer breaks among its files.");
  }
  renderLensBar();
}

function enterCampus(): void
{
  if (S.conceptZoom || !hasOperations()) return;
  S.conceptZoom = true;
  document.body.classList.add("concept-zoom");
  overlay.hidden = false;
  camera.fov = CAMPUS_FOV;
  scene.fogDensity = 0.0012;
  setSpin(false);
  if (rightTabs) rightTabs.hidden = false;
  setRightTab("concepts");
  hovered = null;
  active = null;
  campus = null;
  enterPending = true;
  conceptTargets();
  renderEdges();
  render();
}

function leaveCampus(): void
{
  if (!S.conceptZoom) return;
  closeOperation();
  trail.group = null;
  S.conceptZoom = false;
  document.body.classList.remove("concept-zoom", "rtab-concepts", "rtab-outliner");
  overlay.hidden = true;
  camera.fov = CITY_FOV;
  scene.fogDensity = 0.007;
  if (rightTabs) rightTabs.hidden = true;
  if (outlinerShow) outlinerShow.textContent = "Outliner";
  for (const rec of S.fileRecords.values())
  {
    rec.target.copyFrom(rec.terrace);
    const size = sizes.get(rec);
    if (size && rec.targetSize === size.mine) rec.targetSize = size.rest;
    sizes.delete(rec);
  }
  showOnly(null);
  liftedFor = undefined;
  active = null;
  hovered = null;
  syncCrumbs();
  renderSheet();
  disposeCampus();
  filterView = null;
  setConceptBounds(null);
  setScenery(true);
  buildLayerPlanes();
  centerView(false);
  if (S.camGoal) S.camGoal.alpha = DEFAULT_ALPHA;
  renderEdges();
  render();
}

let hintTimer = 0;
function flashHint(text: string): void
{
  let hint = document.getElementById("concept-hint");
  if (!hint) { hint = document.createElement("div"); hint.id = "concept-hint"; document.body.appendChild(hint); }
  hint.textContent = text;
  hint.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => { hint!.hidden = true; }, 5000);
}

document.addEventListener("keydown", (event) =>
{
  if (event.key !== "Escape" || !S.conceptZoom) return;
  if ((event.target as HTMLElement).closest?.("input, textarea, select")) return;
  if (stepBack()) event.stopPropagation();
}, true);

// The campus is the page whenever the design has operations; with none, the city stays, with a hint.
let hinted = false;
window.addEventListener("codespace:built", () =>
{
  if (hasOperations())
  {
    if (!S.conceptZoom && lens !== "folders") enterCampus();
    renderLensBar();
    return;
  }
  if (S.conceptZoom) { lens = "concepts"; leaveCampus(); }
  lensBar.hidden = true;
  if (!hinted && S.fileRecords.size > 0)
  {
    hinted = true;
    flashHint("Describe this repository's concepts and the city becomes a campus.");
  }
});
