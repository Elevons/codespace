// The insights panel: four answers to questions the map itself does not ask. Recent lists the
// files that differ from the last commit. Flows keeps views of the map that can be shown again,
// and drafts a start-here tour from the descriptions. History highlights the files each commit
// touched, as the scrubber moves. Health checks the shape of the codebase.
// None of it draws anything new: every action ends in a view call the whole page already follows,
// made in this page alone when the host serves the map read only (see viewcall.ts).

import { S, render as paintMap } from "../core/state.js";
import { escapeHtml } from "./code.js";
import { body, byId, choose, draw, hooks, insight, panel, type Tab } from "./insight-common.js";
import { chooseAgent, renderAgents, replayAgent, saveAgent, stopAgentClock } from "./insight-agents.js";
import { leaveChanges, onlyChanges, renderRecent, showChanges } from "./insight-recent.js";
import { goToCommit, leaveHistory, pulseCommit, renderHistory, showCommit, togglePlay } from "./insight-history.js";
import { deleteFlow, findFlow, renderFlows, saveShowing, setFlowName, showSavedFlow, showTour } from "./insight-flows.js";
import { copyHealth, onlyUndescribed, renderHealth } from "./insight-health.js";

const tabs = byId<HTMLElement>("insight-tabs");
const lightButton = byId<HTMLButtonElement>("insight-light");
const sheet = byId<HTMLElement>("msheet");

// ---- the panel ----

// The panel is always on in the left column, so opening it only chooses a tab and brings the column
// back into view; there is nothing to close.
function openInsight(next: Tab = insight.tab): void
{
  window.dispatchEvent(new CustomEvent("codespace:panel-open", { detail: "insight" }));
  insight.tab = next;
  paintTabs();
  updateShown();
  if (document.body.classList.contains("phone")) window.dispatchEvent(new Event("codespace:open-insight"));
  void render();
}

function paintTabs(): void
{
  tabs.querySelectorAll<HTMLButtonElement>("[data-itab]").forEach((element) =>
  {
    const on = element.dataset.itab === insight.tab;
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
  const mine = ++insight.wanted;
  paintTabs();
  if (insight.tab !== "history") leaveHistory();
  if (insight.tab !== "recent") leaveChanges();
  if (insight.tab !== "agents") stopAgentClock();
  body.innerHTML = '<p class="hint">Reading…</p>';
  try
  {
    if (insight.tab === "recent") renderRecent();
    else if (insight.tab === "flows") await renderFlows(mine);
    else if (insight.tab === "history") await renderHistory(mine);
    else if (insight.tab === "agents") await renderAgents(mine);
    else await renderHealth(mine);
  }
  catch (error)
  {
    if (mine === insight.wanted) body.innerHTML = '<p class="hint bad">' + escapeHtml((error as Error).message) + "</p>";
  }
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
    const flow = findFlow(showFlow.dataset.flowShow);
    if (flow) void showSavedFlow(flow);
    return;
  }

  const remove = target.closest("[data-flow-del]") as HTMLElement | null;
  if (remove)
  {
    deleteFlow(remove.dataset.flowDel);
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
  if (input.id === "flow-name") setFlowName(input.value);
  else if (input.id === "history-at") goToCommit(Number(input.value), false);
});

// A drag repaints as it goes; the ring waits for the scrubber to settle.
body.addEventListener("change", (event) =>
{
  if ((event.target as HTMLInputElement).id === "history-at") pulseCommit();
});


// On a phone the Insights tab opens the panel's sheet, and moving the sheet to another tab carries
// the panel off screen; either way the light follows what is on screen. Opening its tab on a phone
// draws it; on a computer the panel is always on and already drawn.
window.addEventListener("codespace:pane", (event) =>
{
  const pane = (event as CustomEvent).detail as string | null;
  if (pane === "insight" && document.body.classList.contains("phone")) openInsight();
  else updateShown();
});
window.addEventListener("codespace:panels-changed", updateShown);
// The repository's first panel offers the tour too.
window.addEventListener("codespace:open-history", () => { openInsight("history"); });
window.addEventListener("codespace:tour", () => { openInsight("flows"); void showTour(); });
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
  insight.tab = chosen.dataset.itab as Tab;
  void render();
});

// A redraw can change the changed files and the undescribed ones, so an open tab reads them again.
window.addEventListener("codespace:built", () => { if (!panel.classList.contains("collapsed") && (insight.tab === "recent" || insight.tab === "health")) void render(); });
window.addEventListener("codespace:architecture", () => { if (!panel.classList.contains("collapsed") && insight.tab === "health") void render(); });

// The panel is always on in the left column, so it draws once as the page loads; a built event
// refreshes it once the repository is read.
hooks.render = render;
updateShown();
void render();
