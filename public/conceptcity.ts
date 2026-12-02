import { S, V3, scene, materialFor } from "./state.js";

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
// The concepts whose workspaces are open, in the order they were opened: their cubes are left out and
// each one's row is laid out where its cube stood.
let opened: string[] = [];
// The concepts whose cubes are growing back up as the map closes their workspaces.
let rising = new Set<string>();
// The closed concepts a chosen file's wires reach, so their cubes stand out while the rest are faded.
let wired = new Set<string>();

const CUBE = 4;
const GAP = 3;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#d1a24a";
// The opened row: each file's cell, the box inside it, the most files a station stacks deep, and the
// space between stations.
const CELL = 1.6, BOX = 1.15, STATION_DEPTH = 4, STATION_GAP = 1.2;
// The space between two open rows set side by side, between the grid and the first shelf, and from one
// shelf to the next (a station four files deep, its heading in front, and the row's name behind).
const ROW_GAP = 3, DRAWER_GAP = 2.5, SHELF_DEPTH = STATION_DEPTH * CELL + 3;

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

// Where each concept's cube stands: a grid centred on the origin, ordered by layer so each layer's
// concepts sit together, each raised to its own layer's plane. It does not depend on what is open, so
// a cube always comes back to the spot its row was laid out on.
function grid(): Map<string, { x: number; z: number; base: number }>
{
  const layers = conceptLayers();
  const rank = (name: string): number => { const layer = conceptLayer(name); return layer === undefined ? -1 : layers.indexOf(layer); };
  const names = Object.keys(S.CONCEPTS.operations).map((name, order) => ({ name, order, rank: rank(name) }))
    .sort((a, b) => a.rank - b.rank || a.order - b.order);
  const cols = Math.max(1, Math.ceil(Math.sqrt(names.length)));
  const rows = Math.ceil(names.length / cols);
  const spanX = cols * (CUBE + GAP);
  const spanZ = rows * (CUBE + GAP);
  const spots = new Map<string, { x: number; z: number; base: number }>();
  names.forEach((entry, i) =>
  {
    const col = i % cols, row = Math.floor(i / cols);
    spots.set(entry.name, {
      x: -spanX / 2 + col * (CUBE + GAP) + CUBE / 2,
      z: -spanZ / 2 + row * (CUBE + GAP) + CUBE / 2,
      base: Math.max(0, entry.rank) * S.layerGap,
    });
  });
  return spots;
}

// Draws one cube per closed concept on its grid spot.
export function placeConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  // Back on the campus, the last opened rows' tiles and headings go with them.
  if (opened.length === 0) clearRow();
  links = collectLinks();
  const height = cubeHeight();
  for (const [name, spot] of grid())
  {
    // An open concept's cube is not drawn: it sank away when it opened. A cube that is rising back
    // up is drawn from its base, so the closing can grow it in.
    if (opened.includes(name)) continue;
    const start = rising.has(name) ? 0.03 : 1;
    const mesh = BABYLON.MeshBuilder.CreateBox("concept:" + name, { width: CUBE, depth: CUBE, height }, scene);
    mesh.scaling.set(1, start, 1);
    mesh.position.set(spot.x, spot.base + height * start / 2, spot.z);
    mesh.isPickable = true;
    mesh.metadata = { concept: name };
    cubes.push({ name, x: spot.x, z: spot.z, base: spot.base, height, mesh });
  }
  paint();
  drawLinks();
}

// Whether a cube is drawn bright: at rest, unless something else is hovered; while workspaces are open,
// only when a chosen file's wires reach it.
function isLit(name: string, near: Set<string> | null): boolean
{
  return opened.length === 0 ? near === null || near.has(name) : wired.has(name);
}

// Colours the cubes: while a workspace is open the others fade back, so they never stand in front of
// it, except the ones its chosen file's wires reach; at rest the hovered concept and the ones it hands
// work to or from stay bright.
function paint(): void
{
  const near = partners();
  for (const cube of cubes)
  {
    const lit = isLit(cube.name, near);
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
  if (opened.length > 0) return;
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

/** Names the closed concepts a chosen file's wires reach, so their cubes light up. */
export function wireConcepts(names: Set<string>): void
{
  if (names.size === wired.size && [...names].every((name) => wired.has(name))) return;
  wired = names;
  paint();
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
interface IRow { name: string; cubeX: number; cubeZ: number; base: number; stations: IStation[]; width: number; left: number; z: number }

/**
 * Plans each named concept's row in the order it runs: first the data it reads, then one station per step
 * holding the files that step names first, then any files no step names, then the data it writes. A file
 * stands once, at the first station that names it, in the first concept named; a later station that uses
 * it again reaches back to it. A step that brings no new file shares the station before it, headed with
 * both numbers ("1–3"), so a concept whose steps run in one file is not left with bare numbers.
 *
 * Each row is pulled out of the grid like a drawer, to a clear shelf in front of the cubes (on the side
 * the camera starts on), at its own layer's height. Concepts on one layer share a shelf, side by side in
 * the order their cubes stood; the shelves step outward from the grid, highest layer nearest, so a
 * lower shelf sits closer to the camera and never hides a higher one.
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
    rows.push({ name, cubeX: spot.x, cubeZ: spot.z, base: spot.base, stations, width, left: 0, z: 0 });
  }

  // The grid's front edge, and the shelves in front of it: one per layer that has an open concept.
  let front = Infinity;
  for (const spot of spots.values()) front = Math.min(front, spot.z - CUBE / 2);
  const shelves = [...new Set(rows.map((row) => row.base))].sort((a, b) => b - a);
  shelves.forEach((base, index) =>
  {
    const shelf = rows.filter((row) => row.base === base).sort((a, b) => a.cubeX - b.cubeX);
    const z = front - DRAWER_GAP - SHELF_DEPTH / 2 - index * SHELF_DEPTH;
    const total = shelf.reduce((sum, row) => sum + row.width, 0) + (shelf.length - 1) * ROW_GAP;
    let left = shelf.reduce((sum, row) => sum + row.cubeX, 0) / shelf.length - total / 2;
    for (const row of shelf) { row.left = left; row.z = z; left += row.width + ROW_GAP; }
  });
  return rows;
}

/** The middle of a concept's drawer, were these concepts open, so the camera can glide to it. */
export function drawerCentre(name: string, names: readonly string[]): BABYLON.Vector3 | null
{
  const row = layoutRows(names).find((candidate) => candidate.name === name);
  return row ? new V3(row.left + row.width / 2, row.base, row.z) : null;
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
    const half = CUBE / 2, y = row.base + 0.03;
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
    // Squash it straight down, its base staying put, the way a file cube opens.
    cube.mesh.scaling.set(1, s, 1);
    cube.mesh.position.y = cube.base + cube.height * s / 2;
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
    cube.mesh.scaling.set(1, s, 1);
    cube.mesh.position.y = cube.base + cube.height * s / 2;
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

// The names on the concepts map: each cube's, the data on the hovered concept's links, and the open
// rows' names, station headings, and data.
export function conceptCityLabels(): { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[]
{
  const near = partners();
  const labels = cubes.map((cube) => ({
    key: "c:" + cube.name,
    text: cube.name,
    pos: new V3(cube.x, cube.base + cube.height + 0.4, cube.z),
    cls: "conceptcube op",
    caption: "",
    priority: cube.name === hovered || wired.has(cube.name) ? 0 : near?.has(cube.name) ? 1 : 3,
    color: "",
    opacity: isLit(cube.name, near) ? 1 : 0.35,
  }));
  if (hovered !== null && opened.length === 0)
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
