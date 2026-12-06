import { Chosen, S, IsFileVisible, SliceValue } from "../core/state.js";
import { FolderOf } from "../core/rules.js";
import type { IFileSpot } from "../core/types.js";
import type { GroupAxis } from "../core/filter.js";
import { EscapeHtml } from "./code.js";
import { GroupColor, GroupKeys, GroupLabel, IsFolded, MarkQuery, OutlineFiles } from "./outliner-model.js";

// Small line icons for the row actions, drawn in the text colour so hover and dimming carry over.
const ICON_EYE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.5C4 4.2 5.8 3.5 8 3.5c4.1 0 6.5 4.5 6.5 4.5s-.7 1.3-2 2.6M10 12.2c-.6.2-1.3.3-2 .3-4.1 0-6.5-4.5-6.5-4.5s.5-.9 1.4-1.9"/><path d="M2 2l12 12"/></svg>';

type Seen = "all" | "some" | "none";

// The eye that hides a row in the scene: it shows on hover, and stays put while the row is hidden
// or only partly shown.
function EyeButton(key: string, seen: Seen): string
{
  let label: string;
  if (seen === "all")
  {
    label = "Hide in the scene";
  }
  else if (seen === "some")
  {
    label = "Some files are hidden; hide the rest";
  }
  else
  {
    label = "Show in the scene";
  }
  let stateClass = "";
  if (seen === "none")
  {
    stateClass = " on";
  }
  else if (seen === "some")
  {
    stateClass = " part";
  }
  return '<button type="button" tabindex="-1" class="oicon oeye' + stateClass +
    '" data-eye="' + EscapeHtml(key) + '" title="' + label + '" aria-label="' + label + '">' +
    (seen === "none" ? ICON_EYE_OFF : ICON_EYE) + "</button>";
}

interface IFolderSeen
{
  visible: number;
  total: number;
}

// For each folder, how many of the files beneath it the eyes leave visible, counted once per render.
let folderSeen = new Map<string, IFolderSeen>();
function CountFolderSeen(): void
{
  folderSeen = new Map();
  for (const item of OutlineFiles())
  {
    const visible = IsFileVisible(item.path) ? 1 : 0;
    for (let dir = FolderOf(item.path); dir !== ""; dir = FolderOf(dir))
    {
      const entry = folderSeen.get(dir);
      if (entry !== undefined)
      {
        entry.total++;
        entry.visible += visible;
      }
      else
      {
        folderSeen.set(dir, { visible, total: 1 });
      }
    }
  }
}

// Whether a folder row's files are all, partly, or not at all drawn, as far as the eyes go.
function FolderState(value: string): Seen
{
  const entry = folderSeen.get(value);
  if (entry === undefined || entry.visible === 0)
  {
    return "none";
  }
  return entry.visible === entry.total ? "all" : "some";
}

// The folder block a folder row stands for, or -1 when the map has none by that name.
function FolderNodeIndex(value: string): number
{
  return S.NODES.findIndex((node) => node.id === value);
}

// A group row. Folder rows choose their folder in the scene when clicked and carry an eye, since the
// filter strip does not cover folders; subsystem and layer rows fold, and their chips sit above the tree.
function GroupRow(axis: GroupAxis, value: string, count: number, depth: number, folded: boolean, name = GroupLabel(axis, value)): string
{
  const key = axis + ":" + value;
  const seen = axis === "folder" ? FolderState(value) : "all";
  const node = axis === "folder" ? FolderNodeIndex(value) : -1;
  const chosen = node >= 0 && Chosen.node === node && Chosen.file < 0;
  const offClass = seen === "none" ? " off" : "";
  const selectedClass = chosen ? " sel" : "";
  const caretClass = folded ? "" : " open";
  const caretTitle = folded ? "Open" : "Fold";
  return '<div class="orow grp' + offClass + selectedClass + '" data-fold="' + EscapeHtml(key) + '" data-key="' +
    EscapeHtml(key) + '"' + (node >= 0 ? ' data-folder="' + EscapeHtml(value) + '"' : "") + ' data-depth="' + depth + '" style="--depth:' + depth + '"' +
    ' role="treeitem" tabindex="-1" aria-expanded="' + String(!folded) + '"' + (chosen ? ' aria-selected="true"' : "") + ">" +
    '<span class="ocaret' + caretClass + '" data-caret title="' + caretTitle + ' (Alt-click for everything inside)" aria-hidden="true"></span>' +
    '<span class="odot" style="background:' + GroupColor(axis, value) + '"></span>' +
    '<span class="oname" title="' + EscapeHtml(axis + ": " + GroupLabel(axis, value)) + '">' + EscapeHtml(name) + "</span>" +
    '<span class="onum">' + count + "</span>" +
    (axis === "folder" ? EyeButton(key, seen) : "") +
    "</div>";
}

// One coloured dot on a file row: its layer (or a value on another axis), clickable to show only that value.
function SliceDot(axis: GroupAxis, value: string): string
{
  return '<button type="button" tabindex="-1" class="odot oswitch" data-slice="' + axis + '" data-value="' + EscapeHtml(value) + '" title="' +
    EscapeHtml("Show only " + axis + ": " + GroupLabel(axis, value)) + '" aria-label="Filter to this ' + axis + '" style="background:' +
    GroupColor(axis, value) + '"></button>';
}

// The dot that names the layer a file sits on, tied to the strip's colours. A file has no subsystem of its own to chip:
// it follows its folder, which the tree and the subsystem rows already show.
function FileDots(path: string): string
{
  const layer = S.FILE_LAYERS.get(path) ?? "";
  return '<span class="odots">' + (layer !== "" ? SliceDot("layer", layer) : "") + "</span>";
}

// One file row: its name, the tag it roles as, the dot for its layer, and its eye.
function FileRow(item: IFileSpot, depth: number, terms: string[]): string
{
  const hidden = !IsFileVisible(item.path);
  const chosen = (Chosen.node === item.node && Chosen.file === item.file) || Chosen.extras.has(item.path);
  const tag = S.FILE_TAGS.get(item.path)?.[0];
  const tagBadge = tag !== undefined && tag !== ""
    ? '<span class="otag" data-tag="' + EscapeHtml(tag) + '" title="' + (S.tagFilter === tag ? "Stop filtering to this tag" : "Filter to this tag") + '">' + EscapeHtml(tag) + "</span>"
    : "";
  // In the folder tree the name is enough; a flat subsystem or layer group shows the whole path.
  const name = S.outliner.group === "folder" ? item.path.split("/").pop()! : item.path;
  const summary = S.FILE_SUMMARIES.get(item.path);
  let html = '<div class="orow file' + (hidden ? " off" : "") + (chosen ? " sel" : "") + '" data-path="' + EscapeHtml(item.path) +
    '" data-key="' + EscapeHtml("file:" + item.path) + '" data-depth="' + depth + '" style="--depth:' + depth + '" role="treeitem" tabindex="-1"' +
    (chosen ? ' aria-selected="true"' : "") + ">" +
    '<span class="ocaret" aria-hidden="true"></span><span class="oname" title="' + EscapeHtml(item.path + (summary !== undefined && summary !== "" ? "\n" + summary : "")) + '">' +
    MarkQuery(name, terms) + "</span>" +
    '<span class="ofilemeta">' + tagBadge + FileDots(item.path) + "</span>" +
    EyeButton("file:" + item.path, hidden ? "none" : "all") + "</div>";
  if (terms.length > 0)
  {
    const names = (S.FILE_SYMBOLS.get(item.path) ?? []).filter((symbol) => terms.some((term) => symbol.toLowerCase().includes(term))).slice(0, 6);
    for (const symbol of names)
    {
      html += '<div class="orow" data-depth="' + (depth + 1) + '" style="--depth:' + (depth + 1) + '" data-symbol="' + EscapeHtml(symbol) +
        '" data-symbolpath="' + EscapeHtml(item.path) + '" data-key="' + EscapeHtml("sym:" + item.path + "#" + symbol) +
        '" role="treeitem" tabindex="-1"><span class="ocaret"></span><span class="osym">ƒ ' + MarkQuery(symbol, terms) + "</span></div>";
    }
  }
  return html;
}

interface IFolderNode
{
  path: string;
  files: IFileSpot[];
  children: Map<string, IFolderNode>;
  total: number;
}

// Builds the folder tree the files sit in, so each folder row holds its own files and sub-folders.
function FolderTree(files: IFileSpot[]): IFolderNode
{
  const root: IFolderNode = { path: "", files: [], children: new Map(), total: 0 };
  for (const item of files)
  {
    let node = root;
    node.total++;
    const dir = FolderOf(item.path);
    if (dir !== "")
    {
      let path = "";
      for (const part of dir.split("/"))
      {
        path = path === "" ? part : path + "/" + part;
        let next = node.children.get(part);
        if (next === undefined)
        {
          next = { path, files: [], children: new Map(), total: 0 };
          node.children.set(part, next);
        }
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
function FolderLevel(node: IFolderNode, depth: number, terms: string[]): string
{
  let html = "";
  for (const [part, child] of [...node.children].sort(([firstPart], [secondPart]) => firstPart.localeCompare(secondPart)))
  {
    let shown = child;
    let name = part;
    while (shown.files.length === 0 && shown.children.size === 1)
    {
      const [[nextPart, next]] = [...shown.children];
      name += "/" + nextPart;
      shown = next;
    }
    const folded = IsFolded("folder:" + shown.path);
    html += GroupRow("folder", shown.path, shown.total, depth, folded, name + "/");
    if (!folded)
    {
      html += FolderLevel(shown, depth + 1, terms);
    }
  }
  return html + [...node.files].sort((first, second) => first.path.split("/").pop()!.localeCompare(second.path.split("/").pop()!)).map((item) => FileRow(item, depth, terms)).join("");
}

// Draws files flat under one row per subsystem or layer value, folding each group as a whole.
function GroupedLevel(files: IFileSpot[], axis: GroupAxis, depth: number, terms: string[]): string
{
  const buckets = new Map<string, IFileSpot[]>();
  for (const item of files)
  {
    const value = SliceValue(item.path, axis);
    const bucket = buckets.get(value);
    if (bucket !== undefined)
    {
      bucket.push(item);
    }
    else
    {
      buckets.set(value, [item]);
    }
  }
  let html = "";
  for (const value of GroupKeys(axis, [...buckets.keys()]))
  {
    const bucket = buckets.get(value)!.sort((first, second) => first.path.localeCompare(second.path));
    const folded = IsFolded(axis + ":" + value);
    html += GroupRow(axis, value, bucket.length, depth, folded);
    if (!folded)
    {
      html += bucket.map((item) => FileRow(item, depth + 1, terms)).join("");
    }
  }
  return html;
}

export { CountFolderSeen, FolderNodeIndex, FolderTree, FolderLevel, GroupedLevel };
