import { S } from "../core/state.js";
import { scene, camera, glow } from "./scene.js";
import { LazyPair } from "./batch.js";
import type { IFileRecord } from "../core/types.js";
import { RayBox } from "../core/rules.js";

let covered: ReadonlySet<string> = new Set();
let only: ReadonlySet<string> | null = null;
const pool: BABYLON.Mesh[] = [];
let poolUsed = 0;

// The box family: white boxes tinted per copy, with the quiet glow every box had. The bloom is kept
// for what matters; the crowd stays matte and costs no extra glow pass. The copy's colour multiplies
// the emissive too, so 0.28 is the glow each box once had.
const files = LazyPair(
  (name) =>
  {
    const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
    glow.addExcludedMesh(mesh);
    return mesh;
  },
  0.28,
  { name: "files", alpha: 1 },
  { name: "files-faint", alpha: 0.12 });

// Gives the batches one slot per file on the map.
export function ResizeBoxes(count: number): void
{
  files.Pair().Resize(count);
}

// Files whose box is stood in for by something else (their slab preview) are left undrawn.
export function CoverBoxes(paths: ReadonlySet<string>): void
{
  covered = paths;
  S.dirty = true;
}

// While the map is drawn only the files lifted into an open projection have a box; null draws every file.
export function ShowOnly(paths: ReadonlySet<string> | null): void
{
  only = paths;
  S.dirty = true;
}

function IsDrawn(path: string): boolean
{
  return only === null || only.has(path);
}

// Draws one file where its shape is now: in its batch, or as its own mesh when it has one.
export function PlaceBox(record: IFileRecord): void
{
  const boxes = files.Pair();
  const { position: at, scaling: scale } = record.shape;
  if (!IsDrawn(record.path))
  {
    boxes.Hide(record.slot);
    record.accent?.setEnabled(false);
    return;
  }
  if (record.accent !== null)
  {
    record.accent.position.copyFrom(at);
    record.accent.scaling.copyFrom(scale);
    boxes.Hide(record.slot);
    return;
  }
  if (covered.has(record.path))
  {
    boxes.Hide(record.slot);
    return;
  }
  boxes.Place(record.slot, record.lit, at.x, at.y, at.z, scale.x, scale.y, scale.z);
}

// Tints one file's slot in both batches, so it keeps its colour whichever one draws it.
export function PaintBox(record: IFileRecord, color: BABYLON.Color3): void
{
  files.Pair().Paint(record.slot, color);
}

// Hands every file its own mesh back to the pool, before the highlight picks who needs one.
export function ReleaseAccents(): void
{
  for (const record of S.fileRecords.values())
  {
    record.accent = null;
  }
  poolUsed = 0;
}

// Lends one file a real mesh, with its own material and outline.
export function Accent(record: IFileRecord, material: BABYLON.StandardMaterial, outline: boolean): void
{
  let mesh = pool[poolUsed];
  if (mesh === undefined)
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
  record.accent = mesh;
}

// Puts away the pool meshes nobody borrowed this time.
export function RetireAccents(): void
{
  for (let index = poolUsed; index < pool.length; index++)
  {
    pool[index].setEnabled(false);
  }
}

export function FlushBoxes(): void
{
  files.Made()?.Flush();
}

// The file box under a screen point, nearest the camera, or null. Boxes are batched, so they
// cannot be picked as meshes; a ray against each box's own bounds is quick even for thousands.
export function PickFile(x: number, y: number): IFileRecord | null
{
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  let best: IFileRecord | null = null, bestDistance = Infinity;
  for (const record of S.fileRecords.values())
  {
    const { position: at, scaling: scale } = record.shape;
    if (scale.y < 0.05 || !IsDrawn(record.path))
    {
      continue;
    }
    const distance = RayBox(ray.origin, ray.direction, at.x - scale.x / 2, at.x + scale.x / 2, at.y - scale.y / 2, at.y + scale.y / 2, at.z - scale.z / 2, at.z + scale.z / 2);
    if (distance !== null && distance < bestDistance)
    {
      bestDistance = distance;
      best = record;
    }
  }
  return best;
}
