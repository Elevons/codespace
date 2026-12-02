import { S, V3, scene, materialFor } from "./state.js";

/**
 * The concepts city: one large cube per concept — an operation or a data entry — laid
 * out in a plain grid on the ground, so the map at rest shows the design and nothing
 * under it. The file city is put away while this is on (see city.ts).
 */

interface IConceptCube
{
  name: string;
  kind: "operation" | "data";
  x: number;
  z: number;
  mesh: BABYLON.Mesh;
  color: string;
}

let cubes: IConceptCube[] = [];
// Where cubes have been dragged to, by concept name, kept for this page so a redraw leaves them put.
const dragged = new Map<string, { x: number; z: number }>();
// The concept whose workspace is open, so its cube is left out and its footprint drives the layers
// and the file layout. Its centre is kept here, since its cube is not drawn once it is open.
let opened: string | null = null;
let openedScope: { cx: number; cz: number; size: number } | null = null;
// The concept whose cube is growing back up as the map closes its workspace.
let rising: string | null = null;

/** Names the concept whose workspace is open, or null when none is, keeping its footprint. */
export function setOpenedConcept(name: string | null): void
{
  opened = name;
  const cube = name === null ? undefined : cubes.find((candidate) => candidate.name === name);
  openedScope = cube ? { cx: cube.x, cz: cube.z, size: CUBE } : null;
}

const CUBE = 4;
const GAP = 3;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#d1a24a";

// Whether the architecture file declares any concept to draw.
export function conceptCityOn(): boolean
{
  return Object.keys(S.CONCEPTS.operations).length + Object.keys(S.CONCEPTS.data).length > 0;
}

// Lays out one large cube per concept, operations first, then data, in a grid centred on the origin.
export function placeConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  const entries: { name: string; kind: "operation" | "data" }[] = [
    ...Object.keys(S.CONCEPTS.operations).map((name) => ({ name, kind: "operation" as const })),
    ...Object.keys(S.CONCEPTS.data).map((name) => ({ name, kind: "data" as const })),
  ];
  if (entries.length === 0) return;
  const cols = Math.ceil(Math.sqrt(entries.length));
  const rows = Math.ceil(entries.length / cols);
  const spanX = cols * (CUBE + GAP);
  const spanZ = rows * (CUBE + GAP);
  entries.forEach((entry, i) =>
  {
    // The open concept's cube is not drawn: it sank away when it opened. A cube that is rising back
    // up is drawn from its base, so the closing can grow it in.
    if (entry.name === opened) return;
    const col = i % cols, row = Math.floor(i / cols);
    // A cube dragged somewhere stays there; the rest keep their spot in the grid.
    const spot = dragged.get(entry.name);
    const x = spot ? spot.x : -spanX / 2 + col * (CUBE + GAP) + CUBE / 2;
    const z = spot ? spot.z : -spanZ / 2 + row * (CUBE + GAP) + CUBE / 2;
    const color = entry.kind === "operation" ? OP_COLOR : DATA_COLOR;
    const start = entry.name === rising ? 0.03 : 1;
    const mesh = BABYLON.MeshBuilder.CreateBox("concept:" + entry.kind + ":" + entry.name, { size: CUBE }, scene);
    mesh.scaling.set(1, start, 1);
    mesh.position.set(x, CUBE * start / 2, z);
    // While a concept's workspace is open the other cubes fade back, so they never stand in front of it.
    mesh.material = opened === null ? materialFor(color, 0.8, 0.4) : materialFor(color, 0.1, 0.12);
    mesh.isPickable = true;
    mesh.metadata = { concept: entry.name, kind: entry.kind };
    cubes.push({ name: entry.name, kind: entry.kind, x, z, mesh, color });
  });
}

// Moves a concept cube across the ground to a new centre, and remembers it there for later redraws.
export function moveConceptCube(name: string, x: number, z: number): void
{
  dragged.set(name, { x, z });
  const cube = cubes.find((candidate) => candidate.name === name);
  if (!cube) return;
  cube.x = x;
  cube.z = z;
  cube.mesh.position.x = x;
  cube.mesh.position.z = z;
}

// Takes the concept cubes down, so the file city can come back.
export function clearConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
}

// The space the concept cubes take, so the camera and the ground grid can frame them.
export function conceptCityBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  if (cubes.length === 0) return null;
  const half = CUBE / 2;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const cube of cubes)
  {
    minX = Math.min(minX, cube.x - half);
    maxX = Math.max(maxX, cube.x + half);
    minZ = Math.min(minZ, cube.z - half);
    maxZ = Math.max(maxZ, cube.z + half);
  }
  return { min: new V3(minX, 0, minZ), max: new V3(maxX, CUBE, maxZ) };
}

// The concept cube under a screen point, by name, or null. The cubes carry their own name in their
// metadata, so a tap can step into the workspace the concept stands for.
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
  return cube ? { x: cube.x, y: CUBE / 2, z: cube.z } : null;
}

// Sets the open workspace's square to a new side, keeping its centre, so it can grow to fit its files.
export function widenOpenedFootprint(size: number): void
{
  if (openedScope) openedScope.size = size;
}

// The footprint of the concept whose workspace is open: its cube's size and centre, so the layer
// planes and the file layout match the cube that spawned them rather than the spread of the files.
export function openedFootprint(): { cx: number; cz: number; size: number } | null
{
  return openedScope;
}

/* --------------------------------------------------- opening a concept ---- */

// The opening has three beats, like a file cube's: the cube shrinks down, the layer planes grow up
// from it, and the files rise on the layers (the last two driven by the frame loop below).
let sink: { name: string; t: number } | null = null;
let growing: { plane: BABYLON.Mesh; target: number }[] = [];
let growT = 0;
const SINK_TIME = 0.45, GROW_TIME = 0.5, FILE_WAIT = 0.5;

function smooth(k: number): number
{
  return k * k * (3 - 2 * k);
}

// Starts the tapped cube shrinking toward its base.
export function sinkConcept(name: string): void
{
  sink = { name, t: 0 };
}

// The layers begin flat on the concept's base, already their full width and depth, and rise from
// there to their own heights. The files wait a beat on top of this (main.ts adds FILE_WAIT).
export function growLayers(): void
{
  growing = S.layerPlanes.map((plane) => ({ plane, target: plane.position.y }));
  growT = 0;
  for (const { plane } of growing) plane.position.y = 0;
}

/** How long the files wait before rising, on top of their own staggered build-in. */
export const conceptFileWait = FILE_WAIT;

// Advances the opening one frame. Returns "build" the moment the cube has shrunk, so the caller can
// draw the workspace then. Called every frame, so it also carries the layer-grow beat.
export function stepConceptOpen(seconds: number): "build" | null
{
  if (sink !== null)
  {
    sink.t += seconds;
    const k = Math.min(1, sink.t / SINK_TIME);
    const s = 1 - 0.97 * smooth(k);
    const cube = cubes.find((candidate) => candidate.name === sink!.name);
    if (cube)
    {
      // Squash it straight down, its base staying put, the way a file cube opens.
      cube.mesh.scaling.set(1, s, 1);
      cube.mesh.position.y = CUBE * s / 2;
    }
    if (k >= 1) { sink = null; return "build"; }
    return null;
  }
  if (growing.length > 0)
  {
    growT += seconds;
    const k = Math.min(1, growT / GROW_TIME);
    const e = smooth(k);
    for (const { plane, target } of growing) plane.position.y = target * e;
    if (k >= 1) { for (const { plane, target } of growing) plane.position.y = target; growing = []; }
  }
  return null;
}

/* --------------------------------------------------- closing a concept ---- */

// The reverse of the opening: the files retract, the layers sink to the base, then the cube grows
// back up. Driven by the frame loop, which redraws the campus at the moment the cube should rise.
let close: { name: string; t: number; phase: number } | null = null;
let descending: { plane: BABYLON.Mesh; from: number }[] = [];
const RETRACT_TIME = 0.35, DESCEND_TIME = 0.5, RISE_TIME = 0.4;

// Starts the closing, on the concept whose workspace is open. Answers whether it began; a map with no
// open concept has nothing to reverse, so the caller can just clear its isolation at once.
export function startConceptClose(): boolean
{
  if (opened === null || close !== null) return false;
  close = { name: opened, t: 0, phase: 0 };
  descending = S.layerPlanes.map((plane) => ({ plane, from: plane.position.y }));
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
    if (close.t >= RETRACT_TIME) { close.phase = 1; close.t = 0; }
    return null;
  }
  if (close.phase === 1)
  {
    // Second beat: the layers sink from their heights back down to the base.
    const k = Math.min(1, close.t / DESCEND_TIME);
    const e = 1 - smooth(k);
    for (const { plane, from } of descending) plane.position.y = from * e;
    if (k >= 1)
    {
      for (const { plane } of descending) plane.position.y = 0;
      descending = [];
      rising = close.name;
      opened = null;
      openedScope = null;
      close.phase = 2;
      close.t = 0;
      return "rebuild";
    }
    return null;
  }
  // Third beat: the cube grows back up, drawn small by the rebuild.
  const k = Math.min(1, close.t / RISE_TIME);
  const s = 0.03 + 0.97 * smooth(k);
  const cube = cubes.find((candidate) => candidate.name === close!.name);
  if (cube)
  {
    cube.mesh.scaling.set(1, s, 1);
    cube.mesh.position.y = CUBE * s / 2;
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

export function conceptCityLabels(): { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[]
{
  return cubes.map((cube) => ({
    key: "c:" + cube.kind + ":" + cube.name,
    text: cube.name,
    pos: new V3(cube.x, CUBE + 0.4, cube.z),
    cls: "conceptcube " + (cube.kind === "operation" ? "op" : "data"),
    caption: "",
    priority: 3,
    color: "",
    opacity: opened === null ? 1 : 0.35,
  }));
}
