// The overlays drawn over the map beside the labels: the traced path step rail and the layer gauge.
// They are kept apart from labels.ts so each file holds one concern, and together here because they
// share the free-screen geometry the pointer markers also measure against.

import { Chosen, S, ColorFor, ChosenFilePath, RenderEdges, IsPhone } from "../core/state.js";
import { V3, labelLayer } from "./scene.js";
import { GaugeNames } from "../core/rules.js";
import { LabelOf } from "../data/repo.js";
import { RouteFolderHues } from "./route.js";
import { LightLayerPlanes } from "./highlight.js";
import { type IScreenBox } from "../core/declutter.js";

/* ------------------------------------------------------------ step rail ---- */

// A traced code path reads as a numbered list beside the files, in order from the top,
// with a leader line from each step to a numbered pin on its file's block. The rail sits
// in the open space between the side panels, on whichever side of the files has room.
const SVG = "http://www.w3.org/2000/svg";
let rail: HTMLOListElement | null = null, railSvg: SVGSVGElement | null = null, railSignature = "";
const feet: SVGCircleElement[] = [];
const ROW = 18, RAIL_GAP = 70;

function EnsureRail(): void
{
  if (rail !== null)
  {
    return;
  }
  railSvg = document.createElementNS(SVG, "svg") as SVGSVGElement;
  railSvg.id = "trace-lines";
  labelLayer.appendChild(railSvg);
  rail = document.createElement("ol");
  rail.id = "trace-rail";
  labelLayer.appendChild(rail);
}

// How much of the screen's bottom is covered by the controls: the bottom bars on a computer, or the
// tab bar and the strip naming the choice above it on a phone.
export function BottomReserve(): number
{
  if (!IsPhone())
  {
    return 90;
  }
  const tabs = document.getElementById("mtabs"), peek = document.getElementById("mpeek");
  return (tabs ? tabs.offsetHeight : 67) + (peek !== null && !peek.hidden ? peek.offsetHeight + 6 : 0) + 10;
}

// The screen columns free of the side panels.
export function OpenSpan(width: number): [number, number]
{
  let left = 0, right = width;
  const dockLeft = document.getElementById("dock-left"), dockRight = document.getElementById("dock-right");
  if (dockLeft !== null && dockLeft.offsetHeight > 0)
  {
    left = Math.max(left, dockLeft.getBoundingClientRect().right);
  }
  if (dockRight !== null && dockRight.offsetHeight > 0)
  {
    right = Math.min(right, dockRight.getBoundingClientRect().left);
  }
  if (right - left < 200)
  {
    return [0, width];   // narrow screens stack the panels; use the full width
  }
  return [left, right];
}

// Builds the rail's rows: one per step, in order, each edged in its folder's route colour and
// naming that folder. The caller rebuilds them only when the route's signature changes.
function BuildRailRows(railElement: HTMLOListElement, steps: string[], hues: Map<number, string>, folderOf: (path: string) => number): void
{
  railElement.textContent = "";
  for (const [index, path] of steps.entries())
  {
    const row = document.createElement("li");
    row.dataset.path = path;
    row.title = path;
    const badge = document.createElement("b");
    badge.textContent = String(index + 1);
    row.appendChild(badge);
    const name = document.createElement("span");
    name.textContent = path.split("/").pop()!;
    const node = folderOf(path), hue = hues.get(node);
    if (hue !== undefined)
    {
      name.style.borderLeft = "3px solid " + hue;
    }
    const tags = S.FILE_TAGS.get(path);
    const line = document.createElement("small");
    if (node >= 0)
    {
      const folder = document.createElement("i");
      folder.textContent = LabelOf(S.NODES[node]);
      if (hue !== undefined)
      {
        folder.style.color = hue;
      }
      line.appendChild(folder);
    }
    if (tags !== undefined)
    {
      line.appendChild(document.createTextNode((node >= 0 ? " · " : "") + tags.join(" · ")));
    }
    if (line.childNodes.length)
    {
      name.appendChild(line);
    }
    row.appendChild(name);
    railElement.appendChild(row);
  }
}

// Places the rail, its leader lines, and the pins for this frame, and returns the screen
// boxes they take so the other labels keep clear of them.
export function UpdateRail(width: number, height: number, transform: BABYLON.Matrix, viewport: BABYLON.Viewport): IScreenBox[]
{
  const steps = S.trace !== null && S.trace.trace ? S.trace.paths : [];
  if (steps.length === 0)
  {
    if (rail !== null)
    {
      rail.style.display = "none";
    }
    if (railSvg !== null)
    {
      railSvg.style.display = "none";
    }
    return [];
  }
  EnsureRail();
  const railElement = rail!, svgElement = railSvg!;
  railElement.style.display = "";
  svgElement.style.display = "";

  const hues = RouteFolderHues();
  const folderOf = (path: string): number =>
  {
    const record = S.fileRecords.get(path);
    return record ? record.node : -1;
  };
  const signature = steps.map((path) => path + "|" + (S.FILE_TAGS.get(path) || []).join(",") + "|" + (hues.get(folderOf(path)) || "")).join("\n");
  if (signature !== railSignature)
  {
    railSignature = signature;
    BuildRailRows(railElement, steps, hues, folderOf);
  }
  const chosen = ChosenFilePath();
  for (const row of Array.from(railElement.children) as HTMLElement[])
  {
    const was = row.classList.contains("chosen"), is = row.dataset.path === chosen;
    row.classList.toggle("chosen", is);
    // A step chosen on the map scrolls into view in a rail too long for the screen.
    if (is && !was)
    {
      row.scrollIntoView({ block: "nearest" });
    }
  }

  // Where each traced file is on screen: the middle of its block's near face.
  const spots = new Map<string, { x: number; y: number }>();
  for (const path of new Set(steps))
  {
    const record = S.fileRecords.get(path);
    if (record === undefined)
    {
      continue;
    }
    const projected = V3.Project(record.shape.position, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    if (projected.z < 0 || projected.z > 1)
    {
      continue;
    }
    spots.set(path, { x: projected.x, y: projected.y });
  }

  // The rail stays inside the free part of the screen: no wider than the open columns allow and no taller
  // than the band above the controls, scrolling when a long route needs more.
  const phone = IsPhone();
  const [openStart, openEnd] = OpenSpan(width);
  const bandTop = phone ? 10 : 16, bandBottom = height - BottomReserve();
  railElement.style.maxHeight = Math.max(ROW * 2, bandBottom - bandTop).toFixed(0) + "px";
  railElement.style.maxWidth = (phone ? Math.min(230, width * 0.48) : Math.min(340, openEnd - openStart - 24)).toFixed(0) + "px";
  railElement.classList.toggle("docked", phone);
  const railWidth = railElement.offsetWidth, railHeight = railElement.offsetHeight;

  const xs = [...spots.values()].map((spot) => spot.x), ys = [...spots.values()].map((spot) => spot.y);
  const minX = xs.length ? Math.min(...xs) : width / 2, maxX = xs.length ? Math.max(...xs) : width / 2;
  const midY = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : height / 2;
  let onRight: boolean, railX: number;
  if (phone)
  {
    // On a phone the rail docks to a screen edge, the one away from the files, so it covers less of them.
    onRight = (minX + maxX) / 2 < width / 2;
    railX = onRight ? width - railWidth - 6 : 6;
  }
  else
  {
    // On a computer it sits beside the files, on the side with room, centred on them.
    const roomRight = openEnd - 12 - (maxX + RAIL_GAP + railWidth);
    const roomLeft = (minX - RAIL_GAP - railWidth) - (openStart + 12);
    onRight = roomRight >= 0 || roomRight >= roomLeft;
    railX = onRight ? maxX + RAIL_GAP : minX - RAIL_GAP - railWidth;
    railX = Math.max(openStart + 12, Math.min(openEnd - 12 - railWidth, railX));
  }
  const railY = Math.max(bandTop, Math.min(bandBottom - railHeight, midY - railHeight / 2));
  railElement.style.transform = "translate(" + railX.toFixed(1) + "px," + railY.toFixed(1) + "px)";
  railElement.classList.toggle("left", !onRight);

  // A leader line from each row's inner edge to its file's block: a short level stub, then straight on.
  svgElement.setAttribute("width", String(width));
  svgElement.setAttribute("height", String(height));
  let pathData = "";
  const edgeX = onRight ? railX : railX + railWidth, direction = onRight ? -1 : 1;
  const rows = Array.from(railElement.children) as HTMLElement[];
  for (const [index, path] of steps.entries())
  {
    const spot = spots.get(path), row = rows[index];
    if (spot === undefined || row === undefined)
    {
      continue;
    }
    // Only the rows scrolled into view get a line.
    const rowY = railY + row.offsetTop - railElement.scrollTop + row.offsetHeight / 2;
    if (rowY < railY || rowY > railY + railHeight)
    {
      continue;
    }
    const stubX = edgeX + direction * 14;
    pathData += "M" + edgeX.toFixed(1) + " " + rowY.toFixed(1) + "L" + stubX.toFixed(1) + " " + rowY.toFixed(1) +
      "L" + spot.x.toFixed(1) + " " + spot.y.toFixed(1);
  }
  let line = svgElement.firstChild as SVGPathElement | null;
  if (line === null)
  {
    line = document.createElementNS(SVG, "path");
    svgElement.appendChild(line);
  }
  line.setAttribute("d", pathData);

  // A small foot where each line meets its block, like the tethers' feet on the floor.
  let used = 0;
  for (const spot of spots.values())
  {
    let foot = feet[used];
    if (foot === undefined)
    {
      foot = document.createElementNS(SVG, "circle");
      foot.setAttribute("r", "3");
      svgElement.appendChild(foot);
      feet.push(foot);
    }
    used++;
    foot.setAttribute("cx", spot.x.toFixed(1));
    foot.setAttribute("cy", spot.y.toFixed(1));
    foot.style.display = "";
  }
  for (let index = used; index < feet.length; index++)
  {
    feet[index].style.display = "none";
  }
  return [{ left: railX, right: railX + railWidth, top: railY, bottom: railY + railHeight }];
}

/* ----------------------------------------------------------- layer gauge ---- */

// The layers as a slim gauge against one edge of the free screen, top plane first: a coloured bar per
// layer, with its name small and faint beside it. Pointing at a bar (or tapping
// it) names it and lights its plane; pointing at a file lights its layer's bar. Picking one layer out is
// in controls.ts.
let gauge: HTMLDivElement | null = null, gaugeSignature = "";
const GAUGE_ROW = 28, GAUGE_ROW_PHONE = 24;

// The gauge folds to its colour bars alone, so the layer names do not sit over the map. The choice
// sticks per machine.
let gaugeCollapsed = false;
try
{
  gaugeCollapsed = localStorage.getItem("codespace.gauge-collapsed") === "1";
}
catch
{
  gaugeCollapsed = false;
}

function ApplyGaugeCollapsed(): void
{
  if (gauge === null)
  {
    return;
  }
  gauge.classList.toggle("collapsed", gaugeCollapsed);
  const toggle = gauge.firstElementChild as HTMLElement | null;
  if (toggle === null)
  {
    return;
  }
  toggle.textContent = gaugeCollapsed ? "›" : "‹";
  toggle.title = gaugeCollapsed ? "Show the layer names" : "Hide the layer names";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.setAttribute("aria-expanded", gaugeCollapsed ? "false" : "true");
}

function SetGaugeCollapsed(next: boolean): void
{
  gaugeCollapsed = next;
  try
  {
    localStorage.setItem("codespace.gauge-collapsed", next ? "1" : "0");
  }
  catch
  {
    // A private window keeps the choice for this page only.
  }
  ApplyGaugeCollapsed();
}

export function UpdateGauge(width: number, height: number): IScreenBox[]
{
  const planes = [...S.layerPlanes].sort((first, second) => (second.metadata as { rank: number }).rank - (first.metadata as { rank: number }).rank);
  const shown = GaugeNames(planes.map((plane) => (plane.metadata as { layer: string }).layer), S.gaugeOnly);
  if (shown.length === 0)
  {
    if (S.spotLayer !== null)
    {
      S.spotLayer = null;
      RenderEdges();
    }
    if (S.gaugeLayer !== null)
    {
      S.gaugeLayer = null;
      LightLayerPlanes();
    }
    if (gauge !== null)
    {
      gauge.style.display = "none";
    }
    return [];
  }
  if (gauge === null)
  {
    gauge = document.createElement("div");
    gauge.id = "layer-gauge";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "lg-toggle";
    toggle.addEventListener("click", (event) => { event.stopPropagation(); SetGaugeCollapsed(!gaugeCollapsed); });
    gauge.appendChild(toggle);
    labelLayer.appendChild(gauge);
    ApplyGaugeCollapsed();
  }
  const box = gauge;
  box.style.display = "";

  const names = shown;
  // A picked layer that is no longer drawn lets the others back.
  if (S.spotLayer !== null && !names.includes(S.spotLayer))
  {
    S.spotLayer = null;
    RenderEdges();
  }
  if (S.gaugeLayer !== null && !names.includes(S.gaugeLayer))
  {
    S.gaugeLayer = null;
    LightLayerPlanes();
  }
  const signature = names.join("\n");
  if (signature !== gaugeSignature)
  {
    gaugeSignature = signature;
    for (const old of Array.from(box.querySelectorAll(".lseg")))
    {
      old.remove();
    }
    for (const name of names)
    {
      const row = document.createElement("div");
      row.className = "lseg";
      row.dataset.layer = name;
      const bar = document.createElement("i");
      bar.style.background = ColorFor(name);
      const label = document.createElement("span");
      label.textContent = name;
      row.append(bar, label);
      box.appendChild(row);
    }
  }

  const alone = S.spotLayer;
  const lit = S.gaugeLayer ?? (Chosen.hovered !== null ? S.FILE_LAYERS.get(Chosen.hovered) ?? null : null);
  const rows = Array.from(box.querySelectorAll(".lseg")) as HTMLElement[];
  for (const row of rows)
  {
    const name = row.dataset.layer!;
    row.classList.toggle("alone", name === alone);
    row.classList.toggle("faded", alone !== null && name !== alone);
    row.classList.toggle("lit", name === lit);
    row.title = name === alone ? "Double-click to bring every layer back" : "Double-click to pick out this layer";
  }

  // On the left of the free screen, or on the right while the step rail is on the left; fixed in the
  // middle of the band above the bottom bars, so it stays still as the map turns.
  const phone = IsPhone();
  const [openStart, openEnd] = OpenSpan(width);
  const onRight = Boolean(rail !== null && rail.style.display !== "none" && rail.classList.contains("left"));
  box.classList.toggle("right", onRight);
  const bars = document.getElementById("dock-bottom");
  const barsTop = bars !== null && bars.offsetHeight > 0 && !phone ? bars.getBoundingClientRect().top - 10 : height;
  const bandTop = 24, bandBottom = Math.min(height - BottomReserve(), barsTop);
  const rowHeight = phone ? GAUGE_ROW_PHONE : GAUGE_ROW;
  const tall = rows.length * rowHeight;
  const top = Math.max(bandTop, (bandTop + bandBottom - tall) / 2);
  const x = onRight ? openEnd - 14 : openStart + 14;
  box.style.transform = "translate(" + x.toFixed(1) + "px," + top.toFixed(1) + "px)" + (onRight ? " translateX(-100%)" : "");
  for (const row of rows)
  {
    row.style.height = rowHeight + "px";
  }
  const claimed = Math.max(...rows.map((row) => row.offsetWidth));
  return [{ left: onRight ? x - claimed : x, right: onRight ? x : x + claimed, top, bottom: top + tall }];
}

// Places the HTML labels over the scene for this frame.