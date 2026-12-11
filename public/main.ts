import { SetHoveredPath, Chosen, S, Render, IsDesign, PathIndex } from "./core/state.js";
import { V3, scene, camera, canvas, engine, loadingNote } from "./render/scene.js";
import { SettleCamera, UpdatePulses } from "./render/meshes.js";
import { PickFile, PlaceBox, FlushBoxes } from "./render/boxes.js";
import { RayBox } from "./core/rules.js";
import { ApplyHighlight } from "./render/highlight.js";
import { TickAgent } from "./render/agent.js";
import { PlaceAgentPointers } from "./render/pointers.js";
import { PickFloor, SyncFloors } from "./render/floors.js";
import { RebuildEdges, UpdateFlow } from "./render/edges.js";
import { UpdateLabels } from "./render/labels.js";
import { OpenBlockAt, OpenSymbol } from "./panels/blocks.js";
import { Select, SelectFile, ToggleFileSelection } from "./panels/info.js";
import { SetSpin } from "./panels/toolbar.js";
import { RefreshGraphAsync } from "./panels/live.js";
import { LoadRepoAsync } from "./data/repo.js";
import { RouteTargets } from "./render/route.js";
import { SetDatumLocator, SyncShown, PlaceShownLabels } from "./render/marks.js";
import { PickLift } from "./render/lifts.js";
import { D, DataShown } from "./codespace/designstate.js";
import { DesignHover, DesignOverFolder, DesignResized, DesignTargets, DesignTap, InitCampus, PlaceDesignLabels } from "./codespace/design.js";
import { SyncPads } from "./render/pads.js";
import "./panels/controls.js";
import "./panels/view.js";
import "./panels/repo-switch.js";
import "./panels/insight.js";
import "./panels/mobile.js";

// Assemble the campus once, in one written order, before any frame runs: the lenses, the breadcrumbs,
// the sheet, the pulses, and the agent host register into the campus registry here, not at import.
InitCampus();

/* -------------------------------------------------------- interaction ---- */

// A box within this distance of its target counts as arrived, so it stops gliding.
const MOVE_EPSILON = 1e-6;

// The folder under a screen point, found by testing the pick ray against each tile's box rather
// than against a mesh. The tiles are batched into one mesh to draw fast, so they cannot name
// themselves; this keeps a click landing on the smallest, deepest tile under the pointer.
function PickFolder(screenX: number, screenY: number): number
{
  const ray = scene.createPickingRay(screenX, screenY, BABYLON.Matrix.IdentityReadOnly, camera);
  const origin = ray.origin;
  const direction = ray.direction;
  let best = -1;
  let bestArea = Infinity;
  for (let index = 0; index < S.NODES.length; index++)
  {
    const node = S.NODES[index];
    if (node.hidden === true || node.cx === undefined || node.tileW === undefined || node.tileD === undefined)
    {
      continue;
    }
    const hitDistance = RayBox(origin, direction, node.cx - node.tileW / 2, node.cx + node.tileW / 2, node.baseY!, node.topY!, node.cz! - node.tileD / 2, node.cz! + node.tileD / 2);
    if (hitDistance === null)
    {
      continue;
    }
    const area = node.tileW * node.tileD;
    if (area < bestArea)
    {
      bestArea = area;
      best = index;
    }
  }
  return best;
}

// A pointer move only marks a pick as wanted; the frame loop does one pick at most per frame,
// so a fast mouse does not cost a scene-wide hit test on every event.
let pickWanted = false;

// A tap picks the file or folder under it; dragging orbits, right-drag pans, and
// the wheel or a pinch zooms, all handled by the camera itself.
scene.onPointerObservable.add((pointerInfo) =>
{
  const event = pointerInfo.event;
  if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERDOWN || pointerInfo.type === BABYLON.PointerEventTypes.POINTERWHEEL)
  {
    S.camGoal = null;
    if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERWHEEL)
    {
      SetSpin(false);
    }
    return;
  }
  if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERMOVE)
  {
    if (event.buttons !== 0)
    {
      SetSpin(false);
      pickWanted = false;
      return;
    }
    pickWanted = true;
    return;
  }
  if (pointerInfo.type !== BABYLON.PointerEventTypes.POINTERTAP || event.button === 2)
  {
    return;
  }
  // A block lifted out of its tower opens like its floor does.
  const lifted = PickLift(scene.pointerX, scene.pointerY);
  if (lifted !== null)
  {
    const spot = PathIndex().files.get(lifted.path);
    if (spot !== undefined)
    {
      SelectFile(spot[0], spot[1]);
    }
    OpenSymbol(lifted.path, lifted.name);
    return;
  }
  if (DesignTap())
  {
    return;
  }

  // An open file's floors win over its cube, so a tap lands on the block it looks like it does.
  const blockHit = PickFloor(scene.pointerX, scene.pointerY);
  if (blockHit !== null)
  {
    OpenBlockAt(blockHit);
    return;
  }
  // A file always wins over the tile under it, so a tap lands on what it looks like it does.
  // Shift (or Cmd/Ctrl) on a file adds it to the selection, or takes it out again.
  const fileHit = PickFile(scene.pointerX, scene.pointerY);
  if (fileHit !== null)
  {
    if (event.shiftKey || event.metaKey || event.ctrlKey)
    {
      ToggleFileSelection(fileHit.node, fileHit.file);
    }
    else
    {
      SelectFile(fileHit.node, fileHit.file);
    }
    return;
  }
  Select(PickFolder(scene.pointerX, scene.pointerY));
});

/* --------------------------------------------------------------- frame ---- */

// A window that changes size re-fits the map: the engine first, so the canvas is its new size, and the
// camera once the drag has settled, so a window being dragged does not fight the glide.
let resizeTimer = 0;
window.addEventListener("resize", () =>
{
  engine.resize();
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(DesignResized, 200);
});

// Each frame: spin, glide the camera and every file toward its spot, redraw the
// highlight and imports when something changed, then draw and place the labels.
let lastFrame = performance.now();

// Strands and labels are the expensive redraws, so they run at their own steady rates:
// the scene still renders every frame, and a settled map rebuilds nothing.
const EDGE_INTERVAL = 1 / 12;
const LABEL_INTERVAL = 1 / 40;
let edgeClock = 0;
let labelClock = 0;
let wasMoving = false;

// Moves every file box a step toward its target, and reports whether anything is still moving.
function AdvanceBoxes(seconds: number, share: number): boolean
{
  let moving = false;
  for (const record of S.fileRecords.values())
  {
    // A box that has just appeared waits its turn, then grows in from its tile.
    if (record.delay !== undefined && record.delay > 0)
    {
      record.delay -= seconds;
      moving = true;
      continue;
    }
    const position = record.shape.position;
    const scaling = record.shape.scaling;
    if (V3.DistanceSquared(position, record.target) > MOVE_EPSILON || V3.DistanceSquared(scaling, record.targetSize) > MOVE_EPSILON)
    {
      V3.LerpToRef(position, record.target, share, position);
      V3.LerpToRef(scaling, record.targetSize, share, scaling);
      PlaceBox(record);
      moving = true;
    }
  }
  return moving;
}

// The hover name follows the pointer at most once per frame.
function UpdateHoveredFile(): void
{
  pickWanted = false;
  DesignHover(scene.pointerX, scene.pointerY);
  const fileHit = PickFile(scene.pointerX, scene.pointerY);
  const path = fileHit !== null ? fileHit.path : null;
  canvas.style.cursor = (path !== null && path !== "") || DesignOverFolder() ? "pointer" : "";
  if (path !== Chosen.hovered)
  {
    SetHoveredPath(path);
    Render();
    // The outliner row for the hovered box lights up with it, so the two views stay linked.
    for (const row of document.querySelectorAll<HTMLElement>("#outliner-tree [data-path]"))
    {
      row.classList.toggle("hl", row.getAttribute("data-path") === path);
    }
  }
}

// An edited file's flash decays over a second and a half, and the highlight redraws as it does.
function AdvanceFlashes(seconds: number): void
{
  if (S.flashes.size === 0)
  {
    return;
  }
  for (const [path, remaining] of S.flashes)
  {
    const next = remaining - seconds / 1.6;
    if (next <= 0)
    {
      S.flashes.delete(path);
    }
    else
    {
      S.flashes.set(path, next);
    }
  }
  S.dirty = true;
}

// Rebuilds the import wires and moves the layer rings, at a steady rate while the map moves.
function RebuildWiresWhenNeeded(seconds: number, moving: boolean): void
{
  if (S.edgesDirty)
  {
    RebuildEdges();
    SyncPads();
    edgeClock = 0;
  }
  else if (moving)
  {
    edgeClock += seconds;
    // In the city the wire set rebuilds at a steady interval; in the design view city wires stay hidden.
    if (!IsDesign() && edgeClock >= EDGE_INTERVAL)
    {
      RebuildEdges();
      edgeClock = 0;
    }
    // The layer rings are cheap to move and should not stutter behind a gliding box.
    SyncPads();
  }
  else if (wasMoving)
  {
    RebuildEdges();
    SyncPads();
  }
}

// Draws the frame, then places the labels at their own steadier rate.
function DrawSceneAndLabels(seconds: number): void
{
  loadingNote.style.display = S.NODES.length > 0 ? "none" : "";
  scene.render();
  PlaceDesignLabels();
  PlaceAgentPointers();
  PlaceShownLabels();
  labelClock += seconds;
  if (labelClock >= LABEL_INTERVAL)
  {
    labelClock = 0;
    UpdateLabels();
  }
}

// One frame of the map: advance the motion, refresh whatever changed, and draw.
function RenderFrame(): void
{
  const now = performance.now();
  const seconds = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  if (S.autoSpin)
  {
    camera.alpha += seconds * 0.12;
  }
  const share = 1 - Math.pow(0.002, seconds);
  SettleCamera(share);

  // A shown route lifts its files onto an arch; everyone else heads back to their terrace.
  RouteTargets();
  DesignTargets();

  const moving = AdvanceBoxes(seconds, share);
  if (pickWanted)
  {
    UpdateHoveredFile();
  }

  AdvanceFlashes(seconds);
  // The files an agent touched fade over twenty seconds, and the highlight redraws as they do.
  if (TickAgent(seconds))
  {
    S.dirty = true;
  }
  if (S.dirty)
  {
    ApplyHighlight();
  }
  SyncFloors(seconds);
  SyncShown(seconds);
  FlushBoxes();
  RebuildWiresWhenNeeded(seconds, moving);
  S.dirty = false;
  S.edgesDirty = false;
  wasMoving = moving;

  UpdateFlow(seconds);
  UpdatePulses(now / 1000);
  DrawSceneAndLabels(seconds);
}

SetDatumLocator((name, out) =>
{
  const datum = IsDesign() && DataShown(name) ? D.view.codespace?.data.find((one) => one.name === name) : undefined;
  if (datum === undefined)
  {
    return false;
  }
  out.x = datum.goalX;
  out.y = 0.4;
  out.z = datum.goalZ;
  return true;
});

engine.runRenderLoop(RenderFrame);

SetSpin(true);
Select(-1);
RefreshGraphAsync();
LoadRepoAsync().then(() => { S.graphSignature = ""; RefreshGraphAsync(); });
