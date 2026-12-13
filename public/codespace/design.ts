import { S, CODESPACE_ALPHA, DEFAULT_BETA, HasFilters, InScene, IsDesign } from "../core/state.js";
import { V3, camera } from "../render/scene.js";
import { CenterView, BuildLayerPlanes } from "../render/meshes.js";
import { ShowOnly } from "../render/boxes.js";
import type { IDrillLayout } from "./drill.js";
import { DesignFilterView } from "../core/rules.js";
import { HoverGrace, IsChanged, trail } from "./designconst.js";
import { D, Hooks, InitDesignDom, sizes } from "./designstate.js";
import { BlockOf, CurrentDrill, SyncOpen, SyncProjection, SyncSlabs } from "./drillsync.js";
import { BuildCodespace, DesignSignature, DisposeCodespace } from "./campusbuild.js";
import { Glide, PlaceCampus, PlaceGoals, SyncBlockers } from "./campusplace.js";
import { FrameCentroid, FrameSubsystem, FrameSystem } from "./framing.js";
import { ApplyActive, SetHovered } from "./choice.js";
import { RegisterPulses, UpdateOpPulses } from "./pulses.js";
import { RegisterSheet, RenderSheet } from "./sheet.js";
import { RegisterAgent, SyncAgent } from "./agenthost.js";
import { RegisterNav } from "./nav.js";
import { RegisterLenses } from "./lenses.js";
import { RegisterOpSheet } from "./opsheet.js";
import { RegisterProjection } from "./projection.js";
import { RegisterAgentInput } from "../render/agent.js";
export { DesignHover, DesignTap, DesignOverFolder } from "./pick.js";
export { PlaceDesignLabels } from "./labels.js";

let layoutKey = "";

let pendingDesign: string | null = new URLSearchParams(location.search).get("operation");

function FilterSignature(): string
{
  return HasFilters() ? [...S.outliner.subsystems].sort().join(",") + "/" + [...S.outliner.layers].sort().join(",") + "/" + (S.tagFilter ?? "") + "/" + (S.isolatedFiles?.size ?? "") : "";
}

let changesRef: typeof S.FILE_CHANGES | null = null;
let targetsFor: { drill: IDrillLayout | null; records: number; first: unknown; routed: boolean } | null = null;

let gaugeFor: { on: boolean; home: unknown; layers: unknown } | null = null;

function SyncGaugeLayers(): void
{
  const gaugeOn = IsDesign() && D.nav.lens === "design";
  const home = gaugeOn && trail.operation !== null ? D.open.openHome : null;
  if (gaugeFor !== null && gaugeFor.on === gaugeOn && gaugeFor.home === home && gaugeFor.layers === S.FILE_LAYERS)
  {
    return;
  }
  gaugeFor = { on: gaugeOn, home, layers: S.FILE_LAYERS };
  if (!gaugeOn)
  {
    S.gaugeOnly = null;
    return;
  }
  const onlyLayers = new Set<string>();
  if (home !== null)
  {
    for (const path of home.keys())
    {
      const layer = S.FILE_LAYERS.get(path);
      if (layer !== undefined)
      {
        onlyLayers.add(layer);
      }
    }
  }
  S.gaugeOnly = [...onlyLayers];
}

export function DesignTargets(): void
{
  SyncGaugeLayers();
  if (D.hover.gapSince !== null && (!IsDesign() || performance.now() - D.hover.gapSince >= HoverGrace))
  {
    D.hover.hoverFromMap = false;
    SetHovered(null);
  }
  if (!IsDesign())
  {
    return;
  }
  const signature = S.graphSignature + "|" + S.fileRecords.size + "|" + FilterSignature() + "|" + DesignSignature();
  const rebuilt = D.view.codespace === null || signature !== layoutKey;
  if (rebuilt)
  {
    D.view.filterView = DesignFilterView(S.DESIGN.data, S.DESIGN.operations, HasFilters(), InScene);
    const closing = trail.operation;
    DisposeCodespace();
    D.view.codespace = BuildCodespace();
    layoutKey = signature;
    D.open.openKey = "";
    D.open.openFoot = null;
    changesRef = null;
    D.open.liftedFor = undefined;
    targetsFor = null;
    if (D.view.codespace !== null)
    {
      PlaceGoals(D.view.codespace, true);
    }
    if (closing !== null && D.view.codespace === null)
    {
      trail.operation = null;
    }
    RenderSheet();
  }
  if (D.view.codespace === null)
  {
    return;
  }
  Hooks.setScenery(false);
  SyncOpen(D.view.codespace);
  const glided = Glide(D.view.codespace);
  SyncBlockers(D.view.codespace);
  const view = CurrentDrill(D.view.codespace);
  const drill = view?.drill ?? null;
  const first = S.fileRecords.values().next().value?.target;
  const routed = S.trace !== null;
  const stale = targetsFor === null || targetsFor.drill !== drill || targetsFor.records !== S.fileRecords.size || targetsFor.first !== first || routed || targetsFor.routed;
  if (rebuilt || glided || stale)
  {
    targetsFor = { drill, records: S.fileRecords.size, first, routed };
    for (const record of S.fileRecords.values())
    {
      const home = view?.drill.home.get(record.path);
      let size = sizes.get(record);
      if (size === undefined)
      {
        size = { rest: record.targetSize, block: BlockOf(record.targetSize), mine: new V3(0.02, 0.02, 0.02) };
        sizes.set(record, size);
      }
      else if (record.targetSize !== size.mine && record.targetSize !== size.rest && record.targetSize !== size.block)
      {
        size = { rest: record.targetSize, block: BlockOf(record.targetSize), mine: size.mine };
        sizes.set(record, size);
      }
      if (home !== undefined)
      {
        record.target.set(home.x, home.y, home.z);
        record.targetSize = size.block;
        continue;
      }
      const owner = D.view.codespace.owner.get(record.path);
      record.target.set(owner !== undefined ? owner.x : 0, 0.5, owner !== undefined ? owner.z : 0);
      record.targetSize = size.mine;
    }
  }
  if (rebuilt || D.open.liftedFor !== drill)
  {
    D.open.liftedFor = drill;
    ShowOnly(new Set(view !== null ? view.drill.home.keys() : []));
  }
  SyncProjection(view);
  SyncSlabs(drill);
  Hooks.syncCrumbs();
  SyncAgent();
  if (rebuilt || S.FILE_CHANGES !== changesRef)
  {
    changesRef = S.FILE_CHANGES;
    for (const spot of D.view.codespace.spots)
    {
      spot.changed = spot.files.filter(IsChanged).length;
      spot.badge.textContent = spot.changed + " chg";
    }
    ApplyActive();
  }
  if (rebuilt)
  {
    BuildLayerPlanes();
    if (D.nav.enterPending)
    {
      D.nav.enterPending = false;
      camera.alpha = CODESPACE_ALPHA;
      camera.beta = DEFAULT_BETA;
      if (D.nav.instantEnter)
      {
        FrameCentroid(D.view.codespace);
      }
      else
      {
        CenterView(false);
      }
      D.nav.instantEnter = false;
      if (S.camGoal !== null)
      {
        S.camGoal.alpha = CODESPACE_ALPHA;
      }
    }
  }
  if (pendingDesign !== null)
  {
    const wanted = pendingDesign.toLowerCase();
    const name = Object.keys(S.DESIGN.operations).find((one) => one.toLowerCase() === wanted);
    pendingDesign = null;
    if (name !== undefined)
    {
      Hooks.openOperation(name);
    }
  }
  if (D.nav.pendingOpen !== null)
  {
    const wanted = D.nav.pendingOpen;
    D.nav.pendingOpen = null;
    Hooks.applyOpen(wanted.kind, wanted.name);
  }
  UpdateOpPulses(performance.now());
  // The buildings and hexagons follow the glide, the lenses, the filters, and the agent in one pass.
  PlaceCampus(D.view.codespace, rebuilt || glided);
}

// The canvas changed size: the map re-fits, so a window that shrank does not leave the campus hanging
// off its edge. Whatever is open is re-framed the way opening it framed it in the first place, and the
// move is a glide, not a jump.
export function DesignResized(): void
{
  if (!IsDesign() || D.view.codespace === null)
  {
    return;
  }
  if (trail.operation !== null)
  {
    D.open.framePending = true;
    return;
  }
  if (trail.subsystem !== null)
  {
    FrameSubsystem(trail.subsystem);
    return;
  }
  if (trail.system !== null)
  {
    FrameSystem(trail.system);
    return;
  }
  CenterView(false);
}

// The campus is assembled here, once, in one written order. Each part registers into Hooks what only it
// owns — the lenses their scenery and view switch, the sheet its file opens, the pulses their host, the
// agent host its pointers, the breadcrumbs their callbacks — and the campus answers with its own. No part
// is reached through a bare side-effect import, so the boot order is this function, not the import graph.
export function InitCampus(): void
{
  InitDesignDom();
  Hooks.designTargets = DesignTargets;
  RegisterLenses();
  RegisterNav();
  RegisterSheet();
  RegisterPulses();
  RegisterAgent();
  RegisterOpSheet();
  RegisterProjection();
  RegisterAgentInput();
}
