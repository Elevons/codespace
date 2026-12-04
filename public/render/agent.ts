import { S, inScene, render } from "../core/state.js";
import { ActivityFade, TouchesFiles, type ActivityKind, type IActivity } from "../data/activity.js";
import { baseName, groupPointers, resolveAnchor, verbOf, type IAnchor, type IDrawn, type IPointerGroup } from "../core/pointers.js";
import { followStep, isPaused, newFollow, type IFollowGoal, type IFollowState, type FollowEvent } from "../core/follow.js";
import { subsystemOfPath } from "../core/subsystems.js";

// What an agent is doing, drawn on the map: the files it touched stay lit and fade (applyHighlight reads
// agentLight), the newest one is the cursor, pointers (render/pointers.ts) say what it is doing to the files
// or buildings that stand for them, and a line at the bottom says it in words. The server streams the
// activities (view.ts hands them to noteActivity); the render loop decays them (tickAgent), the same way an
// edit's flash decays. With Follow on, the view also drills to where the agent works, on this page only.

const STORE_KEY = "codespace.agent-on";
const FOLLOW_KEY = "codespace.agent-follow";
const RECENT_MAX = 30;

/** What the design view lends the agent: what it draws, where things stand, and how to open them. */
export interface IAgentHost
{
  drawn(): IDrawn;
  /** Where an anchor stands in the world this frame, or null when it is not on show. */
  world(anchor: IAnchor): BABYLON.Vector3 | null;
  /** The operation or subsystem the file belongs to, as the follower would open it. */
  goalOf(path: string): IFollowGoal | null;
  open(goal: IFollowGoal): void;
  /** The names of what the pointers sit on, for the design to glow them. */
  light(groups: readonly IPointerGroup[]): void;
}

let host: IAgentHost | null = null;

export function registerAgentHost(next: IAgentHost): void
{
  host = next;
}
// How long a pinned sentence wins over what the agent said, and how long the line stays after its turn ends.
const NARRATE_SECONDS = 6, END_SECONDS = 4;
// Dimmer for a search, which touches many files and says little about any.
const KIND_WEIGHT: Partial<Record<ActivityKind, number>> = { search: 0.55 };
const KIND_RANK: Partial<Record<ActivityKind, number>> = { search: 1, run: 2, read: 3, narrate: 3, edit: 4 };

export const AGENT_COLORS: Record<string, string> = { read: "#4ad8ff", narrate: "#4ad8ff", search: "#7fb6d9", run: "#a4b6ff", edit: "#ffb02e" };

try { S.agentOn = localStorage.getItem(STORE_KEY) !== "0"; } catch { S.agentOn = true; }
try { S.agentFollow = localStorage.getItem(FOLLOW_KEY) !== "0"; } catch { S.agentFollow = true; }

let recent: { path: string; kind: ActivityKind }[] = [];
let follow: IFollowState = newFollow();
const clock = (): number => performance.now();

const cityDrawn: IDrawn = {
  campus: false,
  operation: null,
  subsystem: null,
  fileBox: (path) => S.fileRecords.has(path) && inScene(path),
  headerOf: () => null,
  operationsNaming: () => [],
  hasTray: () => false,
  subsystemOf: () => null,
  shown: inScene,
};

function drawnNow(): IDrawn
{
  return S.designZoom && host !== null ? host.drawn() : cityDrawn;
}

export function agentWhere(path: string): string
{
  const goal = S.designZoom && host !== null ? host.goalOf(path) : null;
  if (goal !== null) return goal.name;
  return subsystemOfPath(S.SUBSYSTEM_DEFS, path) ?? "";
}

function feed(event: FollowEvent): void
{
  const held = S.selectedFile >= 0;
  const next = followStep(follow, event, { held });
  follow = next.state;
  if (next.open !== null && host !== null && S.designZoom && S.agentFollow) host.open(next.open);
}

export function setAgentFollow(on: boolean): void
{
  S.agentFollow = on;
  try { localStorage.setItem(FOLLOW_KEY, on ? "1" : "0"); } catch { /* a private window keeps the choice for this page only */ }
  follow = { ...follow, pausedUntil: 0, opened: null };
  window.dispatchEvent(new Event("codespace:agent-toggle"));
  if (on) feed({ type: "tick", now: clock() });
  render();
}

export function resumeFollow(): void
{
  feed({ type: "resume", now: clock() });
  hudKey = "";
  render();
}

export function followPaused(): boolean
{
  return S.agentFollow && S.agentOn && S.designZoom && isPaused(follow, clock());
}

// Anything the person does on the map is theirs to finish, so follow rests for twenty seconds.
const MAP_INPUT = "#scene, #design-labels, #projection-labels, #labels, #outliner-tree, #outliner-head, #design-list, #lens-bar, #design-lens, #crumbs, #design-crumbs, #dock-right-tabs";
function mapInput(event: Event): void
{
  if (!S.agentFollow || !S.agentOn) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (event.type === "keydown")
  {
    if (target.closest("input, textarea, select, #chat-panel") !== null) return;
  }
  else if (target.closest(MAP_INPUT) === null) return;
  feed({ type: "input", now: clock() });
  hudKey = "";
}
for (const type of ["pointerdown", "wheel", "keydown"]) document.addEventListener(type, mapInput, { capture: true, passive: true });

let hud: HTMLDivElement | null = null;
let hudKey = "";

export function setAgentOn(on: boolean): void
{
  S.agentOn = on;
  try { localStorage.setItem(STORE_KEY, on ? "1" : "0"); } catch { /* a private window keeps the choice for this page only */ }
  if (!on) forgetAgent();
  window.dispatchEvent(new Event("codespace:agent-toggle"));
  render();
}

function forgetAgent(): void
{
  recent = [];
  host?.light([]);
  S.agentTrail.clear();
  S.agentCursor = null;
  S.agentWhat = "";
  S.agentSay = "";
  S.agentNarrate = "";
  S.agentNarrateLeft = 0;
  S.agentEnded = false;
}

function verbFor(a: IActivity): string
{
  const last = a.paths.length > 0 ? a.paths[a.paths.length - 1] : "";
  const first = a.paths.length > 0 ? a.paths[0] : "";
  const at = (path: string, extra = ""): string =>
  {
    const where = agentWhere(path);
    return baseName(path) + extra + (where !== "" ? " in " + where : "");
  };
  if (a.kind === "read") return last !== "" ? "reading " + at(last) : "reading";
  if (a.kind === "edit") return last !== "" ? "editing " + at(last) : "editing";
  if (a.kind === "search")
    return "searching" + (a.text !== "" ? " for " + a.text : "") + (first !== "" ? " \u2192 " + at(first, a.paths.length > 1 ? " +" + (a.paths.length - 1) : "") : "");
  if (a.kind === "run") return last !== "" ? verbOf("run") + " " + at(last) : "running" + (a.text !== "" ? " " + a.text : "");
  return "";
}

export function noteActivity(a: IActivity): void
{
  if (!S.agentOn) return;
  if (S.agentEnded && a.kind !== "end") forgetAgent();
  S.agentIdle = 0;
  S.agentWho = a.agent;
  if (a.kind === "end")
  {
    S.agentEnded = true;
    S.agentWhat = "finished";
    S.agentNarrateLeft = 0;
  }
  else if (a.kind === "say") S.agentSay = a.text;
  else if (a.kind === "narrate")
  {
    S.agentNarrate = a.text;
    S.agentNarrateLeft = NARRATE_SECONDS;
  }
  if (TouchesFiles(a.kind) || a.kind === "narrate")
  {
    const kind = a.kind === "narrate" ? "read" : a.kind;
    const weight = KIND_WEIGHT[kind] ?? 1;
    for (const path of a.paths)
    {
      recent = recent.filter((one) => one.path !== path);
      const old = S.agentTrail.get(path);
      const keep = old !== undefined && old.weight > 0.3 && (KIND_RANK[old.kind] ?? 0) > (KIND_RANK[kind] ?? 0);
      S.agentTrail.set(path, { weight, kind: keep ? old.kind : kind });
    }
    // The first file a search found is its cursor; a read or an edit moves it to the file it names.
    if (a.paths.length > 0)
    {
      S.agentCursor = a.kind === "search" ? a.paths[0] : a.paths[a.paths.length - 1];
      // Newest first, with a search's first file the newest.
      for (const path of a.kind === "search" ? [...a.paths].reverse() : a.paths) recent.unshift({ path, kind });
      if (recent.length > RECENT_MAX) recent.length = RECENT_MAX;
      if (a.kind !== "narrate" && S.agentFollow && host !== null && S.designZoom)
        feed({ type: "touch", goal: host.goalOf(S.agentCursor), edit: a.kind === "edit", now: clock() });
    }
    if (a.kind !== "narrate") S.agentWhat = verbFor(a) || S.agentWhat;
  }
  if (a.kind === "end") feed({ type: "end" });
  render();
}

export function agentLight(path: string): { weight: number; hex: string; cursor: boolean } | null
{
  if (!S.agentOn) return null;
  const entry = S.agentTrail.get(path);
  if (entry === undefined || entry.weight <= 0) return null;
  const cursor = path === S.agentCursor;
  return { weight: cursor ? 0.5 + 0.5 * entry.weight : entry.weight * 0.85, hex: AGENT_COLORS[entry.kind] ?? AGENT_COLORS.read, cursor };
}

export function agentLit(): boolean
{
  return S.agentOn && S.agentTrail.size > 0;
}

export function agentCaptionText(): string
{
  return S.agentNarrateLeft > 0 && S.agentNarrate !== "" ? S.agentNarrate : S.agentSay;
}

export function agentVisible(): boolean
{
  if (!S.agentOn || S.agentWhat === "") return false;
  return S.agentEnded ? S.agentIdle <= END_SECONDS : S.agentIdle <= ActivityFade;
}

export function tickAgent(seconds: number): boolean
{
  if (!S.agentOn) return false;
  const lit = S.agentTrail.size > 0;
  S.agentIdle += seconds;
  if (S.agentFollow && host !== null && S.designZoom && S.agentTrail.size > 0) feed({ type: "tick", now: clock() });
  if (S.agentNarrateLeft > 0) S.agentNarrateLeft = Math.max(0, S.agentNarrateLeft - seconds);
  for (const [path, entry] of S.agentTrail)
  {
    entry.weight -= seconds / ActivityFade;
    if (entry.weight <= 0)
    {
      S.agentTrail.delete(path);
      if (path === S.agentCursor) S.agentCursor = null;
    }
  }
  if (recent.length > 0 && S.agentTrail.size < recent.length) recent = recent.filter((one) => S.agentTrail.has(one.path));
  const visible = agentVisible();
  if (!visible && S.agentWhat !== "") { S.agentWhat = ""; S.agentSay = ""; S.agentNarrate = ""; S.agentEnded = false; }
  syncHud(visible);
  return lit || S.agentTrail.size > 0;
}

function syncHud(visible: boolean): void
{
  if (hud === null)
  {
    if (!visible) return;
    hud = document.createElement("div");
    hud.id = "agent-hud";
    hud.hidden = true;
    document.body.appendChild(hud);
  }
  const caption = agentCaptionText();
  const paused = visible && followPaused();
  const key = visible ? S.agentWho + "|" + S.agentWhat + "|" + caption + "|" + (S.agentNarrateLeft > 0 ? "n" : "") + (paused ? "|p" : "") : "";
  if (key === hudKey) return;
  hudKey = key;
  hud.hidden = !visible;
  if (!visible) return;
  hud.textContent = "";
  const who = document.createElement("b");
  who.textContent = S.agentWho;
  hud.append(who, document.createTextNode(" · " + S.agentWhat));
  if (caption !== "")
  {
    const say = document.createElement("span");
    say.textContent = " — " + caption;
    hud.appendChild(say);
  }
  hud.classList.toggle("pinned", S.agentNarrateLeft > 0);
  if (paused)
  {
    const resume = document.createElement("button");
    resume.type = "button";
    resume.className = "resume";
    resume.textContent = "Follow paused \u00b7 resume";
    resume.addEventListener("click", resumeFollow);
    hud.appendChild(resume);
  }
}

/** The pointers to draw this frame: the cursor's, and the two latest other places the agent worked. */
export function agentPointerGroups(): IPointerGroup[]
{
  if (!agentVisible() || recent.length === 0) { host?.light([]); return []; }
  const drawn = drawnNow();
  const cache = new Map<string, IAnchor | null>();
  const groups = groupPointers(
    recent.map((one) => ({ path: one.path, kind: one.kind, weight: S.agentTrail.get(one.path)?.weight ?? 0 })),
    S.agentCursor,
    (path) =>
    {
      if (!cache.has(path)) cache.set(path, resolveAnchor(path, drawn));
      return cache.get(path) ?? null;
    },
  );
  if (S.designZoom) host?.light(groups);
  return groups;
}

/** Where the anchor stands in the world, for the pointer's leader line. */
export function agentAnchorWorld(anchor: IAnchor): BABYLON.Vector3 | null
{
  if (anchor.kind === "file")
  {
    const rec = S.fileRecords.get(anchor.name);
    return rec === undefined ? null : new BABYLON.Vector3(rec.shape.position.x, rec.shape.position.y + rec.shape.scaling.y / 2 + 0.05, rec.shape.position.z);
  }
  return S.designZoom && host !== null ? host.world(anchor) : null;
}
