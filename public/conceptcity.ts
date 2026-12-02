import { S, V3, scene, glowMaterial, materialFor, colorForSystem, hasFilters, matchesTagFilter, historyMark, linesOf, changeWeight } from "./state.js";
import { pulseAt } from "./meshes.js";
import { actualChangedSet, hasVerifyDiff } from "./verify.js";
import { ReliefBoundsOf, ReliefField, ReliefHeightAt, ReliefLayout, ReliefVertical } from "./relief.js";
import type { IReliefField, IReliefPoint } from "./relief.js";
import { buildTerrain, clearTerrain, retintTerrain, terrainExtent, terrainHeight } from "./terrain.js";

/**
 * The concepts city: one cube per concept (an operation), standing on the layer it belongs to, so the
 * map at rest shows the design as a stack. Faint links join a concept that writes data to each concept
 * that reads it. Opening a concept lays its files out in the order it runs: the data it reads, then
 * each step's files, then the data it writes. Several concepts can be open at once, each in its own row.
 */

interface IConceptCube
{
  name: string;
  x: number;
  z: number;
  base: number;
  height: number;
  mesh: BABYLON.Mesh;
  ring?: BABYLON.Mesh;
  stem?: BABYLON.Mesh;
}

/** One hand-off between concepts: what the writer puts out that the reader takes in. */
interface IConceptLink
{
  from: string;
  to: string;
  data: string[];
}

/** A file's spot in an opened concept's row. */
export interface IRowSpot
{
  path: string;
  x: number;
  z: number;
  y: number;
  side: number;
}

/** A named mark on the opened row: a station's heading, or a piece of data it reads or writes. */
interface IRowMark
{
  key: string;
  text: string;
  pos: BABYLON.Vector3;
  cls: string;
}

interface ISystemZone
{
  system: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface IVerifyArcLabel
{
  key: string;
  text: string;
  pos: BABYLON.Vector3;
  cls: string;
  priority: number;
}

interface IConceptVerifyState
{
  changedCount: number;
  changedLines: number;
  unmentionedCount: number;
  claimedMatch: boolean;
  claimedChanged: boolean;
  newBreakCount: number;
  orphanCount: number;
  drifted: boolean;
  flash: number;
  hist: number;
}

interface IRelief
{
  spots: Map<string, { x: number; z: number; base: number }>;
  zones: ISystemZone[];
  field: IReliefField;
  vertical: number;
  points: (IReliefPoint & { name: string })[];
  sig: string;
}

let cubes: IConceptCube[] = [];
let relief: IRelief | null = null;
let links: IConceptLink[] = [];
let linkMesh: BABYLON.Mesh | null = null;
let systemZones: ISystemZone[] = [];
let plinthMeshes: BABYLON.Mesh[] = [];
let verifyMeshes: BABYLON.Mesh[] = [];
let verifyArcLabels: IVerifyArcLabel[] = [];
let unmappedBeacon: { x: number; z: number; height: number; mesh: BABYLON.Mesh } | null = null;
let lastOverlaySig = "";
// The meshes the opened row draws besides its files: data tiles and the lines from a reusing step.
let rowMeshes: BABYLON.Mesh[] = [];
let rowMarks: IRowMark[] = [];
// The concept the pointer is on, so its links and the data they carry can be named.
let hovered: string | null = null;
// The concepts whose workspaces are open, in the order they were opened: their cubes are left out and
// each one's row is laid out where its cube stood.
let opened: string[] = [];
// The concepts whose cubes are growing back up as the map closes their workspaces.
let rising = new Set<string>();
// The closed concepts a chosen file's wires reach, so their cubes stand out while the rest are faded.
let wired = new Set<string>();

const CUBE = 4;
const RING_LIFT = 3, RING_THICK = 0.5, RING_DIAMETER = 3.6, RELIEF_CELLS = 64;
const GAP = 3;
const ZONE_PAD = 1.6;
const SYSTEM_GAP = 4.5;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#d1a24a";
// The opened row: each file's cell, the box inside it, the most files a station stacks deep, and the
// space between stations.
const CELL = 1.6, BOX = 1.15, STATION_DEPTH = 4, STATION_GAP = 1.2;
// The space between the grid and the first open row, and from one row's line to the next (a station
// four files deep, its heading in front, and the row's name behind).
const DRAWER_GAP = 2.5, SHELF_DEPTH = STATION_DEPTH * CELL + 3;

/** Adds a concept to the open ones. */
export function addOpenedConcept(name: string): void
{
  if (!opened.includes(name)) opened.push(name);
}

/** Closes every concept at once, with no closing to play: the map is going back to the campus. */
export function clearOpenedConcepts(): void
{
  opened = [];
}

/** The concepts whose workspaces are open, in the order they were opened. */
export function openedConcepts(): readonly string[]
{
  return opened;
}

/** Every file the open concepts name, or null when none is open. */
export function openedFiles(): Set<string> | null
{
  return opened.length === 0 ? null : new Set(opened.flatMap(conceptFiles));
}

/** The primary system a concept belongs to, chosen by majority of its files (tie-broken by declared system order). */
export function conceptSystem(name: string): string
{
  const counts = new Map<string, number>();
  for (const path of conceptFiles(name))
  {
    const sys = S.FILE_SYSTEMS.get(path);
    if (sys !== undefined && sys !== "") counts.set(sys, (counts.get(sys) ?? 0) + 1);
  }
  let best = "";
  let bestCount = 0;
  let bestOrder = Infinity;
  for (const [sys, count] of counts)
  {
    const idx = S.SYSTEMS.indexOf(sys);
    const order = idx >= 0 ? idx : Infinity;
    if (count > bestCount || (count === bestCount && (order < bestOrder || (order === bestOrder && sys < best))))
    {
      best = sys;
      bestCount = count;
      bestOrder = order;
    }
  }
  return best;
}

// Whether the architecture file declares any concept to draw.
export function conceptCityOn(): boolean
{
  return Object.keys(S.CONCEPTS.operations).length > 0;
}

// The layer a concept stands on: the one it declares, or, until it declares one, the layer most of
// its files sit on.
function conceptLayer(name: string): string | undefined
{
  const declared = S.CONCEPTS.operations[name]?.layer;
  if (declared !== undefined && S.LAYERS.includes(declared)) return declared;
  const counts = new Map<string, number>();
  for (const path of conceptFiles(name))
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined) counts.set(layer, (counts.get(layer) ?? 0) + 1);
  }
  let best: string | undefined, most = 0;
  for (const [layer, count] of counts) if (count > most) { best = layer; most = count; }
  return best;
}

/** The layers some concept stands on, bottom first: the planes the concepts city draws. */
export function conceptLayers(): string[]
{
  const used = new Set(Object.keys(S.CONCEPTS.operations).map(conceptLayer).filter((layer): layer is string => layer !== undefined));
  return S.LAYERS.filter((layer) => used.has(layer));
}

// How tall a cube stands: a cube where the layers leave room, flatter when they are close together,
// so a cube never pokes through the plane above it.
function cubeHeight(): number
{
  return Math.max(0.6, Math.min(CUBE, S.layerGap * 0.75));
}

// Every hand-off between two concepts: data one writes that another reads, grouped by the pair.
function collectLinks(): IConceptLink[]
{
  const operations = Object.entries(S.CONCEPTS.operations);
  const byPair = new Map<string, IConceptLink>();
  for (const [writer, written] of operations)
  {
    for (const data of written.writes ?? [])
    {
      for (const [reader, read] of operations)
      {
        if (reader === writer || !(read.reads ?? []).includes(data)) continue;
        const key = writer + "\u0000" + reader;
        const link = byPair.get(key) ?? { from: writer, to: reader, data: [] };
        link.data.push(data);
        byPair.set(key, link);
      }
    }
  }
  return [...byPair.values()];
}

// Where each concept's cube stands: grouped by system side-by-side when systems are declared (each
// with its own sub-grid ordered by layer), or a single centred grid otherwise.
function layoutGrid(): { spots: Map<string, { x: number; z: number; base: number }>; zones: ISystemZone[] }
{
  const layers = conceptLayers();
  const rank = (name: string): number => { const layer = conceptLayer(name); return layer === undefined ? -1 : layers.indexOf(layer); };
  const names = Object.keys(S.CONCEPTS.operations).map((name, order) => ({
    name, order, rank: rank(name), sys: conceptSystem(name),
  }));
  const spots = new Map<string, { x: number; z: number; base: number }>();
  const zones: ISystemZone[] = [];

  if (S.SYSTEMS.length > 0 && names.some((entry) => entry.sys !== ""))
  {
    const groups = new Map<string, typeof names>();
    for (const entry of names)
    {
      const group = groups.get(entry.sys) ?? [];
      group.push(entry);
      groups.set(entry.sys, group);
    }
    const orderedKeys: string[] = [];
    for (const sys of S.SYSTEMS) if (groups.has(sys)) orderedKeys.push(sys);
    const extraKeys = [...groups.keys()].filter((sys) => sys !== "" && !S.SYSTEMS.includes(sys)).sort();
    orderedKeys.push(...extraKeys);
    if (groups.has("")) orderedKeys.push("");

    const laid = orderedKeys.map((sys) =>
    {
      const entries = [...groups.get(sys)!].sort((a, b) => a.rank - b.rank || a.order - b.order);
      const cols = Math.max(1, Math.ceil(Math.sqrt(entries.length)));
      const rows = Math.ceil(entries.length / cols);
      const spanX = cols * CUBE + Math.max(0, cols - 1) * GAP;
      const spanZ = rows * CUBE + Math.max(0, rows - 1) * GAP;
      return { sys, entries, cols, spanX, spanZ, zoneW: spanX + ZONE_PAD * 2 };
    });

    const totalW = laid.reduce((sum, item) => sum + item.zoneW, 0) + Math.max(0, laid.length - 1) * SYSTEM_GAP;
    let curX = -totalW / 2;
    for (const item of laid)
    {
      const minX = curX;
      const maxX = curX + item.zoneW;
      const minZ = -item.spanZ / 2 - ZONE_PAD;
      const maxZ = item.spanZ / 2 + ZONE_PAD;
      zones.push({ system: item.sys, minX, maxX, minZ, maxZ });
      const innerX = minX + ZONE_PAD;
      const innerZ = -item.spanZ / 2;
      item.entries.forEach((entry, i) =>
      {
        const col = i % item.cols;
        const row = Math.floor(i / item.cols);
        spots.set(entry.name, {
          x: innerX + col * (CUBE + GAP) + CUBE / 2,
          z: innerZ + row * (CUBE + GAP) + CUBE / 2,
          base: Math.max(0, entry.rank) * S.layerGap,
        });
      });
      curX += item.zoneW + SYSTEM_GAP;
    }
    return { spots, zones };
  }

  names.sort((a, b) => a.rank - b.rank || a.order - b.order);
  const cols = Math.max(1, Math.ceil(Math.sqrt(names.length)));
  const rows = Math.ceil(names.length / cols);
  const spanX = cols * (CUBE + GAP);
  const spanZ = rows * (CUBE + GAP);
  names.forEach((entry, i) =>
  {
    const col = i % cols, row = Math.floor(i / cols);
    spots.set(entry.name, {
      x: -spanX / 2 + col * (CUBE + GAP) + CUBE / 2,
      z: -spanZ / 2 + row * (CUBE + GAP) + CUBE / 2,
      base: Math.max(0, entry.rank) * S.layerGap,
    });
  });
  return { spots, zones };
}

function grid(): Map<string, { x: number; z: number; base: number }>
{
  return relief ? relief.spots : layoutGrid().spots;
}

/** Whether the concept city stands on relief ground: the setting is on and concepts are declared. */
export function reliefOn(): boolean
{
  return S.relief && conceptCityOn();
}

function conceptWeight(name: string): number
{
  let lines = 0;
  for (const path of conceptFiles(name)) lines += linesOf(path);
  return Math.sqrt(Math.max(30, lines));
}

function planRelief(): IRelief
{
  const names = Object.keys(S.CONCEPTS.operations);
  const seed = layoutGrid().spots;
  const placed = ReliefLayout(names.map((name) => ({ name, system: conceptSystem(name), files: conceptFiles(name) })), links, seed);
  const weights = names.map(conceptWeight);
  const most = Math.max(1, ...weights);
  const points = names.map((name, i) =>
  {
    const at = placed.get(name)!;
    return { name, x: at.x, z: at.z, weight: weights[i], sigma: 2 + 1.7 * (weights[i] / most) };
  });
  const bounds = ReliefBoundsOf(points, 10);
  const field = ReliefField(points, bounds, RELIEF_CELLS);
  const vertical = ReliefVertical(bounds);
  const spots = new Map<string, { x: number; z: number; base: number }>();
  const bySystem = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number }>();
  for (const point of points)
  {
    spots.set(point.name, { x: point.x, z: point.z, base: ReliefHeightAt(field, point.x, point.z) * vertical + RING_LIFT });
    const sys = conceptSystem(point.name);
    const box = bySystem.get(sys) ?? { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    box.minX = Math.min(box.minX, point.x); box.maxX = Math.max(box.maxX, point.x);
    box.minZ = Math.min(box.minZ, point.z); box.maxZ = Math.max(box.maxZ, point.z);
    bySystem.set(sys, box);
  }
  const zones = [...bySystem].map(([system, box]) => ({ system, minX: box.minX - 3, maxX: box.maxX + 3, minZ: box.minZ - 3, maxZ: box.maxZ + 3 }));
  const made = { spots, zones, field, vertical, points, sig: "" };
  const tint = reliefTint(made);
  made.sig = tint.sig;
  buildTerrain(field, vertical, S.reliefLens, tint.heat);
  return made;
}

function reliefHeat(name: string): number
{
  if (S.reliefLens === "churn")
  {
    let sum = 0;
    for (const path of conceptFiles(name)) sum += changeWeight(path);
    return Math.min(1, Math.sqrt(sum));
  }
  return S.VERIFY.driftedOperations.includes(name) ? 1 : 0;
}

function reliefTint(plan: IRelief): { sig: string; heat: IReliefField | null }
{
  if (S.reliefLens === "density") return { sig: "density", heat: null };
  const heats = plan.points.map((point) => reliefHeat(point.name));
  const sig = S.reliefLens + "|" + heats.map((h) => h.toFixed(2)).join(",");
  const lit = plan.points.filter((_, i) => heats[i] > 0).map((point) => ({ ...point, weight: heats[plan.points.indexOf(point)], sigma: (point.sigma ?? 4) * 1.5 }));
  return { sig, heat: ReliefField(lit, plan.field.bounds, plan.field.cells, false) };
}

function tintRelief(): void
{
  if (!relief) return;
  const tint = reliefTint(relief);
  if (tint.sig === relief.sig) return;
  relief.sig = tint.sig;
  retintTerrain(S.reliefLens, tint.heat);
}

function disposeCube(cube: IConceptCube): void
{
  cube.mesh.dispose();
  cube.ring?.dispose();
  cube.stem?.dispose();
}

const brightRings = new Map<BABYLON.StandardMaterial, BABYLON.StandardMaterial>();

// A ring is a thin line of colour, so it takes the cube's colour at full glow to read against the dark ground.
function brighten(material: BABYLON.StandardMaterial): BABYLON.StandardMaterial
{
  let bright = brightRings.get(material);
  if (bright) return bright;
  bright = new BABYLON.StandardMaterial("ring", scene);
  bright.disableLighting = true;
  bright.emissiveColor = material.diffuseColor.scale(material.alpha > 0.5 ? 1 : 0.6);
  bright.alpha = material.alpha > 0.5 ? 1 : material.alpha;
  bright.fogEnabled = false;
  brightRings.set(material, bright);
  return bright;
}

function paintCube(cube: IConceptCube, material: BABYLON.StandardMaterial): void
{
  if (!cube.ring) { cube.mesh.material = material; return; }
  const bright = brighten(material);
  cube.ring.material = bright;
  if (cube.stem) cube.stem.material = bright;
}

// A closed cube squashes to its base; a ring has no base to sit on, so it shrinks in place.
function squash(cube: IConceptCube, s: number): void
{
  if (cube.ring) { cube.ring.scaling.set(s, s, s); return; }
  cube.mesh.scaling.set(1, s, 1);
  cube.mesh.position.y = cube.base + cube.height * s / 2;
}

function standRing(name: string, spot: { x: number; z: number; base: number }, height: number): IConceptCube
{
  const ground = spot.base - RING_LIFT, top = spot.base + height;
  const pick = BABYLON.MeshBuilder.CreateBox("concept:" + name, { width: CUBE, depth: CUBE, height: top - ground + 0.4 }, scene);
  pick.position.set(spot.x, (ground + top) / 2, spot.z);
  pick.visibility = 0;
  pick.isPickable = true;
  pick.metadata = { concept: name };
  const parts = [
    BABYLON.MeshBuilder.CreateTorus("ring-outer", { diameter: RING_DIAMETER, thickness: 0.36, tessellation: 48 }, scene),
    BABYLON.MeshBuilder.CreateTorus("ring-inner", { diameter: RING_DIAMETER * 0.62, thickness: 0.12, tessellation: 40 }, scene),
  ];
  for (const [dx, dz, along] of [[1, 0, 0], [-1, 0, 0], [0, 1, 1], [0, -1, 1]])
  {
    const tick = BABYLON.MeshBuilder.CreateBox("ring-tick", { width: along ? 0.16 : 0.9, height: 0.16, depth: along ? 0.9 : 0.16 }, scene);
    tick.position.set(dx * (RING_DIAMETER / 2 + 0.6), 0, dz * (RING_DIAMETER / 2 + 0.6));
    parts.push(tick);
  }
  const ring = BABYLON.Mesh.MergeMeshes(parts, true)!;
  ring.name = "concept-ring:" + name;
  ring.position.set(spot.x, spot.base + height / 2, spot.z);
  ring.isPickable = false;
  const stem = BABYLON.MeshBuilder.CreateCylinder("concept-stem:" + name, { diameter: 0.17, height: spot.base - ground, tessellation: 8 }, scene);
  stem.position.set(spot.x, (ground + spot.base) / 2, spot.z);
  stem.isPickable = false;
  return { name, x: spot.x, z: spot.z, base: spot.base, height, mesh: pick, ring, stem };
}

function clearPlinths(): void
{
  for (const mesh of plinthMeshes) mesh.dispose();
  plinthMeshes = [];
}

function clearVerifyOverlays(): void
{
  for (const mesh of verifyMeshes) mesh.dispose();
  verifyMeshes = [];
  verifyArcLabels = [];
  if (unmappedBeacon) { unmappedBeacon.mesh.dispose(); unmappedBeacon = null; }
}

function buildSystemPlinths(): void
{
  clearPlinths();
  if (relief || opened.length > 0 || (hasFilters() && opened.length === 0) || systemZones.length === 0) return;
  const floorY = -0.35;
  const borderLines: BABYLON.Vector3[][] = [];
  const borderColors: BABYLON.Color4[][] = [];

  for (const zone of systemZones)
  {
    const hex = zone.system === "" ? "#6e7681" : colorForSystem(zone.system);
    const w = zone.maxX - zone.minX;
    const d = zone.maxZ - zone.minZ;
    const plate = BABYLON.MeshBuilder.CreateBox("sys-plinth:" + zone.system, { width: w, height: 0.04, depth: d }, scene);
    plate.position.set((zone.minX + zone.maxX) / 2, floorY - 0.02, (zone.minZ + zone.maxZ) / 2);
    plate.material = materialFor(hex, 0.07, 0.08);
    plate.isPickable = false;
    plinthMeshes.push(plate);

    const c = BABYLON.Color3.FromHexString(hex).toColor4(0.6);
    borderLines.push([
      new V3(zone.minX, floorY, zone.minZ),
      new V3(zone.maxX, floorY, zone.minZ),
      new V3(zone.maxX, floorY, zone.maxZ),
      new V3(zone.minX, floorY, zone.maxZ),
      new V3(zone.minX, floorY, zone.minZ),
    ]);
    borderColors.push([c, c, c, c, c]);
  }

  // Vertical anchor lines connecting elevated concept cubes down to their system plinth.
  for (const cube of cubes)
  {
    if (cube.base <= 0.05) continue;
    const sys = conceptSystem(cube.name);
    const hex = sys === "" ? OP_COLOR : colorForSystem(sys);
    const c = BABYLON.Color3.FromHexString(hex).toColor4(0.32);
    borderLines.push([new V3(cube.x, cube.base, cube.z), new V3(cube.x, floorY, cube.z)]);
    borderColors.push([c, c]);
  }

  if (borderLines.length > 0)
  {
    const mesh = BABYLON.MeshBuilder.CreateLineSystem("sys-borders", { lines: borderLines, colors: borderColors, useVertexAlpha: true }, scene);
    mesh.isPickable = false;
    plinthMeshes.push(mesh);
  }
}

function conceptVerifyState(name: string, actualChanged: ReadonlySet<string>): IConceptVerifyState
{
  const files = conceptFiles(name);
  const fileSet = new Set(files);
  const insightActive = S.insightLight && S.insightShown;
  let changedCount = 0;
  let changedLines = 0;
  let unmentionedCount = 0;
  let claimedMatch = false;
  let claimedChanged = false;
  let flash = 0;
  let hist = 0;

  for (const path of files)
  {
    const f = S.flashes.get(path) ?? 0;
    if (f > flash) flash = f;
    if (insightActive && S.history !== null)
    {
      const h = historyMark(path);
      if (h > hist) hist = h;
    }
    const isChanged = actualChanged.has(path);
    const inClaim = S.trace !== null && S.trace.set.has(path);
    if (inClaim)
    {
      claimedMatch = true;
      if (isChanged) claimedChanged = true;
    }
    if (isChanged)
    {
      changedCount++;
      changedLines += S.FILE_CHANGES.get(path) ?? 0;
      if (S.trace !== null && !inClaim) unmentionedCount++;
    }
  }

  let newBreakCount = 0;
  for (const [from, to] of S.VERIFY.newBreaks)
  {
    if (fileSet.has(from) || fileSet.has(to)) newBreakCount++;
  }
  let orphanCount = 0;
  for (const path of S.VERIFY.orphans)
  {
    if (fileSet.has(path)) orphanCount++;
  }
  const drifted = S.VERIFY.driftedOperations.includes(name);

  return {
    changedCount, changedLines, unmentionedCount, claimedMatch, claimedChanged,
    newBreakCount, orphanCount, drifted, flash, hist,
  };
}

// Draws one cube per closed concept on its grid spot.
export function placeConceptCity(): void
{
  for (const cube of cubes) disposeCube(cube);
  cubes = [];
  clearPlinths();
  clearVerifyOverlays();
  lastOverlaySig = "";
  // Back on the campus, the last opened rows' tiles and headings go with them.
  if (opened.length === 0) clearRow();
  links = collectLinks();
  relief = reliefOn() ? planRelief() : null;
  if (!relief) clearTerrain();
  const height = relief ? RING_THICK : cubeHeight();
  const layout = relief ?? layoutGrid();
  systemZones = layout.zones;
  for (const [name, spot] of layout.spots)
  {
    // An open concept's cube is not drawn: it sank away when it opened. A cube that is rising back
    // up is drawn from its base, so the closing can grow it in.
    if (opened.includes(name)) continue;
    const start = rising.has(name) ? 0.03 : 1;
    if (relief)
    {
      const ring = standRing(name, spot, height);
      cubes.push(ring);
      if (start !== 1) squash(ring, start);
      continue;
    }
    const mesh = BABYLON.MeshBuilder.CreateBox("concept:" + name, { width: CUBE, depth: CUBE, height }, scene);
    mesh.scaling.set(1, start, 1);
    mesh.position.set(spot.x, spot.base + height * start / 2, spot.z);
    mesh.isPickable = true;
    mesh.metadata = { concept: name };
    cubes.push({ name, x: spot.x, z: spot.z, base: spot.base, height, mesh });
  }
  buildSystemPlinths();
  repaintConceptCity();
  drawLinks();
}

// A concept passes the filter strip by its own system and layer, not its files': picking a layer keeps
// the concepts standing on it and fades the rest. A tag filter or an isolation keeps a concept when one
// of its files survives.
function conceptPasses(name: string): boolean
{
  if (S.outliner.systems.size > 0 && !S.outliner.systems.has(conceptSystem(name))) return false;
  const layer = conceptLayer(name);
  if (S.outliner.layers.size > 0 && (layer === undefined || !S.outliner.layers.has(layer))) return false;
  if (S.tagFilter !== null || S.isolatedFiles !== null)
  {
    return conceptFiles(name).some((path) => matchesTagFilter(path) && (S.isolatedFiles === null || S.isolatedFiles.has(path)));
  }
  return true;
}

function isLit(name: string, near: Set<string> | null): boolean
{
  return opened.length === 0 ? near === null || near.has(name) : wired.has(name);
}

// Colours every closed cube by system, live blast radius, claim vs. reality, and history scrubber,
// and keeps drifted crowns, wiring diff arcs, and the unmapped beacon in step without unnecessary rebuilds.
export function repaintConceptCity(): void
{
  if (cubes.length === 0 && !conceptCityOn()) return;
  tintRelief();
  const near = partners();
  const actualChanged = actualChangedSet(S.VERIFY, S.FILE_CHANGES);
  const isolatedWithoutOpen = opened.length === 0 && hasFilters();
  const insightActive = S.insightLight && S.insightShown;
  const claimMode = S.trace !== null && actualChanged.size > 0;
  const spotlight = !isolatedWithoutOpen && (S.flashes.size > 0 || (insightActive && (S.changesOn || S.history !== null)));

  for (const cube of cubes)
  {
    if (isolatedWithoutOpen && !conceptPasses(cube.name))
    {
      paintCube(cube, materialFor("#6e7681", 0.08, 0.04));
      continue;
    }
    const sys = conceptSystem(cube.name);
    const baseHex = sys !== "" && !relief ? colorForSystem(sys) : OP_COLOR;
    const st = conceptVerifyState(cube.name, actualChanged);
    const hoveredNow = cube.name === hovered;

    if (opened.length > 0)
    {
      const lit = wired.has(cube.name);
      paintCube(cube, lit
        ? materialFor(baseHex, hoveredNow ? 0.95 : 0.8, hoveredNow ? 0.7 : 0.4)
        : materialFor(baseHex, 0.1, 0.12));
      continue;
    }

    if (st.flash > 0)
    {
      paintCube(cube, materialFor("#c8ffd2", 1, 0.95));
      continue;
    }

    if (claimMode)
    {
      if (st.unmentionedCount > 0) paintCube(cube, materialFor("#f85149", 0.96, 0.85));
      else if (st.claimedChanged) paintCube(cube, materialFor("#3fb950", 0.94, 0.75));
      else if (st.claimedMatch) paintCube(cube, materialFor("#5ad1c8", 0.8, 0.45));
      else paintCube(cube, materialFor("#6e7681", 0.14, 0.08));
      continue;
    }

    if (spotlight)
    {
      if (insightActive && S.history !== null)
      {
        paintCube(cube, st.hist > 0
          ? materialFor(baseHex, 0.4 + 0.55 * st.hist, 0.3 + 0.55 * st.hist)
          : materialFor("#6e7681", 0.14, 0.08));
        continue;
      }
      if (insightActive && S.changesOn)
      {
        if (st.newBreakCount > 0) paintCube(cube, materialFor("#f85149", 0.96, 0.85));
        else if (st.changedCount > 0) paintCube(cube, materialFor("#f0883e", 0.94, 0.75));
        else paintCube(cube, materialFor("#6e7681", 0.14, 0.08));
        continue;
      }
      paintCube(cube, materialFor("#6e7681", 0.14, 0.08));
      continue;
    }

    const lit = isLit(cube.name, near);
    if (!lit)
    {
      paintCube(cube, materialFor(baseHex, 0.1, 0.12));
      continue;
    }
    if (st.newBreakCount > 0)
    {
      paintCube(cube, materialFor("#f85149", hoveredNow ? 0.98 : 0.92, hoveredNow ? 0.85 : 0.72));
    }
    else if (st.changedCount > 0)
    {
      paintCube(cube, materialFor("#f0883e", hoveredNow ? 0.96 : 0.9, hoveredNow ? 0.8 : 0.62));
    }
    else
    {
      paintCube(cube, materialFor(baseHex, hoveredNow ? 0.95 : 0.76, hoveredNow ? 0.65 : 0.32));
    }
  }

  rebuildVerifyOverlays();
}

function addVerifyStrand(points: BABYLON.Vector3[], hex: string, radius: number, arrow: boolean): void
{
  if (points.length < 2) return;
  const tube = BABYLON.MeshBuilder.CreateTube("verify-wire", { path: points, radius, tessellation: 6 }, scene);
  tube.material = glowMaterial(hex);
  tube.isPickable = false;
  verifyMeshes.push(tube);

  if (!arrow) return;
  const tip = points[points.length - 1];
  let before = points[points.length - 2];
  for (let i = points.length - 2; i >= 0 && V3.Distance(points[i], tip) < 1e-3; i--) before = points[Math.max(0, i - 1)];
  const dir = tip.subtract(before);
  if (dir.lengthSquared() < 1e-6) return;
  dir.normalize();
  const head = BABYLON.MeshBuilder.CreateCylinder("verify-arrow", { diameterTop: 0, diameterBottom: radius * 6, height: radius * 9, tessellation: 8 }, scene);
  head.material = glowMaterial(hex);
  head.isPickable = false;
  head.position = tip.subtract(dir.scale(radius * 6));
  const rq = new BABYLON.Quaternion();
  head.rotationQuaternion = rq;
  BABYLON.Quaternion.FromUnitVectorsToRef(V3.Up(), dir, rq);
  verifyMeshes.push(head);
}

function cubeOrBeaconTop(path: string): { key: string; point: BABYLON.Vector3 } | null
{
  const cube = conceptCubeFor(path);
  if (cube) return { key: cube.name, point: cube.point };
  if (unmappedBeacon)
  {
    return {
      key: "__unmapped__",
      point: new V3(unmappedBeacon.x, unmappedBeacon.height, unmappedBeacon.z),
    };
  }
  return null;
}

function sampleArch(a: BABYLON.Vector3, b: BABYLON.Vector3, lift: number): BABYLON.Vector3[]
{
  const points: BABYLON.Vector3[] = [];
  for (let i = 0; i <= 18; i++)
  {
    const t = i / 18;
    const p = V3.Lerp(a, b, t);
    p.y += Math.sin(Math.PI * t) * lift;
    points.push(p);
  }
  return points;
}

function selfLoopPoints(top: BABYLON.Vector3): BABYLON.Vector3[]
{
  const pts: BABYLON.Vector3[] = [];
  const r = 1.4;
  const h = 3.0;
  for (let i = 0; i <= 16; i++)
  {
    const t = i / 16;
    const a = t * Math.PI * 2;
    pts.push(new V3(top.x + Math.sin(a) * r, top.y + Math.sin(Math.PI * t) * h, top.z + (1 - Math.cos(a)) * 0.5));
  }
  return pts;
}

function rebuildVerifyOverlays(): void
{
  const active = opened.length === 0 && !hasFilters() && cubes.length > 0;
  const insightOn = S.insightLight && S.insightShown;
  const sig = JSON.stringify({
    active,
    gap: S.layerGap,
    cubes: cubes.length,
    hovered,
    changesOn: insightOn && S.changesOn,
    unplaced: S.VERIFY.unplacedChanged,
    drifted: S.VERIFY.driftedOperations,
    added: S.VERIFY.edgesAdded,
    removed: S.VERIFY.edgesRemoved,
    breaks: S.VERIFY.newBreaks,
  });
  if (sig === lastOverlaySig) return;
  lastOverlaySig = sig;

  clearVerifyOverlays();
  if (!active) return;

  // Drifted / stale amber wireframe crowns on cubes whose files changed after concepts were saved.
  const driftedSet = new Set(S.VERIFY.driftedOperations);
  const crownLines: BABYLON.Vector3[][] = [];
  const crownColors: BABYLON.Color4[][] = [];
  const amber = BABYLON.Color3.FromHexString("#e3b341").toColor4(0.95);
  for (const cube of cubes)
  {
    if (!driftedSet.has(cube.name)) continue;
    const h = CUBE / 2 + 0.22;
    const y = cube.base + cube.height + 0.18;
    crownLines.push([
      new V3(cube.x - h, y, cube.z - h),
      new V3(cube.x + h, y, cube.z - h),
      new V3(cube.x + h, y, cube.z + h),
      new V3(cube.x - h, y, cube.z + h),
      new V3(cube.x - h, y, cube.z - h),
    ]);
    crownColors.push([amber, amber, amber, amber, amber]);
  }
  if (crownLines.length > 0)
  {
    const crownMesh = BABYLON.MeshBuilder.CreateLineSystem("concept:crowns", { lines: crownLines, colors: crownColors, useVertexAlpha: true }, scene);
    crownMesh.isPickable = false;
    verifyMeshes.push(crownMesh);
  }

  // Unmapped edits 3D beacon standing centered in front of the campus when changed files aren't in any concept.
  if (S.VERIFY.unplacedChanged.length > 0)
  {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    for (const z of systemZones)
    {
      minX = Math.min(minX, z.minX);
      maxX = Math.max(maxX, z.maxX);
      minZ = Math.min(minZ, z.minZ);
    }
    for (const c of cubes)
    {
      minX = Math.min(minX, c.x - CUBE / 2);
      maxX = Math.max(maxX, c.x + CUBE / 2);
      minZ = Math.min(minZ, c.z - CUBE / 2);
    }
    const ground = relief ? terrainExtent() : null;
    if (ground) { minX = Math.min(minX, ground.minX); maxX = Math.max(maxX, ground.maxX); minZ = Math.min(minZ, ground.minZ); }
    const bx = Number.isFinite(minX) && Number.isFinite(maxX) ? (minX + maxX) / 2 : 0;
    const bz = (Number.isFinite(minZ) ? minZ : 0) - 4.8;
    const bh = Math.max(1.4, cubeHeight() * 0.95);
    const beacon = BABYLON.MeshBuilder.CreateBox("concept:__unmapped__", { width: 2.6, depth: 2.6, height: bh }, scene);
    beacon.position.set(bx, bh / 2, bz);
    beacon.material = materialFor("#f85149", 0.92, 0.78);
    beacon.isPickable = true;
    beacon.metadata = { unmapped: true };
    unmappedBeacon = { x: bx, z: bz, height: bh, mesh: beacon };
  }

  // Aggregate real structural wiring diff arcs between concept cubes (and unmapped beacon when needed).
  const breakKeys = new Set(S.VERIFY.newBreaks.map(([f, t]) => f + "\u0000" + t));
  const groups = new Map<string, { fromKey: string; toKey: string; fromPt: BABYLON.Vector3; toPt: BABYLON.Vector3; kind: "break" | "add" | "rem"; count: number }>();

  const pushGroup = (fromPath: string, toPath: string, kind: "break" | "add" | "rem"): void =>
  {
    const a = cubeOrBeaconTop(fromPath);
    const b = cubeOrBeaconTop(toPath);
    if (!a || !b) return;
    const key = kind + "\u0000" + a.key + "\u0000" + b.key;
    const existing = groups.get(key);
    if (existing) existing.count++;
    else groups.set(key, { fromKey: a.key, toKey: b.key, fromPt: a.point, toPt: b.point, kind, count: 1 });
  };

  for (const [from, to] of S.VERIFY.edgesAdded)
  {
    pushGroup(from, to, breakKeys.has(from + "\u0000" + to) ? "break" : "add");
  }
  for (const [from, to] of S.VERIFY.edgesRemoved)
  {
    pushGroup(from, to, "rem");
  }

  const dashedLines: BABYLON.Vector3[][] = [];
  const dashedColors: BABYLON.Color4[][] = [];
  const remColor = BABYLON.Color3.FromHexString("#d29922").toColor4(0.82);

  for (const g of groups.values())
  {
    const same = g.fromKey === g.toKey;
    const dist = same ? 3 : V3.Distance(g.fromPt, g.toPt);
    const lift = same ? 3 : g.kind === "break" ? 2.4 + dist * 0.16 : g.kind === "add" ? 1.8 + dist * 0.14 : 1.0 + dist * 0.1;
    const pts = same ? selfLoopPoints(g.fromPt) : sampleArch(g.fromPt, g.toPt, lift);
    const mid = pts[Math.floor(pts.length / 2)]!;
    const focused = (insightOn && S.changesOn) || hovered === g.fromKey || hovered === g.toKey;

    if (g.kind === "break")
    {
      addVerifyStrand(pts, "#f85149", 0.065, true);
      verifyArcLabels.push({
        key: "vb:" + g.fromKey + ":" + g.toKey,
        text: g.count > 1 ? `NEW BREAK ×${g.count}` : "NEW BREAK",
        pos: mid,
        cls: "conceptcube break link",
        priority: 0,
      });
    }
    else if (g.kind === "add")
    {
      addVerifyStrand(pts, "#3fb950", 0.044, true);
      if (focused)
      {
        verifyArcLabels.push({
          key: "va:" + g.fromKey + ":" + g.toKey,
          text: g.count === 1 ? "+1 wire" : `+${g.count} wires`,
          pos: mid,
          cls: "conceptcube add link",
          priority: 1,
        });
      }
    }
    else
    {
      for (let i = 0; i + 1 < pts.length; i += 2)
      {
        dashedLines.push([pts[i]!, pts[i + 1]!]);
        dashedColors.push([remColor, remColor]);
      }
      if (focused)
      {
        verifyArcLabels.push({
          key: "vr:" + g.fromKey + ":" + g.toKey,
          text: g.count === 1 ? "−1 wire" : `−${g.count} wires`,
          pos: mid,
          cls: "conceptcube data link",
          priority: 2,
        });
      }
    }
  }

  if (dashedLines.length > 0)
  {
    const mesh = BABYLON.MeshBuilder.CreateLineSystem("verify:removed", { lines: dashedLines, colors: dashedColors, useVertexAlpha: true }, scene);
    mesh.isPickable = false;
    verifyMeshes.push(mesh);
  }
}

// The hovered concept and every concept it shares a link with, or null when nothing is hovered.
function partners(): Set<string> | null
{
  if (hovered === null) return null;
  const near = new Set<string>([hovered]);
  for (const link of links)
  {
    if (link.from === hovered) near.add(link.to);
    if (link.to === hovered) near.add(link.from);
  }
  return near;
}

// The top centre of a cube, where its links leave from.
function topOf(cube: IConceptCube): BABYLON.Vector3
{
  return new V3(cube.x, cube.base + cube.height, cube.z);
}

// The arc a link follows from one cube's top to another's, bowed upward so it clears the cubes between.
function arc(from: BABYLON.Vector3, to: BABYLON.Vector3): BABYLON.Vector3[]
{
  const lift = 1.5 + V3.Distance(from, to) * 0.15;
  const points: BABYLON.Vector3[] = [];
  for (let i = 0; i <= 16; i++)
  {
    const t = i / 16;
    const point = V3.Lerp(from, to, t);
    point.y += Math.sin(Math.PI * t) * lift;
    points.push(point);
  }
  return points;
}

// Draws every hand-off as a faint arc; the hovered concept's arcs brighten, teal for what it hands on
// and gold for what it takes in. Hidden while a workspace is open.
function drawLinks(): void
{
  if (linkMesh) { linkMesh.dispose(); linkMesh = null; }
  if (opened.length > 0) return;
  const lines: BABYLON.Vector3[][] = [];
  const colors: BABYLON.Color4[][] = [];
  const dimLinks = hasVerifyDiff(S.VERIFY) || (S.insightLight && S.insightShown && (S.changesOn || S.history !== null)) || S.trace !== null || hasFilters();
  for (const link of links)
  {
    const from = cubes.find((cube) => cube.name === link.from), to = cubes.find((cube) => cube.name === link.to);
    if (!from || !to) continue;
    const out = hovered === link.from, into = hovered === link.to;
    const color = out ? new BABYLON.Color4(0.45, 0.9, 0.85, 0.95)
      : into ? new BABYLON.Color4(0.9, 0.72, 0.35, 0.95)
      : new BABYLON.Color4(0.6, 0.7, 0.8, hovered === null ? (dimLinks ? 0.05 : 0.14) : 0.03);
    const points = arc(topOf(from), topOf(to));
    lines.push(points);
    colors.push(points.map(() => color));
  }
  if (lines.length === 0) return;
  linkMesh = BABYLON.MeshBuilder.CreateLineSystem("concept:links", { lines, colors, useVertexAlpha: true }, scene);
  linkMesh.isPickable = false;
}

/** Points the map at one concept or none: its links brighten and name the data they carry. Answers whether it changed. */
export function hoverConcept(name: string | null): boolean
{
  if (name === hovered) return false;
  hovered = name;
  repaintConceptCity();
  drawLinks();
  return true;
}

// Takes the concept cubes and their links down.
export function clearConceptCity(): void
{
  for (const cube of cubes) disposeCube(cube);
  cubes = [];
  relief = null;
  clearTerrain();
  systemZones = [];
  clearPlinths();
  clearVerifyOverlays();
  lastOverlaySig = "";
  if (linkMesh) { linkMesh.dispose(); linkMesh = null; }
  clearRow();
}

// The space the concept cubes, system zones, and unmapped beacon take, so the camera and planes frame them.
export function conceptCityBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  if (cubes.length === 0) return null;
  const ground = relief ? terrainExtent() : null;
  if (ground)
  {
    const reach = Math.max(...cubes.map((cube) => cube.base + cube.height));
    const pad = 7;
    return {
      min: new V3(Math.min(...cubes.map((cube) => cube.x)) - pad, 0, Math.min(...cubes.map((cube) => cube.z)) - pad),
      max: new V3(Math.max(...cubes.map((cube) => cube.x)) + pad, reach, Math.max(...cubes.map((cube) => cube.z)) + pad),
    };
  }
  const half = CUBE / 2;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = 0;
  for (const cube of cubes)
  {
    minX = Math.min(minX, cube.x - half);
    maxX = Math.max(maxX, cube.x + half);
    minZ = Math.min(minZ, cube.z - half);
    maxZ = Math.max(maxZ, cube.z + half);
    maxY = Math.max(maxY, cube.base + cube.height);
  }
  for (const zone of systemZones)
  {
    minX = Math.min(minX, zone.minX);
    maxX = Math.max(maxX, zone.maxX);
    minZ = Math.min(minZ, zone.minZ);
    maxZ = Math.max(maxZ, zone.maxZ);
  }
  if (unmappedBeacon)
  {
    minX = Math.min(minX, unmappedBeacon.x - 1.5);
    maxX = Math.max(maxX, unmappedBeacon.x + 1.5);
    minZ = Math.min(minZ, unmappedBeacon.z - 1.5);
    maxZ = Math.max(maxZ, unmappedBeacon.z + 1.5);
    maxY = Math.max(maxY, unmappedBeacon.height);
  }
  return { min: new V3(minX, 0, minZ), max: new V3(maxX, maxY, maxZ) };
}

/** Whether a screen point sits on the unmapped-edits beacon. */
export function pickUnmappedBeacon(x: number, y: number): boolean
{
  const hit = scene.pick(x, y, (mesh) => (mesh.metadata as { unmapped?: boolean } | null)?.unmapped === true);
  return hit.pickedMesh !== null;
}

/** Emits a pulsing verification ring under the closed concept cube that owns a changed file. */
export function pulseConceptForFile(path: string): void
{
  for (const cube of cubes)
  {
    if (conceptFiles(cube.name).includes(path))
    {
      pulseAt(cube.x, cube.base + 0.04, cube.z, "#3fb950", 2.2);
    }
  }
}

// The concept cube under a screen point, by name, or null. The cubes carry their own name in their
// metadata, so a double-click can step into the workspace the concept stands for.
export function pickConceptCube(x: number, y: number): string | null
{
  const hit = scene.pick(x, y, (mesh) => (mesh.metadata as { concept?: string } | null)?.concept !== undefined);
  const mesh = hit.pickedMesh;
  return mesh ? (mesh.metadata as { concept: string }).concept : null;
}

// Where a concept cube stands, so the camera can frame it before its workspace opens.
export function conceptCubeCenter(name: string): { x: number; y: number; z: number } | null
{
  const cube = cubes.find((candidate) => candidate.name === name);
  return cube ? { x: cube.x, y: cube.base + cube.height / 2, z: cube.z } : null;
}

/** Names the closed concepts a chosen file's wires reach, so their cubes light up. */
export function wireConcepts(names: Set<string>): void
{
  if (names.size === wired.size && [...names].every((name) => wired.has(name))) return;
  wired = names;
  repaintConceptCity();
}

/**
 * Where a wire to a file outside the open rows lands: the top of the closed concept that names it, the
 * first one declared, or null when no drawn cube does.
 */
export function conceptCubeFor(path: string): { name: string; point: BABYLON.Vector3 } | null
{
  for (const name of Object.keys(S.CONCEPTS.operations))
  {
    const cube = cubes.find((candidate) => candidate.name === name);
    if (cube && conceptFiles(name).includes(path)) return { name, point: topOf(cube) };
  }
  return null;
}

/* ------------------------------------------------- the opened row ---- */

// Puts away the opened row's data tiles, reuse lines, and marks.
function clearRow(): void
{
  for (const mesh of rowMeshes) mesh.dispose();
  rowMeshes = [];
  rowMarks = [];
}

/** One station on an open concept's row: its heading, the files it holds first, its data, and the files it reuses. */
interface IStation { key: string; heading: string; files: string[]; data: string[]; cls: string; reused: string[]; first?: number }

/** One open concept's row: its stations, its width, and where it stands in its drawer. */
interface IRow { name: string; cubeX: number; cubeZ: number; base: number; mark: number; stations: IStation[]; width: number; left: number; z: number }

/**
 * Plans each named concept's row in the order it runs: first the data it reads, then one station per step
 * holding the files that step names first, then any files no step names, then the data it writes. A file
 * stands once, at the first station that names it, in the first concept named; a later station that uses
 * it again reaches back to it. A step that brings no new file shares the station before it, headed with
 * both numbers ("1–3"), so a concept whose steps run in one file is not left with bare numbers.
 *
 * Each row is pulled out of the grid like a drawer, to a clear line of its own in front of the cubes (on
 * the side the camera starts on), at its own layer's height. The lines step outward from the grid,
 * highest layer nearest, so a lower one sits closer to the camera and never hides a higher one.
 */
function layoutRows(names: readonly string[]): IRow[]
{
  const spots = grid();
  const placed = new Set<string>();
  const rows: IRow[] = [];
  for (const name of names)
  {
    const operation = S.CONCEPTS.operations[name];
    const spot = spots.get(name);
    if (!operation || !spot) continue;
    const stations: IStation[] = [];
    const station = (key: string, heading: string, cls: string, paths: readonly string[], data: readonly string[] = []): void =>
    {
      const fresh = paths.filter((path) => !placed.has(path));
      for (const path of fresh) placed.add(path);
      stations.push({ key: name + ":" + key, heading, files: fresh, data: [...data], cls, reused: paths.filter((path) => !fresh.includes(path)) });
    };
    if ((operation.reads ?? []).length > 0) station("in", "Reads", "station in", [], operation.reads);
    const named = new Set<string>();
    (operation.steps ?? []).forEach((step, index) =>
    {
      const paths = [...new Set(step.files ?? [])];
      for (const path of paths) named.add(path);
      const last = stations[stations.length - 1];
      if (last?.first !== undefined && paths.every((path) => placed.has(path)))
      {
        // Nothing new: this step joins the station before it, whose heading now spans both.
        last.heading = last.first + "\u2013" + (index + 1);
        for (const path of paths) if (!last.files.includes(path) && !last.reused.includes(path)) last.reused.push(path);
        return;
      }
      station("step" + index, String(index + 1), "station", paths);
      stations[stations.length - 1].first = index + 1;
    });
    const loose = conceptFiles(name).filter((path) => !named.has(path));
    if (loose.length > 0) station("loose", "Not in a step", "station loose", loose);
    if ((operation.writes ?? []).length > 0) station("out", "Writes", "station out", [], operation.writes);
    const width = stations.reduce((sum, item) => sum + columnsOf(item) * CELL, 0) + Math.max(0, stations.length - 1) * STATION_GAP;
    rows.push({ name, cubeX: spot.x, cubeZ: spot.z, base: relief ? 0 : spot.base, mark: relief ? spot.base - RING_LIFT + 0.12 : spot.base, stations, width, left: 0, z: 0 });
  }

  // The grid's front edge, and the shelves in front of it: one line per open concept, so no two rows
  // ever share one. The highest layer's line is nearest the grid; on one layer, the cube that stood
  // further left goes first. Each row is centred on where its cube stood.
  let front = Infinity;
  for (const spot of spots.values()) front = Math.min(front, spot.z - CUBE / 2);
  const ground = relief ? terrainExtent() : null;
  if (ground) front = ground.minZ;
  [...rows].sort((a, b) => b.base - a.base || a.cubeX - b.cubeX).forEach((row, index) =>
  {
    row.z = front - DRAWER_GAP - SHELF_DEPTH / 2 - index * SHELF_DEPTH;
    row.left = row.cubeX - row.width / 2;
  });
  return rows;
}

/** The middle of a concept's drawer, were these concepts open, so the camera can glide to it. */
export function drawerCentre(name: string, names: readonly string[]): BABYLON.Vector3 | null
{
  const row = layoutRows(names).find((candidate) => candidate.name === name);
  return row ? new V3(row.left + row.width / 2, row.base, row.z) : null;
}

/** The width of a concept's drawer row, were these concepts open. */
export function drawerSpan(name: string, names: readonly string[]): number | null
{
  const row = layoutRows(names).find((candidate) => candidate.name === name);
  return row ? row.width : null;
}

/**
 * Draws the open concepts' drawers (see layoutRows) and answers each file's spot: the data tiles, the
 * station headings, each row's name, the lines from a reusing station, and a faint outline where each
 * open concept's cube stood.
 */
export function conceptRows(): IRowSpot[]
{
  clearRow();
  const rows = layoutRows(opened);
  const result: IRowSpot[] = [];
  const spotOf = new Map<string, IRowSpot>();
  const reuse: { from: BABYLON.Vector3; path: string }[] = [];
  for (const row of rows)
  {
    const floor = row.base + 0.06;
    let left = row.left;
    if (relief)
    {
      const slab = BABYLON.MeshBuilder.CreateBox("row-pad:" + row.name, { width: row.width + 3, height: 0.1, depth: SHELF_DEPTH - 0.8 }, scene);
      slab.position.set(row.left + row.width / 2, row.base - 0.02, row.z);
      slab.material = materialFor("#101820", 0.92, 0.1);
      slab.isPickable = false;
      rowMeshes.push(slab);
    }
    for (const station of row.stations)
    {
      const columns = columnsOf(station);
      const items = [...station.data.map((data) => ({ data })), ...station.files.map((path) => ({ path }))];
      const deep = Math.min(STATION_DEPTH, Math.max(1, items.length));
      const top = row.z - (deep * CELL) / 2;
      items.forEach((item, index) =>
      {
        const x = left + (Math.floor(index / STATION_DEPTH) + 0.5) * CELL;
        const z = top + ((index % STATION_DEPTH) + 0.5) * CELL;
        if ("path" in item)
        {
          const spot = { path: item.path, x, z, y: floor, side: BOX };
          result.push(spot);
          spotOf.set(item.path, spot);
          return;
        }
        // A piece of data is a flat gold tile, named, rather than its files.
        const tile = BABYLON.MeshBuilder.CreateBox("row-data:" + item.data, { width: BOX, height: 0.18, depth: BOX }, scene);
        tile.position.set(x, floor + 0.09, z);
        tile.material = materialFor(DATA_COLOR, 0.85, 0.35);
        tile.isPickable = false;
        rowMeshes.push(tile);
        rowMarks.push({ key: "rd:" + station.key + ":" + item.data, text: item.data, pos: new V3(x, floor + 0.3, z), cls: "conceptcube data" });
      });
      const centre = new V3(left + (columns * CELL) / 2, floor, top - 0.5);
      rowMarks.push({ key: "rs:" + station.key, text: station.heading, pos: centre.clone(), cls: station.cls });
      for (const path of station.reused) reuse.push({ from: centre, path });
      left += columns * CELL + STATION_GAP;
    }
    // Each row is named at its start, so several open at once can be told apart.
    rowMarks.push({ key: "rn:" + row.name, text: row.name, pos: new V3(row.left, floor + 0.2, row.z + (STATION_DEPTH * CELL) / 2 + 0.6), cls: "conceptcube op" });
  }

  // A station that uses a file again reaches back to where it first stands, in its own row or another.
  const lines: BABYLON.Vector3[][] = [];
  for (const { from, path } of reuse)
  {
    const spot = spotOf.get(path);
    if (spot) lines.push([from, new V3(spot.x, spot.y, spot.z)]);
  }
  if (lines.length > 0)
  {
    const mesh = BABYLON.MeshBuilder.CreateLineSystem("row-reuse", { lines }, scene);
    mesh.color = new BABYLON.Color3(0.55, 0.62, 0.72);
    mesh.alpha = 0.45;
    mesh.isPickable = false;
    rowMeshes.push(mesh);
  }

  // Where each open concept's cube stood, a faint outline on its plane, so the drawer's origin shows.
  const outlines = rows.map((row) =>
  {
    const half = CUBE / 2, y = row.mark + 0.03;
    return [new V3(row.cubeX - half, y, row.cubeZ - half), new V3(row.cubeX + half, y, row.cubeZ - half),
      new V3(row.cubeX + half, y, row.cubeZ + half), new V3(row.cubeX - half, y, row.cubeZ + half), new V3(row.cubeX - half, y, row.cubeZ - half)];
  });
  if (outlines.length > 0)
  {
    const mesh = BABYLON.MeshBuilder.CreateLineSystem("row-origin", { lines: outlines }, scene);
    mesh.color = BABYLON.Color3.FromHexString(OP_COLOR);
    mesh.alpha = 0.5;
    mesh.isPickable = false;
    rowMeshes.push(mesh);
  }
  return result;
}

// How many columns a station needs to keep at most STATION_DEPTH items deep.
function columnsOf(station: IStation): number
{
  return Math.max(1, Math.ceil((station.files.length + station.data.length) / STATION_DEPTH));
}

/* --------------------------------------------------- opening a concept ---- */

// The opening has two beats, like a file cube's: the cube shrinks down, then the files rise along
// its row (driven by the frame loop below and the files' own build-in).
let sink: { name: string; t: number } | null = null;
const SINK_TIME = 0.45, FILE_WAIT = 0.2;

function smooth(k: number): number
{
  return k * k * (3 - 2 * k);
}

// Starts the tapped cube shrinking toward its base.
export function sinkConcept(name: string): void
{
  sink = { name, t: 0 };
}

/** How long the files wait before rising, on top of their own staggered build-in. */
export const conceptFileWait = FILE_WAIT;

// Advances the opening one frame. Returns "build" the moment the cube has shrunk, so the caller can
// draw the workspace then.
export function stepConceptOpen(seconds: number): "build" | null
{
  if (sink === null) return null;
  sink.t += seconds;
  const k = Math.min(1, sink.t / SINK_TIME);
  const s = 1 - 0.97 * smooth(k);
  const cube = cubes.find((candidate) => candidate.name === sink!.name);
  if (cube)
  {
    squash(cube, s);
  }
  if (k >= 1) { sink = null; return "build"; }
  return null;
}

/* --------------------------------------------------- closing a concept ---- */

// The reverse of the opening: the closing concepts' files retract, then their cubes grow back up.
// Driven by the frame loop, which redraws the map at the moment the cubes should rise.
let close: { names: string[]; t: number; phase: number } | null = null;
const RETRACT_TIME = 0.35, RISE_TIME = 0.4;

// Starts closing one open concept, or every one when given null. Answers whether it began; with
// nothing open to reverse, the caller can just clear its isolation at once.
export function startConceptClose(name: string | null): boolean
{
  const names = name === null ? [...opened] : opened.filter((candidate) => candidate === name);
  if (names.length === 0 || close !== null) return false;
  close = { names, t: 0, phase: 0 };
  // Told to shrink, the frame loop glides the files only the closing concepts name down to a point.
  const kept = new Set(opened.filter((candidate) => !names.includes(candidate)).flatMap(conceptFiles));
  for (const rec of S.fileRecords.values()) if (!kept.has(rec.path)) rec.targetSize.set(0.001, 0.001, 0.001);
  return true;
}

// Advances the closing one frame. Returns "rebuild" the moment the map should be drawn again with the
// cubes rising from their bases, and "done" once they are back to full height.
export function stepConceptClose(seconds: number): "rebuild" | "done" | null
{
  if (close === null) return null;
  close.t += seconds;
  if (close.phase === 0)
  {
    // First beat: the files retract on their own; this just waits for them.
    if (close.t < RETRACT_TIME) return null;
    const names = close.names;
    rising = new Set(names);
    opened = opened.filter((candidate) => !names.includes(candidate));
    close.phase = 1;
    close.t = 0;
    return "rebuild";
  }
  // Second beat: the cubes grow back up, drawn small by the rebuild.
  const k = Math.min(1, close.t / RISE_TIME);
  const s = 0.03 + 0.97 * smooth(k);
  for (const cube of cubes)
  {
    if (!rising.has(cube.name)) continue;
    squash(cube, s);
  }
  if (k >= 1) { rising = new Set(); close = null; return "done"; }
  return null;
}

// The files a concept names: an operation's own files and the files of its steps, or a data entry's.
export function conceptFiles(name: string): string[]
{
  const operation = S.CONCEPTS.operations[name];
  if (operation)
  {
    const files = [...(operation.files ?? []), ...(operation.steps ?? []).flatMap((step) => step.files ?? [])];
    return [...new Set(files)];
  }
  return [...(S.CONCEPTS.data[name]?.files ?? [])];
}

// The names on the concepts map: each cube's, its verification badge, system plinths, wiring diffs,
// and the open rows' names, station headings, and data.
export function conceptCityLabels(): { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[]
{
  const near = partners();
  const actualChanged = actualChangedSet(S.VERIFY, S.FILE_CHANGES);
  const labels: { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[] = [];

  for (const cube of cubes)
  {
    const st = conceptVerifyState(cube.name, actualChanged);
    const parts: string[] = [];
    if (st.unmentionedCount > 0) parts.push(`${st.unmentionedCount} unmentioned`);
    else if (st.changedCount > 0) parts.push(`${st.changedCount} chg`);
    if (st.newBreakCount > 0) parts.push(st.newBreakCount === 1 ? "1 break" : `${st.newBreakCount} breaks`);
    if (st.orphanCount > 0) parts.push(`${st.orphanCount} orphan`);
    if (st.drifted) parts.push("stale");
    const statusCls = st.unmentionedCount > 0 || st.newBreakCount > 0 ? " verify-bad"
      : st.changedCount > 0 ? " verify-warn"
      : st.claimedChanged ? " verify-ok"
      : st.drifted ? " verify-stale"
      : "";
    const lit = isLit(cube.name, near);
    const alertPriority = st.unmentionedCount > 0 || st.newBreakCount > 0 || st.changedCount > 0 || st.claimedMatch || st.drifted;
    labels.push({
      key: "c:" + cube.name,
      text: cube.name,
      pos: new V3(cube.x, cube.base + cube.height + 0.4, cube.z),
      cls: "conceptcube op" + statusCls + (relief ? " relief" : ""),
      caption: parts.join(" · "),
      priority: cube.name === hovered || wired.has(cube.name) || st.unmentionedCount > 0 || st.newBreakCount > 0 ? 0
        : alertPriority || near?.has(cube.name) ? 1 : 3,
      color: "",
      opacity: !lit || (opened.length === 0 && !conceptPasses(cube.name)) ? 0.2 : (S.trace !== null && actualChanged.size > 0 && !st.claimedMatch && st.unmentionedCount === 0) ? 0.3 : 1,
    });
  }

  if (opened.length === 0)
  {
    for (const zone of systemZones)
    {
      const hex = zone.system === "" ? "#6e7681" : colorForSystem(zone.system);
      const cx = (zone.minX + zone.maxX) / 2, cz = (zone.minZ + zone.maxZ) / 2;
      labels.push({
        key: "sys:" + zone.system,
        text: zone.system === "" ? "SHARED / UNASSIGNED" : relief ? zone.system : zone.system.toUpperCase(),
        pos: relief ? new V3(cx, terrainHeight(cx, cz) + 0.5, cz) : new V3(cx, -0.25, zone.minZ - 0.65),
        cls: relief ? "conceptcube sys relief" : "conceptcube sys",
        caption: "",
        priority: relief ? 4 : 1,
        color: hex,
        opacity: relief ? 0.8 : 0.92,
      });
    }
    if (unmappedBeacon)
    {
      const n = S.VERIFY.unplacedChanged.length;
      labels.push({
        key: "c:__unmapped__",
        text: "Unmapped edits",
        pos: new V3(unmappedBeacon.x, unmappedBeacon.height + 0.4, unmappedBeacon.z),
        cls: "conceptcube op verify-bad",
        caption: n === 1 ? "1 file outside concepts" : `${n} files outside concepts`,
        priority: 0,
        color: "",
        opacity: 1,
      });
    }
    for (const arcLabel of verifyArcLabels)
    {
      labels.push({
        key: arcLabel.key,
        text: arcLabel.text,
        pos: arcLabel.pos,
        cls: arcLabel.cls,
        caption: "",
        priority: arcLabel.priority,
        color: "",
        opacity: 1,
      });
    }
  }

  if (hovered !== null && opened.length === 0)
  {
    // Each data name is said once per direction, at the hovered cube where its arcs meet, so four writers
    // of one file read as one "← Architecture file", not four copies.
    const said = new Set<string>();
    for (const link of links)
    {
      if (link.from !== hovered && link.to !== hovered) continue;
      const from = cubes.find((cube) => cube.name === link.from), to = cubes.find((cube) => cube.name === link.to);
      if (!from || !to) continue;
      const out = link.from === hovered;
      const fresh = link.data.filter((name) => !said.has((out ? ">" : "<") + name));
      if (fresh.length === 0) continue;
      for (const name of fresh) said.add((out ? ">" : "<") + name);
      const points = arc(topOf(from), topOf(to));
      labels.push({ key: "l:" + hovered + (out ? ":>" : ":<") + fresh.join(","), text: (out ? "\u2192 " : "\u2190 ") + fresh.join(", "),
        pos: out ? points[3]! : points[points.length - 4]!, cls: "conceptcube data link", caption: "", priority: 2, color: "", opacity: 1 });
    }
  }
  for (const mark of rowMarks) labels.push({ key: mark.key, text: mark.text, pos: mark.pos, cls: mark.cls, caption: "", priority: 1, color: "", opacity: 1 });
  return labels;
}
