import { S, colorFor, copyText, filePath, pathIndex, render, renderEdges } from "../core/state.js";
import { camera, frameFile, frameFolder } from "../render/scene.js";
import { labelFor } from "../core/rules.js";
import { displayName } from "../data/repo.js";
import { showNeighbourhood } from "../data/neighbourhood.js";
import { changeView } from "../net/viewcall.js";
import { escapeHtml } from "./code.js";
import { hideCode, openBlockAt, openFile, showBlocks } from "./blocks.js";
import { renderOutliner } from "./outliner.js";

// Keeps the address bar in step with the choice, so a view can be shared or reloaded.
function syncHash(path: string | null): void
{
  const encoded = path === null ? "" : path.split("/").map((part) => encodeURIComponent(part)).join("/");
  const next = encoded === "" ? location.pathname + location.search : "#" + encoded;
  if (location.pathname + location.search + location.hash !== next) history.replaceState(null, "", next);
}

// A path as a row of clickable folders, ending in the file or folder itself.
function crumbsHtml(path: string, file: boolean): string
{
  const parts = path === "" ? [] : path.split("/");
  const folders = file ? parts.slice(0, -1) : parts;
  const rows: string[] = ['<a class="crumb" data-selectfolder="">(root)</a>'];
  let acc = "";
  folders.forEach((part, index) =>
  {
    acc = acc ? acc + "/" + part : part;
    const here = !file && index === folders.length - 1 ? " here" : "";
    rows.push('<span class="crumb-sep">/</span><a class="crumb' + here + '" data-selectfolder="' + escapeHtml(acc) + '">' + escapeHtml(part) + "</a>");
  });
  if (file) rows.push('<span class="crumb-sep">/</span><span class="crumb here">' + escapeHtml(parts[parts.length - 1]!) + "</span>");
  return '<nav class="crumbs">' + rows.join("") + "</nav>";
}

function chosenFilePath(): string | null
{
  return S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
}

function selectionPaths(): string[]
{
  const primary = chosenFilePath();
  return primary === null ? [] : [primary, ...S.extraFiles];
}

// Adds a file to the selection with a shift-click, or takes it out again. The file chosen first
// stays the one whose blocks are open, so its rail and floors do not move under the pointer.
export function toggleFileSelection(nodeIndex: number, fileIndex: number): void
{
  const path = filePath(nodeIndex, fileIndex);
  const primary = chosenFilePath();
  if (primary === null) { selectFile(nodeIndex, fileIndex); return; }
  if (primary === path) return;
  if (S.extraFiles.has(path)) S.extraFiles.delete(path);
  else S.extraFiles.add(path);
  renderSelection();
  renderOutliner();
  renderEdges();
  render();
}

// Takes one extra file out of the selection, keeping the one whose blocks are open.
function removeExtraFile(path: string): void
{
  if (!S.extraFiles.delete(path)) return;
  renderSelection();
  renderOutliner();
  renderEdges();
  render();
}

export function setSelection(paths: readonly string[]): void
{
  const found: Array<[number, number]> = [];
  for (const path of paths)
  {
    const spot = pathIndex().files.get(path);
    if (spot !== undefined && found.some(([node, at]) => node === spot[0] && at === spot[1]) === false) found.push(spot);
  }
  if (found.length === 0) { select(-1); return; }
  selectFile(found[0][0], found[0][1]);
  for (const [node, at] of found.slice(1)) S.extraFiles.add(filePath(node, at));
  renderSelection();
  renderOutliner();
  renderEdges();
  render();
}

// The chosen file's panel lists the other files in the selection, each one a click away or
// removed by its cross.
function selectionHtml(): string
{
  if (S.extraFiles.size === 0) return "";
  const rows = [...S.extraFiles].map((path) =>
  {
    const summary = S.FILE_SUMMARIES.get(path);
    return '<li class="selrow"><button type="button" class="selopen" data-extra="' + escapeHtml(path) + '">' +
      escapeHtml(path.split("/").pop()!) + "</button>" +
      '<button type="button" class="seldrop" data-extradrop="' + escapeHtml(path) + '" title="Remove from the selection" aria-label="Remove from the selection">✕</button>' +
      (summary ? '<span class="selsum">' + escapeHtml(summary) + "</span>" : "") + "</li>";
  }).join("");
  return '<div class="selhead">Also selected <span>' + S.extraFiles.size + "</span>" +
    '<button type="button" class="chosen-act selonly" data-only-selected title="Draw only the selected files, and hide every other file">Only these</button>' +
    '<button type="button" class="chosen-act selonly" data-show-selected title="Light up the selected files as a set, listed in the Showing panel">Show as set</button>' +
    '</div><ul class="sellist">' + rows + "</ul>";
}

export function renderSelection(): void
{
  const box = document.getElementById("selection");
  if (box) box.innerHTML = selectionHtml();
}

// Chooses one file box: the folder stays chosen, and the panel shows what the file declares —
// its functions and variables — read from its source.
function selectFile(nodeIndex: number, fileIndex: number): void
{
  // The outliner is drawn once, below, for the file; drawing it for the folder first would scroll
  // the tree to the folder's row and shift the rows under the pointer between two clicks.
  select(nodeIndex, false);
  S.selectedFile = fileIndex;
  render();

  const path = filePath(nodeIndex, fileIndex);
  syncHash(path);
  const rec = S.fileRecords.get(path);
  if (rec) frameFile(rec);
  const uses = S.FILE_EDGES.filter(([from]) => from === path).length;
  const usedBy = S.FILE_EDGES.filter(([, to]) => to === path).length;
  const lines = S.FILE_LINES.get(path);
  const tags = S.FILE_TAGS.get(path);
  const summary = S.FILE_SUMMARIES.get(path);
  document.getElementById("info-body")!.innerHTML =
    crumbsHtml(path, true) +
    '<div class="chosen-file">' +
      '<div class="chosen-name open" data-openpath="' + escapeHtml(path) + '">' + escapeHtml(path.split("/").pop()!) + "</div>" +
      '<div class="chosen-meta">' + (lines ? lines + " lines · " : "") +
      "uses " + uses + " · used by " + usedBy + "</div>" +
      '<div class="chosen-acts"><button type="button" class="chosen-act" data-neighbourhood="' + escapeHtml(path) + '" title="Keep only this file and what it imports or is imported by">Neighbourhood</button></div>' +
      (tags ? '<div class="chosen-tags">' + escapeHtml(tags.join(" · ")) + "</div>" : "") +
      (summary ? '<div class="chosen-sum">' + escapeHtml(summary) + "</div>" : "") +
    "</div>" +
    '<div id="selection">' + selectionHtml() + "</div>" +
    '<div id="symbols"><p class="hint">reading…</p></div>';
  showBlocks(path);
  renderOutliner();
}

document.getElementById("info")!.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;
  const around = target.closest("[data-neighbourhood]") as HTMLElement | null;
  if (around) { void showNeighbourhood(around.dataset.neighbourhood!); return; }
  if (target.closest("[data-only-selected]")) { void changeView({ type: "isolate", files: selectionPaths() }); return; }
  if (target.closest("[data-show-selected]"))
  {
    const files = selectionPaths().map((path) => ({ path, note: S.FILE_SUMMARIES.get(path) ?? "" }));
    void changeView({ type: "show", shown: { title: "Selected files", note: "", trace: false, files } });
    return;
  }
  if (target.closest("[data-tour]")) { window.dispatchEvent(new Event("codespace:tour")); return; }
  const extra = target.closest("[data-extra]") as HTMLElement | null;
  if (extra)
  {
    const spot = pathIndex().files.get(extra.dataset.extra!);
    if (spot) selectFile(spot[0], spot[1]);
    return;
  }
  const drop = target.closest("[data-extradrop]") as HTMLElement | null;
  if (drop) { removeExtraFile(drop.dataset.extradrop!); return; }
  const block = target.closest("[data-block]") as HTMLElement | null;
  if (block)
  {
    openBlockAt(Number(block.dataset.block));
    return;
  }
  const crumb = target.closest("[data-selectfolder]") as HTMLElement | null;
  if (crumb)
  {
    const id = crumb.dataset.selectfolder!;
    select(S.NODES.findIndex((n) => n.id === id));
    return;
  }
  const open = target.closest("[data-openpath]") as HTMLElement | null;
  if (open) openFile(open.dataset.openpath!);
  if (target.closest(".repo-path") && S.repoRoot !== "") void copyRepoPath();
});

async function copyRepoPath(): Promise<void>
{
  await copyText(S.repoRoot);
  const note = document.querySelector("#info .repo-path") as HTMLElement | null;
  if (note) { note.textContent = "copied " + S.repoRoot; setTimeout(() => { note.textContent = S.repoRoot; }, 1200); }
}

// The chosen folder and every folder it imports or is imported by.
function neighboursOf(i: number): Set<number>
{
  const id = S.NODES[i].id;
  const set = new Set([i]);
  S.EDGES.forEach(([from, to]) =>
  {
    if (from === id) { const j = S.NODES.findIndex((n) => n.id === to); if (j >= 0) set.add(j); }
    if (to === id) { const j = S.NODES.findIndex((n) => n.id === from); if (j >= 0) set.add(j); }
  });
  return set;
}

// The repository at a glance, shown until something is chosen, with the keys worth knowing.
function statsHtml(): string
{
  const folders = Math.max(0, S.NODES.length - 1);
  const files = S.NODES.reduce((sum, n) => sum + n.files.length, 0);
  const lines = [...S.FILE_LINES.values()].reduce((sum, count) => sum + count, 0);
  const stat = (value: string, label: string) => '<div class="stat"><b>' + value + "</b><span>" + label + "</span></div>";
  return '<div class="empty-head"><h3 class="empty-title">' + escapeHtml(S.repoName) + "</h3>" +
    '<p class="hint repo-path" title="Click to copy the path, to tell your agent">' + escapeHtml(S.repoRoot || "reading…") + "</p>" +
    "</div>" +
    '<p class="hint how"><span class="key-only">Click a block to trace it, or press <kbd>/</kbd> to search.</span>' +
    '<span class="touch-only">Tap a block to trace it, or search above.</span></p>' +
    '<p class="hint how"><button type="button" class="chosen-act" data-tour title="Walk through the repository from its entry points">Start here</button> New to this code? Take the tour.</p>' +
    (S.undescribed > 0 ? '<p class="hint note"><b>' + S.undescribed.toLocaleString() + "</b> file" +
      (S.undescribed === 1 ? " is" : "s are") + " not described yet.</p>" : "") +
    S.ARCH_NOTES.map((note) => '<p class="hint note">' + escapeHtml(note) + "</p>").join("") +
    '<div class="stats">' + stat(String(folders), "folders") + stat(String(files), "files") +
    stat(String(S.FILE_LINES.size), "code files") + stat(lines.toLocaleString(), "lines") +
    stat(String(S.FILE_EDGES.length), "imports") + "</div>" +
    '<div class="keys key-only"><span><kbd>Space</kbd> design</span><span><kbd>/</kbd> search</span>' +
    "<span><kbd>F</kbd> frame</span><span><kbd>R</kbd> reset</span><span><kbd>?</kbd> keys</span></div>";
}

function select(i: number, outline = true): void
{
  S.selected = i;
  S.selectedFile = -1;
  // Choosing a folder, or nothing, ends the file's block and the rest of the selection too.
  S.extraFiles.clear();
  S.selectedBlock = -1;
  hideCode();
  // A folder dims everything outside it and its import neighbours. The root holds everything,
  // so choosing it (which a click on the empty ground does) must not fade the whole map.
  S.focusSet = i >= 0 && S.NODES[i]?.id !== "" ? neighboursOf(i) : null;
  const info = document.getElementById("info")!;
  info.classList.toggle("empty", i < 0);
  if (i < 0)
  {
    syncHash(null);
    document.getElementById("info-body")!.innerHTML = statsHtml();
    renderEdges();
    renderOutliner();
    return;
  }
  const n = S.NODES[i];
  syncHash(n.id);
  // Glide the camera to the chosen folder, close enough that its files read.
  frameFolder(n, camera.radius);
  const outs = S.EDGES.filter((e) => e[0] === n.id).sort((a, b) => b[2] - a[2]);
  const ins = S.EDGES.filter((e) => e[1] === n.id).sort((a, b) => b[2] - a[2]);
  const line = (e: [string, string, number], target: string) => "<li>" + escapeHtml(target) + '<span class="n">' + e[2] + "</span></li>";
  const fileLine = (name: string, fileIndex: number) =>
  {
    const path = filePath(i, fileIndex);
    const tags = S.FILE_TAGS.get(path);
    const summary = S.FILE_SUMMARIES.get(path);
    return '<li class="fileref"><b class="open" data-openpath="' + escapeHtml(path) + '">' + escapeHtml(name) + "</b>" +
      (tags ? ' <span class="tags">' + escapeHtml(tags.join(" · ")) + "</span>" : "") +
      (summary ? '<div class="sum">' + escapeHtml(summary) + "</div>" : "") + "</li>";
  };
  window.dispatchEvent(new CustomEvent("codespace:panel-open", { detail: "info" }));
  document.getElementById("info-body")!.innerHTML =
    crumbsHtml(n.id, false) +
    "<h3>" + escapeHtml(displayName(n.id)) + "</h3>" +
    '<div class="layer" style="color:' + colorFor(n.layer) + '">' + labelFor(n.layer) + "</div>" +
    (S.FILE_SUMMARIES.get(n.id) ? '<div class="chosen-sum">' + escapeHtml(S.FILE_SUMMARIES.get(n.id)!) + "</div>" : "") +
    "<h4>Files (" + n.files.length + ")</h4>" +
    (n.files.length ? '<ul class="filelist">' + n.files.map(fileLine).join("") + "</ul>" : '<p class="hint">no files here</p>') +
    "<h4 class='out'>Imports (" + outs.length + ")</h4>" +
    (outs.length ? "<ul>" + outs.map((e) => line(e, e[1])).join("") + "</ul>" : '<p class="hint">nothing local</p>') +
    "<h4 class='in'>Imported by (" + ins.length + ")</h4>" +
    (ins.length ? "<ul>" + ins.map((e) => line(e, e[0])).join("") + "</ul>" : '<p class="hint">nothing — a top-level entry</p>');
  renderEdges();
  if (outline) renderOutliner();
}

export { select, selectFile };
