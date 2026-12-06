import { S } from "../core/state.js";
import { V3, scene, glow } from "../render/scene.js";
import { Batch } from "../render/batch.js";
import { trayOperations } from "./drill.js";
import { codespaceLayout } from "./codespace.js";
import { Box, BuildingGap, DatumLook, GreyTint, SpotLook, TrayOrder, TrayTints, operationFiles, subsystemOf } from "./designconst.js";
import { Amber, Codespace, D, Datum, EdgeBase, Field, Gold, RoofColor, SideColor, Spot, Tray, el, overlay, pin } from "./designstate.js";
import { choose, clearHovered, setHovered } from "./choice.js";
import { disposeBoard } from "./boards.js";
import { clearOpPulses } from "./pulses.js";
import { litTrays } from "./agenthost.js";

export function paintBuilding(mesh: BABYLON.Mesh, side: BABYLON.Color3, roof: BABYLON.Color3): void
{
  const normals = mesh.getVerticesData("normal");
  if (!normals) return;
  const colors: number[] = [];
  for (let i = 0; i < normals.length / 3; i++)
  {
    const nx = normals[i * 3], ny = normals[i * 3 + 1];
    const base = ny > 0.5 ? roof : side;
    const shade = ny > 0.5 ? 1 : Math.abs(nx) > 0.5 ? (nx > 0 ? 1 : 0.78) : 0.9;
    colors.push(base.r * shade, base.g * shade, base.b * shade, 1);
  }
  mesh.setVerticesData("color", colors, true);
}

let signedDesign: typeof S.DESIGN | null = null;
let signedDefs: typeof S.SUBSYSTEM_DEFS | null = null;
let signedText = "";
export function designSignature(): string
{
  if (signedDesign === S.DESIGN && signedDefs === S.SUBSYSTEM_DEFS) return signedText;
  signedDesign = S.DESIGN;
  signedDefs = S.SUBSYSTEM_DEFS;
  signedText = designText();
  return signedText;
}

function designText(): string
{
  const ops = Object.entries(S.DESIGN.operations).map(([name, op]) => name + ":" + (subsystemOf(name) ?? "") + ":" + op.files.length);
  return ops.join("|") + "#" + Object.keys(S.DESIGN.data).join("|");
}

export function buildCodespace(): Codespace | null
{
  const names = Object.keys(S.DESIGN.operations);
  if (names.length === 0) return null;
  const meshes: BABYLON.Mesh[] = [];
  const materials: BABYLON.Material[] = [];
  const keep = (mesh: BABYLON.Mesh, material: BABYLON.Material, glowing = false): void =>
  {
    mesh.material = material;
    mesh.isPickable = false;
    if (!glowing) glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    materials.push(material);
  };
  const flat = (name: string, color: BABYLON.Color3, alpha: number): BABYLON.StandardMaterial =>
  {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = BABYLON.Color3.Black();
    material.emissiveColor = color;
    material.specularColor = BABYLON.Color3.Black();
    material.disableLighting = true;
    material.alpha = alpha;
    material.backFaceCulling = false;
    return material;
  };

  const trayKeys = trayOperations(names, subsystemOf);
  const named = trayKeys.map((entry) => entry.subsystem).filter((subsystem) => subsystem !== null);
  const tintOf = (subsystem: string | null): string => subsystem === null ? GreyTint : TrayTints[named.indexOf(subsystem) % TrayTints.length];

  const initial = codespaceLayout({
    operations: names.map((name) => ({ name, subsystem: subsystemOf(name), files: S.DESIGN.operations[name].files.length })),
    box: Box,
    gap: BuildingGap,
  });

  const half = Math.max(initial.bounds.maxX - initial.bounds.minX, initial.bounds.maxZ - initial.bounds.minZ) / 2 + 22;
  const cx = (initial.bounds.minX + initial.bounds.maxX) / 2, cz = (initial.bounds.minZ + initial.bounds.maxZ) / 2;
  const floor = BABYLON.MeshBuilder.CreateGround("codespace-floor", { width: half * 2, height: half * 2 }, scene);
  floor.position.set(cx, -0.04, cz);
  keep(floor, flat("codespace-floor", BABYLON.Color3.FromHexString("#0a1220"), 1));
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

  // One prototype and one buffer for each look a building wears, so a campus of any size is four draws.
  // The outline is what tells them apart, and an instance cannot carry an outline colour of its own.
  const buildings = new Map<SpotLook, Field>();
  const buildingField = (look: SpotLook, edges: BABYLON.Color4, width: number): Field =>
  {
    const name = "codespace-building-" + look;
    const mesh = BABYLON.MeshBuilder.CreateBox(name, { size: 1 }, scene);
    const material = new BABYLON.StandardMaterial(name, scene);
    material.disableLighting = true;
    material.emissiveColor = BABYLON.Color3.White();
    material.diffuseColor = BABYLON.Color3.Black();
    material.specularColor = BABYLON.Color3.Black();
    mesh.material = material;
    mesh.metadata = { field: "spot", look };
    paintBuilding(mesh, SideColor, RoofColor);
    mesh.enableEdgesRendering();
    mesh.edgesWidth = width;
    mesh.edgesColor = new BABYLON.Color4(edges.r, edges.g, edges.b, edges.a);
    glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    materials.push(material);
    const field: Field = { mesh, material, batch: new Batch(mesh, { plain: true, pickable: true }) };
    field.batch.resize(names.length);
    buildings.set(look, field);
    return field;
  };
  buildingField("plain", EdgeBase, 5);
  buildingField("changed", Amber, 5);
  buildingField("dim", new BABYLON.Color4(EdgeBase.r, EdgeBase.g, EdgeBase.b, 0.34), 5);

  const owner = new Map<string, Spot>();
  const spots: Spot[] = names.map((name, slot) =>
  {
    const roof = el("button", name, "cp-roof");
    roof.classList.add("quiet");
    roof.type = "button";
    roof.title = S.DESIGN.operations[name].summary ?? "";
    roof.addEventListener("pointerenter", () => { D.hover.hoverFromMap = false; setHovered({ kind: "op", name }); });
    roof.addEventListener("pointerleave", () => clearHovered("op", name));
    roof.addEventListener("click", (event) => { event.stopPropagation(); choose("op", name); });
    const badge = el("div", "", "cp-badge");
    const spot: Spot = { name, subsystem: subsystemOf(name), files: operationFiles(name), count: S.DESIGN.operations[name].files.length, goalX: 0, goalZ: 0, x: 0, z: 0, height: 1.6, sink: 0, sinkGoal: 0, slot, look: null, worn: null, roof, badge, changed: 0 };
    for (const path of spot.files) if (!owner.has(path)) owner.set(path, spot);
    return spot;
  });
  for (const spot of spots)
  {
    pin(spot.roof, () => spot.sink > 0.6 ? null : new V3(spot.x, 0.05 + spot.height * (1 - spot.sink), spot.z));
    pin(spot.badge, () => spot.changed === 0 || spot.sink > 0.3 ? null : new V3(spot.x, 0.05 + spot.height * 0.42, spot.z - Box / 2));
  }

  const trays: Tray[] = trayKeys.map(({ subsystem }) =>
  {
    const tint = BABYLON.Color3.FromHexString(tintOf(subsystem));
    const plate = BABYLON.MeshBuilder.CreateGround("codespace-tray", { width: 1, height: 1 }, scene);
    const material = flat("codespace-tray", BABYLON.Color3.FromHexString("#0d1726"), 0.88);
    keep(plate, material);
    plate.alphaIndex = TrayOrder;
    const loop = [new V3(-0.5, 0, -0.5), new V3(0.5, 0, -0.5), new V3(0.5, 0, 0.5), new V3(-0.5, 0, 0.5), new V3(-0.5, 0, -0.5)];
    const edge = BABYLON.MeshBuilder.CreateLineSystem("codespace-tray-edge", { lines: [loop], colors: [loop.map(() => new BABYLON.Color4(tint.r, tint.g, tint.b, 0.85))], useVertexAlpha: true }, scene);
    edge.isPickable = false;
    meshes.push(edge);
    const tray: Tray = { subsystem, tint: tintOf(subsystem), goal: { x: 0, z: 0, w: 1, d: 1 }, x: 0, z: 0, w: 1, d: 1, plate, edge, material, tag: null, blocker: null };
    if (subsystem !== null)
    {
      // The tray's name is a plain label: a tap over the tray is answered by the wall below it, so
      // an HTML label never swallows a tap meant for a building or for the wall itself.
      const tag = el("div", subsystem, "cp-tray");
      tag.title = subsystem;
      tag.style.setProperty("--c", tray.tint);
      tray.tag = tag;
      // An invisible wall over the whole tray, as tall as its buildings. While the subsystem is
      // closed it takes the tap, so its concepts are reached through it; opening the subsystem
      // takes the wall down, and closing the subsystem puts it back.
      const wall = BABYLON.MeshBuilder.CreateBox("codespace-blocker", { size: 1 }, scene);
      const wallMaterial = new BABYLON.StandardMaterial("codespace-blocker", scene);
      wallMaterial.alpha = 0;
      wallMaterial.disableDepthWrite = true;
      wall.material = wallMaterial;
      // Nothing is ever seen of a wall: it is only there to take a tap for its closed subsystem, so it
      // is kept out of the draw and stays pickable, which a pick's own predicate decides.
      wall.isVisible = false;
      wall.metadata = { blocker: subsystem };
      wall.isPickable = false;
      glow.addExcludedMesh(wall);
      meshes.push(wall);
      materials.push(wallMaterial);
      tray.blocker = wall;
      const front = (): BABYLON.Vector3 => new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z);
      pin(tag, front, "-50%,-50%", (project) =>
      {
        const a = project(new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z + tray.d / 2)), b = project(new V3(tray.x - tray.w / 2 - 0.55, 0.05, tray.z - tray.d / 2));
        const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
        return angle > 90 || angle < -90 ? angle + 180 : angle;
      });
    }
    return tray;
  });

  // A hexagon's alpha is most of its reading and an instance cannot carry one, so it gets one mesh per
  // level: the quiet resting one, the one a chosen operation lights, and the ghost a filter leaves.
  const dataFields = new Map<DatumLook, Field>();
  const datumField = (look: DatumLook, alpha: number): Field =>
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
    const field: Field = { mesh, material, batch: new Batch(mesh, { plain: true, pickable: true }) };
    field.batch.resize(Object.keys(S.DESIGN.data).length);
    dataFields.set(look, field);
    return field;
  };
  datumField("unlit", 0.35);
  datumField("lit", 1);
  datumField("ghost", 0.1);

  const data: Datum[] = Object.keys(S.DESIGN.data).map((name, slot) =>
  {
    const tag = el("button", name, "cp-data");
    tag.classList.add("quiet");
    tag.type = "button";
    tag.title = S.DESIGN.data[name]?.summary ?? "";
    tag.addEventListener("pointerenter", () => { D.hover.hoverFromMap = false; setHovered({ kind: "datum", name }); });
    tag.addEventListener("pointerleave", () => clearHovered("datum", name));
    tag.addEventListener("click", (event) => { event.stopPropagation(); choose("datum", name); });
    const datum: Datum = { name, goalX: 0, goalZ: 0, x: 0, z: 0, slot, look: null, tag };
    pin(tag, () => new V3(datum.x, 0.1, datum.z), "-50%,16px").datum = name;
    return datum;
  });

  const made: Codespace = { spots, trays, data, owner, buildings, pool: [], dataFields, meshes, materials, bounds: initial.bounds, version: 0 };
  return made;
}

export function disposeCodespace(): void
{
  disposeBoard();
  clearOpPulses();
  if (!D.view.codespace) return;
  for (const mesh of D.view.codespace.meshes) mesh.dispose();
  for (const material of D.view.codespace.materials) material.dispose();
  overlay.replaceChildren();
  D.agent.agentShown = "";
  litTrays.clear();
  D.pins.pins = [];
  D.pins.fileTags = [];
  D.open.projectionKey = "";
  D.open.projectedView = null;
  D.view.codespace = null;
}
