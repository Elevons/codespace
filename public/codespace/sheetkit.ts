import { FileIndex, IsPhone } from "../core/state.js";
import type { IDesignTraceHop } from "../core/rules.js";
import { SelectFile } from "../panels/info.js";
import { D, El, Hooks, leaders, listBody, listHead, pointers } from "./designstate.js";

// The sheet's building blocks, shared by the design index and the operation sheet. They live below both
// so neither sheet imports the other, and they reach the sheet's own redraw and the active choice through
// Hooks rather than importing the files that own them.

// A phone shows the walkthrough in a sheet over the map; this folds it to its title bar.
let opFolded = false;

// Whether the walkthrough is folded to its title bar on a phone.
export function IsOpFolded(): boolean
{
  return opFolded;
}

export function Section(title: string): HTMLElement
{
  const block = El("section");
  block.appendChild(El("h4", title));
  listBody.appendChild(block);
  return block;
}

export function Hops(parent: HTMLElement, items: IDesignTraceHop[]): void
{
  const rows = El("ul", "", "hops");
  for (const item of items)
  {
    const row = El("li");
    const open = El("button", item.op, "chip");
    open.type = "button";
    open.title = "Open this operation";
    open.addEventListener("click", () => Hooks.setActive({ kind: "op", name: item.op }));
    row.appendChild(open);
    for (const text of item.steps) row.appendChild(El("p", text, "hop-step"));
    rows.appendChild(row);
  }
  parent.appendChild(rows);
}

export function FoldControl(): HTMLElement
{
  const fold = El("button", opFolded ? "▴" : "▾", "cl-fold");
  fold.type = "button";
  fold.title = opFolded ? "Show the walkthrough" : "Fold the walkthrough";
  fold.setAttribute("aria-label", fold.title);
  fold.setAttribute("aria-expanded", opFolded ? "false" : "true");
  fold.addEventListener("click", (event) => { event.stopPropagation(); opFolded = !opFolded; Hooks.renderSheet(); });
  return fold;
}

export function Head(name: string, color: string, leave: () => void): void
{
  const header = El("header");
  const back = El("button", "←", "cl-back");
  back.type = "button";
  back.title = "All design";
  back.setAttribute("aria-label", "Back to all design");
  back.addEventListener("click", leave);
  header.appendChild(back);
  const title = El("strong", name);
  title.style.setProperty("--op", color);
  header.appendChild(title);
  if (IsPhone()) header.appendChild(FoldControl());
  listHead.appendChild(header);
}

export function AddLeader(row: HTMLElement, path: string, color: string): void
{
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("stroke", color);
  leaders.appendChild(line);
  pointers.push({ path, row, line });
}

export function OpenFile(path: string): void
{
  const [node, file] = FileIndex(path);
  if (node >= 0) SelectFile(node, file);
}

export function SetChosenStep(index: number | null): void
{
  D.hover.chosenStep = index;
  Hooks.renderSheet();
  D.open.projection?.Highlight(index);
}
