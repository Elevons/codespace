import { S, render, renderEdges } from "../core/state.js";
import { readBlockSummaries, readBlocks, readSource } from "../data/repo.js";
import { blockColor, type BlockInfo, type IBlocksReport } from "../core/blocks.js";
import { escapeHtml, renderCode } from "./code.js";

// The last file chosen, so a slow read cannot paint over a newer choice.
let blocksWanted = 0;

// The opened file's lines, so a block's source can be shown by its line range.
let blockLines: string[] = [];

// The path whose blocks the panel is showing, for the code panel's language guess.
let shownPath = "";

// A block name a search asked for, opened once its file's blocks are read.
let pendingBlock: string | null = null;

// Asks the server for the blocks one file is made of, and lists them beside a strip of the
// whole file. The blocks are read when the file is opened, never for a whole repository.
async function showBlocks(path: string): Promise<void>
{
  const wanted = ++blocksWanted;
  shownPath = path;
  const box = document.getElementById("symbols");
  if (!box) return;
  let text = "", report: IBlocksReport | null = null;
  try
  {
    [text, report] = await Promise.all([readSource(path), readBlocks(path)]);
  }
  catch { /* an unreadable file simply lists nothing */ }
  if (wanted !== blocksWanted) return;
  // A new file's blocks replace the last list, and close any block that was open.
  blockLines = text.split("\n");
  hideCode();
  S.selectedBlock = -1;
  if (report === null || report.blocks.length === 0)
  {
    box.innerHTML = '<p class="hint">No blocks found.</p>';
    return;
  }
  // The file may be read again on a second choice. Keep the report already on the map when the
  // blocks the floors read are the same, so the stack keeps its geometry instead of rebuilding
  // and reopening; a change to a kind or a span still rebuilds.
  const known = S.BLOCKS.get(path);
  const unchanged = known !== undefined && known.lines === report.lines && known.blocks.length === report.blocks.length &&
    known.blocks.every((block, at) =>
    {
      const fresh = report!.blocks[at];
      return block.name === fresh.name && block.kind === fresh.kind && block.line === fresh.line &&
        block.endLine === fresh.endLine &&
        block.exported === fresh.exported && (block.members?.join("\u0000") ?? "") === (fresh.members?.join("\u0000") ?? "");
    });
  if (!unchanged) S.BLOCKS.set(path, report);
  box.innerHTML = railHtml(report);
  render();
  // The chosen file's wires can now meet its floors rather than its whole box.
  renderEdges();
  // Blocks with no comment show a plain description first, and the model's sentence when it comes.
  if (report.blocks.some((block) => block.fromComment === false)) void fillSummaries(path, report, wanted, box);
  // A block picked from search opens straight away, once its file's blocks are in hand.
  if (pendingBlock === null) return;
  const requested = pendingBlock;
  pendingBlock = null;
  const found = report.blocks.findIndex((block) => block.name === requested || block.members?.includes(requested));
  if (found >= 0) openBlockAt(found);
}

// The block rail: a strip of the whole file, one mark per block, beside a row of summaries.
// The strip is line-accurate in the manner of SeeSoft, so a person sees where each block sits.
function railHtml(report: IBlocksReport): string
{
  const total = Math.max(1, report.lines);
  const strip = report.blocks.map((block, index) =>
  {
    const top = (block.line - 1) / total * 100;
    const height = Math.max(0.8, (block.endLine - block.line + 1) / total * 100);
    return '<i class="rail-mark" data-block="' + index +
      '" style="top:' + top.toFixed(2) + "%;height:" + height.toFixed(2) + "%;background:" + blockColor(block.kind) +
      '" title="' + escapeHtml(block.name) + '"></i>';
  }).join("");
  const rows = report.blocks.map((block, index) => railRow(block, index)).join("");
  return '<h4 class="rail-title">Blocks <span>' + report.blocks.length + "</span></h4>" +
    '<div class="rail"><div class="rail-strip">' + strip + '</div><div class="rail-list">' + rows + "</div></div>";
}

// Fills in a written sentence for each block the source left without a comment. Only the text
// changes, so the strip, the rows, and the chosen block stay where they are.
async function fillSummaries(path: string, report: IBlocksReport, wanted: number, box: HTMLElement): Promise<void>
{
  let summaries: Record<string, string> | null = null;
  try { summaries = await readBlockSummaries(path); }
  catch { return; }
  if (summaries === null || wanted !== blocksWanted || shownPath !== path) return;
  report.blocks.forEach((block, index) =>
  {
    const summary = summaries![block.name + "@" + block.line];
    if (summary === undefined || block.fromComment) return;
    block.summary = summary;
    block.fromModel = true;
    const row = box.querySelector<HTMLElement>('[data-block="' + index + '"] .rail-sum');
    if (row === null) return;
    row.textContent = summary;
    row.classList.remove("made");
    row.title = "";
  });
}

// One block's row: what it is called, what it is for, and which of the file's blocks it uses.
function railRow(block: BlockInfo, index: number): string
{
  const range = "L" + block.line + (block.endLine > block.line ? "–" + block.endLine : "");
  const refs = block.refs.length === 0 ? "" : '<span class="rail-refs">uses ' + escapeHtml(block.refs.join(", ")) + "</span>";
  return '<button type="button" class="rail-row" data-block="' + index + '">' +
    '<span class="rail-kind" style="background:' + blockColor(block.kind) + '"></span>' +
    '<span class="rail-text"><span class="rail-head"><span class="rail-name">' + escapeHtml(block.name) + '</span>' +
    '<span class="rail-lines">' + range + '</span></span>' +
    '<span class="rail-sum' + (block.fromComment ? "" : " made") + '" title="' +
    (block.fromComment ? "" : "No comment in the source: this is a plain description of the block.") + '">' +
    escapeHtml(block.summary) + "</span>" + refs + detailsHtml(block) + "</span></button>";
}

// The notes the architecture file keeps on what a block holds, shown while the block is open.
function detailsHtml(block: BlockInfo): string
{
  if (!block.details || block.details.length === 0) return "";
  const label = (name: string) => name.replace(/:(\d+)$/, (_, step: string) => (name.startsWith(":") ? "" : " · ") + "step " + step);
  return '<span class="rail-details">' + block.details.map((detail) =>
    '<span class="rail-detail"><b>' + escapeHtml(label(detail.name)) + "</b> " + escapeHtml(detail.note) + "</span>").join("") + "</span>";
}

// Opens one block of the shown file: its lines in the code panel, and its floor on the map.
// A click on a floor calls this too, so both views pick the same block.
export function openBlockAt(index: number): void
{
  const report = S.BLOCKS.get(shownPath);
  const block = report?.blocks[index];
  if (!block) return;
  // Choosing the block that is already open closes it again, and the source with it.
  const panel = document.getElementById("codeblock")!;
  if (S.selectedBlock === index && panel.hidden === false)
  {
    S.selectedBlock = -1;
    render();
    hideCode();
    document.querySelectorAll<HTMLElement>("#symbols [data-block]").forEach((element) => element.classList.remove("sel"));
    return;
  }
  S.selectedBlock = index;
  render();
  const code = blockLines.slice(block.line - 1, block.endLine).join("\n");
  showCode(block.name, code, shownPath, block.line);
  document.querySelectorAll<HTMLElement>("#symbols [data-block]").forEach((element) =>
  {
    const chosen = Number(element.getAttribute("data-block")) === index;
    element.classList.toggle("sel", chosen);
    if (chosen) element.scrollIntoView({ block: "nearest" });
  });
}

// Opens a block's source in the code panel, or closes it again. The gutter starts at the
// block's own line, so the fragment reads in the file's numbering.
function showCode(name: string, code: string, langName?: string, first = 1): void
{
  window.dispatchEvent(new Event("codespace:close-repo"));
  document.getElementById("codeblock-name")!.textContent = name;
  document.getElementById("symbol-code")!.innerHTML = renderCode(code, langName ?? shownPath, first);
  document.getElementById("codeblock")!.hidden = false;
}

// Opens one block of a file in the code panel, after its file's blocks are read.
function openSymbol(path: string, name: string): void
{
  pendingBlock = name;
  showBlocks(path);
}

function hideCode(): void
{
  const panel = document.getElementById("codeblock");
  if (panel) panel.hidden = true;
}

// Reads a whole file and opens it in the code panel.
async function openFile(path: string): Promise<void>
{
  let text: string;
  try { text = await readSource(path); }
  catch { text = "(could not read this file)"; }
  showCode(path, text);
}

document.getElementById("codeblock-close")!.addEventListener("click", hideCode);

export { showBlocks, openSymbol, openFile, hideCode };
