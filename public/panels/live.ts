import { S, filePath, renderEdges, pathIndex } from "../core/state.js";
import { build } from "../render/city.js";
import { centerView, pulseFile } from "../render/meshes.js";
import { buildChanged, loadGraph } from "../data/repo.js";
import { renderSelection, select, selectFile } from "./info.js";
import { renderOutliner } from "./outliner.js";
import { setToggleText } from "./toggle.js";

const spreadSlider = document.getElementById("spread") as HTMLInputElement;
const spreadCaption = document.querySelector('label[for="spread"]') as HTMLElement;

// Fetches the live graph and, only when it has actually changed, redraws it.
async function refreshGraph(force = false): Promise<void>
{
  if (refreshing) return;
  refreshing = true;
  try
  {
    // Offering the stamp we hold lets the server answer an unchanged repository with no data.
    let graph;
    try
    {
      graph = await loadGraph(force || !S.fingerprint ? null : S.fingerprint);
    }
    catch (error) { if (S.liveOn) showLive("retry"); return; }
    if (S.liveOn) showLive("on");
    if (graph === null || graph.nodes.length === 0) return;
    S.fingerprint = graph.fingerprint;

    const signature = JSON.stringify(graph.nodes.map((node) => node.id + ":" + node.files.length)) +
      JSON.stringify(graph.edges) + JSON.stringify(graph.fileEdges) + JSON.stringify([...graph.lines]) +
      JSON.stringify([...graph.tags]) + JSON.stringify([...graph.summaries]) + JSON.stringify([...graph.layers]) +
      JSON.stringify([...graph.subsystems]) + JSON.stringify(graph.subsystemOrder) + JSON.stringify(graph.subsystemDefs) +
      JSON.stringify([...graph.symbols]) + JSON.stringify([...graph.changes]) +
      JSON.stringify(graph.layerOrder) + JSON.stringify(graph.notes) + JSON.stringify(graph.design) +
      ":" + S.undescribed;
    if (signature === S.graphSignature) return;
    S.graphSignature = signature;

    // What is chosen now, so the choice and the whole selection survive the redraw if they are still there.
    const keptFolder = S.selected >= 0 ? S.NODES[S.selected].id : null;
    const keptFile = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
    const keptExtras = [...S.extraFiles];
    // What each file held before, so a file that changed while Live is on can be marked.
    const previousLines = S.FILE_LINES;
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
    S.FILE_SYMBOLS = graph.symbols;
    S.FILE_CHANGES = graph.changes;
    S.ARCH_NOTES = graph.notes;
    S.DESIGN = graph.design;
    S.LAYERS = graph.layerOrder !== null ? graph.layerOrder : [...new Set(graph.layers.values())].sort();
    spreadSlider.value = String(S.layerGap);
    spreadCaption.hidden = spreadSlider.hidden = S.LAYERS.length === 0;
    S.selected = -1;
    S.selectedFile = -1;
    S.focusSet = null;
    build();
    if (!S.hasCentered) { centerView(true); S.hasCentered = true; }
    // A file whose line count moved since the last poll gets a ring on its folder's floor.
    if (previousLines.size > 0)
    {
      for (const [path, count] of graph.lines)
      {
        const before = previousLines.get(path);
        if (before === undefined || before !== count) pulseFile(path);
      }
    }
    const folder = keptFolder === null ? -1 : S.NODES.findIndex((n) => n.id === keptFolder);
    const file = folder >= 0 && keptFile !== null ? S.NODES[folder].files.findIndex((_name, i) => filePath(folder, i) === keptFile) : -1;
    if (file >= 0) selectFile(folder, file);
    else select(folder);
    // The other chosen files come back with it, unless they are gone from the repository.
    if (file >= 0 && keptExtras.length > 0)
    {
      for (const path of keptExtras) if (pathIndex().files.has(path)) S.extraFiles.add(path);
      renderSelection();
      renderEdges();
    }
    renderOutliner();
    window.dispatchEvent(new Event("codespace:built"));
  }
  finally
  {
    refreshing = false;
  }
}

// One refresh at a time; a poll that lands while a read is underway is dropped, not stacked.
let refreshing = false;

// Re-reads the repository, unless the page's own files were rebuilt since it loaded: then the page
// reloads, since new code and not only new files is what Refresh is being asked for.
async function refreshNow(): Promise<void>
{
  if (await buildChanged()) { location.reload(); return; }
  S.graphSignature = "";
  await refreshGraph(true);
}

document.getElementById("refresh")!.addEventListener("click", () => { void refreshNow(); });
const liveButton = document.getElementById("live") as HTMLButtonElement;

// What Live says about the last read: on, off, or retrying after a failed one, so a dead or
// restarted server does not keep looking like "nothing changed".
function showLive(state: "on" | "off" | "retry"): void
{
  setToggleText(liveButton, "Live", state === "retry" ? "retrying" : state);
  liveButton.classList.toggle("on", state === "on");
  liveButton.classList.toggle("warn", state === "retry");
  liveButton.title = state === "retry" ? "The last read failed; trying again" : "";
}

liveButton.addEventListener("click", () =>
{
  S.liveOn = !S.liveOn;
  showLive(S.liveOn ? "on" : "off");
});

// How often Live re-reads the repository while it is on and the page is visible, in milliseconds.
const PollInterval = 5000;
setInterval(() => { if (S.liveOn && !document.hidden) void refreshGraph(); }, PollInterval);

// Coming back to the page should show what changed while it was in the background, rather than
// waiting out the rest of a poll.
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.liveOn) void refreshGraph(); });
window.addEventListener("focus", () => { if (S.liveOn) void refreshGraph(); });

export { refreshGraph };
