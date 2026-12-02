import { S, V3, scene, camera, canvas, engine, loadingNote, render, renderEdges } from "./state.js";
import { settleCamera, updatePulses } from "./meshes.js";
import { pickFile, placeBox, flushBoxes } from "./boxes.js";
import { rayBox } from "./rules.js";
import { applyHighlight } from "./highlight.js";
import { pickFloor, syncFloors } from "./floors.js";
import { rebuildEdges, updateFlow } from "./edges.js";
import { updateLabels } from "./labels.js";
import { openBlockAt, select, selectFile, toggleFileSelection, renderOutliner } from "./panels.js";
import { setSpin, refreshGraph } from "./controls.js";
import { loadRepo } from "./repo.js";
import { routeTargets } from "./route.js";
import { conceptHover, conceptTargets, conceptTap, placeConceptLabels } from "./concepts.js";
import { pickConceptCube, pickConceptDatum, hoverConcept, hoverDatum, conceptCubeCenter, sinkConcept, stepConceptOpen, addOpenedConcept, openedConcepts, openedFiles, drawerCentre, conceptFileWait, startConceptClose, stepConceptClose } from "./conceptcity.js";
import { build } from "./city.js";
import { syncPads } from "./pads.js";
import "./view.js";
import "./repo-switch.js";
import "./chat.js";
import "./insight.js";
import "./conceptpanel.js";
import "./mobile.js";

/* -------------------------------------------------------- interaction ---- */

// The folder under a screen point, found by testing the pick ray against each tile's box rather
// than against a mesh. The tiles are batched into one mesh to draw fast, so they cannot name
// themselves; this keeps a click landing on the smallest, deepest tile under the pointer.
function pickFolder(x: number, y: number): number
{
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  const o = ray.origin, d = ray.direction;
  let best = -1, bestArea = Infinity;
  for (let i = 0; i < S.NODES.length; i++)
  {
    const n = S.NODES[i];
    if (n.hidden || n.cx === undefined || n.tileW === undefined || n.tileD === undefined) continue;
    const t = rayBox(o, d, n.cx - n.tileW / 2, n.cx + n.tileW / 2, n.baseY!, n.topY!, n.cz! - n.tileD / 2, n.cz! + n.tileD / 2);
    if (t === null) continue;
    const area = n.tileW * n.tileD;
    if (area < bestArea) { bestArea = area; best = i; }
  }
  return best;
}

// Opening a concept: move to it, squash its cube, then grow its files where it stood. Concepts already
// open stay open beside it.
let openingName: string | null = null;

function openConcept(name: string): void
{
  // One opens at a time; an open one just shows its sheet again.
  if (openingName !== null) return;
  if (openedConcepts().includes(name)) { window.dispatchEvent(new CustomEvent("codespace:concept-open", { detail: name })); return; }
  const center = conceptCubeCenter(name);
  if (!center) { isolateConcept(name); return; }
  openingName = name;
  setSpin(false);
  // Translate to the concept, keeping the camera's distance: no zoom.
  S.camGoal = { target: new V3(center.x, center.y, center.z), radius: camera.radius };
  // The squash starts at once, alongside the camera, rather than waiting for it to arrive.
  sinkConcept(name);
}

// Adds the concept's workspace: its files rise along a row in the order it runs, in a drawer pulled out
// in front of the grid at its own layer's height, beside any other open concept's row.
function isolateConcept(name: string): void
{
  addOpenedConcept(name);
  S.isolatedFiles = openedFiles();
  build();
  // The concept's row has been pulled out to its drawer in front of the grid: glide there, keeping the
  // camera's distance.
  const drawer = drawerCentre(name, openedConcepts());
  if (drawer) S.camGoal = { target: drawer, radius: camera.radius };
  for (const rec of S.fileRecords.values()) if (rec.delay !== undefined) rec.delay += conceptFileWait;
  renderOutliner();
  renderEdges();
  window.dispatchEvent(new CustomEvent("codespace:concept-open", { detail: name }));
}

// Double-clicking empty space backs out of every open concept: the opening runs in reverse — files
// retract, the cubes grow back. Only a file or a cube counts as a hit.
function backOut(): void
{
  if (S.isolatedFiles === null) return;
  if (pickConceptCube(scene.pointerX, scene.pointerY) !== null) return;
  if (pickConceptDatum(scene.pointerX, scene.pointerY) !== null) return;
  if (pickFile(scene.pointerX, scene.pointerY)) return;
  // A map with no open concept to reverse just drops its isolation at once.
  if (startConceptClose(null)) return;
  S.isolatedFiles = null;
  build();
  renderOutliner();
  renderEdges();
}

// A pointer move only marks a pick as wanted; the frame loop does one pick at most per frame,
// so a fast mouse does not cost a scene-wide hit test on every event.
let pickWanted = false;

// A tap picks the file or folder under it; dragging orbits, right-drag pans, and
// the wheel or a pinch zooms, all handled by the camera itself. Double-clicking a concept cube opens it.
scene.onPointerObservable.add((info) =>
{
  const event = info.event;
  if (info.type === BABYLON.PointerEventTypes.POINTERDOWN || info.type === BABYLON.PointerEventTypes.POINTERWHEEL)
  {
    S.camGoal = null;
    if (info.type === BABYLON.PointerEventTypes.POINTERWHEEL) setSpin(false);
    return;
  }
  if (info.type === BABYLON.PointerEventTypes.POINTERMOVE)
  {
    if (event.buttons) { setSpin(false); pickWanted = false; return; }
    pickWanted = true;
    return;
  }
  if (info.type === BABYLON.PointerEventTypes.POINTERDOUBLETAP)
  {
    if (event.button === 2) return;
    // A double-click on a concept cube steps into its workspace: only that concept's files, in their
    // folders, on their layers. Anywhere else it backs out of the one that is open.
    const concept = pickConceptCube(scene.pointerX, scene.pointerY);
    if (concept !== null) { openConcept(concept); return; }
    backOut();
    return;
  }
  if (info.type !== BABYLON.PointerEventTypes.POINTERTAP || event.button === 2) return;
  // A single tap on a concept reticle does nothing: it takes a double-click to open one.
  // Tapping a data hexagon opens its sheet in the Concepts panel without closing runways.
  if (pickConceptCube(scene.pointerX, scene.pointerY) !== null) return;
  const datum = pickConceptDatum(scene.pointerX, scene.pointerY);
  if (datum !== null) { window.dispatchEvent(new CustomEvent("codespace:concept-open", { detail: datum })); return; }
  if (conceptTap()) return;

  // An open file's floors win over its cube, so a tap lands on the block it looks like it does.
  const blockHit = pickFloor(scene.pointerX, scene.pointerY);
  if (blockHit !== null) { openBlockAt(blockHit); return; }
  // A file always wins over the tile under it, so a tap lands on what it looks like it does.
  // Shift (or Cmd/Ctrl) on a file adds it to the selection, or takes it out again.
  const fileHit = pickFile(scene.pointerX, scene.pointerY);
  if (fileHit)
  {
    if (event.shiftKey || event.metaKey || event.ctrlKey) toggleFileSelection(fileHit.node, fileHit.file);
    else selectFile(fileHit.node, fileHit.file);
    return;
  }
  select(pickFolder(scene.pointerX, scene.pointerY));
});

/* --------------------------------------------------------------- frame ---- */

window.addEventListener("resize", () => engine.resize());

// Each frame: spin, glide the camera and every file toward its spot, redraw the
// highlight and imports when something changed, then draw and place the labels.
let lastFrame = performance.now();
// Strands and labels are the expensive redraws, so they run at their own steady rates:
// the scene still renders every frame, and a settled map rebuilds nothing.
const EDGE_INTERVAL = 1 / 12;
const LABEL_INTERVAL = 1 / 40;
let edgeClock = 0, labelClock = 0, wasMoving = false;
engine.runRenderLoop(() =>
{
  const now = performance.now();
  const seconds = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;

  if (S.autoSpin) camera.alpha += seconds * 0.12;
  const share = 1 - Math.pow(0.002, seconds);
  settleCamera(share);

  // Opening a concept: the cube is squashing now; when it is down, unfold the workspace.
  const built = stepConceptOpen(seconds);
  if (built === "build" && openingName !== null) { isolateConcept(openingName); openingName = null; }
  // Closing concepts: once their files have retracted, redraw the map with their cubes rising back up.
  const closed = stepConceptClose(seconds);
  if (closed === "rebuild")
  {
    S.isolatedFiles = openedFiles();
    build();
    window.dispatchEvent(new Event("codespace:concept-close"));
    renderOutliner();
    renderEdges();
  }

  // A shown route lifts its files onto an arch; everyone else heads back to their terrace.
  routeTargets();
  conceptTargets();

  let moving = false;
  for (const rec of S.fileRecords.values())
  {
    // A box that has just appeared waits its turn, then grows in from its tile.
    if (rec.delay !== undefined && rec.delay > 0) { rec.delay -= seconds; moving = true; continue; }
    const position = rec.shape.position, scaling = rec.shape.scaling;
    if (V3.DistanceSquared(position, rec.target) > 1e-6 || V3.DistanceSquared(scaling, rec.targetSize) > 1e-6)
    {
      V3.LerpToRef(position, rec.target, share, position);
      V3.LerpToRef(scaling, rec.targetSize, share, scaling);
      placeBox(rec);
      moving = true;
    }
  }

  // The hover name follows the pointer at most once per frame.
  if (pickWanted)
  {
    pickWanted = false;
    conceptHover(scene.pointerX, scene.pointerY);
    // Pointing at a concept reticle or data hexagon brightens its write/read vectors.
    const opHit = pickConceptCube(scene.pointerX, scene.pointerY);
    const datumHit = opHit === null ? pickConceptDatum(scene.pointerX, scene.pointerY) : null;
    if (opHit !== null) { if (hoverConcept(opHit)) render(); }
    else if (datumHit !== null) { if (hoverDatum(datumHit)) render(); }
    else if (hoverConcept(null) || hoverDatum(null)) render();
    const hit = pickFile(scene.pointerX, scene.pointerY);
    const path = hit ? hit.path : null;
    canvas.style.cursor = path || opHit !== null || datumHit !== null ? "pointer" : "";
    if (path !== S.hoveredPath)
    {
      S.hoveredPath = path;
      render();
      // The outliner row for the hovered box lights up with it, so the two views stay linked.
      document.querySelectorAll<HTMLElement>("#outliner-tree [data-path]").forEach((row) =>
      {
        row.classList.toggle("hl", row.getAttribute("data-path") === path);
      });
    }
  }

  // An edited file's flash decays over a second and a half, and the highlight redraws as it does.
  if (S.flashes.size > 0)
  {
    for (const [path, left] of S.flashes)
    {
      const next = left - seconds / 1.6;
      if (next <= 0) S.flashes.delete(path);
      else S.flashes.set(path, next);
    }
    S.dirty = true;
  }
  if (S.dirty) applyHighlight();
  syncFloors(seconds);
  flushBoxes();
  if (S.edgesDirty) { rebuildEdges(); syncPads(); edgeClock = 0; }
  else if (moving)
  {
    edgeClock += seconds;
    // Zoomed out to the concepts, only the files' own threads redraw, so they can follow every
    // frame; in the city the full wire set waits for its steady rate.
    if (S.conceptZoom || edgeClock >= EDGE_INTERVAL) { rebuildEdges(); edgeClock = 0; }
    // The layer rings are cheap to move and should not stutter behind a gliding box.
    syncPads();
  }
  else if (wasMoving) { rebuildEdges(); syncPads(); }
  S.dirty = false;
  S.edgesDirty = false;
  wasMoving = moving;

  updateFlow(seconds);
  updatePulses(now / 1000);

  loadingNote.style.display = S.NODES.length > 0 ? "none" : "";
  scene.render();
  placeConceptLabels();
  labelClock += seconds;
  if (labelClock >= LABEL_INTERVAL) { labelClock = 0; updateLabels(); }
});

setSpin(true);
select(-1);
refreshGraph();
loadRepo().then(() => { S.graphSignature = ""; refreshGraph(); });

// The concepts panel drives the same opening a cube does: a row opens its concept, and its Back closes
// the concept whose sheet it shows, leaving any others open.
window.addEventListener("codespace:open-concept", (event) =>
{
  const name = (event as CustomEvent<string>).detail;
  if (typeof name === "string" && name !== "") openConcept(name);
});
window.addEventListener("codespace:close-concept", (event) =>
{
  if (S.isolatedFiles === null) return;
  const name = (event as CustomEvent<string | undefined>).detail;
  // A sheet for something not open (a data entry) closes nothing.
  if (typeof name === "string" && !openedConcepts().includes(name)) return;
  if (startConceptClose(typeof name === "string" ? name : null)) return;
  S.isolatedFiles = null;
  build();
  renderOutliner();
  renderEdges();
});
window.addEventListener("codespace:hover-concept", (event) =>
{
  const detail = (event as CustomEvent<{ name: string | null; datum?: boolean }>).detail;
  const changed = detail?.datum ? hoverDatum(detail.name) : hoverConcept(detail?.name ?? null);
  if (detail?.name === null) hoverDatum(null);
  if (changed) render();
});
