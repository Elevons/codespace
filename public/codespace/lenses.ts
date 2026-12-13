import { On } from "../core/events.js";
import { S, CODESPACE_FOV, CITY_FOV, DEFAULT_ALPHA, Render, RenderEdges, IsDesign, SetDesign } from "../core/state.js";
import { scene, camera } from "../render/scene.js";
import { CenterView, BuildLayerPlanes, SetDesignBounds, SceneryMeshes } from "../render/meshes.js";
import { ShowOnly } from "../render/boxes.js";
import { SetSpin } from "../panels/toolbar.js";
import { Api } from "../net/endpoint.js";
import type { IHistoryAnswer } from "../data/history.js";
import { Lens, Lenses, HasOperations, trail } from "./designconst.js";
import { D, Hooks, El, outlinerShow, overlay, rightTabs, sizes } from "./designstate.js";
import { DisposeCodespace } from "./campusbuild.js";
import { PlaceCampus } from "./campusplace.js";
import { DropPendingPulses } from "./pulses.js";
import { RenderSheet, SetRightTab } from "./sheet.js";
import { CloseOperation, DesignOpen, StepBack, SyncCrumbs } from "./nav.js";

let hiddenScenery: BABYLON.Mesh[] = [];

async function LoadChurnAsync(): Promise<void>
{
  const answer = await fetch(Api("history"));
  if (!answer.ok) return;
  const body = await answer.json() as IHistoryAnswer;
  D.view.heat = new Map();
  if (D.view.codespace === null) return;
  for (const spot of D.view.codespace.spots)
  {
    const mine = new Set(spot.files);
    D.view.heat.set(spot.name, body.commits.filter((commit) => commit.files.some((path) => mine.has(path))).length);
  }
  if (D.nav.lens === "churn" && D.view.codespace !== null) PlaceCampus(D.view.codespace, true);
}

function SetScenery(isVisible: boolean): void
{
  if (!isVisible)
  {
    const all = SceneryMeshes();
    hiddenScenery = hiddenScenery.filter((mesh) => all.includes(mesh));
    for (const mesh of all)
    {
      if (!hiddenScenery.includes(mesh))
      {
        mesh.setEnabled(false)
        hiddenScenery.push(mesh)
      }
    }
    return;
  }
  for (const mesh of hiddenScenery)
  {
    mesh.setEnabled(true)
  }
  hiddenScenery = [];
}

let lensBar!: HTMLElement;

function RenderLensBar(): void
{
  lensBar.hidden = !HasOperations();
  lensBar.replaceChildren();
  for (const [value, text] of Lenses)
  {
    const choice = El("button", text, "lens-btn");
    choice.type = "button";
    choice.dataset.lens = value;
    choice.setAttribute("aria-pressed", String(D.nav.lens === value));
    choice.addEventListener("click", () => SetLens(value));
    lensBar.appendChild(choice);
  }
}

function SetLens(nextLens: Lens): void
{
  if (nextLens === D.nav.lens) return;
  const fromCity = D.nav.lens === "folders";
  D.nav.lens = nextLens;
  ClearHint();
  if (nextLens === "folders") LeaveCodespace();
  else
  {
    if (fromCity) EnterCodespace();
    if (nextLens === "churn")
    {
      FlashHint("Churn: each building is tinted by the commits that touched its files, over the last 400.")
      void LoadChurnAsync()
    }
  }
  RenderLensBar();
}

function EnterCodespace(): void
{
  if (IsDesign() || !HasOperations()) return;
  SetDesign(true);
  document.body.classList.add("design-zoom");
  overlay.hidden = false;
  camera.fov = CODESPACE_FOV;
  scene.fogDensity = 0.0012;
  SetSpin(false);
  if (rightTabs !== null) rightTabs.hidden = false;
  SetRightTab("design");
  D.hover.hovered = null;
  D.hover.active = null;
  D.view.codespace = null;
  D.nav.enterPending = true;
  Hooks.designTargets();
  RenderEdges();
  Render();
}

function LeaveCodespace(): void
{
  if (!IsDesign()) return;
  CloseOperation();
  trail.subsystem = null;
  trail.system = null;
  SetDesign(false);
  document.body.classList.remove("design-zoom", "rtab-design", "rtab-outliner");
  overlay.hidden = true;
  camera.fov = CITY_FOV;
  scene.fogDensity = 0.007;
  if (rightTabs !== null) rightTabs.hidden = true;
  if (outlinerShow !== null) outlinerShow.textContent = "Outliner";
  for (const rec of S.fileRecords.values())
  {
    rec.target.copyFrom(rec.terrace);
    const size = sizes.get(rec);
    if (size !== undefined && (rec.targetSize === size.mine || rec.targetSize === size.block)) rec.targetSize = size.rest;
    sizes.delete(rec);
  }
  ShowOnly(null);
  D.open.liftedFor = undefined;
  D.hover.active = null;
  D.hover.hovered = null;
  SyncCrumbs();
  RenderSheet();
  DisposeCodespace();
  DropPendingPulses();
  D.view.filterView = null;
  SetDesignBounds(null);
  SetScenery(true);
  BuildLayerPlanes();
  CenterView(false);
  if (S.camGoal !== null) S.camGoal.alpha = DEFAULT_ALPHA;
  RenderEdges();
  Render();
}

let hintTimer = 0;

function ClearHint(): void
{
  clearTimeout(hintTimer);
  const hint = document.getElementById("design-hint");
  if (hint !== null) hint.hidden = true;
}

function FlashHint(text: string): void
{
  let hint = document.getElementById("design-hint");
  if (hint === null)
  {
    hint = document.createElement("div")
    hint.id = "design-hint"
    document.body.appendChild(hint)
  }
  hint.textContent = text;
  hint.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => { hint!.hidden = true; }, 5000);
}

document.addEventListener("keydown", (event) =>
{
  if (event.key !== "Escape" || !IsDesign()) return;
  if ((event.target as HTMLElement).closest?.("input, textarea, select")) return;
  if (StepBack()) event.stopPropagation();
}, true);

// The map is the page whenever the design has operations; with none, the city stays, with a hint.
let hinted = false;
On("codespace:built", () =>
{
  if (HasOperations())
  {
    if (!IsDesign() && D.nav.lens !== "folders") EnterCodespace();
    RenderLensBar();
    return;
  }
  if (IsDesign())
  {
    D.nav.lens = "design"
    LeaveCodespace()
  }
  lensBar.hidden = true;
  if (!hinted && S.fileRecords.size > 0)
  {
    hinted = true;
    FlashHint("Describe this repository's design and the city becomes a codespace.");
  }
});

// A tool can open a thing on the campus, or choose which map to draw, and every page follows.
On("codespace:design-open", (detail) =>
{
  DesignOpen(detail.kind, detail.name);
});
On("codespace:design-lens", (lens) => SetLens(lens));

// Register with the campus at boot; it and the breadcrumbs call through Hooks rather than importing this
// file, so the lenses, the campus, and the sheet never import each other.
export function RegisterLenses(): void
{
  lensBar = document.getElementById("lens-bar") ?? (() =>
  {
    const bar = document.createElement("div");
    bar.id = "design-lens";
    document.body.appendChild(bar);
    return bar;
  })();
  lensBar.hidden = true;
  Hooks.setScenery = SetScenery;
  Hooks.enterCodespace = EnterCodespace;
  Hooks.setLens = SetLens;
}
