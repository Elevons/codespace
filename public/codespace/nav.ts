import { S, render, revealFiles, filePath, isDesign } from "../core/state.js";
import { build } from "../render/city.js";
import { revealOutliner, renderOutliner, select } from "../panels/panels.js";
import { drillCrumbs, type DrillLevel } from "./drill.js";
import type { OpenKind } from "../data/flows.js";
import { Choice, hasOperations, operationFiles, subsystemOf, trail } from "./designconst.js";
import { D, Hooks, el, phoneQuery, unpin } from "./designstate.js";
import { dropSlabs } from "./drillsync.js";
import { frameChoice, frameSubsystem } from "./framing.js";
import { applyActive } from "./choice.js";
import { designFiles, renderSheet, setRightTab } from "./sheet.js";

export function setActive(next: Choice): void
{
  if (next !== null && next.kind === "op") { openOperation(next.name); return; }
  if (trail.operation !== null) closeOperation();
  D.hover.active = next;
  D.hover.chosenStep = null;
  D.hover.hoverStep = null;
  if (next !== null)
  {
    if (revealFiles(designFiles(next))) { build(); renderOutliner(); }
    if (!phoneQuery.matches) { setRightTab("design"); revealOutliner(); }
  }
  renderSheet();
  if (next !== null) frameChoice(next);
}

export function openSubsystem(name: string): void
{
  if (trail.subsystem === name && trail.operation === null) return;
  if (trail.operation !== null) closeOperation();
  if (D.hover.active !== null) setActive(null);
  trail.subsystem = name;
  frameSubsystem(name);
  applyActive();
  render();
}

function closeSubsystem(): void
{
  if (trail.subsystem === null) return;
  trail.subsystem = null;
  frameSubsystem(null);
  applyActive();
  render();
}

export function closeOperation(): void
{
  if (trail.operation === null) return;
  trail.operation = null;
  if (D.hover.active?.kind === "op") D.hover.active = null;
  D.hover.chosenStep = null;
  D.hover.hoverStep = null;
  D.open.openFolders = null;
  D.open.framePending = false;
  D.open.projection?.dispose();
  D.open.projection = null;
  D.open.projectionKey = "";
  D.open.projectedView = null;
  unpin(D.pins.fileTags);
  D.pins.fileTags = [];
  dropSlabs();
  if (S.selectedFile >= 0) select(-1);
  frameSubsystem(trail.subsystem);
  renderSheet();
  render();
}

export function openOperation(name: string): void
{
  if (!D.view.codespace || !D.view.codespace.spots.some((spot) => spot.name === name)) return;
  if (trail.operation === name) { closeOperation(); return; }
  if (trail.operation !== null) closeOperation();
  D.hover.active = { kind: "op", name };
  trail.operation = name;
  trail.subsystem = subsystemOf(name);
  D.open.openFolders = null;
  D.hover.chosenStep = null;
  D.hover.hoverStep = null;
  D.open.framePending = true;
  D.open.projectionKey = "";
  D.open.projectedView = null;
  if (revealFiles(operationFiles(name))) { build(); renderOutliner(); }
  if (!phoneQuery.matches) { setRightTab("design"); revealOutliner(); }
  renderSheet();
  render();
}

// Opens what a tool named, the way a press on the map would, but without the gate over a subsystem:
// a tool asks for the thing itself. A repeat of what is already open is left alone, so a page that is
// told twice does not close it by accident.
export function applyOpen(kind: OpenKind, name: string): void
{
  if (kind === "root")
  {
    if (D.hover.active !== null) setActive(null);
    closeOperation();
    closeSubsystem();
    return;
  }
  if (kind === "subsystem")
  {
    if (trail.subsystem !== name || trail.operation !== null) openSubsystem(name);
    return;
  }
  if (kind === "operation")
  {
    if (trail.operation === name) return;
    const subsystem = subsystemOf(name);
    if (subsystem !== null && trail.subsystem !== subsystem) openSubsystem(subsystem);
    setActive({ kind: "op", name });
    return;
  }
  if (D.hover.active?.kind !== "datum" || D.hover.active.name !== name) setActive({ kind: "datum", name });
}

// A tool or the chat opens something on the campus. The campus may not be built yet, so the open waits
// for the build that draws it, the same way the ?operation= address does.
export function designOpen(kind: OpenKind, name: string): void
{
  if (!hasOperations()) return;
  if (kind !== "root" && (!isDesign() || D.view.codespace === null)) { enterDesign(); D.nav.pendingOpen = { kind, name }; return; }
  applyOpen(kind, name);
}

// Switches from the city to the campus of operations, whichever way the page is looking at it.
function enterDesign(): void
{
  if (D.nav.lens === "folders") Hooks.setLens("design");
  else if (!isDesign()) Hooks.enterCodespace();
}

// Back out one level: an open file, then the opened operation, then the chosen data, then the open subsystem.
export function stepBack(): boolean
{
  if (S.selectedFile >= 0)
  {
    select(-1);
    if (trail.operation !== null) { D.open.framePending = true; D.open.projectionKey = ""; D.open.projectedView = null; }
    return true;
  }
  if (trail.operation !== null) { closeOperation(); return true; }
  if (D.hover.active !== null) { setActive(null); return true; }
  if (trail.subsystem !== null) { closeSubsystem(); return true; }
  return false;
}

function popTo(level: DrillLevel): void
{
  if (S.selectedFile >= 0) select(-1);
  if (level === "operation") return;
  if (trail.operation !== null) closeOperation();
  if (D.hover.active !== null) setActive(null);
  if (level === "codespace") closeSubsystem();
  renderSheet();
}

const floatingCrumbs = document.createElement("div");
floatingCrumbs.id = "design-crumbs";
floatingCrumbs.hidden = true;
document.body.appendChild(floatingCrumbs);
let crumbsKey = "";

export function syncCrumbs(): void
{
  if (!hasOperations()) return;
  const host = document.getElementById("crumbs") ?? floatingCrumbs;
  const file = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  const items = drillCrumbs({ subsystem: trail.subsystem, operation: trail.operation, file }, subsystemOf, S.repoName);
  const signature = JSON.stringify(items) + (host === floatingCrumbs ? "f" : "");
  if (signature === crumbsKey) return;
  crumbsKey = signature;
  floatingCrumbs.hidden = host !== floatingCrumbs || items.length < 2;
  host.replaceChildren();
  items.forEach((item, i) =>
  {
    if (i > 0) host.appendChild(el("span", "/", "crumb-sep"));
    const here = i === items.length - 1;
    const crumb = el("a", item.label, "crumb" + (item.pop === "subsystem" ? " subsystem" : "") + (here ? " here" : ""));
    if (!here) crumb.addEventListener("click", () => popTo(item.pop));
    host.appendChild(crumb);
  });
}

// Register with the campus at boot; it calls through Hooks rather than importing this file, and the
// breadcrumbs reach the lenses the same way, so neither side imports the other.
export function registerNav(): void
{
  Hooks.setActive = setActive;
  Hooks.closeOperation = closeOperation;
  Hooks.designOpen = designOpen;
  Hooks.applyOpen = applyOpen;
  Hooks.openOperation = openOperation;
  Hooks.syncCrumbs = syncCrumbs;
}
