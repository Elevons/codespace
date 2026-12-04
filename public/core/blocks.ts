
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

export interface BlockInfo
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
  blocks: BlockInfo[];
}

export interface IFloor
{
  block: BlockInfo;
  thickness: number;
  center: number;
}

export const STACK_SCALE = 1.5;

const MaxFloorLines = 60;

function floorWeight(block: BlockInfo): number
{
  return Math.sqrt(Math.max(1, Math.min(MaxFloorLines, block.endLine - block.line + 1)));
}

export function stackLayout(blocks: ReadonlyArray<BlockInfo>, height: number): IFloor[]
{
  if (blocks.length === 0 || height <= 0) return [];
  const lifts = blocks.map((block) => ({ block, weight: floorWeight(block) }));
  const total = lifts.reduce((sum, lift) => sum + lift.weight, 0);
  const scale = height / total;
  const floors: IFloor[] = [];
  let bottom = 0;
  for (let i = lifts.length - 1; i >= 0; i--)
  {
    const thickness = lifts[i].weight * scale;
    floors.push({ block: lifts[i].block, thickness, center: bottom + thickness / 2 });
    bottom += thickness;
  }
  return floors;
}

export function blockColor(kind: BlockKind): string
{
  return BLOCK_COLORS[kind] ?? BLOCK_COLORS.declaration;
}

export function shortSummary(text: string, length = 160): string
{
  const one = text.replace(/\s+/g, " ").trim();
  if (one.length <= length) return one;
  const cut = one.slice(0, length);
  const space = cut.lastIndexOf(" ");
  return (space > length * 0.6 ? cut.slice(0, space) : cut).replace(/[.,;:]$/, "") + "…";
}

export interface IPreviewSlab
{
  y: number;
  h: number;
  kind: BlockKind;
}

const PreviewGap = 0.04;

export function previewSlabs(blocks: ReadonlyArray<BlockInfo>, height: number, maxSlabs = 6): IPreviewSlab[]
{
  const parts = stackLayout(blocks, height).map((floor) => ({ h: floor.thickness, kind: floor.block.kind }));
  while (parts.length > Math.max(1, maxSlabs))
  {
    let at = 0;
    for (let i = 1; i < parts.length - 1; i++) if (parts[i].h + parts[i + 1].h < parts[at].h + parts[at + 1].h) at = i;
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
