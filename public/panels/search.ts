import { SetHoveredPath, Chosen, S, Render } from "../core/state.js";
import { Emit } from "../core/events.js";
import { RevealOutliner, RenderOutliner } from "./outliner.js";

const searchInput = document.getElementById("search") as HTMLInputElement;

// The outliner filters in place as you type; `/` or Ctrl+K jumps here.
function OpenSearch(): void
{
  RevealOutliner();
  Emit("codespace:right-tab", "outliner");
  searchInput.focus();
  searchInput.select();
}
searchInput.addEventListener("input", () =>
{
  S.outliner.query = searchInput.value;
  RenderOutliner();
});
searchInput.addEventListener("keydown", (event) =>
{
  // Escape empties the search first, keeping the strip and the folds; a second Escape leaves the box.
  if (event.key === "Escape")
  {
    event.preventDefault();
    event.stopPropagation();
    if (searchInput.value !== "")
    {
      searchInput.value = "";
      S.outliner.query = "";
      RenderOutliner();
    }
    else
    {
      searchInput.blur();
    }
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp")
  {
    event.preventDefault();
    StepMatch(event.key === "ArrowDown" ? 1 : -1);
    return;
  }
  if (event.key === "Enter")
  {
    // Enter chooses the match the arrows picked, or the first one.
    event.preventDefault();
    const tree = document.getElementById("outliner-tree")!;
    const row = tree.querySelector<HTMLElement>(".orow.match") ?? tree.querySelector<HTMLElement>("[data-path], [data-symbol]");
    row?.click();
  }
});

// Moves the picked match up or down the file and symbol rows the tree lists, while the search keeps focus.
function StepMatch(direction: number): void
{
  const rows = [...document.querySelectorAll<HTMLElement>("#outliner-tree [data-path], #outliner-tree [data-symbol]")];
  if (rows.length === 0)
  {
    return;
  }
  const currentIndex = rows.findIndex((row) => row.classList.contains("match"));
  rows[currentIndex]?.classList.remove("match");
  const nextRow = rows[NextMatchIndex(currentIndex, direction, rows.length)]!;
  nextRow.classList.add("match");
  nextRow.scrollIntoView({ block: "nearest" });
  const path = nextRow.dataset.path ?? nextRow.dataset.symbolpath ?? null;
  if (path !== Chosen.hovered)
  {
    SetHoveredPath(path);
    Render();
  }
}

// Wraps to the first or last row when nothing is picked, then steps and wraps at either end.
function NextMatchIndex(currentIndex: number, direction: number, rowCount: number): number
{
  if (currentIndex < 0)
  {
    return direction > 0 ? 0 : rowCount - 1;
  }
  return (currentIndex + direction + rowCount) % rowCount;
}

export { searchInput, OpenSearch };
