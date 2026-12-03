// The phone layout. A narrow screen gives the map the whole screen and puts the panels behind a tab
// bar along the bottom: Files (the outliner's search and tree), Filters (the subsystem and layer tiles,
// the tag filter, and the view options), Details (what is chosen), Insights (start here, recent changes,
// flows, and health), Chat (the built-in agent), and View (the map's controls).
// One sheet holds whichever tab is open. The panels are moved into it, not copied, so every handler
// and every render keeps working on the same elements; leaving the narrow layout puts them back.
import { S, filePath, fileColor, hasFilters } from "../core/state.js";
import { labelFor } from "../core/rules.js";
import { select } from "./panels.js";

/** The tabs that open a sheet; Map closes it. */
type Pane = "files" | "filters" | "details" | "insight" | "chat" | "view";

const narrow = window.matchMedia("(max-width: 720px)");

// What each sheet holds, by element id, in the order it is moved in.
const PANES: Record<Pane, string[]> = {
  files: ["outliner"],
  filters: ["outliner-filters", "outliner-chips", "outliner-options", "outliner-bulk"],
  details: ["info", "showing"],
  insight: ["insight"],
  chat: ["chat-panel"],
  view: ["tools", "controls"],
};
const TITLES: Record<Pane, string> = { files: "Files", filters: "Filters", details: "Details", insight: "Insights", chat: "Chat", view: "View" };

const sheet = document.getElementById("msheet") as HTMLElement;
const sheetTitle = document.getElementById("msheet-title") as HTMLElement;
const tabs = document.getElementById("mtabs") as HTMLElement;
const peek = document.getElementById("mpeek") as HTMLElement;
const search = document.getElementById("search") as HTMLInputElement;

/** Where each moved element came from, so it can be put back exactly; restored last-moved first. */
const homes: Array<{ element: HTMLElement; parent: Node; next: Node | null }> = [];

let open: Pane | null = null;

// Moves every panel into its sheet pane, recording where each one lived.
function enterPhone(): void
{
  if (homes.length > 0) return;
  for (const pane of Object.keys(PANES) as Pane[])
  {
    const target = document.getElementById("mpane-" + pane)!;
    for (const id of PANES[pane])
    {
      const element = document.getElementById(id);
      if (!element || !element.parentNode) continue;
      homes.push({ element, parent: element.parentNode, next: element.nextSibling });
      target.append(element);
    }
  }
  document.body.classList.add("phone");
  syncChrome();
}

// Puts every panel back where the desktop layout expects it.
function leavePhone(): void
{
  setPane(null);
  while (homes.length > 0)
  {
    const { element, parent, next } = homes.pop()!;
    parent.insertBefore(element, next && next.parentNode === parent ? next : null);
  }
  document.body.classList.remove("phone");
}

/** Opens one sheet, or closes the sheet with null (the Map tab). */
function setPane(pane: Pane | null): void
{
  open = pane;
  sheet.hidden = pane === null;
  sheet.dataset.pane = pane ?? "";
  sheet.classList.remove("full");
  sheet.style.transform = "";
  if (pane !== null) sheetTitle.textContent = TITLES[pane];
  tabs.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((tab) =>
  {
    tab.setAttribute("aria-pressed", String((tab.dataset.tab === "map" && pane === null) || tab.dataset.tab === pane));
  });
  // The options strip is a pop-out on the desktop; in the Filters sheet it is simply shown.
  syncChrome();
  window.dispatchEvent(new CustomEvent("codespace:pane", { detail: pane }));
}

tabs.addEventListener("click", (event) =>
{
  const tab = (event.target as HTMLElement).closest("[data-tab]") as HTMLElement | null;
  if (!tab) return;
  const pane = tab.dataset.tab === "map" ? null : tab.dataset.tab as Pane;
  // A second tap on the open tab closes it again, back to the map.
  setPane(pane === open ? null : pane);
});
document.getElementById("msheet-close")!.addEventListener("click", () => setPane(null));

// A choice made in the outliner closes the sheet, so the map can glide to it.
window.addEventListener("codespace:chosen", () => { if (narrow.matches && open === "files") setPane(null); });

// A button that opens the Insights panel brings its own sheet up on a phone.
window.addEventListener("codespace:open-insight", () => { if (narrow.matches && open !== "insight") setPane("insight"); });

// Another panel can open the chat, as Ingest Codebase does.
window.addEventListener("codespace:open-chat", () => { if (narrow.matches) setPane("chat"); });

// The chat's "See it" and its file links close the sheet, so the map shows what was drawn.
window.addEventListener("codespace:see-map", () => { if (narrow.matches && open !== null) setPane(null); });

// While the search box or the chat's box has the keyboard up, the sheet takes the whole screen so
// the box and what it is about stay above the keyboard.
for (const box of [search, document.getElementById("chat-input")!])
{
  box.addEventListener("focus", () => { if (narrow.matches) sheet.classList.add("full"); });
  box.addEventListener("blur", () => sheet.classList.remove("full"));
}

// Escape (a hardware keyboard on a tablet) closes the sheet before anything else.
document.addEventListener("keydown", (event) =>
{
  if (event.key === "Escape" && narrow.matches && open !== null && !(event.target as HTMLElement).closest?.("input, textarea"))
  {
    setPane(null);
    event.stopImmediatePropagation();
  }
}, true);

// Dragging the sheet's header down past a threshold closes it, as a phone's own sheets do.
const head = document.getElementById("msheet-head") as HTMLElement;
let dragFrom: number | null = null;
head.addEventListener("pointerdown", (event) =>
{
  if ((event.target as HTMLElement).closest("button")) return;
  dragFrom = event.clientY;
  head.setPointerCapture(event.pointerId);
});
head.addEventListener("pointermove", (event) =>
{
  if (dragFrom === null) return;
  const down = Math.max(0, event.clientY - dragFrom);
  sheet.style.transform = down > 0 ? "translateY(" + down + "px)" : "";
});
function endDrag(event: PointerEvent): void
{
  if (dragFrom === null) return;
  const down = event.clientY - dragFrom;
  dragFrom = null;
  if (down > 90) setPane(null);
  else sheet.style.transform = "";
}
head.addEventListener("pointerup", endDrag);
head.addEventListener("pointercancel", endDrag);

/* ------------------------------------------------- peek and badges ---- */

// The chosen file or folder, as a strip above the tabs while the map is showing, so a tap on a
// block says what it is without covering the map; tapping the strip opens Details.
function syncPeek(): void
{
  const chosen = S.selected >= 0 && S.NODES[S.selected];
  peek.hidden = !narrow.matches || open !== null || !chosen;
  if (!chosen) return;
  const name = document.getElementById("mpeek-name")!, sub = document.getElementById("mpeek-sub")!;
  const dot = document.getElementById("mpeek-dot")!;
  if (S.selectedFile >= 0)
  {
    const path = filePath(S.selected, S.selectedFile);
    name.textContent = path.split("/").pop()!;
    sub.textContent = S.FILE_SUMMARIES.get(path) ?? path;
    dot.style.background = fileColor(path);
  }
  else
  {
    const node = S.NODES[S.selected];
    name.textContent = node.id === "" ? "(root)" : node.id + "/";
    sub.textContent = S.FILE_SUMMARIES.get(node.id) ?? labelFor(node.layer) + " · " + node.files.length + " files";
    dot.style.background = "#8b949e";
  }
}
document.getElementById("mpeek-open")!.addEventListener("click", () => setPane("details"));
document.getElementById("mpeek-clear")!.addEventListener("click", () => select(-1));

// The Filters tab counts the filters in force, and Details carries a dot while something is chosen.
function syncBadges(): void
{
  const count = S.outliner.subsystems.size + S.outliner.layers.size + (S.tagFilter !== null ? 1 : 0) + (S.isolatedFiles !== null ? 1 : 0);
  const filters = tabs.querySelector<HTMLElement>('[data-tab="filters"] .mbadge')!;
  filters.hidden = !hasFilters();
  filters.textContent = String(count);
  tabs.querySelector<HTMLElement>('[data-tab="details"] .mbadge')!.hidden = S.selected < 0;
}

function syncChrome(): void
{
  syncPeek();
  syncBadges();
  // The Files sheet's title carries the outliner's count, since the outliner's own title is hidden there.
  if (open === "files") sheetTitle.textContent = "Files  " + (document.getElementById("outliner-count")?.textContent ?? "");
}

// The panels redraw their own contents; watching them is how this module hears that the choice or
// the filters moved, without the rest of the page having to call it.
const watch = new MutationObserver(() => { if (narrow.matches) syncChrome(); });
for (const id of ["info", "outliner-filters", "outliner-chips"])
{
  const element = document.getElementById(id);
  if (element) watch.observe(element, { childList: true, subtree: false });
}

// The sheet and the strip sit above the tab bar by its measured height.
new ResizeObserver(() => document.documentElement.style.setProperty("--tabs-h", tabs.offsetHeight + "px")).observe(tabs);

function apply(): void
{
  if (narrow.matches) enterPhone();
  else leavePhone();
}
narrow.addEventListener("change", apply);
apply();

/* ------------------------------------------------------------ density ---- */

// The sheet, the tabs, and nearly every control were built finger-sized a while back. At 411 px that
// now reads as oversized: 72 px tiles for Reset, 44 px file rows, a sheet always 62% tall. This layer
// tightens the phone chrome — the sheet hugs its content, the subsystem chips sit three or four to a
// row, the View controls are a compact grid, and the Legend card no longer runs under the tab bar.
// It lives here rather than in style.css so the whole phone layout is in one file, and it is injected
// last so it wins on equal specificity.
const PHONE_DENSITY = `
body.phone #topbar { height: calc(38px + env(safe-area-inset-top)); }
body.phone #topbar-actions button { height: 26px; padding: 0 10px; font-size: 11.5px; }
body.phone #topbar-actions #live { padding: 0 8px; font-size: 10.5px; }

body.phone #mtabs { padding: 4px max(4px, env(safe-area-inset-right)) calc(4px + env(safe-area-inset-bottom)) max(4px, env(safe-area-inset-left)); gap: 2px; }
body.phone #mtabs button { min-height: 44px; gap: 2px; border-radius: 10px; font-size: 9.5px; }
body.phone #mtabs svg { width: 19px; height: 19px; }
body.phone .mbadge { top: 2px; left: calc(50% + 5px); min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; font-size: 9px; line-height: 14px; }
body.phone .mbadge.dot { min-width: 8px; width: 8px; height: 8px; top: 3px; }

body.phone #msheet { height: auto; max-height: 58dvh; bottom: calc(var(--tabs-h, 55px) + 5px); border-radius: 14px; }
body.phone #msheet[data-pane="view"] { max-height: 58dvh; }
body.phone #msheet-head { padding: 12px 6px 6px 14px; }
body.phone #msheet-grip { top: 5px; width: 30px; height: 3px; margin-left: -15px; }
body.phone #msheet-title { font-size: 11.5px; }
body.phone #msheet-close { width: 32px; height: 28px; border-radius: 9px; }
body.phone #msheet-close svg { width: 15px; height: 15px; }
body.phone .mpane { padding: 2px 10px 10px; }

body.phone #mpane-files > #outliner { font-size: 13.5px; }
body.phone #mpane-files #outliner-head { gap: 4px; padding: 0 8px 6px 0; }
body.phone #mpane-files #outliner-head .hicon { width: 32px; height: 32px; border-radius: 9px; }
body.phone #mpane-files #outliner-head .hicon svg { width: 15px; height: 15px; }
body.phone #mpane-files #outliner-clear { min-height: 32px; padding: 3px 10px; border-radius: 9px; font-size: 12px; }
body.phone #mpane-files #outliner-search { height: 34px; margin: 0 6px 6px 10px; border-radius: 10px; }
body.phone #mpane-files #outliner-tree { padding: 0 6px 8px; }
body.phone #mpane-files .orow { height: 30px; gap: 6px; border-radius: 8px; padding-left: calc(2px + var(--depth, 0) * 13px); }
body.phone #mpane-files .orow.grp .ocaret { width: 22px; height: 28px; }
body.phone #mpane-files .orow.grp .ocaret::before { left: 8px; top: 11px; }
body.phone #mpane-files .oicon { width: 28px; height: 28px; }
body.phone #mpane-files .oicon svg { width: 15px; height: 15px; }
body.phone #mpane-files .odot { width: 9px; height: 9px; }
body.phone #mpane-files .odots { gap: 8px; }
body.phone #mpane-files .otag { font-size: 10.5px; line-height: 18px; padding: 0 5px; border-radius: 5px; }
body.phone #mpane-files .osym { font-size: 12.5px; }
body.phone #mpane-files .oempty { font-size: 12.5px; padding: 12px 8px; }

body.phone #mpane-filters #outliner-filters { gap: 12px; }
body.phone #mpane-filters .fgroup { gap: 6px; }
body.phone #mpane-filters .fchips { grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 6px; }
body.phone #mpane-filters .fchip { display: flex; align-items: center; gap: 6px; min-height: 34px; padding: 5px 8px;
  border-radius: 10px; font-size: 12.5px; line-height: 1.15; white-space: normal; }
body.phone #mpane-filters .fname { min-width: 0; overflow-wrap: anywhere; }
body.phone #mpane-filters .fcount { font-size: 12px; margin-left: auto; }
body.phone #mpane-filters #outliner-chips { padding: 10px 0 0; }
body.phone #mpane-filters .ochip { font-size: 12.5px; padding: 3px 3px 3px 10px; border-radius: 10px; }
body.phone #mpane-filters .ochip button { min-width: 32px; min-height: 30px; font-size: 13px; }
body.phone #mpane-filters #outliner-options { gap: 8px; padding: 12px 0 0; }
body.phone #mpane-filters #outliner-options label { min-height: 36px; font-size: 12.5px; border-radius: 10px; }
body.phone #mpane-filters #outliner-options input { width: 15px; height: 15px; }
body.phone #mpane-filters #outliner-bulk { gap: 6px; padding: 12px 0 0; font-size: 12px; }
body.phone #mpane-filters #outliner-bulk button { min-height: 36px; border-radius: 10px; font-size: 12.5px; }

body.phone #mpane-insight #insight-head { padding: 0 0 8px; }
body.phone #mpane-insight #insight-tabs button { min-height: 32px; font-size: 12.5px; }
body.phone #mpane-insight #insight-body { padding: 8px 0 0; font-size: 12.5px; }
body.phone #mpane-insight .iact { min-height: 32px; padding: 5px 10px; font-size: 12.5px; }
body.phone #mpane-insight .iact.small { min-height: 26px; }
body.phone #mpane-insight .irow { padding: 7px 0; font-size: 12.5px; }
body.phone #mpane-insight #flow-name { min-height: 34px; font-size: 16px; }
body.phone #mpane-insight .hint { font-size: 12px; }
body.phone #mpane-insight #insight-head .hicon { width: 32px; height: 30px; border-radius: 9px; }
body.phone #mpane-insight #insight-head .hicon svg { width: 15px; height: 15px; }

body.phone #mpane-view .bar { grid-template-columns: repeat(3, 1fr); gap: 6px; }
body.phone #mpane-view .bar button { min-height: 44px; padding: 5px 6px; border-radius: 10px; font-size: 12.5px; }
body.phone #mpane-view .bar button .state { font-size: 10.5px; }
body.phone #mpane-view #repo .repo-name { font-size: 10.5px; }
body.phone #mpane-view #controls { gap: 6px; margin-top: 12px; }
body.phone #mpane-view #controls label { padding: 2px 0 0; font-size: 10px; }
body.phone #mpane-view #controls select { min-height: 36px; border-radius: 10px; }
body.phone #mpane-view #glow { min-height: 40px; }

body.phone #mpane-details #info { font-size: 13.5px; }
body.phone #mpane-details #info h3 { font-size: 15px; }
body.phone #mpane-details #info ul { font-size: 12.5px; }
body.phone #mpane-details #info li { padding: 6px 0; }
body.phone #mpane-details .stats { gap: 6px; }
body.phone #mpane-details .stat { padding: 8px 10px; border-radius: 10px; }
body.phone #mpane-details .stat b { font-size: 18px; }
body.phone #mpane-details #info .chosen-file { padding: 10px 12px; border-radius: 12px; }
body.phone #mpane-details #info .chosen-name { font-size: 14px; }
body.phone #mpane-details #showing { margin-bottom: 10px; border-radius: 12px; }

/* The view switcher (Design / Folders / Churn / Stress / Flow) sat under the tab bar on a phone.
   It now sits just above it, full width, and the bars that share that edge stack above it. */
body.phone #lens-bar { left: 6px; right: 6px; transform: none; width: auto; bottom: calc(var(--tabs-h, 55px) + 6px);
  display: flex; gap: 2px; padding: 2px; }
body.phone #lens-bar .lens-btn { flex: 1 1 0; min-width: 0; height: 28px; padding: 0 4px; font-size: 11.5px; }

body.phone #mpeek { bottom: calc(var(--tabs-h, 55px) + 44px); padding: 3px; border-radius: 12px; }body.phone #mpeek-open { min-height: 38px; gap: 9px; padding: 4px 8px; border-radius: 10px; }
body.phone #mpeek-dot { width: 10px; height: 10px; }
body.phone #mpeek-name { font-size: 13px; }

body.phone #design-list { bottom: calc(var(--tabs-h, 55px) + 44px); border-radius: 12px; font-size: 12px; max-height: 40dvh; }
body.phone #design-list .cl-head { padding: 4px 10px; gap: 5px; font-size: 11.5px; }
body.phone #design-list.folded .cl-head { padding: 4px 10px; }
body.phone #design-list .cl-head .panel-title { font-size: 10.5px; }
body.phone #design-list .cl-head .cl-count { font-size: 11.5px; }
body.phone #design-list .cl-fold { min-width: 24px; min-height: 24px; padding: 0 4px; font-size: 12px; }
body.phone #design-list .index-op { padding: 6px 8px; }
body.phone #design-list button { min-height: 30px; }

/* An operation's process sheet: the folded bar is the head alone, so the head is what has to shrink. */
body.phone #design-list .op-sheet { padding: 6px 8px; gap: 6px; }
body.phone #design-list.folded .cl-body > .op-sheet { padding: 4px 8px; }
body.phone #design-list.folded .cl-body { padding: 0; }
body.phone #design-list .op-sheet .op-head { gap: 6px; }
body.phone #design-list .op-sheet .op-back { font-size: 14px; padding: 0 2px; }
body.phone #design-list .op-sheet .op-title { font-size: 12.5px; letter-spacing: .05em; }
body.phone #design-list .op-sheet .op-sub { margin: -2px 0 0; font-size: 11px; }
body.phone #design-list .op-sheet .op-io { gap: 5px; }
body.phone #design-list .op-sheet .io-chip { padding: 2px 8px; font-size: 11.5px; }
body.phone #design-list .op-sheet .op-zones { padding: 6px 8px; gap: 4px 6px; }
body.phone #design-list .op-sheet .zone-chip { padding: 1px 6px; font-size: 11px; }
body.phone #design-list .op-sheet .op-steps { gap: 5px; }
body.phone #design-list .op-sheet .op-step { padding: 6px 8px; }
body.phone #design-list .op-sheet .op-step .text { font-size: 12.5px; }
body.phone #design-list .op-sheet .op-step .where { font-size: 10.5px; }
body.phone #design-list .op-sheet .step-files { margin-top: 5px; gap: 4px; }
body.phone #design-list .op-sheet .file-pill { padding: 2px 10px 2px 7px; font-size: 11.5px; }
body.phone #design-crumbs { top: calc(46px + env(safe-area-inset-top)); }

body.phone #legend { top: calc(6px + env(safe-area-inset-top)); left: 6px; right: 6px; bottom: calc(var(--tabs-h, 55px) + 6px);
  width: auto; transform: none; max-height: none; }
body.phone #legend-close { min-height: 28px; padding: 3px 12px; font-size: 12.5px; border-radius: 8px; }
`;
const densityStyle = document.createElement("style");
densityStyle.id = "phone-density";
densityStyle.textContent = PHONE_DENSITY;
document.head.appendChild(densityStyle);


