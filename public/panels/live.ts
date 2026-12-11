import { Emit } from "../core/events.js";
import { AddExtraFile, ClearChosenFile, Chosen, S, ChosenFilePath, FilePath, RenderEdges, PathIndex } from "../core/state.js";
import { Build } from "../render/city.js";
import { CenterView, PulseFile } from "../render/meshes.js";
import { BuildChangedAsync, LoadGraphAsync } from "../data/repo.js";
import { RenderSelection, Select, SelectFile } from "./info.js";
import { RenderOutliner } from "./outliner.js";
import { SetToggleText } from "./toggle.js";
import type { IGraph } from "../core/types.js";

const spreadSlider = document.getElementById("spread") as HTMLInputElement;
const spreadCaption = document.querySelector('label[for="spread"]') as HTMLElement;
const liveButton = document.getElementById("live") as HTMLButtonElement;

// One refresh at a time; a poll that lands while a read is underway is dropped, not stacked.
let refreshing = false;

enum LiveState
{
  On = "on",
  Off = "off",
  Retry = "retry"
}

// What Live says about the last read: on, off, or retrying after a failed one, so a dead or
// restarted server does not keep looking like "nothing changed".
function ShowLive(state: LiveState): void
{
  SetToggleText(liveButton, "Live", state === LiveState.Retry ? "retrying" : state);
  liveButton.classList.toggle("on", state === LiveState.On);
  liveButton.classList.toggle("warn", state === LiveState.Retry);
  liveButton.title = state === LiveState.Retry ? "The last read failed; trying again" : "";
}

// Every part of the graph that a redraw must notice, in one compare string.
function BuildSignature(graph: IGraph): string
{
  return JSON.stringify(graph.nodes.map((node) => node.id + ":" + node.files.length)) +
    JSON.stringify(graph.edges) + JSON.stringify(graph.fileEdges) + JSON.stringify([...graph.lines]) +
    JSON.stringify([...graph.tags]) + JSON.stringify([...graph.summaries]) + JSON.stringify([...graph.layers]) +
    JSON.stringify([...graph.subsystems]) + JSON.stringify(graph.subsystemOrder) + JSON.stringify(graph.subsystemDefs) +
    JSON.stringify(graph.systemOrder) + JSON.stringify(graph.systemDefs) +
    JSON.stringify([...graph.symbols]) + JSON.stringify([...graph.changes]) +
    JSON.stringify(graph.layerOrder) + JSON.stringify(graph.notes) + JSON.stringify(graph.design) +
    ":" + S.undescribed;
}

// Reads the live graph, telling the Live button what happened; a failed read yields null.
async function ReadGraphAsync(force: boolean): Promise<IGraph | null>
{
  try
  {
    // Offering the stamp we hold lets the server answer an unchanged repository with no data.
    const graph = await LoadGraphAsync(force || !S.fingerprint ? null : S.fingerprint);
    if (S.liveOn) ShowLive(LiveState.On);
    return graph;
  }
  catch (error)
  {
    if (S.liveOn) ShowLive(LiveState.Retry);
    return null;
  }
}

// Points the whole page at a freshly read graph and rebuilds the scene from it.
function ApplyGraph(graph: IGraph): void
{
  S.NODES = graph.nodes;
  S.EDGES = graph.edges;
  S.FILE_EDGES = graph.fileEdges;
  S.FILE_LINES = graph.lines;
  S.FILE_TAGS = graph.tags;
  S.FILE_LAYERS = graph.layers;
  S.FILE_SUBSYSTEMS = graph.subsystems;
  S.FILE_SUMMARIES = graph.summaries;
  S.SUBSYSTEM_DEFS = graph.subsystemDefs;
  S.SUBSYSTEMS = graph.subsystemOrder.length > 0 ? graph.subsystemOrder : [...new Set(graph.subsystems.values())].sort();
  S.SYSTEM_DEFS = graph.systemDefs;
  S.SYSTEMS = graph.systemOrder;
  S.FILE_SYMBOLS = graph.symbols;
  S.FILE_CHANGES = graph.changes;
  S.ARCH_NOTES = graph.notes;
  S.DESIGN = graph.design;
  S.LAYERS = graph.layerOrder !== null ? graph.layerOrder : [...new Set(graph.layers.values())].sort();
  spreadSlider.value = String(S.layerGap);
  spreadSlider.hidden = S.LAYERS.length === 0;
  spreadCaption.hidden = spreadSlider.hidden;
  ClearChosenFile();
  S.focusSet = null;
  Build();
  if (!S.hasCentered)
  {
    CenterView(true)
    S.hasCentered = true
  }
}

// A file whose line count moved since the last poll gets a ring on its folder's floor.
function MarkChangedFiles(graph: IGraph, previousLines: Map<string, number>): void
{
  if (previousLines.size === 0) return;
  for (const [path, count] of graph.lines)
  {
    const before = previousLines.get(path);
    if (before === undefined || before !== count) PulseFile(path);
  }
}

// Puts the choice and the whole selection back after a redraw, when they are still there.
function RestoreSelection(keptFolder: string | null, keptFile: string | null, keptExtras: string[]): void
{
  const folder = keptFolder === null ? -1 : S.NODES.findIndex((node) => node.id === keptFolder);
  const file = folder >= 0 && keptFile !== null ? S.NODES[folder].files.findIndex((_name, index) => FilePath(folder, index) === keptFile) : -1;
  if (file >= 0)
  {
    SelectFile(folder, file);
  }
  else
  {
    Select(folder);
  }
  // The other chosen files come back with it, unless they are gone from the repository.
  if (file >= 0 && keptExtras.length > 0)
  {
    for (const path of keptExtras)
    {
      if (PathIndex().files.has(path)) AddExtraFile(path);
    }
    RenderSelection();
    RenderEdges();
  }
}

// Fetches the live graph and, only when it has actually changed, redraws it.
async function RefreshGraphAsync(force = false): Promise<void>
{
  if (refreshing) return;
  refreshing = true;
  try
  {
    const graph = await ReadGraphAsync(force);
    if (graph === null || graph.nodes.length === 0) return;
    S.fingerprint = graph.fingerprint;

    const signature = BuildSignature(graph);
    if (signature === S.graphSignature) return;
    S.graphSignature = signature;

    // What is chosen now, so the choice and the whole selection survive the redraw if they are still there.
    const keptFolder = Chosen.node >= 0 ? S.NODES[Chosen.node].id : null;
    const keptFile = ChosenFilePath();
    const keptExtras = [...Chosen.extras];
    // What each file held before, so a file that changed while Live is on can be marked.
    const previousLines = S.FILE_LINES;
    ApplyGraph(graph);
    MarkChangedFiles(graph, previousLines);
    RestoreSelection(keptFolder, keptFile, keptExtras);
    RenderOutliner();
    Emit("codespace:built");
  }
  finally
  {
    refreshing = false;
  }
}

// Re-reads the repository, unless the page's own files were rebuilt since it loaded: then the page
// reloads, since new code and not only new files is what Refresh is being asked for.
async function RefreshNowAsync(): Promise<void>
{
  if (await BuildChangedAsync())
  {
    location.reload()
    return
  }
  S.graphSignature = "";
  await RefreshGraphAsync(true);
}

document.getElementById("refresh")!.addEventListener("click", () => { void RefreshNowAsync(); });

liveButton.addEventListener("click", () =>
{
  S.liveOn = !S.liveOn;
  ShowLive(S.liveOn ? LiveState.On : LiveState.Off);
});

// How often Live re-reads the repository while it is on and the page is visible, in milliseconds.
const PollInterval = 5000;
setInterval(() => { if (S.liveOn && !document.hidden) void RefreshGraphAsync(); }, PollInterval);

// Coming back to the page should show what changed while it was in the background, rather than
// waiting out the rest of a poll.
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.liveOn) void RefreshGraphAsync(); });
window.addEventListener("focus", () => { if (S.liveOn) void RefreshGraphAsync(); });

export { RefreshGraphAsync };
