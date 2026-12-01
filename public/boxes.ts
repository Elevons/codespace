import { S, scene, camera, glow } from "./state.js";
import { PairedBatch, batchOf } from "./batch.js";
import type { FileRecord } from "./types.js";
import { rayBox, roleShape, type RoleShape } from "./rules.js";

/**
 * Every file box on the map. Inside zones each file takes its role silhouette; in the folder city
 * or concept zoom it uses boxes. Every shape is drawn in two batches (bright and faded), and only
 * chosen, hovered, or traced files borrow an accent mesh with its own outline.
 */
const pairs = new Map<RoleShape, PairedBatch>();
const pools = new Map<RoleShape, { meshes: BABYLON.Mesh[]; used: number }>();
let slotCount = 0;

export function makeSilhouetteMesh(shape: RoleShape, name: string): BABYLON.Mesh
{
  let mesh: BABYLON.Mesh;
  if (shape === "wedge")
  {
    mesh = BABYLON.MeshBuilder.CreateCylinder(name, { diameterTop: 0.38, diameterBottom: 1.08, height: 1, tessellation: 4 }, scene);
  }
  else if (shape === "hex")
  {
    mesh = BABYLON.MeshBuilder.CreateCylinder(name, { diameter: 1.06, height: 1, tessellation: 6 }, scene);
  }
  else if (shape === "cylinder")
  {
    mesh = BABYLON.MeshBuilder.CreateCylinder(name, { diameter: 1.02, height: 1, tessellation: 20 }, scene);
  }
  else if (shape === "diamond")
  {
    const top = BABYLON.MeshBuilder.CreateCylinder(name + "-t", { diameterTop: 0.02, diameterBottom: 1.08, height: 0.5, tessellation: 4 }, scene);
    const bot = BABYLON.MeshBuilder.CreateCylinder(name + "-b", { diameterTop: 1.08, diameterBottom: 0.02, height: 0.5, tessellation: 4 }, scene);
    top.position.y = 0.25;
    bot.position.y = -0.25;
    mesh = BABYLON.Mesh.MergeMeshes([top, bot], true, true) ?? top;
    mesh.name = name;
  }
  else if (shape === "column")
  {
    const levels = [-0.36, 0, 0.36];
    const widths = [1.0, 0.84, 0.68];
    const slabs = levels.map((y, idx) =>
    {
      const slab = BABYLON.MeshBuilder.CreateBox(name + "-" + idx, { width: widths[idx], height: 0.28, depth: widths[idx] }, scene);
      slab.position.y = y;
      return slab;
    });
    mesh = BABYLON.Mesh.MergeMeshes(slabs, true, true) ?? slabs[0]!;
    mesh.name = name;
  }
  else if (shape === "pylons")
  {
    const left = BABYLON.MeshBuilder.CreateBox(name + "-l", { width: 0.3, height: 1, depth: 0.8 }, scene);
    const right = BABYLON.MeshBuilder.CreateBox(name + "-r", { width: 0.3, height: 1, depth: 0.8 }, scene);
    const bar = BABYLON.MeshBuilder.CreateBox(name + "-t", { width: 0.92, height: 0.2, depth: 0.58 }, scene);
    left.position.x = -0.31;
    right.position.x = 0.31;
    bar.position.y = 0.36;
    mesh = BABYLON.Mesh.MergeMeshes([left, right, bar], true, true) ?? left;
    mesh.name = name;
  }
  else
  {
    mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
  }
  mesh.isPickable = false;
  return mesh;
}

function shapeFor(path: string): RoleShape
{
  return S.zones && !S.conceptZoom ? roleShape(S.FILE_TAGS.get(path)) : "box";
}

function pairOf(shape: RoleShape): PairedBatch
{
  let existing = pairs.get(shape);
  if (!existing)
  {
    const bright = makeSilhouetteMesh(shape, "files-" + shape);
    glow.addExcludedMesh(bright);
    const faint = makeSilhouetteMesh(shape, "files-faint-" + shape);
    glow.addExcludedMesh(faint);
    existing = new PairedBatch(batchOf(bright, 0.28, 1), batchOf(faint, 0.28, 0.12));
    existing.resize(slotCount);
    pairs.set(shape, existing);
  }
  return existing;
}

// Gives the batches one slot per file on the map.
export function resizeBoxes(count: number): void
{
  slotCount = count;
  pairOf("box");
  for (const pair of pairs.values()) pair.resize(count);
}

// Draws one file where its shape is now: in its batch, or as its own mesh when it has one.
export function placeBox(rec: FileRecord): void
{
  const shape = shapeFor(rec.path);
  const { position: at, scaling: s } = rec.shape;
  if (rec.accent)
  {
    rec.accent.position.copyFrom(at);
    rec.accent.scaling.copyFrom(s);
    for (const pair of pairs.values()) pair.hide(rec.slot);
    return;
  }
  for (const [other, pair] of pairs) if (other !== shape) pair.hide(rec.slot);
  pairOf(shape).place(rec.slot, rec.lit, at.x, at.y, at.z, s.x, s.y, s.z);
}

// Tints one file's slot in its batch, so it keeps its colour whichever mode draws it.
export function paintBox(rec: FileRecord, color: BABYLON.Color3): void
{
  pairOf(shapeFor(rec.path)).paint(rec.slot, color);
}

// Hands every file its own mesh back to the pool, before the highlight picks who needs one.
export function releaseAccents(): void
{
  for (const rec of S.fileRecords.values()) rec.accent = null;
  for (const pool of pools.values()) pool.used = 0;
}

// Lends one file a real mesh, with its own material and outline.
export function accent(rec: FileRecord, material: BABYLON.StandardMaterial, outline: boolean): void
{
  const openStack = S.BLOCKS.has(rec.path) && rec.node === S.selected && rec.file === S.selectedFile;
  const shape = openStack ? "box" : shapeFor(rec.path);
  let pool = pools.get(shape);
  if (!pool) { pool = { meshes: [], used: 0 }; pools.set(shape, pool); }
  let mesh = pool.meshes[pool.used];
  if (!mesh)
  {
    mesh = makeSilhouetteMesh(shape, "file-accent-" + shape);
    mesh.outlineColor = BABYLON.Color3.White();
    mesh.outlineWidth = 0.04;
    mesh.enableEdgesRendering();
    mesh.edgesColor = new BABYLON.Color4(0.35, 0.82, 0.98, 0.4);
    mesh.edgesWidth = 0.6;
    pool.meshes.push(mesh);
  }
  pool.used++;
  mesh.setEnabled(true);
  mesh.material = material;
  mesh.renderOutline = outline;
  rec.accent = mesh;
}

// Puts away the pool meshes nobody borrowed this time.
export function retireAccents(): void
{
  for (const pool of pools.values()) for (let i = pool.used; i < pool.meshes.length; i++) pool.meshes[i]!.setEnabled(false);
}

export function flushBoxes(): void
{
  for (const pair of pairs.values()) pair.flush();
}

// The file box under a screen point, nearest the camera, or null. Boxes are batched, so they
// cannot be picked as meshes; a ray against each box's own bounds is quick even for thousands.
export function pickFile(x: number, y: number): FileRecord | null
{
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  let best: FileRecord | null = null, bestT = Infinity;
  for (const rec of S.fileRecords.values())
  {
    const { position: p, scaling: s } = rec.shape;
    if (s.y < 0.05) continue;
    const t = rayBox(ray.origin, ray.direction, p.x - s.x / 2, p.x + s.x / 2, p.y - s.y / 2, p.y + s.y / 2, p.z - s.z / 2, p.z + s.z / 2);
    if (t !== null && t < bestT) { bestT = t; best = rec; }
  }
  return best;
}
