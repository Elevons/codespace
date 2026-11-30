import { S, scene, camera, render } from "./state.js";
import { select, selectFile, openBlockAt, toggleFileSelection } from "./panels.js";
import { setSpin } from "./controls.js";
import { Inputs, buzz, handPoint, type Press, type Source } from "./xrinput.js";
import { Panels, type Op, type SurfaceName } from "./xrpanels.js";
import { adoptPending, getPlacement, nearCity, placeFor, scaleLimits, setPlacement, showTip, startWorld, stopWorld, touchCity, type CityTouch, type Size } from "./xrworld.js";
import { type P3, aboutPoint, add, dragOne, dragTwo, normalize, scale, sub } from "./xrmath.js";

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

/* ---- grabbing: a pinch or grip closes on whatever the hand is at ---- */

interface Hold
{
  kind: Press;
  what: "city" | "panel";
  last: P3;
}

const holds = new Map<Source, Hold>();
let grab: { sources: Source[]; points: P3[]; start: ReturnType<typeof getPlacement> } | null = null;

// Reach, in metres, within which a closing hand takes hold of the codebase.
const REACH = 0.15;
// How far a fingertip may sit outside a box and still touch it, in metres.
const TOUCH = 0.004;
// How near a fingertip comes before the box it is over is named.
const NEAR = 0.03;

const inputs = new Inputs(press, release);
const panels = new Panels({ act, viewItems, helpText });

function regrab(): void
{
  const sources = [...holds].filter(([, h]) => h.what === "city").map(([s]) => s).slice(0, 2);
  const points = sources.map(handPoint);
  grab = sources.length > 0 && points.every((p) => p !== null) ? { sources, points: points as P3[], start: getPlacement() } : null;
}

function press(source: Source, kind: Press): void
{
  if (!inside || holds.has(source)) return;
  const at = handPoint(source);
  if (!at) return;
  // The panel wins when the hand is at it; otherwise the codebase, if the hand is in or beside it.
  const what = panels.holds(at) ? "panel" : nearCity(at, REACH) ? "city" : null;
  if (!what) return;
  holds.set(source, { kind, what, last: at });
  buzz(source);
  if (what === "city") regrab();
}

function release(source: Source, kind: Press): void
{
  const hold = holds.get(source);
  if (!hold || hold.kind !== kind) return;
  holds.delete(source);
  if (hold.what === "city") regrab();
}

/* ---- touching: a fingertip presses panels and chooses what it touches ---- */

interface Touch
{
  key: string | null;
  since: number;
  armed: boolean;
  panelDown: { surface: SurfaceName; u: number; v: number; lastV: number; dragged: boolean } | null;
}

const touches = new Map<Source, Touch>();

function choose(hit: CityTouch): void
{
  if (hit.kind === "floor") { openBlockAt(hit.index); panels.setTab("code"); }
  else
  {
    if (prefs.multi) toggleFileSelection(hit.node, hit.file);
    else selectFile(hit.node, hit.file);
    panels.setTab("map");
  }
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
  else if (id === "summon") panels.summon(head, look);
  else if (id === "smaller") panels.sizeFactor = Math.max(0.6, panels.sizeFactor - 0.15);
  else if (id === "larger") panels.sizeFactor = Math.min(1.8, panels.sizeFactor + 0.15);
  else if (id === "exit") void helper?.exitXRAsync();
}

function viewItems(): Op[]
{
  const conceptsOn = domButton("concept-zoom")?.getAttribute("aria-pressed") === "true";
  const colour = (domButton("colorby") as HTMLSelectElement | null)?.selectedOptions[0]?.text ?? "";
  const glowOn = domButton("glow")?.classList.contains("on") ?? false;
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
      { id: "summon", label: "Bring here", title: "Bring the panel within reach (Y)" },
      { id: "smaller", label: "Smaller" },
      { id: "larger", label: "Larger" },
      { id: "tips", label: "Names", on: prefs.tips, title: "Name the box a fingertip comes near" },
    ] },
    { kind: "head", text: "Session" },
    { kind: "row", items: [{ id: "exit", label: sessionMode === "immersive-ar" ? "Exit AR" : "Exit VR" }] },
  ];
}

function helpText(): string
{
  return [
    "Choose: touch a box with your fingertip, or with the tip of a controller. A chosen file opens into its blocks; touch a block to read its code on the Code tab. Take your finger out of the boxes before touching the next one.",
    "Names: bring a fingertip near a box to see what it is.",
    "Move the codebase: pinch, or hold the grip, in or beside it, and move your hand.",
    "Size and turn it: hold it with both hands, then pull apart, push together, or turn.",
    "Panel: press its buttons and rows with a fingertip; drag a finger up or down it to scroll. Pinch or grip the panel to carry it anywhere.",
    "Thumbsticks: the right one zooms and turns the codebase, the left one slides it; with the tip on the panel, they scroll it.",
    "Buttons: A recentres the codebase, B clears the choice, X hides the panel, Y brings it to you.",
  ].join("\n");
}

/* ---- each frame ---- */

const p3 = (v: BABYLON.Vector3): P3 => ({ x: v.x, y: v.y, z: v.z });
const dead = (value: number): number => Math.abs(value) < 0.18 ? 0 : value;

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
  if (!placed) { setPlacement(placeFor(prefs.size, head, look)); panels.summon(head, look); placed = true; }

  for (const source of inputs.sources.values())
  {
    if (source.side === "right" && source.tapped.has(4)) act("recentre");
    if (source.side === "right" && source.tapped.has(5)) act("clear");
    if (source.side === "left" && source.tapped.has(4)) panels.shown = !panels.shown;
    if (source.side === "left" && source.tapped.has(5)) panels.summon(head, look);
  }

  // A hand holding the panel carries it.
  for (const [source, hold] of holds)
  {
    const at = handPoint(source);
    if (!at) continue;
    if (hold.what === "panel") panels.moveBy(sub(at, hold.last), head);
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
      const onPanel = source.tip ? panels.touch(source.tip) : null;
      if (onPanel) { panels.scroll(onPanel.surface, onPanel.u, onPanel.v, y * dt * 900); continue; }
      const place = getPlacement();
      if (source.side === "left")
      {
        const forward = normalize({ x: look.x, y: 0, z: look.z }), right = { x: forward.z, y: 0, z: -forward.x };
        const width = 0.12 / limits.min * place.scale;
        const step = scale(add(scale(forward, -y), scale(right, x)), Math.max(0.4, width * 0.25) * dt);
        setPlacement({ ...place, position: sub(place.position, step) });
      }
      else setPlacement(aboutPoint(place, source.tip ?? place.position, Math.exp(-y * dt * 1.6), -x * dt * 1.6, limits.min, limits.max));
    }
  }

  panels.update(now, head, look);

  // Fingertips: on the panel they press, drag-scroll, and light what they are over; in the codebase they
  // choose what they touch, once each time they go in, and name what they come near.
  let panelHover: { surface: SurfaceName; u: number; v: number } | null = null;
  let near: CityTouch | null = null;
  for (const source of inputs.sources.values())
  {
    source.dot = source.isHand ? null : source.tip;
    const tip = source.tip;
    let touch = touches.get(source);
    if (!touch) { touch = { key: null, since: now, armed: true, panelDown: null }; touches.set(source, touch); }
    if (!tip || holds.has(source)) { touch.panelDown = null; continue; }

    const onPanel = panels.touch(tip);
    if (onPanel && onPanel.depth < 0.08)
    {
      panelHover ??= onPanel;
      const down = touch.panelDown;
      if (!down && onPanel.depth < 0.006)
      {
        touch.panelDown = { surface: onPanel.surface, u: onPanel.u, v: onPanel.v, lastV: onPanel.v, dragged: false };
        buzz(source);
      }
      else if (down && onPanel.surface === down.surface)
      {
        const pixels = panels.pixelHeight(down.surface);
        if (Math.abs(onPanel.v - down.v) * pixels > 12) down.dragged = true;
        if (down.dragged) panels.scroll(down.surface, onPanel.u, onPanel.v, -(onPanel.v - down.lastV) * pixels);
        down.lastV = onPanel.v;
        // Lifting off the face ends the press; a press that never slid clicks where it went in.
        if (onPanel.depth > 0.02)
        {
          if (!down.dragged) panels.press(down.surface, down.u, down.v);
          touch.panelDown = null;
        }
      }
      touch.key = null;
      touch.armed = true;
      continue;
    }
    if (touch.panelDown)
    {
      if (!touch.panelDown.dragged) panels.press(touch.panelDown.surface, touch.panelDown.u, touch.panelDown.v);
      touch.panelDown = null;
    }

    const hit = touchCity(tip, TOUCH);
    const key = hit ? `${hit.kind}:${hit.path ?? hit.index}` : null;
    if (key !== touch.key) { touch.key = key; touch.since = now; }
    if (!key) touch.armed = true;
    // A brief settle lets a fingertip pass through boxes on its way without choosing them.
    else if (hit && touch.armed && now - touch.since > 90) { choose(hit); buzz(source); touch.armed = false; }
    near ??= hit ?? touchCity(tip, NEAR);
  }
  for (const source of [...touches.keys()]) if (!inputs.sources.has(source.input)) touches.delete(source);

  panels.hover(panelHover);
  const hovered = near?.path ?? null;
  if (hovered !== S.hoveredPath) { S.hoveredPath = hovered; render(); }
  const tip = near ? tipFor(near) : null;
  showTip(prefs.tips && tip ? tip.title : null, tip?.detail ?? "", tip?.at ?? null, head);
  inputs.draw();
}

function tipFor(hit: CityTouch): { title: string; detail: string; at: P3 } | null
{
  if (!hit.path) return null;
  const name = hit.path.split("/").pop() ?? hit.path;
  const detail = [S.FILE_LAYERS.get(hit.path), S.FILE_SYSTEMS.get(hit.path)].filter(Boolean).join(" · ") || hit.path;
  return { title: name, detail, at: hit.top };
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
  panels.hint("Touch a box to choose it · pinch or grip to move things");
  syncButtons();
}

function end(): void
{
  if (!inside) return;
  inside = false;
  inputs.stop();
  panels.hideAll();
  holds.clear();
  touches.clear();
  grab = null;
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
