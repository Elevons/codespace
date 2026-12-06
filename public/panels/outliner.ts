import { Chosen, S, HasFilters, FilterCount, MatchesTagFilter, ChosenFilePath, InScene, SliceValue } from "../core/state.js";
import { FolderOf } from "../core/rules.js";
import { AncestorFolders, FoldersToKeepOpen, QueryTerms } from "../core/filter.js";
import type { GroupAxis } from "../core/filter.js";
import type { IFileSpot } from "../core/types.js";
import { EscapeHtml } from "./code.js";
import { ActiveFolds, GroupColor, GroupKeys, GroupLabel, HasLayers, HasSubsystems, OutlineFiles, PassesSlices, searchFolds, ShownFiles, SliceSet } from "./outliner-model.js";
import { CountFolderSeen, FolderLevel, FolderTree, GroupedLevel } from "./outliner-rows.js";

// The search whose folds `searchFolds` holds; a new search drops them.
let searchFoldsFor = "";

// Folds or opens one group row; with `deep`, every group beneath it follows.
function ToggleFold(key: string, deep: boolean = false): void
{
  const folds = ActiveFolds();
  const fold = !folds.has(key);
  const folderPrefix = "folder:";
  const keys = deep && key.startsWith(folderPrefix)
    ? [key, ...AllFolderKeys().filter((path) => path.startsWith(key.slice(folderPrefix.length) + "/")).map((path) => folderPrefix + path)]
    : [key];
  for (const one of keys)
  {
    if (fold)
    {
      folds.add(one);
    }
    else
    {
      folds.delete(one);
    }
  }
  RenderOutliner();
}

// The filter strip: one switch per subsystem and per layer, each with a live count. A value is on
// when the strip holds no selection (everything) or when it is one of the selected values.
function RenderFilterStrip(): void
{
  const files = OutlineFiles();
  const anyShown: boolean[] = [];
  for (const axis of ["subsystem", "layer"] as GroupAxis[])
  {
    const group = document.getElementById("filter-group-" + axis);
    const row = document.getElementById("filter-" + axis);
    if (group === null || row === null)
    {
      continue;
    }
    const absent = (axis === "subsystem" && !HasSubsystems()) || (axis === "layer" && !HasLayers());
    const present: string[] = absent ? [] : [...new Set(files.map((item) => SliceValue(item.path, axis)))];
    const keys = GroupKeys(axis, present);
    const selected = SliceSet(axis);
    const all = selected.size === 0;
    // What each value holds under the other axis's selection: drawn, and before the eyes hide any.
    // "reach" ignores the other strip too: a value can be switched on whenever it has files to draw,
    // since switching it on brings the other strip's values it needs along with it.
    const counts = new Map<string, number>();
    const held = new Map<string, number>();
    const reach = new Map<string, number>();
    const total = new Map<string, number>();
    const bump = (map: Map<string, number>, value: string) => map.set(value, (map.get(value) ?? 0) + 1);
    for (const item of files)
    {
      const value = SliceValue(item.path, axis);
      if (MatchesTagFilter(item.path))
      {
        bump(total, value);
      }
      if (PassesSlices(item.path, axis, false))
      {
        bump(held, value);
      }
      if (PassesSlices(item.path, axis))
      {
        bump(counts, value);
      }
      if (PassesSlices(item.path, axis, true, false))
      {
        bump(reach, value);
      }
    }
    const other = axis === "subsystem" ? "layer" : "subsystem";
    row.innerHTML = keys.map((value) =>
    {
      const count = counts.get(value) ?? 0;
      const on = all || selected.has(value);
      // A value with no file at all cannot be switched on, since it would only empty the scene. One whose
      // files an eye hid can be: switching it on brings them back. A selected value stays clickable.
      const unavailable = (total.get(value) ?? 0) === 0 && !selected.has(value);
      // Off for now only because of the other strip: clicking it brings in what it needs.
      const hiddenOnly = (held.get(value) ?? 0) > 0 && (reach.get(value) ?? 0) === 0;
      const crossing = !unavailable && !hiddenOnly && count === 0 && !selected.has(value);
      const label = GroupLabel(axis, value);
      let why: string;
      if (hiddenOnly)
      {
        why = "its files are hidden in the scene (an eye, or Extras off)";
      }
      else if (S.tagFilter !== null)
      {
        why = "no files in it carry the tag " + S.tagFilter;
      }
      else if (SliceSet(other).size > 0)
      {
        why = "no files in it are in the selected " + other + "s";
      }
      else
      {
        why = "it holds no files";
      }
      let title: string;
      if (unavailable)
      {
        title = label + ": nothing to show — " + why;
      }
      else if (hiddenOnly && !on)
      {
        title = "Show " + axis + ": " + label + " — brings back its hidden files (double-click: show only this)";
      }
      else if (on)
      {
        title = "Hide " + axis + ": " + label + (count === 0 ? " — " + why : "") + (hiddenOnly ? " (double-click: show only this and bring them back)" : " (double-click: show only this)");
      }
      else if (crossing)
      {
        title = "Also show " + axis + ": " + label + " — also switches on its " + other + "s";
      }
      else
      {
        title = "Also show " + axis + ": " + label + " (double-click: show only this)";
      }
      const chipClass = (on && !unavailable && !crossing ? " on" : "") + (unavailable ? " empty" : "") + (crossing ? " cross" : "") + (on && !unavailable && count === 0 ? " zero" : "");
      return '<button type="button" class="fchip' + chipClass +
        '" data-slice="' + axis + '" data-value="' + EscapeHtml(value) + '" aria-pressed="' + String(on && !unavailable && !crossing) + '"' +
        (unavailable ? ' aria-disabled="true"' : "") + ' style="--c:' +
        GroupColor(axis, value) + '" title="' + EscapeHtml(title) + '">' +
        '<span class="fdot"></span><span class="fname">' + EscapeHtml(label) + '</span><span class="fcount">' + count + "</span></button>";
    }).join("");
    group.hidden = keys.length === 0;
    anyShown.push(keys.length > 0);
  }
  const strip = document.getElementById("outliner-filters");
  if (strip !== null)
  {
    strip.hidden = !anyShown.some(Boolean);
  }
}

// The rows for filters that live outside the strip: an ad-hoc isolation, and the tag filter.
function RenderChips(): void
{
  const chips: string[] = [];
  if (S.isolatedFiles !== null)
  {
    chips.push('<span class="ochip"><b>isolate</b><span>' + S.isolatedFiles.size + (S.isolatedFiles.size === 1 ? " file" : " files") + '</span><button type="button" data-chip="isolate" title="Remove this filter" aria-label="Remove this filter">✕</button></span>');
  }
  if (S.tagFilter !== null)
  {
    chips.push('<span class="ochip"><b>tag</b><span>' + EscapeHtml(S.tagFilter) + '</span><button type="button" data-chip="tag" title="Remove this filter" aria-label="Remove this filter">✕</button></span>');
  }
  const box = document.getElementById("outliner-chips")!;
  box.innerHTML = chips.join("");
  box.hidden = chips.length === 0;
}

// The counts: how many files the tree lists, and how many of all files the scene draws.
function RenderCounts(shown: number): void
{
  const files = OutlineFiles();
  const inScene = files.filter((item) => InScene(item.path)).length;
  const listed = document.getElementById("outliner-count");
  if (listed !== null)
  {
    listed.textContent = shown === files.length ? String(files.length) : shown + " / " + files.length;
  }
  const note = document.getElementById("outliner-file-count");
  if (note !== null)
  {
    note.textContent = inScene + " of " + files.length + " in scene";
  }
  const clear = document.getElementById("outliner-clear");
  if (clear !== null)
  {
    clear.hidden = S.outliner.query === "" && !HasFilters() && S.outliner.collapsed.size === 0;
  }
  const filterBadge = document.getElementById("rtab-filter-badge");
  if (filterBadge !== null)
  {
    const activeFilters = FilterCount();
    filterBadge.hidden = activeFilters === 0;
    filterBadge.textContent = String(activeFilters);
  }
  const fold = document.getElementById("outliner-collapse");
  if (fold !== null)
  {
    const expand = AllFolded();
    const label = expand ? "Open every group" : "Fold every group";
    fold.classList.toggle("expand", expand);
    fold.title = label;
    fold.setAttribute("aria-label", label);
  }
}

// Whether an eye hides this file, or a folder above it. Extras being off does not count.
function IsEyeHidden(path: string): boolean
{
  if (S.outliner.shownFiles.has(path))
  {
    return false;
  }
  if (S.outliner.hiddenFiles.has(path))
  {
    return true;
  }
  return AncestorFolders(path).some((folder) => S.hiddenFolders.has(folder));
}

// The group rows that must stay open so an eye-hidden file or folder stays listed: a hidden
// file keeps its folder's chain open, and a hidden folder keeps its parent's chain open.
function GroupsStayingOpen(): Set<string>
{
  const stay = new Set<string>();
  for (const folder of FoldersToKeepOpen(S.outliner.hiddenFiles, S.hiddenFolders))
  {
    stay.add("folder:" + folder);
  }
  for (const item of OutlineFiles())
  {
    if (!IsEyeHidden(item.path))
    {
      continue;
    }
    for (const axis of ["subsystem", "layer"] as GroupAxis[])
    {
      stay.add(axis + ":" + SliceValue(item.path, axis));
    }
  }
  return stay;
}

// Every folder path the folder tree can fold.
function AllFolderKeys(): string[]
{
  const paths = new Set<string>();
  for (const item of OutlineFiles())
  {
    let dir = FolderOf(item.path);
    while (dir !== "")
    {
      paths.add(dir);
      dir = FolderOf(dir);
    }
  }
  return [...paths];
}

// The fold keys of every group the current listing can show.
function GroupFoldKeys(): string[]
{
  if (S.outliner.group === "folder")
  {
    return AllFolderKeys().map((path) => "folder:" + path);
  }
  const axis = S.outliner.group;
  return [...new Set(OutlineFiles().map((item) => axis + ":" + SliceValue(item.path, axis)))];
}

// The group rows a fold-all may close: those that do not hold an eye-hidden item.
function FoldableGroupKeys(): string[]
{
  const stay = GroupsStayingOpen();
  return GroupFoldKeys().filter((key) => !stay.has(key));
}

// Whether every group a fold-all may close is folded, so the button should open them instead.
function AllFolded(): boolean
{
  const keys = FoldableGroupKeys();
  if (keys.length === 0)
  {
    return false;
  }
  const folds = ActiveFolds();
  return keys.every((key) => folds.has(key));
}

// Folds every group in the tree, or, when they are all folded already, opens every one again.
// A group holding an eye-hidden file or folder stays open, so the hidden row is never lost.
function CollapseAllOutliner(): void
{
  const folds = ActiveFolds();
  const stay = GroupsStayingOpen();
  if (AllFolded())
  {
    folds.clear();
  }
  else
  {
    for (const key of GroupFoldKeys())
    {
      folds.delete(key);
    }
    for (const key of GroupFoldKeys())
    {
      if (!stay.has(key))
      {
        folds.add(key);
      }
    }
  }
  RenderOutliner();
}

// Opens the groups that hold a file or folder, so a choice made in the scene is never folded out of sight.
function RevealInOutliner(path: string, isFolder: boolean): void
{
  if (S.outliner.group === "folder")
  {
    for (let dir = FolderOf(path); dir !== ""; dir = FolderOf(dir))
    {
      S.outliner.collapsed.delete("folder:" + dir);
      searchFolds.delete("folder:" + dir);
    }
    return;
  }
  if (isFolder)
  {
    return;
  }
  const key = S.outliner.group + ":" + SliceValue(path, S.outliner.group);
  S.outliner.collapsed.delete(key);
  searchFolds.delete(key);
}

// The file or folder last brought into view, so the tree scrolls to a new choice once and then leaves the scroll alone.
let revealedPath: string | null = null;

// The row the keyboard sits on, kept by key so it survives the tree being redrawn.
let focusKey: string | null = null;

function SetOutlinerFocus(key: string | null): void
{
  focusKey = key;
}

// Points the grouping radios at the mode the tree is in, and disables the ones with nothing to group.
function SyncGroupRadios(): void
{
  for (const box of document.querySelectorAll<HTMLInputElement>("[data-group]"))
  {
    box.checked = box.dataset.group === S.outliner.group;
    box.disabled = (box.dataset.group === "subsystem" && !HasSubsystems()) || (box.dataset.group === "layer" && !HasLayers());
  }
}

// Draws the one tree, then restores its scroll, its Tab row, and the scroll to a new choice.
function RenderTree(terms: string[], files: IFileSpot[], chosen: string | null): void
{
  const tree = document.getElementById("outliner-tree");
  if (tree === null)
  {
    return;
  }
  const hadFocus = tree.contains(document.activeElement);
  const scroll = tree.scrollTop;
  let why: string;
  if (S.NODES.length === 0)
  {
    why = "No files yet.";
  }
  else if (terms.length > 0)
  {
    why = "Nothing matches “" + EscapeHtml(S.outliner.query.trim()) + "”.";
  }
  else
  {
    why = "Nothing matches these filters.";
  }
  const empty = '<p class="oempty">' + why + "</p>";
  tree.innerHTML = S.outliner.group === "folder"
    ? FolderLevel(FolderTree(files), 0, terms) || empty
    : GroupedLevel(files, S.outliner.group, 0, terms) || empty;
  tree.scrollTop = scroll;

  // One row takes Tab at a time: the one the keyboard was on, else the chosen one, else the first.
  const rows = [...tree.querySelectorAll<HTMLElement>(".orow")];
  let current = focusKey !== null ? rows.find((row) => row.dataset.key === focusKey) : undefined;
  if (current === undefined)
  {
    current = tree.querySelector<HTMLElement>(".orow.sel") ?? undefined;
  }
  if (current === undefined)
  {
    current = rows[0];
  }
  if (current !== undefined)
  {
    current.tabIndex = 0;
    focusKey = current.dataset.key ?? null;
    if (hadFocus)
    {
      current.focus({ preventScroll: true });
    }
  }
  if (chosen !== revealedPath)
  {
    revealedPath = chosen;
    tree.querySelector(".orow.sel")?.scrollIntoView({ block: "nearest" });
  }
}

// Fills the filter strip and the one tree, which lists files by folder or flat under a subsystem or layer.
function RenderOutliner(): void
{
  const terms = QueryTerms(S.outliner.query);
  const joined = terms.join(" ");
  if (joined !== searchFoldsFor)
  {
    searchFolds.clear();
    searchFoldsFor = joined;
  }
  const chosenFile = ChosenFilePath();
  const chosenFolder = Chosen.node >= 0 && Chosen.file < 0 && S.NODES[Chosen.node] ? S.NODES[Chosen.node].id : null;
  const chosen = chosenFile ?? (chosenFolder !== null && chosenFolder !== "" ? chosenFolder + "/" : null);
  if (S.outliner.group === "subsystem" && !HasSubsystems())
  {
    S.outliner.group = "folder";
  }
  if (S.outliner.group === "layer" && !HasLayers())
  {
    S.outliner.group = "folder";
  }
  if (chosen !== null && chosen !== revealedPath)
  {
    RevealInOutliner(chosenFile ?? chosenFolder!, chosenFile === null);
  }
  const files = ShownFiles(terms);
  CountFolderSeen();
  SyncGroupRadios();
  RenderTree(terms, files, chosen);
  RenderFilterStrip();
  RenderChips();
  RenderCounts(files.length);
}

/* ------------------------------------------------------ outliner panel ---- */

// The outliner can be put away, leaving a narrow tab at the right edge that brings it back.
// The choice is remembered per browser, so a reload leaves the panel where it was left.
const OutlinerHiddenKey = "codespace.outliner.hidden";

function SetOutlinerHidden(hidden: boolean): void
{
  document.body.classList.toggle("outliner-hidden", hidden);
  const tab = document.getElementById("outliner-show");
  const close = document.getElementById("outliner-hide");
  const dockClose = document.getElementById("dock-right-hide");
  if (tab !== null)
  {
    tab.hidden = !hidden;
  }
  if (close !== null)
  {
    close.setAttribute("aria-expanded", String(!hidden));
  }
  if (dockClose !== null)
  {
    dockClose.setAttribute("aria-expanded", String(!hidden));
  }
  try { localStorage.setItem(OutlinerHiddenKey, hidden ? "1" : "0"); }
  catch
  {
    /* storage can be off, and the panel still collapses for this visit */
  }
}

export function RevealOutliner(): void
{
  if (document.body.classList.contains("outliner-hidden"))
  {
    SetOutlinerHidden(false);
  }
}

document.getElementById("outliner-hide")?.addEventListener("click", () => SetOutlinerHidden(true));
document.getElementById("dock-right-hide")?.addEventListener("click", () => SetOutlinerHidden(true));
document.getElementById("outliner-show")?.addEventListener("click", () => SetOutlinerHidden(false));
try { if (localStorage.getItem(OutlinerHiddenKey) === "1") SetOutlinerHidden(true); }
catch
{
  /* storage can be off
  the panel starts open */
}

export { CollapseAllOutliner, SetOutlinerFocus, RenderOutliner, ToggleFold };
