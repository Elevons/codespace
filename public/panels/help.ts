import { S, colorFor, colorForSubsystem } from "../core/state.js";
import { escapeHtml } from "./code.js";

const helpPanel = document.getElementById("help") as HTMLElement;
function setHelp(open: boolean): void
{
  if (open) setLegend(false);
  helpPanel.hidden = !open;
  document.body.classList.toggle("help-open", open);
}
function toggleHelp(): void { setHelp(helpPanel.hidden); }
document.getElementById("help-btn")!.addEventListener("click", toggleHelp);
// The card closes from its own button, or a tap or click anywhere outside it, since a phone has no Escape key.
document.getElementById("help-close")!.addEventListener("click", () => setHelp(false));
document.addEventListener("pointerdown", (event) =>
{
  const target = event.target as Node;
  if (!helpPanel.hidden && !helpPanel.contains(target) && !document.getElementById("help-btn")!.contains(target)) setHelp(false);
});

/* ------------------------------------------------------------ legend ---- */

// What the map shows, in one card: the marks it draws, the subsystems the code is grouped into,
// and the layer ladder. The body is built fresh each time the card opens, from what the page knows.
const legendPanel = document.getElementById("legend") as HTMLElement;
const legendBody = document.getElementById("legend-body") as HTMLElement;

// One row per subsystem: its colour, its name, what it is for, and the folders it owns.
function legendSubsystems(): string
{
  if (S.SUBSYSTEMS.length === 0) return '<p class="hint">This repository declares no subsystems, so the map draws one undivided city.</p>';
  const counts = new Map<string, number>();
  for (const name of S.FILE_SUBSYSTEMS.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const rows = S.SUBSYSTEMS.map((name) =>
  {
    const def = S.SUBSYSTEM_DEFS[name];
    const files = counts.get(name) ?? 0;
    const detail = [def?.folders?.join(" · ") ?? "", files > 0 ? files + (files === 1 ? " file" : " files") : ""].filter((part) => part !== "").join(" · ");
    return '<li><i class="dot" style="background:' + colorForSubsystem(name) + '"></i><span><b>' + escapeHtml(name) + "</b>" +
      (def?.summary ? " — " + escapeHtml(def.summary) : "") +
      (detail !== "" ? '<br><span class="lg-small">' + escapeHtml(detail) + "</span>" : "") + "</span></li>";
  });
  return '<ul class="lg-list">' + rows.join("") + "</ul>";
}

// The layer ladder, bottom plane first, so what a file may import reads top to bottom.
function legendLayers(): string
{
  if (S.LAYERS.length === 0) return '<p class="hint">This repository declares no layers yet.</p>';
  const rows = S.LAYERS.map((name) => '<li><i class="dot" style="background:' + colorFor(name) + '"></i><span>' + escapeHtml(name) + "</span></li>");
  return '<p class="hint">A file may import its own layer or a lower one, never a higher one.</p><ul class="lg-list lg-layers">' + rows.join("") + "</ul>";
}

// The model's rows: what nests in what, and what each thing is drawn as.
function legendRow(level: number, name: string, what: string, mark: string): string
{
  return '<div class="lg-row lv' + level + '"><span class="name">' + escapeHtml(name) + "</span>" +
    '<span class="what">' + escapeHtml(what) + "</span>" +
    (mark !== "" ? '<span class="mark">' + escapeHtml(mark) + "</span>" : "") + "</div>";
}

// The conceptual map: the parts of the model, how they nest, and the mark each one has on the map.
function legendModel(): string
{
  return '<div class="lg-model">' +
    legendRow(0, "Repository", "the codebase this map draws", "") +
    legendRow(1, "Subsystem", "a bundle of folders", "tray") +
    legendRow(2, "Folder", "where that subsystem's files sit", "district") +
    legendRow(3, "File", "one text file", "box") +
    legendRow(1, "Layer", "a file's job in the stack", "plane") +
    legendRow(2, "Rule", "a file imports its own layer or a lower one", "") +
    legendRow(1, "Operation", "one thing the software does", "building") +
    legendRow(2, "Step", "the files that do that step", "slabs") +
    legendRow(1, "Data", "what is kept or passed", "hexagon") +
    legendRow(2, "Use", "an operation reads it or writes it", "dashed · solid") +
    "</div>" +
    '<p class="hint">A file belongs to the subsystem whose folder is the longest prefix of its path, so a file is only ever reached through its subsystem. A layer is a file\'s job, not its folder: one subsystem\'s files sit on several layers.</p>';
}

function renderLegend(): void
{
  legendBody.innerHTML =
    '<p class="hint">How this repository is drawn.</p>' +
    "<h3>The model</h3>" + legendModel() +
    "<h3>Subsystems</h3>" + legendSubsystems() +
    "<h3>Layers</h3>" + legendLayers();
}

function setLegend(open: boolean): void
{
  if (open) { renderLegend(); setHelp(false); }
  legendPanel.hidden = !open;
  document.body.classList.toggle("legend-open", open);
}
document.getElementById("legend-btn")!.addEventListener("click", () => setLegend(legendPanel.hidden));
document.getElementById("legend-close")!.addEventListener("click", () => setLegend(false));
document.addEventListener("pointerdown", (event) =>
{
  const target = event.target as Node;
  if (!legendPanel.hidden && !legendPanel.contains(target) && !document.getElementById("legend-btn")!.contains(target)) setLegend(false);
});

export { setHelp, toggleHelp };
