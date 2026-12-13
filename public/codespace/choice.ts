import { S } from "../core/state.js";
import { DesignTrace } from "../core/rules.js";
import { Choice, SubsystemOf, SystemOf, trail } from "./designconst.js";
import { DataShown, D, Hooks, ICodespace, OpShown } from "./designstate.js";
import { SyncBoards } from "./boards.js";

export function SetHovered(next: Choice): void
{
  D.hover.gapSince = null;
  D.hover.hovered = next;
  if (D.hover.active === null)
  {
    ApplyActive();
  }
}

export function ClearHovered(kind: "op" | "datum", name: string): void
{
  if (D.hover.hovered !== null && D.hover.hovered.kind === kind && D.hover.hovered.name === name)
  {
    D.hover.gapSince = null;
    D.hover.hovered = null;
    if (D.hover.active === null)
    {
      ApplyActive();
    }
  }
}

export function Choose(kind: "op" | "datum", name: string): void
{
  if (D.hover.active !== null && D.hover.active.kind === kind && D.hover.active.name === name)
  {
    Hooks.setActive(null);
    return;
  }
  Hooks.setActive({ kind, name });
}

export function SpotlightNow(): Set<string> | null
{
  if (trail.operation !== null)
  {
    const subsystem = SubsystemOf(trail.operation);
    if (subsystem === null)
    {
      return new Set([trail.operation]);
    }
    return new Set(Object.keys(S.DESIGN.operations).filter((name) => SubsystemOf(name) === subsystem));
  }
  if (trail.subsystem !== null)
  {
    return new Set(Object.keys(S.DESIGN.operations).filter((name) => SubsystemOf(name) === trail.subsystem));
  }
  return null;
}

// The operations a chosen hexagon's data runs between: what a hover lights alongside it.
export function RelatedNames(focus: Choice): Set<string>
{
  if (focus?.kind !== "datum")
  {
    return new Set();
  }
  const trace = DesignTrace(S.DESIGN.data, S.DESIGN.operations, focus.name);
  return new Set([...trace.comesFrom, ...trace.goesTo].map((hop) => hop.op));
}

function HighlightSpots(at: ICodespace, focus: Choice, lit: Set<string> | null, related: Set<string>): void
{
  for (const spot of at.spots)
  {
    const ghost = !OpShown(spot.name);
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
}

function HighlightTrays(at: ICodespace, lit: Set<string> | null): void
{
  for (const tray of at.trays)
  {
    const dim = lit !== null && !at.spots.some((spot) => spot.subsystem === tray.subsystem && lit.has(spot.name));
    tray.material.alpha = dim ? 0.35 : 0.88;
    tray.tag?.classList.toggle("faded", dim);
    if (tray.tag !== null && tray.subsystem !== null)
    {
      // A tray's name waits for the system it sits in to be open, as an operation's name waits for its
      // subsystem: the subsystems, and the operations inside them, stay hidden until the system is chosen.
      const system = SystemOf(tray.subsystem);
      tray.tag.classList.toggle("quiet", system !== null && trail.system !== system);
    }
  }
}

function HighlightData(at: ICodespace, focus: Choice, named: Set<string>): void
{
  const openOperation = trail.operation !== null ? S.DESIGN.operations[trail.operation] : undefined;
  const openNames = new Set<string>([...(openOperation?.reads ?? []), ...(openOperation?.writes ?? [])]);
  for (const datum of at.data)
  {
    const ghost = !DataShown(datum.name);
    const on = !ghost && focus !== null && named.has(datum.name);
    datum.tag.classList.toggle("lit", on);
    datum.tag.classList.toggle("ghost", ghost);
    // A hexagon's name waits for a hover or a click on it, or for its open operation to use it.
    const datumNamed = (focus?.kind === "datum" && focus.name === datum.name) || openNames.has(datum.name);
    datum.tag.classList.toggle("quiet", !datumNamed);
    // A hexagon waits for a subsystem to be open before it takes a click, as a building does.
    datum.tag.classList.toggle("blocked", datumNamed && trail.subsystem === null && trail.operation === null);
  }
}

function HighlightRows(focus: Choice): void
{
  document.querySelectorAll<HTMLElement>("#design-list .index-op[data-op]").forEach((row) =>
  {
    row.classList.toggle("hl", focus?.kind === "op" && row.dataset.op === focus.name);
  });
}

// What the sheet and the labels say about the choice. The buildings and hexagons themselves are drawn
// from it every frame, in PlaceCampus, so a hover is followed by the map without either waiting.
export function ApplyActive(): void
{
  if (D.view.codespace === null)
  {
    return;
  }
  const focus = D.hover.active ?? D.hover.hovered;
  const operation = focus?.kind === "op" ? S.DESIGN.operations[focus.name] : undefined;
  const named = new Set(focus?.kind === "datum" ? [focus.name] : [...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
  const lit = SpotlightNow();
  HighlightSpots(D.view.codespace, focus, lit, RelatedNames(focus));
  HighlightTrays(D.view.codespace, lit);
  HighlightData(D.view.codespace, focus, named);
  SyncBoards();
  HighlightRows(focus);
}
