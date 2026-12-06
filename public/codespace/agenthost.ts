import { S, inScene } from "../core/state.js";
import { V3 } from "../render/scene.js";
import type { IProjection } from "./projection.js";
import { subsystemOfPath } from "../core/subsystems.js";
import { agentVisible, registerAgentHost, AGENT_COLORS, cityDrawn } from "../render/agent.js";
import type { IAnchor, IDrawn, IPointerGroup } from "../core/pointers.js";
import type { IFollowGoal } from "../core/follow.js";
import { trail } from "./designconst.js";
import { D, Hooks, SideColor, Tray, listBody, opShown, tintOver } from "./designstate.js";
import { applyActive } from "./choice.js";

// ---- the agent ----

let agentStepKey = "";
let agentProjection: IProjection | null = null;
let agentFoldersFor: IProjection | null = null;
export const litTrays = new Set<Tray>();
const TrayBase = BABYLON.Color3.FromHexString("#0d1726");

// The operations that name a file, in the order the map lists them.
function operationsNaming(path: string): { name: string; subsystem: string | null; shown: boolean }[]
{
  if (!D.view.codespace) return [];
  const found: { name: string; subsystem: string | null; shown: boolean }[] = [];
  for (const spot of D.view.codespace.spots) if (spot.files.includes(path)) found.push({ name: spot.name, subsystem: spot.subsystem, shown: opShown(spot.name) });
  return found;
}

function agentDrawn(): IDrawn
{
  return {
    ...cityDrawn,
    campus: D.nav.lens !== "folders",
    operation: trail.operation,
    subsystem: trail.subsystem,
    fileBox: (path) => trail.operation !== null && D.open.openHome !== null && D.open.openHome.has(path) && S.fileRecords.has(path) && inScene(path),
    headerOfFolder: (folder) => trail.operation !== null && D.open.projectedView !== null && D.open.projectedView.drill.rows.some((row) => row.kind === "band" && row.folder === folder) ? folder : null,
    headerOf: (path) => trail.operation === null ? null : D.open.openHidden.get(path)?.band ?? null,
    operationsNaming,
    hasTray: (subsystem) => D.view.codespace?.trays.some((tray) => tray.subsystem === subsystem) ?? false,
    subsystemOf: (path) => subsystemOfPath(S.SUBSYSTEM_DEFS, path) ?? null,
  };
}

// Where an agent's pointer lands on the campus, when the thing is a building, a tray, or a folder header.
function agentWorld(anchor: IAnchor): BABYLON.Vector3 | null
{
  if (!D.view.codespace) return null;
  if (anchor.kind === "building")
  {
    const spot = D.view.codespace.spots.find((one) => one.name === anchor.name);
    return spot === undefined || spot.sink > 0.6 ? null : new V3(spot.x, 0.1 + spot.height * (1 - spot.sink), spot.z);
  }
  if (anchor.kind === "tray")
  {
    const tray = D.view.codespace.trays.find((one) => one.subsystem === anchor.name);
    return tray === undefined ? null : new V3(tray.x, 0.15, tray.z);
  }
  if (anchor.kind === "header" && trail.operation !== null && D.open.projectedView !== null)
  {
    const row = D.open.projectedView.drill.rows.find((one) => one.kind === "band" && one.folder === anchor.name);
    return row !== undefined && row.kind === "band" ? new V3(row.anchor.x, row.anchor.y, row.anchor.z) : null;
  }
  return null;
}

// The operation, or failing that the subsystem, that a file is in: what following the agent opens.
function agentGoal(given: string): IFollowGoal | null
{
  if (!D.view.codespace || D.nav.lens === "folders") return null;
  const path = given.replace(/\/+$/, "");
  const naming = operationsNaming(path).filter((one) => one.shown);
  const open = trail.operation === null ? undefined : naming.find((one) => one.name === trail.operation);
  const op = open ?? naming[0];
  if (op !== undefined) return { kind: "operation", name: op.name };
  if (operationsNaming(path).length > 0) return null;
  const subsystem = subsystemOfPath(S.SUBSYSTEM_DEFS, path);
  return subsystem !== undefined && D.view.codespace.trays.some((tray) => tray.subsystem === subsystem) ? { kind: "subsystem", name: subsystem } : null;
}

// Makes the buildings, trays, and folder headers under the agent's pointers glow in its colours. A
// building warms in its own fill, since a copy of its mesh cannot carry an outline colour of its own.
function lightAgent(groups: readonly IPointerGroup[]): void
{
  if (!D.view.codespace) return;
  const spots = new Map<string, BABYLON.Color3>(), trays = new Map<string, BABYLON.Color3>(), folders = new Set<string>();
  for (const group of groups)
  {
    const color = BABYLON.Color3.FromHexString(AGENT_COLORS[group.kind] ?? AGENT_COLORS.read);
    if (group.anchor.kind === "building" && !spots.has(group.anchor.name)) spots.set(group.anchor.name, color);
    else if (group.anchor.kind === "tray" && !trays.has(group.anchor.name)) trays.set(group.anchor.name, color);
    else if (group.anchor.kind === "header") folders.add(group.anchor.name);
  }
  const key = [...spots.keys()].join("|") + "#" + [...trays.keys()].join("|") + "#" + [...folders].join("|");
  if (key !== D.agent.agentShown || D.open.projection !== agentFoldersFor)
  {
    D.agent.agentShown = key;
    agentFoldersFor = D.open.projection;
    applyActive();
    D.open.projection?.agentFolders(folders);
    for (const tray of [...litTrays]) if (!trays.has(tray.subsystem ?? "")) { tray.material.emissiveColor = TrayBase; litTrays.delete(tray); }
  }
  const t = 0.5 + 0.5 * Math.sin(performance.now() / 260);
  D.agent.agentBuildings = new Map();
  for (const spot of D.view.codespace.spots)
  {
    const color = spots.get(spot.name);
    if (color === undefined || spot.sink >= 0.3 || !opShown(spot.name)) continue;
    D.agent.agentBuildings.set(spot.name, { tint: tintOver(SideColor, color, 1), k: 0.3 + 0.3 * t });
  }
  for (const tray of D.view.codespace.trays)
  {
    const color = tray.subsystem === null ? undefined : trays.get(tray.subsystem);
    if (color === undefined) continue;
    litTrays.add(tray);
    const mix = 0.22 + 0.18 * t;
    tray.material.emissiveColor = new BABYLON.Color3(TrayBase.r + (color.r - TrayBase.r) * mix, TrayBase.g + (color.g - TrayBase.g) * mix, TrayBase.b + (color.b - TrayBase.b) * mix);
  }
}

export function syncAgent(): void
{
  const path = D.nav.lens !== "folders" && agentVisible() ? S.agentCursor : null;
  const op = trail.operation === null ? undefined : S.DESIGN.operations[trail.operation];
  const stepIndexes = new Set<number>();
  if (op !== undefined && path !== null) op.steps.forEach((step, index) => { if (step.files.includes(path)) stepIndexes.add(index); });
  const stepKey = (trail.operation ?? "") + "|" + [...stepIndexes].join(",") + "|" + listBody.childElementCount;
  if (stepKey !== agentStepKey || agentProjection !== D.open.projection)
  {
    agentStepKey = stepKey;
    agentProjection = D.open.projection;
    D.open.projection?.agent(stepIndexes);
    listBody.querySelectorAll<HTMLElement>(".op-step").forEach((row, index) => row.classList.toggle("agent", stepIndexes.has(index)));
  }
}

// Follow drills the way the map's own press does, and on this page only: the subsystem first, then the operation.
// It registers at boot, not at import, so a bare side-effect import never decides when the agent host is ready.
export function registerAgent(): void
{
  registerAgentHost({
    drawn: agentDrawn,
    world: agentWorld,
    goalOf: agentGoal,
    open: (goal) => Hooks.designOpen(goal.kind, goal.name),
    light: lightAgent,
  });
}
