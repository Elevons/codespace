import { IsDesign } from "../core/state.js";
import { scene, camera } from "../render/scene.js";
import { PickFile } from "../render/boxes.js";
import { SelectFile } from "../panels/info.js";
import { PickFloor } from "../render/floors.js";
import { Choice, SubsystemOf, trail, SpotSinkLimit } from "./designconst.js";
import { D, ITray, DataShown, OpShown } from "./designstate.js";
import { ToggleFolder } from "./drillsync.js";
import { Choose, SetHovered } from "./choice.js";
import { OpenSubsystem, OpenSystem, ReachSubsystem, SetActive, StepBack } from "./nav.js";

interface IPickTarget { op?: string; datum?: string; blocker?: string; up?: boolean; field?: "spot" | "datum" | "pool"; look?: string }
type Meta = IPickTarget | null;

// What a pick landed on. A building or a hexagon is one mesh of copies, so the mesh names the kind and
// the copy's own index names the thing; every other mesh answers for itself.
function PickMeta(mesh: BABYLON.Mesh, index: number): Meta
{
  const meta = mesh.metadata as Meta;
  if (meta === null) return null;
  if (meta.field === "spot")
  {
    if (index < 0) return meta;
    const spot = D.view.codespace?.spots[index];
    return spot !== undefined && spot.look === meta.look && spot.sink < SpotSinkLimit && OpShown(spot.name) ? { op: spot.name } : null;
  }
  if (meta.field === "pool")
  {
    const spot = D.view.codespace?.pool.find((box) => box.mesh === mesh)?.spot;
    return spot !== undefined && spot !== null && spot.sink < SpotSinkLimit && OpShown(spot.name) ? { op: spot.name } : null;
  }
  if (meta.field === "datum")
  {
    if (index < 0) return meta;
    const datum = D.view.codespace?.data[index];
    return datum !== undefined && DataShown(datum.name) ? { datum: datum.name } : null;
  }
  return meta;
}

export function DesignHover(screenX: number, screenY: number): void
{
  if (!IsDesign() || D.view.codespace === null) return;
  const hit = scene.pick(screenX, screenY, (mesh, index) =>
  {
    const meta = PickMeta(mesh, index);
    if (meta === null) return false;
    if (meta.field !== undefined) return true;
    return meta.op !== undefined || meta.datum !== undefined;
  });
  const meta = hit.hit ? PickMeta(hit.pickedMesh, hit.thinInstanceIndex) : null;
  let next: Choice = null;
  if (meta?.op !== undefined) next = { kind: "op", name: meta.op };
  else if (meta?.datum !== undefined) next = { kind: "datum", name: meta.datum };
  if (next === null)
  {
    if (D.hover.hoverFromMap && D.hover.gapSince === null) D.hover.gapSince = performance.now();
    return;
  }
  D.hover.gapSince = null;
  D.hover.hoverFromMap = true;
  if (next.kind !== D.hover.hovered?.kind || next.name !== D.hover.hovered?.name) SetHovered(next);
}

export function DesignTap(): boolean
{
  if (!IsDesign()) return false;
  if (PickFloor(scene.pointerX, scene.pointerY) !== null) return false;
  const file = PickFile(scene.pointerX, scene.pointerY);
  if (file !== null)
  {
    SelectFile(file.node, file.file)
    return true
  }
  const hit = scene.pick(scene.pointerX, scene.pointerY, (mesh, index) =>
  {
    // A custom predicate replaces Babylon's own enabled/pickable checks; a wall taken down for an
    // open subsystem says so in its metadata, and must not answer a tap.
    const meta = PickMeta(mesh, index);
    if (meta === null) return false;
    if (meta.field !== undefined) return true;
    if (meta.blocker !== undefined) return meta.up === true;
    return meta.op !== undefined ? OpShown(meta.op) : meta.datum !== undefined && DataShown(meta.datum);
  });
  const meta = hit.hit ? PickMeta(hit.pickedMesh, hit.thinInstanceIndex) : null;
  // A closed group's wall takes the tap and opens that group: a system's wall opens the system, a tray's
  // wall opens the subsystem (which only stands while its system is open). A data hexagon has no tray,
  // so it waits for any subsystem to be open.
  if (meta?.blocker !== undefined)
  {
    if (meta.blocker.startsWith("system:"))
    {
      OpenSystem(meta.blocker.slice("system:".length))
    }
    else
    {
      OpenSubsystem(meta.blocker)
    }
    return true
  }
  if (meta?.datum !== undefined)
  {
    if (trail.subsystem !== null) Choose("datum", meta.datum)
    return true
  }
  if (meta?.op !== undefined)
  {
    const subsystem = SubsystemOf(meta.op);
    if (subsystem !== null && trail.subsystem !== subsystem)
    {
      ReachSubsystem(subsystem)
      return true
    }
    SetActive({ kind: "op", name: meta.op });
    return true;
  }
  const folder = FolderUnderPointer();
  if (folder !== null)
  {
    ToggleFolder(folder)
    return true
  }
  const tray = TrayAt();
  if (tray !== null && tray.subsystem !== null)
  {
    ReachSubsystem(tray.subsystem)
    return true
  }
  StepBack();
  return true;
}

function GroundUnderPointer(): { x: number; z: number } | null
{
  const ray = scene.createPickingRay(scene.pointerX, scene.pointerY, BABYLON.Matrix.IdentityReadOnly, camera);
  if (Math.abs(ray.direction.y) < 1e-6) return null;
  const t = -ray.origin.y / ray.direction.y;
  if (t < 0) return null;
  return { x: ray.origin.x + ray.direction.x * t, z: ray.origin.z + ray.direction.z * t };
}

// The strips are merged meshes that cannot be picked, so the folder under the pointer is found on the ground plane.
function FolderUnderPointer(): string | null
{
  if (D.open.projection === null || trail.operation === null) return null;
  const at = GroundUnderPointer();
  return at === null ? null : D.open.projection.FolderAt(at.x, at.z);
}

export function DesignOverFolder(): boolean
{
  return IsDesign() && FolderUnderPointer() !== null;
}

function TrayAt(): ITray | null
{
  if (D.view.codespace === null) return null;
  const at = GroundUnderPointer();
  if (at === null) return null;
  const x = at.x, z = at.z;
  return D.view.codespace.trays.find((tray) => Math.abs(x - tray.goal.x) <= tray.goal.w / 2 && Math.abs(z - tray.goal.z) <= tray.goal.d / 2) ?? null;
}
