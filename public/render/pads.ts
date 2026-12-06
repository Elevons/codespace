import { S, ColorFor, IsLitRecord, LayerRank, IsDesign } from "../core/state.js";
import { scene } from "./scene.js";
import { ColorOf, LazyPair } from "./batch.js";

// A thin ring on each file's own layer plane, right under the block, in the layer's colour, so the
// layer a file belongs to reads at a glance even where the block sits above the plane or has been
// lifted out onto a route's lane. Files with no declared layer have no ring. Every ring is a copy
// in one of two batches, bright and faded, so thousands of rings cost two draws.
const pads = LazyPair(
  (name) => BABYLON.MeshBuilder.CreateTorus(name, { diameter: 1, thickness: 0.0175, tessellation: 40 }, scene),
  0.7,
  { name: "pads", alpha: 0.9 },
  { name: "pads-faint", alpha: 0.12 });

// Gives the ring batches one slot per file on the map, the same slot as its box.
export function ResizePads(count: number): void
{
  pads.Pair().Resize(count);
}

function SyncPads(): void
{
  const pair = pads.Pair();
  const layered = S.LAYERS.length > 0;
  for (const record of S.fileRecords.values())
  {
    const layer = layered ? S.FILE_LAYERS.get(record.path) : undefined;
    const rank = layer === undefined ? -1 : LayerRank(layer);
    if (rank < 0 || IsDesign())
    {
      pair.Hide(record.slot);
      continue;
    }
    const position = record.shape.position, size = record.shape.scaling;
    const across = Math.max(size.x, size.z) * 1.5;
    pair.Place(record.slot, IsLitRecord(record), position.x, rank * S.layerGap + 0.012, position.z, across, 1, across);
    pair.Paint(record.slot, ColorOf(ColorFor(layer!)));
  }
  pair.Flush();
}

export { SyncPads };
