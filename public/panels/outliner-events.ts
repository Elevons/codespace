import { S, fileIndex, render } from "../core/state.js";
import type { GroupAxis } from "../core/filter.js";
import { openFile, openSymbol } from "./blocks.js";
import { select, selectFile, toggleFileSelection } from "./info.js";
import { collapseAllOutliner, renderOutliner, setOutlinerFocus, toggleFold } from "./outliner.js";
import { clickSlice, dropIsolation, clearOutliner, isolateSlice, redrawScene, toggleEye } from "./outliner-actions.js";
import { folderNode } from "./outliner-rows.js";
import { searchInput } from "./search.js";

const outlinerTree = document.getElementById("outliner-tree") as HTMLElement;
const outlinerFilter = document.getElementById("outliner-filter") as HTMLButtonElement;
const outlinerOptions = document.getElementById("outliner-options") as HTMLElement;
outlinerFilter.addEventListener("click", () =>
{
  const open = outlinerOptions.hidden;
  outlinerOptions.hidden = !open;
  outlinerFilter.setAttribute("aria-expanded", String(open));
});
document.getElementById("outliner-clear")!.addEventListener("click", () => clearOutliner());

/* ------------------------------------------------ outliner on a phone ---- */

// Something was chosen from the outliner. On a phone, mobile.ts closes the sheet so the map can show
// it; a file row waits out the double-tap window first, so the sheet does not vanish under a second tap.
let settleTimer = 0;
function settleOutliner(delay = 0): void
{
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => window.dispatchEvent(new Event("codespace:chosen")), delay);
}

// A chip that cannot be switched on says why in the footer, since a touch screen shows no tooltip.
let noteTimer = 0;
function showOutlinerNote(text: string): void
{
  const note = document.getElementById("outliner-file-count")!;
  note.textContent = text;
  note.classList.add("note");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => { note.classList.remove("note"); renderOutliner(); }, 3200);
}
document.getElementById("outliner-collapse")!.addEventListener("click", collapseAllOutliner);

// The file row clicked last, and when, so a quick second click on it opens its source.
const lastRowClick = { path: null as string | null, at: 0 };

outlinerTree.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;

  // An eye hides its row in the scene.
  const eye = target.closest("[data-eye]") as HTMLElement | null;
  if (eye) { toggleEye(eye.dataset.eye!); return; }

  // The keyboard follows the pointer, so arrows pick up from the row last clicked.
  const clicked = target.closest(".orow") as HTMLElement | null;
  if (clicked) setOutlinerFocus(clicked.dataset.key ?? null);

  // A file's subsystem or layer dot shows only that value, or, clicked again, every value.
  const slice = target.closest("[data-slice]") as HTMLElement | null;
  if (slice && !slice.classList.contains("empty")) { isolateSlice(slice.dataset.slice as GroupAxis, slice.dataset.value!); return; }

  // A tag badge sets the tag filter.
  const tag = target.closest("[data-tag]") as HTMLElement | null;
  if (tag)
  {
    const value = tag.dataset.tag!;
    S.tagFilter = S.tagFilter === value ? null : value;
    redrawScene();
    return;
  }

  // A symbol row opens its file's symbol in the code panel.
  const symbol = target.closest("[data-symbol]") as HTMLElement | null;
  if (symbol)
  {
    const path = symbol.dataset.symbolpath!;
    const [nodeIndex, at] = fileIndex(path);
    if (nodeIndex >= 0) { selectFile(nodeIndex, at); openSymbol(path, symbol.dataset.symbol!); settleOutliner(); }
    return;
  }

  // A group row's caret folds it (Alt folds everything inside too). Elsewhere on a folder row, the first
  // click chooses that folder in the scene and a second folds it; subsystem and layer rows simply fold.
  const fold = target.closest("[data-fold]") as HTMLElement | null;
  if (fold)
  {
    const key = fold.dataset.fold!;
    const node = fold.dataset.folder !== undefined ? folderNode(fold.dataset.folder) : -1;
    // On a phone the tree is browsed by tapping folders open; a folder is chosen on the map instead.
    const phone = document.body.classList.contains("phone");
    if (phone || target.closest("[data-caret]") || node < 0 || (S.selected === node && S.selectedFile < 0)) { toggleFold(key, event.altKey); return; }
    if (fold.getAttribute("aria-expanded") === "false") S.outliner.collapsed.delete(key);
    select(node);
    settleOutliner();
    return;
  }

  // A file row chooses the file, the same as clicking its box in the scene; a second click soon after
  // opens its whole source. The first click redraws the tree, which replaces the row, so the browser's
  // own dblclick never reaches it: the pair is timed here instead.
  const row = target.closest("[data-path]") as HTMLElement | null;
  if (row)
  {
    const path = row.dataset.path!;
    // Shift on a file adds it to the selection, or takes it out again, without moving the map.
    if (event.shiftKey || event.metaKey || event.ctrlKey)
    {
      const [nodeIndex, at] = fileIndex(path);
      if (nodeIndex >= 0) toggleFileSelection(nodeIndex, at);
      lastRowClick.path = null;
      settleOutliner();
      return;
    }
    const now = performance.now();
    if (lastRowClick.path === path && now - lastRowClick.at < 450) { lastRowClick.path = null; void openFile(path); settleOutliner(); return; }
    lastRowClick.path = path;
    lastRowClick.at = now;
    const [nodeIndex, at] = fileIndex(path);
    if (nodeIndex >= 0) selectFile(nodeIndex, at);
    settleOutliner(460);
  }
});

// The filter strip redraws its chips on every render, so one delegated handler covers them all:
// a click hides or shows a value, a double click isolates it.
document.getElementById("outliner-filters")!.addEventListener("click", (event) =>
{
  const chip = (event.target as HTMLElement).closest("[data-slice]") as HTMLElement | null;
  if (chip && chip.classList.contains("empty")) { showOutlinerNote(chip.title); return; }
  if (chip) { clickSlice(chip.dataset.slice as GroupAxis, chip.dataset.value!); return; }
});


// The chips above the tree name filters that live outside the strip; their cross removes one.
document.getElementById("outliner-chips")!.addEventListener("click", (event) =>
{
  const chip = (event.target as HTMLElement).closest("[data-chip]") as HTMLElement | null;
  if (!chip) return;
  if (chip.dataset.chip === "isolate") { dropIsolation(); redrawScene(); return; }
  S.tagFilter = null;
  redrawScene();
});


// The keyboard walks the tree: arrows move and fold, Enter chooses, Space flips the eye, and
// typing a letter jumps to the search.
outlinerTree.addEventListener("keydown", (event) =>
{
  const row = (event.target as HTMLElement).closest(".orow") as HTMLElement | null;
  if (!row || event.ctrlKey || event.metaKey) return;
  const rows = [...outlinerTree.querySelectorAll<HTMLElement>(".orow")];
  const at = rows.indexOf(row);
  const depth = Number(row.dataset.depth ?? 0);
  const group = row.dataset.fold;
  const open = row.getAttribute("aria-expanded") === "true";
  const go = (next: HTMLElement | undefined) =>
  {
    if (!next) return;
    row.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
    next.scrollIntoView({ block: "nearest" });
    setOutlinerFocus(next.dataset.key ?? null);
    const path = next.dataset.path ?? next.dataset.symbolpath ?? null;
    if (path !== S.hoveredPath) { S.hoveredPath = path; render(); }
  };
  let handled = true;
  switch (event.key)
  {
    case "ArrowDown": go(rows[at + 1]); break;
    case "ArrowUp": go(rows[at - 1]); break;
    case "Home": go(rows[0]); break;
    case "End": go(rows[rows.length - 1]); break;
    case "PageDown": go(rows[Math.min(rows.length - 1, at + 10)]); break;
    case "PageUp": go(rows[Math.max(0, at - 10)]); break;
    case "ArrowRight":
      if (group && !open) toggleFold(group, event.altKey);
      else if (group) go(rows[at + 1]);
      break;
    case "ArrowLeft":
      if (group && open) toggleFold(group, event.altKey);
      else go(rows.slice(0, at).reverse().find((other) => Number(other.dataset.depth ?? 0) < depth && other.dataset.fold));
      break;
    case "Enter":
      if (row.dataset.path && event.shiftKey) void openFile(row.dataset.path);
      else row.click();
      break;
    case " ":
    {
      const eye = row.querySelector<HTMLElement>("[data-eye]");
      if (eye) toggleEye(eye.dataset.eye!);
      break;
    }
    default:
      handled = false;
      if (event.key.length === 1 && !event.altKey && event.key !== "/" && event.key !== "?" && !/^[frFR\[\]]$/.test(event.key))
      {
        // A printable letter starts a search with it, the way a file manager's tree does.
        searchInput.focus();
      }
  }
  if (handled) { event.preventDefault(); event.stopPropagation(); }
});

// Hovering a row lights its box in the scene, and the reverse happens in main.ts.
outlinerTree.addEventListener("mouseover", (event) =>
{
  const row = (event.target as HTMLElement).closest("[data-path], [data-symbolpath]") as HTMLElement | null;
  const path = row ? row.dataset.path ?? row.dataset.symbolpath! : null;
  if (path !== S.hoveredPath) { S.hoveredPath = path; render(); }
});
outlinerTree.addEventListener("mouseleave", () =>
{
  if (S.hoveredPath !== null) { S.hoveredPath = null; render(); }
});

// The grouping radios choose how the one tree lists files: by folder, or flat under subsystems or layers.
document.querySelectorAll<HTMLInputElement>("[data-group]").forEach((box) =>
{
  box.addEventListener("change", () =>
  {
    if (!box.checked) return;
    S.outliner.group = box.dataset.group as GroupAxis;
    renderOutliner();
  });
});
