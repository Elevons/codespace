import { S, scene, glow } from "./state.js";
import { pickFileAt } from "./boxes.js";
import { pickFloorAt } from "./floors.js";
import { type P3, type Placement, add, heading, normalize, rotateY, scale, sub } from "./xrmath.js";

// Everything the city draws hangs from one node while in VR, so moving, turning, and sizing the
// codebase is one transform, and the desktop scene is untouched when the session ends.
const root = new BABYLON.TransformNode("xr-world", scene);
root.metadata = { xr: true };
root.rotationQuaternion = new BABYLON.Quaternion();

const adopted = new Set<BABYLON.Node>();
let pending: BABYLON.Node[] = [];
let active = false;
let placement: Placement = { position: { x: 0, y: 0, z: 0 }, yaw: 0, scale: 1 };

export type Size = "desk" | "room" | "walk";

function isOwn(node: BABYLON.Node): boolean
{
  const meta = node.metadata as { xr?: boolean } | null | undefined;
  return !!meta && typeof meta === "object" && meta.xr === true;
}

function adopt(node: BABYLON.Node): void
{
  if (node === root || node.parent || isOwn(node) || node.isDisposed()) return;
  node.parent = root;
  adopted.add(node);
}

// New meshes are adopted just before the frame draws, not as they are made: a maker may still
// give one a parent of its own straight after creating it.
scene.onNewMeshAddedObservable.add((mesh) => { if (active) pending.push(mesh); });
scene.onNewTransformNodeAddedObservable.add((node) => { if (active) pending.push(node); });

export function adoptPending(): void
{
  if (pending.length === 0) return;
  for (const node of pending) adopt(node);
  pending = [];
  // Wires are rebuilt often, so let go of the ones already disposed.
  if (adopted.size > 600) for (const node of adopted) if (node.isDisposed()) adopted.delete(node);
}

export function startWorld(): void
{
  active = true;
  for (const mesh of scene.meshes) adopt(mesh);
  for (const node of scene.transformNodes) adopt(node);
}

export function stopWorld(): void
{
  active = false;
  pending = [];
  for (const node of adopted) if (node.parent === root && !node.isDisposed()) node.parent = null;
  adopted.clear();
  setPlacement({ position: { x: 0, y: 0, z: 0 }, yaw: 0, scale: 1 });
}

export function getPlacement(): Placement
{
  return { position: { ...placement.position }, yaw: placement.yaw, scale: placement.scale };
}

export function setPlacement(next: Placement): void
{
  placement = { position: { ...next.position }, yaw: next.yaw, scale: next.scale };
  root.position.set(next.position.x, next.position.y, next.position.z);
  root.rotationQuaternion!.copyFrom(BABYLON.Quaternion.RotationAxis(BABYLON.Vector3.Up(), next.yaw));
  root.scaling.set(next.scale, next.scale, next.scale);
  root.computeWorldMatrix(true);
}

// The city's resting extent in its own units, from every file's spot and every folder's tile.
function cityBounds(): { min: P3; max: P3 }
{
  const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const grow = (x: number, y: number, z: number): void =>
  {
    min.x = Math.min(min.x, x); min.y = Math.min(min.y, y); min.z = Math.min(min.z, z);
    max.x = Math.max(max.x, x); max.y = Math.max(max.y, y); max.z = Math.max(max.z, z);
  };
  for (const rec of S.fileRecords.values())
  {
    const t = rec.target, s = rec.targetSize;
    grow(t.x - s.x / 2, t.y - s.y / 2, t.z - s.z / 2);
    grow(t.x + s.x / 2, t.y + s.y / 2, t.z + s.z / 2);
  }
  for (const n of S.NODES)
  {
    if (n.hidden || n.cx === undefined || n.tileW === undefined || n.tileD === undefined) continue;
    grow(n.cx - n.tileW / 2, n.baseY ?? 0, n.cz! - n.tileD / 2);
    grow(n.cx + n.tileW / 2, n.topY ?? 0, n.cz! + n.tileD / 2);
  }
  if (!Number.isFinite(min.x)) return { min: { x: -10, y: 0, z: -10 }, max: { x: 10, y: 1, z: 10 } };
  return { min, max };
}

function extent(): number
{
  const b = cityBounds();
  return Math.max(1, b.max.x - b.min.x, b.max.z - b.min.z);
}

export function scaleLimits(): { min: number; max: number }
{
  const e = extent();
  return { min: 0.12 / e, max: 80 / e };
}

const WIDTH: Record<Size, number> = { desk: 1.0, room: 6, walk: 30 };

// A size the codebase is set at in front of the viewer: a model on a desk, one filling a room, or
// one to walk through. The city's near edge faces the viewer, whichever way they look.
export function placeFor(size: Size, head: P3, look: P3): Placement
{
  const b = cityBounds();
  const k = WIDTH[size] / Math.max(1, b.max.x - b.min.x, b.max.z - b.min.z);
  const flat = normalize({ x: look.x, y: 0, z: look.z });
  const ahead = flat.x === 0 && flat.z === 0 ? { x: 0, y: 0, z: 1 } : flat;
  const yaw = heading(ahead);
  const centre = { x: (b.min.x + b.max.x) / 2, y: b.min.y, z: (b.min.z + b.max.z) / 2 };
  const stand = size === "desk" ? add(head, add(scale(ahead, 0.75), { x: 0, y: -0.6, z: 0 }))
    : size === "room" ? add(head, add(scale(ahead, 3.6), { x: 0, y: -1.55, z: 0 }))
      : add(head, { x: 0, y: -1.6, z: 0 });
  return { position: sub(stand, rotateY(scale(centre, k), yaw)), yaw, scale: k };
}

export function toWorld(local: P3): P3
{
  const p = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(local.x, local.y, local.z), root.getWorldMatrix());
  return { x: p.x, y: p.y, z: p.z };
}

export interface CityTouch { kind: "floor" | "file"; index: number; node: number; file: number; path: string | null; top: P3 }

// What a fingertip at a world point is touching: an open block floor first, else a file box. `pad` is in
// metres, so a touch feels the same at any size the codebase is set at.
export function touchCity(point: P3, pad: number): CityTouch | null
{
  const inverse = root.getWorldMatrix().clone().invert();
  const local = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(point.x, point.y, point.z), inverse);
  const localPad = pad / Math.max(1e-6, placement.scale);
  const floor = pickFloorAt(local, localPad);
  if (floor !== null) return { kind: "floor", index: floor, node: -1, file: -1, path: null, top: point };
  const rec = pickFileAt(local, localPad);
  if (!rec) return null;
  const p = rec.shape.position, s = rec.shape.scaling;
  return { kind: "file", index: -1, node: rec.node, file: rec.file, path: rec.path, top: toWorld({ x: p.x, y: p.y + s.y / 2, z: p.z }) };
}

// Whether a hand closing at this point is in or right beside the codebase.
export function nearCity(point: P3, reach: number): boolean
{
  const inverse = root.getWorldMatrix().clone().invert();
  const p = BABYLON.Vector3.TransformCoordinates(new BABYLON.Vector3(point.x, point.y, point.z), inverse);
  const b = cityBounds(), pad = reach / Math.max(1e-6, placement.scale);
  return p.x > b.min.x - pad && p.x < b.max.x + pad && p.y > b.min.y - pad && p.y < b.max.y + pad && p.z > b.min.z - pad && p.z < b.max.z + pad;
}

// A mesh of the VR mode's own: never adopted into the city, never glowing, never picked.
export function ownMesh<T extends BABYLON.Mesh>(mesh: T): T
{
  mesh.metadata = { xr: true };
  mesh.isPickable = false;
  glow.addExcludedMesh(mesh);
  return mesh;
}

export function flatMaterial(name: string, color: string, alpha = 1): BABYLON.StandardMaterial
{
  const material = new BABYLON.StandardMaterial(name, scene);
  material.disableLighting = true;
  material.diffuseColor = BABYLON.Color3.Black();
  material.specularColor = BABYLON.Color3.Black();
  material.emissiveColor = BABYLON.Color3.FromHexString(color);
  material.fogEnabled = false;
  material.alpha = alpha;
  return material;
}

export function textureMaterial(name: string, texture: BABYLON.DynamicTexture): BABYLON.StandardMaterial
{
  // Babylon adds the emissive texture to the emissive colour, so the colour must be black.
  const material = flatMaterial(name, "#000000");
  material.emissiveTexture = texture;
  material.opacityTexture = texture;
  return material;
}

/* ---- the name over the hovered file ---- */

const tipCanvas = { w: 768, h: 168 };
const tipTexture = new BABYLON.DynamicTexture("xr-tip", { width: tipCanvas.w, height: tipCanvas.h }, scene, false);
tipTexture.hasAlpha = true;
const tip = ownMesh(BABYLON.MeshBuilder.CreatePlane("xr-tip", { size: 1 }, scene));
tip.material = textureMaterial("xr-tip", tipTexture);
tip.billboardMode = BABYLON.Mesh.BILLBOARDMODE_ALL;
tip.renderingGroupId = 1;
tip.setEnabled(false);
let tipText = "";

export function showTip(title: string | null, detail: string, at: P3 | null, head: P3): void
{
  if (title === null || at === null) { tip.setEnabled(false); return; }
  const key = `${title}\n${detail}`;
  if (key !== tipText)
  {
    tipText = key;
    const ctx = tipTexture.getContext();
    ctx.clearRect(0, 0, tipCanvas.w, tipCanvas.h);
    ctx.fillStyle = "rgba(13, 17, 23, 0.92)";
    ctx.strokeStyle = "rgba(88, 166, 255, 0.7)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(4, 4, tipCanvas.w - 8, tipCanvas.h - 8, 22);
    ctx.fill();
    ctx.stroke();
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#e6edf3";
    ctx.font = "600 54px system-ui, sans-serif";
    ctx.fillText(title, 28, 60, tipCanvas.w - 56);
    ctx.fillStyle = "#8b949e";
    ctx.font = "36px system-ui, sans-serif";
    ctx.fillText(detail, 28, 122, tipCanvas.w - 56);
    tipTexture.update();
  }
  const distance = Math.hypot(at.x - head.x, at.y - head.y, at.z - head.z);
  const width = Math.min(1.4, Math.max(0.07, distance * 0.16));
  tip.scaling.set(width, width * tipCanvas.h / tipCanvas.w, 1);
  tip.position.set(at.x, at.y + width * 0.25, at.z);
  tip.setEnabled(true);
}
