import { S, scene, camera, glow } from "./state.js";
import { Batch, PairedBatch, batchOf } from "./batch.js";
import type { FileRecord } from "./types.js";
import { rayBox } from "./rules.js";

/**
 * Every file box on the map. The crowd is drawn as two batches, one bright and one faded, so
 * a repository of thousands of files costs two draws; only the few files that need a look of
 * their own (chosen, hovered, on a shown route) borrow a real mesh from a small pool, which
 * carries their glow and outline.
 */
let pair: PairedBatch | null = null;
const pool: BABYLON.Mesh[] = [];
let poolUsed = 0;

// The batch of one look: white boxes tinted per copy, with the quiet glow every box had.
// The bloom is kept for what matters; the crowd stays matte and costs no extra glow pass.
function makeBatch(name: string, alpha: number): Batch
{
  const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
  glow.addExcludedMesh(mesh);
  // The copy's colour multiplies the emissive too, so 0.28 is the glow each box once had.
  return batchOf(mesh, 0.28, alpha);
}

function pairOf(): PairedBatch
{
  if (!pair) pair = new PairedBatch(makeBatch("files", 1), makeBatch("files-faint", 0.12));
  return pair;
}

// Gives the batches one slot per file on the map.
export function resizeBoxes(count: number): void
{
  pairOf().resize(count);
}

// Draws one file where its shape is now: in its batch, or as its own mesh when it has one.
export function placeBox(rec: FileRecord): void
{
  const p = pairOf();
  const { position: at, scaling: s } = rec.shape;
  if (rec.accent)
  {
    rec.accent.position.copyFrom(at);
    rec.accent.scaling.copyFrom(s);
    p.hide(rec.slot);
    return;
  }
  p.place(rec.slot, rec.lit, at.x, at.y, at.z, s.x, s.y, s.z);
}

// Tints one file's slot in both batches, so it keeps its colour whichever one draws it.
export function paintBox(rec: FileRecord, color: BABYLON.Color3): void
{
  pairOf().paint(rec.slot, color);
}

// Hands every file its own mesh back to the pool, before the highlight picks who needs one.
export function releaseAccents(): void
{
  for (const rec of S.fileRecords.values()) rec.accent = null;
  poolUsed = 0;
}

// Lends one file a real mesh, with its own material and outline.
export function accent(rec: FileRecord, material: BABYLON.StandardMaterial, outline: boolean): void
{
  let mesh = pool[poolUsed];
  if (!mesh)
  {
    mesh = BABYLON.MeshBuilder.CreateBox("file-accent", { size: 1 }, scene);
    mesh.isPickable = false;
    mesh.outlineColor = BABYLON.Color3.White();
    mesh.outlineWidth = 0.04;
    mesh.enableEdgesRendering();
    mesh.edgesColor = new BABYLON.Color4(0.35, 0.82, 0.98, 0.4);
    mesh.edgesWidth = 0.6;
    pool.push(mesh);
  }
  poolUsed++;
  mesh.setEnabled(true);
  mesh.material = material;
  mesh.renderOutline = outline;
  rec.accent = mesh;
}

// Puts away the pool meshes nobody borrowed this time.
export function retireAccents(): void
{
  for (let i = poolUsed; i < pool.length; i++) pool[i].setEnabled(false);
}

export function flushBoxes(): void
{
  if (pair) pair.flush();
}

// The file box under a screen point, nearest the camera, or null. Boxes are batched, so they
// cannot be picked as meshes; a ray against each box's own bounds is quick even for thousands.
export function pickFile(x: number, y: number): FileRecord | null
{
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  return pickFileAlong(ray.origin, ray.direction)?.file ?? null;
}

// The ray form serves a VR controller's ray as well as the mouse; `t` is how far along it the box is met.
export function pickFileAlong(origin: BABYLON.Vector3, direction: BABYLON.Vector3): { file: FileRecord; t: number } | null
{
  let best: FileRecord | null = null, bestT = Infinity;
  for (const rec of S.fileRecords.values())
  {
    const { position: p, scaling: s } = rec.shape;
    if (s.y < 0.05) continue;
    const t = rayBox(origin, direction, p.x - s.x / 2, p.x + s.x / 2, p.y - s.y / 2, p.y + s.y / 2, p.z - s.z / 2, p.z + s.z / 2);
    if (t !== null && t < bestT) { bestT = t; best = rec; }
  }
  return best ? { file: best, t: bestT } : null;
}

// The file box a point is inside, padded by `pad` on every side; the smallest wins where boxes meet.
export function pickFileAt(point: BABYLON.Vector3, pad: number): FileRecord | null
{
  let best: FileRecord | null = null, bestSize = Infinity;
  for (const rec of S.fileRecords.values())
  {
    const { position: p, scaling: s } = rec.shape;
    if (s.y < 0.05) continue;
    if (Math.abs(point.x - p.x) > s.x / 2 + pad || Math.abs(point.y - p.y) > s.y / 2 + pad || Math.abs(point.z - p.z) > s.z / 2 + pad) continue;
    const size = s.x * s.y * s.z;
    if (size < bestSize) { bestSize = size; best = rec; }
  }
  return best;
}

// The folder whose tile a ray meets: the smallest, deepest one, as a tap expects.
export function pickFolderAlong(origin: BABYLON.Vector3, direction: BABYLON.Vector3): { index: number; t: number } | null
{
  let best = -1, bestArea = Infinity, bestT = Infinity;
  for (let i = 0; i < S.NODES.length; i++)
  {
    const n = S.NODES[i];
    if (n.hidden || n.cx === undefined || n.tileW === undefined || n.tileD === undefined) continue;
    const t = rayBox(origin, direction, n.cx - n.tileW / 2, n.cx + n.tileW / 2, n.baseY!, n.topY!, n.cz! - n.tileD / 2, n.cz! + n.tileD / 2);
    if (t === null) continue;
    const area = n.tileW * n.tileD;
    if (area < bestArea) { bestArea = area; best = i; bestT = t; }
  }
  return best < 0 ? null : { index: best, t: bestT };
}
