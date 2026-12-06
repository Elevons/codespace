import { Emit, On } from "../core/events.js";
import { SetLeftDock } from "./topbar.js";
import { S, IsPhone } from "../core/state.js";

// The left column keeps one fixed order; opening a panel folds the others to their headers, so a
// window never pushes another one down. The Insights panel is always on, so it is never folded away.
const FoldedPanels = ["info", "showing"];

function SetFolded(id: string, folded: boolean): void
{
  const panel = document.getElementById(id);
  if (panel === null)
  {
    return;
  }
  panel.classList.toggle("collapsed", folded);
  const fold = document.querySelector<HTMLButtonElement>('.panel-fold[data-fold="' + id + '"]');
  if (fold === null)
  {
    return;
  }
  fold.setAttribute("aria-expanded", String(!folded));
  fold.title = folded ? "Expand" : "Collapse";
}

function AnnouncePanels(): void
{
  Emit("codespace:panels-changed");
}

function OpenOnly(id: string): void
{
  // A shown route stays in view while you read a file under it, so the details open beside the
  // Showing panel rather than folding it away.
  const keepShowing = id === "info" && S.trace !== null;
  for (const other of FoldedPanels)
  {
    if (other !== id && !(keepShowing && other === "showing"))
    {
      SetFolded(other, true);
    }
  }
  SetFolded(id, false);
  AnnouncePanels();
}

for (const fold of document.querySelectorAll<HTMLButtonElement>(".panel-fold[data-fold]"))
{
  const id = fold.dataset.fold!;
  const panel = document.getElementById(id);
  if (panel === null)
  {
    continue;
  }
  if (!FoldedPanels.includes(id))
  {
    fold.addEventListener("click", () =>
    {
      const folded = panel.classList.toggle("collapsed");
      fold.setAttribute("aria-expanded", String(!folded));
      fold.title = folded ? "Expand" : "Collapse";
    });
    continue;
  }
  fold.addEventListener("click", () =>
  {
    if (panel.classList.contains("collapsed"))
    {
      OpenOnly(id);
    }
    else
    {
      SetFolded(id, true);
      AnnouncePanels();
    }
  });
}
// A panel opening brings its dock into view: on a computer the left dock is folded away until the
// menu button opens it, and a panel that opened inside a hidden dock would show nothing.
On("codespace:panel-open", (id) =>
{
  if (!IsPhone())
  {
    SetLeftDock(true);
  }
  OpenOnly(id);
});
// When a window closes, bring back the other one still visible, or the details by default.
On("codespace:panel-closed", (id) =>
{
  const other = id === "showing" ? "insight" : "showing";
  const panel = document.getElementById(other);
  OpenOnly(panel && !panel.hidden ? other : "info");
});
