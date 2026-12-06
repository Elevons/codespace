import { pathIndex } from "../core/state.js";
import { escapeHtml } from "./code.js";
import { MaxFlowName } from "../data/flows.js";
import { AgentIsLive, ActivityVerbs, TouchesFiles, NoteAgentRow, SortedAgentRows, TrailSteps, type IActivity, type IActivityAnswer, type IAgentRow, type ITrailStep } from "../data/activity.js";
import { baseName } from "../core/pointers.js";
import { focusPath } from "./view.js";
import { body, draw, getJson, insight, panel, post, setHtml } from "./insight-common.js";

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
  return insight.tab === "agents" && !panel.classList.contains("collapsed");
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
  if (mine !== insight.wanted) return;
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

export { stopAgentClock, renderAgents, chooseAgent, replayAgent, saveAgent };
