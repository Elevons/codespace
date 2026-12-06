import { S, RenderEdges, RevealFiles, IsFileVisible } from "../core/state.js";
import { canvas } from "../render/scene.js";
import { Build } from "../render/city.js";
import { LightLayerPlanes } from "../render/highlight.js";
import { RenderOutliner } from "./outliner.js";
import { AllFilePaths } from "./outliner-model.js";
import { DOUBLE_CLICK_MS } from "./outliner-actions.js";

// The layer gauge beside the map. Pointing at a bar, or tapping it on a phone, names its layer and lights its
// plane. A double click (or double tap), or a long press, picks the layer out: every other layer fades grey where
// it stands, so the picked one keeps its place in the stack. Another layer's bar moves the pick straight to it;
// the picked layer's bar, or a double click anywhere on the map, brings every layer back. The pairs are timed
// here, as for the strip, so a tap counts too.
const GAUGE_PRESS_MS = 500;
const GAUGE_TAP_SHOW_MS = 2500;
let lastGaugeClick: { layer: string; at: number } | null = null;
let gaugePress: number | undefined;
let gaugePressed = false;
let gaugeTapTimer: number | undefined;
const GaugeRow = (event: Event): HTMLElement | null => (event.target as HTMLElement).closest("#layer-gauge [data-layer]") as HTMLElement | null;

function PointGauge(layer: string | null): void
{
  if (S.gaugeLayer === layer) return;
  S.gaugeLayer = layer;
  LightLayerPlanes();
}

const labelsEl = document.getElementById("labels")!;
labelsEl.addEventListener("pointerover", (event) =>
{
  const row = GaugeRow(event);
  if (row !== null && event.pointerType === "mouse") PointGauge(row.dataset.layer!);
});
labelsEl.addEventListener("pointerout", (event) =>
{
  const row = GaugeRow(event);
  if (row === null || event.pointerType !== "mouse") return;
  const to = event.relatedTarget as HTMLElement | null;
  if (to === null || !row.contains(to)) PointGauge(null);
});
labelsEl.addEventListener("pointerdown", (event) =>
{
  const row = GaugeRow(event);
  if (row === null) return;
  gaugePressed = false;
  clearTimeout(gaugePress);
  if (event.pointerType === "mouse") return;
  const layer = row.dataset.layer!;
  gaugePress = window.setTimeout(() =>
  {
    gaugePressed = true;
    lastGaugeClick = null;
    SpotLayer(S.spotLayer === layer ? null : layer);
  }, GAUGE_PRESS_MS);
});
for (const type of ["pointerup", "pointercancel", "pointerleave"])
{
  labelsEl.addEventListener(type, () => clearTimeout(gaugePress));
}
labelsEl.addEventListener("contextmenu", (event) =>
{
  if (GaugeRow(event) !== null)
  {
    event.preventDefault()
  }
});
labelsEl.addEventListener("click", (event) =>
{
  const row = GaugeRow(event);
  if (row === null) return;
  // A long press has already picked the layer; its click is not a tap.
  if (gaugePressed)
  {
    gaugePressed = false
    return
  }
  const layer = row.dataset.layer!, pointer = (event as PointerEvent).pointerType;
  // A tap names the layer and lights its plane for a moment, as pointing does with a mouse.
  if (pointer !== "mouse")
  {
    PointGauge(layer);
    clearTimeout(gaugeTapTimer);
    gaugeTapTimer = window.setTimeout(() => PointGauge(null), GAUGE_TAP_SHOW_MS);
  }
  // The event's own time, not the time it is handled: a busy page handles the second tap late.
  const now = event.timeStamp;
  if (lastGaugeClick !== null && lastGaugeClick.layer === layer && now - lastGaugeClick.at < DOUBLE_CLICK_MS)
  {
    lastGaugeClick = null;
    SpotLayer(S.spotLayer === layer ? null : layer);
    return;
  }
  lastGaugeClick = { layer, at: now };
});

function SpotLayer(layer: string | null): void
{
  if (S.spotLayer === layer) return;
  S.spotLayer = layer;
  if (layer !== null)
  {
    // Picking a layer from the legend brings back any of its files an eye hid, so the pick has something to show.
    const hidden = AllFilePaths().filter((path) => S.FILE_LAYERS.get(path) === layer && !IsFileVisible(path));
    if (RevealFiles(hidden))
    {
      Build()
      RenderOutliner()
    }
  }
  RenderEdges();
}

// A double click or double tap on the map lets every layer back. A finger wobbles and lands its second tap a
// little off the first, so the pair is judged loosely: a press that moves under MAP_TAP_SLOP is still a tap,
// and a second tap within MAP_TAP_REACH of the first, inside MAP_TAP_MS, makes the pair. A press that drags
// the camera further does not count. The browser's own dblclick is taken too, for a mouse.
const MAP_TAP_MS = 450;
const MAP_TAP_SLOP = 16;
const MAP_TAP_REACH = 60;
let mapPress: { x: number; y: number } | null = null;
let lastMapTap: { x: number; y: number; at: number } | null = null;
canvas.addEventListener("pointerdown", (event) =>
{
  // A second finger is a pinch, not a tap.
  mapPress = event.isPrimary ? { x: event.clientX, y: event.clientY } : null;
});
canvas.addEventListener("pointercancel", () => { mapPress = null; });
canvas.addEventListener("pointerup", (event) =>
{
  const press = mapPress;
  mapPress = null;
  if (S.spotLayer === null || press === null || Math.hypot(event.clientX - press.x, event.clientY - press.y) > MAP_TAP_SLOP) return;
  // The event's own time, not the time it is handled: the first tap may select a folder and keep the page busy
  // past the window, though the finger came back in time.
  const now = event.timeStamp;
  const previousTap = lastMapTap;
  if (previousTap !== null && now - previousTap.at < MAP_TAP_MS && Math.hypot(event.clientX - previousTap.x, event.clientY - previousTap.y) < MAP_TAP_REACH)
  {
    lastMapTap = null;
    SpotLayer(null);
    return;
  }
  lastMapTap = { x: event.clientX, y: event.clientY, at: now };
});
canvas.addEventListener("dblclick", () => { lastMapTap = null; SpotLayer(null); });
