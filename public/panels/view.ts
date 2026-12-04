import { api } from "../net/endpoint.js";
import { S, V3, camera, renderEdges, pathIndex, revealFiles } from "../core/state.js";
import { select, selectFile, renderOutliner, setSelection } from "./panels.js";
import { escapeHtml } from "./code.js";
import { refreshGraph, setSpin } from "./controls.js";
import { build } from "../render/city.js";
import { recenterTarget } from "../render/meshes.js";
import { routeTargets } from "../render/route.js";
import { noteActivity } from "../render/agent.js";
import type { FileRecord } from "../core/types.js";

import type { IShown } from "../data/shown.js";
import { LocalViewEvent, type ViewChange } from "../net/viewcall.js";

const panel = document.getElementById("showing")!;
const body = document.getElementById("showing-body")!;

/* ------------------------------------------------------------ showing ---- */

// Lists what is shown beside the map: the heading and note, then each file, numbered when it is a route.
function renderShowing(): void
{
  const shown = S.trace;
  panel.hidden = shown === null;
  document.body.classList.toggle("showing-route", shown !== null);
  if (shown === null) { body.innerHTML = ""; return; }
  const known = pathIndex().files;
  // The step each file first appears at, and the imports between the shown files, so each step can
  // say which of the others it uses and which use it.
  const stepOf = new Map<string, number>();
  shown.paths.forEach((path, step) => { if (!stepOf.has(path)) stepOf.set(path, step); });
  const uses = new Map<string, string[]>(), usedBy = new Map<string, string[]>();
  for (const [from, to] of S.FILE_EDGES)
  {
    if (from === to || !stepOf.has(from) || !stepOf.has(to)) continue;
    (uses.get(from) ?? uses.set(from, []).get(from)!).push(to);
    (usedBy.get(to) ?? usedBy.set(to, []).get(to)!).push(from);
  }
  const name = (path: string) => path.slice(path.lastIndexOf("/") + 1);
  const links = (paths: string[] | undefined) => (paths ?? [])
    .sort((x, y) => stepOf.get(x)! - stepOf.get(y)!)
    .map((path) => '<a href="#" class="path ref" data-path="' + escapeHtml(path) + '">' +
      (shown.trace ? (stepOf.get(path)! + 1) + " " : "") + escapeHtml(name(path)) + "</a>").join(", ");
  const rows = shown.paths.map((path, step) =>
  {
    const note = shown.notes[step];
    const summary = S.FILE_SUMMARIES.get(path);
    const where = [S.FILE_LAYERS.get(path), S.FILE_SUBSYSTEMS.get(path), ...(S.FILE_TAGS.get(path) ?? [])].filter(Boolean) as string[];
    const out = links(uses.get(path)), into = links(usedBy.get(path));
    return "<li>" + (shown.trace ? '<span class="step">' + (step + 1) + "</span>" : '<span class="dot"></span>') +
      "<div>" + (known.has(path) ? '<a href="#" class="path" data-path="' + escapeHtml(path) + '">' + escapeHtml(path) + "</a>" : "<code>" + escapeHtml(path) + "</code>") +
      (where.length > 0 ? '<p class="where">' + escapeHtml(where.join(" · ")) + "</p>" : "") +
      (note !== "" && note !== summary ? '<p class="what">' + escapeHtml(note) + "</p>" : "") +
      (summary ? '<p class="summary"><span>The file:</span> ' + escapeHtml(summary) + "</p>" : "") +
      (out ? '<p class="links"><span>Uses</span> ' + out + "</p>" : "") +
      (into ? '<p class="links"><span>Used by</span> ' + into + "</p>" : "") + "</div></li>";
  });
  body.innerHTML = (shown.title ? "<h3>" + escapeHtml(shown.title) + "</h3>" : "") +
    (shown.note ? '<p class="about">' + escapeHtml(shown.note) + "</p>" : "") +
    (shown.trace ? "<ol>" : "<ul>") + rows.join("") + (shown.trace ? "</ol>" : "</ul>");
}

body.addEventListener("click", (event) =>
{
  const link = (event.target as HTMLElement).closest("a.path") as HTMLElement | null;
  if (!link) return;
  event.preventDefault();
  const spot = pathIndex().files.get(link.dataset.path!);
  if (spot) selectFile(spot[0], spot[1]);
});

// A step in the rail beside a traced path selects its file, like a click on the block.
document.getElementById("labels")!.addEventListener("click", (event) =>
{
  const row = (event.target as HTMLElement).closest("#trace-rail li[data-path]") as HTMLElement | null;
  if (!row) return;
  const spot = pathIndex().files.get(row.dataset.path!);
  if (spot) selectFile(spot[0], spot[1]);
});

// Lights up what a tool asked for, and brings the camera's aim to it.
function show(shown: IShown): void
{
  window.dispatchEvent(new CustomEvent("codespace:panel-open", { detail: "showing" }));
  const paths = shown.files.map((file) => file.path);
  // Showing files an eye hid brings them back, so a route or a set is never asked for and then invisible.
  if (revealFiles(paths)) { build(); renderOutliner(); }
  S.trace = {
    paths, set: new Set(paths),
    notes: shown.files.map((file) => file.note),
    trace: shown.trace, title: shown.title, note: shown.note,
  };
  renderShowing();
  renderEdges();
  routeTargets();
  const spots = S.trace.paths.map((path) => S.fileRecords.get(path)).filter((rec): rec is FileRecord => Boolean(rec)).map((rec) => rec.target);
  if (spots.length === 0) return;
  let min = spots[0].clone(), max = spots[0].clone();
  for (const spot of spots) { min = V3.Minimize(min, spot); max = V3.Maximize(max, spot); }
  setSpin(false);
  // A route can spread across the city, so frame the whole of it rather than the old close radius.
  S.camGoal = { target: V3.Center(min, max), radius: Math.max(10, Math.min(120, V3.Distance(min, max) * 1.4 + 2)) };
}

function clear(): void
{
  S.trace = null;
  routeTargets();
  renderShowing();
  renderEdges();
  window.dispatchEvent(new CustomEvent("codespace:panel-closed", { detail: "showing" }));
}

// Chooses several files at once, as a tool asks, and brings the whole selection into view. A
// selection that arrives before the first graph is built waits for it.
let pendingSelection: string[] | null = null;
function selectMany(paths: string[] | null): void
{
  if (paths === null || paths.length === 0) { setSelection([]); return; }
  if (S.NODES.length === 0) { pendingSelection = [...paths]; return; }
  setSelection(paths);
  const recs = paths.map((path) => S.fileRecords.get(path)).filter((rec): rec is FileRecord => rec !== undefined);
  if (recs.length < 2) return;
  let min = recs[0].target.clone(), max = recs[0].target.clone();
  for (const rec of recs.slice(1)) { min = V3.Minimize(min, rec.target); max = V3.Maximize(max, rec.target); }
  setSpin(false);
  // Fit the whole selection: a spread-out set is framed from further back, never kept at a close
  // radius that would leave most of it off screen.
  S.camGoal = { target: V3.Center(min, max), radius: Math.max(10, Math.min(120, V3.Distance(min, max) * 1.4 + 2)) };
}

// Narrows the scene to an ad-hoc set of files, or clears that narrowing with null. Isolation is a
// filter, so the city, the Outliner, and the strands all rebuild as they do for a tag or a chip.
function isolate(paths: string[] | null): void
{
  S.isolatedFiles = paths === null || paths.length === 0 ? null : new Set(paths);
  build();
  recenterTarget();
  renderOutliner();
  renderEdges();
}

document.getElementById("showing-clear")!.addEventListener("click", () =>
{
  clear();
  // Tell the server too, so a page opened later does not light the files again. It may refuse, from a
  // page that is not on the machine running it; the page is cleared either way.
  fetch(api("view"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "clear" }) }).catch(() => {});
});

// Selects a file or folder and glides the camera to it.
function focus(path: string): void
{
  const { files, folders } = pathIndex();
  let target: BABYLON.Vector3 | null = null;
  if (files.has(path))
  {
    const spot = files.get(path)!;
    selectFile(spot[0], spot[1]);
    const rec = S.fileRecords.get(path);
    if (rec) target = rec.target;
  }
  else if (folders.has(path))
  {
    const folderIndex = folders.get(path)!;
    select(folderIndex);
    const n = S.NODES[folderIndex];
    if (n.cx !== undefined) target = new V3(n.cx, n.topY!, n.cz!);
  }
  if (target === null) return;
  setSpin(false);
  S.camGoal = { target, radius: Math.max(9, Math.min(camera.radius, 28)) };
}

/* ------------------------------------------------------------- events ---- */

// The server streams what tools ask for. EventSource reconnects by itself, and the server
// tells a page that connects late what is already being shown.
const events = new EventSource(api("view/events"));
events.onmessage = (message) =>
{
  const event = JSON.parse(message.data);
  if (event.type === "show") show(event.shown);
  else if (event.type === "isolate") isolate(event.files ?? null);
  else if (event.type === "select") selectMany(event.files ?? null);
  else if (event.type === "clear") clear();
  else if (event.type === "focus") focus(event.path);
  // A tool or the chat drives the design view too: the campus opens what it names, and the lens and the
  // filter strip follow. The design view listens for these, so one page follows what another page sees.
  else if (event.type === "open") window.dispatchEvent(new CustomEvent("codespace:design-open", { detail: { kind: event.kind, name: event.name ?? "" } }));
  else if (event.type === "lens") window.dispatchEvent(new CustomEvent("codespace:design-lens", { detail: event.lens }));
  else if (event.type === "filter") window.dispatchEvent(new CustomEvent("codespace:design-filter", { detail: { subsystems: event.subsystems ?? [], layers: event.layers ?? [] } }));
  else if (event.type === "architecture") { S.graphSignature = ""; refreshGraph().then(renderShowing); window.dispatchEvent(new Event("codespace:architecture")); }
  else if (event.type === "repo") location.reload();
  else if (event.type === "activity") { noteActivity(event.activity); window.dispatchEvent(new CustomEvent("codespace:activity", { detail: event.activity })); }
  else if (event.type === "chat") window.dispatchEvent(new CustomEvent("codespace:chat", { detail: event.chat }));
};

// A page whose host refuses view writes makes the change here alone (see viewcall.ts).
window.addEventListener(LocalViewEvent, (event) =>
{
  const change = (event as CustomEvent<ViewChange>).detail;
  if (change.type === "show") show(change.shown);
  else if (change.type === "isolate") isolate(change.files);
  else if (change.type === "select") selectMany(change.files);
  else if (change.type === "clear") clear();
  else if (change.type === "open") window.dispatchEvent(new CustomEvent("codespace:design-open", { detail: { kind: change.kind, name: change.name } }));
  else if (change.type === "lens") window.dispatchEvent(new CustomEvent("codespace:design-lens", { detail: change.lens }));
  else if (change.type === "filter") window.dispatchEvent(new CustomEvent("codespace:design-filter", { detail: { subsystems: change.subsystems, layers: change.layers } }));
});

// The chat leads to a file the same way a tool does.
export { focus as focusPath };

// A redraw can change which files exist, so refresh the list's links too.
window.addEventListener("codespace:built", () =>
{
  if (pendingSelection !== null)
  {
    const paths = pendingSelection;
    pendingSelection = null;
    selectMany(paths);
  }
  renderShowing();
});
