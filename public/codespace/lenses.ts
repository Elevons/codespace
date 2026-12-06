import { S, CODESPACE_FOV, CITY_FOV, DEFAULT_ALPHA, render, renderEdges, isDesign, setDesign } from "../core/state.js";
import { scene, camera } from "../render/scene.js";
import { centerView, buildLayerPlanes, setDesignBounds, sceneryMeshes } from "../render/meshes.js";
import { showOnly } from "../render/boxes.js";
import { setSpin } from "../panels/controls.js";
import { api } from "../net/endpoint.js";
import type { IHistoryAnswer } from "../data/history.js";
import type { OpenKind } from "../data/flows.js";
import { Lens, Lenses, hasOperations, trail } from "./designconst.js";
import { D, Hooks, el, outlinerShow, overlay, rightTabs, sizes } from "./designstate.js";
import { disposeCodespace } from "./campusbuild.js";
import { placeCampus } from "./campusplace.js";
import { dropPendingPulses } from "./pulses.js";
import { renderSheet, setRightTab } from "./sheet.js";
import { closeOperation, designOpen, stepBack, syncCrumbs } from "./nav.js";

let hiddenScenery: BABYLON.Mesh[] = [];

async function loadChurn(): Promise<void>
{
  const answer = await fetch(api("history"));
  if (!answer.ok) return;
  const body = await answer.json() as IHistoryAnswer;
  D.view.heat = new Map();
  if (!D.view.codespace) return;
  for (const spot of D.view.codespace.spots)
  {
    const mine = new Set(spot.files);
    D.view.heat.set(spot.name, body.commits.filter((commit) => commit.files.some((path) => mine.has(path))).length);
  }
  if (D.nav.lens === "churn" && D.view.codespace !== null) placeCampus(D.view.codespace, true);
}

export function setScenery(visible: boolean): void
{
  if (!visible)
  {
    const all = sceneryMeshes();
    hiddenScenery = hiddenScenery.filter((mesh) => all.includes(mesh));
    for (const mesh of all) if (!hiddenScenery.includes(mesh)) { mesh.setEnabled(false); hiddenScenery.push(mesh); }
    return;
  }
  for (const mesh of hiddenScenery) mesh.setEnabled(true);
  hiddenScenery = [];
}

const lensBar = document.getElementById("lens-bar") ?? (() =>
{
  const bar = document.createElement("div");
  bar.id = "design-lens";
  document.body.appendChild(bar);
  return bar;
})();
lensBar.hidden = true;

function renderLensBar(): void
{
  lensBar.hidden = !hasOperations();
  lensBar.replaceChildren();
  for (const [value, text] of Lenses)
  {
    const choice = el("button", text, "lens-btn");
    choice.type = "button";
    choice.dataset.lens = value;
    choice.setAttribute("aria-pressed", String(D.nav.lens === value));
    choice.addEventListener("click", () => setLens(value));
    lensBar.appendChild(choice);
  }
}

export function setLens(next: Lens): void
{
  if (next === D.nav.lens) return;
  const fromCity = D.nav.lens === "folders";
  D.nav.lens = next;
  clearHint();
  if (next === "folders") leaveCodespace();
  else
  {
    if (fromCity) enterCodespace();
    if (next === "churn") { flashHint("Churn: each building is tinted by the commits that touched its files, over the last 400."); void loadChurn(); }
  }
  renderLensBar();
}

export function enterCodespace(): void
{
  if (isDesign() || !hasOperations()) return;
  setDesign(true);
  document.body.classList.add("design-zoom");
  overlay.hidden = false;
  camera.fov = CODESPACE_FOV;
  scene.fogDensity = 0.0012;
  setSpin(false);
  if (rightTabs) rightTabs.hidden = false;
  setRightTab("design");
  D.hover.hovered = null;
  D.hover.active = null;
  D.view.codespace = null;
  D.nav.enterPending = true;
  Hooks.designTargets();
  renderEdges();
  render();
}

function leaveCodespace(): void
{
  if (!isDesign()) return;
  closeOperation();
  trail.subsystem = null;
  setDesign(false);
  document.body.classList.remove("design-zoom", "rtab-design", "rtab-outliner");
  overlay.hidden = true;
  camera.fov = CITY_FOV;
  scene.fogDensity = 0.007;
  if (rightTabs) rightTabs.hidden = true;
  if (outlinerShow) outlinerShow.textContent = "Outliner";
  for (const rec of S.fileRecords.values())
  {
    rec.target.copyFrom(rec.terrace);
    const size = sizes.get(rec);
    if (size && (rec.targetSize === size.mine || rec.targetSize === size.block)) rec.targetSize = size.rest;
    sizes.delete(rec);
  }
  showOnly(null);
  D.open.liftedFor = undefined;
  D.hover.active = null;
  D.hover.hovered = null;
  syncCrumbs();
  renderSheet();
  disposeCodespace();
  dropPendingPulses();
  D.view.filterView = null;
  setDesignBounds(null);
  setScenery(true);
  buildLayerPlanes();
  centerView(false);
  if (S.camGoal) S.camGoal.alpha = DEFAULT_ALPHA;
  renderEdges();
  render();
}

let hintTimer = 0;

function clearHint(): void
{
  clearTimeout(hintTimer);
  const hint = document.getElementById("design-hint");
  if (hint) hint.hidden = true;
}

function flashHint(text: string): void
{
  let hint = document.getElementById("design-hint");
  if (!hint) { hint = document.createElement("div"); hint.id = "design-hint"; document.body.appendChild(hint); }
  hint.textContent = text;
  hint.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => { hint!.hidden = true; }, 5000);
}

document.addEventListener("keydown", (event) =>
{
  if (event.key !== "Escape" || !isDesign()) return;
  if ((event.target as HTMLElement).closest?.("input, textarea, select")) return;
  if (stepBack()) event.stopPropagation();
}, true);

// The map is the page whenever the design has operations; with none, the city stays, with a hint.
let hinted = false;
window.addEventListener("codespace:built", () =>
{
  if (hasOperations())
  {
    if (!isDesign() && D.nav.lens !== "folders") enterCodespace();
    renderLensBar();
    return;
  }
  if (isDesign()) { D.nav.lens = "design"; leaveCodespace(); }
  lensBar.hidden = true;
  if (!hinted && S.fileRecords.size > 0)
  {
    hinted = true;
    flashHint("Describe this repository's design and the city becomes a codespace.");
  }
});

// A tool or the chat can open a thing on the campus, or choose which map to draw, and every page follows.
window.addEventListener("codespace:design-open", (event) =>
{
  const detail = (event as CustomEvent<{ kind: OpenKind; name: string }>).detail;
  designOpen(detail.kind, detail.name);
});
window.addEventListener("codespace:design-lens", (event) => setLens((event as CustomEvent<Lens>).detail));

// Register with the campus at boot; it and the breadcrumbs call through Hooks rather than importing this
// file, so the lenses, the campus, and the sheet never import each other.
export function registerLenses(): void
{
  Hooks.setScenery = setScenery;
  Hooks.enterCodespace = enterCodespace;
  Hooks.setLens = setLens;
}
