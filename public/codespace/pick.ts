import { isDesign } from "../core/state.js";
import { scene, camera } from "../render/scene.js";
import { pickFile } from "../render/boxes.js";
import { selectFile } from "../panels/panels.js";
import { pickFloor } from "../render/floors.js";
import { Choice, subsystemOf, trail } from "./designconst.js";
import { D, Tray, dataShown, opShown } from "./designstate.js";
import { toggleFolder } from "./drillsync.js";
import { choose, setHovered } from "./choice.js";
import { openSubsystem, setActive, stepBack } from "./nav.js";

type Meta = { op?: string; datum?: string; blocker?: string; up?: boolean; field?: "spot" | "datum" | "pool"; look?: string } | null;

// What a pick landed on. A building or a hexagon is one mesh of copies, so the mesh names the kind and
// the copy's own index names the thing; every other mesh answers for itself.
function pickMeta(mesh: BABYLON.Mesh, index: number): Meta
{
  const meta = mesh.metadata as Meta;
  if (meta === null) return null;
  if (meta.field === "spot")
  {
    if (index < 0) return meta;
    const spot = D.view.codespace?.spots[index];
    return spot !== undefined && spot.look === meta.look && spot.sink < 0.985 && opShown(spot.name) ? { op: spot.name } : null;
  }
  if (meta.field === "pool")
  {
    const spot = D.view.codespace?.pool.find((box) => box.mesh === mesh)?.spot;
    return spot != null && spot.sink < 0.985 && opShown(spot.name) ? { op: spot.name } : null;
  }
  if (meta.field === "datum")
  {
    if (index < 0) return meta;
    const datum = D.view.codespace?.data[index];
    return datum !== undefined && dataShown(datum.name) ? { datum: datum.name } : null;
  }
  return meta;
}

export function designHover(x: number, y: number): void
{
  if (!isDesign() || !D.view.codespace) return;
  const hit = scene.pick(x, y, (mesh, index) =>
  {
    const meta = pickMeta(mesh, index);
    if (meta === null) return false;
    if (meta.field !== undefined) return true;
    return meta.op !== undefined || meta.datum !== undefined;
  });
  const meta = hit.hit ? pickMeta(hit.pickedMesh, hit.thinInstanceIndex) : null;
  const next: Choice = meta?.op !== undefined ? { kind: "op", name: meta.op } : meta?.datum !== undefined ? { kind: "datum", name: meta.datum } : null;
  if (next === null)
  {
    if (D.hover.hoverFromMap && D.hover.gapSince === null) D.hover.gapSince = performance.now();
    return;
  }
  D.hover.gapSince = null;
  D.hover.hoverFromMap = true;
  if (next.kind !== D.hover.hovered?.kind || next.name !== D.hover.hovered?.name) setHovered(next);
}

export function designTap(): boolean
{
  if (!isDesign()) return false;
  if (pickFloor(scene.pointerX, scene.pointerY) !== null) return false;
  const file = pickFile(scene.pointerX, scene.pointerY);
  if (file) { selectFile(file.node, file.file); return true; }
  const hit = scene.pick(scene.pointerX, scene.pointerY, (mesh, index) =>
  {
    // A custom predicate replaces Babylon's own enabled/pickable checks; a wall taken down for an
    // open subsystem says so in its metadata, and must not answer a tap.
    const meta = pickMeta(mesh, index);
    if (meta === null) return false;
    if (meta.field !== undefined) return true;
    if (meta.blocker !== undefined) return meta.up === true;
    return meta.op !== undefined ? opShown(meta.op) : meta.datum !== undefined && dataShown(meta.datum);
  });
  const meta = hit.hit ? pickMeta(hit.pickedMesh, hit.thinInstanceIndex) : null;
  // A closed subsystem's wall takes the tap and opens that subsystem. A data hexagon has no tray,
  // so it waits for any subsystem to be open.
  if (meta?.blocker !== undefined) { openSubsystem(meta.blocker); return true; }
  if (meta?.datum !== undefined) { if (trail.subsystem !== null) choose("datum", meta.datum); return true; }
  if (meta?.op !== undefined)
  {
    const subsystem = subsystemOf(meta.op);
    if (subsystem !== null && trail.subsystem !== subsystem) { openSubsystem(subsystem); return true; }
    setActive({ kind: "op", name: meta.op });
    return true;
  }
  const folder = folderUnderPointer();
  if (folder !== null) { toggleFolder(folder); return true; }
  const tray = trayAt();
  if (tray !== null && tray.subsystem !== null) { openSubsystem(tray.subsystem); return true; }
  stepBack();
  return true;
}

function groundUnderPointer(): { x: number; z: number } | null
{
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, BABYLON.Matrix.IdentityReadOnly, camera);
  if (Math.abs(ray.direction.y) < 1e-6) return null;
  const t = -ray.origin.y / ray.direction.y;
  if (t < 0) return null;
  return { x: ray.origin.x + ray.direction.x * t, z: ray.origin.z + ray.direction.z * t };
}

// The strips are merged meshes that cannot be picked, so the folder under the pointer is found on the ground plane.
function folderUnderPointer(): string | null
{
  if (!D.open.projection || trail.operation === null) return null;
  const at = groundUnderPointer();
  return at === null ? null : D.open.projection.folderAt(at.x, at.z);
}

export function designOverFolder(): boolean
{
  return isDesign() && folderUnderPointer() !== null;
}

function trayAt(): Tray | null
{
  if (!D.view.codespace) return null;
  const at = groundUnderPointer();
  if (at === null) return null;
  const x = at.x, z = at.z;
  return D.view.codespace.trays.find((tray) => Math.abs(x - tray.goal.x) <= tray.goal.w / 2 && Math.abs(z - tray.goal.z) <= tray.goal.d / 2) ?? null;
}
