import { On } from "../core/events.js";
import { S, IsDesign, IsPhone } from "../core/state.js";
import { V3 } from "../render/scene.js";
import { Choice, GreyTint, OperationFiles } from "./designconst.js";
import { ICodespace, D, Hooks, DataShown, dockRight, El, leaders, list, listBody, listHead, OpShown, outlinerShow, pointers, rightTabs } from "./designstate.js";
import { ApplyActive, ClearHovered, SetHovered } from "./choice.js";
import { RenderData, RenderOperation } from "./opsheet.js";
import { IsOpFolded, OpenFile, Section } from "./sheetkit.js";

function MountSheet(): void
{
  if (IsPhone() || dockRight === null)
  {
    if (list.parentNode !== document.body)
    {
      document.body.appendChild(list)
    }
  }
  else if (rightTabs !== null && rightTabs.parentNode === dockRight)
  {
    if (list.parentNode !== dockRight)
    {
      rightTabs.after(list)
    }
  }
  else if (list.parentNode !== dockRight)
  {
    dockRight.prepend(list)
  }
}

export function SetRightTab(nextTab: "design" | "outliner"): void
{
  document.body.classList.toggle("rtab-design", IsDesign() && nextTab === "design");
  document.body.classList.toggle("rtab-outliner", IsDesign() && nextTab === "outliner");
  const tabs = rightTabs?.querySelectorAll<HTMLButtonElement>("[data-rtab]");
  if (tabs !== undefined)
  {
    for (const tabButton of tabs)
    {
      tabButton.setAttribute("aria-selected", String(tabButton.dataset.rtab === nextTab));
    }
  }
  if (outlinerShow !== null) outlinerShow.textContent = IsDesign() && nextTab === "design" ? "Design" : "Outliner";
}
On("codespace:right-tab", (want) =>
{
  if (IsDesign() && (want === "design" || want === "outliner")) SetRightTab(want);
});

function Chips(parent: HTMLElement, kind: "op" | "datum", names: string[]): void
{
  const row = El("div", "", "chips");
  for (const name of names)
  {
    const chip = El("button", name, kind === "datum" ? "chip datum" : "chip");
    chip.type = "button";
    chip.addEventListener("click", () => Hooks.setActive({ kind, name }));
    chip.addEventListener("pointerenter", () => SetHovered({ kind, name }));
    chip.addEventListener("pointerleave", () => ClearHovered(kind, name));
    row.appendChild(chip);
  }
  parent.appendChild(row);
}

export function DesignFiles(choice: NonNullable<Choice>): string[]
{
  if (choice.kind === "op") return OperationFiles(choice.name);
  return S.DESIGN.data[choice.name]?.files ?? [];
}


export function RenderSheet(): void
{
  pointers.length = 0;
  listHead.replaceChildren();
  listBody.replaceChildren();
  leaders.replaceChildren();
  const spot = D.hover.active?.kind === "op" ? D.view.codespace?.spots.find((candidate) => candidate.name === D.hover.active!.name) : undefined;
  const datum = D.hover.active?.kind === "datum" ? D.view.codespace?.data.find((candidate) => candidate.name === D.hover.active!.name) : undefined;
  const showIndex = spot === undefined && datum === undefined && IsDesign() && D.view.codespace !== null;
  list.hidden = spot === undefined && datum === undefined && !showIndex;
  if (spot === undefined && datum === undefined) leaders.setAttribute("hidden", ""); else leaders.removeAttribute("hidden");
  list.classList.toggle("index", showIndex);
  const phone = IsPhone();
  const foldedNow = phone && (spot !== undefined || datum !== undefined ? IsOpFolded() : showIndex && !indexOpen);
  list.classList.toggle("folded", foldedNow);
  listBody.hidden = foldedNow && spot === undefined;
  listHead.hidden = spot !== undefined;
  if (spot !== undefined) RenderOperation(spot);
  else if (datum !== undefined) RenderData(datum.name);
  else
  {
    D.hover.active = null
    if (showIndex) RenderIndex(D.view.codespace!)
  }
  ApplyActive();
}

let indexOpen = false;
function RenderIndex(at: ICodespace): void
{
  const ops = at.spots.filter((spot) => OpShown(spot.name));
  const shownData = at.data.filter((datum) => DataShown(datum.name));
  const filtering = D.view.filterView !== null && D.view.filterView.filtering;
  if (IsPhone())
  {
    const counts = filtering
      ? "showing " + ops.length + " of " + D.view.filterView!.totalOperations + " operations · " + shownData.length + " of " + D.view.filterView!.totalData + " data"
      : ops.length + " operations · " + at.data.length + " data";
    const toggle = El("button", counts + " " + (indexOpen ? "▾" : "▴"), "index-toggle");
    toggle.type = "button";
    toggle.addEventListener("click", () => { indexOpen = !indexOpen; RenderSheet(); });
    listHead.appendChild(toggle);
    if (!indexOpen) return;
  }
  else
  {
    const counts = filtering
      ? ops.length + "/" + D.view.filterView!.totalOperations + " ops · " + shownData.length + "/" + D.view.filterView!.totalData + " data"
      : ops.length + " ops · " + at.data.length + " data";
    listHead.appendChild(El("span", "Design", "panel-title"));
    listHead.appendChild(El("span", counts, "cl-count"));
  }
  const opList = El("div", "", "index-list");
  for (const spot of ops)
  {
    const row = El("button", "", "index-op");
    row.type = "button";
    row.dataset.op = spot.name;
    row.style.setProperty("--op", at.trays.find((tray) => tray.subsystem === spot.subsystem)?.tint ?? GreyTint);
    row.appendChild(El("span", spot.name));
    row.appendChild(El("small", String(spot.count)));
    row.addEventListener("click", () => Hooks.setActive({ kind: "op", name: spot.name }));
    row.addEventListener("pointerenter", () => SetHovered({ kind: "op", name: spot.name }));
    row.addEventListener("pointerleave", () => ClearHovered("op", spot.name));
    opList.appendChild(row);
  }
  Section("Operations").appendChild(opList);
  Chips(Section("Data"), "datum", shownData.map((datum) => datum.name));
}

function PlaceLeaders(transform: BABYLON.Matrix, viewport: BABYLON.Viewport): void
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
  const bottomBar = IsPhone();
  const rows = pointers.map(({ path, row, line }) => ({ path, line, rowBox: row.getBoundingClientRect() }));
  for (const { path, line, rowBox } of rows)
  {
    const rec = S.fileRecords.get(path);
    const hidden = rec === undefined || rowBox.bottom < bodyBox.top || rowBox.top > bodyBox.bottom;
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
export function RegisterSheet(): void
{
  Hooks.openFile = OpenFile;
  Hooks.renderSheet = RenderSheet;
  Hooks.placeLeaders = PlaceLeaders;
  MountSheet();
  On("codespace:phone", () => { MountSheet(); if (IsDesign()) RenderSheet(); });
  rightTabs?.addEventListener("click", (event) =>
  {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-rtab]");
    if (btn?.dataset.rtab === "design" || btn?.dataset.rtab === "outliner") SetRightTab(btn.dataset.rtab);
  });
}
