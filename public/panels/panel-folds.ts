import { setLeftDock } from "./topbar.js";
import { S } from "../core/state.js";

// The left column keeps one fixed order; opening a panel folds the others to their headers, so a
// window never pushes another one down. The Insights panel is always on, so it is never folded away.
const FoldedPanels = ["info", "showing"];
function setFolded(id: string, folded: boolean): void
{
  const panel = document.getElementById(id);
  if (!panel) return;
  panel.classList.toggle("collapsed", folded);
  const fold = document.querySelector<HTMLButtonElement>('.panel-fold[data-fold="' + id + '"]');
  if (!fold) return;
  fold.setAttribute("aria-expanded", String(!folded));
  fold.title = folded ? "Expand" : "Collapse";
}
function announcePanels(): void { window.dispatchEvent(new Event("codespace:panels-changed")); }
function openOnly(id: string): void
{
  // A shown route stays in view while you read a file under it, so the details open beside the
  // Showing panel rather than folding it away.
  const keepShowing = id === "info" && S.trace !== null;
  for (const other of FoldedPanels) if (other !== id && !(keepShowing && other === "showing")) setFolded(other, true);
  setFolded(id, false);
  announcePanels();
}
for (const fold of document.querySelectorAll<HTMLButtonElement>(".panel-fold[data-fold]"))
{
  const id = fold.dataset.fold!;
  const panel = document.getElementById(id);
  if (!panel) continue;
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
    if (panel.classList.contains("collapsed")) openOnly(id);
    else { setFolded(id, true); announcePanels(); }
  });
}
// A panel opening brings its dock into view: on a computer the left dock is folded away until the
// menu button opens it, and a panel that opened inside a hidden dock would show nothing.
window.addEventListener("codespace:panel-open", (event) =>
{
  if (!document.body.classList.contains("phone")) setLeftDock(true);
  openOnly((event as CustomEvent<string>).detail);
});
// When a window closes, bring back the other one still visible, or the details by default.
window.addEventListener("codespace:panel-closed", (event) =>
{
  const other = (event as CustomEvent<string>).detail === "showing" ? "insight" : "showing";
  const panel = document.getElementById(other);
  openOnly(panel && !panel.hidden ? other : "info");
});
