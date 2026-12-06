import { Emit } from "../core/events.js";
import { SetHoveredPath, Chosen, S, FileIndex, Render, IsPhone } from "../core/state.js";
import type { GroupAxis } from "../core/filter.js";
import { OpenFileAsync, OpenSymbol } from "./blocks.js";
import { Select, SelectFile, ToggleFileSelection } from "./info.js";
import { CollapseAllOutliner, RenderOutliner, SetOutlinerFocus, ToggleFold } from "./outliner.js";
import { ClickSlice, DropIsolation, ClearOutliner, IsolateSlice, RedrawScene, ToggleEye } from "./outliner-actions.js";
import { FolderNodeIndex } from "./outliner-rows.js";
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
document.getElementById("outliner-clear")!.addEventListener("click", () => ClearOutliner());

/* ------------------------------------------------ outliner on a phone ---- */

// Something was chosen from the outliner. On a phone, mobile.ts closes the sheet so the map can show
// it; a file row waits out the double-tap window first, so the sheet does not vanish under a second tap.
let settleTimer = 0;
function SettleOutliner(delay: number = 0): void
{
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => Emit("codespace:chosen"), delay);
}

// A chip that cannot be switched on says why in the footer, since a touch screen shows no tooltip.
let noteTimer = 0;
function ShowOutlinerNote(text: string): void
{
  const note = document.getElementById("outliner-file-count")!;
  note.textContent = text;
  note.classList.add("note");
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() =>
  {
    note.classList.remove("note");
    RenderOutliner();
  }, 3200);
}
document.getElementById("outliner-collapse")!.addEventListener("click", CollapseAllOutliner);

// The file row clicked last, and when, so a quick second click on it opens its source.
const lastRowClick = { path: null as string | null, at: 0 };

outlinerTree.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;

  // An eye hides its row in the scene.
  const eye = target.closest("[data-eye]") as HTMLElement | null;
  if (eye !== null)
  {
    ToggleEye(eye.dataset.eye!);
    return;
  }

  // The keyboard follows the pointer, so arrows pick up from the row last clicked.
  const clicked = target.closest(".orow") as HTMLElement | null;
  if (clicked !== null)
  {
    SetOutlinerFocus(clicked.dataset.key ?? null);
  }

  // A file's subsystem or layer dot shows only that value, or, clicked again, every value.
  const slice = target.closest("[data-slice]") as HTMLElement | null;
  if (slice !== null && !slice.classList.contains("empty"))
  {
    IsolateSlice(slice.dataset.slice as GroupAxis, slice.dataset.value!);
    return;
  }

  // A tag badge sets the tag filter.
  const tag = target.closest("[data-tag]") as HTMLElement | null;
  if (tag !== null)
  {
    const value = tag.dataset.tag!;
    S.tagFilter = S.tagFilter === value ? null : value;
    RedrawScene();
    return;
  }

  // A symbol row opens its file's symbol in the code panel.
  const symbol = target.closest("[data-symbol]") as HTMLElement | null;
  if (symbol !== null)
  {
    const path = symbol.dataset.symbolpath!;
    const [nodeIndex, at] = FileIndex(path);
    if (nodeIndex >= 0)
    {
      SelectFile(nodeIndex, at);
      OpenSymbol(path, symbol.dataset.symbol!);
      SettleOutliner();
    }
    return;
  }

  // A group row's caret folds it (Alt folds everything inside too). Elsewhere on a folder row, the first
  // click chooses that folder in the scene and a second folds it; subsystem and layer rows simply fold.
  const fold = target.closest("[data-fold]") as HTMLElement | null;
  if (fold !== null)
  {
    const key = fold.dataset.fold!;
    const node = fold.dataset.folder !== undefined ? FolderNodeIndex(fold.dataset.folder) : -1;
    // On a phone the tree is browsed by tapping folders open; a folder is chosen on the map instead.
    const phone = IsPhone();
    if (phone || target.closest("[data-caret]") !== null || node < 0 || (Chosen.node === node && Chosen.file < 0))
    {
      ToggleFold(key, event.altKey);
      return;
    }
    if (fold.getAttribute("aria-expanded") === "false")
    {
      S.outliner.collapsed.delete(key);
    }
    Select(node);
    SettleOutliner();
    return;
  }

  // A file row chooses the file, the same as clicking its box in the scene; a second click soon after
  // opens its whole source. The first click redraws the tree, which replaces the row, so the browser's
  // own dblclick never reaches it: the pair is timed here instead.
  const row = target.closest("[data-path]") as HTMLElement | null;
  if (row !== null)
  {
    const path = row.dataset.path!;
    // Shift on a file adds it to the selection, or takes it out again, without moving the map.
    if (event.shiftKey || event.metaKey || event.ctrlKey)
    {
      const [nodeIndex, at] = FileIndex(path);
      if (nodeIndex >= 0)
      {
        ToggleFileSelection(nodeIndex, at);
      }
      lastRowClick.path = null;
      SettleOutliner();
      return;
    }
    const now = performance.now();
    if (lastRowClick.path === path && now - lastRowClick.at < 450)
    {
      lastRowClick.path = null;
      void OpenFileAsync(path);
      SettleOutliner();
      return;
    }
    lastRowClick.path = path;
    lastRowClick.at = now;
    const [nodeIndex, at] = FileIndex(path);
    if (nodeIndex >= 0)
    {
      SelectFile(nodeIndex, at);
    }
    SettleOutliner(460);
  }
});

// The filter strip redraws its chips on every render, so one delegated handler covers them all:
// a click hides or shows a value, a double click isolates it.
document.getElementById("outliner-filters")!.addEventListener("click", (event) =>
{
  const chip = (event.target as HTMLElement).closest("[data-slice]") as HTMLElement | null;
  if (chip !== null && chip.classList.contains("empty"))
  {
    ShowOutlinerNote(chip.title);
    return;
  }
  if (chip !== null)
  {
    ClickSlice(chip.dataset.slice as GroupAxis, chip.dataset.value!);
    return;
  }
});


// The chips above the tree name filters that live outside the strip; their cross removes one.
document.getElementById("outliner-chips")!.addEventListener("click", (event) =>
{
  const chip = (event.target as HTMLElement).closest("[data-chip]") as HTMLElement | null;
  if (chip === null)
  {
    return;
  }
  if (chip.dataset.chip === "isolate")
  {
    DropIsolation();
    RedrawScene();
    return;
  }
  S.tagFilter = null;
  RedrawScene();
});


// The keyboard walks the tree: arrows move and fold, Enter chooses, Space flips the eye, and
// typing a letter jumps to the search.
outlinerTree.addEventListener("keydown", (event) =>
{
  const row = (event.target as HTMLElement).closest(".orow") as HTMLElement | null;
  if (row === null || event.ctrlKey || event.metaKey)
  {
    return;
  }
  const rows = [...outlinerTree.querySelectorAll<HTMLElement>(".orow")];
  const at = rows.indexOf(row);
  const depth = Number(row.dataset.depth ?? 0);
  const group = row.dataset.fold;
  const open = row.getAttribute("aria-expanded") === "true";
  const go = (next: HTMLElement | undefined) =>
  {
    if (next === undefined)
    {
      return;
    }
    row.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
    next.scrollIntoView({ block: "nearest" });
    SetOutlinerFocus(next.dataset.key ?? null);
    const path = next.dataset.path ?? next.dataset.symbolpath ?? null;
    if (path !== Chosen.hovered)
    {
      SetHoveredPath(path);
      Render();
    }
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
      if (group !== undefined && !open)
      {
        ToggleFold(group, event.altKey);
      }
      else if (group !== undefined)
      {
        go(rows[at + 1]);
      }
      break;
    case "ArrowLeft":
      if (group !== undefined && open)
      {
        ToggleFold(group, event.altKey);
      }
      else
      {
        go(rows.slice(0, at).reverse().find((other) => Number(other.dataset.depth ?? 0) < depth && other.dataset.fold));
      }
      break;
    case "Enter":
      if (row.dataset.path !== undefined && event.shiftKey)
      {
        void OpenFileAsync(row.dataset.path);
      }
      else
      {
        row.click();
      }
      break;
    case " ":
    {
      const eye = row.querySelector<HTMLElement>("[data-eye]");
      if (eye !== null)
      {
        ToggleEye(eye.dataset.eye!);
      }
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
  if (handled)
  {
    event.preventDefault();
    event.stopPropagation();
  }
});

// Hovering a row lights its box in the scene, and the reverse happens in main.ts.
outlinerTree.addEventListener("mouseover", (event) =>
{
  const row = (event.target as HTMLElement).closest("[data-path], [data-symbolpath]") as HTMLElement | null;
  const path = row !== null ? row.dataset.path ?? row.dataset.symbolpath! : null;
  if (path !== Chosen.hovered)
  {
    SetHoveredPath(path);
    Render();
  }
});
outlinerTree.addEventListener("mouseleave", () =>
{
  if (Chosen.hovered !== null)
  {
    SetHoveredPath(null);
    Render();
  }
});

// The grouping radios choose how the one tree lists files: by folder, or flat under subsystems or layers.
for (const box of document.querySelectorAll<HTMLInputElement>("[data-group]"))
{
  box.addEventListener("change", () =>
  {
    if (!box.checked)
    {
      return;
    }
    S.outliner.group = box.dataset.group as GroupAxis;
    RenderOutliner();
  });
}
