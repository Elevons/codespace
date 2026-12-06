import { api } from "../net/endpoint.js";
import { emit } from "../core/events.js";
import { escapeHtml } from "./code.js";

interface IDiffFile { path: string; diff: string; truncated: boolean }

function lineClass(line: string): string
{
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index ")) return "meta";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "";
}

function renderDiff(files: readonly IDiffFile[]): string
{
  const parts: string[] = [];
  for (const file of files)
  {
    parts.push('<div class="diff-file">' + escapeHtml(file.path) + "</div>");
    if (file.diff.trim() === "") { parts.push('<div class="diff-line meta">(no change since the last commit)</div>'); continue; }
    for (const line of file.diff.replace(/\n$/, "").split("\n"))
      parts.push('<div class="diff-line ' + lineClass(line) + '">' + (escapeHtml(line) || " ") + "</div>");
    if (file.truncated) parts.push('<div class="diff-line meta">(diff cut here: too long)</div>');
  }
  return '<div class="diff-wrap">' + parts.join("") + "</div>";
}

// Opens the change since the last commit of these files in the code panel.
export async function openDiff(paths: readonly string[]): Promise<void>
{
  if (paths.length === 0) return;
  emit("codespace:close-repo");
  const name = document.getElementById("codeblock-name")!;
  const code = document.getElementById("symbol-code")!;
  const panel = document.getElementById("codeblock")!;
  name.textContent = "Diff · " + (paths.length === 1 ? paths[0] : paths.length + " files");
  code.innerHTML = '<div class="diff-wrap"><div class="diff-line meta">Reading the diff…</div></div>';
  panel.hidden = false;
  try
  {
    const response = await fetch(api("diff", { paths: paths.join(",") }), { cache: "no-cache" });
    if (!response.ok) throw new Error("diff " + response.status);
    const answer = await response.json() as { files: IDiffFile[] };
    code.innerHTML = renderDiff(answer.files);
  }
  catch
  {
    code.innerHTML = '<div class="diff-wrap"><div class="diff-line del">(could not read the diff)</div></div>';
  }
}
