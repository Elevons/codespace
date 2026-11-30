import { S, scene, camera, render } from "./state.js";
import { select, selectFile, openBlockAt, toggleFileSelection } from "./panels.js";
import { setSpin } from "./controls.js";
import { Inputs, handPoint, type Press, type Source } from "./xrinput.js";
import { Panels, type Op, type SurfaceName } from "./xrpanels.js";
import { adoptPending, getPlacement, pickCity, placeFor, scaleLimits, setPlacement, showTip, startWorld, stopWorld, type CityHit, type Size } from "./xrworld.js";
import { type P3, aboutPoint, add, dot, dragOne, dragTwo, length, normalize, scale, sub } from "./xrmath.js";

type Mode = "immersive-vr" | "immersive-ar";

const vrButton = document.getElementById("vr") as HTMLButtonElement;
const arButton = document.getElementById("ar") as HTMLButtonElement;
let helper: BABYLON.WebXRExperienceHelper | null = null;
let inside = false;
let sessionMode: Mode = "immersive-vr";
let placed = false;
let lastFrame = 0;
let desktop: { alpha: number; beta: number; radius: number; target: BABYLON.Vector3; spin: boolean; clear: BABYLON.Color4; fog: number } | null = null;
const prefs = { size: "desk" as Size, multi: false, tips: true };

export function inXR(): boolean
{
  return inside;
}

/* ---- what a press is doing while it is held ---- */

interface Hold
{
  kind: Press;
  mode: "pending" | "grab" | "panel" | "bar";
  from: P3;
  last: P3;
  target: CityHit | null;
  panel: { surface: SurfaceName; u: number; v: number } | null;
  dragged: boolean;
  lastV: number;
}

const holds = new Map<Source, Hold>();
const pokes = new Map<Source, boolean>();
let grab: { sources: Source[]; points: P3[]; start: ReturnType<typeof getPlacement> } | null = null;
let primary: Source | null = null;
let menuHand: Source | null = null;
let menuShown = false;

const inputs = new Inputs(press, release);
const panels = new Panels({ act, viewItems, helpText });

function regrab(): void
{
  const sources = [...holds].filter(([, h]) => h.mode === "grab").map(([s]) => s).slice(0, 2);
  const points = sources.map(handPoint);
  grab = sources.length > 0 && points.every((p) => p !== null) ? { sources, points: points as P3[], start: getPlacement() } : null;
}

function nearest(source: Source): { panel: ReturnType<Panels["hitRay"]>; city: CityHit | null; panelFirst: boolean }
{
  if (!source.ray) return { panel: null, city: null, panelFirst: false };
  const panel = panels.hitRay(source.ray.origin, source.ray.direction);
  const city = pickCity(source.ray.origin, source.ray.direction);
  return { panel, city, panelFirst: !!panel && (!city || panel.t <= city.t) };
}

function press(source: Source, kind: Press): void
{
  if (!inside) return;
  const held = holds.get(source);
  if (held)
  {
    // A squeeze during a pinch or trigger turns it into a grab of the map.
    if (kind === "squeeze" && held.mode !== "grab") { held.mode = "grab"; held.kind = "squeeze"; regrab(); }
    return;
  }
  const at = handPoint(source) ?? { x: 0, y: 0, z: 0 };
  const hold: Hold = { kind, mode: "grab", from: at, last: at, target: null, panel: null, dragged: false, lastV: 0 };
  if (kind === "select")
  {
    primary = source;
    const hit = nearest(source);
    if (hit.panelFirst && hit.panel)
    {
      const p = hit.panel;
      hold.mode = p.surface === "bar" && !panels.onControl("bar", p.u, p.v) ? "bar" : "panel";
      hold.panel = { surface: p.surface, u: p.u, v: p.v };
      hold.lastV = p.v;
    }
    else
    {
      hold.mode = "pending";
      hold.target = hit.city;
    }
  }
  holds.set(source, hold);
  if (hold.mode === "grab") regrab();
}

function release(source: Source, kind: Press): void
{
  const hold = holds.get(source);
  if (!hold || hold.kind !== kind) return;
  holds.delete(source);
  if (hold.mode === "pending" && hold.target) tap(hold.target);
  else if (hold.mode === "panel" && hold.panel && !hold.dragged) panels.press(hold.panel.surface, hold.panel.u, hold.panel.v);
  else if (hold.mode === "grab") regrab();
}

function tap(hit: CityHit): void
{
  if (hit.kind === "floor") { openBlockAt(hit.index); panels.setTab("code"); }
  else if (hit.kind === "file")
  {
    if (prefs.multi) toggleFileSelection(hit.node, hit.file);
    else selectFile(hit.node, hit.file);
    panels.setTab("map");
  }
  else { select(hit.index); panels.setTab("map"); }
}

/* ---- the panel's own controls ---- */

function domButton(id: string): HTMLElement | null { return document.getElementById(id); }

function stepInput(el: HTMLInputElement | HTMLSelectElement): void
{
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function act(id: string): void
{
  const head = helper ? p3(helper.camera.globalPosition) : { x: 0, y: 1.6, z: 0 };
  const look = helper ? p3(helper.camera.getDirection(new BABYLON.Vector3(0, 0, 1))) : { x: 0, y: 0, z: 1 };
  if (id === "recentre") setPlacement(placeFor(prefs.size, head, look));
  else if (id.startsWith("size:")) { prefs.size = id.slice(5) as Size; setPlacement(placeFor(prefs.size, head, look)); }
  else if (id === "concepts") domButton("concept-zoom")?.click();
  else if (id === "colour")
  {
    const colour = domButton("colorby") as HTMLSelectElement | null;
    if (colour && colour.options.length > 0) { colour.selectedIndex = (colour.selectedIndex + 1) % colour.options.length; stepInput(colour); }
  }
  else if (id === "glow") domButton("glow")?.click();
  else if (id === "gap-" || id === "gap+")
  {
    const gap = domButton("spread") as HTMLInputElement | null;
    if (gap)
    {
      const next = parseFloat(gap.value) + (id === "gap+" ? 0.4 : -0.4);
      gap.value = String(Math.min(parseFloat(gap.max), Math.max(parseFloat(gap.min), next)));
      stepInput(gap);
    }
  }
  else if (id === "clear") select(-1);
  else if (id === "multi") prefs.multi = !prefs.multi;
  else if (id === "tips") prefs.tips = !prefs.tips;
  else if (id.startsWith("mode:")) panels.setMode(id.slice(5) as "hand" | "hud" | "pinned");
  else if (id === "smaller") panels.sizeFactor = Math.max(0.6, panels.sizeFactor - 0.15);
  else if (id === "larger") panels.sizeFactor = Math.min(1.8, panels.sizeFactor + 0.15);
  else if (id === "exit") void helper?.exitXRAsync();
}

function viewItems(): Op[]
{
  const conceptsOn = domButton("concept-zoom")?.getAttribute("aria-pressed") === "true";
  const colour = (domButton("colorby") as HTMLSelectElement | null)?.selectedOptions[0]?.text ?? "";
  const glowOn = domButton("glow")?.classList.contains("on") ?? false;
  const m = panels.mode;
  return [
    { kind: "head", text: "Place the codebase" },
    { kind: "row", items: [
      { id: "recentre", label: "Recentre", title: "Put the codebase back in front of you (A)" },
      { id: "size:desk", label: "Desk", on: prefs.size === "desk", title: "A model about a metre across" },
      { id: "size:room", label: "Room", on: prefs.size === "room", title: "Fills the room, on the floor" },
      { id: "size:walk", label: "Walk-in", on: prefs.size === "walk", title: "Large enough to walk through" },
    ] },
    { kind: "head", text: "Map" },
    { kind: "row", items: [
      { id: "concepts", label: conceptsOn ? "Concepts" : "City", on: conceptsOn, title: "Switch between the city and the concepts view" },
      { id: "colour", label: `Colour: ${colour}`, title: "Colour the files by the next scheme" },
      { id: "glow", label: "Glow", on: glowOn, title: "Bloom; turning it off is lighter on the headset" },
    ] },
    { kind: "row", items: [
      { id: "gap-", label: "Gap −", title: "Bring the layers closer" },
      { id: "gap+", label: "Gap +", title: "Spread the layers apart" },
      { id: "clear", label: "Clear", title: "Clear the choice (B)" },
      { id: "multi", label: "Multi", on: prefs.multi, title: "Choosing a file adds it to the selection, or takes it out" },
    ] },
    { kind: "head", text: "Panel" },
    { kind: "row", items: [
      { id: "mode:hand", label: "On hand", on: m === "hand", title: "On your left hand; turn the palm toward you" },
      { id: "mode:hud", label: "Head-up", on: m === "hud", title: "Floats ahead of you and follows your view" },
      { id: "mode:pinned", label: "Pinned", on: m === "pinned", title: "Stays where it is; drag its top bar to move it" },
    ] },
    { kind: "row", items: [
      { id: "smaller", label: "Smaller" },
      { id: "larger", label: "Larger" },
      { id: "tips", label: "Hover names", on: prefs.tips, title: "Name the file under the pointer" },
    ] },
    { kind: "head", text: "Session" },
    { kind: "row", items: [{ id: "exit", label: sessionMode === "immersive-ar" ? "Exit AR" : "Exit VR" }] },
  ];
}

function helpText(): string
{
  return [
    "Choose: point at a box and pinch, or pull the trigger. Its details open on the Map tab; a chosen file opens into its blocks, and choosing a block shows its code on the Code tab.",
    "Move the map: pinch and drag empty space, or hold the grip button.",
    "Size and turn it: hold it with both hands, then pull apart, push together, or turn.",
    "Thumbsticks: the right one zooms and turns, the left one slides the map; pointed at a panel, either scrolls it.",
    "Panel: with hands, turn your left palm toward you; poke it with your right index finger, or point and pinch. With controllers it rides on the left controller.",
    "Drag the panel's top bar to pin it anywhere.",
    "Buttons: A recentres, B clears the choice, X hides the panel, Y moves it between your hand, ahead of you, and pinned.",
  ].join("\n");
}

/* ---- each frame ---- */

const p3 = (v: BABYLON.Vector3): P3 => ({ x: v.x, y: v.y, z: v.z });
const dead = (value: number): number => Math.abs(value) < 0.18 ? 0 : value;

// Where the on-hand panel sits this frame, or null when the hand that holds it is not shown.
function menuAnchor(head: P3, look: P3): P3 | null
{
  menuHand = null;
  if (panels.mode !== "hand") return null;
  const left = [...inputs.sources.values()].find((s) => s.side === "left");
  if (!left)
  {
    // With no left hand or controller there is nothing to hold it, so it floats low ahead instead.
    const flat = normalize({ x: look.x, y: 0, z: look.z });
    menuShown = true;
    return add(head, add(scale(flat, 0.55), { x: 0, y: -0.3, z: 0 }));
  }
  menuHand = left;
  if (left.isHand)
  {
    if (!left.palm) { menuShown = false; return null; }
    const toward = dot(left.palm.normal, normalize(sub(head, left.palm.centre)));
    menuShown = toward > (menuShown ? 0.3 : 0.55);
    return menuShown ? add(left.palm.centre, add(scale(left.palm.normal, 0.05), { x: 0, y: 0.02, z: 0 })) : null;
  }
  if (!left.grip) { menuShown = false; return null; }
  menuShown = true;
  return add(left.grip.point, { x: 0, y: 0.07, z: 0 });
}

function frame(): void
{
  if (!inside || !helper) return;
  const xrFrame = helper.sessionManager.currentFrame;
  if (!xrFrame) return;
  const now = performance.now();
  const dt = Math.min(0.05, lastFrame ? (now - lastFrame) / 1000 : 0.016);
  lastFrame = now;

  adoptPending();
  inputs.update(xrFrame, helper.sessionManager.referenceSpace);
  const head = p3(helper.camera.globalPosition);
  const look = p3(helper.camera.getDirection(new BABYLON.Vector3(0, 0, 1)));
  if (!placed) { setPlacement(placeFor(prefs.size, head, look)); placed = true; }

  for (const source of inputs.sources.values())
  {
    if (source.side === "right" && source.tapped.has(4)) act("recentre");
    if (source.side === "right" && source.tapped.has(5)) act("clear");
    if (source.side === "left" && source.tapped.has(4)) panels.shown = !panels.shown;
    if (source.side === "left" && source.tapped.has(5)) panels.setMode(panels.mode === "hand" ? "hud" : panels.mode === "hud" ? "pinned" : "hand");
  }

  // Held presses: a pinch on empty space that moves becomes a grab; a press on a panel that moves scrolls it.
  for (const [source, hold] of holds)
  {
    const at = handPoint(source);
    if (!at) continue;
    if (hold.mode === "pending" && length(sub(at, hold.from)) > 0.025) { hold.mode = "grab"; regrab(); }
    else if (hold.mode === "panel" && hold.panel && source.ray)
    {
      const hit = panels.hitRay(source.ray.origin, source.ray.direction);
      if (hit && hit.surface === hold.panel.surface)
      {
        const pixels = panels.pixelHeight(hit.surface);
        if (Math.abs(hit.v - hold.panel.v) * pixels > 12) hold.dragged = true;
        if (hold.dragged) panels.scroll(hit.surface, hit.u, hit.v, -(hit.v - hold.lastV) * pixels);
        hold.lastV = hit.v;
      }
    }
    else if (hold.mode === "bar") panels.dragBy(sub(at, hold.last), head);
    hold.last = at;
  }

  const limits = scaleLimits();
  if (grab)
  {
    const points = grab.sources.map(handPoint);
    if (points.every((p) => p !== null))
    {
      const now0 = points as P3[];
      setPlacement(grab.points.length === 1
        ? dragOne(grab.start, grab.points[0], now0[0])
        : dragTwo(grab.start, grab.points[0], grab.points[1], now0[0], now0[1], limits.min, limits.max));
    }
  }
  else
  {
    for (const source of inputs.sources.values())
    {
      const x = dead(source.stick.x), y = dead(source.stick.y);
      if (!x && !y) continue;
      const hit = nearest(source);
      if (hit.panelFirst && hit.panel) { panels.scroll(hit.panel.surface, hit.panel.u, hit.panel.v, y * dt * 900); continue; }
      const place = getPlacement();
      if (source.side === "left")
      {
        const forward = normalize({ x: look.x, y: 0, z: look.z }), right = { x: forward.z, y: 0, z: -forward.x };
        const width = 0.12 / limits.min * place.scale;
        const step = scale(add(scale(forward, -y), scale(right, x)), Math.max(0.4, width * 0.25) * dt);
        setPlacement({ ...place, position: sub(place.position, step) });
      }
      else
      {
        const pivot = hit.city?.point ?? place.position;
        setPlacement(aboutPoint(place, pivot, Math.exp(-y * dt * 1.6), -x * dt * 1.6, limits.min, limits.max));
      }
    }
  }

  panels.update(now, dt, head, look, menuAnchor(head, look));

  // A fingertip at a panel presses it like a button.
  let pokeHover: { surface: SurfaceName; u: number; v: number } | null = null;
  const poking = new Set<Source>();
  for (const source of inputs.sources.values())
  {
    if (!source.isHand || !source.indexTip || (source === menuHand && menuShown)) { pokes.delete(source); continue; }
    const touch = panels.touch(source.indexTip);
    let down = pokes.get(source) ?? false;
    if (touch && touch.depth < 0.07)
    {
      poking.add(source);
      pokeHover = touch;
      if (!down && touch.depth < 0.006) { down = true; panels.press(touch.surface, touch.u, touch.v); }
      else if (down && touch.depth > 0.02) down = false;
    }
    else down = false;
    pokes.set(source, down);
  }

  // Each ray stops at what it meets; the main hand's names what it points at.
  if (!primary || !inputs.sources.has(primary.input))
    primary = [...inputs.sources.values()].find((s) => s.side === "right") ?? inputs.sources.values().next().value ?? null;
  let hovered: string | null = null;
  let panelHover: { surface: SurfaceName; u: number; v: number } | null = null;
  let tip: { title: string; detail: string; at: P3 } | null = null;
  for (const source of inputs.sources.values())
  {
    source.laser = 0;
    source.dot = null;
    source.lit = false;
    if (!source.ray || poking.has(source) || (source === menuHand && menuShown && source.isHand)) continue;
    const hit = nearest(source);
    if (hit.panelFirst && hit.panel)
    {
      source.laser = hit.panel.t;
      source.dot = add(source.ray.origin, scale(source.ray.direction, hit.panel.t));
      source.lit = panels.onControl(hit.panel.surface, hit.panel.u, hit.panel.v);
      if (source === primary) panelHover = hit.panel;
    }
    else if (hit.city)
    {
      source.laser = hit.city.t;
      source.dot = hit.city.point;
      source.lit = hit.city.kind !== "folder";
      if (source === primary)
      {
        if (hit.city.path) hovered = hit.city.path;
        tip = tipFor(hit.city);
      }
    }
    else source.laser = source.isHand ? 0.5 : 3;
  }
  panels.hover(pokeHover ?? panelHover);
  if (hovered !== S.hoveredPath) { S.hoveredPath = hovered; render(); }
  showTip(prefs.tips && tip ? tip.title : null, tip?.detail ?? "", tip?.at ?? null, head);
  inputs.draw();
}

function tipFor(hit: CityHit): { title: string; detail: string; at: P3 } | null
{
  if (hit.path)
  {
    const name = hit.path.split("/").pop() ?? hit.path;
    const detail = [S.FILE_LAYERS.get(hit.path), S.FILE_SYSTEMS.get(hit.path)].filter(Boolean).join(" · ") || hit.path;
    return { title: name, detail, at: hit.point };
  }
  if (hit.kind === "folder")
  {
    const node = S.NODES[hit.index];
    return node ? { title: `${node.id || "/"}`, detail: `${node.files.length} files`, at: hit.point } : null;
  }
  return null;
}

/* ---- entering and leaving ---- */

// The page's own animation frames can stop while a headset session runs; its panels still need them.
let pageFrames: { raf: typeof window.requestAnimationFrame; cancel: typeof window.cancelAnimationFrame } | null = null;

function keepPageFrames(on: boolean): void
{
  if (on && !pageFrames)
  {
    pageFrames = { raf: window.requestAnimationFrame, cancel: window.cancelAnimationFrame };
    window.requestAnimationFrame = (callback: FrameRequestCallback): number => window.setTimeout(() => callback(performance.now()), 16);
    window.cancelAnimationFrame = (handle: number): void => window.clearTimeout(handle);
  }
  else if (!on && pageFrames)
  {
    window.requestAnimationFrame = pageFrames.raf;
    window.cancelAnimationFrame = pageFrames.cancel;
    pageFrames = null;
  }
}

function begin(): void
{
  if (inside || !helper) return;
  inside = true;
  placed = false;
  lastFrame = 0;
  desktop = {
    alpha: camera.alpha, beta: camera.beta, radius: camera.radius, target: camera.target.clone(),
    spin: S.autoSpin, clear: scene.clearColor, fog: scene.fogDensity,
  };
  setSpin(false);
  if (sessionMode === "immersive-ar")
  {
    scene.clearColor = new BABYLON.Color4(0, 0, 0, 0);
    scene.fogDensity = 0;
  }
  keepPageFrames(true);
  startWorld();
  inputs.start(helper.sessionManager.session);
  panels.hint("Point at a box and pinch, or pull the trigger");
  syncButtons();
}

function end(): void
{
  if (!inside) return;
  inside = false;
  inputs.stop();
  panels.hideAll();
  holds.clear();
  pokes.clear();
  grab = null;
  primary = null;
  showTip(null, "", null, { x: 0, y: 0, z: 0 });
  stopWorld();
  keepPageFrames(false);
  if (desktop)
  {
    camera.alpha = desktop.alpha;
    camera.beta = desktop.beta;
    camera.radius = desktop.radius;
    camera.target.copyFrom(desktop.target);
    scene.clearColor = desktop.clear;
    scene.fogDensity = desktop.fog;
    setSpin(desktop.spin);
    desktop = null;
  }
  S.hoveredPath = null;
  render();
  syncButtons();
}

function syncButtons(): void
{
  vrButton.textContent = inside && sessionMode === "immersive-vr" ? "Exit VR" : "Enter VR";
  arButton.textContent = inside && sessionMode === "immersive-ar" ? "Exit AR" : "Enter AR";
  vrButton.classList.toggle("on", inside && sessionMode === "immersive-vr");
  arButton.classList.toggle("on", inside && sessionMode === "immersive-ar");
}

async function toggle(mode: Mode, button: HTMLButtonElement): Promise<void>
{
  if (!helper) return;
  button.disabled = true;
  try
  {
    if (inside) await helper.exitXRAsync();
    else
    {
      sessionMode = mode;
      await helper.enterXRAsync(mode, "local-floor", undefined, { optionalFeatures: ["hand-tracking"] });
    }
  }
  catch (error)
  {
    console.error(`Could not start ${mode}`, error);
    button.title = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
  }
  finally
  {
    button.disabled = false;
  }
}

// Built as soon as the browser says it can run a headset session, so a press enters at once,
// while the press still counts as the user's own gesture.
async function prepare(): Promise<void>
{
  const xr = navigator.xr;
  if (!xr) return;
  const [vr, ar] = await Promise.all([
    xr.isSessionSupported("immersive-vr").catch(() => false),
    xr.isSessionSupported("immersive-ar").catch(() => false),
  ]);
  if (!vr && !ar) return;
  helper = await BABYLON.WebXRExperienceHelper.CreateAsync(scene);
  helper.onStateChangedObservable.add((state) =>
  {
    if (state === BABYLON.WebXRState.IN_XR) begin();
    else if (state === BABYLON.WebXRState.NOT_IN_XR) end();
  });
  vrButton.hidden = !vr;
  arButton.hidden = !ar;
}

scene.onBeforeRenderObservable.add(frame);
vrButton.addEventListener("click", () => { void toggle("immersive-vr", vrButton); });
arButton.addEventListener("click", () => { void toggle("immersive-ar", arButton); });
prepare().catch((error) => console.warn("VR is not available here", error));
