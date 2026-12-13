import { S, ColorForSubsystem } from "../core/state.js";
import { TrayBaseHex } from "../core/tags.js";
import { SystemOfSubsystems } from "../core/subsystems.js";
import { V3, scene, glow, FlatMaterial } from "../render/scene.js";
import { Batch } from "../render/batch.js";
import { TrayOperations } from "./drill.js";
import { CodespaceLayout } from "./codespace.js";
import { Box, BuildingGap, DatumLook, GreyTint, OperationFiles, SpotLook, SubsystemOf, SystemOf, SystemOrder, TrayOrder, TrayTints } from "./designconst.js";
import { Amber, D, EdgeBase, El, Gold, ICodespace, IDatum, IField, ISpot, ISystemPad, ITray, Pin, RoofColor, SideColor, overlay } from "./designstate.js";
import { Choose, ClearHovered, SetHovered } from "./choice.js";
import { DisposeBoard } from "./boards.js";
import { ClearOpPulses } from "./pulses.js";
import { litTrays } from "./agenthost.js";

export function PaintBuilding(mesh: BABYLON.Mesh, side: BABYLON.Color3, roof: BABYLON.Color3): void
{
  const normals = mesh.getVerticesData("normal");
  if (!normals)
  {
    return;
  }
  const colors: number[] = [];
  for (let index = 0; index < normals.length / 3; index++)
  {
    const nx = normals[index * 3], ny = normals[index * 3 + 1];
    const base = ny > 0.5 ? roof : side;
    const shade = ny > 0.5 ? 1 : Math.abs(nx) > 0.5 ? (nx > 0 ? 1 : 0.78) : 0.9;
    colors.push(base.r * shade, base.g * shade, base.b * shade, 1);
  }
  mesh.setVerticesData("color", colors, true);
}

let signedDesign: typeof S.DESIGN | null = null;
let signedDefs: typeof S.SUBSYSTEM_DEFS | null = null;
let signedSystems: typeof S.SYSTEM_DEFS | null = null;
let signedText = "";
export function DesignSignature(): string
{
  if (signedDesign === S.DESIGN && signedDefs === S.SUBSYSTEM_DEFS && signedSystems === S.SYSTEM_DEFS)
  {
    return signedText;
  }
  signedDesign = S.DESIGN;
  signedDefs = S.SUBSYSTEM_DEFS;
  signedSystems = S.SYSTEM_DEFS;
  signedText = DesignText();
  return signedText;
}

function DesignText(): string
{
  const operations = Object.entries(S.DESIGN.operations).map(([name, operation]) => name + ":" + (SubsystemOf(name) ?? "") + ":" + operation.files.length);
  // The systems are part of the signature too: a change to which system holds which subsystem must
  // regroup the trays, and the text must move for that to happen.
  const systems = Object.entries(S.SYSTEM_DEFS).map(([name, entry]) => name + ":" + entry.subsystems.join(",")).join("|");
  return operations.join("|") + "#" + Object.keys(S.DESIGN.data).join("|") + "#" + systems;
}

function KeepMesh(meshes: BABYLON.Mesh[], materials: BABYLON.Material[], mesh: BABYLON.Mesh, material: BABYLON.Material, glowing = false): void
{
  mesh.material = material;
  mesh.isPickable = false;
  if (!glowing)
  {
    glow.addExcludedMesh(mesh);
  }
  meshes.push(mesh);
  materials.push(material);
}

function BuildFloor(meshes: BABYLON.Mesh[], materials: BABYLON.Material[], cx: number, cz: number, half: number): void
{
  const floor = BABYLON.MeshBuilder.CreateGround("codespace-floor", { width: half * 2, height: half * 2 }, scene);
  floor.position.set(cx, -0.04, cz);
  KeepMesh(meshes, materials, floor, FlatMaterial(scene, "codespace-floor", BABYLON.Color3.FromHexString("#0a1220"), 1, true));
  const gridLines: BABYLON.Vector3[][] = [], gridColors: BABYLON.Color4[][] = [];
  const gridColor = new BABYLON.Color4(0.5, 0.68, 1, 0.07);
  for (let offset = -half; offset <= half; offset += 2)
  {
    gridLines.push([new V3(cx + offset, -0.03, cz - half), new V3(cx + offset, -0.03, cz + half)], [new V3(cx - half, -0.03, cz + offset), new V3(cx + half, -0.03, cz + offset)]);
    gridColors.push([gridColor, gridColor], [gridColor, gridColor]);
  }
  const grid = BABYLON.MeshBuilder.CreateLineSystem("codespace-grid", { lines: gridLines, colors: gridColors, useVertexAlpha: true }, scene);
  grid.isPickable = false;
  meshes.push(grid);
}

// One prototype and one buffer for each look a building wears, so a campus of any size is four draws.
// The outline is what tells them apart, and an instance cannot carry an outline colour of its own.
// The material a campus building wears: its vertex colours carry the paint, so it is unlit and white.
export function BuildingMaterial(name: string): BABYLON.StandardMaterial
{
  const material = new BABYLON.StandardMaterial(name, scene);
  material.disableLighting = true;
  material.emissiveColor = BABYLON.Color3.White();
  material.diffuseColor = BABYLON.Color3.Black();
  material.specularColor = BABYLON.Color3.Black();
  return material;
}

function BuildBuildingFields(buildings: Map<SpotLook, IField>, meshes: BABYLON.Mesh[], materials: BABYLON.Material[], count: number): void
{
  const MakeField = (look: SpotLook, edges: BABYLON.Color4, width: number): IField =>
  {
    const name = "codespace-building-" + look;
    const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
    const material = BuildingMaterial(name);
    mesh.material = material;
    mesh.metadata = { field: "spot", look };
    PaintBuilding(mesh, SideColor, RoofColor);
    mesh.enableEdgesRendering();
    mesh.edgesWidth = width;
    mesh.edgesColor = new BABYLON.Color4(edges.r, edges.g, edges.b, edges.a);
    glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    materials.push(material);
    const built: IField = { mesh, material, batch: new Batch(mesh, { plain: true, pickable: true }) };
    built.batch.Resize(count);
    buildings.set(look, built);
    return built;
  };
  MakeField("plain", EdgeBase, 5);
  MakeField("changed", Amber, 5);
  MakeField("dim", new BABYLON.Color4(EdgeBase.r, EdgeBase.g, EdgeBase.b, 0.34), 5);
}

function BuildSpots(names: string[], owner: Map<string, ISpot>): ISpot[]
{
  const spots: ISpot[] = names.map((name, slot) =>
  {
    const roof = El("button", name, "cp-roof");
    roof.classList.add("quiet");
    roof.type = "button";
    roof.title = S.DESIGN.operations[name].summary ?? "";
    roof.addEventListener("pointerenter", () => { D.hover.hoverFromMap = false; SetHovered({ kind: "op", name }); });
    roof.addEventListener("pointerleave", () => ClearHovered("op", name));
    roof.addEventListener("click", (event) => { event.stopPropagation(); Choose("op", name); });
    const badge = El("div", "", "cp-badge");
    const spot: ISpot = { name, subsystem: SubsystemOf(name), files: OperationFiles(name), count: S.DESIGN.operations[name].files.length, goalX: 0, goalZ: 0, x: 0, z: 0, height: 1.6, sink: 0, sinkGoal: 0, slot, look: null, worn: null, roof, badge, changed: 0 };
    for (const path of spot.files)
    {
      if (!owner.has(path))
      {
        owner.set(path, spot);
      }
    }
    return spot;
  });
  for (const spot of spots)
  {
    Pin(spot.roof, () => spot.sink > 0.6 ? null : new V3(spot.x, 0.05 + spot.height * (1 - spot.sink), spot.z));
    Pin(spot.badge, () => spot.changed === 0 || spot.sink > 0.3 ? null : new V3(spot.x, 0.05 + spot.height * 0.42, spot.z - Box / 2));
  }
  return spots;
}

// An invisible wall, kept out of the draw but pickable: it takes a tap for the closed group it stands
// over, so a subsystem or a system is reached through it. Nothing of it is ever seen.
function BuildWall(name: string, blocker: string, meshes: BABYLON.Mesh[], materials: BABYLON.Material[]): BABYLON.Mesh
{
  const wall = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
  const material = new BABYLON.StandardMaterial(name, scene);
  material.alpha = 0;
  material.disableDepthWrite = true;
  wall.material = material;
  wall.isVisible = false;
  wall.metadata = { blocker };
  wall.isPickable = false;
  glow.addExcludedMesh(wall);
  meshes.push(wall);
  materials.push(material);
  return wall;
}

function BuildTrays(trayKeys: { subsystem: string | null; names: string[] }[], TintOf: (subsystem: string | null) => string, meshes: BABYLON.Mesh[], materials: BABYLON.Material[]): ITray[]
{
  return trayKeys.map(({ subsystem }) =>
  {
    const tint = BABYLON.Color3.FromHexString(TintOf(subsystem));
    const plate = BABYLON.MeshBuilder.CreateGround("codespace-tray", { width: 1, height: 1 }, scene);
    const material = FlatMaterial(scene, "codespace-tray", BABYLON.Color3.FromHexString(TrayBaseHex), 0.88, true);
    KeepMesh(meshes, materials, plate, material);
    plate.alphaIndex = TrayOrder;
    const loop = [new V3(-0.5, 0, -0.5), new V3(0.5, 0, -0.5), new V3(0.5, 0, 0.5), new V3(-0.5, 0, 0.5), new V3(-0.5, 0, -0.5)];
    const edge = BABYLON.MeshBuilder.CreateLineSystem("codespace-tray-edge", { lines: [loop], colors: [loop.map(() => new BABYLON.Color4(tint.r, tint.g, tint.b, 0.85))], useVertexAlpha: true }, scene);
    edge.isPickable = false;
    meshes.push(edge);
    const tray: ITray = { subsystem, tint: TintOf(subsystem), goal: { x: 0, z: 0, w: 1, d: 1 }, x: 0, z: 0, w: 1, d: 1, plate, edge, material, tag: null, blocker: null };
    if (subsystem !== null)
    {
      // The tray's name is a plain label: a tap over the tray is answered by the wall below it, so
      // an HTML label never swallows a tap meant for a building or for the wall itself. It starts
      // quiet: a subsystem's name waits for the system it sits in to be open.
      const tag = El("div", subsystem, "cp-tray");
      if (SystemOf(subsystem) !== null)
      {
        tag.classList.add("quiet");
      }
      tag.title = subsystem;
      tag.style.setProperty("--c", tray.tint);
      tray.tag = tag;
      // An invisible wall over the whole tray, as tall as its buildings. While the subsystem is
      // closed it takes the tap, so its concepts are reached through it; opening the subsystem
      // takes the wall down, and closing the subsystem puts it back.
      tray.blocker = BuildWall("codespace-blocker", subsystem, meshes, materials);
      const front = (): BABYLON.Vector3 => new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z);
      Pin(tag, front, "-50%,-50%", (project) =>
      {
        const a = project(new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z + tray.d / 2)), b = project(new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z - tray.d / 2));
        const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
        return angle > 90 || angle < -90 ? angle + 180 : angle;
      });
    }
    return tray;
  });
}

// The larger border a system draws under the trays of the subsystems it groups: a dim plate, a bright
// edge in the colour of its first subsystem, and the system's name lying along its left edge.
const SystemPlateHex = "#0c1526";

function BuildSystemPads(systems: readonly { name: string }[], meshes: BABYLON.Mesh[], materials: BABYLON.Material[]): ISystemPad[]
{
  return systems.map(({ name }) =>
  {
    const tint = ColorForSubsystem((S.SYSTEM_DEFS[name]?.subsystems ?? [])[0] ?? "");
    const plate = BABYLON.MeshBuilder.CreateGround("codespace-system", { width: 1, height: 1 }, scene);
    const material = FlatMaterial(scene, "codespace-system", BABYLON.Color3.FromHexString(SystemPlateHex), 0.6, true);
    KeepMesh(meshes, materials, plate, material);
    plate.alphaIndex = SystemOrder;
    const loop = [new V3(-0.5, 0, -0.5), new V3(0.5, 0, -0.5), new V3(0.5, 0, 0.5), new V3(-0.5, 0, 0.5), new V3(-0.5, 0, -0.5)];
    const color = BABYLON.Color3.FromHexString(tint);
    const edge = BABYLON.MeshBuilder.CreateLineSystem("codespace-system-edge", { lines: [loop], colors: [loop.map(() => new BABYLON.Color4(color.r, color.g, color.b, 0.55))], useVertexAlpha: true }, scene);
    edge.isPickable = false;
    meshes.push(edge);
    const tag = El("div", name, "cp-system");
    tag.title = S.SYSTEM_DEFS[name]?.summary ?? name;
    tag.style.setProperty("--c", tint);
    const pad: ISystemPad = { name, tint, goal: { x: 0, z: 0, w: 1, d: 1 }, x: 0, z: 0, w: 1, d: 1, plate, edge, material, tag, blocker: BuildWall("codespace-system-blocker", "system:" + name, meshes, materials) };
    // The name sits at the plate's front-left corner, like a tray's, turned to lie along the edge.
    Pin(tag, () => new V3(pad.x - pad.w / 2 - 0.6, 0.03, pad.z), "-50%,-50%", (project) =>
    {
      const a = project(new V3(pad.x - pad.w / 2 - 0.6, 0.03, pad.z + pad.d / 2)), b = project(new V3(pad.x - pad.w / 2 - 0.6, 0.03, pad.z - pad.d / 2));
      const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
      return angle > 90 || angle < -90 ? angle + 180 : angle;
    });
    return pad;
  });
}

// A hexagon's alpha is most of its reading and an instance cannot carry one, so it gets one mesh per
// level: the quiet resting one, the one a chosen operation lights, and the ghost a filter leaves.
function BuildDataFields(dataFields: Map<DatumLook, IField>, meshes: BABYLON.Mesh[], materials: BABYLON.Material[]): void
{
  const MakeField = (look: DatumLook, alpha: number): IField =>
  {
    const name = "codespace-data-" + look;
    const mesh = BABYLON.MeshBuilder.CreateCylinder(name, { height: 0.3, diameter: 1.3, tessellation: 6 }, scene);
    const material = new BABYLON.StandardMaterial(name, scene);
    material.emissiveColor = Gold;
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    material.alpha = alpha;
    mesh.material = material;
    mesh.metadata = { field: "datum" };
    meshes.push(mesh);
    materials.push(material);
    const built: IField = { mesh, material, batch: new Batch(mesh, { plain: true, pickable: true }) };
    built.batch.Resize(Object.keys(S.DESIGN.data).length);
    dataFields.set(look, built);
    return built;
  };
  MakeField("unlit", 0.35);
  MakeField("lit", 1);
  MakeField("ghost", 0.1);
}

function BuildDatums(): IDatum[]
{
  return Object.keys(S.DESIGN.data).map((name, slot) =>
  {
    const tag = El("button", name, "cp-data");
    tag.classList.add("quiet");
    tag.type = "button";
    tag.title = S.DESIGN.data[name]?.summary ?? "";
    tag.addEventListener("pointerenter", () => { D.hover.hoverFromMap = false; SetHovered({ kind: "datum", name }); });
    tag.addEventListener("pointerleave", () => ClearHovered("datum", name));
    tag.addEventListener("click", (event) => { event.stopPropagation(); Choose("datum", name); });
    const datum: IDatum = { name, goalX: 0, goalZ: 0, x: 0, z: 0, slot, look: null, tag };
    Pin(tag, () => new V3(datum.x, 0.1, datum.z), "-50%,16px").datum = name;
    return datum;
  });
}

export function BuildCodespace(): ICodespace | null
{
  const names = Object.keys(S.DESIGN.operations);
  if (names.length === 0)
  {
    return null;
  }
  const meshes: BABYLON.Mesh[] = [];
  const materials: BABYLON.Material[] = [];

  const trayKeys = TrayOperations(names, SubsystemOf);
  const named = trayKeys.map((entry) => entry.subsystem).filter((subsystem) => subsystem !== null);
  const TintOf = (subsystem: string | null): string => subsystem === null ? GreyTint : TrayTints[named.indexOf(subsystem) % TrayTints.length];

  const initial = CodespaceLayout({
    operations: names.map((name) => ({ name, subsystem: SubsystemOf(name), files: S.DESIGN.operations[name].files.length })),
    systemOf: SystemOfSubsystems(S.SYSTEM_DEFS),
    box: Box,
    gap: BuildingGap,
  });

  const half = Math.max(initial.bounds.maxX - initial.bounds.minX, initial.bounds.maxZ - initial.bounds.minZ) / 2 + 22;
  const cx = (initial.bounds.minX + initial.bounds.maxX) / 2, cz = (initial.bounds.minZ + initial.bounds.maxZ) / 2;
  BuildFloor(meshes, materials, cx, cz, half);

  const buildings = new Map<SpotLook, IField>();
  BuildBuildingFields(buildings, meshes, materials, names.length);

  const owner = new Map<string, ISpot>();
  const spots = BuildSpots(names, owner);

  const trays = BuildTrays(trayKeys, TintOf, meshes, materials);
  const systems = BuildSystemPads(initial.systems, meshes, materials);

  const dataFields = new Map<DatumLook, IField>();
  BuildDataFields(dataFields, meshes, materials);

  const data = BuildDatums();

  const made: ICodespace = { spots, trays, systems, data, owner, buildings, pool: [], dataFields, meshes, materials, bounds: initial.bounds, version: 0 };
  return made;
}

export function DisposeCodespace(): void
{
  DisposeBoard();
  ClearOpPulses();
  if (D.view.codespace === null)
  {
    return;
  }
  for (const mesh of D.view.codespace.meshes)
  {
    mesh.dispose();
  }
  for (const material of D.view.codespace.materials)
  {
    material.dispose();
  }
  overlay.replaceChildren();
  D.agent.agentShown = "";
  litTrays.clear();
  D.pins.pins = [];
  D.pins.fileTags = [];
  D.open.projectionKey = "";
  D.open.projectedView = null;
  D.view.codespace = null;
}
