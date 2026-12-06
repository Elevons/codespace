import { S, colorFor, layerRank, CODESPACE_ALPHA, render, filePath } from "../core/state.js";
import { V3, scene } from "../render/scene.js";
import { coverBoxes } from "../render/boxes.js";
import { buildSlabs, type ISlabs } from "../render/slabs.js";
import { drillLayout, defaultOpen, FILE_BLOCK, type ICurrentDrill, type IDrillLayout } from "./drill.js";
import { buildProjection, RimCyan } from "./projection.js";
import { folderColor, folderOf } from "../core/rules.js";
import { isChanged, operationFiles, trail } from "./designconst.js";
import { Codespace, D, Hooks, el, pin, sizes, unpin } from "./designstate.js";
import { placeGoals } from "./campusplace.js";
import { frameOpenOperation } from "./framing.js";
import { syncBoards } from "./boards.js";

// The footprint a file takes in an open operation's projection: its city size, capped to fit the
// shelf pitch so crowded blocks never overlap (drill.ts, FILE_BLOCK). Its height is left alone, so
// the layers still stack by a file's line count.
export function blockOf(rest: BABYLON.Vector3): BABYLON.Vector3
{
  return new V3(Math.min(rest.x, FILE_BLOCK), rest.y, Math.min(rest.z, FILE_BLOCK));
}

// A file's box height, from the size the map gave it, or a small default before it is sized.
function fileHeightOf(path: string): number
{
  const rec = S.fileRecords.get(path);
  return rec ? sizes.get(rec)?.rest.y ?? 0.6 : 0.6;
}

// Maps every layer holding one of these files to its band, in rank order: consecutive band numbers,
// so the layers the operation uses stack one above the next with nothing between them.
function layerBands(files: Iterable<string>): Map<string, number>
{
  const ranks = new Map<string, number>();
  for (const path of files)
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined && !ranks.has(layer)) ranks.set(layer, layerRank(layer));
  }
  const ordered = [...ranks.entries()].sort((a, b) => a[1] - b[1]).map(([layer]) => layer);
  return new Map(ordered.map((layer, band) => [layer, band]));
}

// One gap for every pair of drawn layers, taken from the spread slider so the design view moves with
// every other view. It never drops below half again the tallest file's height, so no box, being at
// most the tallest file, can reach the plane of the layer above it.
function layerGapFor(files: Iterable<string>): number
{
  let tallest = 0;
  for (const path of files) tallest = Math.max(tallest, fileHeightOf(path));
  return Math.max(S.layerGap, tallest * 1.5);
}

// The height of a layer's plane: its band times the gap, or zero for a file that declares no layer.
function planeOf(bands: ReadonlyMap<string, number>, gap: number, layer: string | undefined): number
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

function drillFor(name: string, center: { x: number; z: number }): IDrillLayout | null
{
  const op = S.DESIGN.operations[name];
  if (!op) return null;
  const first = S.fileRecords.values().next().value;
  const hit = drillMemo.find((one) => one.name === name && one.op === op && one.x === center.x && one.z === center.z && one.open === D.open.openFolders && one.step === D.hover.chosenStep
    && one.records === S.fileRecords.size && one.first === first && one.design === S.DESIGN && one.layers === S.FILE_LAYERS && one.order === S.LAYERS && one.gap === S.layerGap);
  if (hit) return hit.result;
  const result = computeDrill(name, op, center);
  drillMemo.unshift({ name, op, x: center.x, z: center.z, open: D.open.openFolders, step: D.hover.chosenStep, gap: S.layerGap, records: S.fileRecords.size, first, design: S.DESIGN, layers: S.FILE_LAYERS, order: S.LAYERS, result });
  drillMemo.length = Math.min(drillMemo.length, 4);
  return result;
}

function computeDrill(name: string, op: (typeof S.DESIGN.operations)[string], center: { x: number; z: number }): IDrillLayout | null
{
  const known = (paths: readonly string[]): string[] => paths.filter((path) => S.fileRecords.has(path));
  const drawn = known(operationFiles(name));
  const bands = layerBands(drawn);
  const gap = layerGapFor(drawn);
  const layerY = (path: string): number => planeOf(bands, gap, S.FILE_LAYERS.get(path)) + fileHeightOf(path) / 2;
  return drillLayout({ steps: op.steps.map((step) => ({ text: step.text, files: known(step.files) })), files: known(operationFiles(name)), layerY, folderOf, center, open: D.open.openFolders ?? undefined, step: D.hover.chosenStep });
}

export function toggleFolder(folder: string): void
{
  const name = trail.operation;
  if (name === null) return;
  const next = new Set(D.open.openFolders ?? defaultOpen(operationFiles(name).filter((path) => S.fileRecords.has(path)), folderOf));
  if (next.has(folder)) next.delete(folder); else next.add(folder);
  D.open.openFolders = next;
  render();
}

const boxOf = (bounds: IDrillLayout["bounds"]): ICurrentDrill["box"] => ({ minX: bounds.minX - 0.4, maxX: bounds.maxX + 0.4, minZ: bounds.minZ - 1, maxZ: bounds.maxZ + 0.4, height: Math.max(3, bounds.maxY + 2.5) });

// The projection's footprint takes the building's cell, so the layout is worked out again with it.
export function syncOpen(at: Codespace): void
{
  const name = trail.operation;
  const sig = name === null ? "" : name + "|" + D.hover.chosenStep + "|" + (D.open.openFolders ? [...D.open.openFolders].join(",") : "*");
  if (sig === D.open.openKey) return;
  D.open.openKey = sig;
  if (name === null) { D.open.openFoot = null; D.open.openBox = null; placeGoals(at, false); return; }
  const flat = drillFor(name, { x: 0, z: 0 });
  if (!flat) { Hooks.closeOperation(); return; }
  const box = boxOf(flat.bounds);
  D.open.openFoot = { name, width: box.maxX - box.minX, depth: box.maxZ - box.minZ, ox: (box.minX + box.maxX) / 2, oz: (box.minZ + box.maxZ) / 2 };
  placeGoals(at, false);
}

let currentMemo: ICurrentDrill | null = null;

export function currentDrill(at: Codespace): ICurrentDrill | null
{
  const name = trail.operation;
  if (name === null || D.open.openFoot === null || D.open.openFoot.name !== name) { D.open.openBox = null; return null; }
  const spot = at.spots.find((candidate) => candidate.name === name);
  if (!spot) { Hooks.closeOperation(); return null; }
  const drill = drillFor(name, { x: spot.goalX - D.open.openFoot.ox, z: spot.goalZ - D.open.openFoot.oz });
  if (!drill) { Hooks.closeOperation(); return null; }
  const fresh = currentMemo === null || currentMemo.drill !== drill;
  if (fresh) currentMemo = { id: "op:" + name, drill, box: boxOf(drill.bounds) };
  if (fresh || D.open.openBox === null) D.open.openBox = { minX: currentMemo!.box.minX, maxX: currentMemo!.box.maxX, minZ: currentMemo!.box.minZ };
  return currentMemo;
}

export function syncProjection(view: ICurrentDrill | null): void
{
  if (view !== null && view === D.open.projectedView && D.open.projectionKey !== "") return;
  if (view === null && D.open.projection === null && D.pins.fileTags.length === 0 && D.open.openHome === null) { D.open.projectedView = null; return; }
  D.open.projectedView = view;
  if (view === null)
  {
    if (D.open.projection) { D.open.projection.dispose(); D.open.projection = null; D.open.projectionKey = ""; }
    unpin(D.pins.fileTags);
    D.pins.fileTags = [];
    if (D.open.openHome !== null) { D.open.openHome = null; D.open.openHidden = new Map(); D.open.homeVersion++; syncBoards(); }
    return;
  }
  const drill = view.drill, box = view.box;
  const key = view.id + "|" + JSON.stringify([box, drill.rows, drill.slots.map((slot) => [slot.x, slot.label]), [...drill.home], [...drill.hidden]]);
  if (key === D.open.projectionKey) return;
  D.open.projectionKey = key;
  D.open.openHome = drill.home;
  D.open.openHidden = drill.hidden;
  D.open.homeVersion++;
  syncBoards();
  D.open.projection?.dispose();
  unpin(D.pins.fileTags);
  D.pins.fileTags = [];
  const stepZ = box.minZ + 0.5;
  const drawn = [...drill.home.keys(), ...drill.hidden.keys()];
  const bands = layerBands(drawn);
  const gap = layerGapFor(drawn);
  D.open.projection = buildProjection(scene, box, RimCyan, {
    rows: drill.rows.map((row) => ({ ...row, color: folderColor(row.folder + "/x") })),
    toggle: toggleFolder,
    slots: drill.slots,
    stepZ,
    layers: [...bands].map(([name, band]) => ({ name: name.toUpperCase(), y: band * gap, color: colorFor(name) })),
    returns: drill.returns.flatMap((back) =>
    {
      const to = drill.home.get(back.path), slot = drill.slots[back.slot];
      return to && slot ? [{ from: { x: slot.x, y: 0.05, z: stepZ }, to }] : [];
    }),
    drops: [...drill.home.values()].map((spot) => ({ x: spot.x, y: spot.y, z: spot.z })),
  });
  D.open.projection.highlight(D.hover.chosenStep);
  for (const path of drill.home.keys())
  {
    const changed = isChanged(path);
    const tag = el("button", "", "cp-file" + (changed ? " changed" : ""));
    tag.type = "button";
    if (changed)
    {
      const chg = el("span", "CHANGED", "chg");
      chg.title = "Show the change in " + path;
      chg.addEventListener("click", (event) => { event.stopPropagation(); Hooks.openDiff([path]); });
      tag.appendChild(chg);
    }
    tag.appendChild(el("span", path.split("/").pop() ?? path, "name"));
    tag.title = path + (S.FILE_SUMMARIES.get(path) ? "\n" + S.FILE_SUMMARIES.get(path) : "");
    tag.addEventListener("click", (event) => { event.stopPropagation(); Hooks.openFile(path); });
    const filePin = pin(tag, () =>
    {
      const rec = S.fileRecords.get(path);
      return rec ? new V3(rec.shape.position.x, rec.shape.position.y + rec.shape.scaling.y / 2 + 0.05, rec.shape.position.z) : null;
    }, "-50%,-100%");
    filePin.file = path;
    D.pins.fileTags.push(filePin);
  }
  if (D.open.framePending)
  {
    D.open.framePending = false;
    frameOpenOperation(view);
    if (S.camGoal) S.camGoal.alpha = CODESPACE_ALPHA;
  }
}

let slabsDrill: IDrillLayout | null = null;
export function syncSlabs(view: IDrillLayout | null): void
{
  const id = trail.operation === null ? null : "op:" + trail.operation;
  if (view === null || id === null) { dropSlabs(); return; }
  if (slabs === null || slabsDrill !== view)
  {
    slabsDrill = view;
    const shown = id + "|" + [...view.home.keys()].join("\n");
    if (slabs !== null && slabsFor === shown) { syncSlabsAt(view); return; }
    slabs?.dispose();
    slabsFor = shown;
    slabsSeen = "";
    slabs = buildSlabs([...view.home.keys()], () => { slabsSeen = ""; if (slabs) coverBoxes(slabs.covered()); }, new Set([...view.home.keys()].filter(isChanged)));
  }
  syncSlabsAt(view);
}

let slabsSeen = "";
function syncSlabsAt(view: IDrillLayout): void
{
  const chosen = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  let sum = 0;
  for (const path of view.home.keys())
  {
    const rec = S.fileRecords.get(path);
    if (rec) sum += rec.shape.position.x * 1.1 + rec.shape.position.y * 1.7 + rec.shape.position.z * 2.3 + rec.shape.scaling.y * 3.1 + rec.shape.scaling.x * 5.3;
  }
  const seen = (chosen ?? "") + "|" + sum;
  if (seen === slabsSeen) return;
  slabsSeen = seen;
  slabs?.sync(chosen);
}

export function dropSlabs(): void
{
  if (slabs === null) return;
  slabs.dispose();
  slabs = null;
  slabsFor = "";
  slabsDrill = null;
  slabsSeen = "";
  coverBoxes(new Set());
}
