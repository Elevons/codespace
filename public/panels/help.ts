import { S, ColorFor, ColorForSubsystem } from "../core/state.js";
import { EscapeHtml } from "./code.js";

const helpPanel = document.getElementById("help") as HTMLElement;

function SetHelp(shouldOpen: boolean): void
{
  if (shouldOpen)
  {
    SetLegend(false);
  }
  helpPanel.hidden = !shouldOpen;
  document.body.classList.toggle("help-open", shouldOpen);
}

function ToggleHelp(): void
{
  SetHelp(helpPanel.hidden);
}

document.getElementById("help-btn")!.addEventListener("click", ToggleHelp);
// The card closes from its own button, or a tap or click anywhere outside it, since a phone has no Escape key.
document.getElementById("help-close")!.addEventListener("click", () => SetHelp(false));
document.addEventListener("pointerdown", (event) =>
{
  const target = event.target as Node;
  if (!helpPanel.hidden && !helpPanel.contains(target) && !document.getElementById("help-btn")!.contains(target))
  {
    SetHelp(false);
  }
});

/* ------------------------------------------------------------ legend ---- */

// What the map shows, in one card: the marks it draws, the subsystems the code is grouped into,
// and the layer ladder. The body is built fresh each time the card opens, from what the page knows.
const legendPanel = document.getElementById("legend") as HTMLElement;
const legendBody = document.getElementById("legend-body") as HTMLElement;

// One row per subsystem: its colour, its name, what it is for, and the folders it owns.
function LegendSubsystemRow(name: string, counts: Map<string, number>): string
{
  const definition = S.SUBSYSTEM_DEFS[name];
  const fileCount = counts.get(name) ?? 0;
  const detail = [definition?.folders?.join(" · ") ?? "", fileCount > 0 ? fileCount + (fileCount === 1 ? " file" : " files") : ""].filter((part) => part !== "").join(" · ");
  return '<li><i class="dot" style="background:' + ColorForSubsystem(name) + '"></i><span><b>' + EscapeHtml(name) + "</b>" +
    (definition?.summary ? " — " + EscapeHtml(definition.summary) : "") +
    (detail !== "" ? '<br><span class="lg-small">' + EscapeHtml(detail) + "</span>" : "") + "</span></li>";
}

// The subsystems, grouped into the systems the architecture file declares, when it declares any.
function LegendSubsystems(): string
{
  if (S.SUBSYSTEMS.length === 0)
  {
    return '<p class="hint">This repository declares no subsystems, so the map draws one undivided city.</p>';
  }
  const counts = new Map<string, number>();
  for (const name of S.FILE_SUBSYSTEMS.values())
  {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  if (S.SYSTEMS.length === 0)
  {
    return '<ul class="lg-list">' + S.SUBSYSTEMS.map((name) => LegendSubsystemRow(name, counts)).join("") + "</ul>";
  }
  const grouped = new Set<string>();
  const blocks = S.SYSTEMS.map((system) =>
  {
    const definition = S.SYSTEM_DEFS[system];
    const members = (definition?.subsystems ?? []).filter((name) => S.SUBSYSTEMS.includes(name));
    for (const name of members) grouped.add(name);
    return "<h4>" + EscapeHtml(system) + "</h4>" +
      (definition?.summary ? '<p class="hint">' + EscapeHtml(definition.summary) + "</p>" : "") +
      '<ul class="lg-list">' + members.map((name) => LegendSubsystemRow(name, counts)).join("") + "</ul>";
  });
  const ungrouped = S.SUBSYSTEMS.filter((name) => !grouped.has(name));
  if (ungrouped.length > 0)
  {
    blocks.push("<h4>Ungrouped</h4><ul class=\"lg-list\">" + ungrouped.map((name) => LegendSubsystemRow(name, counts)).join("") + "</ul>");
  }
  return blocks.join("");
}

// The layer ladder, bottom plane first, so what a file may import reads top to bottom.
function LegendLayers(): string
{
  if (S.LAYERS.length === 0)
  {
    return '<p class="hint">This repository declares no layers yet.</p>';
  }
  const rows = S.LAYERS.map((name) => '<li><i class="dot" style="background:' + ColorFor(name) + '"></i><span>' + EscapeHtml(name) + "</span></li>");
  return '<p class="hint">A file may import its own layer or a lower one, never a higher one.</p><ul class="lg-list lg-layers">' + rows.join("") + "</ul>";
}

// The model's rows: what nests in what, and what each thing is drawn as.
function LegendRow(level: number, name: string, what: string, mark: string): string
{
  return '<div class="lg-row lv' + level + '"><span class="name">' + EscapeHtml(name) + "</span>" +
    '<span class="what">' + EscapeHtml(what) + "</span>" +
    (mark !== "" ? '<span class="mark">' + EscapeHtml(mark) + "</span>" : "") + "</div>";
}

// The conceptual map: the parts of the model, how they nest, and the mark each one has on the map.
function LegendModel(): string
{
  return '<div class="lg-model">' +
    LegendRow(0, "Repository", "the codebase this map draws", "") +
    LegendRow(1, "System", "a group of subsystems", "") +
    LegendRow(2, "Subsystem", "a bundle of folders", "tray") +
    LegendRow(3, "Folder", "where that subsystem's files sit", "district") +
    LegendRow(4, "File", "one text file", "box") +
    LegendRow(1, "Layer", "a file's job in the stack", "plane") +
    LegendRow(2, "Rule", "a file imports its own layer or a lower one", "") +
    LegendRow(1, "Operation", "one thing the software does", "building") +
    LegendRow(2, "Step", "the files that do that step", "slabs") +
    LegendRow(1, "Data", "what is kept or passed", "hexagon") +
    LegendRow(2, "Use", "an operation reads it or writes it", "dashed · solid") +
    "</div>" +
    '<p class="hint">A file belongs to the subsystem whose folder is the longest prefix of its path, so a file is only ever reached through its subsystem. A layer is a file\'s job, not its folder: one subsystem\'s files sit on several layers.</p>';
}

function RenderLegend(): void
{
  legendBody.innerHTML =
    '<p class="hint">How this repository is drawn.</p>' +
    "<h3>The model</h3>" + LegendModel() +
    "<h3>Subsystems</h3>" + LegendSubsystems() +
    "<h3>Layers</h3>" + LegendLayers();
}

function SetLegend(shouldOpen: boolean): void
{
  if (shouldOpen)
  {
    RenderLegend();
    SetHelp(false);
  }
  legendPanel.hidden = !shouldOpen;
  document.body.classList.toggle("legend-open", shouldOpen);
}

document.getElementById("legend-btn")!.addEventListener("click", () => SetLegend(legendPanel.hidden));
document.getElementById("legend-close")!.addEventListener("click", () => SetLegend(false));
document.addEventListener("pointerdown", (event) =>
{
  const target = event.target as Node;
  if (!legendPanel.hidden && !legendPanel.contains(target) && !document.getElementById("legend-btn")!.contains(target))
  {
    SetLegend(false);
  }
});

export { SetHelp, ToggleHelp };
