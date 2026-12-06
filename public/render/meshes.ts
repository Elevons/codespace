import { S, CODESPACE_ALPHA, DEFAULT_BETA, ColorFor, FileColor, IsDesign, IsPhone } from "../core/state.js";
import { V3, scene, camera, engine, MaterialFor, PulseMaterial } from "./scene.js";
import { ResizeBoxes, PaintBox, FlushBoxes } from "./boxes.js";
import { ColorOf } from "./batch.js";
import { ResizePads } from "./pads.js";

let gridMesh: BABYLON.Mesh | null = null;
let plateMesh: BABYLON.Mesh | null = null;
let plateLines: BABYLON.Mesh | null = null;
let extraBounds: { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null = null;

// The map's own extent, which frames the camera and sizes the layer planes while it is drawn.
function SetDesignBounds(bounds: { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null): void
{
  extraBounds = bounds;
}

// Builds, reuses, or retires each file's record so its box sits on its folder's tile.
function SyncMeshes(): void
{
  const seen = new Set<string>();
  // New boxes grow in one after another, but the whole build-in is held to about a second,
  // so a big repository does not keep the map busy for a minute.
  const freshCount = S.boxes.reduce((count, box) => count + (S.fileRecords.has(box.path) ? 0 : 1), 0);
  let fresh = 0;
  for (const [slot, box] of S.boxes.entries())
  {
    seen.add(box.path);
    let record = S.fileRecords.get(box.path);
    if (record === undefined)
    {
      record = {
        path: box.path, node: box.node, file: box.file, slot, lit: true, accent: null,
        shape: { position: box.terrace.clone(), scaling: box.terraceSize.clone() },
        terrace: box.terrace.clone(), target: box.terrace.clone(), targetSize: box.terraceSize.clone(),
      };
      // A new box starts as a sliver on its tile, and the frame loop grows it in.
      record.shape.scaling.set(box.terraceSize.x, 0.01, box.terraceSize.z);
      record.shape.position.set(box.terrace.x, box.terrace.y - box.terraceSize.y / 2 + 0.01, box.terrace.z);
      record.delay = freshCount > 1 ? (fresh++ / (freshCount - 1)) * 1.1 : 0;
      S.fileRecords.set(box.path, record);
    }
    record.slot = slot;
    record.node = box.node;
    record.file = box.file;
    record.terrace = box.terrace.clone();
    record.target = box.terrace.clone();
    record.targetSize = box.terraceSize.clone();
  }
  for (const path of [...S.fileRecords.keys()])
  {
    if (!seen.has(path))
    {
      S.fileRecords.delete(path);
    }
  }
  // The slots follow the new order; the highlight pass, due next frame, paints and places them.
  ResizeBoxes(S.boxes.length);
  ResizePads(S.boxes.length);

  BuildFolderTiles();
  BuildGrid();
  BuildLayerPlanes();
}

// One translucent plane per layer, stacked so each layer's files can rise to it.
function BuildLayerPlanes(): void
{
  for (const plane of S.layerPlanes)
  {
    plane.dispose();
  }
  S.layerPlanes = [];
  if (S.LAYERS.length === 0)
  {
    return;
  }
  const bounds = SceneBounds();
  const width = bounds ? bounds.max.x - bounds.min.x + 6 : 12;
  const depth = bounds ? bounds.max.z - bounds.min.z + 6 : 12;
  const centreX = bounds ? (bounds.min.x + bounds.max.x) / 2 : 0;
  const centreZ = bounds ? (bounds.min.z + bounds.max.z) / 2 : 0;
  for (const [index, name] of S.shownLayers.entries())
  {
    const plane = BABYLON.MeshBuilder.CreateGround("layer:" + name, { width, height: depth }, scene);
    plane.position.set(centreX, index * S.layerGap, centreZ);
    // The sheet is barely there; its coloured outline and the file rings do the reading.
    plane.material = MaterialFor(ColorFor(name), 0.04, 0.06);
    (plane.material as BABYLON.StandardMaterial).backFaceCulling = false;
    plane.isPickable = false;

    const halfX = width / 2, halfZ = depth / 2;
    const border = BABYLON.MeshBuilder.CreateLines("layer-border:" + name, {
      points: [new V3(-halfX, 0, -halfZ), new V3(halfX, 0, -halfZ), new V3(halfX, 0, halfZ), new V3(-halfX, 0, halfZ), new V3(-halfX, 0, -halfZ)],
    }, scene);
    border.color = BABYLON.Color3.FromHexString(ColorFor(name));
    border.alpha = 0.38;
    border.parent = plane;
    border.isPickable = false;
    plane.metadata = { layer: name, rank: index, border };
    // The map keeps the planes only so the gauge can list the layers; they are not drawn.
    plane.setEnabled(!IsDesign());
    S.layerPlanes.push(plane);
  }
}

// Every folder tile in one mesh, with the outlines in one line system, so a repository with
// thousands of folders still costs a handful of draws instead of thousands.
function BuildFolderTiles(): void
{
  if (plateMesh !== null)
  {
    plateMesh.dispose();
    plateMesh = null;
  }
  if (plateLines !== null)
  {
    plateLines.dispose();
    plateLines = null;
  }
  const tileParts: BABYLON.Mesh[] = [];
  const outlineLines: BABYLON.Vector3[][] = [];
  const outlineColors: BABYLON.Color4[][] = [];
  for (const node of S.NODES)
  {
    if (node.hidden || node.cx === undefined || node.cz === undefined)
    {
      continue;
    }
    const thickness = node.topY! - node.baseY!;
    const tile = BABYLON.MeshBuilder.CreateBox("tile", { width: node.tileW, height: thickness, depth: node.tileD }, scene);
    tile.position.set(node.cx, node.baseY! + thickness / 2, node.cz!);
    tileParts.push(tile);
    // A faint bevel of light along each tile's top edge, so folders read as solid ground.
    const y = node.topY! + 0.003, halfWidth = node.tileW! / 2, halfDepth = node.tileD! / 2, centreX = node.cx, centreZ = node.cz!;
    const color = BABYLON.Color3.FromHexString(ColorFor(node.layer)).toColor4(0.5);
    outlineLines.push([new V3(centreX - halfWidth, y, centreZ - halfDepth), new V3(centreX + halfWidth, y, centreZ - halfDepth), new V3(centreX + halfWidth, y, centreZ + halfDepth), new V3(centreX - halfWidth, y, centreZ + halfDepth), new V3(centreX - halfWidth, y, centreZ - halfDepth)]);
    outlineColors.push([color, color, color, color, color]);
  }
  if (tileParts.length > 0)
  {
    plateMesh = BABYLON.Mesh.MergeMeshes(tileParts, true, true);
    if (plateMesh !== null)
    {
      plateMesh.name = "tiles";
      plateMesh.material = MaterialFor("#22303f", 0.26, 0.08);
      plateMesh.isPickable = false;
    }
  }
  if (outlineLines.length > 0)
  {
    plateLines = BABYLON.MeshBuilder.CreateLineSystem("tile-outlines", { lines: outlineLines, colors: outlineColors, useVertexAlpha: true }, scene);
    plateLines.isPickable = false;
  }
}

// A ground grid under everything, the clearest hint of which way is up. A plain ruled
// sheet: the sweeps and range rings that used to sit here fought the folder tiles.
function BuildGrid(): void
{
  if (gridMesh !== null)
  {
    gridMesh.dispose();
  }
  gridMesh = null;
  const bounds = SceneBounds();
  if (bounds === null)
  {
    return;
  }
  const step = 2;
  const half = Math.ceil(Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) / 2 / step + 4) * step;
  const centreX = Math.round((bounds.min.x + bounds.max.x) / 2 / step) * step;
  const centreZ = Math.round((bounds.min.z + bounds.max.z) / 2 / step) * step;
  const y = bounds.min.y - 0.4;
  const lines: BABYLON.Vector3[][] = [], colors: BABYLON.Color4[][] = [];
  const color = new BABYLON.Color4(0.32, 0.85, 1, 0.075);
  for (let offset = -half; offset <= half; offset += step)
  {
    lines.push([new V3(centreX + offset, y, centreZ - half), new V3(centreX + offset, y, centreZ + half)]);
    lines.push([new V3(centreX - half, y, centreZ + offset), new V3(centreX + half, y, centreZ + offset)]);
    colors.push([color, color], [color, color]);
  }
  gridMesh = BABYLON.MeshBuilder.CreateLineSystem("grid", { lines, colors, useVertexAlpha: true }, scene);
  gridMesh.isPickable = false;
}

// The box that holds every visible file at its resting spot.
function SceneBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  let min: BABYLON.Vector3 | null = null, max: BABYLON.Vector3 | null = null;
  for (const record of IsDesign() && extraBounds ? [] : S.fileRecords.values())
  {
    const half = record.targetSize.scale(0.5);
    const low = record.target.subtract(half), high = record.target.add(half);
    min = min !== null ? V3.Minimize(min, low) : low;
    max = max !== null ? V3.Maximize(max, high) : high;
  }
  if (plateMesh !== null && !IsDesign())
  {
    const info = plateMesh.getBoundingInfo().boundingBox;
    min = min !== null ? V3.Minimize(min, info.minimumWorld) : info.minimumWorld.clone();
    max = max !== null ? V3.Maximize(max, info.maximumWorld) : info.maximumWorld.clone();
  }
  if (extraBounds !== null)
  {
    min = min !== null ? V3.Minimize(min, extraBounds.min) : extraBounds.min.clone();
    max = max !== null ? V3.Maximize(max, extraBounds.max) : extraBounds.max.clone();
  }
  return min !== null ? { min, max: max! } : null;
}

// Glides the camera to frame everything; `instant` jumps there instead.
function CenterView(instant: boolean): void
{
  const bounds = SceneBounds();
  if (bounds === null)
  {
    return;
  }
  const center = V3.Center(bounds.min, bounds.max);
  const reach = V3.Distance(bounds.min, bounds.max) / 2;
  const aspect = engine.getAspectRatio(camera);
  const fit = Math.min(camera.fov, 2 * Math.atan(Math.tan(camera.fov / 2) * aspect));
  const radius = Math.max(6, (reach / Math.sin(fit / 2)) * (IsDesign() ? 0.6 : 0.95));
  S.camGoal = { target: IsDesign() ? ClearOfPanel(center, radius, CODESPACE_ALPHA) : center, radius, beta: DEFAULT_BETA };
  if (instant)
  {
    SettleCamera(1);
  }
}

// The right panel covers a strip of the canvas, so the map is aimed a little to the right of the middle,
// which leaves it standing clear of the panel.
function ClearOfPanel(target: BABYLON.Vector3, radius: number, alpha: number): BABYLON.Vector3
{
  if (IsPhone())
  {
    return target;
  }
  const across = radius * Math.tan(camera.fov / 2) * engine.getAspectRatio(camera) * 0.2;
  return target.add(new V3(-Math.sin(alpha), 0, Math.cos(alpha)).scale(across));
}

// Moves the camera's aim back to the middle, leaving how far away it is alone.
function RecenterTarget(): void
{
  const bounds = SceneBounds();
  if (bounds === null)
  {
    return;
  }
  S.camGoal = { target: V3.Center(bounds.min, bounds.max), radius: camera.radius };
}

// Steps the camera a share of the way to where it is gliding.
function SettleCamera(share: number): void
{
  if (S.camGoal === null)
  {
    return;
  }
  V3.LerpToRef(camera.target, S.camGoal.target, share, camera.target);
  camera.radius += (S.camGoal.radius - camera.radius) * share;
  if (S.camGoal.beta !== undefined)
  {
    camera.beta += (S.camGoal.beta - camera.beta) * share;
  }
  let alphaDelta = 0;
  if (S.camGoal.alpha !== undefined)
  {
    alphaDelta = Math.atan2(Math.sin(S.camGoal.alpha - camera.alpha), Math.cos(S.camGoal.alpha - camera.alpha));
    camera.alpha += alphaDelta * share;
  }
  const tilted = S.camGoal.beta === undefined || Math.abs(camera.beta - S.camGoal.beta) < 0.002;
  const turned = S.camGoal.alpha === undefined || Math.abs(alphaDelta) < 0.002;
  if (tilted && turned && V3.Distance(camera.target, S.camGoal.target) < 0.01 && Math.abs(camera.radius - S.camGoal.radius) < 0.01)
  {
    S.camGoal = null;
  }
}

interface IRing { mesh: BABYLON.Mesh; material: BABYLON.StandardMaterial; start: number; life: number }
const rings: IRing[] = [];

// The design view draws the campus in place of the city, so a live edit's ring belongs on the
// operation that owns the file, not on the hidden city's floor. The design view registers here.
interface IPulseHost { pulse(path: string): void }
let pulseHost: IPulseHost | null = null;
export function RegisterPulseHost(next: IPulseHost | null): void
{
  pulseHost = next;
}

// A file box that flashes bright after a live change, alongside the ring on its folder's floor.
interface IFlash { start: number }
const flashes = new Map<string, IFlash>();
const FLASH_COLOR = BABYLON.Color3.FromHexString("#c8ffd2");
const FLASH_LIFE = 2.5;

// Marks a file that just changed with a green ring on its folder's floor, drawn out from its tile.
export function PulseFile(path: string): void
{
  const record = S.fileRecords.get(path);
  if (record === undefined)
  {
    return;
  }
  // In the design view the city is put away, so the ring would sit in the wrong place; the design
  // view takes the pulse and lights the operation that owns the file instead.
  if (IsDesign() && pulseHost !== null)
  {
    pulseHost.pulse(path);
    return;
  }
  flashes.set(path, { start: -1 });
  const folder = S.NODES[record.node];
  const y = (folder !== undefined && folder.topY !== undefined ? folder.topY : record.terrace.y) + 0.02;
  const mesh = BABYLON.MeshBuilder.CreateTorus("pulse:" + path, { diameter: 1, thickness: 0.03, tessellation: 32 }, scene);
  mesh.position.set(record.terrace.x, y, record.terrace.z);
  mesh.isPickable = false;
  const material = PulseMaterial("pulse");
  mesh.material = material;
  rings.push({ mesh, material, start: -1, life: 2.5 });
}

// The base colour of a file, blended toward the flash tint by `amount` (0 for its own colour).
function FlashTint(path: string, amount: number): BABYLON.Color3
{
  const base = ColorOf(FileColor(path));
  return new BABYLON.Color3(
    base.r + (FLASH_COLOR.r - base.r) * amount,
    base.g + (FLASH_COLOR.g - base.g) * amount,
    base.b + (FLASH_COLOR.b - base.b) * amount);
}

// Grows and fades each pulse ring and flashes each changed file's box; `now` is the page clock in seconds.
export function UpdatePulses(now: number): void
{
  for (let index = rings.length - 1; index >= 0; index--)
  {
    const ring = rings[index];
    if (ring.start < 0)
    {
      ring.start = now;
    }
    const age = now - ring.start;
    if (age > ring.life)
    {
      ring.mesh.dispose();
      rings.splice(index, 1);
      continue;
    }
    const progress = age / ring.life;
    const scale = 0.6 + progress * 3.4;
    ring.mesh.scaling.set(scale, 1, scale);
    ring.material.alpha = 0.9 * (1 - progress);
  }

  // A changed file's box brightens, then settles back to its own colour.
  let painted = false;
  for (const [path, flash] of flashes)
  {
    const record = S.fileRecords.get(path);
    if (record === undefined)
    {
      flashes.delete(path);
      continue;
    }
    if (flash.start < 0)
    {
      flash.start = now;
    }
    const age = now - flash.start;
    if (age > FLASH_LIFE)
    {
      PaintBox(record, ColorOf(FileColor(path)));
      flashes.delete(path);
    }
    else
    {
      PaintBox(record, FlashTint(path, (1 - age / FLASH_LIFE) ** 2));
    }
    painted = true;
  }
  if (painted)
  {
    FlushBoxes();
  }
}

// The city's ground, which the design zoom puts away while it is on.
function SceneryMeshes(): BABYLON.Mesh[]
{
  return [gridMesh, plateMesh, plateLines].filter((mesh): mesh is BABYLON.Mesh => mesh !== null);
}

export { SyncMeshes, BuildLayerPlanes, SetDesignBounds, CenterView, ClearOfPanel, RecenterTarget, SettleCamera, SceneryMeshes };
