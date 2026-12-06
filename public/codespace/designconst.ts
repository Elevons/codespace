import { S } from "../core/state.js";
import { spreadOfFiles, type ISubsystemSpread } from "../core/subsystems.js";
import { SlateHex } from "../core/tags.js";
import type { MapLens } from "../data/flows.js";

// The pure half of the campus state — the shapes, the tints, the lookups, and the campus registry — with
// no DOM and no Babylon, so a test can import this file under Node. designstate.ts keeps the Babylon
// meshes, the DOM bootstrap, the element-creation functions that need them, and the live state object D.

export const Box = 2.6;
export const BuildingGap = 1.3;
export const TrayTints = ["#3fe0ff", "#4d8dff", "#a78bfa", SlateHex, "#3fcf9f", "#e08bd0"];
export const GreyTint = SlateHex;
// See-through things share one queue, ordered first by this number where a mesh gives one, and by a single
// distance per mesh where it does not (Babylon's default). A tray plate is the floor the campus stands on,
// so it takes a low number: at the default it can land after the projection's own floor markings and paint
// its 0.88 over them, which is what makes a step's dotted lines go faint.
export const TrayOrder = 1;

// Milliseconds the pointer may cross empty ground between buildings before a map hover clears, so a sweep
// over several does not flash the whole campus dim and bright again.
export const HoverGrace = 150;

// The campus draws its buildings and its data hexagons as thin instances: one mesh per look, with the
// place and the colour of every copy in a buffer. A repository of a few hundred operations is then a
// handful of draws, where a mesh, a material, and an edges renderer apiece cost a few hundred.
export type SpotLook = "plain" | "changed" | "dim";
export type SpotState = SpotLook | "pooled";
export type DatumLook = "unlit" | "lit" | "ghost";

// What each chosen thing lights: a hovered or opened operation lights its data, a data entry its operations.
export type Choice = { kind: "op" | "datum"; name: string } | null;

export type Lens = MapLens;
export const Lenses: [Lens, string][] = [["design", "Design"], ["folders", "Folders"], ["churn", "Churn"]];

export const trail: { subsystem: string | null; operation: string | null } = { subsystem: null, operation: null };

export const hasOperations = (): boolean => Object.keys(S.DESIGN.operations).length > 0;
let spreads: { design: typeof S.DESIGN; defs: typeof S.SUBSYSTEM_DEFS; byName: Map<string, ISubsystemSpread> } | null = null;
export function spreadOf(name: string): ISubsystemSpread
{
  if (spreads === null || spreads.design !== S.DESIGN || spreads.defs !== S.SUBSYSTEM_DEFS) spreads = { design: S.DESIGN, defs: S.SUBSYSTEM_DEFS, byName: new Map() };
  let spread = spreads.byName.get(name);
  if (!spread)
  {
    spread = spreadOfFiles(S.SUBSYSTEM_DEFS, operationFiles(name));
    spreads.byName.set(name, spread);
  }
  return spread;
}
// The tray an operation stands on: the subsystem owning most of its files, or null when none owns any.
export const subsystemOf = (name: string): string | null => spreadOf(name).principal ?? null;

export function operationFiles(name: string): string[]
{
  const op = S.DESIGN.operations[name];
  return op ? [...new Set([...op.files, ...op.steps.flatMap((step) => step.files)])] : [];
}

export const isChanged = (path: string): boolean => (S.FILE_CHANGES.get(path) ?? 0) > 0;
