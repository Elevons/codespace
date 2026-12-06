import { S, copyText } from "../core/state.js";
import { escapeHtml } from "./code.js";
import type { IHealthAnswer } from "../data/health.js";
import { body, fileRow, getJson, insight, only, stat } from "./insight-common.js";

let healthReport: IHealthAnswer | null = null;

/* ---- health ---- */

async function renderHealth(mine: number): Promise<void>
{
  const health: IHealthAnswer = await getJson("health");
  if (mine !== insight.wanted) return;
  healthReport = health;
  const breaks = health.breakGroups.map((group) =>
  {
    const examples = group.examples.flatMap((example) => [example.from, example.to]);
    return '<div class="irow rich">' +
      '<span class="iname">' + escapeHtml(group.from) + " → " + escapeHtml(group.to) + "</span>" +
      '<span class="inum">' + group.count + "</span>" +
      '<button type="button" class="iact small" data-show-paths="' + escapeHtml(examples.join("\n")) + '" data-show-title="' +
        escapeHtml("Imports up a layer: " + group.from + " → " + group.to) + '">Show</button>' +
      '<span class="isub">' + (group.ordinary > 0 ? group.ordinary + " go the right way" : "none go the right way") + "</span></div>";
  }).join("");
  const oversized = health.oversized.map((file) => fileRow(file.path, file.lines + " lines")).join("");
  const secrets = health.secrets.map((finding) => fileRow(finding.path, finding.key, finding.hint, finding.path + ":" + finding.line)).join("");
  const issues = health.issues.map((issue) => '<p class="hint">' + escapeHtml(issue) + "</p>").join("");
  const undescribed = health.undescribed > 0
    ? '<h4 class="ihead">Not described · ' + health.undescribed + "</h4>" +
      '<div class="ilist">' + health.undescribedPaths.map((path) => fileRow(path, "")).join("") + "</div>"
    : "";
  body.innerHTML =
    '<div class="istats">' + stat(health.files, "files") + stat(health.codeFiles, "code files") +
      stat(health.lines.toLocaleString(), "lines") + stat(health.imports, "imports") + "</div>" +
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
    health.notes.map((note) => '<p class="hint">' + escapeHtml(note) + "</p>").join("");
}

async function copyHealth(button: HTMLElement): Promise<void>
{
  const health = healthReport;
  if (health === null) return;
  const lines = [`Codespace health for ${S.repoName} (${health.files} files, ${health.lines} lines).`]
  for (const group of health.breakGroups) lines.push(`${group.count} imports go up a layer: ${group.from} → ${group.to}.`)
  for (const issue of health.issues) lines.push(issue)
  for (const file of health.oversized) lines.push(`${file.path} has ${file.lines} lines.`)
  for (const finding of health.secrets) lines.push(`${finding.path}:${finding.line} holds a value named ${finding.key} that looks like a key; it may be public on purpose.`)
  if (health.undescribed > 0) lines.push(`${health.undescribed} files have no description yet.`)
  lines.push("Read the files named above and change what is real. These are patterns, not proof.")
  const before = button.textContent;
  const copied = await copyText(lines.join("\n"));
  button.textContent = copied ? "Copied" : "Copy failed";
  setTimeout(() => { button.textContent = before; }, 1600);
}

async function onlyUndescribed(): Promise<void>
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
      window.addEventListener("codespace:built", () => { clearTimeout(timer); done(); }, { once: true });
    });
  }
  await only(paths);
}

export { renderHealth, copyHealth, onlyUndescribed };
