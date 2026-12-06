import { On } from "../core/events.js";
import { S, HasFilters, IsFileVisible, PathIndex, RenderEdges } from "../core/state.js";
import { Build } from "../render/city.js";
import { RecenterTarget } from "../render/meshes.js";
import { Api } from "../net/endpoint.js";
import type { GroupAxis } from "../core/filter.js";
import { RenderOutliner } from "./outliner.js";
import { AllFilePaths, CoversEvery, ReachSlices, RevealValue, SliceSet } from "./outliner-model.js";
import { searchInput } from "./search.js";

// Removes the ad-hoc isolation and tells the server, so a page opened later does not narrow the map
// again. A page that is not on the machine running it may be refused; this page clears either way.
function DropIsolation(): void
{
  if (S.isolatedFiles === null)
  {
    return;
  }
  S.isolatedFiles = null;
  fetch(Api("view"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "isolate", files: [] }) }).catch(() => {});
}

// Clears the search, every chip, the tag filter, and any isolation in one go; the Clear button also opens every fold.
function ClearOutliner(folds: boolean = true): void
{
  const filtered = HasFilters();
  DropIsolation();
  S.outliner.query = "";
  S.outliner.subsystems.clear();
  S.outliner.layers.clear();
  if (folds)
  {
    S.outliner.collapsed.clear();
  }
  S.tagFilter = null;
  S.spotLayer = null;
  searchInput.value = "";
  if (filtered)
  {
    RedrawScene();
  }
  else
  {
    RenderOutliner();
    RenderEdges();
  }
}

// Rebuilds the scene after a filter or an eye changes what it holds: the boxes, the folders and layers
// around them, and the camera's centre, then the tree and the strands that tie the files together.
function RedrawScene(): void
{
  Build();
  RecenterTarget();
  RenderOutliner();
  RenderEdges();
}

// Hides every file box at once; the rows stay, so any single file can still be brought back by its eye.
document.getElementById("outliner-hide-all")!.addEventListener("click", () =>
{
  S.outliner.shownFiles.clear();
  for (const path of AllFilePaths())
  {
    S.outliner.hiddenFiles.add(path);
  }
  S.outliner.shownExtraFolders.clear();
  Build();
  RecenterTarget();
  RenderOutliner();
  RenderEdges();
});

// Shows every file box at once: no hidden groups or files, and Extras on so nothing stays behind.
document.getElementById("outliner-show-all-files")!.addEventListener("click", () =>
{
  DropIsolation();
  S.outliner.subsystems.clear();
  S.outliner.layers.clear();
  S.outliner.hiddenFiles.clear();
  S.outliner.shownFiles.clear();
  S.outliner.shownExtraFolders.clear();
  S.tagFilter = null;
  S.hiddenFolders.clear();
  S.extrasShown = true;
  (document.getElementById("opt-extras") as HTMLInputElement).checked = true;
  Build();
  RecenterTarget();
  RenderOutliner();
  RenderEdges();
});

// Shows or hides one subsystem or layer in the filter strip. With nothing selected every value is on,
// so hiding one keeps every other value that has files; showing one adds it to those already on,
// and a selection that comes to name every value reads as "all" again. Hiding the last value on
// brings them all back rather than emptying the scene.
function ToggleSlice(axis: GroupAxis, value: string): void
{
  const selection = SliceSet(axis);
  const chip = document.querySelector<HTMLElement>('#outliner-filters [data-slice="' + axis + '"][data-value="' + CSS.escape(value) + '"]');
  const turningOn = chip !== null && !chip.classList.contains("on");
  if (chip !== null && chip.classList.contains("on"))
  {
    if (selection.size === 0)
    {
      for (const other of document.querySelectorAll<HTMLElement>('#outliner-filters [data-slice="' + axis + '"]'))
      {
        if (!other.classList.contains("empty"))
        {
          selection.add(other.dataset.value!);
        }
      }
    }
    selection.delete(value);
  }
  else
  {
    // From the all-on strip, a value hidden only by the other strip joins the ones already showing,
    // rather than narrowing the strip down to itself.
    if (selection.size === 0 && chip !== null && chip.classList.contains("cross"))
    {
      for (const shown of document.querySelectorAll<HTMLElement>('#outliner-filters .fchip.on[data-slice="' + axis + '"]'))
      {
        selection.add(shown.dataset.value!);
      }
    }
    selection.add(value);
  }
  if (CoversEvery(axis, selection))
  {
    selection.clear();
  }
  if (turningOn)
  {
    RevealValue(axis, value);
  }
  ReachSlices(axis);
  RedrawScene();
}

// Shows only one subsystem or layer; isolating the value already shown alone brings them all back.
function IsolateSlice(axis: GroupAxis, value: string): void
{
  const selection = SliceSet(axis);
  const alone = selection.size === 1 && selection.has(value);
  selection.clear();
  const turningOn = !alone && !CoversEvery(axis, new Set([value]));
  if (turningOn)
  {
    selection.add(value);
  }
  if (turningOn)
  {
    RevealValue(axis, value);
  }
  ReachSlices(axis);
  RedrawScene();
}

// A press shows or hides its value at once. A second press of the same value within a moment is a
// double click (or double tap), which puts back what the first press changed and isolates instead:
// the strip redraws its chips on every render, so the pair is timed here rather than left to dblclick.
const DOUBLE_CLICK_MS = 320;
interface ISliceClick
{
  key: string;
  at: number;
  subsystems: Set<string>;
  layers: Set<string>;
}
let lastSliceClick: ISliceClick | null = null;
function ClickSlice(axis: GroupAxis, value: string): void
{
  const key = axis + ":" + value;
  const now = performance.now();
  const last = lastSliceClick;
  if (last !== null && last.key === key && now - last.at < DOUBLE_CLICK_MS)
  {
    lastSliceClick = null;
    S.outliner.subsystems.clear();
    for (const subsystemValue of last.subsystems)
    {
      S.outliner.subsystems.add(subsystemValue);
    }
    S.outliner.layers.clear();
    for (const layerValue of last.layers)
    {
      S.outliner.layers.add(layerValue);
    }
    IsolateSlice(axis, value);
    return;
  }
  lastSliceClick = { key, at: now, subsystems: new Set(S.outliner.subsystems), layers: new Set(S.outliner.layers) };
  ToggleSlice(axis, value);
}

// A tool or the chat narrows the map to some subsystems and layers, as the chips do; every page follows.
// A name the architecture file does not declare simply matches nothing, so it narrows the map to nothing
// and the empty note below is what the person sees.
On("codespace:design-filter", (detail) =>
{
  S.outliner.subsystems.clear();
  for (const value of detail.subsystems ?? [])
  {
    S.outliner.subsystems.add(value);
  }
  S.outliner.layers.clear();
  for (const value of detail.layers ?? [])
  {
    S.outliner.layers.add(value);
  }
  ReachSlices("subsystem");
  ReachSlices("layer");
  RedrawScene();
});

// Hides or shows a folder or file in the 3D scene. The filter strip covers subsystems and layers.
function ToggleEye(key: string): void
{
  const separatorIndex = key.indexOf(":");
  const kind = key.slice(0, separatorIndex);
  const value = key.slice(separatorIndex + 1);
  if (kind === "folder")
  {
    // A folder's eye acts on every file beneath it, whatever hid them: a folder above, its own eyes,
    // or the Extras toggle. While any of them is drawn, it hides them all; otherwise it shows them all.
    const underFolderFiles = AllFilePaths().filter((path) => path.startsWith(value + "/"));
    if (underFolderFiles.some(IsFileVisible))
    {
      S.hiddenFolders.add(value);
      S.outliner.shownExtraFolders.delete(value);
      for (const path of underFolderFiles)
      {
        S.outliner.shownFiles.delete(path);
        S.outliner.hiddenFiles.delete(path);
      }
    }
    else
    {
      for (const folderId of [...S.hiddenFolders])
      {
        if (folderId === value || folderId.startsWith(value + "/"))
        {
          S.hiddenFolders.delete(folderId);
        }
      }
      for (const path of underFolderFiles)
      {
        S.outliner.hiddenFiles.delete(path);
      }
      if (PathIndex().extras.has(value))
      {
        S.outliner.shownExtraFolders.add(value);
      }
      else
      {
        for (const path of underFolderFiles)
        {
          if (!IsFileVisible(path))
          {
            S.outliner.shownFiles.add(path);
          }
        }
      }
    }
  }
  else
  {
    // A file's eye follows what is actually on screen: if any folder hides it, this one eye brings it back.
    if (IsFileVisible(value))
    {
      S.outliner.shownFiles.delete(value);
      S.outliner.hiddenFiles.add(value);
    }
    else
    {
      S.outliner.hiddenFiles.delete(value);
      S.outliner.shownFiles.add(value);
    }
  }
  RedrawScene();
}

export { DropIsolation, ClearOutliner, RedrawScene, ClickSlice, IsolateSlice, ToggleEye, DOUBLE_CLICK_MS };
