import { On } from "../core/events.js";
import { PathIndex } from "../core/state.js";
import { EscapeHtml } from "./code.js";
import { MaxFlowName } from "../data/flows.js";
import { AgentIsLive, ActivityVerbs, TouchesFiles, NoteAgentRow, SortedAgentRows, TrailSteps, type IActivityAnswer, type IAgentRow, type ITrailStep } from "../data/activity.js";
import { BaseName } from "../core/pointers.js";
import { focusPath } from "./view.js";
import { body, DrawAsync, GetJsonAsync, insight, panel, PostAsync, SetHtml } from "./insight-common.js";

/* ---- agents ---- */

// One row per agent seen this session, kept current by the activity events the page already receives; the
// server's list is read when the tab opens, so agents seen before this page loaded are there too.
const agentRows = new Map<string, IAgentRow>();
let agentChosen: string | null = null;
let agentNote = "";
let agentClock: number | null = null;

function StopAgentClock(): void
{
  if (agentClock !== null)
  {
    clearInterval(agentClock);
    agentClock = null;
  }
}

function AgentsShown(): boolean
{
  return insight.tab === "agents" && !panel.classList.contains("collapsed");
}

// Paints only what changed: a row keeps its button while its text is the same, so a click that is
// pressed as an activity arrives still lands.
function PaintAgents(): void
{
  if (!AgentsShown())
  {
    return;
  }
  const rows = SortedAgentRows(agentRows.values());
  if (rows.length === 0)
  {
    body.innerHTML = '<p class="hint">No agent has touched this repository since the server started. An agent that posts to <code>/api/activity</code>, or that reports its work through the report_activity tool, shows up here.</p>';
    return;
  }
  let list = body.querySelector<HTMLElement>("#agent-list");
  if (list === null)
  {
    body.innerHTML = '<div class="ilist" id="agent-list"></div><div id="agent-acts"></div><div id="agent-note"></div>';
    list = body.querySelector<HTMLElement>("#agent-list")!;
  }
  const now = Date.now();
  const wantedAgents = new Set(rows.map((row) => row.agent));
  for (const old of [...list!.children] as HTMLElement[])
  {
    if (!wantedAgents.has(old.dataset.agent ?? ""))
    {
      old.remove();
    }
  }
  for (const [index, row] of rows.entries())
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
    let activityText: string;
    if (row.path === null)
    {
      activityText = live ? "working" : "idle";
    }
    else if (verb === "")
    {
      activityText = BaseName(row.path);
    }
    else
    {
      activityText = verb + " " + BaseName(row.path);
    }
    button.className = "irow arow" + (row.agent === agentChosen ? " on" : "");
    SetHtml(button,
      '<span class="adot' + (live ? " live" : "") + '" aria-label="' + (live ? "working" : "idle") + '"></span>' +
      '<span class="iname">' + EscapeHtml(row.agent) + '</span><span class="awhat">' + EscapeHtml(activityText) + "</span>" +
      (row.caption !== "" ? '<span class="acap">' + EscapeHtml(row.caption) + "</span>" : ""));
    if (list!.children[index] !== button)
    {
      list!.insertBefore(button, list!.children[index] ?? null);
    }
  }
  const chosen = agentChosen !== null && agentRows.has(agentChosen);
  SetHtml(body.querySelector<HTMLElement>("#agent-acts")!, chosen
    ? '<div class="iacts"><button type="button" class="iact" data-act="agent-replay">Replay on map</button><button type="button" class="iact" data-act="agent-save">Save as flow</button></div>'
    : '<p class="hint">Choose an agent to focus its file, replay its trail, or keep it as a flow.</p>');
  SetHtml(body.querySelector<HTMLElement>("#agent-note")!, agentNote !== "" ? '<p class="hint">' + EscapeHtml(agentNote) + "</p>" : "");
  if (agentClock === null)
  {
    agentClock = window.setInterval(PaintAgents, 2000);
  }
}

async function RenderAgentsAsync(requestId: number): Promise<void>
{
  const answer = (await GetJsonAsync("activity")) as IActivityAnswer;
  if (requestId !== insight.wanted)
  {
    return;
  }
  agentRows.clear();
  for (const row of answer.agents)
  {
    agentRows.set(row.agent, row);
  }
  if (agentChosen !== null && !agentRows.has(agentChosen))
  {
    agentChosen = null;
  }
  PaintAgents();
}

function ChooseAgent(agentName: string): void
{
  agentChosen = agentName;
  agentNote = "";
  PaintAgents();
  const row = agentRows.get(agentName);
  if (row !== undefined && row.path !== null)
  {
    focusPath(row.path.replace(/\/+$/, ""));
  }
}

// The trail is read when a button is pressed, so it holds what the agent did up to now, not up to the click on its row.
async function AgentTrailAsync(): Promise<ITrailStep[] | null>
{
  const agentName = agentChosen;
  if (agentName === null)
  {
    return null;
  }
  try
  {
    const answer = (await GetJsonAsync("activity", { agent: agentName })) as IActivityAnswer;
    return agentChosen === agentName ? TrailSteps(answer.trail) : null;
  }
  catch (error)
  {
    agentNote = (error as Error).message;
    PaintAgents();
    return null;
  }
}

async function ReplayAgentAsync(): Promise<void>
{
  const steps = await AgentTrailAsync();
  if (steps === null)
  {
    return;
  }
  const files = steps.filter((step) => PathIndex().files.has(step.path));
  if (files.length === 0)
  {
    agentNote = "None of those files are on the map.";
    PaintAgents();
    return;
  }
  await DrawAsync("What " + agentChosen + " did", files, true, "The files " + agentChosen + " touched in its turn, in the order it touched them.");
}

async function SaveAgentAsync(): Promise<void>
{
  const steps = await AgentTrailAsync();
  if (steps === null)
  {
    return;
  }
  if (steps.length === 0)
  {
    agentNote = "This agent has touched no files yet.";
    PaintAgents();
    return;
  }
  const now = new Date();
  const PadNumber = (value: number): string => String(value).padStart(2, "0");
  const stamp = now.getFullYear() + "-" + PadNumber(now.getMonth() + 1) + "-" + PadNumber(now.getDate()) + "-" + PadNumber(now.getHours()) + PadNumber(now.getMinutes());
  const who = (agentChosen ?? "agent").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, MaxFlowName - 22);
  const name = "agent-" + (who === "" ? "" : who + "-") + stamp;
  const flow = { name, title: "What " + agentChosen + " did", note: "The files " + agentChosen + " touched in one turn, in order.", trace: true, files: steps };
  try
  {
    await PostAsync("flows", { action: "save", flow });
    agentNote = "Saved as the flow " + name + ".";
  }
  catch (error)
  {
    agentNote = (error as Error).message;
  }
  PaintAgents();
}

On("codespace:activity", (activity) =>
{
  NoteAgentRow(agentRows, activity);
  PaintAgents();
});

export { StopAgentClock, RenderAgentsAsync, ChooseAgent, ReplayAgentAsync, SaveAgentAsync };
