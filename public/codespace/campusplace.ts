import { S } from "../core/state.js";
import { V3, scene, glow } from "../render/scene.js";
import { setDesignBounds } from "../render/meshes.js";
import { codespaceLayout, dataCells } from "./codespace.js";
import { Box, BuildingGap, DatumLook, SpotLook, trail } from "./designconst.js";
import { ChurnTint, Codespace, D, EdgeHot, PooledBox, PulseTint, RoofColor, SideColor, dataShown, opShown } from "./designstate.js";
import { paintBuilding } from "./campusbuild.js";
import { relatedNames, spotlightNow } from "./choice.js";
import { OpPulseGreen, pulseShare } from "./pulses.js";

export function placeGoals(at: Codespace, snap: boolean): void
{
  const open = trail.operation !== null && D.open.openFoot !== null && D.open.openFoot.name === trail.operation ? D.open.openFoot : null;
  const out = codespaceLayout({
    operations: at.spots.map((spot) => ({ name: spot.name, subsystem: spot.subsystem, files: spot.count })),
    open: open ? { name: open.name, width: open.width, depth: open.depth } : null,
    box: Box,
    gap: BuildingGap,
  });
  for (const spot of at.spots)
  {
    const cell = out.buildings.get(spot.name);
    if (!cell) continue;
    spot.goalX = cell.x; spot.goalZ = cell.z; spot.height = cell.height;
    spot.sinkGoal = open !== null && open.name === spot.name ? 1 : 0;
    if (snap) { spot.x = cell.x; spot.z = cell.z; spot.sink = spot.sinkGoal; }
  }
  out.trays.forEach((one, i) =>
  {
    const tray = at.trays[i];
    if (!tray) return;
    tray.goal = { x: one.x, z: one.z, w: one.width, d: one.depth };
    if (snap) { tray.x = one.x; tray.z = one.z; tray.w = one.width; tray.d = one.depth; }
  });
  const users = (name: string): { x: number; z: number }[] => at.spots
    .filter((spot) => { const op = S.DESIGN.operations[spot.name]; return op !== undefined && (op.reads.includes(name) || op.writes.includes(name)); })
    .map((spot) => ({ x: spot.goalX, z: spot.goalZ }));
  const block = dataCells(out.bounds, at.data.map((datum) => ({ name: datum.name, users: users(datum.name) })));
  for (const cell of block.cells)
  {
    const datum = at.data.find((one) => one.name === cell.name);
    if (!datum) continue;
    datum.goalX = cell.x; datum.goalZ = cell.z;
    if (snap) { datum.x = cell.x; datum.z = cell.z; }
  }
  const bounds = block.bounds;
  at.bounds = bounds;
  at.version++;
  glideForce = true;
  setDesignBounds({ min: new V3(bounds.minX - 2, 0, bounds.minZ - 2), max: new V3(bounds.maxX + 2, 4, bounds.maxZ + 2) });
}

// The invisible walls: one per subsystem tray, the size of the tray and the height of its tallest
// building. A closed subsystem's wall takes the tap; an open one's is out of the way.
export function syncBlockers(at: Codespace): void
{
  const tall = new Map<string, number>();
  const shown = new Set<string>();
  for (const spot of at.spots)
  {
    if (spot.subsystem === null) continue;
    tall.set(spot.subsystem, Math.max(tall.get(spot.subsystem) ?? 0.6, spot.height));
    if (opShown(spot.name)) shown.add(spot.subsystem);
  }
  for (const tray of at.trays)
  {
    const wall = tray.blocker;
    if (wall === null || tray.subsystem === null) continue;
    // Stand clear above the tallest building: a building's own top face is lifted a little, and a
    // wall of exactly that height would let a tap on that face reach the building.
    const height = (tall.get(tray.subsystem) ?? 0.6) + 0.6;
    wall.scaling.set(Math.max(0.001, tray.w), height, Math.max(0.001, tray.d));
    wall.position.set(tray.x, height / 2, tray.z);
    const up = trail.subsystem !== tray.subsystem && shown.has(tray.subsystem);
    wall.setEnabled(up);
    wall.isPickable = up;
    wall.metadata = { blocker: tray.subsystem, up };
  }
}

let lastGlide = performance.now();
let glideForce = true;
export function glide(at: Codespace): boolean
{
  const now = performance.now();
  const share = 1 - Math.pow(0.0004, Math.min(0.1, (now - lastGlide) / 1000));
  lastGlide = now;
  let moved = glideForce;
  glideForce = false;
  const step = (from: number, to: number): number =>
  {
    const next = Math.abs(to - from) < 0.002 ? to : from + (to - from) * share;
    if (next !== from) moved = true;
    return next;
  };
  for (const spot of at.spots)
  {
    spot.x = step(spot.x, spot.goalX); spot.z = step(spot.z, spot.goalZ); spot.sink = step(spot.sink, spot.sinkGoal);
  }
  for (const tray of at.trays)
  {
    tray.x = step(tray.x, tray.goal.x); tray.z = step(tray.z, tray.goal.z); tray.w = step(tray.w, tray.goal.w); tray.d = step(tray.d, tray.goal.d);
  }
  for (const datum of at.data)
  {
    datum.x = step(datum.x, datum.goalX); datum.z = step(datum.z, datum.goalZ);
  }
  if (!moved) return false;
  for (const tray of at.trays)
  {
    tray.plate.scaling.set(tray.w, 1, tray.d);
    tray.plate.position.set(tray.x, 0, tray.z);
    tray.edge.scaling.set(tray.w, 1, tray.d);
    tray.edge.position.set(tray.x, 0.01, tray.z);
  }
  return true;
}

// The Churn lens tints each building by how much change its files hold.
function lensHeat(): Map<string, number>
{
  return D.nav.lens === "churn" ? D.view.heat : new Map<string, number>();
}

// The buildings and the trays the agent is working on, in its own colours, with the flicker it shows in.

const tintColor = (base: BABYLON.Color3, r: number, g: number, b: number): BABYLON.Color3 => new BABYLON.Color3(base.r * r, base.g * g, base.b * b);

// The pooled building for the n-th standout this pass, made on first need and kept for the campus's life.
function pooledBox(at: Codespace, n: number): PooledBox
{
  const have = at.pool[n];
  if (have) return have;
  const name = "codespace-building-pooled-" + n;
  const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
  const material = new BABYLON.StandardMaterial(name, scene);
  material.disableLighting = true;
  material.emissiveColor = BABYLON.Color3.White();
  material.diffuseColor = BABYLON.Color3.Black();
  material.specularColor = BABYLON.Color3.Black();
  mesh.material = material;
  mesh.metadata = { field: "pool" };
  mesh.isPickable = true;
  paintBuilding(mesh, SideColor, RoofColor);
  mesh.enableEdgesRendering();
  mesh.edgesColor = new BABYLON.Color4(EdgeHot.r, EdgeHot.g, EdgeHot.b, EdgeHot.a);
  glow.addExcludedMesh(mesh);
  at.meshes.push(mesh);
  at.materials.push(material);
  const box: PooledBox = { mesh, spot: null, worn: null };
  at.pool.push(box);
  return box;
}

// Writes the campus into its buffers: every building and hexagon into the look it wears now, at the
// place it stands. A copy is written only when its place or its look has changed, so a settled campus
// sends nothing to the GPU.
export function placeCampus(at: Codespace, moved: boolean): void
{
  const now = performance.now();
  const focus = D.hover.active ?? D.hover.hovered;
  const related = relatedNames(focus);
  const lit = spotlightNow();
  const values = lensHeat();
  const most = Math.max(1, ...values.values());
  const operation = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : undefined;
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  let wrote = moved;

  for (const box of at.pool) box.spot = null;
  let pooled = 0;

  for (const spot of at.spots)
  {
    const tall = Math.max(0.001, spot.height * (1 - spot.sink));
    if (spot.sink > 0.985)
    {
      if (spot.look !== null) { for (const field of at.buildings.values()) field.batch.hide(spot.slot); spot.look = null; spot.worn = null; wrote = true; }
      continue;
    }
    const ghost = !opShown(spot.name);
    const scoped = lit === null || lit.has(spot.name);
    const touched = focus === null || (focus.kind === "op" ? focus.name === spot.name : related.has(spot.name));
    const on = focus?.kind === "op" && focus.name === spot.name;
    const pulse = pulseShare(spot.name, now);
    const standout = on || pulse > 0;
    const look: SpotLook = ghost || !scoped || !touched ? "dim" : spot.changed > 0 ? "changed" : "plain";
    // How much of its own colour the building keeps: a ghost of a filter stands far back, a building
    // outside the open subsystem less, one the choice does not touch a little.
    let r = 1, g = 1, b = 1;
    if (ghost) { r = g = b = 0.22; }
    else if (!scoped) { r = g = b = 0.45; }
    else if (!touched) { r = g = b = 0.62; }
    const churn = (values.get(spot.name) ?? 0) / most;
    if (churn > 0) { const k = churn * 0.8; r *= 1 + k * (ChurnTint.r - 1); g *= 1 + k * (ChurnTint.g - 1); b *= 1 + k * (ChurnTint.b - 1); }
    if (pulse > 0) { const k = (1 - pulse) ** 2; r *= 1 + k * (PulseTint.r - 1); g *= 1 + k * (PulseTint.g - 1); b *= 1 + k * (PulseTint.b - 1); }
    const agent = D.agent.agentBuildings.get(spot.name);
    if (agent !== undefined) { r *= 1 + agent.k * (agent.tint.r - 1); g *= 1 + agent.k * (agent.tint.g - 1); b *= 1 + agent.k * (agent.tint.b - 1); }
    const wasLook = spot.look;
    if (standout)
    {
      if (wasLook !== "pooled") { for (const field of at.buildings.values()) field.batch.hide(spot.slot); wrote = true; }
      const box = pooledBox(at, pooled++);
      box.spot = spot;
      box.mesh.setEnabled(true);
      box.mesh.position.set(spot.x, 0.02 + tall / 2, spot.z);
      box.mesh.scaling.set(Box, tall, Box);
      box.mesh.computeWorldMatrix(true); // a pick before the next render must see this transform, not the stale one
      const worn = box.worn;
      if (worn === null || worn[0] !== r || worn[1] !== g || worn[2] !== b)
      {
        paintBuilding(box.mesh, tintColor(SideColor, r, g, b), tintColor(RoofColor, r, g, b));
        box.worn = [r, g, b];
      }
      const edge = box.mesh.edgesColor;
      const hot = pulse > 0 ? OpPulseGreen : EdgeHot;
      edge.r = hot.r; edge.g = hot.g; edge.b = hot.b; edge.a = pulse > 0 ? 0.85 : 1;
      box.mesh.edgesWidth = pulse > 0 ? 5 + 5 * pulse : 8;
      spot.look = "pooled";
      spot.worn = null;
      continue;
    }
    if (wasLook !== look) for (const [name, field] of at.buildings) if (name !== look) field.batch.hide(spot.slot);
    const worn = spot.worn;
    if (moved || wasLook !== look || worn === null || worn[0] !== r || worn[1] !== g || worn[2] !== b)
    {
      const field = at.buildings.get(look)!;
      field.batch.place(spot.slot, spot.x, 0.02 + tall / 2, spot.z, Box, tall, Box);
      field.batch.paint(spot.slot, r, g, b);
      spot.worn = [r, g, b];
      spot.look = look;
      wrote = true;
    }
  }
  for (const box of at.pool) if (box.spot === null) box.mesh.setEnabled(false);
  for (const datum of at.data)
  {
    const ghost = !dataShown(datum.name);
    const on = !ghost && focus !== null && named.has(datum.name);
    const look: DatumLook = ghost ? "ghost" : on ? "lit" : "unlit";
    if (datum.look !== look) for (const [name, field] of at.dataFields) if (name !== look) field.batch.hide(datum.slot);
    if (moved || datum.look !== look)
    {
      const scale = on ? 1.18 : 1;
      at.dataFields.get(look)!.batch.place(datum.slot, datum.x, 0.18, datum.z, scale, 1, scale);
      datum.look = look;
      wrote = true;
    }
  }
  for (const field of at.buildings.values()) { field.batch.flush(); if (wrote) field.batch.refreshBounds(); }
  for (const field of at.dataFields.values()) { field.batch.flush(); if (wrote) field.batch.refreshBounds(); }
}
