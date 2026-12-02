import { S, V3, scene, camera, canvas, colorForSystem, pathIndex } from "./state.js";
import { conceptFiles, conceptSystem, openedConcepts } from "./conceptcity.js";
import { focusPath } from "./view.js";
import { actualChangedSet } from "./verify.js";

/**
 * The concepts list, brought into the City view. It sits in the right dock's Concepts tab and lists
 * every operation and data entry; clicking one opens its workspace on the map — the same opening a
 * concept cube has, beside any already open — and shows its sheet: what it reads and writes, its steps,
 * and its rules.
 */

const panel = document.createElement("section");
panel.className = "panel";
panel.id = "city-concepts";
const head = document.createElement("div");
head.className = "cc-head";
const body = document.createElement("div");
body.className = "cc-body";
panel.append(head, body);

// Into the right dock under its tabs, and make those tabs live in the City view (not just the old
// concept zoom), opening on the Concepts list.
const dock = document.getElementById("dock-right");
const tabs = document.getElementById("dock-right-tabs");
if (dock) { if (tabs) tabs.after(panel); else dock.prepend(panel); }
else document.body.appendChild(panel);
if (tabs) tabs.hidden = false;
document.body.classList.add("rtab-concepts");
document.body.classList.remove("rtab-outliner");

let opened: string | null = null;
// The steps whose files are listed, for the sheet shown; a new sheet starts with all of them shut.
let expanded = new Set<number>();
let expandedFor: string | null = null;

// One line from the sheet to each listed file's box, the way the old concepts screen pointed at them.
const SVG = "http://www.w3.org/2000/svg";
const leaders = document.createElementNS(SVG, "svg");
leaders.id = "cc-leaders";
document.body.appendChild(leaders);
let pointers: { path: string; chip: HTMLElement; line: SVGLineElement }[] = [];

function clearPointers(): void
{
  leaders.replaceChildren();
  pointers = [];
}

function addPointer(chip: HTMLElement, path: string, color: string): void
{
  const line = document.createElementNS(SVG, "line");
  line.setAttribute("stroke", color);
  leaders.appendChild(line);
  pointers.push({ path, chip, line });
  chip.addEventListener("mouseenter", () => line.classList.add("hot"));
  chip.addEventListener("mouseleave", () => line.classList.remove("hot"));
}

export function placeStepPointers(): void
{
  if (pointers.length === 0) return;
  const box = body.getBoundingClientRect();
  if (box.width === 0 || box.height === 0 || panel.offsetParent === null)
  {
    for (const { line } of pointers) line.style.display = "none";
    return;
  }
  const area = canvas.getBoundingClientRect();
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
  for (const { path, chip, line } of pointers)
  {
    const rec = S.fileRecords.get(path);
    const at = chip.getBoundingClientRect();
    const offList = at.bottom < box.top || at.top > box.bottom;
    const p = rec ? V3.Project(rec.shape.position, BABYLON.Matrix.IdentityReadOnly, transform, viewport) : null;
    const behind = !p || p.z < 0 || p.z > 1;
    line.style.display = !rec || offList || behind ? "none" : "";
    if (!rec || offList || behind) continue;
    const x = area.left + p.x, y = area.top + p.y;
    // From the sheet's edge facing the box: its side on a wide screen, its top when it is a phone's
    // bottom sheet and the box sits above it.
    let x1: number, y1: number;
    if (x < box.left) { x1 = box.left; y1 = (at.top + at.bottom) / 2; }
    else if (x > box.right) { x1 = box.right; y1 = (at.top + at.bottom) / 2; }
    else { x1 = (at.left + at.right) / 2; y1 = y < box.top ? box.top : box.bottom; }
    line.setAttribute("x1", x1.toFixed(1));
    line.setAttribute("y1", y1.toFixed(1));
    line.setAttribute("x2", x.toFixed(1));
    line.setAttribute("y2", y.toFixed(1));
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = ""): HTMLElementTagNameMap[K]
{
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// A heading over a run of rows: Operations, Data, Steps.
function group(text: string): HTMLElement
{
  return el("div", text, "cc-group");
}

function section(label: string, text: string): HTMLElement
{
  const block = el("section");
  block.append(el("h4", label), el("p", text, "cc-line"));
  return block;
}

// One file as a button that points the map at it, named by its last path segment with the whole path
// on hover. A path the map does not know is left inert, so a stale entry never looks clickable.
function fileButton(path: string): HTMLElement
{
  const button = el("button", path.split("/").pop() ?? path, "cc-file");
  button.type = "button";
  button.title = path;
  if (pathIndex().files.has(path)) button.addEventListener("click", () => focusPath(path));
  else button.classList.add("cc-missing");
  if (S.VERIFY.orphans.includes(path)) button.classList.add("cc-orphan");
  else if (S.VERIFY.added.includes(path)) button.classList.add("cc-added");
  else if (actualChangedSet(S.VERIFY, S.FILE_CHANGES).has(path)) button.classList.add("cc-changed");
  return button;
}

// A run of file buttons, one per file a step or an operation names.
function fileButtons(paths: readonly string[]): HTMLElement
{
  const row = el("div", "", "cc-filelist");
  for (const path of paths) row.appendChild(fileButton(path));
  return row;
}

function countLabel(name: string): string
{
  const files = conceptFiles(name);
  return files.length === 0 ? "no files" : files.length + (files.length === 1 ? " file" : " files");
}

// One clickable row for an operation or a data entry.
function row(name: string, datum: boolean): HTMLElement
{
  // A concept open on the map is marked, so the list shows which rows are out.
  const open = !datum && openedConcepts().includes(name);
  const button = el("button", "", "cc-row" + (datum ? " cc-datum" : "") + (open ? " cc-open" : ""));
  button.type = "button";
  if (!datum)
  {
    const sys = conceptSystem(name);
    if (sys !== "") button.style.borderLeft = "3px solid " + colorForSystem(sys);
  }
  const actual = actualChangedSet(S.VERIFY, S.FILE_CHANGES);
  const files = conceptFiles(name);
  const fileSet = new Set(files);
  const chgCount = files.filter((p) => actual.has(p)).length;
  const breakCount = datum ? 0 : S.VERIFY.newBreaks.filter(([f, t]) => fileSet.has(f) || fileSet.has(t)).length;
  const drifted = !datum && S.VERIFY.driftedOperations.includes(name);
  button.append(el("span", name));
  if (chgCount > 0 || breakCount > 0 || drifted)
  {
    const badges = el("span", "", "cc-badges");
    if (breakCount > 0) badges.appendChild(el("i", "BRK", "cc-badge bad"));
    if (chgCount > 0) badges.appendChild(el("i", String(chgCount), "cc-badge warn"));
    if (drifted) badges.appendChild(el("i", "stale", "cc-badge stale"));
    button.appendChild(badges);
  }
  button.appendChild(el("small", countLabel(name)));
  button.addEventListener("click", () => openConcept(name));
  return button;
}

// Opens the concept on the map when it has files; a concept with none can only be named, so its
// sheet opens here on its own.
function openConcept(name: string): void
{
  // Only a concept (an operation) opens on the map; a data entry is what concepts hand each other, so
  // its sheet opens here on its own.
  if (S.CONCEPTS.operations[name] && conceptFiles(name).length > 0) window.dispatchEvent(new CustomEvent("codespace:open-concept", { detail: name }));
  else renderSheet(name);
}

function renderList(): void
{
  opened = null;
  clearPointers();
  head.replaceChildren(el("h2", "Concepts", "panel-title"));
  body.replaceChildren();
  const operations = Object.keys(S.CONCEPTS.operations);
  const data = Object.keys(S.CONCEPTS.data);
  if (operations.length + data.length === 0)
  {
    body.appendChild(el("p", "This repository declares no concepts yet.", "cc-line"));
    return;
  }
  body.appendChild(group("Operations"));
  for (const name of operations) body.appendChild(row(name, false));
  if (data.length > 0)
  {
    body.appendChild(group("Data"));
    for (const name of data) body.appendChild(row(name, true));
  }
}

function rules(list: readonly string[] | undefined): HTMLElement | null
{
  if (!list || list.length === 0) return null;
  const block = el("section");
  block.appendChild(el("h4", "Rules"));
  const ul = el("ul", "", "cc-rules");
  for (const rule of list) ul.appendChild(el("li", rule));
  block.appendChild(ul);
  return block;
}

function renderSheet(name: string): void
{
  if (expandedFor !== name) { expanded = new Set(); expandedFor = name; }
  opened = name;
  clearPointers();
  head.replaceChildren();
  // Back returns to the list and leaves the concept open, so another can be opened beside it; the
  // close button on an open concept's sheet closes that one alone.
  const back = el("button", "\u2190", "cc-back");
  back.type = "button";
  back.title = "All concepts";
  back.addEventListener("click", () => renderList());
  head.append(back, el("h2", name, "panel-title"));
  if (openedConcepts().includes(name))
  {
    const shut = el("button", "\u2715", "cc-close");
    shut.type = "button";
    shut.title = "Close this concept on the map";
    shut.addEventListener("click", () =>
    {
      window.dispatchEvent(new CustomEvent("codespace:close-concept", { detail: name }));
      renderList();
    });
    head.appendChild(shut);
  }
  body.replaceChildren();

  const operation = S.CONCEPTS.operations[name];
  if (operation)
  {
    if (operation.summary) body.appendChild(el("p", operation.summary, "cc-line"));
    if (operation.reads?.length) body.appendChild(section("In", operation.reads.join(", ")));
    if (operation.files?.length) { body.appendChild(group("Files")); body.appendChild(fileButtons(operation.files)); }
    if (operation.steps?.length)
    {
      body.appendChild(group("Steps"));
      const ol = el("ol", "", "cc-steps");
      const color = colorForSystem(conceptSystem(name)) || "#58a6ff";
      operation.steps.forEach((step, index) =>
      {
        const item = el("li");
        item.appendChild(el("span", step.text, "cc-step-text"));
        const count = step.files?.length ?? 0;
        if (count > 0)
        {
          const open = expanded.has(index);
          item.classList.add("cc-step-has");
          if (open) item.classList.add("cc-step-open");
          const more = el("button", count + (count === 1 ? " file" : " files"), "cc-more");
          more.type = "button";
          more.title = open ? "Hide the files that do this" : "List the files that do this, and point at them";
          item.appendChild(more);
          if (open)
          {
            const list = fileButtons(step.files);
            list.querySelectorAll<HTMLElement>(".cc-file").forEach((chip) =>
            {
              const path = chip.title;
              if (S.fileRecords.has(path)) addPointer(chip, path, color);
            });
            item.appendChild(list);
          }
          item.addEventListener("click", (event) =>
          {
            if ((event.target as HTMLElement).closest(".cc-file")) return;
            if (!expanded.delete(index)) expanded.add(index);
            renderSheet(name);
          });
        }
        ol.appendChild(item);
      });
      body.appendChild(ol);
    }
    if (operation.writes?.length) body.appendChild(section("Out", operation.writes.join(", ")));
    const block = rules(operation.rules);
    if (block) body.appendChild(block);
    return;
  }
  const datum = S.CONCEPTS.data[name];
  if (datum?.summary) body.appendChild(el("p", datum.summary, "cc-line"));
  if (datum?.layer) body.appendChild(section("Held in", datum.layer));
  if (datum?.files?.length) { body.appendChild(group("Files")); body.appendChild(fileButtons(datum.files)); }
  const block = rules(datum?.rules);
  if (block) body.appendChild(block);
}

// The map's own opening and closing drive the panel: the sheet shows while a concept is open, and the
// list returns (with its open marks redrawn) when one closes, unless the sheet shown is still open.
window.addEventListener("codespace:concept-open", (event) => renderSheet((event as CustomEvent<string>).detail));
window.addEventListener("codespace:concept-close", () =>
{
  if (opened === null || (S.CONCEPTS.operations[opened] && !openedConcepts().includes(opened))) renderList();
});
window.addEventListener("codespace:built", () =>
{
  if (opened === null) renderList();
  else if (S.CONCEPTS.operations[opened] || S.CONCEPTS.data[opened]) renderSheet(opened);
  else renderList();
});
renderList();
