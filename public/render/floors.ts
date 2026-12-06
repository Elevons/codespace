import { S, filePath, renderEdges } from "../core/state.js";
import { V3, camera, scene, materialFor, frameBlock, frameFile } from "./scene.js";
import { rayBox } from "../core/rules.js";
import { blockColor, STACK_SCALE, stackLayout, type BlockInfo, type IBlocksReport, type IFloor } from "../core/blocks.js";


interface Slab
{
  index: number;
  block: BlockInfo;
  mesh: BABYLON.Mesh;
}

let slabs: Slab[] = [];

let openKey = "";

let openReport: IBlocksReport | null = null;

let hiddenPath = "";

let opened = 0;

let lastChosenBlock = -1;

const ShrinkTime = 0.18;

const GrowTime = 0.32;

const SlabFill = 0.88;

let floorsByBlock = new Map<BlockInfo, IFloor>();

export function syncFloors(seconds = 1 / 60): void
{
  const path = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : "";
  const rec = path === "" ? undefined : S.fileRecords.get(path);
  const report = path === "" ? undefined : S.BLOCKS.get(path);
  if (rec === undefined || report === undefined || report.blocks.length === 0) { closeFloors(); return; }

  const key = path + "|" + report.blocks.map((block) => block.name + ":" + block.line + "-" + block.endLine).join("|");
  // The floors are keyed by the report's own block objects, so a report read again must rebuild
  // them even when its text is the same: otherwise no slab finds its floor and the stack freezes.
  if (key !== openKey || report !== openReport)
  {
    build(report);
    openKey = key;
    openReport = report;
    opened = 0;
    // The new floors' anchors are worked out below; rebuild the wires once this frame has them.
    renderEdges();
  }

  if (hiddenPath !== "" && hiddenPath !== path) RestoreCube(hiddenPath);
  hiddenPath = path;
  opened = Math.min(ShrinkTime + GrowTime, opened + seconds);

  const position = rec.shape.position, scaling = rec.shape.scaling;
  const width = scaling.x, depth = scaling.z, height = scaling.y;
  const base = position.y - height / 2;
  const totalHeight = height * STACK_SCALE;
  const floors = stackLayout(report.blocks, totalHeight);
  floorsByBlock = new Map(floors.map((floor) => [floor.block, floor]));
  const order = new Map(floors.map((floor, at) => [floor.block, at]));
  const bottom = floors[0];
  const bottomFill = Math.max(0.004, bottom.thickness * SlabFill);

  // Stage one: the file's own cube shrinks to the lowest block's height, still at the bottom.
  const shrink = rec.accent === null ? 1 : Ease(Math.min(1, opened / ShrinkTime));
  if (rec.accent !== null)
  {
    rec.accent.setEnabled(shrink < 1);
    if (shrink < 1)
    {
      const size = height + (bottomFill - height) * shrink;
      rec.accent.scaling.y = size;
      rec.accent.position.y = base + size / 2;
    }
  }

  // Stage two: from the cube's new top, each block above it grows in turn, so the stack rises.
  const grown = Math.max(0, opened - ShrinkTime);
  const last = Math.max(1, floors.length - 1);
  for (const slab of slabs)
  {
    const floor = floorsByBlock.get(slab.block);
    if (floor === undefined) continue;
    const at = order.get(slab.block) ?? 0;
    const chosen = report.blocks[S.selectedBlock] === slab.block;
    if (at === 0)
    {
      slab.mesh.setEnabled(shrink >= 1);
      slab.mesh.position.set(position.x, base + floor.center, position.z);
      slab.mesh.scaling.set(width * 0.98, bottomFill, depth * 0.98);
    }
    else
    {
      const delay = ((at - 1) / last) * GrowTime * 0.6;
      const grow = Ease(Math.max(0, Math.min(1, (grown - delay) / (GrowTime * 0.4))));
      const fill = Math.max(0.004, floor.thickness * SlabFill);
      const size = Math.max(0.0001, fill * grow);
      const foot = base + floor.center - fill / 2;
      slab.mesh.setEnabled(shrink >= 1 && grow > 0);
      slab.mesh.position.set(position.x, foot + size / 2, position.z);
      slab.mesh.scaling.set(width * 0.98, size, depth * 0.98);
    }
    // The block the rail picked glows brighter and wears an outline, so the two views point at one part.
    slab.mesh.material = materialFor(blockColor(slab.block.kind), 1, chosen ? 0.95 : 0.5);
    slab.mesh.renderOutline = chosen;
  }

  // Each block's top by name (and by member name), so an incoming wire can meet the exported
  // block the importing file names rather than the middle of the file or a generic floor.
  const points = new Map<string, BABYLON.Vector3>(), kinds = new Map<string, string>();
  for (const floor of floors)
  {
    const point = new V3(position.x, base + floor.center + floor.thickness / 2, position.z);
    points.set(floor.block.name, point);
    kinds.set(floor.block.name, floor.block.kind);
    for (const member of floor.block.members ?? []) { points.set(member, point); kinds.set(member, floor.block.kind) }
  }
  const chosenFloor = S.selectedBlock >= 0 ? floorsByBlock.get(report.blocks[S.selectedBlock]!) : undefined;
  S.floorAnchors = {
    path,
    user: AnchorOf(floors, "user", position, width, base),
    used: AnchorOf(floors, "used", position, width, base),
    chosen: chosenFloor === undefined ? null : points.get(chosenFloor.block.name) ?? null,
    chosenBox: chosenFloor === undefined ? null : {
      center: new V3(position.x, base + chosenFloor.center, position.z),
      size: new V3(width * 0.98, Math.max(0.004, chosenFloor.thickness * SlabFill), depth * 0.98),
    },
    points,
    kinds,
  };

  // The chosen block's own wire anchor was just worked out, so the wires can start from it, and
  // the camera can frame its floor. This runs a frame after the choice, once the floor's place is
  // known, so neither starts late.
  if (S.selectedBlock !== lastChosenBlock)
  {
    const choseBlock = S.selectedBlock >= 0 && chosenFloor !== undefined;
    const closedBlock = S.selectedBlock < 0 && lastChosenBlock >= 0;
    lastChosenBlock = S.selectedBlock;
    renderEdges();
    if (choseBlock) frameBlock(rec);
    // Closing a block returns to the whole stack, so the file does not stay framed on one sliver.
    else if (closedBlock) frameFile(rec);
  }
}

function Ease(t: number): number
{
  return 1 - Math.pow(1 - t, 3);
}

function AnchorOf(floors: IFloor[], role: "user" | "used", position: BABYLON.Vector3, width: number, base: number): BABYLON.Vector3
{
  const top = floors[floors.length - 1];
  const target = role === "user"
    ? top
    : (floors.find((floor) => floor.block.kind !== "import" && floor.block.exported) ??
       floors.find((floor) => floor.block.kind !== "import") ?? top);
  const y = base + target.center + target.thickness / 2;
  return new V3(position.x + (role === "user" ? width * 0.25 : -width * 0.25), y, position.z);
}

export function pickFloor(x: number, y: number): number | null
{
  if (slabs.length === 0 || opened < ShrinkTime + GrowTime || hiddenPath === "") return null;
  const rec = S.fileRecords.get(hiddenPath);
  if (rec === undefined) return null;
  const position = rec.shape.position, scaling = rec.shape.scaling;
  const base = position.y - scaling.y / 2;
  const top = base + scaling.y * STACK_SCALE;
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  const t = rayBox(ray.origin, ray.direction,
    position.x - scaling.x / 2, position.x + scaling.x / 2,
    base, top,
    position.z - scaling.z / 2, position.z + scaling.z / 2);
  if (t === null) return null;

  // The height of the point where the ray meets the cube chooses the floor it belongs to.
  const at = ray.origin.y + ray.direction.y * t;
  let best: Slab | null = null, bestGap = Infinity;
  for (const slab of slabs)
  {
    const centre = slab.mesh.position.y, half = slab.mesh.scaling.y / 2;
    const gap = at > centre + half ? at - centre - half : at < centre - half ? centre - half - at : 0;
    if (gap < bestGap) { bestGap = gap; best = slab; }
  }
  return best === null ? null : best.index;
}

function build(report: IBlocksReport): void
{
  closeFloors();
  report.blocks.forEach((block, index) =>
  {
    const mesh = BABYLON.MeshBuilder.CreateBox("floor", { size: 1 }, scene);
    mesh.isPickable = false;
    mesh.material = materialFor(blockColor(block.kind), 1, 0.5);
    mesh.enableEdgesRendering();
    mesh.edgesColor = new BABYLON.Color4(1, 1, 1, 0.18);
    mesh.edgesWidth = 0.5;
    mesh.outlineColor = BABYLON.Color3.White();
    mesh.outlineWidth = 0.03;
    slabs.push({ index, block, mesh });
  });
}

function RestoreCube(path: string): void
{
  const rec = S.fileRecords.get(path);
  if (rec === undefined || rec.accent === null) return;
  rec.accent.scaling.copyFrom(rec.shape.scaling);
  rec.accent.position.copyFrom(rec.shape.position);
  rec.accent.setEnabled(true);
}

function closeFloors(): void
{
  for (const slab of slabs) slab.mesh.dispose();
  const restore = hiddenPath;
  slabs = [];
  floorsByBlock = new Map();
  if (openKey === "" && restore === "") return;
  openKey = "";
  openReport = null;
  hiddenPath = "";
  opened = 0;
  S.floorAnchors = null;
  S.selectedBlock = -1;
  if (restore !== "") RestoreCube(restore);
}
