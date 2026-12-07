import { Chosen, S, InScene, Render, IsDesign } from "../core/state.js";
import { ActivityFade, ActivityVerbs, TouchesFiles, type ActivityKind, type IActivity } from "../data/activity.js";
import { BaseName, GroupPointers, ResolveAnchor, type IAnchor, type IDrawn, type IPointerGroup } from "../core/pointers.js";
import { FollowStep, IsPaused, NewFollow, type IFollowGoal, type IFollowState, type FollowEvent } from "../core/follow.js";
import { SubsystemOfPath } from "../core/subsystems.js";

// What an agent is doing, drawn on the map: the files it touched stay lit and fade (applyHighlight reads
// AgentLight), the newest one is the cursor, pointers (render/pointers.ts) say what it is doing to the files
// or buildings that stand for them, and a line at the bottom says it in words. The server streams the
// activities (view.ts hands them to NoteActivity); the render loop decays them (TickAgent), the same way an
// edit's flash decays. With Follow on, the view also drills to where the agent works, on this page only.

const STORE_KEY = "codespace.agent-on";
const FOLLOW_KEY = "codespace.agent-follow";
const RECENT_MAX = 30;

interface IAgentHost
{
  drawn(): IDrawn;
  world(anchor: IAnchor): BABYLON.Vector3 | null;
  goalOf(path: string): IFollowGoal | null;
  open(goal: IFollowGoal): void;
  openShown(paths: readonly string[]): string | null | undefined;
  light(groups: readonly IPointerGroup[]): void;
}

interface IRecentTouch
{
  path: string;
  kind: ActivityKind;
}

interface IAgentLight
{
  weight: number;
  hex: string;
  cursor: boolean;
}

let host: IAgentHost | null = null;

export function RegisterAgentHost(next: IAgentHost): void
{
  host = next;
}
// How long a pinned sentence wins over what the agent said, and how long the line stays after its turn ends.
const NARRATE_SECONDS = 6, END_SECONDS = 4;
// Dimmer for a search, which touches many files and says little about any.
const KIND_WEIGHT: Partial<Record<ActivityKind, number>> = { search: 0.55 };
const KIND_RANK: Partial<Record<ActivityKind, number>> = { search: 1, run: 2, read: 3, edit: 4 };

export const AGENT_COLORS: Record<string, string> = { read: "#4ad8ff", search: "#7fb6d9", run: "#a4b6ff", edit: "#ffb02e" };
// The colour the campus lights a file the map is asked to show under: the route's own first hue, so a
// shown set reads the same on the campus lenses as it does on the city's file boxes.
export const SHOWN_COLOR = "#79c0ff";

try { S.agentOn = localStorage.getItem(STORE_KEY) !== "0"; } catch { S.agentOn = true; }
try { S.agentFollow = localStorage.getItem(FOLLOW_KEY) !== "0"; } catch { S.agentFollow = true; }

let recent: IRecentTouch[] = [];
let follow: IFollowState = NewFollow();
const Clock = (): number => performance.now();

export const cityDrawn: IDrawn = {
  campus: false,
  operation: null,
  subsystem: null,
  fileBox: (path) => S.fileRecords.has(path) && InScene(path),
  folderBox: (folder) => S.NODES.some((node) => node.id === folder && node.hidden !== true && node.cx !== undefined),
  headerOfFolder: () => null,
  headerOf: () => null,
  operationsNaming: () => [],
  hasTray: () => false,
  subsystemOf: () => null,
  shown: InScene,
};

function DrawnNow(): IDrawn
{
  return IsDesign() && host !== null ? host.drawn() : cityDrawn;
}

function AgentWhere(path: string): string
{
  const goal = IsDesign() && host !== null ? host.goalOf(path) : null;
  if (goal !== null)
  {
    return goal.name;
  }
  return SubsystemOfPath(S.SUBSYSTEM_DEFS, path.replace(/\/+$/, "")) ?? "";
}

function Feed(event: FollowEvent): void
{
  const held = Chosen.file >= 0;
  const next = FollowStep(follow, event, { held });
  follow = next.state;
  if (next.open !== null && host !== null && IsDesign() && S.agentFollow)
  {
    host.open(next.open);
  }
}

// A show is deliberate: the host opens the operation holding the shown files (or the root when none does),
// and follow is told so it neither pauses the open nor drills elsewhere at once. False means nothing was
// opened and the caller frames the files itself.
export function OpenForShown(paths: readonly string[]): boolean
{
  if (host === null || !IsDesign())
  {
    return false;
  }
  const opened = host.openShown(paths);
  if (opened === undefined)
  {
    return false;
  }
  const key = opened === null ? follow.key : "operation:" + opened;
  follow = { ...follow, key, goal: opened === null ? follow.goal : { kind: "operation", name: opened }, opened: key, pausedUntil: 0 };
  return true;
}

export function SetAgentFollow(on: boolean): void
{
  S.agentFollow = on;
  try { localStorage.setItem(FOLLOW_KEY, on ? "1" : "0"); } catch { /* a private window keeps the choice for this page only */ }
  follow = { ...follow, pausedUntil: 0, opened: null };
  if (on)
  {
    Feed({ type: "tick", now: Clock() });
  }
  Render();
}

function ResumeFollow(): void
{
  Feed({ type: "resume", now: Clock() });
  hudKey = "";
  Render();
}

function FollowPaused(): boolean
{
  return S.agentFollow && S.agentOn && IsDesign() && IsPaused(follow, Clock());
}

// Anything the person does on the map is theirs to finish, so follow rests for twenty seconds.
const MAP_INPUT = "#scene, #design-labels, #projection-labels, #labels, #outliner-tree, #outliner-head, #design-list, #lens-bar, #design-lens, #crumbs, #design-crumbs, #dock-right-tabs";
function MapInput(event: Event): void
{
  if (!S.agentFollow || !S.agentOn)
  {
    return;
  }
  const target = event.target;
  if (!(target instanceof Element))
  {
    return;
  }
  if (event.type === "keydown")
  {
    if (target.closest("input, textarea, select, #chat-panel") !== null)
    {
      return;
    }
  }
  else if (target.closest(MAP_INPUT) === null)
  {
    return;
  }
  Feed({ type: "input", now: Clock() });
  hudKey = "";
}
// Wires the pointer, wheel, and key input the map reads. Called at boot, not at import, so the page
// is built before any of it runs.
export function RegisterAgentInput(): void
{
  for (const type of ["pointerdown", "wheel", "keydown"])
  {
    document.addEventListener(type, MapInput, { capture: true, passive: true });
  }
}

let hud: HTMLDivElement | null = null;
let hudKey = "";

export function SetAgentOn(on: boolean): void
{
  S.agentOn = on;
  try { localStorage.setItem(STORE_KEY, on ? "1" : "0"); } catch { /* a private window keeps the choice for this page only */ }
  if (!on)
  {
    ForgetAgent();
  }
  Render();
}

function ForgetAgent(): void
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

function VerbFor(activity: IActivity): string
{
  const lastPath = activity.paths.length > 0 ? activity.paths[activity.paths.length - 1] : "";
  const firstPath = activity.paths.length > 0 ? activity.paths[0] : "";
  const At = (path: string, extra = ""): string =>
  {
    const where = AgentWhere(path);
    return BaseName(path) + extra + (where !== "" ? " in " + where : "");
  };
  if (!TouchesFiles(activity.kind))
  {
    return "";
  }
  const now = ActivityVerbs[activity.kind].now;
  if (activity.kind === "read" || activity.kind === "edit")
  {
    return lastPath !== "" ? now + " " + At(lastPath) : now;
  }
  if (activity.kind === "search")
  {
    return now + (activity.text !== "" ? " for " + activity.text : "") + (firstPath !== "" ? " \u2192 " + At(firstPath, activity.paths.length > 1 ? " +" + (activity.paths.length - 1) : "") : "");
  }
  return lastPath !== "" ? now + " " + At(lastPath) : "running" + (activity.text !== "" ? " " + activity.text : "");
}

// Keeps the files an activity touched lit, newest first, and moves the cursor to the file it names.
function RecordActivityTouch(activity: IActivity): void
{
  const kind = activity.kind === "narrate" ? "read" : activity.kind;
  const weight = KIND_WEIGHT[kind] ?? 1;
  for (const path of activity.paths)
  {
    recent = recent.filter((item) => item.path !== path);
    const previousEntry = S.agentTrail.get(path);
    const keep = previousEntry !== undefined && previousEntry.weight > 0.3 && (KIND_RANK[previousEntry.kind] ?? 0) > (KIND_RANK[kind] ?? 0);
    S.agentTrail.set(path, { weight, kind: keep ? previousEntry.kind : kind });
  }
  // The first file a search found is its cursor; a read or an edit moves it to the file it names.
  if (activity.paths.length > 0)
  {
    S.agentCursor = activity.kind === "search" ? activity.paths[0] : activity.paths[activity.paths.length - 1];
    // Newest first, with a search's first file the newest.
    for (const path of activity.kind === "search" ? [...activity.paths].reverse() : activity.paths)
    {
      recent.unshift({ path, kind });
    }
    if (recent.length > RECENT_MAX)
    {
      recent.length = RECENT_MAX;
    }
    if (activity.kind !== "narrate" && S.agentFollow && host !== null && IsDesign())
    {
      Feed({ type: "touch", goal: host.goalOf(S.agentCursor), edit: activity.kind === "edit", now: Clock() });
    }
  }
  if (activity.kind !== "narrate")
  {
    S.agentWhat = VerbFor(activity) || S.agentWhat;
  }
}

export function NoteActivity(activity: IActivity): void
{
  if (!S.agentOn)
  {
    return;
  }
  if (S.agentEnded && activity.kind !== "end")
  {
    ForgetAgent();
  }
  S.agentIdle = 0;
  S.agentWho = activity.agent;
  if (activity.kind === "end")
  {
    S.agentEnded = true;
    S.agentWhat = "finished";
    S.agentNarrateLeft = 0;
    // The turn is over, so the files it lit come down at once instead of fading on for twenty seconds
    // and leaving the map dimmed on the last thing it touched.
    recent = [];
    S.agentTrail.clear();
    S.agentCursor = null;
    host?.light([]);
  }
  else if (activity.kind === "say")
  {
    S.agentSay = activity.text;
  }
  else if (activity.kind === "narrate")
  {
    S.agentNarrate = activity.text;
    S.agentNarrateLeft = NARRATE_SECONDS;
  }
  if (TouchesFiles(activity.kind) || activity.kind === "narrate")
  {
    RecordActivityTouch(activity);
  }
  if (activity.kind === "end")
  {
    Feed({ type: "end" });
  }
  Render();
}

export function AgentLight(path: string): IAgentLight | null
{
  if (!S.agentOn)
  {
    return null;
  }
  const entry = S.agentTrail.get(path);
  if (entry === undefined || entry.weight <= 0)
  {
    return null;
  }
  const cursor = path === S.agentCursor;
  return { weight: cursor ? 0.5 + 0.5 * entry.weight : entry.weight * 0.85, hex: AGENT_COLORS[entry.kind] ?? AGENT_COLORS.read, cursor };
}

export function AgentLit(): boolean
{
  return S.agentOn && S.agentTrail.size > 0;
}

export function AgentCaptionText(): string
{
  return S.agentNarrateLeft > 0 && S.agentNarrate !== "" ? S.agentNarrate : S.agentSay;
}

export function AgentVisible(): boolean
{
  if (!S.agentOn || S.agentWhat === "")
  {
    return false;
  }
  return S.agentEnded ? S.agentIdle <= END_SECONDS : S.agentIdle <= ActivityFade;
}

export function TickAgent(seconds: number): boolean
{
  if (!S.agentOn)
  {
    return false;
  }
  const lit = S.agentTrail.size > 0;
  S.agentIdle += seconds;
  if (S.agentFollow && host !== null && IsDesign() && S.agentTrail.size > 0)
  {
    Feed({ type: "tick", now: Clock() });
  }
  if (S.agentNarrateLeft > 0)
  {
    S.agentNarrateLeft = Math.max(0, S.agentNarrateLeft - seconds);
  }
  for (const [path, entry] of S.agentTrail)
  {
    entry.weight -= seconds / ActivityFade;
    if (entry.weight <= 0)
    {
      S.agentTrail.delete(path);
      if (path === S.agentCursor)
      {
        S.agentCursor = null;
      }
    }
  }
  if (recent.length > 0 && S.agentTrail.size < recent.length)
  {
    recent = recent.filter((item) => S.agentTrail.has(item.path));
  }
  const visible = AgentVisible();
  if (!visible && S.agentWhat !== "")
  {
    S.agentWhat = "";
    S.agentSay = "";
    S.agentNarrate = "";
    S.agentEnded = false;
  }
  SyncHud(visible);
  return lit || S.agentTrail.size > 0;
}

function SyncHud(visible: boolean): void
{
  if (hud === null)
  {
    if (!visible)
    {
      return;
    }
    hud = document.createElement("div");
    hud.id = "agent-hud";
    hud.hidden = true;
    document.body.appendChild(hud);
  }
  const caption = AgentCaptionText();
  const paused = visible && FollowPaused();
  const key = visible ? S.agentWho + "|" + S.agentWhat + "|" + caption + "|" + (S.agentNarrateLeft > 0 ? "n" : "") + (paused ? "|p" : "") : "";
  if (key === hudKey)
  {
    return;
  }
  hudKey = key;
  hud.hidden = !visible;
  if (!visible)
  {
    return;
  }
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
    resume.addEventListener("click", ResumeFollow);
    hud.appendChild(resume);
  }
}

export function AgentPointerGroups(): IPointerGroup[]
{
  if (!AgentVisible() || recent.length === 0)
  {
    host?.light([]);
    return [];
  }
  const drawn = DrawnNow();
  const cache = new Map<string, IAnchor | null>();
  const groups = GroupPointers(
    recent.map((item) => ({ path: item.path, kind: item.kind, weight: S.agentTrail.get(item.path)?.weight ?? 0 })),
    S.agentCursor,
    (path) =>
    {
      if (!cache.has(path))
      {
        cache.set(path, ResolveAnchor(path, drawn));
      }
      return cache.get(path) ?? null;
    },
  );
  if (IsDesign())
  {
    host?.light(groups);
  }
  return groups;
}

export function AgentAnchorWorld(anchor: IAnchor): BABYLON.Vector3 | null
{
  if (anchor.kind === "folder")
  {
    const node = S.NODES.find((candidate) => candidate.id === anchor.name);
    return node === undefined || node.cx === undefined || node.cz === undefined ? null : new BABYLON.Vector3(node.cx, (node.topY ?? 0) + 0.05, node.cz);
  }
  if (anchor.kind === "file")
  {
    const fileRecord = S.fileRecords.get(anchor.name);
    return fileRecord === undefined ? null : new BABYLON.Vector3(fileRecord.shape.position.x, fileRecord.shape.position.y + fileRecord.shape.scaling.y / 2 + 0.05, fileRecord.shape.position.z);
  }
  return IsDesign() && host !== null ? host.world(anchor) : null;
}
