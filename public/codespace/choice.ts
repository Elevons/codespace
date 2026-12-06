import { S } from "../core/state.js";
import { designTrace } from "../core/rules.js";
import { Choice, subsystemOf, trail } from "./designconst.js";
import { D, Hooks, dataShown, opShown } from "./designstate.js";
import { syncBoards } from "./boards.js";

export function setHovered(next: Choice): void
{
  D.hover.gapSince = null;
  D.hover.hovered = next;
  if (D.hover.active === null) applyActive();
}

export function clearHovered(kind: "op" | "datum", name: string): void
{
  if (D.hover.hovered !== null && D.hover.hovered.kind === kind && D.hover.hovered.name === name)
  {
    D.hover.gapSince = null;
    D.hover.hovered = null;
    if (D.hover.active === null) applyActive();
  }
}

export function choose(kind: "op" | "datum", name: string): void
{
  if (D.hover.active !== null && D.hover.active.kind === kind && D.hover.active.name === name) { Hooks.setActive(null); return; }
  Hooks.setActive({ kind, name });
}

export function spotlightNow(): Set<string> | null
{
  if (trail.operation !== null)
  {
    const subsystem = subsystemOf(trail.operation);
    return new Set(subsystem === null ? [trail.operation] : Object.keys(S.DESIGN.operations).filter((name) => subsystemOf(name) === subsystem));
  }
  if (trail.subsystem !== null) return new Set(Object.keys(S.DESIGN.operations).filter((name) => subsystemOf(name) === trail.subsystem));
  return null;
}

// The operations a chosen hexagon's data runs between: what a hover lights alongside it.
export function relatedNames(focus: Choice): Set<string>
{
  if (focus?.kind !== "datum") return new Set();
  const trace = designTrace(S.DESIGN.data, S.DESIGN.operations, focus.name);
  return new Set([...trace.comesFrom, ...trace.goesTo].map((hop) => hop.op));
}

// What the sheet and the labels say about the choice. The buildings and hexagons themselves are drawn
// from it every frame, in placeCampus, so a hover is followed by the map without either waiting.
export function applyActive(): void
{
  if (!D.view.codespace) return;
  const focus = D.hover.active ?? D.hover.hovered;
  const operation = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : undefined;
  const related = relatedNames(focus);
  const lit = spotlightNow();
  for (const spot of D.view.codespace.spots)
  {
    const ghost = !opShown(spot.name);
    const scoped = lit === null || lit.has(spot.name);
    const touched = focus === null || (focus.kind === "op" ? focus.name === spot.name : related.has(spot.name));
    const hot = focus?.kind === "op" && focus.name === spot.name;
    spot.roof.classList.toggle("hot", hot);
    spot.roof.classList.toggle("faded", !ghost && (!scoped || !touched));
    spot.roof.classList.toggle("ghost", ghost);
    // A roof name waits for a hover or a click on its building, or for its subsystem to be open.
    const roofNamed = (focus?.kind === "op" && focus.name === spot.name) || trail.operation === spot.name || (trail.subsystem !== null && spot.subsystem === trail.subsystem);
    // The name shows on a hover, but it takes a click only once its subsystem is open: a tap on a
    // closed building passes through the name to the gate below it, so a concept is still reached
    // through its group whether the tap lands on the name or on the body.
    const roofOpen = trail.operation === spot.name || (trail.subsystem !== null && spot.subsystem === trail.subsystem);
    spot.roof.classList.toggle("quiet", !roofNamed);
    spot.roof.classList.toggle("blocked", roofNamed && !roofOpen);
    spot.badge.classList.toggle("faded", !scoped);
  }
  for (const tray of D.view.codespace.trays)
  {
    const dim = lit !== null && !D.view.codespace.spots.some((spot) => spot.subsystem === tray.subsystem && lit.has(spot.name));
    tray.material.alpha = dim ? 0.35 : 0.88;
    tray.tag?.classList.toggle("faded", dim);
  }
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  const openOp = trail.operation !== null ? S.DESIGN.operations[trail.operation] : undefined;
  const openNames = new Set<string>([...(openOp?.reads ?? []), ...(openOp?.writes ?? [])]);
  for (const datum of D.view.codespace.data)
  {
    const ghost = !dataShown(datum.name);
    const on = !ghost && focus !== null && named.has(datum.name);
    datum.tag.classList.toggle("lit", on);
    datum.tag.classList.toggle("ghost", ghost);
    // A hexagon's name waits for a hover or a click on it, or for its open operation to use it.
    const datumNamed = (focus?.kind === "datum" && focus.name === datum.name) || openNames.has(datum.name);
    datum.tag.classList.toggle("quiet", !datumNamed);
    // A hexagon waits for a subsystem to be open before it takes a click, as a building does.
    datum.tag.classList.toggle("blocked", datumNamed && trail.subsystem === null && trail.operation === null);
  }
  syncBoards();
  document.querySelectorAll<HTMLElement>("#design-list .index-op[data-op]").forEach((row) =>
  {
    row.classList.toggle("hl", focus?.kind === "op" && row.dataset.op === focus.name);
  });
}
