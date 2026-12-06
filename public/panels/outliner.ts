import { S, hasFilters, filterCount, matchesTagFilter, filePath, inScene as isInScene, sliceValue } from "../core/state.js";
import { folderOf } from "../core/rules.js";
import { ancestorFolders, foldersToKeepOpen, queryTerms } from "../core/filter.js";
import type { GroupAxis } from "../core/filter.js";
import { escapeHtml } from "./code.js";
import { activeFolds, groupColor, groupKeys, groupLabel, hasLayers, hasSubsystems, outlineFiles, passesSlices, searchFolds, shownFiles, sliceSet } from "./outliner-model.js";
import { countFolderSeen, folderLevel, folderTree, groupedLevel } from "./outliner-rows.js";

// The search whose folds `searchFolds` holds; a new search drops them.
let searchFoldsFor = "";

// Folds or opens one group row; with `deep`, every group beneath it follows.
function toggleFold(key: string, deep = false): void
{
  const folds = activeFolds();
  const fold = !folds.has(key);
  const keys = deep && key.startsWith("folder:") ? [key, ...allFolderKeys().filter((path) => path.startsWith(key.slice(7) + "/")).map((path) => "folder:" + path)] : [key];
  for (const one of keys) { if (fold) folds.add(one); else folds.delete(one); }
  renderOutliner();
}

// The filter strip: one switch per subsystem and per layer, each with a live count. A value is on
// when the strip holds no selection (everything) or when it is one of the selected values.
function renderFilterStrip(): void
{
  const files = outlineFiles();
  const anyShown: boolean[] = [];
  for (const axis of ["subsystem", "layer"] as GroupAxis[])
  {
    const group = document.getElementById("filter-group-" + axis);
    const row = document.getElementById("filter-" + axis);
    if (!group || !row) continue;
    const absent = (axis === "subsystem" && !hasSubsystems()) || (axis === "layer" && !hasLayers());
    const present = absent ? [] : [...new Set(files.map((item) => sliceValue(item.path, axis)))];
    const keys = groupKeys(axis, present);
    const selected = sliceSet(axis);
    const all = selected.size === 0;
    // What each value holds under the other axis's selection: drawn, and before the eyes hide any.
    // "reach" ignores the other strip too: a value can be switched on whenever it has files to draw,
    // since switching it on brings the other strip's values it needs along with it.
    const counts = new Map<string, number>(), held = new Map<string, number>(), reach = new Map<string, number>(), total = new Map<string, number>();
    const bump = (map: Map<string, number>, value: string) => map.set(value, (map.get(value) ?? 0) + 1);
    for (const item of files)
    {
      const value = sliceValue(item.path, axis);
      if (matchesTagFilter(item.path)) bump(total, value);
      if (passesSlices(item.path, axis, false)) bump(held, value);
      if (passesSlices(item.path, axis)) bump(counts, value);
      if (passesSlices(item.path, axis, true, false)) bump(reach, value);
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
      const label = groupLabel(axis, value);
      const why = hiddenOnly ? "its files are hidden in the scene (an eye, or Extras off)"
        : S.tagFilter !== null ? "no files in it carry the tag " + S.tagFilter
        : sliceSet(other).size > 0 ? "no files in it are in the selected " + other + "s"
        : "it holds no files";
      const title = unavailable ? label + ": nothing to show — " + why
        : hiddenOnly && !on ? "Show " + axis + ": " + label + " — brings back its hidden files (double-click: show only this)"
        : on ? "Hide " + axis + ": " + label + (count === 0 ? " — " + why : "") + (hiddenOnly ? " (double-click: show only this and bring them back)" : " (double-click: show only this)")
        : crossing ? "Also show " + axis + ": " + label + " — also switches on its " + other + "s"
        : "Also show " + axis + ": " + label + " (double-click: show only this)";
      return '<button type="button" class="fchip' + (on && !unavailable && !crossing ? " on" : "") + (unavailable ? " empty" : "") + (crossing ? " cross" : "") + (on && !unavailable && count === 0 ? " zero" : "") +
        '" data-slice="' + axis + '" data-value="' + escapeHtml(value) + '" aria-pressed="' + String(on && !unavailable && !crossing) + '"' +
        (unavailable ? ' aria-disabled="true"' : "") + ' style="--c:' +
        groupColor(axis, value) + '" title="' + escapeHtml(title) + '">' +
        '<span class="fdot"></span><span class="fname">' + escapeHtml(label) + '</span><span class="fcount">' + count + "</span></button>";
    }).join("");
    group.hidden = keys.length === 0;
    anyShown.push(keys.length > 0);
  }
  const strip = document.getElementById("outliner-filters");
  if (strip) strip.hidden = !anyShown.some(Boolean);
}

// The rows for filters that live outside the strip: an ad-hoc isolation, and the tag filter.
function renderChips(): void
{
  const chips: string[] = [];
  if (S.isolatedFiles !== null)
    chips.push('<span class="ochip"><b>isolate</b><span>' + S.isolatedFiles.size + (S.isolatedFiles.size === 1 ? " file" : " files") + '</span><button type="button" data-chip="isolate" title="Remove this filter" aria-label="Remove this filter">✕</button></span>');
  if (S.tagFilter !== null)
    chips.push('<span class="ochip"><b>tag</b><span>' + escapeHtml(S.tagFilter) + '</span><button type="button" data-chip="tag" title="Remove this filter" aria-label="Remove this filter">✕</button></span>');
  const box = document.getElementById("outliner-chips")!;
  box.innerHTML = chips.join("");
  box.hidden = chips.length === 0;
}

// The counts: how many files the tree lists, and how many of all files the scene draws.
function renderCounts(shown: number): void
{
  const files = outlineFiles();
  const inScene = files.filter((item) => isInScene(item.path)).length;
  const listed = document.getElementById("outliner-count");
  if (listed) listed.textContent = shown === files.length ? String(files.length) : shown + " / " + files.length;
  const note = document.getElementById("outliner-file-count");
  if (note) note.textContent = inScene + " of " + files.length + " in scene";
  const clear = document.getElementById("outliner-clear");
  if (clear) clear.hidden = S.outliner.query === "" && !hasFilters() && S.outliner.collapsed.size === 0;
  const filterBadge = document.getElementById("rtab-filter-badge");
  if (filterBadge)
  {
    const activeFilters = filterCount();
    filterBadge.hidden = activeFilters === 0;
    filterBadge.textContent = String(activeFilters);
  }
  const fold = document.getElementById("outliner-collapse");
  if (fold)
  {
    const expand = allFolded();
    const label = expand ? "Open every group" : "Fold every group";
    fold.classList.toggle("expand", expand);
    fold.title = label;
    fold.setAttribute("aria-label", label);
  }
}

// Whether an eye hides this file, or a folder above it. Extras being off does not count.
function isEyeHidden(path: string): boolean
{
  if (S.outliner.shownFiles.has(path)) return false;
  if (S.outliner.hiddenFiles.has(path)) return true;
  return ancestorFolders(path).some((folder) => S.hiddenFolders.has(folder));
}

// The group rows that must stay open so an eye-hidden file or folder stays listed: a hidden
// file keeps its folder's chain open, and a hidden folder keeps its parent's chain open.
function groupsStayingOpen(): Set<string>
{
  const stay = new Set<string>();
  for (const folder of foldersToKeepOpen(S.outliner.hiddenFiles, S.hiddenFolders)) stay.add("folder:" + folder);
  for (const item of outlineFiles())
  {
    if (!isEyeHidden(item.path)) continue;
    for (const axis of ["subsystem", "layer"] as GroupAxis[]) stay.add(axis + ":" + sliceValue(item.path, axis));
  }
  return stay;
}

// Every folder path the folder tree can fold.
function allFolderKeys(): string[]
{
  const paths = new Set<string>();
  for (const item of outlineFiles())
  {
    let dir = folderOf(item.path);
    while (dir !== "") { paths.add(dir); dir = folderOf(dir); }
  }
  return [...paths];
}

// The fold keys of every group the current listing can show.
function groupFoldKeys(): string[]
{
  if (S.outliner.group === "folder") return allFolderKeys().map((path) => "folder:" + path);
  const axis = S.outliner.group;
  return [...new Set(outlineFiles().map((item) => axis + ":" + sliceValue(item.path, axis)))];
}

// The group rows a fold-all may close: those that do not hold an eye-hidden item.
function foldableGroupKeys(): string[]
{
  const stay = groupsStayingOpen();
  return groupFoldKeys().filter((key) => !stay.has(key));
}

// Whether every group a fold-all may close is folded, so the button should open them instead.
function allFolded(): boolean
{
  const keys = foldableGroupKeys();
  if (keys.length === 0) return false;
  const folds = activeFolds();
  return keys.every((key) => folds.has(key));
}

// Folds every group in the tree, or, when they are all folded already, opens every one again.
// A group holding an eye-hidden file or folder stays open, so the hidden row is never lost.
function collapseAllOutliner(): void
{
  const folds = activeFolds();
  const stay = groupsStayingOpen();
  if (allFolded()) folds.clear();
  else
  {
    for (const key of groupFoldKeys()) folds.delete(key);
    for (const key of groupFoldKeys()) if (!stay.has(key)) folds.add(key);
  }
  renderOutliner();
}

// Opens the groups that hold a file or folder, so a choice made in the scene is never folded out of sight.
function revealInOutliner(path: string, isFolder: boolean): void
{
  if (S.outliner.group === "folder")
  {
    for (let dir = folderOf(path); dir !== ""; dir = folderOf(dir))
    {
      S.outliner.collapsed.delete("folder:" + dir);
      searchFolds.delete("folder:" + dir);
    }
    return;
  }
  if (isFolder) return;
  const key = S.outliner.group + ":" + sliceValue(path, S.outliner.group);
  S.outliner.collapsed.delete(key);
  searchFolds.delete(key);
}

// The file or folder last brought into view, so the tree scrolls to a new choice once and then leaves the scroll alone.
let revealedPath: string | null = null;

// The row the keyboard sits on, kept by key so it survives the tree being redrawn.
let focusKey: string | null = null;

function setOutlinerFocus(key: string | null): void
{
  focusKey = key;
}

// Fills the filter strip and the one tree, which lists files by folder or flat under a subsystem or layer.
function renderOutliner(): void
{
  const terms = queryTerms(S.outliner.query);
  const joined = terms.join(" ");
  if (joined !== searchFoldsFor) { searchFolds.clear(); searchFoldsFor = joined; }
  const chosenFile = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  const chosenFolder = S.selected >= 0 && S.selectedFile < 0 && S.NODES[S.selected] ? S.NODES[S.selected].id : null;
  const chosen = chosenFile ?? (chosenFolder !== null && chosenFolder !== "" ? chosenFolder + "/" : null);
  if (S.outliner.group === "subsystem" && !hasSubsystems()) S.outliner.group = "folder";
  if (S.outliner.group === "layer" && !hasLayers()) S.outliner.group = "folder";
  if (chosen !== null && chosen !== revealedPath) revealInOutliner(chosenFile ?? chosenFolder!, chosenFile === null);
  const files = shownFiles(terms);
  countFolderSeen();

  document.querySelectorAll<HTMLInputElement>("[data-group]").forEach((box) =>
  {
    box.checked = box.dataset.group === S.outliner.group;
    box.disabled = (box.dataset.group === "subsystem" && !hasSubsystems()) || (box.dataset.group === "layer" && !hasLayers());
  });

  const tree = document.getElementById("outliner-tree");
  if (tree)
  {
    const hadFocus = tree.contains(document.activeElement);
    const scroll = tree.scrollTop;
    const why = S.NODES.length === 0 ? "No files yet."
      : terms.length > 0 ? "Nothing matches “" + escapeHtml(S.outliner.query.trim()) + "”." : "Nothing matches these filters.";
    const empty = '<p class="oempty">' + why + "</p>";
    tree.innerHTML = S.outliner.group === "folder"
      ? folderLevel(folderTree(files), 0, terms) || empty
      : groupedLevel(files, S.outliner.group, 0, terms) || empty;
    tree.scrollTop = scroll;

    // One row takes Tab at a time: the one the keyboard was on, else the chosen one, else the first.
    const rows = [...tree.querySelectorAll<HTMLElement>(".orow")];
    const current = (focusKey !== null ? rows.find((row) => row.dataset.key === focusKey) : undefined) ??
      tree.querySelector<HTMLElement>(".orow.sel") ?? rows[0];
    if (current)
    {
      current.tabIndex = 0;
      focusKey = current.dataset.key ?? null;
      if (hadFocus) current.focus({ preventScroll: true });
    }
    if (chosen !== revealedPath)
    {
      revealedPath = chosen;
      tree.querySelector(".orow.sel")?.scrollIntoView({ block: "nearest" });
    }
  }
  renderFilterStrip();
  renderChips();
  renderCounts(files.length);
}

/* ------------------------------------------------------ outliner panel ---- */

// The outliner can be put away, leaving a narrow tab at the right edge that brings it back.
// The choice is remembered per browser, so a reload leaves the panel where it was left.
const OutlinerHiddenKey = "codespace.outliner.hidden";

function setOutlinerHidden(hidden: boolean): void
{
  document.body.classList.toggle("outliner-hidden", hidden);
  const tab = document.getElementById("outliner-show");
  const close = document.getElementById("outliner-hide");
  const dockClose = document.getElementById("dock-right-hide");
  if (tab) tab.hidden = !hidden;
  if (close) close.setAttribute("aria-expanded", String(!hidden));
  if (dockClose) dockClose.setAttribute("aria-expanded", String(!hidden));
  try { localStorage.setItem(OutlinerHiddenKey, hidden ? "1" : "0"); }
  catch { /* storage can be off, and the panel still collapses for this visit */ }
}

export function revealOutliner(): void
{
  if (document.body.classList.contains("outliner-hidden")) setOutlinerHidden(false);
}

document.getElementById("outliner-hide")?.addEventListener("click", () => setOutlinerHidden(true));
document.getElementById("dock-right-hide")?.addEventListener("click", () => setOutlinerHidden(true));
document.getElementById("outliner-show")?.addEventListener("click", () => setOutlinerHidden(false));
try { if (localStorage.getItem(OutlinerHiddenKey) === "1") setOutlinerHidden(true); }
catch { /* storage can be off; the panel starts open */ }

export { collapseAllOutliner, setOutlinerFocus, renderOutliner, toggleFold };
