import { Chosen, S, Render, RevealFiles, ChosenFilePath, IsDesign, IsPhone } from "../core/state.js";
import { Build } from "../render/city.js";
import { Select } from "../panels/info.js";
import { RevealOutliner, RenderOutliner } from "../panels/outliner.js";
import { DrillCrumbs, type DrillLevel } from "./drill.js";
import type { OpenKind } from "../data/flows.js";
import { Choice, HasOperations, OperationFiles, SubsystemOf, SystemOf, trail } from "./designconst.js";
import { D, Hooks, El, Unpin } from "./designstate.js";
import { DropSlabs } from "./drillsync.js";
import { FrameChoice, FrameSubsystem, FrameSystem } from "./framing.js";
import { ApplyActive } from "./choice.js";
import { DesignFiles, RenderSheet, SetRightTab } from "./sheet.js";

export function SetActive(nextChoice: Choice): void
{
  if (nextChoice !== null && nextChoice.kind === "op")
  {
    OpenOperation(nextChoice.name)
    return
  }
  if (trail.operation !== null) CloseOperation();
  D.hover.active = nextChoice;
  D.hover.chosenStep = null;
  D.hover.hoverStep = null;
  if (nextChoice !== null)
  {
    if (RevealFiles(DesignFiles(nextChoice)))
    {
      Build()
      RenderOutliner()
    }
    if (!IsPhone())
    {
      SetRightTab("design")
      RevealOutliner()
    }
  }
  RenderSheet();
  if (nextChoice !== null) FrameChoice(nextChoice);
}

// Opens a system, one level above a subsystem: its plate takes the tap, it frames its own trays, and its
// subsystems' names appear, where they were hidden while the system was closed.
export function OpenSystem(systemName: string): void
{
  if (trail.system === systemName && trail.subsystem === null && trail.operation === null) return;
  if (trail.operation !== null) CloseOperation();
  if (D.hover.active !== null) SetActive(null);
  trail.subsystem = null;
  trail.system = systemName;
  FrameSystem(systemName);
  ApplyActive();
  Render();
}

function CloseSystem(): void
{
  if (trail.system === null) return;
  CloseSubsystem();
  trail.system = null;
  FrameSystem(null);
  ApplyActive();
  Render();
}

export function OpenSubsystem(subsystemName: string): void
{
  if (trail.subsystem === subsystemName && trail.operation === null) return;
  if (trail.operation !== null) CloseOperation();
  if (D.hover.active !== null) SetActive(null);
  trail.subsystem = subsystemName;
  FrameSubsystem(subsystemName);
  ApplyActive();
  Render();
}

// Reaches a subsystem the way a tap does: the system holding it opens first, so a subsystem is never
// opened behind the back of its closed system.
export function ReachSubsystem(subsystemName: string): void
{
  const system = SystemOf(subsystemName);
  if (system !== null && trail.system !== system)
  {
    OpenSystem(system);
  }
  OpenSubsystem(subsystemName);
}

function CloseSubsystem(): void
{
  if (trail.subsystem === null) return;
  trail.subsystem = null;
  FrameSubsystem(null);
  ApplyActive();
  Render();
}

export function CloseOperation(): void
{
  if (trail.operation === null) return;
  trail.operation = null;
  if (D.hover.active?.kind === "op") D.hover.active = null;
  D.hover.chosenStep = null;
  D.hover.hoverStep = null;
  D.open.openFolders = null;
  D.open.framePending = false;
  D.open.projection?.Dispose();
  D.open.projection = null;
  D.open.projectionKey = "";
  D.open.projectedView = null;
  Unpin(D.pins.fileTags);
  D.pins.fileTags = [];
  DropSlabs();
  if (Chosen.file >= 0) Select(-1);
  FrameSubsystem(trail.subsystem);
  RenderSheet();
  Render();
}

function OpenOperation(operationName: string): void
{
  if (D.view.codespace === null || !D.view.codespace.spots.some((spot) => spot.name === operationName)) return;
  if (trail.operation === operationName)
  {
    CloseOperation()
    return
  }
  if (trail.operation !== null) CloseOperation();
  D.hover.active = { kind: "op", name: operationName };
  trail.operation = operationName;
  trail.subsystem = SubsystemOf(operationName);
  D.open.openFolders = null;
  D.hover.chosenStep = null;
  D.hover.hoverStep = null;
  D.open.framePending = true;
  D.open.projectionKey = "";
  D.open.projectedView = null;
  if (RevealFiles(OperationFiles(operationName)))
  {
    Build()
    RenderOutliner()
  }
  if (!IsPhone())
  {
    SetRightTab("design")
    RevealOutliner()
  }
  RenderSheet();
  Render();
}

// Opens what a tool named, the way a press on the map would, but without the gate over a subsystem:
// a tool asks for the thing itself. A repeat of what is already open is left alone, so a page that is
// told twice does not close it by accident.
function ApplyOpen(openKind: OpenKind, targetName: string): void
{
  if (openKind === "root")
  {
    if (D.hover.active !== null) SetActive(null);
    CloseOperation();
    CloseSystem();
    return;
  }
  if (openKind === "subsystem")
  {
    const system = SystemOf(targetName);
    if (system !== null && trail.system !== system) OpenSystem(system);
    if (trail.subsystem !== targetName || trail.operation !== null) OpenSubsystem(targetName);
    return;
  }
  if (openKind === "operation")
  {
    if (trail.operation === targetName) return;
    const subsystem = SubsystemOf(targetName);
    if (subsystem !== null && trail.subsystem !== subsystem) OpenSubsystem(subsystem);
    SetActive({ kind: "op", name: targetName });
    return;
  }
  if (D.hover.active?.kind !== "datum" || D.hover.active.name !== targetName) SetActive({ kind: "datum", name: targetName });
}

// A tool opens something on the campus. The campus may not be built yet, so the open waits
// for the build that draws it, the same way the ?operation= address does.
export function DesignOpen(openKind: OpenKind, targetName: string): void
{
  if (!HasOperations()) return;
  if (openKind !== "root" && (!IsDesign() || D.view.codespace === null))
  {
    EnterDesign()
    D.nav.pendingOpen = { kind: openKind, name: targetName }
    return
  }
  ApplyOpen(openKind, targetName);
}

// Switches from the city to the campus of operations, whichever way the page is looking at it.
function EnterDesign(): void
{
  if (D.nav.lens === "folders") Hooks.setLens("design");
  else if (!IsDesign()) Hooks.enterCodespace();
}

// Back out one level: an open file, then the opened operation, then the chosen data, then the open
// subsystem, then the open system.
export function StepBack(): boolean
{
  if (Chosen.file >= 0)
  {
    Select(-1);
    if (trail.operation !== null)
    {
      D.open.framePending = true
      D.open.projectionKey = ""
      D.open.projectedView = null
    }
    return true;
  }
  if (trail.operation !== null)
  {
    CloseOperation()
    return true
  }
  if (D.hover.active !== null)
  {
    SetActive(null)
    return true
  }
  if (trail.subsystem !== null)
  {
    CloseSubsystem()
    return true
  }
  if (trail.system !== null)
  {
    CloseSystem()
    return true
  }
  return false;
}

function PopTo(level: DrillLevel): void
{
  if (Chosen.file >= 0) Select(-1);
  if (level === "operation") return;
  if (trail.operation !== null) CloseOperation();
  if (D.hover.active !== null) SetActive(null);
  if (level === "system") CloseSubsystem();
  if (level === "codespace") CloseSystem();
  RenderSheet();
}

let floatingCrumbs!: HTMLDivElement;
let crumbsKey = "";

export function SyncCrumbs(): void
{
  if (!HasOperations()) return;
  const host = document.getElementById("crumbs") ?? floatingCrumbs;
  const file = ChosenFilePath();
  const items = DrillCrumbs({ system: trail.system, subsystem: trail.subsystem, operation: trail.operation, file }, SubsystemOf, S.repoName, SystemOf);
  const signature = JSON.stringify(items) + (host === floatingCrumbs ? "f" : "");
  if (signature === crumbsKey) return;
  crumbsKey = signature;
  floatingCrumbs.hidden = host !== floatingCrumbs || items.length < 2;
  host.replaceChildren();
  for (const [position, item] of items.entries())
  {
    if (position > 0) host.appendChild(El("span", "/", "crumb-sep"));
    const here = position === items.length - 1;
    const crumb = El("a", item.label, "crumb" + (item.pop === "subsystem" ? " subsystem" : item.pop === "system" ? " system" : "") + (here ? " here" : ""));
    if (!here) crumb.addEventListener("click", () => PopTo(item.pop));
    host.appendChild(crumb);
  }
}

// Register with the campus at boot; it calls through Hooks rather than importing this file, and the
// breadcrumbs reach the lenses the same way, so neither side imports the other.
export function RegisterNav(): void
{
  floatingCrumbs = document.createElement("div");
  floatingCrumbs.id = "design-crumbs";
  floatingCrumbs.hidden = true;
  document.body.appendChild(floatingCrumbs);
  Hooks.setActive = SetActive;
  Hooks.stepBack = StepBack;
  Hooks.closeOperation = CloseOperation;
  Hooks.designOpen = DesignOpen;
  Hooks.applyOpen = ApplyOpen;
  Hooks.openOperation = OpenOperation;
  Hooks.syncCrumbs = SyncCrumbs;
}
