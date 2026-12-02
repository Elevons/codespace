// The insights panel: four answers to questions the map itself does not ask. Recent lists the
// files that differ from the last commit. Flows keeps views of the map that can be shown again,
// and drafts a start-here tour from the descriptions. History highlights the files each commit
// touched, as the scrubber moves. Health checks the shape of the codebase.
// None of it draws anything new: every action ends in a view call the whole page already follows,
// made in this page alone when the host serves the map read only (see viewcall.ts).

import { api } from "./endpoint.js";
import { S, colorForSystem, copyText, pathIndex, render as paintMap, renderEdges } from "./state.js";
import { escapeHtml, selectFile } from "./panels.js";
import { MaxFlowName, type IFlow } from "./flows.js";
import type { IHealthAnswer } from "./health.js";
import { buildTimeline, historyHeat, type IHistoryCommit } from "./history.js";
import type { IShownFile } from "./shown.js";
import { changeView } from "./viewcall.js";
import { pulseFile } from "./meshes.js";
import { conceptFiles, conceptSystem } from "./conceptcity.js";
import { actualChangedSet, compareClaim, hasVerifyDiff } from "./verify.js";

/** The three tabs the panel holds. */
type Tab = "recent" | "flows" | "history" | "health";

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
/** The flows the Flows tab last listed, so one is drawn from what the page already holds. */
let listedFlows: IFlow[] = [];
let commits: IHistoryCommit[] = [];
let playTimer: number | null = null;

/** The number of reads started, so a slow one cannot paint over a newer tab. */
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

/** Draws a set of files on the map, as a route when asked. */
async function draw(title: string, files: IShownFile[], trace = false, note = ""): Promise<void>
{
  const known = files.filter((file) => pathIndex().files.has(file.path));
  if (known.length === 0) return;
  await changeView({ type: "show", shown: { title, note, trace, files: known } });
}

/** Narrows the map to a set of files, or clears the narrowing with an empty set. */
async function only(files: string[]): Promise<void>
{
  await changeView({ type: "isolate", files });
}

/** Chooses one file in the page, so its blocks open beside the map. */
function choose(path: string): void
{
  const spot = pathIndex().files.get(path);
  if (spot) selectFile(spot[0], spot[1]);
}

// ---- the panel ----

/** Opens the panel on one tab, or on the last tab it showed. */
export function openInsight(next: Tab = tab): void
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
  leaveHistory();
  leaveChanges();
  panel.hidden = true;
  paintOpeners();
  updateShown();
  window.dispatchEvent(new CustomEvent("codespace:panel-closed", { detail: "insight" }));
}

/** Marks the bottom bar's button for the open tab, so the bar says which one is showing. */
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

/** Whether the panel is on screen: on a phone its sheet must be the open pane, and on a computer it
 * must not be folded away. The light it casts follows, so it never outlives the tab that casts it. */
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
  body.innerHTML = '<p class="hint">Reading…</p>';
  try
  {
    if (tab === "recent") renderRecent();
    else if (tab === "flows") await renderFlows(mine);
    else if (tab === "history") await renderHistory(mine);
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

/** A row that chooses a file, with a right-hand value. */
function fileRow(path: string, value: string): string
{
  return '<button type="button" class="irow" data-path="' + escapeHtml(path) + '">' +
    '<span class="iname">' + escapeHtml(path) + '</span><span class="inum">' + escapeHtml(value) + "</span></button>";
}

/* ---- recent ---- */

function renderRecent(): void
{
  const verify = S.VERIFY;
  const actual = actualChangedSet(verify, S.FILE_CHANGES);
  const addedSet = new Set(verify.added);
  const modifiedSet = new Set(verify.modified);
  const deletedSet = new Set(verify.deleted);
  const diffFound = actual.size > 0 || hasVerifyDiff(verify);
  // The tab lights changed files and wiring diffs across both concepts and files while open.
  S.changesOn = diffFound;
  paintMap();
  renderEdges();
  if (!diffFound)
  {
    body.innerHTML = '<p class="hint">Working tree matches HEAD. No modified files, added imports, layer breaks, or concept drift detected.</p>';
    return;
  }

  const opNames = Object.keys(S.CONCEPTS.operations);
  const opHits = opNames.map((name) =>
  {
    const files = conceptFiles(name);
    const fileSet = new Set(files);
    const hitFiles = files.filter((p) => actual.has(p));
    const breakCount = verify.newBreaks.filter(([f, t]) => fileSet.has(f) || fileSet.has(t)).length;
    const orphanCount = verify.orphans.filter((p) => fileSet.has(p)).length;
    const drifted = verify.driftedOperations.includes(name);
    return { name, sys: conceptSystem(name), hitFiles, breakCount, orphanCount, drifted };
  }).filter((op) => op.hitFiles.length > 0 || op.breakCount > 0 || op.orphanCount > 0 || op.drifted);

  const alertCount = verify.newBreaks.length + verify.orphans.length + verify.unplacedChanged.length + verify.driftedOperations.length;
  const wireAdded = verify.edgesAdded.length;
  const wireRemoved = verify.edgesRemoved.length;
  const filesSorted = [...actual].sort((a, b) =>
  {
    const la = S.FILE_CHANGES.get(a) ?? (addedSet.has(a) ? 1000 : 0);
    const lb = S.FILE_CHANGES.get(b) ?? (addedSet.has(b) ? 1000 : 0);
    return lb - la || (a < b ? -1 : a > b ? 1 : 0);
  });

  let claimBox = "";
  if (S.trace !== null && actual.size > 0)
  {
    const claim = compareClaim(S.trace.paths, actual);
    claimBox = '<div class="verify-banner"><div class="vmeta">' +
      '<span class="vbadge ok">✓ ' + claim.confirmed.length + " claimed</span>" +
      '<span class="vbadge ' + (claim.unmentioned.length > 0 ? "bad" : "muted") + '">' + claim.unmentioned.length + " unmentioned</span>" +
      '<span class="vbadge muted">' + claim.untouched.length + " context</span>" +
      "</div></div>";
  }

  const breakKeys = new Set(verify.newBreaks.map(([f, t]) => f + "\u0000" + t));
  const alertRows: string[] = [];
  for (const [from, to] of verify.newBreaks)
  {
    alertRows.push('<button type="button" class="irow" data-path="' + escapeHtml(from) + '">' +
      '<span class="vbadge bad">BREAK</span><span class="iname">' + escapeHtml(from) + " → " + escapeHtml(to) + "</span></button>");
  }
  for (const path of verify.orphans)
  {
    alertRows.push('<button type="button" class="irow" data-path="' + escapeHtml(path) + '">' +
      '<span class="vbadge warn">ORPHAN</span><span class="iname">' + escapeHtml(path) + '</span><span class="isub">0 importers</span></button>');
  }
  for (const path of verify.unplacedChanged)
  {
    alertRows.push('<button type="button" class="irow" data-path="' + escapeHtml(path) + '">' +
      '<span class="vbadge bad">UNMAPPED</span><span class="iname">' + escapeHtml(path) + '</span><span class="isub">outside concepts</span></button>');
  }
  for (const name of verify.driftedOperations)
  {
    alertRows.push('<button type="button" class="irow" data-concept-open="' + escapeHtml(name) + '">' +
      '<span class="vbadge warn">STALE</span><span class="iname">' + escapeHtml(name) + '</span><span class="isub">concept drifted</span></button>');
  }

  const conceptRowsHtml = opHits.map((op) =>
  {
    const hex = op.sys !== "" ? colorForSystem(op.sys) : "#5ad1c8";
    return '<button type="button" class="irow" data-concept-open="' + escapeHtml(op.name) + '">' +
      '<span class="idot" style="background:' + escapeHtml(hex) + '"></span>' +
      '<span class="iname">' + escapeHtml(op.name) + "</span>" +
      (op.breakCount > 0 ? '<span class="vbadge bad">' + op.breakCount + " brk</span>" : "") +
      (op.drifted ? '<span class="vbadge warn">stale</span>' : "") +
      '<span class="inum">' + op.hitFiles.length + " chg</span></button>";
  }).join("");

  const wireRowsHtml = [
    ...verify.edgesAdded.map(([from, to]) =>
    {
      const brk = breakKeys.has(from + "\u0000" + to);
      return '<button type="button" class="irow" data-path="' + escapeHtml(from) + '">' +
        '<span class="vbadge ' + (brk ? "bad" : "ok") + '">' + (brk ? "BREAK" : "+WIRE") + "</span>" +
        '<span class="iname">' + escapeHtml(from) + " → " + escapeHtml(to) + "</span></button>";
    }),
    ...verify.edgesRemoved.map(([from, to]) =>
      '<button type="button" class="irow" data-path="' + escapeHtml(from) + '">' +
        '<span class="vbadge warn">−WIRE</span>' +
        '<span class="iname">' + escapeHtml(from) + " → " + escapeHtml(to) + "</span></button>"),
  ].join("");

  const fileRowsHtml = filesSorted.map((path) =>
  {
    const linesCount = S.FILE_CHANGES.get(path);
    const tag = deletedSet.has(path) ? '<span class="vbadge bad">DEL</span>'
      : addedSet.has(path) ? '<span class="vbadge ok">NEW</span>'
      : modifiedSet.has(path) ? '<span class="vbadge warn">MOD</span>'
      : '<span class="vbadge muted">CHG</span>';
    const right = linesCount !== undefined ? "+" + linesCount : "";
    return '<button type="button" class="irow" data-path="' + escapeHtml(path) + '">' +
      tag + '<span class="iname">' + escapeHtml(path) + '</span><span class="inum">' + escapeHtml(right) + "</span></button>";
  }).join("");

  const wireBtn = wireAdded + wireRemoved > 0
    ? '<button type="button" class="iact" data-act="show-wiring">Show wiring</button>'
    : "";

  body.innerHTML =
    '<div class="istats">' +
      stat(actual.size, "files changed") +
      (opNames.length > 0 ? stat(opHits.length + " / " + opNames.length, "concepts hit") : "") +
      stat("+" + wireAdded + " / −" + wireRemoved, "wiring") +
      stat(alertCount, "alerts") +
    "</div>" +
    claimBox +
    '<div class="iacts"><button type="button" class="iact" data-act="show-changes">Show changed</button>' +
    '<button type="button" class="iact" data-act="only-changes">Only changed</button>' + wireBtn + "</div>" +
    (alertRows.length > 0 ? '<h4 class="ihead">Alerts · ' + alertRows.length + '</h4><div class="ilist">' + alertRows.join("") + "</div>" : "") +
    (conceptRowsHtml ? '<h4 class="ihead">Concepts hit · ' + opHits.length + '</h4><div class="ilist">' + conceptRowsHtml + "</div>" : "") +
    (wireRowsHtml ? '<h4 class="ihead">Wiring diff · ' + (wireAdded + wireRemoved) + '</h4><div class="ilist">' + wireRowsHtml + "</div>" : "") +
    '<h4 class="ihead">Files · ' + filesSorted.length + '</h4><div class="ilist">' + fileRowsHtml + "</div>";
}

// The light the Changes tab gives the files it lists lives only while the tab is open.
function leaveChanges(): void
{
  if (S.changesOn) { S.changesOn = false; paintMap(); renderEdges(); }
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
    ? '<p class="hint">No flows saved yet. Show something on the map, then save it here by name.</p>'
    : '<div class="ilist">' + flows.map((flow) =>
      '<div class="irow rich">' +
        '<button type="button" class="iname" data-flow-show="' + escapeHtml(flow.name) + '">' + escapeHtml(flow.title) + "</button>" +
        '<button type="button" class="iact small" data-flow-show="' + escapeHtml(flow.name) + '">Show</button>' +
        '<button type="button" class="ix" data-flow-del="' + escapeHtml(flow.name) + '" title="Delete this flow" aria-label="Delete this flow">✕</button>' +
        '<span class="isub">' + escapeHtml(flow.name) + " · " + flow.files.length + (flow.trace ? " steps" : " files") + "</span>" +
      "</div>").join("") + "</div>";
  body.innerHTML =
    '<div class="iacts">' +
      '<button type="button" class="iact" data-act="tour">Start here</button>' +
      '<input id="flow-name" type="text" maxlength="' + MaxFlowName + '" placeholder="Name this view" value="' + escapeHtml(flowName) + '" autocomplete="off" spellcheck="false">' +
      '<button type="button" class="iact" data-act="save-flow">Save showing</button>' +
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
  if (S.trace === null)
  {
    message("Draw something on the map first, then save it.");
    return;
  }
  const name = (flowName || S.trace.title || "view").trim();
  const flow: IFlow = {
    name,
    title: S.trace.title || name,
    note: S.trace.note,
    trace: S.trace.trace,
    files: S.trace.paths.map((path, index) => ({ path, note: S.trace!.notes[index] ?? "" })),
  };
  try
  {
    await post("flows", { action: "save", flow });
    flowName = name;
    await render();
  }
  catch (error) { message((error as Error).message); }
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
  const file = target.closest("[data-path]") as HTMLElement | null;
  if (file) { choose(file.dataset.path!); return; }

  const openConceptRow = target.closest("[data-concept-open]") as HTMLElement | null;
  if (openConceptRow)
  {
    window.dispatchEvent(new CustomEvent("codespace:open-concept", { detail: openConceptRow.dataset.conceptOpen }));
    return;
  }

  const showFlow = target.closest("[data-flow-show]") as HTMLElement | null;
  if (showFlow)
  {
    const flow = listedFlows.find((each) => each.name === showFlow.dataset.flowShow);
    if (flow) draw(flow.title, flow.files, flow.trace, flow.note).catch((error) => message((error as Error).message));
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
  else if (name === "show-wiring") void showWiring();
  else if (name === "only-undescribed") void onlyUndescribed();
  else if (name === "save-flow") void saveShowing();
  else if (name === "tour") void showTour();
  else if (name === "history-play") togglePlay();
  else if (name === "show-commit") void showCommit();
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
  const actual = actualChangedSet(S.VERIFY, S.FILE_CHANGES);
  const known = pathIndex().files;
  return [...actual].filter((path) => known.has(path)).sort((a, b) => (S.FILE_CHANGES.get(b) ?? 0) - (S.FILE_CHANGES.get(a) ?? 0) || (a < b ? -1 : 1));
}

async function showChanges(): Promise<void>
{
  const paths = changedPaths();
  if (paths.length === 0) return;
  const addedSet = new Set(S.VERIFY.added);
  await draw("Changed since HEAD", paths.map((path) =>
  {
    const lines = S.FILE_CHANGES.get(path);
    const note = lines !== undefined ? "+" + lines + " lines" : addedSet.has(path) ? "new file" : "modified";
    return { path, note };
  }));
}

async function showWiring(): Promise<void>
{
  const known = pathIndex().files;
  const notes = new Map<string, string[]>();
  const addNote = (path: string, note: string): void =>
  {
    if (!known.has(path)) return;
    const list = notes.get(path) ?? [];
    list.push(note);
    notes.set(path, list);
  };
  const breakKeys = new Set(S.VERIFY.newBreaks.map(([f, t]) => f + "\u0000" + t));
  for (const [from, to] of S.VERIFY.edgesAdded)
  {
    const prefix = breakKeys.has(from + "\u0000" + to) ? "NEW BREAK: imports " : "Added import: ";
    addNote(from, prefix + to);
    addNote(to, (breakKeys.has(from + "\u0000" + to) ? "NEW BREAK from " : "Newly imported by ") + from);
  }
  for (const [from, to] of S.VERIFY.edgesRemoved)
  {
    addNote(from, "Removed import: " + to);
    addNote(to, "No longer imported by " + from);
  }
  const files: IShownFile[] = [...notes.entries()].map(([path, items]) => ({ path, note: items.join(" · ") }));
  if (files.length === 0) return;
  await draw("Structural wiring diff", files);
}

async function onlyChanges(): Promise<void>
{
  await only(changedPaths());
}

/** Copies the findings as plain text, so they can be pasted into any agent. */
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
window.addEventListener("codespace:open-recent", () => { openInsight("recent"); });
window.addEventListener("codespace:tour", () => { openInsight("flows"); void showTour(); });
closeButton.addEventListener("click", close);
// The light button is the one switch for both lights: it leaves the colouring alone and only stops
// the two insight tabs from lighting and stepping back the map.
lightButton.addEventListener("click", () =>
{
  S.insightLight = !S.insightLight;
  paintLight();
  paintMap();
  renderEdges();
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
