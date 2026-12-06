import { S } from "../core/state.js";
import { EscapeHtml } from "./code.js";
import { MaxFlowName, type IFlow } from "../data/flows.js";
import { ChangeViewAsync } from "../net/viewcall.js";
import { body, DrawAsync, GetJsonAsync, hooks, insight, PostAsync } from "./insight-common.js";

let flowName = "";
let listedFlows: IFlow[] = [];

/* ---- flows ---- */

async function RenderFlowsAsync(requestId: number): Promise<void>
{
  const answer = (await GetJsonAsync("flows")) as { flows?: IFlow[] };
  if (requestId !== insight.wanted) return;
  const flows: IFlow[] = Array.isArray(answer.flows) ? answer.flows : [];
  listedFlows = flows;
  const rows = flows.length === 0
    ? '<p class="hint">No flows saved yet. Show something on the map, or open a design view, then save it here by name.</p>'
    : '<div class="ilist">' + flows.map((flow) =>
    {
      return '<div class="irow rich">' +
        '<button type="button" class="iname" data-flow-show="' + EscapeHtml(flow.name) + '">' + EscapeHtml(flow.title) + "</button>" +
        '<button type="button" class="iact small" data-flow-show="' + EscapeHtml(flow.name) + '">Show</button>' +
        '<button type="button" class="ix" data-flow-del="' + EscapeHtml(flow.name) + '" title="Delete this flow" aria-label="Delete this flow">✕</button>' +
        '<span class="isub">' + EscapeHtml(flow.name) + " · " + EscapeHtml(DescribeFlow(flow)) + "</span>" +
      "</div>";
    }).join("") + "</div>";
  body.innerHTML =
    '<div class="iacts">' +
      '<button type="button" class="iact" data-act="tour">Start here</button>' +
      '<input id="flow-name" type="text" maxlength="' + MaxFlowName + '" placeholder="Name this view" value="' + EscapeHtml(flowName) + '" autocomplete="off" spellcheck="false">' +
      '<button type="button" class="iact" data-act="save-flow">Save view</button>' +
    "</div>" +
    '<p class="hint">Start here draws a tour from the entry points. A flow is a saved view of the map, kept in this repository at .codespace/flows.json.</p>' +
    '<p class="hint bad" id="flow-msg" hidden></p>' + rows;
}

// ---- actions ----

function ShowMessage(text: string, bad = true): void
{
  const note = document.getElementById("flow-msg");
  if (note === null) return;
  note.hidden = false;
  note.classList.toggle("bad", bad);
  note.textContent = text;
}

async function SaveShowingAsync(): Promise<void>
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
    await PostAsync("flows", { action: "save", flow });
    flowName = name;
    await hooks.render();
  }
  catch (error)
  {
    ShowMessage((error as Error).message)
  }
}

async function ShowSavedFlowAsync(flow: IFlow): Promise<void>
{
  try
  {
    if (flow.files.length > 0) await DrawAsync(flow.title, flow.files, flow.trace, flow.note);
    const design = flow.view;
    if (design === undefined) return;
    if (design.lens !== undefined) await ChangeViewAsync({ type: "lens", lens: design.lens });
    if (design.open !== undefined) await ChangeViewAsync({ type: "open", kind: design.open.kind, name: design.open.name });
    if (design.filter !== undefined) await ChangeViewAsync({ type: "filter", subsystems: design.filter.subsystems, layers: design.filter.layers });
  }
  catch (error)
  {
    ShowMessage((error as Error).message)
  }
}

function DescribeFlow(flow: IFlow): string
{
  if (flow.files.length > 0) return flow.files.length + (flow.trace ? " steps" : " files");
  return "a design view";
}

async function ShowTourAsync(): Promise<void>
{
  // The panel is drawn again first, so a message has somewhere to go.
  let problem = "";
  try
  {
    const answer = (await GetJsonAsync("flows", { draft: "1" })) as { flow?: IFlow | null };
    const flow: IFlow | null = answer.flow ?? null;
    if (flow === null) problem = "Too few files have a description yet, so there is nothing to build a tour from.";
    else
    {
      flowName = flow.name;
      await DrawAsync(flow.title, flow.files, flow.trace, flow.note);
    }
  }
  catch (error)
  {
    problem = (error as Error).message
  }
  await hooks.render();
  if (problem !== "") ShowMessage(problem);
}

function FindFlow(name: string | undefined): IFlow | undefined
{
  return listedFlows.find((each) => each.name === name);
}

function DeleteFlow(name: string | undefined): void
{
  PostAsync("flows", { action: "delete", name })
    .then(() => hooks.render())
    .catch((error) => ShowMessage((error as Error).message));
}

export function SetFlowName(value: string): void
{
  flowName = value;
}

export { RenderFlowsAsync, ShowSavedFlowAsync, SaveShowingAsync, ShowTourAsync, FindFlow, DeleteFlow };
