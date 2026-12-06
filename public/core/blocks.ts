
export type BlockKind = "import" | "constant" | "type" | "function" | "class" | "section" | "declaration";

const BLOCK_COLORS: Record<BlockKind, string> = {
  import: "#5fa8d3",
  constant: "#d7a747",
  type: "#8f7ce0",
  function: "#3fae7d",
  class: "#2f9c95",
  section: "#c46ecb",
  declaration: "#8a93a2",
};

export interface IBlockInfo
{
  name: string;
  kind: BlockKind;
  line: number;
  endLine: number;
  summary: string;
  fromComment: boolean;
  fromModel?: boolean;
  fromNotes?: boolean;
  details?: { name: string; note: string }[];
  members?: string[];
  refs: string[];
  imports?: string[];
  exported?: boolean;
}

export interface IBlocksReport
{
  path: string;
  lines: number;
  blocks: IBlockInfo[];
}

export interface IFloor
{
  block: IBlockInfo;
  thickness: number;
  center: number;
}

export const STACK_SCALE = 1.5;

const MaxFloorLines = 60;
const MAX_SUMMARY_LENGTH = 160;
const MAX_PREVIEW_SLABS = 6;

function FloorWeight(block: IBlockInfo): number
{
  return Math.sqrt(Math.max(1, Math.min(MaxFloorLines, block.endLine - block.line + 1)));
}

export function StackLayout(blocks: ReadonlyArray<IBlockInfo>, height: number): IFloor[]
{
  if (blocks.length === 0 || height <= 0) return [];
  const lifts = blocks.map((block) => ({ block, weight: FloorWeight(block) }));
  const total = lifts.reduce((sum, lift) => sum + lift.weight, 0);
  const scale = height / total;
  const floors: IFloor[] = [];
  let bottom = 0;
  for (let index = lifts.length - 1; index >= 0; index--)
  {
    const thickness = lifts[index].weight * scale;
    floors.push({ block: lifts[index].block, thickness, center: bottom + thickness / 2 });
    bottom += thickness;
  }
  return floors;
}

export function BlockColor(kind: BlockKind): string
{
  return BLOCK_COLORS[kind] ?? BLOCK_COLORS.declaration;
}

export function ShortSummary(text: string, length = MAX_SUMMARY_LENGTH): string
{
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= length) return one;
  const cut = one.slice(0, length);
  const space = cut.lastIndexOf(" ");
  return (space > length * 0.6 ? cut.slice(0, space) : cut).replace(/[.,;:]$/, "") + "…";
}

interface IPreviewSlab
{
  y: number;
  h: number;
  kind: BlockKind;
}

const PreviewGap = 0.04;

export function PreviewSlabs(blocks: ReadonlyArray<IBlockInfo>, height: number, maxSlabs = MAX_PREVIEW_SLABS): IPreviewSlab[]
{
  const parts = StackLayout(blocks, height).map((floor) => ({ h: floor.thickness, kind: floor.block.kind }));
  while (parts.length > Math.max(1, maxSlabs))
  {
    let at = 0;
    for (let index = 1; index < parts.length - 1; index++) if (parts[index].h + parts[index + 1].h < parts[at].h + parts[at + 1].h) at = index;
    const a = parts[at], b = parts[at + 1];
    parts.splice(at, 2, { h: a.h + b.h, kind: a.h >= b.h ? a.kind : b.kind });
  }
  const gap = Math.min(height * PreviewGap, parts.length > 0 ? height / parts.length / 3 : 0);
  const slabs: IPreviewSlab[] = [];
  let bottom = 0;
  for (const part of parts)
  {
    slabs.push({ y: bottom + gap / 2, h: Math.max(0, part.h - gap), kind: part.kind });
    bottom += part.h;
  }
  return slabs;
}
