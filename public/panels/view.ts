import { Api } from "../net/endpoint.js";
import { Emit, On } from "../core/events.js";
import { S, RenderEdges, PathIndex, RevealFiles } from "../core/state.js";
import { V3, camera } from "../render/scene.js";
import { Select, SelectFile, SetSelection } from "./info.js";
import { RenderOutliner } from "./outliner.js";
import { EscapeHtml } from "./code.js";
import { RefreshGraphAsync } from "./live.js";
import { SetSpin } from "./toolbar.js";
import { Build } from "../render/city.js";
import { RecenterTarget } from "../render/meshes.js";
import { RouteTargets } from "../render/route.js";
import { NoteActivity, OpenForShown } from "../render/agent.js";
import { ROUTE_HUES } from "../render/route.js";
import type { IFileRecord, ITrace } from "../core/types.js";
import { MarkGlyphs, MarkShapes, type IMark } from "../data/marks.js";

import type { IShown } from "../data/shown.js";

const panel = document.getElementById("showing")!;
const body = document.getElementById("showing-body")!;

/* ------------------------------------------------------------ showing ---- */

// Lists what is shown beside the map: the heading and note, then each file, numbered when it is a route.
function RenderShowing(): void
{
  const shown = S.trace;
  panel.hidden = shown === null;
  document.body.classList.toggle("showing-route", shown !== null);
  if (shown === null)
  {
    body.innerHTML = "";
    return;
  }
  const knownFiles = PathIndex().files;
  // The step each file first appears at, and the imports between the shown files, so each step can
  // say which of the others it uses and which use it.
  const stepByPath = new Map<string, number>();
  for (const [step, path] of shown.paths.entries())
  {
    if (!stepByPath.has(path))
    {
      stepByPath.set(path, step);
    }
  }
  const usesByPath = new Map<string, string[]>(), usedByPath = new Map<string, string[]>();
  for (const [from, to] of S.FILE_EDGES)
  {
    if (from === to || !stepByPath.has(from) || !stepByPath.has(to))
    {
      continue;
    }
    (usesByPath.get(from) ?? usesByPath.set(from, []).get(from)!).push(to);
    (usedByPath.get(to) ?? usedByPath.set(to, []).get(to)!).push(from);
  }
  const NameOfPath = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
  const LinksFor = (paths: string[] | undefined): string =>
  {
    return (paths ?? [])
      .sort((first, second) => stepByPath.get(first)! - stepByPath.get(second)!)
      .map((path) =>
      {
        return '<a href="#" class="path ref" data-path="' + EscapeHtml(path) + '">' +
          (shown.trace ? (stepByPath.get(path)! + 1) + " " : "") + EscapeHtml(NameOfPath(path)) + "</a>";
      })
      .join(", ");
  };
  const rowItems = shown.paths.map((path, step) =>
  {
    const note = shown.notes[step];
    const block = shown.blocks[step] ?? "";
    const summary = S.FILE_SUMMARIES.get(path);
    const locationLabels = [S.FILE_LAYERS.get(path), S.FILE_SUBSYSTEMS.get(path), ...(S.FILE_TAGS.get(path) ?? [])].filter(Boolean) as string[];
    const usesHtml = LinksFor(usesByPath.get(path)), usedByHtml = LinksFor(usedByPath.get(path));
    return "<li>" + (shown.trace ? '<span class="step">' + (step + 1) + "</span>" : '<span class="dot"></span>') +
      "<div>" + (knownFiles.has(path) ? '<a href="#" class="path" data-path="' + EscapeHtml(path) + '">' + EscapeHtml(path) + "</a>" : "<code>" + EscapeHtml(path) + "</code>") +
      (block !== "" ? '<p class="block"><span>Block:</span> <code>' + EscapeHtml(block) + "</code></p>" : "") +
      (locationLabels.length > 0 ? '<p class="where">' + EscapeHtml(locationLabels.join(" · ")) + "</p>" : "") +
      (note !== "" && note !== summary ? '<p class="what">' + EscapeHtml(note) + "</p>" : "") +
      (summary ? '<p class="summary"><span>The file:</span> ' + EscapeHtml(summary) + "</p>" : "") +
      (usesHtml ? '<p class="links"><span>Uses</span> ' + usesHtml + "</p>" : "") +
      (usedByHtml ? '<p class="links"><span>Used by</span> ' + usedByHtml + "</p>" : "") + "</div></li>";
  });
  const list = shown.paths.length === 0 ? "" : (shown.trace ? "<ol>" : "<ul>") + rowItems.join("") + (shown.trace ? "</ol>" : "</ul>");
  body.innerHTML = (shown.title ? "<h3>" + EscapeHtml(shown.title) + "</h3>" : "") +
    (shown.note ? '<p class="about">' + EscapeHtml(shown.note) + "</p>" : "") + list + MarksHtml(shown, knownFiles);
}

// The marks and links an agent drew on the map, each with the full text the map clips. Marks are
// numbered like steps, and a mark on a file or a step selects that file when its row is clicked.
function MarksHtml(shown: ITrace, knownFiles: ReadonlyMap<string, unknown>): string
{
  if (shown.marks.length === 0 && shown.links.length === 0)
  {
    return "";
  }
  const concepts = shown.concepts;
  // The key to the shapes: what each shape stands for, in the order the shapes are listed, in its concept's color.
  const worn = MarkShapes.filter((shape) => concepts[shape] !== undefined);
  const key = worn.length === 0 ? "" :
    '<h4 class="marks-title">Shapes</h4><ul class="marks key">' + worn.map((shape) =>
      '<li><span class="glyph" style="color:' + ROUTE_HUES[MarkShapes.indexOf(shape) % ROUTE_HUES.length] + '" title="' + EscapeHtml(shape) + '">' +
      MarkGlyphs[shape] + "</span> " + EscapeHtml(concepts[shape]!) + "</li>").join("") + "</ul>";
  // The file a mark sits on, when it sits on one the map knows: a file anchor, or the file at a step.
  const pathOf = (mark: IMark): string | null =>
    "file" in mark.at ? mark.at.file : "step" in mark.at ? shown.paths[mark.at.step] ?? null : null;
  const rows = shown.marks.map((mark, index) =>
  {
    const concept = concepts[mark.shape];
    const wear = concept !== undefined ? concept + " (" + mark.shape + ")" : mark.shape;
    const path = pathOf(mark);
    const known = path !== null && knownFiles.has(path);
    const link = known ? '<a href="#" class="path" data-path="' + EscapeHtml(path!) + '">' + EscapeHtml(path!) + "</a>" : null;
    const place = "datum" in mark.at ? "data " + EscapeHtml(mark.at.datum) :
      "step" in mark.at ? "step " + (mark.at.step + 1) + (link !== null ? " (" + link + ")" : "") :
      (link !== null ? link : EscapeHtml(mark.at.file));
    return "<li" + (known ? ' class="mark-row" data-path="' + EscapeHtml(path!) + '"' : "") + '><span class="step">' + (index + 1) + "</span><div>" +
      '<p class="mark-head"><span class="glyph" style="color:' + ROUTE_HUES[MarkShapes.indexOf(mark.shape) % ROUTE_HUES.length] + '" title="' + EscapeHtml(mark.shape) + '">' +
      MarkGlyphs[mark.shape] + "</span> <b>" + EscapeHtml(mark.id) + "</b></p>" +
      (mark.means !== "" ? '<p class="what">' + EscapeHtml(mark.means) + "</p>" : "") +
      '<p class="where">' + EscapeHtml(wear) + " · " + place + "</p></div></li>";
  });
  const arrows = shown.links.map((link) =>
    "<li>" + EscapeHtml(link.from) + " \u2192 " + EscapeHtml(link.to) + ": " + EscapeHtml(link.means) + "</li>");
  return key +
    (rows.length > 0 ? '<h4 class="marks-title">Marks</h4><ul class="marks">' + rows.join("") + "</ul>" : "") +
    (arrows.length > 0 ? '<h4 class="marks-title">Links</h4><ul class="marks links">' + arrows.join("") + "</ul>" : "");
}

// A click on a path link, or anywhere on a mark row that sits on a file, selects that file.
body.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;
  const link = target.closest("a.path, li[data-path]") as HTMLElement | null;
  if (link === null)
  {
    return;
  }
  event.preventDefault();
  const path = link.dataset.path ?? (link.closest("li[data-path]") as HTMLElement | null)?.dataset.path;
  const spot = path === undefined ? undefined : PathIndex().files.get(path);
  if (spot !== undefined)
  {
    SelectFile(spot[0], spot[1]);
  }
});

// A step in the rail beside a traced path selects its file, like a click on the block.
document.getElementById("labels")!.addEventListener("click", (event) =>
{
  const row = (event.target as HTMLElement).closest("#trace-rail li[data-path]") as HTMLElement | null;
  if (row === null)
  {
    return;
  }
  const spot = PathIndex().files.get(row.dataset.path!);
  if (spot !== undefined)
  {
    SelectFile(spot[0], spot[1]);
  }
});

// Lights up what a tool asked for, and brings the camera's aim to it.
function Show(shown: IShown): void
{
  Emit("codespace:panel-open", "showing");
  const paths = shown.files.map((file) => file.path);
  // Showing files an eye hid brings them back, so a route or a set is never asked for and then invisible.
  if (RevealFiles(paths))
  {
    Build();
    RenderOutliner();
  }
  S.trace = {
    paths, set: new Set(paths),
    notes: shown.files.map((file) => file.note),
    blocks: shown.files.map((file) => file.block ?? ""),
    marks: shown.marks ?? [], links: shown.links ?? [], concepts: shown.concepts ?? {},
    trace: shown.trace, title: shown.title, note: shown.note,
  };
  RenderShowing();
  RenderEdges();
  RouteTargets();
  // On the campus a file outside the open operation is a speck, so the operation that holds the files opens
  // and its own framing runs instead of framing the specks.
  if (paths.length > 0 && OpenForShown(paths))
  {
    return;
  }
  const spots = S.trace.paths.map((path) => S.fileRecords.get(path)).filter((rec): rec is IFileRecord => rec !== undefined).map((rec) => rec.target);
  if (spots.length > 0)
  {
    // A route can spread across the city, so frame the whole of it rather than the old close radius.
    FrameSpots(spots);
  }
}

// Frames a set of points: from further back the more they spread, and never closer than the old radius.
function FrameSpots(spots: BABYLON.Vector3[]): void
{
  let min = spots[0].clone(), max = spots[0].clone();
  for (const spot of spots.slice(1))
  {
    min = V3.Minimize(min, spot);
    max = V3.Maximize(max, spot);
  }
  SetSpin(false);
  S.camGoal = { target: V3.Center(min, max), radius: Math.max(10, Math.min(120, V3.Distance(min, max) * 1.4 + 2)) };
}

function Clear(): void
{
  S.trace = null;
  RouteTargets();
  RenderShowing();
  RenderEdges();
  Emit("codespace:panel-closed", "showing");
}

// Chooses several files at once, as a tool asks, and brings the whole selection into view. A
// selection that arrives before the first graph is built waits for it.
let pendingSelection: string[] | null = null;
function SelectMany(paths: string[] | null): void
{
  if (paths === null || paths.length === 0)
  {
    SetSelection([]);
    return;
  }
  if (S.NODES.length === 0)
  {
    pendingSelection = [...paths];
    return;
  }
  SetSelection(paths);
  const fileRecords = paths.map((path) => S.fileRecords.get(path)).filter((rec): rec is IFileRecord => rec !== undefined);
  if (fileRecords.length < 2)
  {
    return;
  }
  // Fit the whole selection: a spread-out set is framed from further back, never kept at a close
  // radius that would leave most of it off screen.
  FrameSpots(fileRecords.map((rec) => rec.target));
}

// Narrows the scene to an ad-hoc set of files, or clears that narrowing with null. Isolation is a
// filter, so the city, the Outliner, and the strands all rebuild as they do for a tag or a chip.
function Isolate(paths: string[] | null): void
{
  S.isolatedFiles = paths === null || paths.length === 0 ? null : new Set(paths);
  Build();
  RecenterTarget();
  RenderOutliner();
  RenderEdges();
}

document.getElementById("showing-clear")!.addEventListener("click", () =>
{
  Clear();
  // Tell the server too, so a page opened later does not light the files again. It may refuse, from a
  // page that is not on the machine running it; the page is cleared either way.
  fetch(Api("view"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "clear" }) }).catch(() => {});
});

// Selects a file or folder and glides the camera to it.
function Focus(path: string): void
{
  const { files, folders } = PathIndex();
  let target: BABYLON.Vector3 | null = null;
  if (files.has(path))
  {
    const spot = files.get(path)!;
    SelectFile(spot[0], spot[1]);
    const fileRecord = S.fileRecords.get(path);
    if (fileRecord !== undefined)
    {
      target = fileRecord.target;
    }
  }
  else if (folders.has(path))
  {
    const folderIndex = folders.get(path)!;
    Select(folderIndex);
    const folderNode = S.NODES[folderIndex];
    if (folderNode.cx !== undefined)
    {
      target = new V3(folderNode.cx, folderNode.topY!, folderNode.cz!);
    }
  }
  if (target === null)
  {
    return;
  }
  SetSpin(false);
  S.camGoal = { target, radius: Math.max(9, Math.min(camera.radius, 28)) };
}

/* ------------------------------------------------------------- events ---- */

// The server streams what tools ask for. EventSource reconnects by itself, and the server
// tells a page that connects late what is already being shown.
const events = new EventSource(Api("view/events"));
events.onmessage = (message) =>
{
  const event = JSON.parse(message.data);
  if (event.type === "show") Show(event.shown);
  else if (event.type === "isolate") Isolate(event.files ?? null);
  else if (event.type === "select") SelectMany(event.files ?? null);
  else if (event.type === "clear") Clear();
  else if (event.type === "focus") Focus(event.path);
  // A tool drives the design view too: the campus opens what it names, and the lens and the
  // filter strip follow. The design view listens for these, so one page follows what another page sees.
  else if (event.type === "open") Emit("codespace:design-open", { kind: event.kind, name: event.name ?? "" });
  else if (event.type === "lens") Emit("codespace:design-lens", event.lens);
  else if (event.type === "filter") Emit("codespace:design-filter", { subsystems: event.subsystems ?? [], layers: event.layers ?? [] });
  else if (event.type === "architecture")
  {
    S.graphSignature = ""
    RefreshGraphAsync().then(RenderShowing)
    Emit("codespace:architecture")
  }
  else if (event.type === "repo") location.reload();
  else if (event.type === "activity")
  {
    NoteActivity(event.activity)
    Emit("codespace:activity", event.activity)
  }
};

// A page whose host refuses view writes makes the change here alone (see viewcall.ts).
On("codespace:view", (change) =>
{
  if (change.type === "show") Show(change.shown);
  else if (change.type === "isolate") Isolate(change.files);
  else if (change.type === "select") SelectMany(change.files);
  else if (change.type === "clear") Clear();
  else if (change.type === "open") Emit("codespace:design-open", { kind: change.kind, name: change.name });
  else if (change.type === "lens") Emit("codespace:design-lens", change.lens);
  else if (change.type === "filter") Emit("codespace:design-filter", { subsystems: change.subsystems, layers: change.layers });
});

// The agents panel leads to a file the same way a tool does.
export { Focus as focusPath };

// A redraw can change which files exist, so refresh the list's links too.
On("codespace:built", () =>
{
  if (pendingSelection !== null)
  {
    const paths = pendingSelection;
    pendingSelection = null;
    SelectMany(paths);
  }
  RenderShowing();
});
