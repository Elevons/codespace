import { S, V3, scene, materialFor } from "./state.js";

/**
 * The concepts city: one cube per concept (an operation), standing on the layer it belongs to, so the
 * map at rest shows the design as a stack. Faint links join a concept that writes data to each concept
 * that reads it. Opening a concept lays its files out in the order it runs: the data it reads, then
 * each step's files, then the data it writes.
 */

interface IConceptCube
{
  name: string;
  x: number;
  z: number;
  base: number;
  height: number;
  mesh: BABYLON.Mesh;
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

let cubes: IConceptCube[] = [];
let links: IConceptLink[] = [];
let linkMesh: BABYLON.Mesh | null = null;
// The meshes the opened row draws besides its files: data tiles and the lines from a reusing step.
let rowMeshes: BABYLON.Mesh[] = [];
let rowMarks: IRowMark[] = [];
// The concept the pointer is on, so its links and the data they carry can be named.
let hovered: string | null = null;
// Where cubes have been dragged to, by concept name, kept for this page so a redraw leaves them put.
const dragged = new Map<string, { x: number; z: number }>();
// The concept whose workspace is open, so its cube is left out and its row is laid out where it stood.
let opened: string | null = null;
let openedScope: { cx: number; cz: number; base: number } | null = null;
// The concept whose cube is growing back up as the map closes its workspace.
let rising: string | null = null;

const CUBE = 4;
const GAP = 3;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#d1a24a";
// The opened row: each file's cell, the box inside it, the most files a station stacks deep, and the
// space between stations.
const CELL = 1.6, BOX = 1.15, STATION_DEPTH = 4, STATION_GAP = 1.2;

/** Names the concept whose workspace is open, or null when none is, keeping where its cube stood. */
export function setOpenedConcept(name: string | null): void
{
  opened = name;
  const cube = name === null ? undefined : cubes.find((candidate) => candidate.name === name);
  openedScope = cube ? { cx: cube.x, cz: cube.z, base: cube.base } : null;
}

/** The concept whose workspace is open, or null. */
export function openedConcept(): string | null
{
  return opened;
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

// Lays out one cube per concept in a grid centred on the origin, ordered by layer so each layer's
// concepts sit together, each raised to its own layer's plane.
export function placeConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  // Back on the campus, the last opened row's tiles and headings go with it.
  if (opened === null) clearRow();
  links = collectLinks();
  const layers = conceptLayers();
  const rank = (name: string): number => { const layer = conceptLayer(name); return layer === undefined ? -1 : layers.indexOf(layer); };
  const names = Object.keys(S.CONCEPTS.operations).map((name, order) => ({ name, order, rank: rank(name) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  if (names.length === 0) { drawLinks(); return; }
  const cols = Math.ceil(Math.sqrt(names.length));
  const rows = Math.ceil(names.length / cols);
  const spanX = cols * (CUBE + GAP);
  const spanZ = rows * (CUBE + GAP);
  const height = cubeHeight();
  names.forEach((entry, i) =>
  {
    // The open concept's cube is not drawn: it sank away when it opened. A cube that is rising back
    // up is drawn from its base, so the closing can grow it in.
    if (entry.name === opened) return;
    const col = i % cols, row = Math.floor(i / cols);
    // A cube dragged somewhere stays there; the rest keep their spot in the grid.
    const spot = dragged.get(entry.name);
    const x = spot ? spot.x : -spanX / 2 + col * (CUBE + GAP) + CUBE / 2;
    const z = spot ? spot.z : -spanZ / 2 + row * (CUBE + GAP) + CUBE / 2;
    const base = Math.max(0, entry.rank) * S.layerGap;
    const start = entry.name === rising ? 0.03 : 1;
    const mesh = BABYLON.MeshBuilder.CreateBox("concept:" + entry.name, { width: CUBE, depth: CUBE, height }, scene);
    mesh.scaling.set(1, start, 1);
    mesh.position.set(x, base + height * start / 2, z);
    mesh.isPickable = true;
    mesh.metadata = { concept: entry.name };
    cubes.push({ name: entry.name, x, z, base, height, mesh });
  });
  paint();
  drawLinks();
}

// Colours the cubes: while a concept's workspace is open the others fade back, so they never stand in
// front of it; at rest the hovered concept and the ones it hands work to or from stay bright.
function paint(): void
{
  const near = partners();
  for (const cube of cubes)
  {
    const lit = opened === null && (near === null || near.has(cube.name));
    cube.mesh.material = lit ? materialFor(OP_COLOR, cube.name === hovered ? 0.95 : 0.8, cube.name === hovered ? 0.7 : 0.4) : materialFor(OP_COLOR, 0.1, 0.12);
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
  if (opened !== null) return;
  const lines: BABYLON.Vector3[][] = [];
  const colors: BABYLON.Color4[][] = [];
  for (const link of links)
  {
    const from = cubes.find((cube) => cube.name === link.from), to = cubes.find((cube) => cube.name === link.to);
    if (!from || !to) continue;
    const out = hovered === link.from, into = hovered === link.to;
    const color = out ? new BABYLON.Color4(0.45, 0.9, 0.85, 0.95)
      : into ? new BABYLON.Color4(0.9, 0.72, 0.35, 0.95)
      : new BABYLON.Color4(0.6, 0.7, 0.8, hovered === null ? 0.16 : 0.04);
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
  paint();
  drawLinks();
  return true;
}

// Moves a concept cube across its plane to a new centre, and remembers it there for later redraws.
export function moveConceptCube(name: string, x: number, z: number): void
{
  dragged.set(name, { x, z });
  const cube = cubes.find((candidate) => candidate.name === name);
  if (!cube) return;
  cube.x = x;
  cube.z = z;
  cube.mesh.position.x = x;
  cube.mesh.position.z = z;
  drawLinks();
}

// Takes the concept cubes and their links down.
export function clearConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  if (linkMesh) { linkMesh.dispose(); linkMesh = null; }
  clearRow();
}

// The space the concept cubes take, so the camera, the ground grid, and the layer planes can frame them.
export function conceptCityBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  if (cubes.length === 0) return null;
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
  return { min: new V3(minX, 0, minZ), max: new V3(maxX, maxY, maxZ) };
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

// Where the open concept's cube stood, so its row is laid out there, or null when none is open.
export function openedFootprint(): { cx: number; cz: number; base: number } | null
{
  return openedScope;
}

/* ------------------------------------------------- the opened row ---- */

// Puts away the opened row's data tiles, reuse lines, and marks.
function clearRow(): void
{
  for (const mesh of rowMeshes) mesh.dispose();
  rowMeshes = [];
  rowMarks = [];
}

/**
 * Lays the open concept's files out in the order it runs, along a row where its cube stood: first the
 * data it reads, then one station per step holding the files that step names first, then any files no
 * step names, then the data it writes. A file a later step uses again stays at its first station, and a
 * faint line runs to it from the later one. Answers each file's spot; draws the data and the lines.
 */
export function conceptRow(name: string): IRowSpot[]
{
  clearRow();
  const operation = S.CONCEPTS.operations[name];
  const scope = openedScope;
  if (!operation || !scope) return [];
  type Station = { key: string; heading: string; files: string[]; data: string[]; cls: string };
  const stations: Station[] = [];
  if ((operation.reads ?? []).length > 0) stations.push({ key: "in", heading: "Reads", files: [], data: operation.reads, cls: "station in" });
  const placed = new Set<string>();
  const reused: { station: number; path: string }[] = [];
  (operation.steps ?? []).forEach((step, index) =>
  {
    const fresh: string[] = [];
    for (const path of step.files ?? [])
    {
      if (placed.has(path)) { reused.push({ station: stations.length, path }); continue; }
      placed.add(path);
      fresh.push(path);
    }
    stations.push({ key: "step" + index, heading: String(index + 1), files: fresh, data: [], cls: "station" });
  });
  const loose = conceptFiles(name).filter((path) => !placed.has(path));
  if (loose.length > 0) stations.push({ key: "loose", heading: "Not in a step", files: loose, data: [], cls: "station loose" });
  if ((operation.writes ?? []).length > 0) stations.push({ key: "out", heading: "Writes", files: [], data: operation.writes, cls: "station out" });

  // Each station is as many columns as it needs to keep at most STATION_DEPTH items deep.
  const columnsOf = (station: Station): number => Math.max(1, Math.ceil((station.files.length + station.data.length) / STATION_DEPTH));
  const width = stations.reduce((sum, station) => sum + columnsOf(station) * CELL, 0) + Math.max(0, stations.length - 1) * STATION_GAP;
  const floor = scope.base + 0.06;
  const spots: IRowSpot[] = [];
  const centres: BABYLON.Vector3[] = [];
  const spotOf = new Map<string, IRowSpot>();
  let left = scope.cx - width / 2;
  stations.forEach((station) =>
  {
    const columns = columnsOf(station);
    const items = [...station.data.map((data) => ({ data })), ...station.files.map((path) => ({ path }))];
    const deep = Math.min(STATION_DEPTH, Math.max(1, items.length));
    const top = scope.cz - (deep * CELL) / 2;
    items.forEach((item, index) =>
    {
      const x = left + (Math.floor(index / STATION_DEPTH) + 0.5) * CELL;
      const z = top + ((index % STATION_DEPTH) + 0.5) * CELL;
      if ("path" in item)
      {
        const spot = { path: item.path, x, z, y: floor, side: BOX };
        spots.push(spot);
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
    centres.push(centre);
    rowMarks.push({ key: "rs:" + station.key, text: station.heading, pos: centre.clone(), cls: station.cls });
    left += columns * CELL + STATION_GAP;
  });

  // A step that uses a file again reaches back to where it first stands.
  const lines: BABYLON.Vector3[][] = [];
  for (const { station, path } of reused)
  {
    const spot = spotOf.get(path), from = centres[station];
    if (spot && from) lines.push([from, new V3(spot.x, floor, spot.z)]);
  }
  if (lines.length > 0)
  {
    const mesh = BABYLON.MeshBuilder.CreateLineSystem("row-reuse", { lines }, scene);
    mesh.color = new BABYLON.Color3(0.55, 0.62, 0.72);
    mesh.alpha = 0.45;
    mesh.isPickable = false;
    rowMeshes.push(mesh);
  }
  return spots;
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
    // Squash it straight down, its base staying put, the way a file cube opens.
    cube.mesh.scaling.set(1, s, 1);
    cube.mesh.position.y = cube.base + cube.height * s / 2;
  }
  if (k >= 1) { sink = null; return "build"; }
  return null;
}

/* --------------------------------------------------- closing a concept ---- */

// The reverse of the opening: the files retract, then the cube grows back up. Driven by the frame
// loop, which redraws the campus at the moment the cube should rise.
let close: { name: string; t: number; phase: number } | null = null;
const RETRACT_TIME = 0.35, RISE_TIME = 0.4;

// Starts the closing, on the concept whose workspace is open. Answers whether it began; a map with no
// open concept has nothing to reverse, so the caller can just clear its isolation at once.
export function startConceptClose(): boolean
{
  if (opened === null || close !== null) return false;
  close = { name: opened, t: 0, phase: 0 };
  // Told to shrink, the frame loop glides every file down to a point.
  for (const rec of S.fileRecords.values()) rec.targetSize.set(0.001, 0.001, 0.001);
  return true;
}

// Advances the closing one frame. Returns "rebuild" the moment the campus should be drawn again with
// the cube rising from its base, and "done" once that cube is back to full height.
export function stepConceptClose(seconds: number): "rebuild" | "done" | null
{
  if (close === null) return null;
  close.t += seconds;
  if (close.phase === 0)
  {
    // First beat: the files retract on their own; this just waits for them.
    if (close.t < RETRACT_TIME) return null;
    rising = close.name;
    opened = null;
    openedScope = null;
    close.phase = 1;
    close.t = 0;
    return "rebuild";
  }
  // Second beat: the cube grows back up, drawn small by the rebuild.
  const k = Math.min(1, close.t / RISE_TIME);
  const s = 0.03 + 0.97 * smooth(k);
  const cube = cubes.find((candidate) => candidate.name === close!.name);
  if (cube)
  {
    cube.mesh.scaling.set(1, s, 1);
    cube.mesh.position.y = cube.base + cube.height * s / 2;
  }
  if (k >= 1) { rising = null; close = null; return "done"; }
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

// The names on the concepts map: each cube's, the data on the hovered concept's links, and the opened
// row's station headings and data.
export function conceptCityLabels(): { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[]
{
  const near = partners();
  const labels = cubes.map((cube) => ({
    key: "c:" + cube.name,
    text: cube.name,
    pos: new V3(cube.x, cube.base + cube.height + 0.4, cube.z),
    cls: "conceptcube op",
    caption: "",
    priority: cube.name === hovered ? 0 : near?.has(cube.name) ? 1 : 3,
    color: "",
    opacity: opened === null && (near === null || near.has(cube.name)) ? 1 : 0.35,
  }));
  if (hovered !== null && opened === null)
  {
    for (const link of links)
    {
      if (link.from !== hovered && link.to !== hovered) continue;
      const from = cubes.find((cube) => cube.name === link.from), to = cubes.find((cube) => cube.name === link.to);
      if (!from || !to) continue;
      const points = arc(topOf(from), topOf(to));
      labels.push({ key: "l:" + link.from + ":" + link.to, text: link.data.join(", "), pos: points[8]!, cls: "conceptcube data link",
        caption: "", priority: 2, color: "", opacity: 1 });
    }
  }
  for (const mark of rowMarks) labels.push({ key: mark.key, text: mark.text, pos: mark.pos, cls: mark.cls, caption: "", priority: 1, color: "", opacity: 1 });
  return labels;
}
