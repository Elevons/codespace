import { S, FILE_SIZE, FILE_H, TILE_GAP, MARGIN, PLATE_H, FLOOR_STEP, AREA_PER_WEIGHT, IsCode, InScene, LayerRank, LinesOf, RenderEdges, FilePath, HiddenByExtras } from "../core/state.js";
import { V3 } from "./scene.js";
import { AncestorFolders } from "../core/filter.js";
import { SyncMeshes } from "./meshes.js";
import type { IEntry, IGraphNode } from "../core/types.js";

// Lays out the whole tree as a treemap, then hands it to the shapes on screen.
function Build(): void
{
  S.boxes.length = 0;
  for (const [index, node] of S.NODES.entries())
  {
    node.index = index;
    node.children = node.children ?? [];
    node.parent = null;
  }
  for (const node of S.NODES)
  {
    for (const child of node.children)
    {
      child.parent = node;
    }
  }

  const root = S.NODES.find((node) => node.id === "");
  if (root === undefined)
  {
    return;
  }

  // Folders that hold a file whose own eye brings it back stay open, so that file can still be drawn.
  keptOpen.clear();
  for (const path of S.outliner.shownFiles)
  {
    for (const folder of AncestorFolders(path))
    {
      keptOpen.add(folder);
    }
  }
  MarkHidden(root, false);
  liveLayers.clear();
  WeighNode(root);
  S.shownLayers = S.LAYERS.filter((layer) => liveLayers.has(layer));
  const area = Math.max(root.weight ?? 0, 1) * AREA_PER_WEIGHT;
  const width = Math.sqrt(area * 1.5);
  PlaceNode(root, { x: -width / 2, z: -area / width / 2, w: width, d: area / width }, 0);
  SyncMeshes();
  RenderEdges();
}

// Re-stacks the boxes when the spread slider moves the layer gap. Only a file's height depends on
// the gap, never the treemap or a folder, so this skips the layout, the tiles, and every folder:
// the boxes follow the slider at once, and their rings, threads, and labels follow them. `snap`
// false moves only the resting heights, so leaving the design view can glide back instead.
function Restack(snap = true): void
{
  const layered = S.LAYERS.length > 0;
  for (const box of S.boxes)
  {
    const layer = layered ? S.FILE_LAYERS.get(box.path) : undefined;
    const rank = layer === undefined ? -1 : LayerRank(layer);
    const topY = S.NODES[box.node]?.topY ?? 0;
    const baseY = rank < 0 ? topY : Math.max(topY, rank * S.layerGap);
    box.terrace.y = baseY + box.terraceSize.y / 2;
    const record = S.fileRecords.get(box.path);
    if (record === undefined)
    {
      continue;
    }
    record.terrace.y = box.terrace.y;
    record.target.y = box.terrace.y;
    // The slider should feel attached to the boxes, so a box at rest takes its new height at once.
    // A box lifted onto a shown route's lane glides instead, since that lane is not its resting spot.
    if (snap && (S.trace === null || !S.trace.trace || !S.trace.set.has(box.path)))
    {
      record.shape.position.y = box.terrace.y;
    }
  }
  for (const index of S.shownLayers.keys())
  {
    const plane = S.layerPlanes[index];
    if (plane !== undefined)
    {
      plane.position.y = index * S.layerGap;
    }
  }
  S.dirty = true;
  S.edgesDirty = true;
}

// The layers that hold at least one drawn file, gathered while the folders are weighed.
const liveLayers = new Set<string>();

// Folders above a file that is shown on its own, despite a hidden folder around it.
const keptOpen = new Set<string>();

// Marks each folder hidden if it, or any folder above it, is in the hidden set, unless it holds
// a file shown on its own; the files' own visibility then decides what is drawn inside it.
function MarkHidden(node: IGraphNode, parentHidden: boolean): void
{
  node.hidden = (parentHidden || S.hiddenFolders.has(node.id) || HiddenByExtras(node.id)) && !keptOpen.has(node.id);
  for (const child of node.children)
  {
    MarkHidden(child, node.hidden);
  }
}

// Lists what each folder holds (its visible subfolders and its files) and how much floor
// the whole folder asks for: one unit per file, the subfolders' own, and room for the
// folder's margin, which grows with the edge of what it holds.
function WeighNode(node: IGraphNode): void
{
  node.entries = [];
  for (const child of node.children)
  {
    if (child.hidden)
    {
      continue;
    }
    WeighNode(child);
    // A folder with nothing left to draw drops out, so a filter shows only what is relevant to it.
    if (child.entries!.length === 0)
    {
      child.hidden = true;
      continue;
    }
    node.entries.push({ dir: child, weight: child.weight ?? 0, x: 0, z: 0, w: 0, d: 0 });
  }
  for (const [fileIndex] of node.files.entries())
  {
    const path = FilePath(node.index!, fileIndex);
    // An eye in the outliner hides a file, its subsystem, its layer, or its folder from the scene,
    // and a filter chip keeps only the files that match it.
    if (!InScene(path))
    {
      continue;
    }
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined)
    {
      liveLayers.add(layer);
    }
    node.entries!.push({ fileIndex, path, weight: 1, x: 0, z: 0, w: 0, d: 0 });
  }
  const held = node.entries.reduce((sum, entry) => sum + entry.weight, 0);
  node.weight = held + 1.6 * Math.sqrt(held) + 1;
}

// The worst aspect ratio in a row of areas laid along a side of the given length.
function WorstAspect(areas: number[], sum: number, side: number): number
{
  const thickness = sum / side;
  let worst = 1;
  for (const area of areas)
  {
    worst = Math.max(worst, area / (thickness * thickness), (thickness * thickness) / area);
  }
  return worst;
}

// Squarified treemap: splits the rectangle among the entries by weight, largest first,
// adding to a row while that keeps its tiles closer to square. Sets x, z, w, d on each entry.
function Squarify(entries: IEntry[], x: number, z: number, w: number, d: number): void
{
  const items = [...entries].sort((first, second) => second.weight - first.weight);
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  if (total <= 0 || w <= 0 || d <= 0)
  {
    return;
  }
  const scale = (w * d) / total;
  let start = 0;
  while (start < items.length)
  {
    const side = Math.min(w, d);
    const areas: number[] = [];
    let sum = 0;
    let worst = Infinity;
    while (start + areas.length < items.length)
    {
      const area = items[start + areas.length].weight * scale;
      const nextWorst = WorstAspect([...areas, area], sum + area, side);
      if (areas.length > 0 && nextWorst > worst)
      {
        break;
      }
      areas.push(area);
      sum += area;
      worst = nextWorst;
    }

    // Lay the row along the short side; it takes `thickness` off the rectangle.
    const thickness = sum / side;
    let cursor = w >= d ? z : x;
    for (const [offset, area] of areas.entries())
    {
      const item = items[start + offset], length = area / thickness;
      if (w >= d)
      {
        item.x = x;
        item.z = cursor;
        item.w = thickness;
        item.d = length;
      }
      else
      {
        item.x = cursor;
        item.z = z;
        item.w = length;
        item.d = thickness;
      }
      cursor += length;
    }
    if (w >= d)
    {
      x += thickness;
      w -= thickness;
    }
    else
    {
      z += thickness;
      d -= thickness;
    }
    start += areas.length;
  }
}

// Places a folder's tile in its rectangle, and inside it a treemap of its subfolders and
// file boxes. Nesting reads on the floor: each level is a tile laid on its parent, one thin
// step higher. Every file box has the same footprint, centred in its cell; its height is the
// line count, and it rises to its layer's plane when layers are declared.
function PlaceNode(node: IGraphNode, rect: { x: number; z: number; w: number; d: number }, level: number): void
{
  if (node.hidden)
  {
    return;
  }
  const layered = S.LAYERS.length > 0;
  node.level = level;
  node.cx = rect.x + rect.w / 2;
  node.cz = rect.z + rect.d / 2;
  node.tileW = rect.w;
  node.tileD = rect.d;
  node.baseY = 0;
  node.topY = PLATE_H + level * FLOOR_STEP;

  const pad = Math.min(MARGIN, 0.15 * Math.min(rect.w, rect.d));
  Squarify(node.entries!, rect.x + pad, rect.z + pad, rect.w - pad * 2, rect.d - pad * 2);
  for (const entry of node.entries!)
  {
    if (entry.dir !== undefined)
    {
      // Sibling tiles are pulled apart by a gap, so their outlines never touch.
      const gap = Math.min(TILE_GAP, 0.15 * Math.min(entry.w, entry.d));
      PlaceNode(entry.dir, { x: entry.x + gap / 2, z: entry.z + gap / 2, w: entry.w - gap, d: entry.d - gap }, level + 1);
      continue;
    }
    const height = IsCode(entry.path!) ? Math.min(1.8, 0.22 + LinesOf(entry.path!) / 260) : FILE_H * 0.6;
    const layerIndex = layered && S.FILE_LAYERS.has(entry.path!) ? LayerRank(S.FILE_LAYERS.get(entry.path!)!) : -1;
    const baseY = layerIndex >= 0 ? Math.max(node.topY!, layerIndex * S.layerGap) : node.topY!;
    const side = Math.min(FILE_SIZE, Math.min(entry.w, entry.d) - 0.2);
    S.boxes.push({
      path: entry.path!, node: node.index!, file: entry.fileIndex!,
      terrace: new V3(entry.x + entry.w / 2, baseY + height / 2, entry.z + entry.d / 2),
      terraceSize: new V3(side, height, side),
    });
  }
}

export { Build, Restack };
