import { Api } from "../net/endpoint.js";
import { Emit } from "../core/events.js";
import { EscapeHtml } from "./code.js";

interface IDiffFile { path: string; diff: string; truncated: boolean }

function LineClass(line: string): string
{
  if (line.startsWith("@@"))
  {
    return "hunk";
  }
  if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ") || line.startsWith("index "))
  {
    return "meta";
  }
  if (line.startsWith("+"))
  {
    return "add";
  }
  if (line.startsWith("-"))
  {
    return "del";
  }
  return "";
}

function RenderDiff(files: readonly IDiffFile[]): string
{
  const parts: string[] = [];
  for (const file of files)
  {
    parts.push('<div class="diff-file">' + EscapeHtml(file.path) + "</div>");
    if (file.diff.trim() === "")
    {
      parts.push('<div class="diff-line meta">(no change since the last commit)</div>');
      continue;
    }
    for (const line of file.diff.replace(/\n$/, "").split("\n"))
    {
      parts.push('<div class="diff-line ' + LineClass(line) + '">' + (EscapeHtml(line) || " ") + "</div>");
    }
    if (file.truncated)
    {
      parts.push('<div class="diff-line meta">(diff cut here: too long)</div>');
    }
  }
  return '<div class="diff-wrap">' + parts.join("") + "</div>";
}

// Opens the change since the last commit of these files in the code panel.
export async function OpenDiffAsync(paths: readonly string[]): Promise<void>
{
  if (paths.length === 0)
  {
    return;
  }
  Emit("codespace:close-repo");
  const nameElement = document.getElementById("codeblock-name")!;
  const codeElement = document.getElementById("symbol-code")!;
  const panelElement = document.getElementById("codeblock")!;
  nameElement.textContent = "Diff · " + (paths.length === 1 ? paths[0] : paths.length + " files");
  codeElement.innerHTML = '<div class="diff-wrap"><div class="diff-line meta">Reading the diff…</div></div>';
  panelElement.hidden = false;
  try
  {
    const response = await fetch(Api("diff", { path: paths }), { cache: "no-cache" });
    if (!response.ok)
    {
      throw new Error("diff " + response.status);
    }
    const answer = await response.json() as { files: IDiffFile[] };
    codeElement.innerHTML = RenderDiff(answer.files);
  }
  catch
  {
    codeElement.innerHTML = '<div class="diff-wrap"><div class="diff-line del">(could not read the diff)</div></div>';
  }
}
