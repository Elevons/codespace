import { S, V3, labelLayer, render } from "../core/state.js";
import { ActivityFade, TouchesFiles, type ActivityKind, type IActivity } from "../data/activity.js";

// What an agent is doing, drawn on the map: the files it touched stay lit and fade (applyHighlight reads
// agentLight), the newest one is the cursor, and the latest sentence it said hangs above that file and in a
// line at the bottom. The server streams the activities (view.ts hands them to noteActivity); the render
// loop decays them (tickAgent), the same way an edit's flash decays.

const STORE_KEY = "codespace.agent-on";
// How long a pinned sentence wins over what the agent said, and how long the line stays after its turn ends.
const NARRATE_SECONDS = 6, END_SECONDS = 4;
// Dimmer for a search, which touches many files and says little about any.
const KIND_WEIGHT: Partial<Record<ActivityKind, number>> = { search: 0.55 };
const KIND_RANK: Partial<Record<ActivityKind, number>> = { search: 1, run: 2, read: 3, narrate: 3, edit: 4 };

export const AGENT_COLORS: Record<string, string> = { read: "#4ad8ff", narrate: "#4ad8ff", search: "#7fb6d9", run: "#a4b6ff", edit: "#ffb02e" };

try { S.agentOn = localStorage.getItem(STORE_KEY) !== "0"; } catch { S.agentOn = true; }

let hud: HTMLDivElement | null = null;
let hudKey = "";
let captionEl: HTMLDivElement | null = null;
let captionKey = "";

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
  const where = a.paths.length > 0 ? a.paths[a.paths.length - 1] : "";
  if (a.kind === "read") return "reading " + where;
  if (a.kind === "edit") return "editing " + where;
  if (a.kind === "search") return "searching" + (a.text !== "" ? " for " + a.text : where !== "" ? " · " + a.paths.length + " found" : "");
  if (a.kind === "run") return "running" + (a.text !== "" ? " " + a.text : "");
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
      const old = S.agentTrail.get(path);
      const keep = old !== undefined && old.weight > 0.3 && (KIND_RANK[old.kind] ?? 0) > (KIND_RANK[kind] ?? 0);
      S.agentTrail.set(path, { weight, kind: keep ? old.kind : kind });
    }
    // The first file a search found is its cursor; a read or an edit moves it to the file it names.
    if (a.paths.length > 0) S.agentCursor = a.kind === "search" ? a.paths[0] : a.paths[a.paths.length - 1];
    if (a.kind !== "narrate") S.agentWhat = verbFor(a) || S.agentWhat;
  }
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
  const key = visible ? S.agentWho + "|" + S.agentWhat + "|" + caption + "|" + (S.agentNarrateLeft > 0 ? "n" : "") : "";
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
}

export function placeAgentCaption(width: number, height: number, transform: BABYLON.Matrix, viewport: BABYLON.Viewport): void
{
  const caption = agentCaptionText();
  const rec = S.agentCursor === null ? undefined : S.fileRecords.get(S.agentCursor);
  const show = agentVisible() && caption !== "" && rec !== undefined && !S.agentDesign;
  if (captionEl === null)
  {
    if (!show) return;
    captionEl = document.createElement("div");
    captionEl.id = "agent-caption";
    labelLayer.appendChild(captionEl);
  }
  if (!show || rec === undefined) { captionEl.style.display = "none"; return; }
  const at = rec.shape.position.clone();
  at.y += rec.shape.scaling.y / 2 + 0.5;
  const p = V3.Project(at, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
  if (p.z < 0 || p.z > 1 || p.y < -40 || p.y > height + 40) { captionEl.style.display = "none"; return; }
  captionEl.style.display = "";
  if (caption !== captionKey) { captionEl.textContent = caption; captionKey = caption; }
  captionEl.classList.toggle("pinned", S.agentNarrateLeft > 0);
  const half = Math.min(captionEl.offsetWidth, width) / 2 + 6;
  const x = Math.max(half, Math.min(width - half, p.x));
  captionEl.style.transform = "translate(" + x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(-50%, -100%)";
}
