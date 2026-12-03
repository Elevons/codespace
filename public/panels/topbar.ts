const menu = document.getElementById("menu-btn") as HTMLButtonElement | null;

export function setLeftDock(open: boolean): void
{
  document.body.classList.toggle("dock-left-open", open);
  menu?.setAttribute("aria-expanded", String(open));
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
  setLeftDock(!document.body.classList.contains("dock-left-open"));
});

const crumbs = document.getElementById("crumbs");
if (crumbs)
{
  const mark = (): void => { crumbs.scrollLeft = crumbs.scrollWidth; };
  new MutationObserver(mark).observe(crumbs, { childList: true, subtree: true });
  mark();
}
