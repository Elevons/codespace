const menu = document.getElementById("menu-btn") as HTMLButtonElement | null;
const showTab = document.getElementById("left-show") as HTMLButtonElement | null;

// The left column is always on; it collapses to the left edge, leaving this tab to bring it back,
// the same way the outliner collapses to the right. The choice is remembered per browser.
const LeftDockKey = "codespace.left.hidden";

export function setLeftDock(open: boolean): void
{
  document.body.classList.toggle("dock-left-open", open);
  document.body.classList.toggle("dock-left-collapsed", !open);
  if (showTab) showTab.hidden = open;
  menu?.setAttribute("aria-expanded", String(open));
  try { localStorage.setItem(LeftDockKey, open ? "0" : "1"); }
  catch { /* storage can be off, and the column still collapses for this visit */ }
  window.dispatchEvent(new Event("resize"));
}

// On a phone the left dock lives in the tab sheet, so the hamburger opens the Files tab instead.
menu?.addEventListener("click", () =>
{
  if (document.body.classList.contains("phone"))
  {
    document.querySelector<HTMLButtonElement>('#mtabs [data-tab="files"]')?.click();
    return;
  }
  setLeftDock(document.body.classList.contains("dock-left-collapsed"));
});
showTab?.addEventListener("click", () => setLeftDock(true));
document.getElementById("dock-left-hide")?.addEventListener("click", () => setLeftDock(false));

try { setLeftDock(localStorage.getItem(LeftDockKey) !== "1"); }
catch { setLeftDock(true); }

const crumbs = document.getElementById("crumbs");
if (crumbs)
{
  const mark = (): void => { crumbs.scrollLeft = crumbs.scrollWidth; };
  new MutationObserver(mark).observe(crumbs, { childList: true, subtree: true });
  mark();
}
