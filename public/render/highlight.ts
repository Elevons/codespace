import { QuietHex } from "../core/tags.js";
import { S, isLitRecord, inSpotLayer, fileColor, historyMark, changeWeight, isDesign } from "../core/state.js";
import { materialFor } from "./scene.js";
import { placeBox, paintBox, releaseAccents, accent, retireAccents } from "./boxes.js";
import { colorOf } from "./batch.js";
import { agentLight, agentLit } from "./agent.js";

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
  const spotlight = S.flashes.size > 0 || agentLit() || (insight && (S.history !== null || S.changesOn));
  for (const rec of S.fileRecords.values())
  {
    const chosen = (rec.node === S.selected && rec.file === S.selectedFile) || S.extraFiles.has(rec.path);
    const lit = isLitRecord(rec);
    const hovered = rec.path === S.hoveredPath;
    const shown = S.trace !== null && S.trace.set.has(rec.path);
    const emphasise = start !== null && rec.path === start;
    // A file edited on disk flashes at full brightness, then fades back to how it sat. The history
    // scrubber's commit and the Changes tab light a file by how recently, and how much, it changed.
    const flash = S.flashes.get(rec.path) ?? 0;
    const mark = insight ? historyMark(rec.path) : 0;
    const change = insight && S.changesOn ? changeWeight(rec.path) : 0;
    // The files an agent is working on light the same way, in a colour for what it did: cyan for a read, amber for an edit.
    const agent = agentLight(rec.path);
    const light = Math.max(flash, mark, change, agent?.weight ?? 0);
    // Nothing the user is on steps back: a file chosen, hovered, on a shown route, or at the start
    // of one keeps its colour and its brightness wherever the spotlight is.
    const stepped = spotlight && light === 0 && !chosen && !hovered && !shown && !emphasise;
    // A file off the layer picked from the legend goes grey as well as faint.
    const hex = agent !== null && agent.weight >= Math.max(flash, mark, change) ? agent.hex : stepped || !inSpotLayer(rec.path) ? QuietHex : isDesign() && (S.FILE_CHANGES.get(rec.path) ?? 0) > 0 ? CHANGED_AMBER : fileColor(rec.path);
    rec.lit = lit && !stepped;
    if (chosen || emphasise || shown || hovered || light > 0)
    {
      const glow = chosen ? 0.85 : emphasise || agent?.cursor ? 1 : light > 0 ? 0.4 + 0.6 * light : 0.55;
      const alpha = (flash > 0 || agent !== null) && !chosen && !emphasise ? 1 : lit ? 1 : 0.12;
      accent(rec, materialFor(hex, alpha, glow), chosen || emphasise || light > 0.6 || agent?.cursor === true);
    }
    else paintBox(rec, colorOf(hex));
    placeBox(rec);
  }
  retireAccents();
  lightLayerPlanes();
}

const CHANGED_AMBER = "#f0a020";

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
