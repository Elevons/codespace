import { S } from "../core/state.js";
import { escapeHtml } from "./code.js";
import { MaxFlowName, type IFlow } from "../data/flows.js";
import { changeView } from "../net/viewcall.js";
import { body, draw, getJson, hooks, insight, post } from "./insight-common.js";

let flowName = "";
let listedFlows: IFlow[] = [];

/* ---- flows ---- */

async function renderFlows(mine: number): Promise<void>
{
  const data = await getJson("flows");
  if (mine !== insight.wanted) return;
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
    await hooks.render();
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
  await hooks.render();
  if (problem) message(problem);
}

function findFlow(name: string | undefined): IFlow | undefined
{
  return listedFlows.find((each) => each.name === name);
}

function deleteFlow(name: string | undefined): void
{
  post("flows", { action: "delete", name })
    .then(() => hooks.render())
    .catch((error) => message((error as Error).message));
}

export function setFlowName(value: string): void { flowName = value; }

export { renderFlows, showSavedFlow, saveShowing, showTour, findFlow, deleteFlow };
