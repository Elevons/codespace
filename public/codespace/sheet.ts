import { S, fileIndex, isDesign } from "../core/state.js";
import { V3 } from "../render/scene.js";
import { selectFile } from "../panels/panels.js";
import type { IDesignTraceHop } from "../core/rules.js";
import { Choice, GreyTint, operationFiles } from "./designconst.js";
import { Codespace, D, Hooks, dataShown, dockRight, el, leaders, list, listBody, listHead, opShown, outlinerShow, phoneQuery, pointers, rightTabs } from "./designstate.js";
import { applyActive, clearHovered, setHovered } from "./choice.js";
import { renderData, renderOperation } from "./opsheet.js";
import { setActive } from "./nav.js";

function mountSheet(): void
{
  if (phoneQuery.matches || !dockRight)
  {
    if (list.parentNode !== document.body) document.body.appendChild(list);
  }
  else if (rightTabs && rightTabs.parentNode === dockRight)
  {
    if (list.parentNode !== dockRight) rightTabs.after(list);
  }
  else if (list.parentNode !== dockRight) dockRight.prepend(list);
}

export function setRightTab(next: "design" | "outliner"): void
{
  document.body.classList.toggle("rtab-design", isDesign() && next === "design");
  document.body.classList.toggle("rtab-outliner", isDesign() && next === "outliner");
  rightTabs?.querySelectorAll<HTMLButtonElement>("[data-rtab]").forEach((btn) =>
  {
    btn.setAttribute("aria-selected", String(btn.dataset.rtab === next));
  });
  if (outlinerShow) outlinerShow.textContent = isDesign() && next === "design" ? "Design" : "Outliner";
}
window.addEventListener("codespace:right-tab", (event) =>
{
  const want = (event as CustomEvent<string>).detail;
  if (isDesign() && (want === "design" || want === "outliner")) setRightTab(want);
});

export function section(title: string): HTMLElement
{
  const block = el("section");
  block.appendChild(el("h4", title));
  listBody.appendChild(block);
  return block;
}

function chips(parent: HTMLElement, kind: "op" | "datum", names: string[]): void
{
  const row = el("div", "", "chips");
  for (const name of names)
  {
    const chip = el("button", name, kind === "datum" ? "chip datum" : "chip");
    chip.type = "button";
    chip.addEventListener("click", () => setActive({ kind, name }));
    chip.addEventListener("pointerenter", () => setHovered({ kind, name }));
    chip.addEventListener("pointerleave", () => clearHovered(kind, name));
    row.appendChild(chip);
  }
  parent.appendChild(row);
}

export function hops(parent: HTMLElement, items: IDesignTraceHop[]): void
{
  const rows = el("ul", "", "hops");
  for (const item of items)
  {
    const row = el("li");
    const open = el("button", item.op, "chip");
    open.type = "button";
    open.title = "Open this operation";
    open.addEventListener("click", () => setActive({ kind: "op", name: item.op }));
    row.appendChild(open);
    for (const text of item.steps) row.appendChild(el("p", text, "hop-step"));
    rows.appendChild(row);
  }
  parent.appendChild(rows);
}

// A phone shows the walkthrough in a sheet over the map; this folds it to its title bar.
export function foldControl(): HTMLElement
{
  const fold = el("button", opFolded ? "▴" : "▾", "cl-fold");
  fold.type = "button";
  fold.title = opFolded ? "Show the walkthrough" : "Fold the walkthrough";
  fold.setAttribute("aria-label", fold.title);
  fold.setAttribute("aria-expanded", opFolded ? "false" : "true");
  fold.addEventListener("click", (event) => { event.stopPropagation(); opFolded = !opFolded; renderSheet(); });
  return fold;
}

export function head(name: string, color: string, leave: () => void): void
{
  const header = el("header");
  const back = el("button", "←", "cl-back");
  back.type = "button";
  back.title = "All design";
  back.setAttribute("aria-label", "Back to all design");
  back.addEventListener("click", leave);
  header.appendChild(back);
  const title = el("strong", name);
  title.style.setProperty("--op", color);
  header.appendChild(title);
  if (phoneQuery.matches) header.appendChild(foldControl());
  listHead.appendChild(header);
}

export function addLeader(row: HTMLElement, path: string, color: string): void
{
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("stroke", color);
  leaders.appendChild(line);
  pointers.push({ path, row, line });
}

export function openFile(path: string): void
{
  const [node, file] = fileIndex(path);
  if (node >= 0) selectFile(node, file);
}

export function designFiles(choice: NonNullable<Choice>): string[]
{
  if (choice.kind === "op") return operationFiles(choice.name);
  return S.DESIGN.data[choice.name]?.files ?? [];
}

export function setChosenStep(index: number | null): void
{
  D.hover.chosenStep = index;
  renderSheet();
  D.open.projection?.highlight(index);
}

export function renderSheet(): void
{
  pointers.length = 0;
  listHead.replaceChildren();
  listBody.replaceChildren();
  leaders.replaceChildren();
  const spot = D.hover.active?.kind === "op" ? D.view.codespace?.spots.find((candidate) => candidate.name === D.hover.active!.name) : undefined;
  const datum = D.hover.active?.kind === "datum" ? D.view.codespace?.data.find((candidate) => candidate.name === D.hover.active!.name) : undefined;
  const showIndex = !spot && !datum && isDesign() && D.view.codespace !== null;
  list.hidden = !spot && !datum && !showIndex;
  if (!spot && !datum) leaders.setAttribute("hidden", ""); else leaders.removeAttribute("hidden");
  list.classList.toggle("index", showIndex);
  const phone = phoneQuery.matches;
  const foldedNow = phone && (spot !== undefined || datum !== undefined ? opFolded : showIndex && !indexOpen);
  list.classList.toggle("folded", foldedNow);
  listBody.hidden = foldedNow && spot === undefined;
  listHead.hidden = spot !== undefined;
  if (spot) renderOperation(spot);
  else if (datum) renderData(datum.name);
  else { D.hover.active = null; if (showIndex) renderIndex(D.view.codespace!); }
  applyActive();
}

let indexOpen = false; let opFolded = false;
function renderIndex(at: Codespace): void
{
  const ops = at.spots.filter((spot) => opShown(spot.name));
  const shownData = at.data.filter((datum) => dataShown(datum.name));
  const filtering = D.view.filterView !== null && D.view.filterView.filtering;
  if (phoneQuery.matches)
  {
    const counts = filtering
      ? "showing " + ops.length + " of " + D.view.filterView!.totalOperations + " operations · " + shownData.length + " of " + D.view.filterView!.totalData + " data"
      : ops.length + " operations · " + at.data.length + " data";
    const toggle = el("button", counts + " " + (indexOpen ? "▾" : "▴"), "index-toggle");
    toggle.type = "button";
    toggle.addEventListener("click", () => { indexOpen = !indexOpen; renderSheet(); });
    listHead.appendChild(toggle);
    if (!indexOpen) return;
  }
  else
  {
    const counts = filtering
      ? ops.length + "/" + D.view.filterView!.totalOperations + " ops · " + shownData.length + "/" + D.view.filterView!.totalData + " data"
      : ops.length + " ops · " + at.data.length + " data";
    listHead.appendChild(el("span", "Design", "panel-title"));
    listHead.appendChild(el("span", counts, "cl-count"));
  }
  const opList = el("div", "", "index-list");
  for (const spot of ops)
  {
    const row = el("button", "", "index-op");
    row.type = "button";
    row.dataset.op = spot.name;
    row.style.setProperty("--op", at.trays.find((tray) => tray.subsystem === spot.subsystem)?.tint ?? GreyTint);
    row.appendChild(el("span", spot.name));
    row.appendChild(el("small", String(spot.count)));
    row.addEventListener("click", () => setActive({ kind: "op", name: spot.name }));
    row.addEventListener("pointerenter", () => setHovered({ kind: "op", name: spot.name }));
    row.addEventListener("pointerleave", () => clearHovered("op", spot.name));
    opList.appendChild(row);
  }
  section("Operations").appendChild(opList);
  chips(section("Data"), "datum", shownData.map((datum) => datum.name));
}

export function placeLeaders(transform: BABYLON.Matrix, viewport: BABYLON.Viewport): void
{
  if (pointers.length === 0) return;
  const box = list.getBoundingClientRect();
  if (box.width === 0 || box.height === 0)
  {
    for (const { line } of pointers) line.style.display = "none";
    return;
  }
  const bodyBox = listBody.getBoundingClientRect();
  const midX = (box.left + box.right) / 2;
  // On a phone the sheet is a bar across the bottom, so a leader leaves the row itself and runs up to
  // the map. On desktop the sheet is a side column, so the line starts at the edge facing the file.
  const bottomBar = phoneQuery.matches;
  const rows = pointers.map(({ path, row, line }) => ({ path, line, rowBox: row.getBoundingClientRect() }));
  for (const { path, line, rowBox } of rows)
  {
    const rec = S.fileRecords.get(path);
    const hidden = !rec || rowBox.bottom < bodyBox.top || rowBox.top > bodyBox.bottom;
    line.style.display = hidden ? "none" : "";
    if (hidden) continue;
    const p = V3.Project(rec.shape.position, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    line.setAttribute("x1", String(bottomBar ? (rowBox.left + rowBox.right) / 2 : (p.x < midX ? box.left : box.right)));
    line.setAttribute("y1", String(bottomBar ? rowBox.top : Math.min(rowBox.bottom, Math.max(rowBox.top, (rowBox.top + rowBox.bottom) / 2))));
    line.setAttribute("x2", p.x.toFixed(1));
    line.setAttribute("y2", p.y.toFixed(1));
  }
}

// Register with the campus at boot; it calls through Hooks rather than importing this file. The sheet's
// own listeners are wired here too, not at import, so the campus has built its DOM before they run.
export function registerSheet(): void
{
  Hooks.openFile = openFile;
  Hooks.placeLeaders = placeLeaders;
  mountSheet();
  phoneQuery.addEventListener("change", () => { mountSheet(); if (isDesign()) renderSheet(); });
  rightTabs?.addEventListener("click", (event) =>
  {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-rtab]");
    if (btn?.dataset.rtab === "design" || btn?.dataset.rtab === "outliner") setRightTab(btn.dataset.rtab);
  });
}
