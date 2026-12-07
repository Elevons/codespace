import { S, IsPhone } from "../core/state.js";
import { V3, scene, camera, canvas } from "./scene.js";
import { AgentAnchorWorld, AgentCaptionText, AgentPointerGroups, AGENT_COLORS } from "./agent.js";
import { NowVerb } from "../data/activity.js";
import { LayoutCallouts, PointerTitle, type ICalloutInput, type IPointerGroup, type ISafeArea } from "../core/pointers.js";
import { BottomReserve, OpenSpan } from "./overlays.js";

// The agent's pointers: a callout for each place it worked, joined by a leader line to the file, folder
// header, building, or tray it stands on. They are placed every frame from where that thing is now, so they
// follow the camera and the layout. Each callout keeps inside the free part of the screen, clear of the line
// at the bottom, the lens bar, and the phone's tabs; an anchor off the screen is shown as an arrow at the edge.

interface ISlot
{
  box: HTMLDivElement;
  rank: HTMLElement;
  who: HTMLElement;
  what: HTMLElement;
  where: HTMLElement;
  say: HTMLElement;
  arrow: HTMLDivElement;
  line: SVGLineElement;
  dot: SVGCircleElement;
  key: string;
  size: { w: number; h: number } | null;
}

const SVG = "http://www.w3.org/2000/svg";
const SLOTS = 3;
const Avoid = ["lens-bar", "design-lens", "dock-bottom", "mtabs", "mpeek"];

let layer: HTMLDivElement | null = null;
let svg: SVGSVGElement | null = null;
let slots: ISlot[] = [];
let safe: ISafeArea = { left: 0, top: 0, right: 0, bottom: 0 };
let safeFor = "";
let frames = 0;

function Build(): void
{
  layer = document.createElement("div");
  layer.id = "agent-pointers";
  svg = document.createElementNS(SVG, "svg");
  layer.appendChild(svg);
  for (let index = 0; index < SLOTS; index++)
  {
    const line = document.createElementNS(SVG, "line");
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("r", "3.5");
    svg.append(line, dot);
    const box = document.createElement("div");
    box.className = "agent-pointer";
    const head = document.createElement("div");
    head.className = "head";
    const rank = document.createElement("span");
    rank.className = "rank";
    const who = document.createElement("b");
    const what = document.createElement("span");
    const where = document.createElement("em");
    head.append(rank, who, what, where);
    const say = document.createElement("div");
    say.className = "say";
    box.append(head, say);
    const arrow = document.createElement("div");
    arrow.className = "agent-arrow";
    arrow.textContent = "➤";
    layer.append(box, arrow);
    slots.push({ box, rank, who, what, where, say, arrow, line, dot, key: "", size: null });
  }
  document.body.appendChild(layer);
}

function Visible(element: HTMLElement | null): DOMRect | null
{
  if (element === null || element.offsetHeight === 0)
  {
    return null;
  }
  const rect = element.getBoundingClientRect();
  return rect.height > 0 ? rect : null;
}

function SafeArea(width: number, height: number): ISafeArea
{
  const key = width + "x" + height + "|" + document.body.className;
  if (key === safeFor && frames % 20 !== 0)
  {
    return safe;
  }
  safeFor = key;
  const [left, right] = OpenSpan(width);
  let top = (Visible(document.getElementById("topbar"))?.bottom ?? 0) + 8;
  const hud = Visible(document.getElementById("agent-hud"));
  if (hud !== null && hud.top < height * 0.4)
  {
    top = Math.max(top, hud.bottom + 8);
  }
  let bottom = height - BottomReserve();
  for (const id of Avoid)
  {
    const rect = Visible(document.getElementById(id));
    if (rect !== null && rect.top > height * 0.4)
    {
      bottom = Math.min(bottom, rect.top - 8);
    }
  }
  if (IsPhone())
  {
    const rect = Visible(document.getElementById("design-list"));
    if (rect !== null && rect.top > height * 0.3)
    {
      bottom = Math.min(bottom, rect.top - 8);
    }
  }
  safe = { left: left + 8, right: right - 8, top, bottom: Math.max(top + 90, bottom) };
  if (safe.right - safe.left < 120)
  {
    safe = { left: 8, right: width - 8, top: safe.top, bottom: safe.bottom };
  }
  return safe;
}

function Describe(slot: ISlot, group: IPointerGroup, caption: string, rank: number): void
{
  const title = PointerTitle(S.agentWho, group, NowVerb(group.kind));
  const key = [rank, title.who, title.what, title.where, caption, S.agentNarrateLeft > 0 ? "n" : "", group.cursor ? "c" : ""].join("|");
  if (key === slot.key)
  {
    return;
  }
  slot.key = key;
  slot.size = null;
  slot.rank.textContent = String(rank);
  slot.rank.title = rank === 1 ? "now" : rank === 2 ? "previous" : rank + " places back";
  slot.who.textContent = title.who;
  slot.what.textContent = " · " + title.what;
  slot.where.textContent = title.where === "" ? "" : " in " + title.where;
  slot.say.textContent = caption;
  slot.say.hidden = caption === "";
  slot.box.classList.toggle("cursor", group.cursor);
  slot.box.classList.toggle("pinned", group.cursor && S.agentNarrateLeft > 0);
}

function HideFrom(firstIndex: number): void
{
  for (let index = firstIndex; index < slots.length; index++)
  {
    const slot = slots[index];
    slot.box.style.visibility = "hidden";
    slot.arrow.style.visibility = "hidden";
    slot.line.style.display = "none";
    slot.dot.style.display = "none";
    slot.key = "";
  }
}

export function PlaceAgentPointers(): void
{
  // Always asked, whatever the agent overlay is set to: AgentPointerGroups also applies the campus light,
  // and that light carries the set a tool drew on the map, which is the map's own highlight rather than the
  // agent's. With the overlay off it finds no pointers, so only the shown set is lit.
  const groups = AgentPointerGroups();
  if (layer === null)
  {
    if (groups.length === 0)
    {
      return;
    }
    Build();
  }
  frames++;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(width, height);
  const shown: { group: IPointerGroup; x: number; y: number; behind: boolean }[] = [];
  for (const group of groups)
  {
    const world = AgentAnchorWorld(group.anchor);
    if (world === null)
    {
      continue;
    }
    const projected = V3.Project(world, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    shown.push({ group, x: projected.x, y: projected.y, behind: projected.z < 0 || projected.z > 1 });
  }
  if (shown.length === 0)
  {
    HideFrom(0);
    return;
  }
  const area = SafeArea(width, height);
  const caption = AgentCaptionText();
  const inputs: ICalloutInput[] = [];
  for (const [index, entry] of shown.entries())
  {
    const slot = slots[index];
    Describe(slot, entry.group, entry.group.cursor ? caption : "", index + 1);
    slot.box.style.visibility = "hidden";
    if (slot.size === null)
    {
      slot.size = { w: slot.box.offsetWidth, h: slot.box.offsetHeight };
    }
    inputs.push({ id: String(index), x: entry.x, y: entry.y, behind: entry.behind, w: slot.size.w, h: slot.size.h });
  }
  const places = LayoutCallouts(inputs, area);
  for (const [index, place] of places.entries())
  {
    const slot = slots[index], entry = shown[index];
    const color = AGENT_COLORS[entry.group.kind] ?? AGENT_COLORS.read;
    const opacity = entry.group.cursor ? 1 : 0.35 + 0.65 * entry.group.weight;
    const size = slot.size as { w: number; h: number };
    slot.box.style.visibility = "";
    slot.box.style.opacity = opacity.toFixed(2);
    slot.box.style.borderColor = color;
    slot.who.style.color = color;
    slot.rank.style.background = color;
    slot.box.style.transform = "translate(" + place.x.toFixed(1) + "px," + place.y.toFixed(1) + "px)";
    if (place.onScreen)
    {
      // The leader leaves the callout from the point of its outline nearest the anchor.
      const anchorX = Math.max(place.x, Math.min(place.x + size.w, entry.x)), anchorY = Math.max(place.y, Math.min(place.y + size.h, entry.y));
      const same = Math.abs(anchorX - entry.x) < 1 && Math.abs(anchorY - entry.y) < 1;
      slot.line.style.display = same ? "none" : "";
      slot.line.setAttribute("x1", anchorX.toFixed(1));
      slot.line.setAttribute("y1", anchorY.toFixed(1));
      slot.line.setAttribute("x2", entry.x.toFixed(1));
      slot.line.setAttribute("y2", entry.y.toFixed(1));
      slot.line.setAttribute("stroke", color);
      slot.line.setAttribute("opacity", opacity.toFixed(2));
      slot.dot.style.display = "";
      slot.dot.setAttribute("cx", entry.x.toFixed(1));
      slot.dot.setAttribute("cy", entry.y.toFixed(1));
      slot.dot.setAttribute("fill", color);
      slot.dot.setAttribute("opacity", opacity.toFixed(2));
      slot.arrow.style.visibility = "hidden";
    }
    else
    {
      slot.line.style.display = "none";
      slot.dot.style.display = "none";
      const edge = place.edge;
      slot.arrow.style.visibility = edge === null ? "hidden" : "";
      if (edge !== null)
      {
        slot.arrow.style.color = color;
        slot.arrow.style.opacity = opacity.toFixed(2);
        slot.arrow.style.transform = "translate(" + edge.x.toFixed(1) + "px," + edge.y.toFixed(1) + "px) translate(-50%,-50%) rotate(" + edge.angle.toFixed(1) + "deg)";
      }
    }
  }
  HideFrom(shown.length);
}
