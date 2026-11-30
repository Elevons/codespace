import { S, isLitRecord, inSpotLayer, materialFor, fileColor, historyMark } from "./state.js";
import { placeBox, paintBox, releaseAccents, accent, retireAccents } from "./boxes.js";
import { colorOf } from "./batch.js";

// Paints every file for the current choice. The crowd is tinted in its batch; the few files
// that stand out (chosen, hovered, the start of a route, the files shown) get a mesh of their own.
function applyHighlight(): void
{
  releaseAccents();
  // A traced route keeps its first file brightest; the rest of the route stays shown.
  const start = S.trace !== null && S.trace.trace ? S.trace.paths[0] : null;
  // A live edit or the history scrubber lights a few files, and every other file steps back while
  // it does, so the change reads at a glance instead of being hunted for.
  const spotlight = S.flashes.size > 0 || S.history !== null;
  for (const rec of S.fileRecords.values())
  {
    const chosen = (rec.node === S.selected && rec.file === S.selectedFile) || S.extraFiles.has(rec.path);
    const lit = isLitRecord(rec);
    const hovered = rec.path === S.hoveredPath;
    const shown = S.trace !== null && S.trace.set.has(rec.path);
    const emphasise = start !== null && rec.path === start;
    // A file edited on disk flashes at full brightness, then fades back to how it sat. A file the
    // history scrubber's commit touched wears the same light, at the strength of its recency, until
    // the scrubber moves on.
    const flash = S.flashes.get(rec.path) ?? 0;
    const mark = historyMark(rec.path);
    const marked = flash > 0 || mark > 0;
    // Nothing the user is on steps back: a file chosen, hovered, on a shown route, or at the start
    // of one keeps its colour and its brightness wherever the spotlight is.
    const stepped = spotlight && !marked && !chosen && !hovered && !shown && !emphasise;
    // A file off the layer picked from the legend goes grey as well as faint.
    const hex = stepped || !inSpotLayer(rec.path) ? FADED_GREY : fileColor(rec.path);
    rec.lit = lit && !stepped;
    if (chosen || emphasise || shown || hovered || flash > 0 || mark > 0)
    {
      const glow = chosen ? 0.85 : emphasise ? 1 : flash > 0 ? 0.4 + 0.6 * flash : mark > 0 ? 0.4 + 0.6 * mark : 0.55;
      const alpha = flash > 0 && !chosen && !emphasise ? 1 : lit ? 1 : 0.12;
      accent(rec, materialFor(hex, alpha, glow), chosen || emphasise || flash > 0.6 || mark > 0.6);
    }
    else paintBox(rec, colorOf(hex));
    placeBox(rec);
  }
  retireAccents();
  lightLayerPlanes();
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
    const faded = (spot !== null && meta.layer !== spot && meta.layer !== lit) || (lit !== null && meta.layer !== lit && meta.layer !== spot);
    plane.visibility = meta.layer === lit ? 4 : faded ? 0.2 : 1;
    meta.border.visibility = faded ? 0.3 : 1;
    meta.border.alpha = meta.layer === lit ? 1 : 0.38;
  }
}

export { applyHighlight, lightLayerPlanes };
