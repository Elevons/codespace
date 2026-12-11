import { S } from "../core/state.js";
import { ReadBlocksAsync } from "../data/repo.js";
import { BlockColor, STACK_SCALE, StackLayout, type IBlockInfo, type IBlocksReport } from "../core/blocks.js";
import type { IPoint } from "../core/markplace.js";
import type { IFileRecord, ITrace } from "../core/types.js";
import { V3, scene, camera, MaterialFor, GlowMaterial } from "./scene.js";
import { RayBox } from "../core/rules.js";

export interface ILift
{
  step: number;
  path: string;
  block: IBlockInfo;
  index: number;
  mesh: BABYLON.Mesh;
  tether: BABYLON.Mesh;
  top: IPoint;
  half: IPoint;
}

const LiftHeight = 0.9;
const MinThickness = 0.12;
const SlabFill = 0.88;
const TetherHex = "#c9d1d9";

let lifts: ILift[] = [];
let reports = new Map<string, IBlocksReport>();
let asked = new Set<string>();
let version = 0;
let generation = 0;

// A report for a lifted block's file: the one the code panel already read, or one fetched here once
// per show. The answer bumps the version so the shown meshes are built again with it.
function ReportFor(path: string): IBlocksReport | undefined
{
  const known = S.BLOCKS.get(path) ?? reports.get(path);
  if (known !== undefined || asked.has(path))
  {
    return known;
  }
  asked.add(path);
  const mine = generation;
  ReadBlocksAsync(path).then((report) =>
  {
    if (mine === generation)
    {
      reports.set(path, report);
      version++;
    }
  }).catch(() => {});
  return undefined;
}

// The declaration a step names: its own floor, or for Class.member the class's floor (members are
// not floors of their own).
function FindBlock(report: IBlocksReport, name: string): { block: IBlockInfo; index: number } | null
{
  const found = (test: (block: IBlockInfo) => boolean): { block: IBlockInfo; index: number } | null =>
  {
    const index = report.blocks.findIndex(test);
    return index < 0 ? null : { block: report.blocks[index], index };
  };
  const owner = name.includes(".") ? name.slice(0, name.indexOf(".")) : "";
  return found((block) => block.name === name) ??
    found((block) => block.members?.includes(name) === true) ??
    (owner === "" ? null : found((block) => block.name === owner));
}

function BuildLifts(trace: ITrace, records: (IFileRecord | undefined)[]): void
{
  DisposeLifts();
  const perFile = new Map<string, number>();
  for (const [step, path] of trace.paths.entries())
  {
    const record = records[step], name = trace.blocks[step];
    if (record === undefined || name === undefined || name === "")
    {
      continue;
    }
    const report = ReportFor(path);
    const hit = report === undefined || report.blocks.length === 0 ? null : FindBlock(report, name);
    if (report === undefined || hit === null)
    {
      continue;
    }
    const size = record.shape.scaling, target = record.target;
    const floor = StackLayout(report.blocks, size.y * STACK_SCALE).find((one) => one.block === hit.block);
    const thickness = Math.max(MinThickness, (floor?.thickness ?? MinThickness) * SlabFill);
    const taken = perFile.get(path) ?? 0;
    perFile.set(path, taken + 1);
    const roof = target.y + size.y / 2;
    const y = roof + LiftHeight + taken * (MinThickness + 0.34) + thickness / 2;
    const z = target.z + size.z * 0.35;
    const mesh = BABYLON.MeshBuilder.CreateBox("lift", { size: 1 }, scene);
    mesh.scaling.set(size.x * 0.98, thickness, size.z * 0.98);
    mesh.position.set(target.x, y, z);
    mesh.material = MaterialFor(BlockColor(hit.block.kind), 1, 0.7);
    mesh.enableEdgesRendering();
    mesh.edgesColor = new BABYLON.Color4(1, 1, 1, 0.5);
    mesh.edgesWidth = 1;
    mesh.isPickable = false;
    const tether = BABYLON.MeshBuilder.CreateTube("tether", {
      path: [new V3(target.x, roof, target.z), new V3(target.x, y - thickness / 2, z)], radius: 0.012, tessellation: 5,
    }, scene);
    tether.material = GlowMaterial(TetherHex);
    tether.isPickable = false;
    lifts.push({
      step, path, block: hit.block, index: hit.index, mesh, tether,
      top: { x: target.x, y: y + thickness / 2, z },
      half: { x: size.x * 0.49, y: thickness / 2, z: size.z * 0.49 },
    });
  }
}

function DisposeLifts(): void
{
  for (const lift of lifts)
  {
    lift.mesh.dispose();
    lift.tether.dispose();
  }
  lifts = [];
}

function ForgetReports(): void
{
  generation++;
  reports = new Map();
  asked = new Set();
}

function LiftsOf(): readonly ILift[]
{
  return lifts;
}

function LiftVersion(): number
{
  return version;
}

// The lifted slab under a screen point, as the file and the declaration it names, so a tap can open it.
function PickLift(x: number, y: number): { path: string; name: string } | null
{
  if (lifts.length === 0)
  {
    return null;
  }
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  let best: ILift | null = null, bestAt = Infinity;
  for (const lift of lifts)
  {
    const centre = lift.mesh.position;
    const at = RayBox(ray.origin, ray.direction,
      centre.x - lift.half.x, centre.x + lift.half.x,
      centre.y - lift.half.y, centre.y + lift.half.y,
      centre.z - lift.half.z, centre.z + lift.half.z);
    if (at !== null && at < bestAt)
    {
      bestAt = at;
      best = lift;
    }
  }
  return best === null ? null : { path: best.path, name: best.block.name };
}

export { BuildLifts, DisposeLifts, ForgetReports, LiftsOf, LiftVersion, PickLift };
