import { S, InScene } from "../core/state.js";
import { TrayBaseHex } from "../core/tags.js";
import { V3 } from "../render/scene.js";
import type { IProjection } from "./projection.js";
import { SubsystemOfPath } from "../core/subsystems.js";
import { AgentVisible, RegisterAgentHost, AGENT_COLORS, SHOWN_COLOR, cityDrawn } from "../render/agent.js";
import type { IAnchor, IDrawn, IPointerGroup } from "../core/pointers.js";
import { PickOperation, type IFollowGoal } from "../core/follow.js";
import { trail } from "./designconst.js";
import { D, Hooks, SideColor, ITray, listBody, OpShown, TintOver } from "./designstate.js";
import { ApplyActive } from "./choice.js";

// ---- the agent ----

let agentStepKey = "";
let agentProjection: IProjection | null = null;
let agentFoldersFor: IProjection | null = null;
export const litTrays = new Set<ITray>();
const TrayBase = BABYLON.Color3.FromHexString(TrayBaseHex);

interface IOperationName
{
  name: string;
  subsystem: string | null;
  shown: boolean;
}

// The operations that name a file, in the order the map lists them.
function OperationsNaming(path: string): IOperationName[]
{
  if (D.view.codespace === null)
  {
    return [];
  }
  const found: IOperationName[] = [];
  for (const spot of D.view.codespace.spots)
  {
    if (spot.files.includes(path))
    {
      found.push({ name: spot.name, subsystem: spot.subsystem, shown: OpShown(spot.name) });
    }
  }
  return found;
}

function AgentDrawn(): IDrawn
{
  return {
    ...cityDrawn,
    campus: D.nav.lens !== "folders",
    operation: trail.operation,
    subsystem: trail.subsystem,
    fileBox: (path) => trail.operation !== null && D.open.openHome !== null && D.open.openHome.has(path) && S.fileRecords.has(path) && InScene(path),
    headerOfFolder: (folder) => trail.operation !== null && D.open.projectedView !== null && D.open.projectedView.drill.rows.some((row) => row.kind === "band" && row.folder === folder) ? folder : null,
    headerOf: (path) => trail.operation === null ? null : D.open.openHidden.get(path)?.band ?? null,
    operationsNaming: OperationsNaming,
    hasTray: (subsystem) => D.view.codespace?.trays.some((tray) => tray.subsystem === subsystem) ?? false,
    subsystemOf: (path) => SubsystemOfPath(S.SUBSYSTEM_DEFS, path) ?? null,
  };
}

// Where an agent's pointer lands on the campus, when the thing is a building, a tray, or a folder header.
function AgentWorld(anchor: IAnchor): BABYLON.Vector3 | null
{
  if (D.view.codespace === null)
  {
    return null;
  }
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
function AgentGoal(given: string): IFollowGoal | null
{
  if (D.view.codespace === null || D.nav.lens === "folders")
  {
    return null;
  }
  const path = given.replace(/\/+$/, "");
  const naming = OperationsNaming(path).filter((one) => one.shown);
  const open = trail.operation === null ? undefined : naming.find((one) => one.name === trail.operation);
  const operation = open ?? naming[0];
  if (operation !== undefined)
  {
    return { kind: "operation", name: operation.name };
  }
  if (OperationsNaming(path).length > 0)
  {
    return null;
  }
  const subsystem = SubsystemOfPath(S.SUBSYSTEM_DEFS, path);
  return subsystem !== undefined && D.view.codespace.trays.some((tray) => tray.subsystem === subsystem) ? { kind: "subsystem", name: subsystem } : null;
}

// Opens the operation that holds the most shown files, or the root when none does, so the shown files are
// drawn in place rather than as specks. Undefined when the campus cannot be opened this way.
function OpenShown(paths: readonly string[]): string | null | undefined
{
  if (D.view.codespace === null || D.view.codespace.spots.length === 0 || D.nav.lens === "folders")
  {
    return undefined;
  }
  const name = PickOperation(paths, OperationsNaming, trail.operation);
  Hooks.designOpen(name === null ? "root" : "operation", name ?? "");
  return name;
}

// Makes the buildings, trays, and folder headers that stand for the files in play glow: the files under
// an agent's pointers, in its colours, and the files the map is asked to show (a tool's show), in the
// route colour, so a highlight drawn for the city's file boxes reads on the campus lenses too. A building
// warms in its own fill, since a copy of its mesh cannot carry an outline colour of its own.
function LightAgent(groups: readonly IPointerGroup[]): void
{
  if (D.view.codespace === null)
  {
    return;
  }
  const spots = new Map<string, BABYLON.Color3>();
  const trays = new Map<string, BABYLON.Color3>();
  const folders = new Set<string>();
  const Add = (anchor: IAnchor, hex: string): void =>
  {
    const color = BABYLON.Color3.FromHexString(hex);
    if (anchor.kind === "building")
    {
      if (!spots.has(anchor.name))
      {
        spots.set(anchor.name, color);
      }
    }
    else if (anchor.kind === "tray")
    {
      if (!trays.has(anchor.name))
      {
        trays.set(anchor.name, color);
      }
    }
    else if (anchor.kind === "header")
    {
      folders.add(anchor.name);
    }
  };
  for (const group of groups)
  {
    Add(group.anchor, AGENT_COLORS[group.kind] ?? AGENT_COLORS.read);
  }
  // The files the map is asked to show (a tool's show) light the building that names each one and its
  // subsystem's tray, in the route colour, so a highlight drawn for the city's file boxes reads on the
  // campus lenses too. Found by one pass over the spots, not an anchor resolved for every path, so a long
  // route stays cheap. A shown file in an open operation lights its own box there, and adds nothing here.
  const shown = S.trace;
  if (shown !== null && shown.set.size > 0)
  {
    const routed = BABYLON.Color3.FromHexString(SHOWN_COLOR);
    for (const spot of D.view.codespace.spots)
    {
      if (!spots.has(spot.name) && spot.files.some((path) => shown.set.has(path)))
      {
        spots.set(spot.name, routed);
      }
    }
    const trayed = new Set(D.view.codespace.trays.map((tray) => tray.subsystem));
    for (const path of shown.set)
    {
      const subsystem = SubsystemOfPath(S.SUBSYSTEM_DEFS, path);
      if (subsystem !== undefined && trayed.has(subsystem) && !trays.has(subsystem))
      {
        trays.set(subsystem, routed);
      }
    }
  }
  const key = [...spots.keys()].join("|") + "#" + [...trays.keys()].join("|") + "#" + [...folders].join("|");
  if (key !== D.agent.agentShown || D.open.projection !== agentFoldersFor)
  {
    D.agent.agentShown = key;
    agentFoldersFor = D.open.projection;
    ApplyActive();
    D.open.projection?.AgentFolders(folders);
    for (const tray of [...litTrays])
    {
      if (!trays.has(tray.subsystem ?? ""))
      {
        tray.material.emissiveColor = TrayBase;
        litTrays.delete(tray);
      }
    }
  }
  const phase = 0.5 + 0.5 * Math.sin(performance.now() / 260);
  D.agent.agentBuildings = new Map();
  for (const spot of D.view.codespace.spots)
  {
    const color = spots.get(spot.name);
    if (color === undefined || spot.sink >= 0.3 || !OpShown(spot.name))
    {
      continue;
    }
    D.agent.agentBuildings.set(spot.name, { tint: TintOver(SideColor, color, 1), k: 0.3 + 0.3 * phase });
  }
  for (const tray of D.view.codespace.trays)
  {
    const color = tray.subsystem === null ? undefined : trays.get(tray.subsystem);
    if (color === undefined)
    {
      continue;
    }
    litTrays.add(tray);
    const mix = 0.22 + 0.18 * phase;
    tray.material.emissiveColor = new BABYLON.Color3(TrayBase.r + (color.r - TrayBase.r) * mix, TrayBase.g + (color.g - TrayBase.g) * mix, TrayBase.b + (color.b - TrayBase.b) * mix);
  }
}

export function SyncAgent(): void
{
  const path = D.nav.lens !== "folders" && AgentVisible() ? S.agentCursor : null;
  const operation = trail.operation === null ? undefined : S.DESIGN.operations[trail.operation];
  const stepIndexes = new Set<number>();
  if (operation !== undefined && path !== null)
  {
    for (let index = 0; index < operation.steps.length; index++)
    {
      if (operation.steps[index].files.includes(path))
      {
        stepIndexes.add(index);
      }
    }
  }
  const stepKey = (trail.operation ?? "") + "|" + [...stepIndexes].join(",") + "|" + listBody.childElementCount;
  if (stepKey !== agentStepKey || agentProjection !== D.open.projection)
  {
    agentStepKey = stepKey;
    agentProjection = D.open.projection;
    D.open.projection?.Agent(stepIndexes);
    listBody.querySelectorAll<HTMLElement>(".op-step").forEach((row, index) => row.classList.toggle("agent", stepIndexes.has(index)));
  }
}

// Follow drills the way the map's own press does, and on this page only: the subsystem first, then the operation.
// It registers at boot, not at import, so a bare side-effect import never decides when the agent host is ready.
export function RegisterAgent(): void
{
  RegisterAgentHost({
    drawn: AgentDrawn,
    world: AgentWorld,
    goalOf: AgentGoal,
    open: (goal) => Hooks.designOpen(goal.kind, goal.name),
    openShown: OpenShown,
    light: LightAgent,
  });
}
