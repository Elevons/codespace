import { S } from "../core/state.js";
import { scene, glow } from "./scene.js";
import { Batch, batchOf, colorOf } from "./batch.js";
import { api } from "../net/endpoint.js";
import { blockColor, previewSlabs, type BlockInfo, type BlockKind } from "../core/blocks.js";

interface IOutlineBlock { kind: BlockKind; start: number; end: number }

export interface ISlabs
{
  sync(chosen: string | null): void;
  covered(): ReadonlySet<string>;
  dispose(): void;
}

const MaxSlabs = 6;
const Chunk = 64;

// The outline takes its files as a repeated path parameter, as the diff route does. A record cannot
// carry a key twice, so api supplies the address and the paths are appended, which keeps ?repo= and
// the subpath the page was opened under.
function outlineUrl(paths: string[]): string
{
  const base = api("blocks/outline");
  const query = paths.map((path) => `path=${encodeURIComponent(path)}`).join("&");
  return base + (base.includes("?") ? "&" : "?") + query;
}

async function fetchOutline(paths: string[]): Promise<Map<string, IOutlineBlock[]>>
{
  const result = new Map<string, IOutlineBlock[]>();
  for (let at = 0; at < paths.length; at += Chunk)
  {
    const answer = await fetch(outlineUrl(paths.slice(at, at + Chunk)));
    if (!answer.ok) throw new Error("outline " + answer.status);
    const body = await answer.json() as Record<string, IOutlineBlock[]>;
    for (const [path, blocks] of Object.entries(body)) if (blocks.length > 0) result.set(path, blocks);
  }
  return result;
}

function asBlocks(outline: IOutlineBlock[]): BlockInfo[]
{
  return outline.map((one, i) => ({ name: String(i), kind: one.kind, line: one.start, endLine: one.end, summary: "", fromComment: false, refs: [] }));
}

// Thin separated slabs on every lifted file, drawn in one batch, amber for a file changed since HEAD. A file
// whose outline is missing keeps its plain box, so a failed request costs nothing but the preview.
export function buildSlabs(paths: string[], onChange: () => void, changed: ReadonlySet<string> = new Set()): ISlabs
{
  const mesh = BABYLON.MeshBuilder.CreateBox("projection-slabs", { size: 1 }, scene);
  glow.addExcludedMesh(mesh);
  const batch: Batch = batchOf(mesh, 0.4, 1);
  const plan = new Map<string, { first: number; blocks: BlockInfo[] }>();
  let ready = new Set<string>();
  let disposed = false;

  fetchOutline(paths).then((outline) =>
  {
    if (disposed) return;
    let next = 0;
    for (const path of paths)
    {
      const blocks = outline.get(path);
      if (blocks === undefined) continue;
      plan.set(path, { first: next, blocks: asBlocks(blocks) });
      next += MaxSlabs;
    }
    batch.resize(Math.max(1, next));
    ready = new Set(plan.keys());
    onChange();
  }).catch(() => { /* the plain boxes stay */ });

  return {
    covered: () => ready,
    sync(chosen): void
    {
      for (const [path, entry] of plan)
      {
        const rec = S.fileRecords.get(path);
        for (let i = 0; i < MaxSlabs; i++) batch.hide(entry.first + i);
        if (rec === undefined || path === chosen) continue;
        const at = rec.shape.position, size = rec.shape.scaling;
        const base = at.y - size.y / 2;
        previewSlabs(entry.blocks, size.y, MaxSlabs).forEach((slab, i) =>
        {
          const color = colorOf(changed.has(path) ? "#f0a020" : blockColor(slab.kind));
          batch.place(entry.first + i, at.x, base + slab.y + slab.h / 2, at.z, size.x * 0.98, Math.max(0.004, slab.h), size.z * 0.98);
          batch.paint(entry.first + i, color.r, color.g, color.b);
        });
      }
      batch.flush();
    },
    dispose(): void
    {
      disposed = true;
      mesh.material?.dispose();
      mesh.dispose();
    },
  };
}
