import { S } from "../core/state.js";
import { SystemOfSubsystems } from "../core/subsystems.js";
import { V3, scene, glow } from "../render/scene.js";
import { SetDesignBounds } from "../render/meshes.js";
import { CodespaceLayout, DataCells } from "./codespace.js";
import { Box, BuildingGap, Choice, DatumLook, SpotLook, SystemOf, trail, SpotSinkLimit } from "./designconst.js";
import { ChurnTint, D, DataShown, EdgeHot, ICodespace, IDatum, IPooledBox, ISpot, ITray, OpShown, PulseTint, RoofColor, SideColor } from "./designstate.js";
import { BuildingMaterial, PaintBuilding } from "./campusbuild.js";
import { RelatedNames, SpotlightNow } from "./choice.js";
import { OpPulseGreen, PulseShare } from "./pulses.js";

export function PlaceGoals(at: ICodespace, snap: boolean): void
{
  const open = trail.operation !== null && D.open.openFoot !== null && D.open.openFoot.name === trail.operation ? D.open.openFoot : null;
  const out = CodespaceLayout({
    operations: at.spots.map((spot) => ({ name: spot.name, subsystem: spot.subsystem, files: spot.count })),
    open: open ? { name: open.name, width: open.width, depth: open.depth } : null,
    systemOf: SystemOfSubsystems(S.SYSTEM_DEFS),
    box: Box,
    gap: BuildingGap,
  });
  for (const spot of at.spots)
  {
    const cell = out.buildings.get(spot.name);
    if (cell === undefined)
    {
      continue;
    }
    spot.goalX = cell.x; spot.goalZ = cell.z; spot.height = cell.height;
    spot.sinkGoal = open !== null && open.name === spot.name ? 1 : 0;
    if (snap)
    {
      spot.x = cell.x; spot.z = cell.z; spot.sink = spot.sinkGoal;
    }
  }
  for (let index = 0; index < out.trays.length; index++)
  {
    const one = out.trays[index];
    const tray: ITray | undefined = at.trays[index];
    if (tray === undefined)
    {
      continue;
    }
    tray.goal = { x: one.x, z: one.z, w: one.width, d: one.depth };
    if (snap)
    {
      tray.x = one.x; tray.z = one.z; tray.w = one.width; tray.d = one.depth;
    }
  }
  for (const pad of at.systems)
  {
    const one = out.systems.find((entry) => entry.name === pad.name);
    if (one === undefined)
    {
      continue;
    }
    pad.goal = { x: one.x, z: one.z, w: one.width, d: one.depth };
    if (snap)
    {
      pad.x = one.x; pad.z = one.z; pad.w = one.width; pad.d = one.depth;
    }
  }
  const Users = (name: string): { x: number; z: number }[] =>
  {
    return at.spots
      .filter((spot) =>
      {
        const operation = S.DESIGN.operations[spot.name];
        return operation !== undefined && (operation.reads.includes(name) || operation.writes.includes(name));
      })
      .map((spot) => ({ x: spot.goalX, z: spot.goalZ }));
  };
  const block = DataCells(out.bounds, at.data.map((datum) => ({ name: datum.name, users: Users(datum.name) })));
  for (const cell of block.cells)
  {
    const datum = at.data.find((one) => one.name === cell.name);
    if (datum === undefined)
    {
      continue;
    }
    datum.goalX = cell.x; datum.goalZ = cell.z;
    if (snap)
    {
      datum.x = cell.x; datum.z = cell.z;
    }
  }
  const bounds = block.bounds;
  at.bounds = bounds;
  at.version++;
  glideForce = true;
  SetDesignBounds({ min: new V3(bounds.minX - 2, 0, bounds.minZ - 2), max: new V3(bounds.maxX + 2, 4, bounds.maxZ + 2) });
}

// The invisible walls: one per subsystem tray, the size of the tray and the height of its tallest
// building, and one per system, over its whole plate. A closed group's wall takes the tap; an open one's
// is out of the way. A system's wall stands only while that system is closed, and then it wins the tap
// over the tray walls under it; once the system is open, the tray walls take over.
export function SyncBlockers(at: ICodespace): void
{
  const tall = new Map<string, number>();
  const shown = new Set<string>();
  for (const spot of at.spots)
  {
    if (spot.subsystem === null)
    {
      continue;
    }
    tall.set(spot.subsystem, Math.max(tall.get(spot.subsystem) ?? 0.6, spot.height));
    if (OpShown(spot.name))
    {
      shown.add(spot.subsystem);
    }
  }
  for (const tray of at.trays)
  {
    const wall = tray.blocker;
    if (wall === null || tray.subsystem === null)
    {
      continue;
    }
    // Stand clear above the tallest building: a building's own top face is lifted a little, and a
    // wall of exactly that height would let a tap on that face reach the building.
    const height = (tall.get(tray.subsystem) ?? 0.6) + 0.6;
    wall.scaling.set(Math.max(0.001, tray.w), height, Math.max(0.001, tray.d));
    wall.position.set(tray.x, height / 2, tray.z);
    // The wall stands while the subsystem is closed and its system is open, so a subsystem inside a
    // closed system is reached through that system first.
    const system = SystemOf(tray.subsystem);
    const up = trail.subsystem !== tray.subsystem && shown.has(tray.subsystem) && (system === null || trail.system === system);
    wall.setEnabled(up);
    wall.isPickable = up;
    wall.metadata = { blocker: tray.subsystem, up };
  }
  for (const pad of at.systems)
  {
    const wall = pad.blocker;
    if (wall === null)
    {
      continue;
    }
    // A closed system's wall clears every building on its plate, so a tap anywhere over the plate
    // reaches the system before a building's own top face.
    const height = 8;
    wall.scaling.set(Math.max(0.001, pad.w), height, Math.max(0.001, pad.d));
    wall.position.set(pad.x, height / 2, pad.z);
    const up = trail.system !== pad.name;
    wall.setEnabled(up);
    wall.isPickable = up;
    wall.metadata = { blocker: "system:" + pad.name, up };
  }
}

let lastGlide = performance.now();
let glideForce = true;
export function Glide(at: ICodespace): boolean
{
  const now = performance.now();
  const share = 1 - Math.pow(0.0004, Math.min(0.1, (now - lastGlide) / 1000));
  lastGlide = now;
  let moved = glideForce;
  glideForce = false;
  const Step = (from: number, to: number): number =>
  {
    const next = Math.abs(to - from) < 0.002 ? to : from + (to - from) * share;
    if (next !== from)
    {
      moved = true;
    }
    return next;
  };
  for (const spot of at.spots)
  {
    spot.x = Step(spot.x, spot.goalX); spot.z = Step(spot.z, spot.goalZ); spot.sink = Step(spot.sink, spot.sinkGoal);
  }
  for (const tray of at.trays)
  {
    tray.x = Step(tray.x, tray.goal.x); tray.z = Step(tray.z, tray.goal.z); tray.w = Step(tray.w, tray.goal.w); tray.d = Step(tray.d, tray.goal.d);
  }
  for (const pad of at.systems)
  {
    pad.x = Step(pad.x, pad.goal.x); pad.z = Step(pad.z, pad.goal.z); pad.w = Step(pad.w, pad.goal.w); pad.d = Step(pad.d, pad.goal.d);
  }
  for (const datum of at.data)
  {
    datum.x = Step(datum.x, datum.goalX); datum.z = Step(datum.z, datum.goalZ);
  }
  if (!moved)
  {
    return false;
  }
  for (const tray of at.trays)
  {
    tray.plate.scaling.set(tray.w, 1, tray.d);
    tray.plate.position.set(tray.x, 0, tray.z);
    tray.edge.scaling.set(tray.w, 1, tray.d);
    tray.edge.position.set(tray.x, 0.01, tray.z);
  }
  for (const pad of at.systems)
  {
    pad.plate.scaling.set(pad.w, 1, pad.d);
    pad.plate.position.set(pad.x, -0.02, pad.z);
    pad.edge.scaling.set(pad.w, 1, pad.d);
    pad.edge.position.set(pad.x, -0.012, pad.z);
  }
  return true;
}

// The Churn lens tints each building by how much change its files hold.
function LensHeat(): Map<string, number>
{
  return D.nav.lens === "churn" ? D.view.heat : new Map<string, number>();
}

const TintColor = (base: BABYLON.Color3, red: number, green: number, blue: number): BABYLON.Color3 => new BABYLON.Color3(base.r * red, base.g * green, base.b * blue);

// The pooled building for the n-th standout this pass, made on first need and kept for the campus's life.
function AcquirePooledBox(at: ICodespace, index: number): IPooledBox
{
  const have: IPooledBox | undefined = at.pool[index];
  if (have !== undefined)
  {
    return have;
  }
  const name = "codespace-building-pooled-" + index;
  const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
  const material = BuildingMaterial(name);
  mesh.material = material;
  mesh.metadata = { field: "pool" };
  mesh.isPickable = true;
  PaintBuilding(mesh, SideColor, RoofColor);
  mesh.enableEdgesRendering();
  mesh.edgesColor = new BABYLON.Color4(EdgeHot.r, EdgeHot.g, EdgeHot.b, EdgeHot.a);
  glow.addExcludedMesh(mesh);
  at.meshes.push(mesh);
  at.materials.push(material);
  const box: IPooledBox = { mesh, spot: null, worn: null };
  at.pool.push(box);
  return box;
}

interface ICampusPass
{
  now: number;
  focus: Choice;
  related: Set<string>;
  lit: Set<string> | null;
  named: Set<string>;
  values: Map<string, number>;
  most: number;
  moved: boolean;
  pooled: number;
}

// One building into the look it wears now, at the place it stands, and whether a copy was written.
function PlaceSpot(at: ICodespace, spot: ISpot, pass: ICampusPass): boolean
{
  const tall = Math.max(0.001, spot.height * (1 - spot.sink));
  if (spot.sink > SpotSinkLimit)
  {
    if (spot.look !== null)
    {
      for (const field of at.buildings.values())
      {
        field.batch.Hide(spot.slot);
      }
      spot.look = null;
      spot.worn = null;
      return true;
    }
    return false;
  }
  const ghost = !OpShown(spot.name);
  const scoped = pass.lit === null || pass.lit.has(spot.name);
  const touched = pass.focus === null || (pass.focus.kind === "op" ? pass.focus.name === spot.name : pass.related.has(spot.name));
  const on = pass.focus?.kind === "op" && pass.focus.name === spot.name;
  const pulse = PulseShare(spot.name, pass.now);
  const standout = on || pulse > 0;
  const look: SpotLook = ghost || !scoped || !touched ? "dim" : spot.changed > 0 ? "changed" : "plain";
  // How much of its own colour the building keeps: a ghost of a filter stands far back, a building
  // outside the open subsystem less, one the choice does not touch a little.
  let red = 1, green = 1, blue = 1;
  if (ghost)
  {
    red = green = blue = 0.22;
  }
  else if (!scoped)
  {
    red = green = blue = 0.45;
  }
  else if (!touched)
  {
    red = green = blue = 0.62;
  }
  const churn = (pass.values.get(spot.name) ?? 0) / pass.most;
  if (churn > 0)
  {
    const k = churn * 0.8;
    red *= 1 + k * (ChurnTint.r - 1); green *= 1 + k * (ChurnTint.g - 1); blue *= 1 + k * (ChurnTint.b - 1);
  }
  if (pulse > 0)
  {
    const k = (1 - pulse) ** 2;
    red *= 1 + k * (PulseTint.r - 1); green *= 1 + k * (PulseTint.g - 1); blue *= 1 + k * (PulseTint.b - 1);
  }
  const agent = D.agent.agentBuildings.get(spot.name);
  if (agent !== undefined)
  {
    red *= 1 + agent.k * (agent.tint.r - 1); green *= 1 + agent.k * (agent.tint.g - 1); blue *= 1 + agent.k * (agent.tint.b - 1);
  }
  const wasLook = spot.look;
  if (standout)
  {
    if (wasLook !== "pooled")
    {
      for (const field of at.buildings.values())
      {
        field.batch.Hide(spot.slot);
      }
    }
    const box = AcquirePooledBox(at, pass.pooled++);
    box.spot = spot;
    box.mesh.setEnabled(true);
    box.mesh.position.set(spot.x, 0.02 + tall / 2, spot.z);
    box.mesh.scaling.set(Box, tall, Box);
    box.mesh.computeWorldMatrix(true); // a pick before the next render must see this transform, not the stale one
    const worn = box.worn;
    if (worn === null || worn[0] !== red || worn[1] !== green || worn[2] !== blue)
    {
      PaintBuilding(box.mesh, TintColor(SideColor, red, green, blue), TintColor(RoofColor, red, green, blue));
      box.worn = [red, green, blue];
    }
    const edge = box.mesh.edgesColor;
    const hot = pulse > 0 ? OpPulseGreen : EdgeHot;
    edge.r = hot.r; edge.g = hot.g; edge.b = hot.b; edge.a = pulse > 0 ? 0.85 : 1;
    box.mesh.edgesWidth = pulse > 0 ? 5 + 5 * pulse : 8;
    spot.look = "pooled";
    spot.worn = null;
    return wasLook !== "pooled";
  }
  if (wasLook !== look)
  {
    for (const [name, field] of at.buildings)
    {
      if (name !== look)
      {
        field.batch.Hide(spot.slot);
      }
    }
  }
  const worn = spot.worn;
  if (pass.moved || wasLook !== look || worn === null || worn[0] !== red || worn[1] !== green || worn[2] !== blue)
  {
    const field = at.buildings.get(look)!;
    field.batch.Place(spot.slot, spot.x, 0.02 + tall / 2, spot.z, Box, tall, Box);
    field.batch.Paint(spot.slot, red, green, blue);
    spot.worn = [red, green, blue];
    spot.look = look;
    return true;
  }
  return false;
}

// One hexagon into the look it wears now, and whether a copy was written.
function PlaceDatum(at: ICodespace, datum: IDatum, pass: ICampusPass): boolean
{
  const ghost = !DataShown(datum.name);
  const on = !ghost && pass.focus !== null && pass.named.has(datum.name);
  const look: DatumLook = ghost ? "ghost" : on ? "lit" : "unlit";
  if (datum.look !== look)
  {
    for (const [name, field] of at.dataFields)
    {
      if (name !== look)
      {
        field.batch.Hide(datum.slot);
      }
    }
  }
  if (pass.moved || datum.look !== look)
  {
    const scale = on ? 1.18 : 1;
    at.dataFields.get(look)!.batch.Place(datum.slot, datum.x, 0.18, datum.z, scale, 1, scale);
    datum.look = look;
    return true;
  }
  return false;
}

// Writes the campus into its buffers: every building and hexagon into the look it wears now, at the
// place it stands. A copy is written only when its place or its look has changed, so a settled campus
// sends nothing to the GPU.
export function PlaceCampus(at: ICodespace, moved: boolean): void
{
  const focus = D.hover.active ?? D.hover.hovered;
  const operation = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : undefined;
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  const values = LensHeat();
  const pass: ICampusPass = {
    now: performance.now(),
    focus,
    related: RelatedNames(focus),
    lit: SpotlightNow(),
    named,
    values,
    most: Math.max(1, ...values.values()),
    moved,
    pooled: 0,
  };
  for (const box of at.pool)
  {
    box.spot = null;
  }
  let wrote = moved;

  for (const spot of at.spots)
  {
    if (PlaceSpot(at, spot, pass))
    {
      wrote = true;
    }
  }
  for (const box of at.pool)
  {
    if (box.spot === null)
    {
      box.mesh.setEnabled(false);
    }
  }
  for (const datum of at.data)
  {
    if (PlaceDatum(at, datum, pass))
    {
      wrote = true;
    }
  }
  for (const field of at.buildings.values())
  {
    field.batch.Flush();
    if (wrote)
    {
      field.batch.RefreshBounds();
    }
  }
  for (const field of at.dataFields.values())
  {
    field.batch.Flush();
    if (wrote)
    {
      field.batch.RefreshBounds();
    }
  }
}
