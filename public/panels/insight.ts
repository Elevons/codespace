import { Emit, On } from "../core/events.js";
// The insights panel: four answers to questions the map itself does not ask. Recent lists the
// files that differ from the last commit. Flows keeps views of the map that can be shown again,
// and drafts a start-here tour from the descriptions. History highlights the files each commit
// touched, as the scrubber moves. Health checks the shape of the codebase.
// None of it draws anything new: every action ends in a view call the whole page already follows,
// made in this page alone when the host serves the map read only (see viewcall.ts).

import { S, Render as paintMap, IsPhone } from "../core/state.js";
import { EscapeHtml } from "./code.js";
import { body, ChooseFile, DrawAsync, hooks, insight, panel, type Tab } from "./insight-common.js";
import { ById } from "./dom.js";
import { ChooseAgent, RenderAgentsAsync, ReplayAgentAsync, SaveAgentAsync, StopAgentClock } from "./insight-agents.js";
import { LeaveChanges, OnlyChangesAsync, RenderRecent, ShowChangesAsync } from "./insight-recent.js";
import { GoToCommit, LeaveHistory, PulseCommit, RenderHistoryAsync, ShowCommitAsync, TogglePlay } from "./insight-history.js";
import { DeleteFlow, FindFlow, RenderFlowsAsync, SaveShowingAsync, SetFlowName, ShowSavedFlowAsync, ShowTourAsync } from "./insight-flows.js";
import { CopyHealthAsync, OnlyUndescribedAsync, RenderHealthAsync } from "./insight-health.js";

const tabs = ById<HTMLElement>("insight-tabs");
const lightButton = ById<HTMLButtonElement>("insight-light");
const sheet = ById<HTMLElement>("msheet");

// ---- the panel ----

// The panel is always on in the left column, so opening it only chooses a tab and brings the column
// back into view; there is nothing to close.
function OpenInsight(next: Tab = insight.tab): void
{
  Emit("codespace:panel-open", "insight");
  insight.tab = next;
  PaintTabs();
  UpdateShown();
  if (IsPhone()) Emit("codespace:open-insight");
  void RenderAsync();
}

function PaintTabs(): void
{
  for (const element of tabs.querySelectorAll<HTMLButtonElement>("[data-itab]"))
  {
    const on = element.dataset.itab === insight.tab;
    element.classList.toggle("on", on);
    element.setAttribute("aria-selected", String(on));
  }
}

// The light button says whether the Changes and History tabs light the map as they open.
function PaintLight(): void
{
  lightButton.classList.toggle("on", S.insightLight);
  lightButton.setAttribute("aria-pressed", String(S.insightLight));
  lightButton.title = S.insightLight ? "Light the map for these tabs" : "These tabs leave the map alone";
}

function UpdateShown(): void
{
  const before = S.insightShown;
  const phone = IsPhone();
  S.insightShown = phone
    ? !sheet.hidden && sheet.dataset.pane === "insight"
    : !panel.hidden && !panel.classList.contains("collapsed");
  if (before !== S.insightShown) paintMap();
}

async function RenderAsync(): Promise<void>
{
  const requestId = ++insight.wanted;
  PaintTabs();
  if (insight.tab !== "history") LeaveHistory();
  if (insight.tab !== "recent") LeaveChanges();
  if (insight.tab !== "agents") StopAgentClock();
  body.innerHTML = '<p class="hint">Reading…</p>';
  try
  {
    if (insight.tab === "recent") RenderRecent();
    else if (insight.tab === "flows") await RenderFlowsAsync(requestId);
    else if (insight.tab === "history") await RenderHistoryAsync(requestId);
    else if (insight.tab === "agents") await RenderAgentsAsync(requestId);
    else await RenderHealthAsync(requestId);
  }
  catch (error)
  {
    if (requestId === insight.wanted) body.innerHTML = '<p class="hint bad">' + EscapeHtml((error as Error).message) + "</p>";
  }
}

// A row, a tab, a bar or a button posts here; each asks for the nearest element it owns, so the
// panel needs one handler rather than one listener per control.
function HandleBodyClick(event: MouseEvent): void
{
  const target = event.target as HTMLElement;
  const agent = target.closest("[data-agent]") as HTMLElement | null;
  if (agent)
  {
    ChooseAgent(agent.dataset.agent!)
    return
  }

  const file = target.closest("[data-path]") as HTMLElement | null;
  if (file)
  {
    ChooseFile(file.dataset.path!)
    return
  }

  const showFlow = target.closest("[data-flow-show]") as HTMLElement | null;
  if (showFlow)
  {
    const flow = FindFlow(showFlow.dataset.flowShow);
    if (flow) void ShowSavedFlowAsync(flow);
    return;
  }

  const remove = target.closest("[data-flow-del]") as HTMLElement | null;
  if (remove)
  {
    DeleteFlow(remove.dataset.flowDel);
    return;
  }

  const showPaths = target.closest("[data-show-paths]") as HTMLElement | null;
  if (showPaths)
  {
    const paths = (showPaths.dataset.showPaths ?? "").split("\n").filter(Boolean);
    void DrawAsync(showPaths.dataset.showTitle ?? "Layer break", paths.map((path) => ({ path, note: "" })));
    return;
  }

  const bar = target.closest("[data-at]") as HTMLElement | null;
  if (bar)
  {
    GoToCommit(Number(bar.dataset.at))
    return
  }

  const action = target.closest("[data-act]") as HTMLElement | null;
  if (action === null) return;
  const name = action.dataset.act;
  if (name === "show-changes") void ShowChangesAsync();
  else if (name === "only-changes") void OnlyChangesAsync();
  else if (name === "only-undescribed") void OnlyUndescribedAsync();
  else if (name === "save-flow") void SaveShowingAsync();
  else if (name === "tour") void ShowTourAsync();
  else if (name === "history-play") TogglePlay();
  else if (name === "show-commit") void ShowCommitAsync();
  else if (name === "agent-replay") void ReplayAgentAsync();
  else if (name === "agent-save") void SaveAgentAsync();
  else if (name === "copy-health") void CopyHealthAsync(action);
}

body.addEventListener("click", HandleBodyClick);
body.addEventListener("input", (event) =>
{
  const input = event.target as HTMLInputElement;
  if (input.id === "flow-name") SetFlowName(input.value);
  else if (input.id === "history-at") GoToCommit(Number(input.value), false);
});

// A drag repaints as it goes; the ring waits for the scrubber to settle.
body.addEventListener("change", (event) =>
{
  if ((event.target as HTMLInputElement).id === "history-at") PulseCommit();
});

// On a phone the Insights tab opens the panel's sheet, and moving the sheet to another tab carries
// the panel off screen; either way the light follows what is on screen. Opening its tab on a phone
// draws it; on a computer the panel is always on and already drawn.
On("codespace:pane", (pane) =>
{
  if (pane === "insight" && IsPhone()) OpenInsight();
  else UpdateShown();
});
On("codespace:panels-changed", UpdateShown);
// The repository's first panel offers the tour too.
On("codespace:open-history", () => { OpenInsight("history"); });
On("codespace:tour", () => { OpenInsight("flows"); void ShowTourAsync(); });
// The light button is the one switch for both lights: it leaves the colouring alone and only stops
// the two insight tabs from lighting and stepping back the map.
lightButton.addEventListener("click", () =>
{
  S.insightLight = !S.insightLight;
  PaintLight();
  paintMap();
});
PaintLight();
tabs.addEventListener("click", (event) =>
{
  const chosen = (event.target as HTMLElement).closest("[data-itab]") as HTMLElement | null;
  if (!chosen) return;
  insight.tab = chosen.dataset.itab as Tab;
  void RenderAsync();
});

// A redraw can change the changed files and the undescribed ones, so an open tab reads them again.
On("codespace:built", () => { if (!panel.classList.contains("collapsed") && (insight.tab === "recent" || insight.tab === "health")) void RenderAsync(); });
On("codespace:architecture", () => { if (!panel.classList.contains("collapsed") && insight.tab === "health") void RenderAsync(); });

// The panel is always on in the left column, so it draws once as the page loads; a built event
// refreshes it once the repository is read.
hooks.render = RenderAsync;
UpdateShown();
void RenderAsync();
