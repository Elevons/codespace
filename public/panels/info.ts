import { Emit } from "../core/events.js";
import { AddExtraFile, ChooseFileInFolder, ChooseFolder, TakeExtraFile, Chosen, S, ColorFor, CopyTextAsync, ChosenFilePath, FilePath, PathIndex, Render, RenderEdges } from "../core/state.js";
import { camera, FrameFile, FrameFolder } from "../render/scene.js";
import { LabelFor } from "../core/rules.js";
import { DisplayName } from "../data/repo.js";
import { ShowNeighbourhoodAsync } from "../data/neighbourhood.js";
import { ChangeViewAsync } from "../net/viewcall.js";
import type { IGraphNode } from "../core/types.js";
import { EscapeHtml } from "./code.js";
import { HideCode, OpenBlockAt, OpenFileAsync, ShowBlocksAsync } from "./blocks.js";
import { RenderOutliner } from "./outliner.js";

// Keeps the address bar in step with the choice, so a view can be shared or reloaded.
function SyncHash(path: string | null): void
{
  const encoded = path === null ? "" : path.split("/").map((part) => encodeURIComponent(part)).join("/");
  const next = encoded === "" ? location.pathname + location.search : "#" + encoded;
  if (location.pathname + location.search + location.hash !== next)
  {
    history.replaceState(null, "", next);
  }
}

// A path as a row of clickable folders, ending in the file or folder itself.
function CrumbsHtml(path: string, isFile: boolean): string
{
  const parts = path === "" ? [] : path.split("/");
  const folders = isFile ? parts.slice(0, -1) : parts;
  const rows: string[] = ['<a class="crumb" data-selectfolder="">(root)</a>'];
  let accumulated = "";
  for (const [index, part] of folders.entries())
  {
    accumulated = accumulated ? accumulated + "/" + part : part;
    const here = !isFile && index === folders.length - 1 ? " here" : "";
    rows.push('<span class="crumb-sep">/</span><a class="crumb' + here + '" data-selectfolder="' + EscapeHtml(accumulated) + '">' + EscapeHtml(part) + "</a>");
  }
  if (isFile)
  {
    rows.push('<span class="crumb-sep">/</span><span class="crumb here">' + EscapeHtml(parts[parts.length - 1]!) + "</span>");
  }
  return '<nav class="crumbs">' + rows.join("") + "</nav>";
}

function SelectionPaths(): string[]
{
  const primary = ChosenFilePath();
  return primary === null ? [] : [primary, ...Chosen.extras];
}

// Adds a file to the selection with a shift-click, or takes it out again. The file chosen first
// stays the one whose blocks are open, so its rail and floors do not move under the pointer.
export function ToggleFileSelection(nodeIndex: number, fileIndex: number): void
{
  const path = FilePath(nodeIndex, fileIndex);
  const primary = ChosenFilePath();
  if (primary === null)
  {
    SelectFile(nodeIndex, fileIndex);
    return;
  }
  if (primary === path)
  {
    return;
  }
  if (Chosen.extras.has(path))
  {
    TakeExtraFile(path);
  }
  else
  {
    AddExtraFile(path);
  }
  RenderSelection();
  RenderOutliner();
  RenderEdges();
  Render();
}

// Takes one extra file out of the selection, keeping the one whose blocks are open.
function RemoveExtraFile(path: string): void
{
  if (!TakeExtraFile(path))
  {
    return;
  }
  RenderSelection();
  RenderOutliner();
  RenderEdges();
  Render();
}

export function SetSelection(paths: readonly string[]): void
{
  const found: Array<[number, number]> = [];
  for (const path of paths)
  {
    const spot = PathIndex().files.get(path);
    if (spot !== undefined && found.some(([nodeIndex, fileIndex]) => nodeIndex === spot[0] && fileIndex === spot[1]) === false)
    {
      found.push(spot);
    }
  }
  if (found.length === 0)
  {
    Select(-1);
    return;
  }
  SelectFile(found[0][0], found[0][1]);
  for (const [nodeIndex, fileIndex] of found.slice(1))
  {
    AddExtraFile(FilePath(nodeIndex, fileIndex));
  }
  RenderSelection();
  RenderOutliner();
  RenderEdges();
  Render();
}

// The chosen file's panel lists the other files in the selection, each one a click away or
// removed by its cross.
function SelectionHtml(): string
{
  if (Chosen.extras.size === 0)
  {
    return "";
  }
  const rows = [...Chosen.extras].map((path) =>
  {
    const summary = S.FILE_SUMMARIES.get(path);
    return '<li class="selrow"><button type="button" class="selopen" data-extra="' + EscapeHtml(path) + '">' +
      EscapeHtml(path.split("/").pop()!) + "</button>" +
      '<button type="button" class="seldrop" data-extradrop="' + EscapeHtml(path) + '" title="Remove from the selection" aria-label="Remove from the selection">✕</button>' +
      (summary ? '<span class="selsum">' + EscapeHtml(summary) + "</span>" : "") + "</li>";
  }).join("");
  return '<div class="selhead">Also selected <span>' + Chosen.extras.size + "</span>" +
    '<button type="button" class="chosen-act selonly" data-only-selected title="Draw only the selected files, and hide every other file">Only these</button>' +
    '<button type="button" class="chosen-act selonly" data-show-selected title="Light up the selected files as a set, listed in the Showing panel">Show as set</button>' +
    '</div><ul class="sellist">' + rows + "</ul>";
}

export function RenderSelection(): void
{
  const box = document.getElementById("selection");
  if (box !== null)
  {
    box.innerHTML = SelectionHtml();
  }
}

// The chosen file's own panel: what it declares, read from its source.
function FilePanelHtml(path: string, uses: number, usedBy: number, lines: number | undefined, tags: string[] | undefined, summary: string | undefined): string
{
  return CrumbsHtml(path, true) +
    '<div class="chosen-file">' +
      '<div class="chosen-name open" data-openpath="' + EscapeHtml(path) + '">' + EscapeHtml(path.split("/").pop()!) + "</div>" +
      '<div class="chosen-meta">' + (lines ? lines + " lines · " : "") +
      "uses " + uses + " · used by " + usedBy + "</div>" +
      '<div class="chosen-acts"><button type="button" class="chosen-act" data-neighbourhood="' + EscapeHtml(path) + '" title="Keep only this file and what it imports or is imported by">Neighbourhood</button></div>' +
      (tags ? '<div class="chosen-tags">' + EscapeHtml(tags.join(" · ")) + "</div>" : "") +
      (summary ? '<div class="chosen-sum">' + EscapeHtml(summary) + "</div>" : "") +
    "</div>" +
    '<div id="selection">' + SelectionHtml() + "</div>" +
    '<div id="symbols"><p class="hint">reading…</p></div>';
}

// Chooses one file box: the folder stays chosen, and the panel shows what the file declares —
// its functions and variables — read from its source.
function SelectFile(nodeIndex: number, fileIndex: number): void
{
  // The outliner is drawn once, below, for the file; drawing it for the folder first would scroll
  // the tree to the folder's row and shift the rows under the pointer between two clicks.
  Select(nodeIndex, false);
  ChooseFileInFolder(nodeIndex, fileIndex);
  Render();

  const path = FilePath(nodeIndex, fileIndex);
  SyncHash(path);
  const record = S.fileRecords.get(path);
  if (record !== undefined)
  {
    FrameFile(record);
  }
  const uses = S.FILE_EDGES.filter(([from]) => from === path).length;
  const usedBy = S.FILE_EDGES.filter(([, to]) => to === path).length;
  const lines = S.FILE_LINES.get(path);
  const tags = S.FILE_TAGS.get(path);
  const summary = S.FILE_SUMMARIES.get(path);
  document.getElementById("info-body")!.innerHTML = FilePanelHtml(path, uses, usedBy, lines, tags, summary);
  ShowBlocksAsync(path);
  RenderOutliner();
}

// The repository at a glance, shown until something is chosen, with the keys worth knowing.
function StatsHtml(): string
{
  const folders = Math.max(0, S.NODES.length - 1);
  const files = S.NODES.reduce((sum, node) => sum + node.files.length, 0);
  const lines = [...S.FILE_LINES.values()].reduce((sum, count) => sum + count, 0);
  const Stat = (value: string, label: string) => '<div class="stat"><b>' + value + "</b><span>" + label + "</span></div>";
  return '<div class="empty-head"><h3 class="empty-title">' + EscapeHtml(S.repoName) + "</h3>" +
    '<p class="hint repo-path" title="Click to copy the path, to tell your agent">' + EscapeHtml(S.repoRoot || "reading…") + "</p>" +
    "</div>" +
    '<p class="hint how"><span class="key-only">Click a block to trace it, or press <kbd>/</kbd> to search.</span>' +
    '<span class="touch-only">Tap a block to trace it, or search above.</span></p>' +
    '<p class="hint how"><button type="button" class="chosen-act" data-tour title="Walk through the repository from its entry points">Start here</button> New to this code? Take the tour.</p>' +
    (S.undescribed > 0 ? '<p class="hint note"><b>' + S.undescribed.toLocaleString() + "</b> file" +
      (S.undescribed === 1 ? " is" : "s are") + " not described yet.</p>" : "") +
    S.ARCH_NOTES.map((note) => '<p class="hint note">' + EscapeHtml(note) + "</p>").join("") +
    '<div class="stats">' + Stat(String(folders), "folders") + Stat(String(files), "files") +
    Stat(String(S.FILE_LINES.size), "code files") + Stat(lines.toLocaleString(), "lines") +
    Stat(String(S.FILE_EDGES.length), "imports") + "</div>" +
    '<div class="keys key-only"><span><kbd>Space</kbd> design</span><span><kbd>/</kbd> search</span>' +
    "<span><kbd>F</kbd> frame</span><span><kbd>R</kbd> reset</span><span><kbd>?</kbd> keys</span></div>";
}

// One import row in the chosen folder's panel: the neighbour and how many files cross to it.
function EdgeLineHtml(edge: [string, string, number], target: string): string
{
  return "<li>" + EscapeHtml(target) + '<span class="n">' + edge[2] + "</span></li>";
}

// One file row in the chosen folder's panel, with its tags and summary.
function FileLineHtml(nodeIndex: number, fileName: string, fileIndexInNode: number): string
{
  const path = FilePath(nodeIndex, fileIndexInNode);
  const tags = S.FILE_TAGS.get(path);
  const summary = S.FILE_SUMMARIES.get(path);
  return '<li class="fileref"><b class="open" data-openpath="' + EscapeHtml(path) + '">' + EscapeHtml(fileName) + "</b>" +
    (tags ? ' <span class="tags">' + EscapeHtml(tags.join(" · ")) + "</span>" : "") +
    (summary ? '<div class="sum">' + EscapeHtml(summary) + "</div>" : "") + "</li>";
}

// The chosen folder's panel: what it holds, what it imports, and what imports it.
function FolderPanelHtml(nodeIndex: number, folderNode: IGraphNode, outgoingEdges: Array<[string, string, number]>, incomingEdges: Array<[string, string, number]>): string
{
  return CrumbsHtml(folderNode.id, false) +
    "<h3>" + EscapeHtml(DisplayName(folderNode.id)) + "</h3>" +
    '<div class="layer" style="color:' + ColorFor(folderNode.layer) + '">' + LabelFor(folderNode.layer) + "</div>" +
    (S.FILE_SUMMARIES.get(folderNode.id) ? '<div class="chosen-sum">' + EscapeHtml(S.FILE_SUMMARIES.get(folderNode.id)!) + "</div>" : "") +
    "<h4>Files (" + folderNode.files.length + ")</h4>" +
    (folderNode.files.length ? '<ul class="filelist">' + folderNode.files.map((fileName, fileOrdinal) => FileLineHtml(nodeIndex, fileName, fileOrdinal)).join("") + "</ul>" : '<p class="hint">no files here</p>') +
    "<h4 class='out'>Imports (" + outgoingEdges.length + ")</h4>" +
    (outgoingEdges.length ? "<ul>" + outgoingEdges.map((edge) => EdgeLineHtml(edge, edge[1])).join("") + "</ul>" : '<p class="hint">nothing local</p>') +
    "<h4 class='in'>Imported by (" + incomingEdges.length + ")</h4>" +
    (incomingEdges.length ? "<ul>" + incomingEdges.map((edge) => EdgeLineHtml(edge, edge[0])).join("") + "</ul>" : '<p class="hint">nothing — a top-level entry</p>');
}

function Select(nodeIndex: number, shouldOutline = true): void
{
  // Choosing a folder, or nothing, ends the file's block and the rest of the selection too.
  ChooseFolder(nodeIndex);
  HideCode();
  // A folder dims everything outside it and its import neighbours. The root holds everything,
  // so choosing it (which a click on the empty ground does) must not fade the whole map.
  S.focusSet = nodeIndex >= 0 && S.NODES[nodeIndex]?.id !== "" ? NeighboursOf(nodeIndex) : null;
  const infoPanel = document.getElementById("info")!;
  infoPanel.classList.toggle("empty", nodeIndex < 0);
  if (nodeIndex < 0)
  {
    SyncHash(null);
    document.getElementById("info-body")!.innerHTML = StatsHtml();
    RenderEdges();
    RenderOutliner();
    return;
  }
  const folderNode = S.NODES[nodeIndex];
  SyncHash(folderNode.id);
  // Glide the camera to the chosen folder, close enough that its files read.
  FrameFolder(folderNode, camera.radius);
  const outgoingEdges = S.EDGES.filter((edge) => edge[0] === folderNode.id).sort((leftEdge, rightEdge) => rightEdge[2] - leftEdge[2]);
  const incomingEdges = S.EDGES.filter((edge) => edge[1] === folderNode.id).sort((leftEdge, rightEdge) => rightEdge[2] - leftEdge[2]);
  Emit("codespace:panel-open", "info");
  document.getElementById("info-body")!.innerHTML = FolderPanelHtml(nodeIndex, folderNode, outgoingEdges, incomingEdges);
  RenderEdges();
  if (shouldOutline)
  {
    RenderOutliner();
  }
}

// The chosen folder and every folder it imports or is imported by.
function NeighboursOf(nodeIndex: number): Set<number>
{
  const id = S.NODES[nodeIndex].id;
  const neighbours = new Set<number>([nodeIndex]);
  for (const [from, to] of S.EDGES)
  {
    if (from === id)
    {
      const neighbourIndex = S.NODES.findIndex((node) => node.id === to);
      if (neighbourIndex >= 0)
      {
        neighbours.add(neighbourIndex);
      }
    }
    if (to === id)
    {
      const neighbourIndex = S.NODES.findIndex((node) => node.id === from);
      if (neighbourIndex >= 0)
      {
        neighbours.add(neighbourIndex);
      }
    }
  }
  return neighbours;
}

// What a click in the info panel asks for: a neighbourhood, a set action, a file, or a crumb.
function HandleInfoClick(target: HTMLElement): void
{
  const around = target.closest("[data-neighbourhood]") as HTMLElement | null;
  if (around !== null)
  {
    void ShowNeighbourhoodAsync(around.dataset.neighbourhood!);
    return;
  }
  if (target.closest("[data-only-selected]"))
  {
    void ChangeViewAsync({ type: "isolate", files: SelectionPaths() });
    return;
  }
  if (target.closest("[data-show-selected]"))
  {
    const files = SelectionPaths().map((path) => ({ path, note: S.FILE_SUMMARIES.get(path) ?? "" }));
    void ChangeViewAsync({ type: "show", shown: { title: "Selected files", note: "", trace: false, files } });
    return;
  }
  if (target.closest("[data-tour]"))
  {
    Emit("codespace:tour");
    return;
  }
  const extra = target.closest("[data-extra]") as HTMLElement | null;
  if (extra !== null)
  {
    const spot = PathIndex().files.get(extra.dataset.extra!);
    if (spot !== undefined)
    {
      SelectFile(spot[0], spot[1]);
    }
    return;
  }
  const drop = target.closest("[data-extradrop]") as HTMLElement | null;
  if (drop !== null)
  {
    RemoveExtraFile(drop.dataset.extradrop!);
    return;
  }
  const block = target.closest("[data-block]") as HTMLElement | null;
  if (block !== null)
  {
    OpenBlockAt(Number(block.dataset.block));
    return;
  }
  const crumb = target.closest("[data-selectfolder]") as HTMLElement | null;
  if (crumb !== null)
  {
    const id = crumb.dataset.selectfolder!;
    Select(S.NODES.findIndex((node) => node.id === id));
    return;
  }
  const open = target.closest("[data-openpath]") as HTMLElement | null;
  if (open !== null)
  {
    OpenFileAsync(open.dataset.openpath!);
  }
  if (target.closest(".repo-path") && S.repoRoot !== "")
  {
    void CopyRepoPathAsync();
  }
}

document.getElementById("info")!.addEventListener("click", (event) =>
{
  HandleInfoClick(event.target as HTMLElement);
});

async function CopyRepoPathAsync(): Promise<void>
{
  await CopyTextAsync(S.repoRoot);
  const note = document.querySelector("#info .repo-path") as HTMLElement | null;
  if (note !== null)
  {
    note.textContent = "copied " + S.repoRoot;
    setTimeout(() => { note.textContent = S.repoRoot; }, 1200);
  }
}

export { Select, SelectFile };
