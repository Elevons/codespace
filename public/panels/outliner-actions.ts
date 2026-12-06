import { S, hasFilters, isFileVisible, pathIndex, renderEdges } from "../core/state.js";
import { build } from "../render/city.js";
import { recenterTarget } from "../render/meshes.js";
import { api } from "../net/endpoint.js";
import type { GroupAxis } from "../core/filter.js";
import { renderOutliner } from "./outliner.js";
import { allFilePaths, coversEvery, reachSlices, revealValue, sliceSet } from "./outliner-model.js";
import { searchInput } from "./search.js";

// Removes the ad-hoc isolation and tells the server, so a page opened later does not narrow the map
// again. A page that is not on the machine running it may be refused; this page clears either way.
function dropIsolation(): void
{
  if (S.isolatedFiles === null) return;
  S.isolatedFiles = null;
  fetch(api("view"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "isolate", files: [] }) }).catch(() => {});
}

// Clears the search, every chip, the tag filter, and any isolation in one go; the Clear button also opens every fold.
function clearOutliner(folds = true): void
{
  const filtered = hasFilters();
  dropIsolation();
  S.outliner.query = "";
  S.outliner.subsystems.clear();
  S.outliner.layers.clear();
  if (folds) S.outliner.collapsed.clear();
  S.tagFilter = null;
  S.spotLayer = null;
  searchInput.value = "";
  if (filtered) redrawScene();
  else { renderOutliner(); renderEdges(); }
}

// Rebuilds the scene after a filter or an eye changes what it holds: the boxes, the folders and layers
// around them, and the camera's centre, then the tree and the strands that tie the files together.
function redrawScene(): void
{
  build();
  recenterTarget();
  renderOutliner();
  renderEdges();
}

// Hides every file box at once; the rows stay, so any single file can still be brought back by its eye.
document.getElementById("outliner-hide-all")!.addEventListener("click", () =>
{
  S.outliner.shownFiles.clear();
  for (const path of allFilePaths()) S.outliner.hiddenFiles.add(path);
  S.outliner.shownExtraFolders.clear();
  build();
  recenterTarget();
  renderOutliner();
  renderEdges();
});

// Shows every file box at once: no hidden groups or files, and Extras on so nothing stays behind.
document.getElementById("outliner-show-all-files")!.addEventListener("click", () =>
{
  dropIsolation();
  S.outliner.subsystems.clear();
  S.outliner.layers.clear();
  S.outliner.hiddenFiles.clear();
  S.outliner.shownFiles.clear();
  S.outliner.shownExtraFolders.clear();
  S.tagFilter = null;
  S.hiddenFolders.clear();
  S.extrasShown = true;
  (document.getElementById("opt-extras") as HTMLInputElement).checked = true;
  build();
  recenterTarget();
  renderOutliner();
  renderEdges();
});

// Shows or hides one subsystem or layer in the filter strip. With nothing selected every value is on,
// so hiding one keeps every other value that has files; showing one adds it to those already on,
// and a selection that comes to name every value reads as "all" again. Hiding the last value on
// brings them all back rather than emptying the scene.
function toggleSlice(axis: GroupAxis, value: string): void
{
  const set = sliceSet(axis);
  const chip = document.querySelector<HTMLElement>('#outliner-filters [data-slice="' + axis + '"][data-value="' + CSS.escape(value) + '"]');
  const turningOn = chip !== null && !chip.classList.contains("on");
  if (chip?.classList.contains("on"))
  {
    if (set.size === 0)
    {
      for (const other of document.querySelectorAll<HTMLElement>('#outliner-filters [data-slice="' + axis + '"]'))
        if (!other.classList.contains("empty")) set.add(other.dataset.value!);
    }
    set.delete(value);
  }
  else
  {
    // From the all-on strip, a value hidden only by the other strip joins the ones already showing,
    // rather than narrowing the strip down to itself.
    if (set.size === 0 && chip?.classList.contains("cross"))
    {
      for (const shown of document.querySelectorAll<HTMLElement>('#outliner-filters .fchip.on[data-slice="' + axis + '"]')) set.add(shown.dataset.value!);
    }
    set.add(value);
  }
  if (coversEvery(axis, set)) set.clear();
  if (turningOn) revealValue(axis, value);
  reachSlices(axis);
  redrawScene();
}

// Shows only one subsystem or layer; isolating the value already shown alone brings them all back.
function isolateSlice(axis: GroupAxis, value: string): void
{
  const set = sliceSet(axis);
  const alone = set.size === 1 && set.has(value);
  set.clear();
  const turningOn = !alone && !coversEvery(axis, new Set([value]));
  if (turningOn) set.add(value);
  if (turningOn) revealValue(axis, value);
  reachSlices(axis);
  redrawScene();
}

// A press shows or hides its value at once. A second press of the same value within a moment is a
// double click (or double tap), which puts back what the first press changed and isolates instead:
// the strip redraws its chips on every render, so the pair is timed here rather than left to dblclick.
const DOUBLE_CLICK_MS = 320;
let lastSliceClick: { key: string; at: number; subsystems: Set<string>; layers: Set<string> } | null = null;
function clickSlice(axis: GroupAxis, value: string): void
{
  const key = axis + ":" + value;
  const now = performance.now();
  const last = lastSliceClick;
  if (last !== null && last.key === key && now - last.at < DOUBLE_CLICK_MS)
  {
    lastSliceClick = null;
    S.outliner.subsystems.clear(); for (const value of last.subsystems) S.outliner.subsystems.add(value);
    S.outliner.layers.clear(); for (const value of last.layers) S.outliner.layers.add(value);
    isolateSlice(axis, value);
    return;
  }
  lastSliceClick = { key, at: now, subsystems: new Set(S.outliner.subsystems), layers: new Set(S.outliner.layers) };
  toggleSlice(axis, value);
}

// A tool or the chat narrows the map to some subsystems and layers, as the chips do; every page follows.
// A name the architecture file does not declare simply matches nothing, so it narrows the map to nothing
// and the empty note below is what the person sees.
window.addEventListener("codespace:design-filter", (event) =>
{
  const detail = (event as CustomEvent<{ subsystems?: string[]; layers?: string[] }>).detail;
  S.outliner.subsystems.clear();
  for (const value of detail.subsystems ?? []) S.outliner.subsystems.add(value);
  S.outliner.layers.clear();
  for (const value of detail.layers ?? []) S.outliner.layers.add(value);
  reachSlices("subsystem");
  reachSlices("layer");
  redrawScene();
});

// Hides or shows a folder or file in the 3D scene. The filter strip covers subsystems and layers.
function toggleEye(key: string): void
{
  const cut = key.indexOf(":");
  const kind = key.slice(0, cut), value = key.slice(cut + 1);
  if (kind === "folder")
  {
    // A folder's eye acts on every file beneath it, whatever hid them: a folder above, its own eyes,
    // or the Extras toggle. While any of them is drawn, it hides them all; otherwise it shows them all.
    const under = allFilePaths().filter((path) => path.startsWith(value + "/"));
    if (under.some(isFileVisible))
    {
      S.hiddenFolders.add(value);
      S.outliner.shownExtraFolders.delete(value);
      for (const path of under) { S.outliner.shownFiles.delete(path); S.outliner.hiddenFiles.delete(path); }
    }
    else
    {
      for (const id of [...S.hiddenFolders]) if (id === value || id.startsWith(value + "/")) S.hiddenFolders.delete(id);
      for (const path of under) S.outliner.hiddenFiles.delete(path);
      if (pathIndex().extras.has(value)) S.outliner.shownExtraFolders.add(value);
      else for (const path of under) if (!isFileVisible(path)) S.outliner.shownFiles.add(path);
    }
  }
  else
  {
    // A file's eye follows what is actually on screen: if any folder hides it, this one eye brings it back.
    if (isFileVisible(value)) { S.outliner.shownFiles.delete(value); S.outliner.hiddenFiles.add(value); }
    else { S.outliner.hiddenFiles.delete(value); S.outliner.shownFiles.add(value); }
  }
  redrawScene();
}

export { dropIsolation, clearOutliner, redrawScene, clickSlice, isolateSlice, toggleEye, DOUBLE_CLICK_MS };
