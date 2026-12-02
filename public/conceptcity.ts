import { S, V3, scene, materialFor } from "./state.js";

/**
 * The concepts city: the design at rest. Operations stand as cubes on an inner ring, taller the more
 * files they span; data lies as flat hexagons on an outer ring, each turned toward the operations that
 * touch it. Lines join them: solid where an operation writes the data, dashed where it reads it.
 * Pointing at either kind lights its links and partners and quiets the rest.
 */

interface IConceptCube
{
  name: string;
  kind: "operation" | "data";
  x: number;
  z: number;
  height: number;
  files: number;
  mesh: BABYLON.Mesh;
  color: string;
}

interface IConceptLink
{
  operation: string;
  data: string;
  writes: boolean;
}

let cubes: IConceptCube[] = [];
let links: IConceptLink[] = [];
let linkMeshes: BABYLON.Mesh[] = [];
// The concept the pointer (or a list row) is on, so its links and partners can stand out.
let hovered: string | null = null;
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
const HEX_HEIGHT = 1.1;
const MIN_HEIGHT = 2.2, MAX_HEIGHT = 7;
const LINK_Y = 0.25;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#e3b341";
const WRITE_COLOR = new BABYLON.Color3(0.45, 0.9, 0.85);
const READ_COLOR = new BABYLON.Color3(0.85, 0.72, 0.4);

// Whether the architecture file declares any concept to draw.
export function conceptCityOn(): boolean
{
  return Object.keys(S.CONCEPTS.operations).length + Object.keys(S.CONCEPTS.data).length > 0;
}

// Every read and write between a declared operation and a declared data entry, once each; a write
// wins over a read of the same pair.
function collectLinks(): IConceptLink[]
{
  const found = new Map<string, IConceptLink>();
  for (const [operation, entry] of Object.entries(S.CONCEPTS.operations))
  {
    for (const data of entry.reads ?? []) if (S.CONCEPTS.data[data]) found.set(operation + "\u0000" + data, { operation, data, writes: false });
    for (const data of entry.writes ?? []) if (S.CONCEPTS.data[data]) found.set(operation + "\u0000" + data, { operation, data, writes: true });
  }
  return [...found.values()];
}

// The angle on the outer ring each data entry wants: the circular mean of its operations' angles.
// Entries are then dealt out evenly in that order, so each sits near what touches it without overlap.
function dataAngles(dataNames: string[], opAngle: Map<string, number>): Map<string, number>
{
  const wanted = dataNames.map((name, index) =>
  {
    let sx = 0, sz = 0;
    for (const link of links) if (link.data === name) { const a = opAngle.get(link.operation)!; sx += Math.cos(a); sz += Math.sin(a); }
    const angle = sx === 0 && sz === 0 ? (index / dataNames.length) * Math.PI * 2 : Math.atan2(sz, sx);
    return { name, angle: (angle + Math.PI * 2) % (Math.PI * 2) };
  });
  wanted.sort((a, b) => a.angle - b.angle);
  const step = (Math.PI * 2) / Math.max(1, wanted.length);
  // Rotate the even deal so the slots sit, on average, where the entries wanted to be.
  let shift = 0;
  wanted.forEach((entry, index) => { shift += entry.angle - index * step; });
  shift /= Math.max(1, wanted.length);
  return new Map(wanted.map((entry, index) => [entry.name, shift + index * step]));
}

// Lays out the concepts: operations on the inner ring in their declared order, data on the outer ring.
export function placeConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  links = collectLinks();
  const operations = Object.keys(S.CONCEPTS.operations);
  const dataNames = Object.keys(S.CONCEPTS.data);
  if (operations.length + dataNames.length === 0) { drawLinks(); return; }
  const innerRadius = Math.max(CUBE * 1.5, (operations.length * (CUBE + GAP)) / (Math.PI * 2));
  const outerRadius = Math.max(innerRadius + CUBE + GAP * 3, (dataNames.length * (CUBE + GAP)) / (Math.PI * 2));
  const opAngle = new Map(operations.map((name, index) => [name, -Math.PI / 2 + (index / operations.length) * Math.PI * 2]));
  const dataAngle = dataAngles(dataNames, opAngle);
  const fileCounts = [...operations, ...dataNames].map((name) => conceptFiles(name).length);
  const mostFiles = Math.max(1, ...fileCounts);
  const place = (name: string, kind: "operation" | "data", angle: number, radius: number): void =>
  {
    // The open concept's cube is not drawn: it sank away when it opened. A cube that is rising back
    // up is drawn from its base, so the closing can grow it in.
    if (name === opened) return;
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    const files = conceptFiles(name).length;
    const height = kind === "operation" ? MIN_HEIGHT + (MAX_HEIGHT - MIN_HEIGHT) * Math.sqrt(files / mostFiles) : HEX_HEIGHT;
    const color = kind === "operation" ? OP_COLOR : DATA_COLOR;
    const start = name === rising ? 0.03 : 1;
    const mesh = kind === "operation"
      ? BABYLON.MeshBuilder.CreateBox("concept:operation:" + name, { width: CUBE, depth: CUBE, height }, scene)
      : BABYLON.MeshBuilder.CreateCylinder("concept:data:" + name, { diameter: CUBE * 1.15, height, tessellation: 6 }, scene);
    mesh.scaling.set(1, start, 1);
    mesh.position.set(x, height * start / 2, z);
    mesh.isPickable = true;
    mesh.metadata = { concept: name, kind };
    cubes.push({ name, kind, x, z, height, files, mesh, color });
  };
  for (const name of operations) place(name, "operation", opAngle.get(name)!, innerRadius);
  for (const name of dataNames) place(name, "data", dataAngle.get(name)!, outerRadius);
  drawLinks();
  paint();
}

// Breaks a straight line into dashes, so a read reads differently from a write at a glance.
function dashed(from: BABYLON.Vector3, to: BABYLON.Vector3, dash: number, gap: number): BABYLON.Vector3[][]
{
  const length = V3.Distance(from, to);
  const pieces: BABYLON.Vector3[][] = [];
  for (let at = 0; at < length; at += dash + gap)
  {
    pieces.push([V3.Lerp(from, to, at / length), V3.Lerp(from, to, Math.min(length, at + dash) / length)]);
  }
  return pieces;
}

// How strongly one link shows: plain at rest, bright when it touches the hovered concept, faint otherwise.
function linkAlpha(link: IConceptLink): number
{
  if (hovered === null) return link.writes ? 0.45 : 0.3;
  return link.operation === hovered || link.data === hovered ? 1 : 0.05;
}

// Draws the read and write lines along the ground, from each operation to each data entry it touches.
// They are hidden while a concept's workspace is open, so they never cut through its files.
function drawLinks(): void
{
  for (const mesh of linkMeshes) mesh.dispose();
  linkMeshes = [];
  if (opened !== null || links.length === 0) return;
  const at = new Map(cubes.map((cube) => [cube.name, new V3(cube.x, LINK_Y, cube.z)]));
  const lines: BABYLON.Vector3[][] = [];
  const colors: BABYLON.Color4[][] = [];
  for (const link of links)
  {
    const from = at.get(link.operation), to = at.get(link.data);
    if (!from || !to) continue;
    const base = link.writes ? WRITE_COLOR : READ_COLOR;
    const color = new BABYLON.Color4(base.r, base.g, base.b, linkAlpha(link));
    const pieces = link.writes ? [[from, to]] : dashed(from, to, 0.7, 0.5);
    for (const piece of pieces) { lines.push(piece); colors.push([color, color]); }
  }
  if (lines.length === 0) return;
  const mesh = BABYLON.MeshBuilder.CreateLineSystem("concept:links", { lines, colors, useVertexAlpha: true }, scene);
  mesh.isPickable = false;
  linkMeshes.push(mesh);
}

// The concepts that share a link with the hovered one, plus itself.
function partners(): Set<string> | null
{
  if (hovered === null) return null;
  const near = new Set<string>([hovered]);
  for (const link of links)
  {
    if (link.operation === hovered) near.add(link.data);
    if (link.data === hovered) near.add(link.operation);
  }
  return near;
}

// Colours the cubes for the hover: the hovered concept and its partners bright, the rest quiet.
function paint(): void
{
  const near = partners();
  for (const cube of cubes)
  {
    const lit = near === null || near.has(cube.name);
    const strong = cube.name === hovered;
    cube.mesh.material = materialFor(cube.color, lit ? (strong ? 0.95 : 0.8) : 0.18, lit ? (strong ? 0.75 : 0.4) : 0.1);
  }
}

/** Points the map at one concept (or none): its links and partners light up. Answers whether it changed. */
export function hoverConcept(name: string | null): boolean
{
  if (name === hovered) return false;
  hovered = name;
  paint();
  drawLinks();
  return true;
}

// Takes the concept cubes down, so the file city can come back.
export function clearConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  for (const mesh of linkMeshes) mesh.dispose();
  linkMeshes = [];
}

// The space the concept cubes take, so the camera and the ground grid can frame them.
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
    maxY = Math.max(maxY, cube.height);
  }
  return { min: new V3(minX, 0, minZ), max: new V3(maxX, maxY, maxZ) };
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
  return cube ? { x: cube.x, y: cube.height / 2, z: cube.z } : null;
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
      cube.mesh.position.y = cube.height * s / 2;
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
    cube.mesh.position.y = cube.height * s / 2;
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

// The short line a hovered concept's label carries: what an operation touches, or who touches a datum.
function caption(cube: IConceptCube): string
{
  const files = cube.files + (cube.files === 1 ? " file" : " files");
  if (cube.kind === "operation")
  {
    const reads = links.filter((link) => link.operation === cube.name && !link.writes).length;
    const writes = links.filter((link) => link.operation === cube.name && link.writes).length;
    return "reads " + reads + " \u00b7 writes " + writes + " \u00b7 " + files;
  }
  const readers = links.filter((link) => link.data === cube.name && !link.writes).length;
  const writers = links.filter((link) => link.data === cube.name && link.writes).length;
  return "written by " + writers + " \u00b7 read by " + readers + " \u00b7 " + files;
}

// One name plate per concept. The hovered one is placed first and carries its caption; its partners
// come next; everything else waits its turn and fades while something is hovered.
export function conceptCityLabels(): { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[]
{
  const near = partners();
  return cubes.map((cube) => ({
    key: "c:" + cube.kind + ":" + cube.name,
    text: cube.name,
    pos: new V3(cube.x, cube.height + 0.3, cube.z),
    cls: "conceptcube " + (cube.kind === "operation" ? "op" : "data") + (cube.name === hovered ? " hover" : ""),
    caption: cube.name === hovered ? caption(cube) : "",
    priority: cube.name === hovered ? 0 : near?.has(cube.name) ? 1 : cube.kind === "operation" ? 3 : 4,
    color: "",
    opacity: near === null || near.has(cube.name) ? 1 : 0.3,
  }));
}
