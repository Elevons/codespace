import { S, CODESPACE_ALPHA, DEFAULT_BETA, hasFilters, inScene, isDesign } from "../core/state.js";
import { V3, camera } from "../render/scene.js";
import { centerView, buildLayerPlanes } from "../render/meshes.js";
import { showOnly } from "../render/boxes.js";
import type { IDrillLayout } from "./drill.js";
import { designFilterView } from "../core/rules.js";
import { HoverGrace, isChanged, trail } from "./designconst.js";
import { D, Hooks, initDesignDom, sizes } from "./designstate.js";
import { blockOf, currentDrill, syncOpen, syncProjection, syncSlabs } from "./drillsync.js";
import { buildCodespace, designSignature, disposeCodespace } from "./campusbuild.js";
import { glide, placeCampus, placeGoals, syncBlockers } from "./campusplace.js";
import { frameCentroid, frameSubsystem } from "./framing.js";
import { applyActive, setHovered } from "./choice.js";
import { registerPulses, updateOpPulses } from "./pulses.js";
import { registerSheet, renderSheet } from "./sheet.js";
import { registerAgent, syncAgent } from "./agenthost.js";
import { registerNav } from "./nav.js";
import { registerLenses } from "./lenses.js";
export { designHover, designTap, designOverFolder } from "./pick.js";
export { placeDesignLabels } from "./labels.js";

let layoutKey = "";

let pendingDesign: string | null = new URLSearchParams(location.search).get("operation");

function filterSignature(): string
{
  return hasFilters() ? [...S.outliner.subsystems].sort().join(",") + "/" + [...S.outliner.layers].sort().join(",") + "/" + (S.tagFilter ?? "") + "/" + (S.isolatedFiles?.size ?? "") : "";
}

let changesRef: typeof S.FILE_CHANGES | null = null;
let targetsFor: { drill: IDrillLayout | null; records: number; first: unknown; routed: boolean } | null = null;

let gaugeFor: { on: boolean; home: unknown; layers: unknown } | null = null;
function syncGaugeLayers(): void
{
  const on = isDesign() && D.nav.lens === "design";
  const home = on && trail.operation !== null ? D.open.openHome : null;
  if (gaugeFor !== null && gaugeFor.on === on && gaugeFor.home === home && gaugeFor.layers === S.FILE_LAYERS) return;
  gaugeFor = { on, home, layers: S.FILE_LAYERS };
  if (!on) { S.gaugeOnly = null; return; }
  const only = new Set<string>();
  if (home !== null)
    for (const path of home.keys()) { const layer = S.FILE_LAYERS.get(path); if (layer !== undefined) only.add(layer); }
  S.gaugeOnly = [...only];
}

export function designTargets(): void
{
  syncGaugeLayers();
  if (D.hover.gapSince !== null && (!isDesign() || performance.now() - D.hover.gapSince >= HoverGrace))
  {
    D.hover.hoverFromMap = false;
    setHovered(null);
  }
  if (!isDesign()) return;
  const key = S.graphSignature + "|" + S.fileRecords.size + "|" + filterSignature() + "|" + designSignature();
  const rebuilt = D.view.codespace === null || key !== layoutKey;
  if (rebuilt)
  {
    D.view.filterView = designFilterView(S.DESIGN.data, S.DESIGN.operations, hasFilters(), inScene);
    const closing = trail.operation;
    disposeCodespace();
    D.view.codespace = buildCodespace();
    layoutKey = key;
    D.open.openKey = "";
    D.open.openFoot = null;
    changesRef = null;
    D.open.liftedFor = undefined;
    targetsFor = null;
    if (D.view.codespace) placeGoals(D.view.codespace, true);
    if (closing !== null && D.view.codespace === null) trail.operation = null;
    renderSheet();
  }
  if (!D.view.codespace) return;
  Hooks.setScenery(false);
  syncOpen(D.view.codespace);
  const glided = glide(D.view.codespace);
  syncBlockers(D.view.codespace);
  const view = currentDrill(D.view.codespace);
  const drill = view?.drill ?? null;
  const first = S.fileRecords.values().next().value?.target;
  const routed = S.trace !== null;
  const stale = targetsFor === null || targetsFor.drill !== drill || targetsFor.records !== S.fileRecords.size || targetsFor.first !== first || routed || targetsFor.routed;
  if (rebuilt || glided || stale)
  {
    targetsFor = { drill, records: S.fileRecords.size, first, routed };
    for (const rec of S.fileRecords.values())
    {
      const home = view?.drill.home.get(rec.path);
      let size = sizes.get(rec);
      if (!size) { size = { rest: rec.targetSize, block: blockOf(rec.targetSize), mine: new V3(0.02, 0.02, 0.02) }; sizes.set(rec, size); }
      else if (rec.targetSize !== size.mine && rec.targetSize !== size.rest && rec.targetSize !== size.block) { size = { rest: rec.targetSize, block: blockOf(rec.targetSize), mine: size.mine }; sizes.set(rec, size); }
      if (home) { rec.target.set(home.x, home.y, home.z); rec.targetSize = size.block; continue; }
      const owner = D.view.codespace.owner.get(rec.path);
      rec.target.set(owner ? owner.x : 0, 0.5, owner ? owner.z : 0);
      rec.targetSize = size.mine;
    }
  }
  if (rebuilt || D.open.liftedFor !== drill)
  {
    D.open.liftedFor = drill;
    showOnly(new Set(view ? view.drill.home.keys() : []));
  }
  syncProjection(view);
  syncSlabs(drill);
  Hooks.syncCrumbs();
  syncAgent();
  if (rebuilt || S.FILE_CHANGES !== changesRef)
  {
    changesRef = S.FILE_CHANGES;
    for (const spot of D.view.codespace.spots)
    {
      spot.changed = spot.files.filter(isChanged).length;
      spot.badge.textContent = spot.changed + " chg";
    }
    applyActive();
  }
  if (rebuilt)
  {
    buildLayerPlanes();
    if (D.nav.enterPending)
    {
      D.nav.enterPending = false;
      camera.alpha = CODESPACE_ALPHA;
      camera.beta = DEFAULT_BETA;
      if (D.nav.instantEnter) frameCentroid(D.view.codespace); else centerView(false);
      D.nav.instantEnter = false;
      if (S.camGoal) S.camGoal.alpha = CODESPACE_ALPHA;
    }
  }
  if (pendingDesign !== null)
  {
    const wanted = pendingDesign.toLowerCase();
    const name = Object.keys(S.DESIGN.operations).find((one) => one.toLowerCase() === wanted);
    pendingDesign = null;
    if (name) Hooks.openOperation(name);
  }
  if (D.nav.pendingOpen !== null)
  {
    const wanted = D.nav.pendingOpen;
    D.nav.pendingOpen = null;
    Hooks.applyOpen(wanted.kind, wanted.name);
  }
  updateOpPulses(performance.now());
  // The buildings and hexagons follow the glide, the lenses, the filters, and the agent in one pass.
  placeCampus(D.view.codespace, rebuilt || glided);
}

// The canvas changed size: the map re-fits, so a window that shrank does not leave the campus hanging
// off its edge. Whatever is open is re-framed the way opening it framed it in the first place, and the
// move is a glide, not a jump.
export function designResized(): void
{
  if (!isDesign() || D.view.codespace === null) return;
  if (trail.operation !== null) { D.open.framePending = true; return; }
  if (trail.subsystem !== null) { frameSubsystem(trail.subsystem); return; }
  centerView(false);
}

// The campus is assembled here, once, in one written order. Each part registers into Hooks what only it
// owns — the lenses their scenery and view switch, the sheet its file opens, the pulses their host, the
// agent host its pointers, the breadcrumbs their callbacks — and the campus answers with its own. No part
// is reached through a bare side-effect import, so the boot order is this function, not the import graph.
export function initCampus(): void
{
  initDesignDom();
  Hooks.designTargets = designTargets;
  registerLenses();
  registerNav();
  registerSheet();
  registerPulses();
  registerAgent();
}
