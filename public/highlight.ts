import { S, isLitRecord, inSpotLayer, materialFor, fileColor, historyMark, changeWeight } from "./state.js";
import { placeBox, paintBox, releaseAccents, accent, retireAccents } from "./boxes.js";
import { colorOf } from "./batch.js";
import { repaintConceptCity } from "./conceptcity.js";
import { actualChangedSet } from "./verify.js";

// Paints every file for the current choice. The crowd is tinted in its batch; the few files
// that stand out (chosen, hovered, the start of a route, the files shown) get a mesh of their own.
function applyHighlight(): void
{
  releaseAccents();
  // A traced route keeps its first file brightest; the rest of the route stays shown.
  const start = S.trace !== null && S.trace.trace ? S.trace.paths[0] : null;
  // A live edit, the history scrubber, or the Changes tab lights a few files, and every other file
  // steps back while it does, so the change reads at a glance instead of being hunted for. The
  // panel's light button leaves the two insight tabs out of it; a live edit still flashes.
  const insight = S.insightLight && S.insightShown;
  const spotlight = S.flashes.size > 0 || (insight && (S.history !== null || S.changesOn));
  const actualChanged = actualChangedSet(S.VERIFY, S.FILE_CHANGES);
  const addedSet = new Set(S.VERIFY.added);
  for (const rec of S.fileRecords.values())
  {
    const chosen = (rec.node === S.selected && rec.file === S.selectedFile) || S.extraFiles.has(rec.path);
    const lit = isLitRecord(rec);
    const hovered = rec.path === S.hoveredPath;
    const shown = S.trace !== null && S.trace.set.has(rec.path);
    const unmentioned = S.trace !== null && !shown && actualChanged.has(rec.path);
    const emphasise = start !== null && rec.path === start;
    // A file edited on disk flashes at full brightness, then fades back to how it sat. The history
    // scrubber's commit and the Changes tab light a file by how recently, and how much, it changed.
    const flash = S.flashes.get(rec.path) ?? 0;
    const mark = insight ? historyMark(rec.path) : 0;
    const isAdded = addedSet.has(rec.path);
    const change = insight && S.changesOn ? (isAdded ? Math.max(0.75, changeWeight(rec.path)) : changeWeight(rec.path)) : 0;
    const light = Math.max(flash, mark, change);
    // Nothing the user is on steps back: a file chosen, hovered, on a shown route, at the start
    // of one, or changed on disk outside the agent's claim keeps full visibility.
    const stepped = spotlight && light === 0 && !chosen && !hovered && !shown && !emphasise && !unmentioned;
    // A file off the layer picked from the legend goes grey as well as faint.
    const hex = unmentioned ? "#f85149"
      : stepped || !inSpotLayer(rec.path) ? FADED_GREY
      : insight && S.changesOn && isAdded && !chosen && !emphasise && !shown && !hovered ? "#3fb950"
      : fileColor(rec.path);
    rec.lit = lit && !stepped;
    if (chosen || emphasise || shown || hovered || light > 0 || unmentioned)
    {
      const glow = chosen || unmentioned ? 0.85 : emphasise ? 1 : light > 0 ? 0.4 + 0.6 * light : 0.55;
      const alpha = (flash > 0 && !chosen && !emphasise) || unmentioned ? 1 : lit ? 1 : 0.12;
      accent(rec, materialFor(hex, alpha, glow), chosen || emphasise || unmentioned || light > 0.6);
    }
    else paintBox(rec, colorOf(hex));
    placeBox(rec);
  }
  retireAccents();
  lightLayerPlanes();
  repaintConceptCity();
}

const FADED_GREY = "#6e7681";

// While a layer is picked from the gauge, every other plane and its outline fade to a trace. The layer
// pointed at on the gauge has its outline drawn bright, and the others fade while it is pointed at.
function lightLayerPlanes(): void
{
  const spot = S.spotLayer, lit = S.gaugeLayer;
  for (const plane of S.layerPlanes)
  {
    const meta = plane.metadata as { layer: string; border: ReturnType<typeof BABYLON.MeshBuilder.CreateLines> };
    // Layers chosen as a filter keep their planes; every other plane fades the same way.
    const unpicked = S.outliner.layers.size > 0 && !S.outliner.layers.has(meta.layer);
    const faded = unpicked || (spot !== null && meta.layer !== spot && meta.layer !== lit) || (lit !== null && meta.layer !== lit && meta.layer !== spot);
    plane.visibility = meta.layer === lit ? 4 : faded ? 0.2 : 1;
    meta.border.visibility = faded ? 0.3 : 1;
    meta.border.alpha = meta.layer === lit ? 1 : 0.38;
  }
}

export { applyHighlight, lightLayerPlanes };
