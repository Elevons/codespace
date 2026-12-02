import { V3, scene, glow } from "./state.js";
import { ReliefContourColor, ReliefContours, ReliefGroundColor, ReliefHeightAt, ReliefLevels, ReliefShade } from "./relief.js";
import type { IReliefField, ReliefLens } from "./relief.js";

const SKIRT_DEPTH = 1.4;
const CONTOUR_LIFT = 0.12;
const LEVELS = 28;

let meshes: BABYLON.Mesh[] = [];
let held: { field: IReliefField; vertical: number } | null = null;
let material: BABYLON.StandardMaterial | null = null;
let wall: BABYLON.StandardMaterial | null = null;

function groundMaterial(): BABYLON.StandardMaterial
{
  if (material) return material;
  material = new BABYLON.StandardMaterial("relief-ground", scene);
  material.disableLighting = true;
  material.emissiveColor = new BABYLON.Color3(1, 1, 1);
  material.specularColor = BABYLON.Color3.Black();
  material.backFaceCulling = false;
  material.fogEnabled = false;
  return material;
}

function wallMaterial(): BABYLON.StandardMaterial
{
  if (wall) return wall;
  wall = new BABYLON.StandardMaterial("relief-wall", scene);
  wall.disableLighting = true;
  wall.emissiveColor = new BABYLON.Color3(0.03, 0.04, 0.055);
  wall.specularColor = BABYLON.Color3.Black();
  wall.backFaceCulling = false;
  wall.fogEnabled = false;
  return wall;
}

function drop(): void
{
  for (const mesh of meshes) mesh.dispose();
  meshes = [];
}

// Heat is a field laid over the terrain's grid, or null while the lens is density.
function paint(field: IReliefField, vertical: number, lens: ReliefLens, heat: IReliefField | null): void
{
  drop();
  const { bounds, cells } = field, size = cells + 1;
  const dx = (bounds.maxX - bounds.minX) / cells, dz = (bounds.maxZ - bounds.minZ) / cells;
  const shade = ReliefShade(field, vertical);
  const heatAt = (index: number): number => (heat ? heat.heights[index] : 0);
  const rows: BABYLON.Vector3[][] = [];
  const colors: BABYLON.Color4[] = [];
  for (let j = 0; j < size; j++)
  {
    const row: BABYLON.Vector3[] = [];
    for (let i = 0; i < size; i++)
    {
      const k = j * size + i;
      row.push(new V3(bounds.minX + i * dx, field.heights[k] * vertical, bounds.minZ + j * dz));
      const c = ReliefGroundColor(lens, shade[k], field.heights[k], heatAt(k));
      colors.push(new BABYLON.Color4(c[0], c[1], c[2], 1));
    }
    rows.push(row);
  }
  const top = BABYLON.MeshBuilder.CreateRibbon("relief-top", { pathArray: rows, colors }, scene);
  top.material = groundMaterial();
  top.isPickable = false;
  // The glow reads the white emissive, not the vertex colours, so the ground would bloom white.
  glow.addExcludedMesh(top);
  meshes.push(top);

  const edges = [
    rows[0],
    rows[size - 1],
    rows.map((row) => row[0]),
    rows.map((row) => row[size - 1]),
  ];
  edges.forEach((edge, n) =>
  {
    const bottom = edge.map((p) => new V3(p.x, -SKIRT_DEPTH, p.z));
    const side = BABYLON.MeshBuilder.CreateRibbon("relief-wall" + n, {
      pathArray: [edge, bottom],
    }, scene);
    side.material = wallMaterial();
    side.isPickable = false;
    glow.addExcludedMesh(side);
    meshes.push(side);
  });

  const lines: BABYLON.Vector3[][] = [];
  const lineColors: BABYLON.Color4[][] = [];
  for (const contour of ReliefContours(field, ReliefLevels(LEVELS)))
  {
    for (const [a, b] of contour.segments)
    {
      const y = contour.level * vertical + CONTOUR_LIFT;
      const mid = heat ? ReliefHeightAt(heat, (a.x + b.x) / 2, (a.z + b.z) / 2) : 0;
      const c = ReliefContourColor(lens, contour.level, mid);
      const color = new BABYLON.Color4(c[0], c[1], c[2], c[3]);
      lines.push([new V3(a.x, y, a.z), new V3(b.x, y, b.z)]);
      lineColors.push([color, color]);
    }
  }
  if (lines.length > 0)
  {
    const contours = BABYLON.MeshBuilder.CreateLineSystem("relief-contours", { lines, colors: lineColors, useVertexAlpha: true }, scene);
    contours.isPickable = false;
    meshes.push(contours);
  }
}

export function buildTerrain(field: IReliefField, vertical: number, lens: ReliefLens, heat: IReliefField | null): void
{
  held = { field, vertical };
  paint(field, vertical, lens, heat);
}

export function retintTerrain(lens: ReliefLens, heat: IReliefField | null): void
{
  if (held) paint(held.field, held.vertical, lens, heat);
}

export function clearTerrain(): void
{
  drop();
  held = null;
}

export function terrainHeight(x: number, z: number): number
{
  return held ? ReliefHeightAt(held.field, x, z) * held.vertical : 0;
}

export function terrainExtent(): { minX: number; maxX: number; minZ: number; maxZ: number; top: number } | null
{
  if (!held) return null;
  return { ...held.field.bounds, top: held.vertical };
}
