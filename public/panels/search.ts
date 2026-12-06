import { S, render } from "../core/state.js";
import { revealOutliner, renderOutliner } from "./outliner.js";

const searchInput = document.getElementById("search") as HTMLInputElement;

// The outliner filters in place as you type; `/` or Ctrl+K jumps here.
function openSearch(): void
{
  revealOutliner();
  window.dispatchEvent(new CustomEvent("codespace:right-tab", { detail: "outliner" }));
  searchInput.focus();
  searchInput.select();
}
searchInput.addEventListener("input", () =>
{
  S.outliner.query = searchInput.value;
  renderOutliner();
});
searchInput.addEventListener("keydown", (event) =>
{
  // Escape empties the search first, keeping the strip and the folds; a second Escape leaves the box.
  if (event.key === "Escape")
  {
    event.preventDefault();
    event.stopPropagation();
    if (searchInput.value !== "") { searchInput.value = ""; S.outliner.query = ""; renderOutliner(); }
    else searchInput.blur();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); stepMatch(event.key === "ArrowDown" ? 1 : -1); return; }
  if (event.key === "Enter")
  {
    // Enter chooses the match the arrows picked, or the first one.
    event.preventDefault();
    const tree = document.getElementById("outliner-tree")!;
    const row = tree.querySelector<HTMLElement>(".orow.hl") ?? tree.querySelector<HTMLElement>("[data-path], [data-symbol]");
    row?.click();
  }
});

// Moves the picked match up or down the file and symbol rows the tree lists, while the search keeps focus.
function stepMatch(direction: number): void
{
  const rows = [...document.querySelectorAll<HTMLElement>("#outliner-tree [data-path], #outliner-tree [data-symbol]")];
  if (rows.length === 0) return;
  const at = rows.findIndex((row) => row.classList.contains("hl"));
  rows[at]?.classList.remove("hl");
  const next = rows[at < 0 ? (direction > 0 ? 0 : rows.length - 1) : (at + direction + rows.length) % rows.length]!;
  next.classList.add("hl");
  next.scrollIntoView({ block: "nearest" });
  const path = next.dataset.path ?? next.dataset.symbolpath ?? null;
  if (path !== S.hoveredPath) { S.hoveredPath = path; render(); }
}

export { searchInput, openSearch };
