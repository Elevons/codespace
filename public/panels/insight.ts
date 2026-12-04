// The insights panel: four answers to questions the map itself does not ask. Recent lists the
// files that differ from the last commit. Flows keeps views of the map that can be shown again,
// and drafts a start-here tour from the descriptions. History highlights the files each commit
// touched, as the scrubber moves. Health checks the shape of the codebase.
// None of it draws anything new: every action ends in a view call the whole page already follows,
// made in this page alone when the host serves the map read only (see viewcall.ts).

import { api } from "../net/endpoint.js";
import { S, copyText, pathIndex, render as paintMap } from "../core/state.js";
import { selectFile } from "./panels.js";
import { escapeHtml } from "./code.js";
import { MaxFlowName, type IFlow } from "../data/flows.js";
import type { IHealthAnswer } from "../data/health.js";
import { buildTimeline, historyHeat, type IHistoryCommit } from "../data/history.js";
import type { IShownFile } from "../data/shown.js";
import { changeView } from "../net/viewcall.js";
import { pulseFile } from "../render/meshes.js";
import { AgentIsLive, ActivityVerbs, TouchesFiles, NoteAgentRow, SortedAgentRows, TrailSteps, type IActivity, type IActivityAnswer, type IAgentRow, type ITrailStep } from "../data/activity.js";
import { baseName } from "../core/pointers.js";
import { focusPath } from "./view.js";

type Tab = "recent" | "flows" | "history" | "health" | "agents";

function byId<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }

const openers = [...document.querySelectorAll<HTMLButtonElement>(".insight-open")];
const panel = byId<HTMLElement>("insight");
const body = byId<HTMLElement>("insight-body");
const closeButton = byId<HTMLButtonElement>("insight-close");
const tabs = byId<HTMLElement>("insight-tabs");
const lightButton = byId<HTMLButtonElement>("insight-light");
const sheet = byId<HTMLElement>("msheet");

let tab: Tab = "recent";
let flowName = "";
let healthReport: IHealthAnswer | null = null;
let listedFlows: IFlow[] = [];
let commits: IHistoryCommit[] = [];
let playTimer: number | null = null;

let wanted = 0;

// ---- talking to the server ----

async function getJson(path: string, query: Record<string, string> = {}): Promise<any>
{
  const response = await fetch(api(path, query), { cache: "no-cache" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "The server could not answer.");
  return data;
}

async function post(path: string, payload: unknown): Promise<any>
{
  const response = await fetch(api(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  // A host that serves the map read only refuses every write, or does not pass it on at all.
  if (response.status === 404 || response.status === 405) throw new Error("This map is read only here, so flows cannot be saved or deleted. Open Codespace itself to change them.");
  if (!response.ok) throw new Error(data.error ?? "The server refused the change.");
  return data;
}

async function draw(title: string, files: IShownFile[], trace = false, note = ""): Promise<void>
{
  const known = files.filter((file) => pathIndex().files.has(file.path));
  if (known.length === 0) return;
  await changeView({ type: "show", shown: { title, note, trace, files: known } });
}

async function only(files: string[]): Promise<void>
{
  await changeView({ type: "isolate", files });
}

function choose(path: string): void
{
  const spot = pathIndex().files.get(path);
  if (spot) selectFile(spot[0], spot[1]);
}

// ---- the panel ----

function openInsight(next: Tab = tab): void
{
  panel.hidden = false;
  window.dispatchEvent(new CustomEvent("codespace:panel-open", { detail: "insight" }));
  tab = next;
  paintOpeners();
  updateShown();
  if (document.body.classList.contains("phone")) window.dispatchEvent(new Event("codespace:open-insight"));
  void render();
}

function close(): void
{
  stopAgentClock();
  leaveHistory();
  leaveChanges();
  panel.hidden = true;
  paintOpeners();
  updateShown();
  window.dispatchEvent(new CustomEvent("codespace:panel-closed", { detail: "insight" }));
}

function paintOpeners(): void
{
  for (const opener of openers)
    opener.classList.toggle("on", !panel.hidden && !panel.classList.contains("collapsed") && (opener.dataset.openTab === "panel" || opener.dataset.openTab === tab));
}

function paintTabs(): void
{
  paintOpeners();
  tabs.querySelectorAll<HTMLButtonElement>("[data-itab]").forEach((element) =>
  {
    const on = element.dataset.itab === tab;
    element.classList.toggle("on", on);
    element.setAttribute("aria-selected", String(on));
  });
}

// The light button says whether the Changes and History tabs light the map as they open.
function paintLight(): void
{
  lightButton.classList.toggle("on", S.insightLight);
  lightButton.setAttribute("aria-pressed", String(S.insightLight));
  lightButton.title = S.insightLight ? "Light the map for these tabs" : "These tabs leave the map alone";
}

function updateShown(): void
{
  const before = S.insightShown;
  const phone = document.body.classList.contains("phone");
  S.insightShown = phone
    ? !sheet.hidden && sheet.dataset.pane === "insight"
    : !panel.hidden && !panel.classList.contains("collapsed");
  if (before !== S.insightShown) paintMap();
}

async function render(): Promise<void>
{
  const mine = ++wanted;
  paintTabs();
  if (tab !== "history") leaveHistory();
  if (tab !== "recent") leaveChanges();
  if (tab !== "agents") stopAgentClock();
  body.innerHTML = '<p class="hint">Reading…</p>';
  try
  {
    if (tab === "recent") renderRecent();
    else if (tab === "flows") await renderFlows(mine);
    else if (tab === "history") await renderHistory(mine);
    else if (tab === "agents") await renderAgents(mine);
    else await renderHealth(mine);
  }
  catch (error)
  {
    if (mine === wanted) body.innerHTML = '<p class="hint bad">' + escapeHtml((error as Error).message) + "</p>";
  }
}

function stat(value: number | string, label: string): string
{
  return '<div class="istat"><b>' + escapeHtml(String(value)) + "</b><span>" + escapeHtml(label) + "</span></div>";
}

function fileRow(path: string, value: string): string
{
  return '<button type="button" class="irow" data-path="' + escapeHtml(path) + '">' +
    '<span class="iname">' + escapeHtml(path) + '</span><span class="inum">' + escapeHtml(value) + "</span></button>";
}

/* ---- agents ---- */

// One row per agent seen this session, kept current by the activity events the page already receives; the
// server's list is read when the tab opens, so agents seen before this page loaded are there too.
const agentRows = new Map<string, IAgentRow>();
let agentChosen: string | null = null;
let agentNote = "";
let agentClock: number | null = null;

function stopAgentClock(): void
{
  if (agentClock !== null) { clearInterval(agentClock); agentClock = null; }
}

function agentsShown(): boolean
{
  return tab === "agents" && !panel.hidden;
}

function setHtml(element: HTMLElement, html: string): void
{
  if (element.dataset.h === html) return;
  element.dataset.h = html;
  element.innerHTML = html;
}

// Paints only what changed: a row keeps its button while its text is the same, so a click that is
// pressed as an activity arrives still lands.
function paintAgents(): void
{
  if (!agentsShown()) return;
  const rows = SortedAgentRows(agentRows.values());
  if (rows.length === 0)
  {
    body.innerHTML = '<p class="hint">No agent has touched this repository since the server started. An agent that posts to <code>/api/activity</code>, or the built-in chat, shows up here.</p>';
    return;
  }
  let list = body.querySelector<HTMLElement>("#agent-list");
  if (list === null)
  {
    body.innerHTML = '<div class="ilist" id="agent-list"></div><div id="agent-acts"></div><div id="agent-note"></div>';
    list = body.querySelector<HTMLElement>("#agent-list")!;
  }
  const now = Date.now();
  const wanted = new Set(rows.map((row) => row.agent));
  for (const old of [...list.children] as HTMLElement[]) if (!wanted.has(old.dataset.agent ?? "")) old.remove();
  rows.forEach((row, index) =>
  {
    let button = [...list!.children].find((one) => (one as HTMLElement).dataset.agent === row.agent) as HTMLButtonElement | undefined;
    if (button === undefined)
    {
      button = document.createElement("button");
      button.type = "button";
      button.dataset.agent = row.agent;
    }
    const live = AgentIsLive(row, now);
    const verb = row.kind === null || !TouchesFiles(row.kind) ? "" : ActivityVerbs[row.kind].past.replace(/ on$/, "");
    const what = row.path === null ? (live ? "working" : "idle") : (verb === "" ? "" : verb + " ") + baseName(row.path);
    button.className = "irow arow" + (row.agent === agentChosen ? " on" : "");
    setHtml(button,
      '<span class="adot' + (live ? " live" : "") + '" aria-label="' + (live ? "working" : "idle") + '"></span>' +
      '<span class="iname">' + escapeHtml(row.agent) + '</span><span class="awhat">' + escapeHtml(what) + "</span>" +
      (row.caption !== "" ? '<span class="acap">' + escapeHtml(row.caption) + "</span>" : ""));
    if (list!.children[index] !== button) list!.insertBefore(button, list!.children[index] ?? null);
  });
  const chosen = agentChosen !== null && agentRows.has(agentChosen);
  setHtml(body.querySelector<HTMLElement>("#agent-acts")!, chosen
    ? '<div class="iacts"><button type="button" class="iact" data-act="agent-replay">Replay on map</button><button type="button" class="iact" data-act="agent-save">Save as flow</button></div>'
    : '<p class="hint">Choose an agent to focus its file, replay its trail, or keep it as a flow.</p>');
  setHtml(body.querySelector<HTMLElement>("#agent-note")!, agentNote !== "" ? '<p class="hint">' + escapeHtml(agentNote) + "</p>" : "");
  if (agentClock === null) agentClock = window.setInterval(paintAgents, 2000);
}

async function renderAgents(mine: number): Promise<void>
{
  const answer = (await getJson("activity")) as IActivityAnswer;
  if (mine !== wanted) return;
  agentRows.clear();
  for (const row of answer.agents) agentRows.set(row.agent, row);
  if (agentChosen !== null && !agentRows.has(agentChosen)) agentChosen = null;
  paintAgents();
}

function chooseAgent(name: string): void
{
  agentChosen = name;
  agentNote = "";
  paintAgents();
  const row = agentRows.get(name);
  if (row?.path != null) focusPath(row.path.replace(/\/+$/, ""));
}

// The trail is read when a button is pressed, so it holds what the agent did up to now, not up to the click on its row.
async function agentTrail(): Promise<ITrailStep[] | null>
{
  const name = agentChosen;
  if (name === null) return null;
  try
  {
    const answer = (await getJson("activity", { agent: name })) as IActivityAnswer;
    return agentChosen === name ? TrailSteps(answer.trail) : null;
  }
  catch (error) { agentNote = (error as Error).message; paintAgents(); return null; }
}

async function replayAgent(): Promise<void>
{
  const steps = await agentTrail();
  if (steps === null) return;
  const files = steps.filter((step) => pathIndex().files.has(step.path));
  if (files.length === 0) { agentNote = "None of those files are on the map."; paintAgents(); return; }
  await draw("What " + agentChosen + " did", files, true, "The files " + agentChosen + " touched in its turn, in the order it touched them.");
}

async function saveAgent(): Promise<void>
{
  const steps = await agentTrail();
  if (steps === null) return;
  if (steps.length === 0) { agentNote = "This agent has touched no files yet."; paintAgents(); return; }
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  const stamp = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) + "-" + pad(now.getHours()) + pad(now.getMinutes());
  const who = (agentChosen ?? "agent").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, MaxFlowName - 22);
  const name = "agent-" + (who === "" ? "" : who + "-") + stamp;
  const flow = { name, title: "What " + agentChosen + " did", note: "The files " + agentChosen + " touched in one turn, in order.", trace: true, files: steps };
  try { await post("flows", { action: "save", flow }); agentNote = "Saved as the flow " + name + "."; }
  catch (error) { agentNote = (error as Error).message; }
  paintAgents();
}

window.addEventListener("codespace:activity", (event) =>
{
  NoteAgentRow(agentRows, (event as CustomEvent<IActivity>).detail);
  paintAgents();
});

/* ---- recent ---- */

function renderRecent(): void
{
  const changes = [...S.FILE_CHANGES.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const lines = changes.reduce((sum, [, count]) => sum + count, 0);
  // The tab lights the files it lists, by how much each one changed, and the rest of the map steps
  // back while it is open; with nothing changed there is nothing to light.
  S.changesOn = changes.length > 0;
  paintMap();
  if (changes.length === 0)
  {
    body.innerHTML = '<p class="hint">No file differs from the last commit. Work that is already committed is not listed.</p>';
    return;
  }
  body.innerHTML =
    '<div class="istats">' + stat(changes.length, "files changed") + stat(lines.toLocaleString(), "lines changed") + "</div>" +
    '<div class="iacts"><button type="button" class="iact" data-act="show-changes">Show changed files</button>' +
    '<button type="button" class="iact" data-act="only-changes">Only changed files</button></div>' +
    '<div class="ilist">' + changes.map(([path, count]) => fileRow(path, "+" + count)).join("") + "</div>" +
    '<p class="hint">Counted against HEAD with git, so an uncommitted file shows and a committed one does not.</p>';
}

// The light the Changes tab gives the files it lists lives only while the tab is open.
function leaveChanges(): void
{
  if (S.changesOn) { S.changesOn = false; paintMap(); }
}

/* ---- history ---- */

// The highlight lives only while its tab is open, so it never outlives its controls.
function leaveHistory(): void
{
  stopPlaying();
  if (S.history !== null) { S.history = null; paintMap(); }
}

function stopPlaying(): void
{
  if (playTimer !== null) window.clearInterval(playTimer);
  playTimer = null;
  const button = document.getElementById("history-play");
  if (button) button.textContent = "Play";
}

async function renderHistory(mine: number): Promise<void>
{
  const answer = await getJson("history");
  if (mine !== wanted) return;
  commits = answer.commits as IHistoryCommit[];
  if (commits.length === 0)
  {
    S.history = null;
    paintMap();
    body.innerHTML = '<p class="hint">No git history here. The map reads it from git log, so a folder outside git has none.</p>';
    return;
  }
  S.history = buildTimeline(commits);
  S.historyAt = commits.length - 1;
  paintMap();
  pulseCommit();
  const most = Math.max(...commits.map((commit) => commit.files.length), 1);
  body.innerHTML =
    '<div class="istats" id="history-stats"></div>' +
    '<div class="hbars" id="history-bars">' + commits.map((commit, index) =>
      '<button type="button" class="hbar" data-at="' + index + '" style="height:' + Math.max(6, Math.round(Math.sqrt(commit.files.length / most) * 100)) + '%" title="' +
      escapeHtml(commit.date + " · " + commit.subject + " · " + commit.files.length + " files") + '"></button>').join("") + "</div>" +
    '<div class="hscrub"><button type="button" class="iact" id="history-play" data-act="history-play">Play</button>' +
    '<input type="range" id="history-at" min="0" max="' + (commits.length - 1) + '" value="' + S.historyAt + '"></div>' +
    '<div class="hnow" id="history-now"></div>' +
    '<div class="iacts"><button type="button" class="iact" data-act="show-commit">Show this commit\'s files</button></div>' +
    '<p class="hint">Each file keeps the colour its mode gives it. One the commit touched is lit, brightest on that commit and fading over ten commits, and a green ring rises on its folder\'s floor as the scrubber lands on it. Renamed files keep their history under the name they have now.</p>';
  paintHistory();
}

function paintHistory(): void
{
  const commit = commits[S.historyAt];
  if (!commit || !S.history) return;
  const known = pathIndex().files;
  let existing = 0;
  for (const path of known.keys()) if (historyHeat(S.history, path, S.historyAt) >= 0) existing++;
  const touched = commit.files.filter((path) => known.has(path)).length;
  byId("history-stats").innerHTML = stat(S.historyAt + 1 + " / " + commits.length, "commit") + stat(existing, "files exist") + stat(touched, "touched");
  byId("history-now").innerHTML = "<b>" + escapeHtml(commit.date) + "</b>" + escapeHtml(commit.subject);
  byId<HTMLInputElement>("history-at").value = String(S.historyAt);
  byId("history-bars").querySelectorAll<HTMLElement>(".hbar").forEach((bar, index) =>
  {
    bar.classList.toggle("now", index === S.historyAt);
    bar.classList.toggle("past", index < S.historyAt);
  });
}

// Rings the files of the commit under the scrubber, the way a live edit rings the files it touched.
function pulseCommit(): void
{
  const commit = commits[S.historyAt];
  if (!commit) return;
  for (const path of commit.files) pulseFile(path);
}

// Moves the scrubber, and rings the commit it lands on unless a drag is still in progress.
function goToCommit(index: number, pulse = true): void
{
  S.historyAt = Math.max(0, Math.min(commits.length - 1, index));
  paintHistory();
  paintMap();
  if (pulse) pulseCommit();
}

function togglePlay(): void
{
  if (playTimer !== null) { stopPlaying(); return; }
  if (S.historyAt >= commits.length - 1) goToCommit(0);
  byId("history-play").textContent = "Pause";
  playTimer = window.setInterval(() =>
  {
    if (S.historyAt >= commits.length - 1) { stopPlaying(); return; }
    goToCommit(S.historyAt + 1);
  }, 450);
}

async function showCommit(): Promise<void>
{
  const commit = commits[S.historyAt];
  if (commit) await draw(commit.subject, commit.files.map((path) => ({ path, note: "" })), false, commit.date);
}

/* ---- flows ---- */

async function renderFlows(mine: number): Promise<void>
{
  const data = await getJson("flows");
  if (mine !== wanted) return;
  const flows: IFlow[] = Array.isArray(data.flows) ? data.flows : [];
  listedFlows = flows;
  const rows = flows.length === 0
    ? '<p class="hint">No flows saved yet. Show something on the map, or open a design view, then save it here by name.</p>'
    : '<div class="ilist">' + flows.map((flow) =>
      '<div class="irow rich">' +
        '<button type="button" class="iname" data-flow-show="' + escapeHtml(flow.name) + '">' + escapeHtml(flow.title) + "</button>" +
        '<button type="button" class="iact small" data-flow-show="' + escapeHtml(flow.name) + '">Show</button>' +
        '<button type="button" class="ix" data-flow-del="' + escapeHtml(flow.name) + '" title="Delete this flow" aria-label="Delete this flow">✕</button>' +
        '<span class="isub">' + escapeHtml(flow.name) + " · " + escapeHtml(subOf(flow)) + "</span>" +
      "</div>").join("") + "</div>";
  body.innerHTML =
    '<div class="iacts">' +
      '<button type="button" class="iact" data-act="tour">Start here</button>' +
      '<input id="flow-name" type="text" maxlength="' + MaxFlowName + '" placeholder="Name this view" value="' + escapeHtml(flowName) + '" autocomplete="off" spellcheck="false">' +
      '<button type="button" class="iact" data-act="save-flow">Save view</button>' +
    "</div>" +
    '<p class="hint">Start here draws a tour from the entry points. A flow is a saved view of the map, kept in this repository at .codespace/flows.json.</p>' +
    '<p class="hint bad" id="flow-msg" hidden></p>' + rows;
}

/* ---- health ---- */

async function renderHealth(mine: number): Promise<void>
{
  const health: IHealthAnswer = await getJson("health");
  if (mine !== wanted) return;
  healthReport = health;
  const breaks = health.breakGroups.map((group) =>
  {
    const examples = group.examples.flatMap((example) => [example.from, example.to]);
    return '<div class="irow rich">' +
      '<span class="iname">' + escapeHtml(group.from) + " → " + escapeHtml(group.to) + "</span>" +
      '<span class="inum">' + group.count + "</span>" +
      '<button type="button" class="iact small" data-show-paths="' + escapeHtml(examples.join("\n")) + '" data-show-title="' +
        escapeHtml("Imports up a layer: " + group.from + " → " + group.to) + '">Show</button>' +
      '<span class="isub">' + (group.ordinary > 0 ? group.ordinary + " go the right way" : "none go the right way") + "</span></div>";
  }).join("");
  const oversized = health.oversized.map((file) => fileRow(file.path, file.lines + " lines")).join("");
  const secrets = health.secrets.map((finding) =>
    '<button type="button" class="irow" data-path="' + escapeHtml(finding.path) + '">' +
      '<span class="iname">' + escapeHtml(finding.path) + ":" + finding.line + "</span>" +
      '<span class="inum">' + escapeHtml(finding.key) + "</span><span class=\"isub\">" + escapeHtml(finding.hint) + "</span></button>").join("");
  const issues = health.issues.map((issue) => '<p class="hint">' + escapeHtml(issue) + "</p>").join("");
  const undescribed = health.undescribed > 0
    ? '<h4 class="ihead">Not described · ' + health.undescribed + "</h4>" +
      '<div class="ilist">' + health.undescribedPaths.map((path) => fileRow(path, "")).join("") + "</div>"
    : "";
  body.innerHTML =
    '<div class="istats">' + stat(health.files, "files") + stat(health.codeFiles, "code files") +
      stat(health.lines.toLocaleString(), "lines") + stat(health.imports, "imports") + "</div>" +
    '<div class="iacts"><button type="button" class="iact" data-act="copy-health">Copy findings</button>' +
      '<button type="button" class="iact" data-act="only-undescribed">Only undescribed</button></div>' +
    '<h4 class="ihead">Imports up a layer · ' + health.layerBreaks + "</h4>" +
    (breaks || '<p class="hint">No import points up the layer order.</p>') +
    '<h4 class="ihead">Largest files</h4>' +
    (oversized ? '<div class="ilist">' + oversized + "</div>" : '<p class="hint">No file passes the size worth noticing.</p>') +
    '<h4 class="ihead">Values that look like keys · ' + health.secrets.length + "</h4>" +
    (secrets ? '<div class="ilist">' + secrets + "</div>" : '<p class="hint">None found in the ' + health.scanned + " files a browser can read.</p>") +
    (issues ? '<h4 class="ihead">Layering</h4>' + issues : "") +
    undescribed +
    '<h4 class="ihead">How to read this</h4>' +
    health.notes.map((note) => '<p class="hint">' + escapeHtml(note) + "</p>").join("");
}

// ---- actions ----

function message(text: string, bad = true): void
{
  const note = document.getElementById("flow-msg");
  if (note === null) return;
  note.hidden = false;
  note.classList.toggle("bad", bad);
  note.textContent = text;
}

async function saveShowing(): Promise<void>
{
  const name = (flowName || S.trace?.title || "view").trim();
  const flow: IFlow = {
    name,
    title: S.trace?.title || name,
    note: S.trace?.note ?? "",
    trace: S.trace?.trace ?? false,
    files: S.trace ? S.trace.paths.map((path, index) => ({ path, note: S.trace!.notes[index] ?? "" })) : [],
  };
  try
  {
    // A view of the campus with no files is saved by the server, which adds what the map is opening.
    await post("flows", { action: "save", flow });
    flowName = name;
    await render();
  }
  catch (error) { message((error as Error).message); }
}

async function showSavedFlow(flow: IFlow): Promise<void>
{
  try
  {
    if (flow.files.length > 0) await draw(flow.title, flow.files, flow.trace, flow.note);
    const design = flow.view;
    if (design === undefined) return;
    if (design.lens !== undefined) await changeView({ type: "lens", lens: design.lens });
    if (design.open !== undefined) await changeView({ type: "open", kind: design.open.kind, name: design.open.name });
    if (design.filter !== undefined) await changeView({ type: "filter", subsystems: design.filter.subsystems, layers: design.filter.layers });
  }
  catch (error) { message((error as Error).message); }
}

function subOf(flow: IFlow): string
{
  if (flow.files.length > 0) return flow.files.length + (flow.trace ? " steps" : " files");
  return "a design view";
}

async function showTour(): Promise<void>
{
  // The panel is drawn again first, so a message has somewhere to go.
  let problem = "";
  try
  {
    const data = await getJson("flows", { draft: "1" });
    const flow: IFlow | null = data.flow ?? null;
    if (flow === null) problem = "Too few files have a description yet, so there is nothing to build a tour from.";
    else
    {
      flowName = flow.name;
      await draw(flow.title, flow.files, flow.trace, flow.note);
    }
  }
  catch (error) { problem = (error as Error).message; }
  await render();
  if (problem) message(problem);
}

body.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;
  const agent = target.closest("[data-agent]") as HTMLElement | null;
  if (agent) { chooseAgent(agent.dataset.agent!); return; }

  const file = target.closest("[data-path]") as HTMLElement | null;
  if (file) { choose(file.dataset.path!); return; }

  const showFlow = target.closest("[data-flow-show]") as HTMLElement | null;
  if (showFlow)
  {
    const flow = listedFlows.find((each) => each.name === showFlow.dataset.flowShow);
    if (flow) void showSavedFlow(flow);
    return;
  }

  const remove = target.closest("[data-flow-del]") as HTMLElement | null;
  if (remove)
  {
    post("flows", { action: "delete", name: remove.dataset.flowDel })
      .then(() => render())
      .catch((error) => message((error as Error).message));
    return;
  }

  const showPaths = target.closest("[data-show-paths]") as HTMLElement | null;
  if (showPaths)
  {
    const paths = (showPaths.dataset.showPaths ?? "").split("\n").filter(Boolean);
    void draw(showPaths.dataset.showTitle ?? "Layer break", paths.map((path) => ({ path, note: "" })));
    return;
  }

  const bar = target.closest("[data-at]") as HTMLElement | null;
  if (bar) { goToCommit(Number(bar.dataset.at)); return; }

  const action = target.closest("[data-act]") as HTMLElement | null;
  if (!action) return;
  const name = action.dataset.act;
  if (name === "show-changes") void showChanges();
  else if (name === "only-changes") void onlyChanges();
  else if (name === "only-undescribed") void onlyUndescribed();
  else if (name === "save-flow") void saveShowing();
  else if (name === "tour") void showTour();
  else if (name === "history-play") togglePlay();
  else if (name === "show-commit") void showCommit();
  else if (name === "agent-replay") void replayAgent();
  else if (name === "agent-save") void saveAgent();
  else if (name === "copy-health") void copyHealth(action);
});

body.addEventListener("input", (event) =>
{
  const input = event.target as HTMLInputElement;
  if (input.id === "flow-name") flowName = input.value;
  else if (input.id === "history-at") goToCommit(Number(input.value), false);
});

// A drag repaints as it goes; the ring waits for the scrubber to settle.
body.addEventListener("change", (event) =>
{
  if ((event.target as HTMLInputElement).id === "history-at") pulseCommit();
});

function changedPaths(): string[]
{
  return [...S.FILE_CHANGES.entries()].sort((a, b) => b[1] - a[1]).map(([path]) => path).filter((path) => pathIndex().files.has(path));
}

async function showChanges(): Promise<void>
{
  const paths = changedPaths();
  if (paths.length === 0) return;
  await draw("Changed since HEAD", paths.map((path) => ({ path, note: "+" + S.FILE_CHANGES.get(path) + " lines" })));
}

async function onlyChanges(): Promise<void>
{
  await only(changedPaths());
}

async function copyHealth(button: HTMLElement): Promise<void>
{
  const health = healthReport;
  if (health === null) return;
  const lines = [`Codespace health for ${S.repoName} (${health.files} files, ${health.lines} lines).`]
  for (const group of health.breakGroups) lines.push(`${group.count} imports go up a layer: ${group.from} → ${group.to}.`)
  for (const issue of health.issues) lines.push(issue)
  for (const file of health.oversized) lines.push(`${file.path} has ${file.lines} lines.`)
  for (const finding of health.secrets) lines.push(`${finding.path}:${finding.line} holds a value named ${finding.key} that looks like a key; it may be public on purpose.`)
  if (health.undescribed > 0) lines.push(`${health.undescribed} files have no description yet.`)
  lines.push("Read the files named above and change what is real. These are patterns, not proof.")
  const before = button.textContent;
  const copied = await copyText(lines.join("\n"));
  button.textContent = copied ? "Copied" : "Copy failed";
  setTimeout(() => { button.textContent = before; }, 1600);
}

async function onlyUndescribed(): Promise<void>
{
  const paths = healthReport?.undescribedPaths ?? [];
  if (paths.length === 0) return;
  // The map hides undescribed files while "Described only" is on, so turn it off and wait for the
  // redraw that brings them onto the map before narrowing to them.
  const box = document.getElementById("opt-ingested") as HTMLInputElement | null;
  if (box !== null && box.checked)
  {
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise<void>((done) =>
    {
      const timer = setTimeout(done, 2000);
      window.addEventListener("codespace:built", () => { clearTimeout(timer); done(); }, { once: true });
    });
  }
  await only(paths);
}

// Each of the bottom bar's buttons opens the panel on its own tab, and closes it when that tab is
// already showing. On a phone a button always opens it, since a panel moved into a closed sheet is
// out of sight but not hidden. Start here draws the tour and opens Flows, where it can be saved.
for (const opener of openers)
{
  opener.addEventListener("click", () =>
  {
    const want = opener.dataset.openTab;
    if (want === "tour") { openInsight("flows"); void showTour(); return; }
    if (want === "panel")
    {
      if (!document.body.classList.contains("phone") && !panel.hidden && !panel.classList.contains("collapsed")) { close(); return; }
      openInsight(tab);
      return;
    }
    const next = want as Tab;
    if (!document.body.classList.contains("phone") && !panel.hidden && !panel.classList.contains("collapsed") && tab === next) { close(); return; }
    openInsight(next);
  });
}
// On a phone the Insights tab opens the panel's sheet, and moving the sheet to another tab carries
// the panel off screen; either way the light follows what is on screen.
window.addEventListener("codespace:pane", (event) =>
{
  const pane = (event as CustomEvent).detail as string | null;
  if (pane === "insight" && panel.hidden) openInsight();
  else updateShown();
});
window.addEventListener("codespace:panels-changed", () => { paintOpeners(); updateShown(); });
// The repository's first panel offers the tour too.
window.addEventListener("codespace:open-history", () => { openInsight("history"); });
window.addEventListener("codespace:tour", () => { openInsight("flows"); void showTour(); });
closeButton.addEventListener("click", close);
// The light button is the one switch for both lights: it leaves the colouring alone and only stops
// the two insight tabs from lighting and stepping back the map.
lightButton.addEventListener("click", () =>
{
  S.insightLight = !S.insightLight;
  paintLight();
  paintMap();
});
paintLight();
tabs.addEventListener("click", (event) =>
{
  const chosen = (event.target as HTMLElement).closest("[data-itab]") as HTMLElement | null;
  if (!chosen) return;
  tab = chosen.dataset.itab as Tab;
  void render();
});

// A redraw can change the changed files and the undescribed ones, so an open tab reads them again.
window.addEventListener("codespace:built", () => { if (!panel.hidden && (tab === "recent" || tab === "health")) void render(); });
window.addEventListener("codespace:architecture", () => { if (!panel.hidden && tab === "health") void render(); });
