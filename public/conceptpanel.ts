import { S, pathIndex } from "./state.js";
import { conceptFiles } from "./conceptcity.js";
import { focusPath } from "./view.js";

/**
 * The concepts list, brought into the City view. It sits in the right dock's Concepts tab and lists
 * every operation and data entry; clicking one opens its workspace on the map — the same opening a
 * concept cube has — and shows its sheet: what it reads and writes, its steps, and its rules.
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
  const button = el("button", "", "cc-row" + (datum ? " cc-datum" : ""));
  button.type = "button";
  button.append(el("span", name), el("small", countLabel(name)));
  button.addEventListener("click", () => openConcept(name));
  // Pointing at a row points the map at its concept too, so the list and the map stay linked.
  button.addEventListener("pointerenter", () => window.dispatchEvent(new CustomEvent("codespace:concept-hover", { detail: name })));
  button.addEventListener("pointerleave", () => window.dispatchEvent(new CustomEvent("codespace:concept-hover", { detail: null })));
  return button;
}

// Opens the concept on the map when it has files; a concept with none can only be named, so its
// sheet opens here on its own.
function openConcept(name: string): void
{
  if (conceptFiles(name).length > 0) window.dispatchEvent(new CustomEvent("codespace:open-concept", { detail: name }));
  else renderSheet(name);
}

// The list is redrawn under the pointer, so a row it removes never hears the pointer leave: let go of
// any concept a row was pointing the map at.
function releaseHover(): void
{
  window.dispatchEvent(new CustomEvent("codespace:concept-hover", { detail: null }));
}

function renderList(): void
{
  releaseHover();
  opened = null;
  head.replaceChildren(el("h2", "Concepts", "panel-title"));
  body.replaceChildren();
  const operations = Object.keys(S.CONCEPTS.operations);
  const data = Object.keys(S.CONCEPTS.data);
  if (operations.length + data.length === 0)
  {
    body.appendChild(el("p", "This repository declares no concepts yet.", "cc-line"));
    return;
  }
  body.appendChild(key());
  body.appendChild(group("Operations"));
  for (const name of operations) body.appendChild(row(name, false));
  if (data.length > 0)
  {
    body.appendChild(group("Data"));
    for (const name of data) body.appendChild(row(name, true));
  }
}

// The map's legend: which shape is which kind, and which line is a read or a write.
function key(): HTMLElement
{
  const block = el("div", "", "cc-key");
  const item = (mark: string, text: string): void => { const span = el("span", text); span.prepend(el("i", "", mark)); block.appendChild(span); };
  item("op", "operation");
  item("hex", "data");
  item("write", "writes");
  item("read", "reads");
  return block;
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
  releaseHover();
  opened = name;
  head.replaceChildren();
  const back = el("button", "\u2190", "cc-back");
  back.type = "button";
  back.title = "All concepts";
  back.addEventListener("click", () =>
  {
    window.dispatchEvent(new Event("codespace:close-concept"));
    renderList();
  });
  head.append(back, el("h2", name, "panel-title"));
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
      operation.steps.forEach((step) =>
      {
        const item = el("li", step.text);
        if (step.files?.length) item.appendChild(fileButtons(step.files));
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

// The map's own opening and closing drive the panel: the sheet shows while a concept is open, and
// the list returns when it closes.
window.addEventListener("codespace:concept-open", (event) => renderSheet((event as CustomEvent<string>).detail));
window.addEventListener("codespace:concept-close", () => { if (opened !== null) renderList(); });
window.addEventListener("codespace:built", () => { if (opened === null) renderList(); });
renderList();
