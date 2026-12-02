import { S, V3, scene, camera, canvas, labelLayer, colorFor, filePath, matchesFilters, nodeMatchesFilters, renderEdges } from "./state.js";
import { labelOf, plateLabel } from "./repo.js";
import { routeFolderHues, routeRuns, runLine } from "./route.js";
import { lightLayerPlanes } from "./highlight.js";
import { conceptCityLabels } from "./conceptcity.js";

/** One name, tag, or step the page wants on screen this frame. */
interface LabelItem
{
  key: string;
  text: string;
  pos: BABYLON.Vector3;
  cls: string;
  caption: string;
  priority: number;
  color: string;
  opacity: number;
}

/** A screen box already claimed, so names never pile up. */
interface ScreenBox { left: number; right: number; top: number; bottom: number }

// One element per label, by its key, so a label that stays on screen stays the same element and one that
// appears fades in (its CSS animation runs when the element is made).
const labelByKey = new Map<string, HTMLDivElement>();
// Where each label stood last frame: its nudge and whether it carried its caption. A label already on
// screen is placed first and tries its old spot first, so labels hold still rather than trading places.
const lastPlace = new Map<string, { dy: number; caption: boolean }>();
// The extra room a label not on screen last frame needs before it appears, so a label on the edge of
// fitting does not blink in and out as the camera moves.
const ENTRY_MARGIN = 6;

// What to name on screen: shallow folders and the chosen block's neighbourhood,
// the chosen folder's files once you are close, and the file under the pointer.
// A traced code path's files are named in the step rail instead (see updateRail).
function collectLabels(): LabelItem[]
{
  const wanted: LabelItem[] = [];
  const hues = routeFolderHues();
  S.NODES.forEach((n, i) =>
  {
    if (n.hidden || n.cx === undefined) return;
    const hue = hues.get(i);
    const filtered = !nodeMatchesFilters(i);
    const labelled = hue !== undefined || i === S.selected || (S.focusSet !== null && S.focusSet.has(i)) || (n.level ?? 0) <= 1;
    if (!labelled) return;
    const pos = new V3(n.cx, n.topY! + 0.5, n.cz!);
    const dim = filtered || (S.focusSet !== null && !S.focusSet.has(i) && hue === undefined);
    wanted.push({ key: "d" + i, text: plateLabel(n), pos, cls: i === S.selected ? "folder sel" : hue && !filtered ? "folder routed" : "folder",
      caption: "",
      priority: i === S.selected || (hue && !filtered) ? 2 : dim ? 5 : 3,
      color: i === S.selected ? "" : filtered ? "#6e7681" : hue || colorFor(n.layer), opacity: dim ? 0.25 : 1 });
  });

  // Each floor strip under the route's lane is named for its folder at its leading end.
  routeRuns().forEach((run, i) =>
  {
    const n = S.NODES[run.node];
    if (!n) return;
    wanted.push({ key: "r" + i, text: labelOf(n), pos: runLine(run)[0], cls: "folder routed strip",
      caption: "", priority: 2, color: run.hue, opacity: 1 });
  });

  // File names: the chosen folder's files when close up, and whatever is hovered.
  const railed = S.trace && S.trace.trace;
  for (const rec of S.fileRecords.values())
  {
    const near = camera.radius < 40;
    const shown = S.trace !== null && S.trace.set.has(rec.path);
    const hovered = rec.path === S.hoveredPath;
    if (railed && shown && !hovered) continue;
    const named = shown || hovered || (near && rec.node === S.selected);
    if (!named) continue;
    // While a tag filter is on, dim every other file's name out of the way.
    if (!hovered && !matchesFilters(rec.path)) continue;
    const pos = rec.shape.position.clone();
    pos.y += rec.shape.scaling.y / 2 + 0.12;
    const name = rec.path.split("/").pop()!;
    const chosenFile = rec.node === S.selected && rec.file === S.selectedFile;
    const tags = S.FILE_TAGS.get(rec.path);
    // Only the file you chose or point at gets the tags line; the rest stay to one row.
    // An opened concept draws no folder tiles, so a file's folder is named on its own line instead.
    const folder = rec.path.includes("/") ? rec.path.slice(0, rec.path.lastIndexOf("/")) : "";
    const caption = chosenFile || hovered ? [folder, ...(tags ?? [])].filter((part) => part !== "").join(" · ") : "";
    wanted.push({ key: "f" + rec.path, text: name, pos,
      caption,
      priority: hovered ? 0 : chosenFile ? 1 : 4,
      cls: hovered ? "file hover" : "file", color: "", opacity: 1 });
  }
  wanted.push(...conceptCityLabels());
  return wanted.sort((a, b) => a.priority - b.priority);
}

/* ------------------------------------------------------------ step rail ---- */

// A traced code path reads as a numbered list beside the files, in order from the top,
// with a leader line from each step to a numbered pin on its file's block. The rail sits
// in the open space between the side panels, on whichever side of the files has room.
const SVG = "http://www.w3.org/2000/svg";
let rail: HTMLOListElement | null = null, railSvg: SVGSVGElement | null = null, railSignature = "";
const feet: SVGCircleElement[] = [];
const ROW = 18, RAIL_GAP = 70;

function ensureRail(): void
{
  if (rail) return;
  railSvg = document.createElementNS(SVG, "svg") as SVGSVGElement;
  railSvg.id = "trace-lines";
  labelLayer.appendChild(railSvg);
  rail = document.createElement("ol");
  rail.id = "trace-rail";
  labelLayer.appendChild(rail);
}

/** Whether the page is in its phone layout (mobile.ts). */
function onPhone(): boolean { return document.body.classList.contains("phone"); }

// How much of the screen's bottom is covered by the controls: the bottom bars on a computer, or the
// tab bar and the strip naming the choice above it on a phone.
function bottomReserve(): number
{
  if (!onPhone()) return 90;
  const tabs = document.getElementById("mtabs"), peek = document.getElementById("mpeek");
  return (tabs ? tabs.offsetHeight : 67) + (peek && !peek.hidden ? peek.offsetHeight + 6 : 0) + 10;
}

// The screen columns free of the side panels.
function openSpan(width: number): [number, number]
{
  let left = 0, right = width;
  const dockLeft = document.getElementById("dock-left"), dockRight = document.getElementById("dock-right");
  if (dockLeft && dockLeft.offsetHeight > 0) left = Math.max(left, dockLeft.getBoundingClientRect().right);
  if (dockRight && dockRight.offsetHeight > 0) right = Math.min(right, dockRight.getBoundingClientRect().left);
  if (right - left < 200) return [0, width];   // narrow screens stack the panels; use the full width
  return [left, right];
}

// Places the rail, its leader lines, and the pins for this frame, and returns the screen
// boxes they take so the other labels keep clear of them.
function updateRail(width: number, height: number, transform: BABYLON.Matrix, viewport: BABYLON.Viewport): ScreenBox[]
{
  const steps = S.trace && S.trace.trace ? S.trace.paths : [];
  if (steps.length === 0)
  {
    if (rail) { rail.style.display = "none"; }
    if (railSvg) { railSvg.style.display = "none"; }
    return [];
  }
  ensureRail();
  const railEl = rail!, svgEl = railSvg!;
  railEl.style.display = "";
  svgEl.style.display = "";

  // The rows: one per step, in order, each edged in its folder's route colour and naming that folder.
  const hues = routeFolderHues();
  const folderOf = (path: string): number => { const rec = S.fileRecords.get(path); return rec ? rec.node : -1; };
  const signature = steps.map((path) => path + "|" + (S.FILE_TAGS.get(path) || []).join(",") + "|" + (hues.get(folderOf(path)) || "")).join("\n");
  if (signature !== railSignature)
  {
    railSignature = signature;
    railEl.textContent = "";
    steps.forEach((path, i) =>
    {
      const row = document.createElement("li");
      row.dataset.path = path;
      row.title = path;
      const badge = document.createElement("b");
      badge.textContent = String(i + 1);
      row.appendChild(badge);
      const name = document.createElement("span");
      name.textContent = path.split("/").pop()!;
      const node = folderOf(path), hue = hues.get(node);
      if (hue) name.style.borderLeft = "3px solid " + hue;
      const tags = S.FILE_TAGS.get(path);
      const line = document.createElement("small");
      if (node >= 0)
      {
        const folder = document.createElement("i");
        folder.textContent = labelOf(S.NODES[node]);
        if (hue) folder.style.color = hue;
        line.appendChild(folder);
      }
      if (tags) line.appendChild(document.createTextNode((node >= 0 ? " · " : "") + tags.join(" · ")));
      if (line.childNodes.length) name.appendChild(line);
      row.appendChild(name);
      railEl.appendChild(row);
    });
  }
  const chosen = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  for (const row of Array.from(railEl.children) as HTMLElement[])
  {
    const was = row.classList.contains("chosen"), is = row.dataset.path === chosen;
    row.classList.toggle("chosen", is);
    // A step chosen on the map scrolls into view in a rail too long for the screen.
    if (is && !was) row.scrollIntoView({ block: "nearest" });
  }

  // Where each traced file is on screen: the middle of its block's near face.
  const spots = new Map<string, { x: number; y: number }>();
  for (const path of new Set(steps))
  {
    const rec = S.fileRecords.get(path);
    if (!rec) continue;
    const p = V3.Project(rec.shape.position, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    if (p.z < 0 || p.z > 1) continue;
    spots.set(path, { x: p.x, y: p.y });
  }
  if (spots.size === 0)
  {
    railEl.style.display = "none";
    svgEl.style.display = "none";
    return [];
  }

  // The rail stays inside the free part of the screen: no wider than the open columns allow and no taller
  // than the band above the controls, scrolling when a long route needs more.
  const phone = onPhone();
  const [open0, open1] = openSpan(width);
  const bandTop = phone ? 10 : 16, bandBottom = height - bottomReserve();
  railEl.style.maxHeight = Math.max(ROW * 2, bandBottom - bandTop).toFixed(0) + "px";
  railEl.style.maxWidth = (phone ? Math.min(230, width * 0.48) : Math.min(340, open1 - open0 - 24)).toFixed(0) + "px";
  railEl.classList.toggle("docked", phone);
  const railWidth = railEl.offsetWidth, railHeight = railEl.offsetHeight;

  const xs = [...spots.values()].map((s) => s.x), ys = [...spots.values()].map((s) => s.y);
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
    const roomRight = open1 - 12 - (maxX + RAIL_GAP + railWidth);
    const roomLeft = (minX - RAIL_GAP - railWidth) - (open0 + 12);
    onRight = roomRight >= 0 || roomRight >= roomLeft;
    railX = onRight ? maxX + RAIL_GAP : minX - RAIL_GAP - railWidth;
    railX = Math.max(open0 + 12, Math.min(open1 - 12 - railWidth, railX));
  }
  const railY = Math.max(bandTop, Math.min(bandBottom - railHeight, midY - railHeight / 2));
  railEl.style.transform = "translate(" + railX.toFixed(1) + "px," + railY.toFixed(1) + "px)";
  railEl.classList.toggle("left", !onRight);

  // A leader line from each row's inner edge to its file's block: a short level stub, then straight on.
  svgEl.setAttribute("width", String(width));
  svgEl.setAttribute("height", String(height));
  let d = "";
  const edgeX = onRight ? railX : railX + railWidth, dir = onRight ? -1 : 1;
  const rows = Array.from(railEl.children) as HTMLElement[];
  steps.forEach((path, i) =>
  {
    const spot = spots.get(path), row = rows[i];
    if (!spot || !row) return;
    // Only the rows scrolled into view get a line.
    const y0 = railY + row.offsetTop - railEl.scrollTop + row.offsetHeight / 2;
    if (y0 < railY || y0 > railY + railHeight) return;
    const stubX = edgeX + dir * 14;
    d += "M" + edgeX.toFixed(1) + " " + y0.toFixed(1) + "L" + stubX.toFixed(1) + " " + y0.toFixed(1) +
      "L" + spot.x.toFixed(1) + " " + spot.y.toFixed(1);
  });
  let line = svgEl.firstChild as SVGPathElement | null;
  if (!line) { line = document.createElementNS(SVG, "path"); svgEl.appendChild(line); }
  line.setAttribute("d", d);

  // A small foot where each line meets its block, like the tethers' feet on the floor.
  let used = 0;
  for (const spot of spots.values())
  {
    let foot = feet[used];
    if (!foot) { foot = document.createElementNS(SVG, "circle"); foot.setAttribute("r", "3"); svgEl.appendChild(foot); feet.push(foot); }
    used++;
    foot.setAttribute("cx", spot.x.toFixed(1));
    foot.setAttribute("cy", spot.y.toFixed(1));
    foot.style.display = "";
  }
  for (let i = used; i < feet.length; i++) feet[i].style.display = "none";
  return [{ left: railX, right: railX + railWidth, top: railY, bottom: railY + railHeight }];
}

/* ----------------------------------------------------------- layer gauge ---- */

// The layers as a slim gauge against one edge of the free screen, top plane first: a coloured bar per
// layer, with its name small and faint beside it. Pointing at a bar (or tapping
// it) names it and lights its plane; pointing at a file lights its layer's bar. Picking one layer out is
// in controls.ts.
let gauge: HTMLDivElement | null = null, gaugeSignature = "";
const GAUGE_ROW = 28, GAUGE_ROW_PHONE = 24;

function updateGauge(width: number, height: number): ScreenBox[]
{
  const planes = [...S.layerPlanes].sort((a, b) => (b.metadata as { rank: number }).rank - (a.metadata as { rank: number }).rank);
  if (planes.length === 0)
  {
    if (gauge) gauge.style.display = "none";
    return [];
  }
  if (!gauge)
  {
    gauge = document.createElement("div");
    gauge.id = "layer-gauge";
    labelLayer.appendChild(gauge);
  }
  const box = gauge;
  box.style.display = "";

  const names = planes.map((plane) => (plane.metadata as { layer: string }).layer);
  // A picked layer that is no longer drawn lets the others back.
  if (S.spotLayer !== null && !names.includes(S.spotLayer)) { S.spotLayer = null; renderEdges(); }
  if (S.gaugeLayer !== null && !names.includes(S.gaugeLayer)) { S.gaugeLayer = null; lightLayerPlanes(); }
  const signature = names.join("\n");
  if (signature !== gaugeSignature)
  {
    gaugeSignature = signature;
    box.textContent = "";
    for (const name of names)
    {
      const row = document.createElement("div");
      row.className = "lseg";
      row.dataset.layer = name;
      const bar = document.createElement("i");
      bar.style.background = colorFor(name);
      const label = document.createElement("span");
      label.textContent = name;
      row.append(bar, label);
      box.appendChild(row);
    }
  }

  const alone = S.spotLayer;
  const lit = S.gaugeLayer ?? (S.hoveredPath !== null ? S.FILE_LAYERS.get(S.hoveredPath) ?? null : null);
  const rows = Array.from(box.children) as HTMLElement[];
  rows.forEach((row) =>
  {
    const name = row.dataset.layer!;
    row.classList.toggle("alone", name === alone);
    row.classList.toggle("faded", alone !== null && name !== alone);
    row.classList.toggle("lit", name === lit);
    row.title = name === alone ? "Double-click to bring every layer back" : "Double-click to pick out this layer";
  });

  // On the left of the free screen, or on the right while the step rail is on the left; fixed in the
  // middle of the band above the bottom bars, so it stays still as the map turns.
  const phone = onPhone();
  const [open0, open1] = openSpan(width);
  const onRight = Boolean(rail && rail.style.display !== "none" && rail.classList.contains("left"));
  box.classList.toggle("right", onRight);
  const bars = document.getElementById("dock-bottom");
  const barsTop = bars && bars.offsetHeight > 0 && !phone ? bars.getBoundingClientRect().top - 10 : height;
  const bandTop = 24, bandBottom = Math.min(height - bottomReserve(), barsTop);
  const row = phone ? GAUGE_ROW_PHONE : GAUGE_ROW;
  const tall = rows.length * row;
  const top = Math.max(bandTop, (bandTop + bandBottom - tall) / 2);
  const x = onRight ? open1 - 14 : open0 + 14;
  box.style.transform = "translate(" + x.toFixed(1) + "px," + top.toFixed(1) + "px)" + (onRight ? " translateX(-100%)" : "");
  rows.forEach((r) => { r.style.height = row + "px"; });
  const claimed = Math.max(...rows.map((r) => r.offsetWidth));
  return [{ left: onRight ? x - claimed : x, right: onRight ? x : x + claimed, top, bottom: top + tall }];
}

// Places the HTML labels over the scene for this frame.
function updateLabels(): void
{
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(width, height);
  // The screen boxes already claimed this frame, so names never pile up; the step rail goes first.
  const taken = updateRail(width, height, transform, viewport);
  taken.push(...updateGauge(width, height));
  const shown = new Set<string>();
  // Labels on screen last frame go before new ones of the same importance, so they keep their place.
  const items = collectLabels().sort((a, b) => a.priority - b.priority || Number(!lastPlace.has(a.key)) - Number(!lastPlace.has(b.key)));
  for (const item of items)
  {
    const p = V3.Project(item.pos, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    const onScreen = p.z >= 0 && p.z <= 1 && p.x >= -80 && p.x <= width + 80 && p.y >= -30 && p.y <= height + 30;
    if (!onScreen) continue;
    // Try the label with its caption, nudged a little up or down if its spot is crowded;
    // failing that, the name alone; failing that, it is left off this frame.
    const plate = item.cls.startsWith("conceptcube") || item.cls.startsWith("station");
    const relief = item.cls.includes(" relief"), ground = item.cls.includes("sys relief"), small = onPhone();
    const nameHalf = relief
      ? item.text.length * (ground ? (small ? 4.2 : 6.2) : (small ? 3.7 : 4.3)) + (ground ? 4 : 10)
      : item.text.length * (item.cls.startsWith("file") ? 3.1 : plate ? 3.6 : 3.5) + (plate ? 12 : 6);
    const last = lastPlace.get(item.key);
    const margin = last ? 0 : ENTRY_MARGIN;
    const fits = (b: ScreenBox) => !taken.some((t) => b.left - margin < t.right && b.right + margin > t.left && b.top - margin < t.bottom && b.bottom + margin > t.top);
    let caption = "", box: ScreenBox | null = null, shift = 0;
    const tries: [boolean, number][] = [];
    if (last) tries.push([last.caption && item.caption !== "", last.dy]);
    for (const withCaption of item.caption ? [true, false] : [false])
    {
      for (const dy of [0, -16, 16, -32, 32]) tries.push([withCaption, dy]);
    }
    for (const [withCaption, dy] of tries)
    {
      const half = withCaption ? Math.max(nameHalf, item.caption.length * 2.9 + 6) : nameHalf;
      const tall = ground ? (small ? 22 : 32) : (withCaption ? 30 : 17) + (plate ? 6 : 0);
      const candidate = { left: p.x - half, right: p.x + half, top: p.y + dy - tall, bottom: p.y + dy };
      if (fits(candidate)) { box = candidate; caption = withCaption ? item.caption : ""; shift = dy; break; }
    }
    if (box === null) continue;
    // A concept's name plate stays clear of the side panels rather than sliding under them.
    if (plate)
    {
      const [openLeft, openRight] = openSpan(width);
      if (box.left < openLeft || box.right > openRight) continue;
    }
    p.y += shift;
    taken.push(box);
    shown.add(item.key);
    lastPlace.set(item.key, { dy: shift, caption: caption !== "" });
    let element = labelByKey.get(item.key);
    if (!element)
    {
      element = document.createElement("div");
      labelLayer.appendChild(element);
      labelByKey.set(item.key, element);
    }
    const signature = item.key + "|" + item.cls + "|" + item.text + "|" + caption;
    if (element.dataset.signature !== signature)
    {
      element.dataset.signature = signature;
      element.className = "label " + item.cls;
      element.textContent = item.text;
      if (caption)
      {
        const line = document.createElement("small");
        line.textContent = caption;
        element.appendChild(line);
      }
    }
    element.style.color = item.color;
    element.style.opacity = String(item.opacity);
    element.style.transform = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(-50%,-100%)";
  }
  // A label left off this frame is taken away, and forgets its spot.
  for (const [key, element] of labelByKey)
  {
    if (shown.has(key)) continue;
    element.remove();
    labelByKey.delete(key);
    lastPlace.delete(key);
  }
}

export { updateLabels };
