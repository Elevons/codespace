import { S } from "../core/state.js";
import { ChangeAmberHex } from "../core/tags.js";
import { scene, glow } from "./scene.js";
import { Batch, BatchOf, ColorOf } from "./batch.js";
import { Api } from "../net/endpoint.js";
import { BlockColor, PreviewSlabs, type IBlockInfo, type BlockKind } from "../core/blocks.js";

interface IOutlineBlock { kind: BlockKind; start: number; end: number }

export interface ISlabs
{
  Sync(chosen: string | null): void;
  Covered(): ReadonlySet<string>;
  Dispose(): void;
}

const MaxSlabs = 6;
const Chunk = 64;

// The outline takes its files as a repeated path parameter, as the diff route does. A record cannot
// carry a key twice, so api supplies the address and the paths are appended, which keeps ?repo= and
// the subpath the page was opened under.
function OutlineUrl(paths: string[]): string
{
  const base = Api("blocks/outline");
  const query = paths.map((path) => `path=${encodeURIComponent(path)}`).join("&");
  return base + (base.includes("?") ? "&" : "?") + query;
}

async function FetchOutlineAsync(paths: string[]): Promise<Map<string, IOutlineBlock[]>>
{
  const result = new Map<string, IOutlineBlock[]>();
  for (let at = 0; at < paths.length; at += Chunk)
  {
    const answer = await fetch(OutlineUrl(paths.slice(at, at + Chunk)));
    if (!answer.ok)
    {
      throw new Error("outline " + answer.status);
    }
    const body = await answer.json() as Record<string, IOutlineBlock[]>;
    for (const [path, blocks] of Object.entries(body))
    {
      if (blocks.length > 0)
      {
        result.set(path, blocks);
      }
    }
  }
  return result;
}

function AsBlocks(outline: IOutlineBlock[]): IBlockInfo[]
{
  return outline.map((block, index) => ({ name: String(index), kind: block.kind, line: block.start, endLine: block.end, summary: "", fromComment: false, refs: [] }));
}

// Thin separated slabs on every lifted file, drawn in one batch, amber for a file changed since HEAD. A file
// whose outline is missing keeps its plain box, so a failed request costs nothing but the preview.
export function BuildSlabs(paths: string[], onChange: () => void, changed: ReadonlySet<string> = new Set()): ISlabs
{
  const mesh = BABYLON.MeshBuilder.CreateBox("projection-slabs", { size: 1 }, scene);
  glow.addExcludedMesh(mesh);
  const batch: Batch = BatchOf(mesh, 0.4, 1);
  const plan = new Map<string, { first: number; blocks: IBlockInfo[] }>();
  let ready = new Set<string>();
  let disposed = false;

  FetchOutlineAsync(paths).then((outline) =>
  {
    if (disposed)
    {
      return;
    }
    let next = 0;
    for (const path of paths)
    {
      const blocks = outline.get(path);
      if (blocks === undefined)
      {
        continue;
      }
      plan.set(path, { first: next, blocks: AsBlocks(blocks) });
      next += MaxSlabs;
    }
    batch.Resize(Math.max(1, next));
    ready = new Set(plan.keys());
    onChange();
  }).catch(() => { /* the plain boxes stay */ });

  return {
    Covered: () => ready,
    Sync(chosen: string | null): void
    {
      for (const [path, entry] of plan)
      {
        const record = S.fileRecords.get(path);
        for (let index = 0; index < MaxSlabs; index++)
        {
          batch.Hide(entry.first + index);
        }
        if (record === undefined || path === chosen)
        {
          continue;
        }
        const at = record.shape.position, size = record.shape.scaling;
        const base = at.y - size.y / 2;
        for (const [index, slab] of PreviewSlabs(entry.blocks, size.y, MaxSlabs).entries())
        {
          const color = ColorOf(changed.has(path) ? ChangeAmberHex : BlockColor(slab.kind));
          batch.Place(entry.first + index, at.x, base + slab.y + slab.h / 2, at.z, size.x * 0.98, Math.max(0.004, slab.h), size.z * 0.98);
          batch.Paint(entry.first + index, color.r, color.g, color.b);
        }
      }
      batch.Flush();
    },
    Dispose(): void
    {
      disposed = true;
      mesh.material?.dispose();
      mesh.dispose();
    },
  };
}
