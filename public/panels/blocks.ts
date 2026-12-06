import { Emit } from "../core/events.js";
import { ChooseBlock, Chosen, S, Render, RenderEdges } from "../core/state.js";
import { ReadBlockSummariesAsync, ReadBlocksAsync, ReadSourceAsync } from "../data/repo.js";
import { BlockColor, type IBlockInfo, type IBlocksReport } from "../core/blocks.js";
import { EscapeHtml, RenderCode } from "./code.js";

// The last file chosen, so a slow read cannot paint over a newer choice.
let blocksRequestId = 0;

// The opened file's lines, so a block's source can be shown by its line range.
let blockLines: string[] = [];

// The path whose blocks the panel is showing, for the code panel's language guess.
let shownPath = "";

// A block name a search asked for, opened once its file's blocks are read.
let pendingBlock: string | null = null;

// Asks the server for the blocks one file is made of, and lists them beside a strip of the
// whole file. The blocks are read when the file is opened, never for a whole repository.
async function ShowBlocksAsync(path: string): Promise<void>
{
  const requestId = ++blocksRequestId;
  shownPath = path;
  const symbolsBox = document.getElementById("symbols");
  if (symbolsBox === null)
  {
    return;
  }

  let text = "";
  let report: IBlocksReport | null = null;
  try
  {
    [text, report] = await Promise.all([ReadSourceAsync(path), ReadBlocksAsync(path)]);
  }
  catch
  {
    // an unreadable file simply lists nothing
  }
  if (requestId !== blocksRequestId)
  {
    return;
  }

  // A new file's blocks replace the last list, and close any block that was open.
  blockLines = text.split("\n");
  HideCode();
  ChooseBlock(-1);
  if (report === null || report.blocks.length === 0)
  {
    symbolsBox.innerHTML = '<p class="hint">No blocks found.</p>';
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
  if (!unchanged)
  {
    S.BLOCKS.set(path, report);
  }
  symbolsBox.innerHTML = RailHtml(report);
  Render();
  // The chosen file's wires can now meet its floors rather than its whole box.
  RenderEdges();
  // Blocks with no comment show a plain description first, and the model's sentence when it comes.
  if (report.blocks.some((block) => block.fromComment === false))
  {
    void FillSummariesAsync(path, report, requestId, symbolsBox);
  }
  // A block picked from search opens straight away, once its file's blocks are in hand.
  if (pendingBlock === null)
  {
    return;
  }
  const requested = pendingBlock;
  pendingBlock = null;
  const found = report.blocks.findIndex((block) => block.name === requested || block.members?.includes(requested));
  if (found >= 0)
  {
    OpenBlockAt(found);
  }
}

// The block rail: a strip of the whole file, one mark per block, beside a row of summaries.
// The strip is line-accurate in the manner of SeeSoft, so a person sees where each block sits.
function RailHtml(report: IBlocksReport): string
{
  const total = Math.max(1, report.lines);
  const strip = report.blocks.map((block, index) =>
  {
    const top = (block.line - 1) / total * 100;
    const height = Math.max(0.8, (block.endLine - block.line + 1) / total * 100);
    return '<i class="rail-mark" data-block="' + index +
      '" style="top:' + top.toFixed(2) + "%;height:" + height.toFixed(2) + "%;background:" + BlockColor(block.kind) +
      '" title="' + EscapeHtml(block.name) + '"></i>';
  }).join("");
  const rows = report.blocks.map((block, index) => RailRow(block, index)).join("");
  return '<h4 class="rail-title">Blocks <span>' + report.blocks.length + "</span></h4>" +
    '<div class="rail"><div class="rail-strip">' + strip + '</div><div class="rail-list">' + rows + "</div></div>";
}

// Fills in a written sentence for each block the source left without a comment. Only the text
// changes, so the strip, the rows, and the chosen block stay where they are.
async function FillSummariesAsync(path: string, report: IBlocksReport, requestId: number, symbolsBox: HTMLElement): Promise<void>
{
  let summaries: Record<string, string> | null = null;
  try
  {
    summaries = await ReadBlockSummariesAsync(path);
  }
  catch
  {
    return;
  }
  if (summaries === null || requestId !== blocksRequestId || shownPath !== path)
  {
    return;
  }
  for (const [index, block] of report.blocks.entries())
  {
    const summary = summaries![block.name + "@" + block.line];
    if (summary === undefined || block.fromComment)
    {
      continue;
    }
    block.summary = summary;
    block.fromModel = true;
    const row = symbolsBox.querySelector<HTMLElement>('[data-block="' + index + '"] .rail-sum');
    if (row === null)
    {
      continue;
    }
    row.textContent = summary;
    row.classList.remove("made");
    row.title = "";
  }
}

// One block's row: what it is called, what it is for, and which of the file's blocks it uses.
function RailRow(block: IBlockInfo, index: number): string
{
  const range = "L" + block.line + (block.endLine > block.line ? "–" + block.endLine : "");
  const refs = block.refs.length === 0 ? "" : '<span class="rail-refs">uses ' + EscapeHtml(block.refs.join(", ")) + "</span>";
  return '<button type="button" class="rail-row" data-block="' + index + '">' +
    '<span class="rail-kind" style="background:' + BlockColor(block.kind) + '"></span>' +
    '<span class="rail-text"><span class="rail-head"><span class="rail-name">' + EscapeHtml(block.name) + '</span>' +
    '<span class="rail-lines">' + range + '</span></span>' +
    '<span class="rail-sum' + (block.fromComment ? "" : " made") + '" title="' +
    (block.fromComment ? "" : "No comment in the source: this is a plain description of the block.") + '">' +
    EscapeHtml(block.summary) + "</span>" + refs + DetailsHtml(block) + "</span></button>";
}

// The notes the architecture file keeps on what a block holds, shown while the block is open.
function DetailsHtml(block: IBlockInfo): string
{
  if (block.details === undefined || block.details.length === 0)
  {
    return "";
  }
  const label = (name: string) => name.replace(/:(\d+)$/, (_, step: string) => (name.startsWith(":") ? "" : " · ") + "step " + step);
  return '<span class="rail-details">' + block.details.map((detail) =>
    '<span class="rail-detail"><b>' + EscapeHtml(label(detail.name)) + "</b> " + EscapeHtml(detail.note) + "</span>").join("") + "</span>";
}

// Opens one block of the shown file: its lines in the code panel, and its floor on the map.
// A click on a floor calls this too, so both views pick the same block.
export function OpenBlockAt(index: number): void
{
  const report = S.BLOCKS.get(shownPath);
  const block = report?.blocks[index];
  if (block === undefined)
  {
    return;
  }
  // Choosing the block that is already open closes it again, and the source with it.
  const panel = document.getElementById("codeblock")!;
  if (Chosen.block === index && panel.hidden === false)
  {
    ChooseBlock(-1);
    Render();
    HideCode();
    for (const element of document.querySelectorAll<HTMLElement>("#symbols [data-block]"))
    {
      element.classList.remove("sel");
    }
    return;
  }
  ChooseBlock(index);
  Render();
  const code = blockLines.slice(block.line - 1, block.endLine).join("\n");
  ShowCode(block.name, code, shownPath, block.line);
  for (const element of document.querySelectorAll<HTMLElement>("#symbols [data-block]"))
  {
    const chosen = Number(element.getAttribute("data-block")) === index;
    element.classList.toggle("sel", chosen);
    if (chosen)
    {
      element.scrollIntoView({ block: "nearest" });
    }
  }
}

// Opens a block's source in the code panel, or closes it again. The gutter starts at the
// block's own line, so the fragment reads in the file's numbering.
function ShowCode(name: string, code: string, langName?: string, first = 1): void
{
  Emit("codespace:close-repo");
  document.getElementById("codeblock-name")!.textContent = name;
  document.getElementById("symbol-code")!.innerHTML = RenderCode(code, langName ?? shownPath, first);
  document.getElementById("codeblock")!.hidden = false;
}

// Opens one block of a file in the code panel, after its file's blocks are read.
function OpenSymbol(path: string, name: string): void
{
  pendingBlock = name;
  ShowBlocksAsync(path);
}

function HideCode(): void
{
  const panel = document.getElementById("codeblock");
  if (panel !== null)
  {
    panel.hidden = true;
  }
}

// Reads a whole file and opens it in the code panel.
async function OpenFileAsync(path: string): Promise<void>
{
  let text: string;
  try
  {
    text = await ReadSourceAsync(path);
  }
  catch
  {
    text = "(could not read this file)";
  }
  ShowCode(path, text);
}

document.getElementById("codeblock-close")!.addEventListener("click", HideCode);

export { ShowBlocksAsync, OpenSymbol, OpenFileAsync, HideCode };
