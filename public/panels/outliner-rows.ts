import { S, isFileVisible, sliceValue } from "../core/state.js";
import { folderOf } from "../core/rules.js";
import type { FileSpot } from "../core/types.js";
import type { GroupAxis } from "../core/filter.js";
import { escapeHtml } from "./code.js";
import { groupColor, groupKeys, groupLabel, isFolded, markQuery, outlineFiles } from "./outliner-model.js";

// Small line icons for the row actions, drawn in the text colour so hover and dimming carry over.
const ICON_EYE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5C4 4.2 5.8 3.5 8 3.5c4.1 0 6.5 4.5 6.5 4.5s-.7 1.3-2 2.6M10 12.2c-.6.2-1.3.3-2 .3-4.1 0-6.5-4.5-6.5-4.5s.5-.9 1.4-1.9"/><path d="M2 2l12 12"/></svg>';

type Seen = "all" | "some" | "none";

// The eye that hides a row in the scene: it shows on hover, and stays put while the row is hidden
// or only partly shown.
function eyeButton(key: string, seen: Seen): string
{
  const label = seen === "all" ? "Hide in the scene" : seen === "some" ? "Some files are hidden; hide the rest" : "Show in the scene";
  return '<button type="button" tabindex="-1" class="oicon oeye' + (seen === "none" ? " on" : seen === "some" ? " part" : "") +
    '" data-eye="' + escapeHtml(key) + '" title="' + label + '" aria-label="' + label + '">' +
    (seen === "none" ? ICON_EYE_OFF : ICON_EYE) + "</button>";
}

// For each folder, how many of the files beneath it the eyes leave visible, counted once per render.
let folderSeen = new Map<string, { visible: number; total: number }>();
function countFolderSeen(): void
{
  folderSeen = new Map();
  for (const item of outlineFiles())
  {
    const visible = isFileVisible(item.path) ? 1 : 0;
    for (let dir = folderOf(item.path); dir !== ""; dir = folderOf(dir))
    {
      const entry = folderSeen.get(dir);
      if (entry) { entry.total++; entry.visible += visible; }
      else folderSeen.set(dir, { visible, total: 1 });
    }
  }
}

// Whether a folder row's files are all, partly, or not at all drawn, as far as the eyes go.
function folderState(value: string): Seen
{
  const entry = folderSeen.get(value);
  if (!entry || entry.visible === 0) return "none";
  return entry.visible === entry.total ? "all" : "some";
}

// The folder block a folder row stands for, or -1 when the map has none by that name.
function folderNode(value: string): number
{
  return S.NODES.findIndex((node) => node.id === value);
}

// A group row. Folder rows choose their folder in the scene when clicked and carry an eye, since the
// filter strip does not cover folders; subsystem and layer rows fold, and their chips sit above the tree.
function groupRow(axis: GroupAxis, value: string, count: number, depth: number, folded: boolean, name = groupLabel(axis, value)): string
{
  const key = axis + ":" + value;
  const seen = axis === "folder" ? folderState(value) : "all";
  const node = axis === "folder" ? folderNode(value) : -1;
  const chosen = node >= 0 && S.selected === node && S.selectedFile < 0;
  return '<div class="orow grp' + (seen === "none" ? " off" : "") + (chosen ? " sel" : "") + '" data-fold="' + escapeHtml(key) + '" data-key="' +
    escapeHtml(key) + '"' + (node >= 0 ? ' data-folder="' + escapeHtml(value) + '"' : "") + ' data-depth="' + depth + '" style="--depth:' + depth + '"' +
    ' role="treeitem" tabindex="-1" aria-expanded="' + String(!folded) + '"' + (chosen ? ' aria-selected="true"' : "") + ">" +
    '<span class="ocaret' + (folded ? "" : " open") + '" data-caret title="' + (folded ? "Open" : "Fold") + ' (Alt-click for everything inside)" aria-hidden="true"></span>' +
    '<span class="odot" style="background:' + groupColor(axis, value) + '"></span>' +
    '<span class="oname" title="' + escapeHtml(axis + ": " + groupLabel(axis, value)) + '">' + escapeHtml(name) + "</span>" +
    '<span class="onum">' + count + "</span>" +
    (axis === "folder" ? eyeButton(key, seen) : "") +
    "</div>";
}

// One coloured dot on a file row: its layer (or a value on another axis), clickable to show only that value.
function sliceDot(axis: GroupAxis, value: string): string
{
  return '<button type="button" tabindex="-1" class="odot oswitch" data-slice="' + axis + '" data-value="' + escapeHtml(value) + '" title="' +
    escapeHtml("Show only " + axis + ": " + groupLabel(axis, value)) + '" aria-label="Filter to this ' + axis + '" style="background:' +
    groupColor(axis, value) + '"></button>';
}

// The dot that names the layer a file sits on, tied to the strip's colours. A file has no subsystem of its own to chip:
// it follows its folder, which the tree and the subsystem rows already show.
function fileDots(path: string): string
{
  const layer = S.FILE_LAYERS.get(path) ?? "";
  return '<span class="odots">' + (layer !== "" ? sliceDot("layer", layer) : "") + "</span>";
}

// One file row: its name, the tag it roles as, the dot for its layer, and its eye.
function fileRow(item: FileSpot, depth: number, terms: string[]): string
{
  const hidden = !isFileVisible(item.path);
  const chosen = (S.selected === item.node && S.selectedFile === item.file) || S.extraFiles.has(item.path);
  const tag = S.FILE_TAGS.get(item.path)?.[0];
  const tagBadge = tag
    ? '<span class="otag" data-tag="' + escapeHtml(tag) + '" title="' + (S.tagFilter === tag ? "Stop filtering to this tag" : "Filter to this tag") + '">' + escapeHtml(tag) + "</span>"
    : "";
  // In the folder tree the name is enough; a flat subsystem or layer group shows the whole path.
  const name = S.outliner.group === "folder" ? item.path.split("/").pop()! : item.path;
  const summary = S.FILE_SUMMARIES.get(item.path);
  let html = '<div class="orow file' + (hidden ? " off" : "") + (chosen ? " sel" : "") + '" data-path="' + escapeHtml(item.path) +
    '" data-key="' + escapeHtml("file:" + item.path) + '" data-depth="' + depth + '" style="--depth:' + depth + '" role="treeitem" tabindex="-1"' +
    (chosen ? ' aria-selected="true"' : "") + ">" +
    '<span class="ocaret" aria-hidden="true"></span><span class="oname" title="' + escapeHtml(item.path + (summary ? "\n" + summary : "")) + '">' +
    markQuery(name, terms) + "</span>" +
    '<span class="ofilemeta">' + tagBadge + fileDots(item.path) + "</span>" +
    eyeButton("file:" + item.path, hidden ? "none" : "all") + "</div>";
  if (terms.length > 0)
  {
    const names = (S.FILE_SYMBOLS.get(item.path) ?? []).filter((symbol) => terms.some((term) => symbol.toLowerCase().includes(term))).slice(0, 6);
    for (const symbol of names)
    {
      html += '<div class="orow" data-depth="' + (depth + 1) + '" style="--depth:' + (depth + 1) + '" data-symbol="' + escapeHtml(symbol) +
        '" data-symbolpath="' + escapeHtml(item.path) + '" data-key="' + escapeHtml("sym:" + item.path + "#" + symbol) +
        '" role="treeitem" tabindex="-1"><span class="ocaret"></span><span class="osym">ƒ ' + markQuery(symbol, terms) + "</span></div>";
    }
  }
  return html;
}

interface FolderNode { path: string; files: FileSpot[]; children: Map<string, FolderNode>; total: number }

// Builds the folder tree the files sit in, so each folder row holds its own files and sub-folders.
function folderTree(files: FileSpot[]): FolderNode
{
  const root: FolderNode = { path: "", files: [], children: new Map(), total: 0 };
  for (const item of files)
  {
    let node = root;
    node.total++;
    const dir = folderOf(item.path);
    if (dir !== "")
    {
      let path = "";
      for (const part of dir.split("/"))
      {
        path = path === "" ? part : path + "/" + part;
        let next = node.children.get(part);
        if (!next) { next = { path, files: [], children: new Map(), total: 0 }; node.children.set(part, next); }
        node = next;
        node.total++;
      }
    }
    node.files.push(item);
  }
  return root;
}

// Draws the folders beneath one node, then its own files. A folder that holds no files itself and
// only one sub-folder is joined with it into one row (src/navigation/), so the tree has no empty hops.
function folderLevel(node: FolderNode, depth: number, terms: string[]): string
{
  let html = "";
  for (const [part, child] of [...node.children].sort(([a], [b]) => a.localeCompare(b)))
  {
    let shown = child, name = part;
    while (shown.files.length === 0 && shown.children.size === 1)
    {
      const [[nextPart, next]] = [...shown.children];
      name += "/" + nextPart;
      shown = next;
    }
    const folded = isFolded("folder:" + shown.path);
    html += groupRow("folder", shown.path, shown.total, depth, folded, name + "/");
    if (!folded) html += folderLevel(shown, depth + 1, terms);
  }
  return html + [...node.files].sort((a, b) => a.path.split("/").pop()!.localeCompare(b.path.split("/").pop()!)).map((item) => fileRow(item, depth, terms)).join("");
}

// Draws files flat under one row per subsystem or layer value, folding each group as a whole.
function groupedLevel(files: FileSpot[], axis: GroupAxis, depth: number, terms: string[]): string
{
  const buckets = new Map<string, FileSpot[]>();
  for (const item of files)
  {
    const value = sliceValue(item.path, axis);
    const bucket = buckets.get(value);
    if (bucket) bucket.push(item);
    else buckets.set(value, [item]);
  }
  let html = "";
  for (const value of groupKeys(axis, [...buckets.keys()]))
  {
    const bucket = buckets.get(value)!.sort((a, b) => a.path.localeCompare(b.path));
    const folded = isFolded(axis + ":" + value);
    html += groupRow(axis, value, bucket.length, depth, folded);
    if (!folded) html += bucket.map((item) => fileRow(item, depth + 1, terms)).join("");
  }
  return html;
}

export { countFolderSeen, folderNode, folderTree, folderLevel, groupedLevel };
