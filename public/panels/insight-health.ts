import { On } from "../core/events.js";
import { S, CopyTextAsync } from "../core/state.js";
import { EscapeHtml } from "./code.js";
import type { IHealthAnswer } from "../data/health.js";
import { body, FileRow, GetJsonAsync, insight, ShowOnlyAsync, Stat } from "./insight-common.js";

let healthReport: IHealthAnswer | null = null;

/* ---- health ---- */

async function RenderHealthAsync(requestId: number): Promise<void>
{
  const health = (await GetJsonAsync("health")) as IHealthAnswer;
  if (requestId !== insight.wanted) return;
  healthReport = health;
  const breaks = health.breakGroups.map((group) =>
  {
    const examples = group.examples.flatMap((example) => [example.from, example.to]);
    return '<div class="irow rich">' +
      '<span class="iname">' + EscapeHtml(group.from) + " → " + EscapeHtml(group.to) + "</span>" +
      '<span class="inum">' + group.count + "</span>" +
      '<button type="button" class="iact small" data-show-paths="' + EscapeHtml(examples.join("\n")) + '" data-show-title="' +
        EscapeHtml("Imports up a layer: " + group.from + " → " + group.to) + '">Show</button>' +
      '<span class="isub">' + (group.ordinary > 0 ? group.ordinary + " go the right way" : "none go the right way") + "</span></div>";
  }).join("");
  const oversized = health.oversized.map((file) => FileRow(file.path, file.lines + " lines")).join("");
  const secrets = health.secrets.map((finding) => FileRow(finding.path, finding.key, finding.hint, finding.path + ":" + finding.line)).join("");
  const issues = health.issues.map((issue) => '<p class="hint">' + EscapeHtml(issue) + "</p>").join("");
  const undescribed = health.undescribed > 0
    ? '<h4 class="ihead">Not described · ' + health.undescribed + "</h4>" +
      '<div class="ilist">' + health.undescribedPaths.map((path) => FileRow(path, "")).join("") + "</div>"
    : "";
  body.innerHTML =
    '<div class="istats">' + Stat(health.files, "files") + Stat(health.codeFiles, "code files") +
      Stat(health.lines.toLocaleString(), "lines") + Stat(health.imports, "imports") + "</div>" +
    '<div class="iacts"><button type="button" class="iact" data-act="copy-health">Copy findings</button>' +
      '<button type="button" class="iact" data-act="only-undescribed">Only undescribed</button></div>' +
    '<h4 class="ihead">Imports up a layer · ' + health.layerBreaks + "</h4>" +
    (breaks || '<p class="hint">No import points up the layer order.</p>') +
    '<h4 class="ihead">Largest files</h4>' +
    (oversized ? '<div class="ilist">' + oversized + "</div>" : '<p class="hint">No file passes the size worth noticing.</p>') +
    '<h4 class="ihead">Values that look like keys · ' + health.secrets.length + "</h4>" +
    (secrets ? '<div class="ilist">' + secrets + "</div>" : '<p class="hint">None found in the ' + health.scanned + " files a browser can read.</p>") +
    (issues ? '<h4 class="ihead">Layering</h4>' + issues : "") +
    undescribed +
    '<h4 class="ihead">How to read this</h4>' +
    health.notes.map((note) => '<p class="hint">' + EscapeHtml(note) + "</p>").join("");
}

async function CopyHealthAsync(button: HTMLElement): Promise<void>
{
  const report = healthReport;
  if (report === null) return;
  const lines = [`Codespace health for ${S.repoName} (${report.files} files, ${report.lines} lines).`]
  for (const group of report.breakGroups) lines.push(`${group.count} imports go up a layer: ${group.from} → ${group.to}.`)
  for (const issue of report.issues) lines.push(issue)
  for (const file of report.oversized) lines.push(`${file.path} has ${file.lines} lines.`)
  for (const finding of report.secrets) lines.push(`${finding.path}:${finding.line} holds a value named ${finding.key} that looks like a key; it may be public on purpose.`)
  if (report.undescribed > 0) lines.push(`${report.undescribed} files have no description yet.`)
  lines.push("Read the files named above and change what is real. These are patterns, not proof.")
  const before = button.textContent;
  const copied = await CopyTextAsync(lines.join("\n"));
  button.textContent = copied ? "Copied" : "Copy failed";
  setTimeout(() => { button.textContent = before; }, 1600);
}

async function OnlyUndescribedAsync(): Promise<void>
{
  const paths = healthReport?.undescribedPaths ?? [];
  if (paths.length === 0) return;
  // The map hides undescribed files while "Described only" is on, so turn it off and wait for the
  // redraw that brings them onto the map before narrowing to them.
  const box = document.getElementById("opt-ingested") as HTMLInputElement | null;
  if (box !== null && box.checked)
  {
    box.checked = false;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise<void>((done) =>
    {
      const timer = setTimeout(done, 2000);
      On("codespace:built", () => { clearTimeout(timer); done(); }, { once: true });
    });
  }
  await ShowOnlyAsync(paths);
}

export { RenderHealthAsync, CopyHealthAsync, OnlyUndescribedAsync };
