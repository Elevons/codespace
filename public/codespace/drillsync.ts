import { S, ColorFor, LayerRank, CODESPACE_ALPHA, Render, ChosenFilePath } from "../core/state.js";
import { V3, scene } from "../render/scene.js";
import { CoverBoxes } from "../render/boxes.js";
import { BuildSlabs, type ISlabs } from "../render/slabs.js";
import { DrillLayout, DefaultOpen, FILE_BLOCK, type ICurrentDrill, type IDrillLayout } from "./drill.js";
import { BuildProjection, RimCyan } from "./projection.js";
import { FolderColor, FolderOf } from "../core/rules.js";
import { IsChanged, OperationFiles, trail } from "./designconst.js";
import { D, Hooks, El, Pin, sizes, Unpin, type ICodespace } from "./designstate.js";
import { PlaceGoals } from "./campusplace.js";
import { FrameOpenOperation } from "./framing.js";
import { SyncBoards } from "./boards.js";

// The footprint a file takes in an open operation's projection: its city size, capped to fit the
// shelf pitch so crowded blocks never overlap (drill.ts, FILE_BLOCK). Its height is left alone, so
// the layers still stack by a file's line count.
export function BlockOf(rest: BABYLON.Vector3): BABYLON.Vector3
{
  return new V3(Math.min(rest.x, FILE_BLOCK), rest.y, Math.min(rest.z, FILE_BLOCK));
}

// A file's box height, from the size the map gave it, or a small default before it is sized.
function FileHeightOf(path: string): number
{
  const record = S.fileRecords.get(path);
  return record !== undefined ? sizes.get(record)?.rest.y ?? 0.6 : 0.6;
}

// Maps every layer holding one of these files to its band, in rank order: consecutive band numbers,
// so the layers the operation uses stack one above the next with nothing between them.
function LayerBands(files: Iterable<string>): Map<string, number>
{
  const ranks = new Map<string, number>();
  for (const path of files)
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined && !ranks.has(layer))
    {
      ranks.set(layer, LayerRank(layer));
    }
  }
  const ordered = [...ranks.entries()].sort((a, b) => a[1] - b[1]).map(([layer]) => layer);
  return new Map(ordered.map((layer, band) => [layer, band]));
}

// One gap for every pair of drawn layers, taken from the spread slider so the design view moves with
// every other view. It never drops below half again the tallest file's height, so no box, being at
// most the tallest file, can reach the plane of the layer above it.
function LayerGapFor(files: Iterable<string>): number
{
  let tallest = 0;
  for (const path of files)
  {
    tallest = Math.max(tallest, FileHeightOf(path));
  }
  return Math.max(S.layerGap, tallest * 1.5);
}

// The height of a layer's plane: its band times the gap, or zero for a file that declares no layer.
function PlaneOf(bands: ReadonlyMap<string, number>, gap: number, layer: string | undefined): number
{
  return layer === undefined ? 0 : (bands.get(layer) ?? 0) * gap;
}

let slabs: ISlabs | null = null;
let slabsFor = "";

interface IDrillMemo
{
  name: string; op: unknown; x: number; z: number; open: unknown; step: number | null; gap: number;
  records: number; first: unknown; design: unknown; layers: unknown; order: unknown; result: IDrillLayout | null;
}
const drillMemo: IDrillMemo[] = [];

function DrillFor(name: string, center: { x: number; z: number }): IDrillLayout | null
{
  const operation = S.DESIGN.operations[name];
  if (!operation)
  {
    return null;
  }
  const first = S.fileRecords.values().next().value;
  const hit = drillMemo.find((one) => one.name === name && one.op === operation && one.x === center.x && one.z === center.z && one.open === D.open.openFolders && one.step === D.hover.chosenStep
    && one.records === S.fileRecords.size && one.first === first && one.design === S.DESIGN && one.layers === S.FILE_LAYERS && one.order === S.LAYERS && one.gap === S.layerGap);
  if (hit !== undefined)
  {
    return hit.result;
  }
  const result = ComputeDrill(name, operation, center);
  drillMemo.unshift({ name, op: operation, x: center.x, z: center.z, open: D.open.openFolders, step: D.hover.chosenStep, gap: S.layerGap, records: S.fileRecords.size, first, design: S.DESIGN, layers: S.FILE_LAYERS, order: S.LAYERS, result });
  drillMemo.length = Math.min(drillMemo.length, 4);
  return result;
}

function ComputeDrill(name: string, operation: (typeof S.DESIGN.operations)[string], center: { x: number; z: number }): IDrillLayout | null
{
  const Known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const drawn = Known(OperationFiles(name));
  const bands = LayerBands(drawn);
  const gap = LayerGapFor(drawn);
  const layerY = (path: string): number => PlaneOf(bands, gap, S.FILE_LAYERS.get(path)) + FileHeightOf(path) / 2;
  return DrillLayout({ steps: operation.steps.map((step) => ({ text: step.text, files: Known(step.files) })), files: Known(OperationFiles(name)), layerY, folderOf: FolderOf, center, open: D.open.openFolders ?? undefined, step: D.hover.chosenStep });
}

export function ToggleFolder(folder: string): void
{
  const name = trail.operation;
  if (name === null)
  {
    return;
  }
  const next = new Set(D.open.openFolders ?? DefaultOpen(OperationFiles(name).filter((path) => S.fileRecords.has(path)), FolderOf));
  if (next.has(folder))
  {
    next.delete(folder);
  }
  else
  {
    next.add(folder);
  }
  D.open.openFolders = next;
  Render();
}

const BoxOf = (bounds: IDrillLayout["bounds"]): ICurrentDrill["box"] => ({ minX: bounds.minX - 0.4, maxX: bounds.maxX + 0.4, minZ: bounds.minZ - 1, maxZ: bounds.maxZ + 0.4, height: Math.max(3, bounds.maxY + 2.5) });

// The projection's footprint takes the building's cell, so the layout is worked out again with it.
export function SyncOpen(at: ICodespace): void
{
  const name = trail.operation;
  const signature = name === null ? "" : name + "|" + D.hover.chosenStep + "|" + (D.open.openFolders !== null ? [...D.open.openFolders].join(",") : "*");
  if (signature === D.open.openKey)
  {
    return;
  }
  D.open.openKey = signature;
  if (name === null)
  {
    D.open.openFoot = null;
    D.open.openBox = null;
    PlaceGoals(at, false);
    return;
  }
  const flat = DrillFor(name, { x: 0, z: 0 });
  if (flat === null)
  {
    Hooks.closeOperation();
    return;
  }
  const box = BoxOf(flat.bounds);
  D.open.openFoot = { name, width: box.maxX - box.minX, depth: box.maxZ - box.minZ, ox: (box.minX + box.maxX) / 2, oz: (box.minZ + box.maxZ) / 2 };
  PlaceGoals(at, false);
}

let currentMemo: ICurrentDrill | null = null;

export function CurrentDrill(at: ICodespace): ICurrentDrill | null
{
  const name = trail.operation;
  if (name === null || D.open.openFoot === null || D.open.openFoot.name !== name)
  {
    D.open.openBox = null;
    return null;
  }
  const spot = at.spots.find((candidate) => candidate.name === name);
  if (spot === undefined)
  {
    Hooks.closeOperation();
    return null;
  }
  const drill = DrillFor(name, { x: spot.goalX - D.open.openFoot.ox, z: spot.goalZ - D.open.openFoot.oz });
  if (drill === null)
  {
    Hooks.closeOperation();
    return null;
  }
  const fresh = currentMemo === null || currentMemo.drill !== drill;
  if (fresh)
  {
    currentMemo = { id: "op:" + name, drill, box: BoxOf(drill.bounds) };
  }
  if (fresh || D.open.openBox === null)
  {
    D.open.openBox = { minX: currentMemo!.box.minX, maxX: currentMemo!.box.maxX, minZ: currentMemo!.box.minZ };
  }
  return currentMemo;
}

export function SyncProjection(view: ICurrentDrill | null): void
{
  if (view !== null && view === D.open.projectedView && D.open.projectionKey !== "")
  {
    return;
  }
  if (view === null && D.open.projection === null && D.pins.fileTags.length === 0 && D.open.openHome === null)
  {
    D.open.projectedView = null;
    return;
  }
  D.open.projectedView = view;
  if (view === null)
  {
    if (D.open.projection !== null)
    {
      D.open.projection.Dispose();
      D.open.projection = null;
      D.open.projectionKey = "";
    }
    Unpin(D.pins.fileTags);
    D.pins.fileTags = [];
    if (D.open.openHome !== null)
    {
      D.open.openHome = null;
      D.open.openHidden = new Map();
      D.open.homeVersion++;
      SyncBoards();
    }
    return;
  }
  const drill = view.drill;
  const box = view.box;
  const key = view.id + "|" + JSON.stringify([box, drill.rows, drill.slots.map((slot) => [slot.x, slot.label]), [...drill.home], [...drill.hidden]]);
  if (key === D.open.projectionKey)
  {
    return;
  }
  D.open.projectionKey = key;
  D.open.openHome = drill.home;
  D.open.openHidden = drill.hidden;
  D.open.homeVersion++;
  SyncBoards();
  D.open.projection?.Dispose();
  Unpin(D.pins.fileTags);
  D.pins.fileTags = [];
  const stepZ = box.minZ + 0.5;
  const drawn = [...drill.home.keys(), ...drill.hidden.keys()];
  const bands = LayerBands(drawn);
  const gap = LayerGapFor(drawn);
  D.open.projection = BuildProjection(scene, box, RimCyan, {
    rows: drill.rows.map((row) => ({ ...row, color: FolderColor(row.folder + "/x") })),
    toggle: ToggleFolder,
    slots: drill.slots,
    stepZ,
    layers: [...bands].map(([name, band]) => ({ name: name.toUpperCase(), y: band * gap, color: ColorFor(name) })),
    returns: drill.returns.flatMap((back) =>
    {
      const to = drill.home.get(back.path);
      const slot = drill.slots[back.slot];
      return to && slot ? [{ from: { x: slot.x, y: 0.05, z: stepZ }, to }] : [];
    }),
    drops: [...drill.home.values()].map((spot) => ({ x: spot.x, y: spot.y, z: spot.z })),
  });
  D.open.projection.Highlight(D.hover.chosenStep);
  for (const path of drill.home.keys())
  {
    const changed = IsChanged(path);
    const tag = El("button", "", "cp-file" + (changed ? " changed" : ""));
    tag.type = "button";
    if (changed)
    {
      const changeTag = El("span", "CHANGED", "chg");
      changeTag.title = "Show the change in " + path;
      changeTag.addEventListener("click", (event) =>
      {
        event.stopPropagation();
        Hooks.openDiff([path]);
      });
      tag.appendChild(changeTag);
    }
    tag.appendChild(El("span", path.split("/").pop() ?? path, "name"));
    const summary = S.FILE_SUMMARIES.get(path);
    tag.title = path + (summary !== undefined ? "\n" + summary : "");
    tag.addEventListener("click", (event) =>
    {
      event.stopPropagation();
      Hooks.openFile(path);
    });
    const filePin = Pin(tag, () =>
    {
      const record = S.fileRecords.get(path);
      return record !== undefined ? new V3(record.shape.position.x, record.shape.position.y + record.shape.scaling.y / 2 + 0.05, record.shape.position.z) : null;
    }, "-50%,-100%");
    filePin.file = path;
    D.pins.fileTags.push(filePin);
  }
  if (D.open.framePending)
  {
    D.open.framePending = false;
    FrameOpenOperation(view);
    if (S.camGoal !== null)
    {
      S.camGoal.alpha = CODESPACE_ALPHA;
    }
  }
}

let slabsDrill: IDrillLayout | null = null;

export function SyncSlabs(view: IDrillLayout | null): void
{
  const id = trail.operation === null ? null : "op:" + trail.operation;
  if (view === null || id === null)
  {
    DropSlabs();
    return;
  }
  if (slabs === null || slabsDrill !== view)
  {
    slabsDrill = view;
    const shown = id + "|" + [...view.home.keys()].join("\n");
    if (slabs !== null && slabsFor === shown)
    {
      SyncSlabsAt(view);
      return;
    }
    slabs?.Dispose();
    slabsFor = shown;
    slabsSeen = "";
    slabs = BuildSlabs([...view.home.keys()], () =>
    {
      slabsSeen = "";
      if (slabs !== null)
      {
        CoverBoxes(slabs.Covered());
      }
    }, new Set([...view.home.keys()].filter(IsChanged)));
  }
  SyncSlabsAt(view);
}

let slabsSeen = "";

function SyncSlabsAt(view: IDrillLayout): void
{
  const chosen = ChosenFilePath();
  let sum = 0;
  for (const path of view.home.keys())
  {
    const record = S.fileRecords.get(path);
    if (record !== undefined)
    {
      sum += record.shape.position.x * 1.1 + record.shape.position.y * 1.7 + record.shape.position.z * 2.3 + record.shape.scaling.y * 3.1 + record.shape.scaling.x * 5.3;
    }
  }
  const seen = (chosen ?? "") + "|" + sum;
  if (seen === slabsSeen)
  {
    return;
  }
  slabsSeen = seen;
  slabs?.Sync(chosen);
}

export function DropSlabs(): void
{
  if (slabs === null)
  {
    return;
  }
  slabs.Dispose();
  slabs = null;
  slabsFor = "";
  slabsDrill = null;
  slabsSeen = "";
  CoverBoxes(new Set());
}
