import { S, V3, scene, materialFor } from "./state.js";

/**
 * The concepts city: one large cube per concept — an operation or a data entry — laid
 * out in a plain grid on the ground, so the map at rest shows the design and nothing
 * under it. The file city is put away while this is on (see city.ts).
 */

interface IConceptCube
{
  name: string;
  kind: "operation" | "data";
  x: number;
  z: number;
  mesh: BABYLON.Mesh;
  color: string;
}

let cubes: IConceptCube[] = [];

const CUBE = 4;
const GAP = 3;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#d1a24a";

// Whether the architecture file declares any concept to draw.
export function conceptCityOn(): boolean
{
  return Object.keys(S.CONCEPTS.operations).length + Object.keys(S.CONCEPTS.data).length > 0;
}

// Lays out one large cube per concept, operations first, then data, in a grid centred on the origin.
export function placeConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
  const entries: { name: string; kind: "operation" | "data" }[] = [
    ...Object.keys(S.CONCEPTS.operations).map((name) => ({ name, kind: "operation" as const })),
    ...Object.keys(S.CONCEPTS.data).map((name) => ({ name, kind: "data" as const })),
  ];
  if (entries.length === 0) return;
  const cols = Math.ceil(Math.sqrt(entries.length));
  const rows = Math.ceil(entries.length / cols);
  const spanX = cols * (CUBE + GAP);
  const spanZ = rows * (CUBE + GAP);
  entries.forEach((entry, i) =>
  {
    const col = i % cols, row = Math.floor(i / cols);
    const x = -spanX / 2 + col * (CUBE + GAP) + CUBE / 2;
    const z = -spanZ / 2 + row * (CUBE + GAP) + CUBE / 2;
    const color = entry.kind === "operation" ? OP_COLOR : DATA_COLOR;
    const mesh = BABYLON.MeshBuilder.CreateBox("concept:" + entry.kind + ":" + entry.name, { size: CUBE }, scene);
    mesh.position.set(x, CUBE / 2, z);
    mesh.material = materialFor(color, 0.8, 0.4);
    mesh.isPickable = true;
    mesh.metadata = { concept: entry.name, kind: entry.kind };
    cubes.push({ name: entry.name, kind: entry.kind, x, z, mesh, color });
  });
}

// Takes the concept cubes down, so the file city can come back.
export function clearConceptCity(): void
{
  for (const cube of cubes) cube.mesh.dispose();
  cubes = [];
}

// The space the concept cubes take, so the camera and the ground grid can frame them.
export function conceptCityBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  if (cubes.length === 0) return null;
  const half = CUBE / 2;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const cube of cubes)
  {
    minX = Math.min(minX, cube.x - half);
    maxX = Math.max(maxX, cube.x + half);
    minZ = Math.min(minZ, cube.z - half);
    maxZ = Math.max(maxZ, cube.z + half);
  }
  return { min: new V3(minX, 0, minZ), max: new V3(maxX, CUBE, maxZ) };
}

// The concept cube under a screen point, by name, or null. The cubes carry their own name in their
// metadata, so a tap can step into the workspace the concept stands for.
export function pickConceptCube(x: number, y: number): string | null
{
  const hit = scene.pick(x, y, (mesh) => (mesh.metadata as { concept?: string } | null)?.concept !== undefined);
  const mesh = hit.pickedMesh;
  return mesh ? (mesh.metadata as { concept: string }).concept : null;
}

// Where a concept cube stands, so the camera can dive into it before the workspace appears.
export function conceptCubeCenter(name: string): { x: number; y: number; z: number } | null
{
  const cube = cubes.find((candidate) => candidate.name === name);
  return cube ? { x: cube.x, y: CUBE / 2, z: cube.z } : null;
}

// The files a concept names: an operation's own files and the files of its steps, or a data entry's.
export function conceptFiles(name: string): string[]
{
  const operation = S.CONCEPTS.operations[name];
  if (operation)
  {
    const files = [...(operation.files ?? []), ...(operation.steps ?? []).flatMap((step) => step.files ?? [])];
    return [...new Set(files)];
  }
  return [...(S.CONCEPTS.data[name]?.files ?? [])];
}

export function conceptCityLabels(): { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[]
{
  return cubes.map((cube) => ({
    key: "c:" + cube.kind + ":" + cube.name,
    text: cube.name,
    pos: new V3(cube.x, CUBE + 0.4, cube.z),
    cls: "conceptcube",
    caption: "",
    priority: 3,
    color: "",
    opacity: 1,
  }));
}
