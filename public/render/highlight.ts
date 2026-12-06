import { ChangeAmberHex, QuietHex } from "../core/tags.js";
import { Chosen, S, IsLitRecord, InSpotLayer, FileColor, HistoryMark, ChangeWeight, IsDesign } from "../core/state.js";
import { MaterialFor } from "./scene.js";
import { PlaceBox, PaintBox, ReleaseAccents, Accent, RetireAccents } from "./boxes.js";
import { ColorOf } from "./batch.js";
import { AgentLight, AgentLit } from "./agent.js";

// Paints every file for the current choice. The crowd is tinted in its batch; the few files
// that stand out (chosen, hovered, the start of a route, the files shown) get a mesh of their own.
function ApplyHighlight(): void
{
  ReleaseAccents();
  // A traced route keeps its first file brightest; the rest of the route stays shown.
  const start = S.trace !== null && S.trace.trace ? S.trace.paths[0] : null;
  // A live edit, the history scrubber, or the Changes tab lights a few files, and every other file
  // steps back while it does, so the change reads at a glance instead of being hunted for. The
  // panel's light button leaves the two insight tabs out of it; a live edit still flashes.
  const insight = S.insightLight && S.insightShown;
  const spotlight = S.flashes.size > 0 || AgentLit() || (insight && (S.history !== null || S.changesOn));
  for (const record of S.fileRecords.values())
  {
    const chosen = (record.node === Chosen.node && record.file === Chosen.file) || Chosen.extras.has(record.path);
    const lit = IsLitRecord(record);
    const hovered = record.path === Chosen.hovered;
    const shown = S.trace !== null && S.trace.set.has(record.path);
    const emphasise = start !== null && record.path === start;
    // A file edited on disk flashes at full brightness, then fades back to how it sat. The history
    // scrubber's commit and the Changes tab light a file by how recently, and how much, it changed.
    const flash = S.flashes.get(record.path) ?? 0;
    const mark = insight ? HistoryMark(record.path) : 0;
    const change = insight && S.changesOn ? ChangeWeight(record.path) : 0;
    // The files an agent is working on light the same way, in a colour for what it did: cyan for a read, amber for an edit.
    const agent = AgentLight(record.path);
    const light = Math.max(flash, mark, change, agent?.weight ?? 0);
    // Nothing the user is on steps back: a file chosen, hovered, on a shown route, or at the start
    // of one keeps its colour and its brightness wherever the spotlight is.
    const stepped = spotlight && light === 0 && !chosen && !hovered && !shown && !emphasise;
    // A file off the layer picked from the legend goes grey as well as faint.
    let hex: string;
    if (agent !== null && agent.weight >= Math.max(flash, mark, change))
    {
      hex = agent.hex;
    }
    else if (stepped || !InSpotLayer(record.path))
    {
      hex = QuietHex;
    }
    else if (IsDesign() && (S.FILE_CHANGES.get(record.path) ?? 0) > 0)
    {
      hex = ChangeAmberHex;
    }
    else
    {
      hex = FileColor(record.path);
    }
    record.lit = lit && !stepped;
    if (chosen || emphasise || shown || hovered || light > 0)
    {
      let glow: number;
      if (chosen)
      {
        glow = 0.85;
      }
      else if (emphasise || agent?.cursor)
      {
        glow = 1;
      }
      else if (light > 0)
      {
        glow = 0.4 + 0.6 * light;
      }
      else
      {
        glow = 0.55;
      }
      let alpha: number;
      if ((flash > 0 || agent !== null) && !chosen && !emphasise)
      {
        alpha = 1;
      }
      else if (lit)
      {
        alpha = 1;
      }
      else
      {
        alpha = 0.12;
      }
      Accent(record, MaterialFor(hex, alpha, glow), chosen || emphasise || light > 0.6 || agent?.cursor === true);
    }
    else
    {
      PaintBox(record, ColorOf(hex));
    }
    PlaceBox(record);
  }
  RetireAccents();
  LightLayerPlanes();
}

// While a layer is picked from the gauge, every other plane and its outline fade to a trace. The layer
// pointed at on the gauge has its outline drawn bright, and the others fade while it is pointed at.
function LightLayerPlanes(): void
{
  const spot = S.spotLayer, lit = S.gaugeLayer;
  for (const plane of S.layerPlanes)
  {
    const meta = plane.metadata as { layer: string; border: ReturnType<typeof BABYLON.MeshBuilder.CreateLines> };
    const faded = (spot !== null && meta.layer !== spot && meta.layer !== lit) || (lit !== null && meta.layer !== lit && meta.layer !== spot);
    if (meta.layer === lit)
    {
      plane.visibility = 4;
    }
    else if (faded)
    {
      plane.visibility = 0.2;
    }
    else
    {
      plane.visibility = 1;
    }
    meta.border.visibility = faded ? 0.3 : 1;
    meta.border.alpha = meta.layer === lit ? 1 : 0.38;
  }
}

export { ApplyHighlight, LightLayerPlanes };
