import { V3, glow } from "./state.js";

export interface IProjectionBox
{
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

export interface IProjectionDetail
{
  strips: { folder: string; z: number; depth: number; color: string }[];
  slots: { index: number; label: string; x: number }[];
  stepZ: number;
  layers: { name: string; y: number }[];
  returns: { from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number } }[];
  badges?: { text: string; x: number; y: number; z: number }[];
}

export interface IProjection
{
  dispose(): void;
  place(transform: BABYLON.Matrix, viewport: BABYLON.Viewport): void;
  highlight(slot: number | null): void;
}

const FadeShare = 0.25;
export const RimCyan = new BABYLON.Color3(0.25, 0.88, 1);

const labels = document.createElement("div");
labels.id = "projection-labels";
labels.hidden = true;
const cityLabels = document.getElementById("labels");
if (cityLabels) cityLabels.after(labels); else document.body.appendChild(labels);

export function dashPolyline(points: BABYLON.Vector3[], dash: number, gap: number): BABYLON.Vector3[][]
{
  if (points.length < 2) return [];
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + V3.Distance(points[i - 1], points[i]));
  const total = cum[cum.length - 1];
  if (total < 1e-4) return [];

  const sampleAt = (dist: number): { pt: BABYLON.Vector3; seg: number } =>
  {
    const d = Math.max(0, Math.min(total, dist));
    let seg = 0;
    while (seg < cum.length - 2 && cum[seg + 1] < d) seg++;
    const span = cum[seg + 1] - cum[seg];
    const t = span > 1e-6 ? (d - cum[seg]) / span : 0;
    return { pt: V3.Lerp(points[seg], points[seg + 1], t), seg };
  };

  const result: BABYLON.Vector3[][] = [];
  for (let start = 0; start < total; start += dash + gap)
  {
    const end = Math.min(start + dash, total);
    if (end - start < 0.03) break;
    const a = sampleAt(start), b = sampleAt(end);
    const piece: BABYLON.Vector3[] = [a.pt];
    for (let k = a.seg + 1; k <= b.seg; k++)
      if (V3.DistanceSquared(piece[piece.length - 1], points[k]) > 1e-6) piece.push(points[k].clone());
    if (V3.DistanceSquared(piece[piece.length - 1], b.pt) > 1e-6) piece.push(b.pt);
    if (piece.length >= 2) result.push(piece);
  }
  return result;
}

function flatMaterial(scene: BABYLON.Scene, name: string, color: BABYLON.Color3, alpha: number): BABYLON.StandardMaterial
{
  const material = new BABYLON.StandardMaterial(name, scene);
  material.diffuseColor = BABYLON.Color3.Black();
  material.emissiveColor = color;
  material.specularColor = BABYLON.Color3.Black();
  material.alpha = alpha;
  material.backFaceCulling = false;
  return material;
}

// The walls are one mesh of four open quads: alpha 1 at the floor, 0 a quarter of the way up, and
// nothing above, so the box has neither a roof nor a top edge.
function wallsMesh(scene: BABYLON.Scene, box: IProjectionBox, color: BABYLON.Color3): BABYLON.Mesh
{
  const top = box.height * FadeShare;
  const corners: [number, number][] = [[box.minX, box.minZ], [box.maxX, box.minZ], [box.maxX, box.maxZ], [box.minX, box.maxZ]];
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  for (let side = 0; side < 4; side++)
  {
    const [ax, az] = corners[side], [bx, bz] = corners[(side + 1) % 4];
    const base = positions.length / 3;
    positions.push(ax, 0, az, bx, 0, bz, bx, top, bz, ax, top, az);
    colors.push(1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const mesh = new BABYLON.Mesh("projection-walls", scene);
  const data = new BABYLON.VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  mesh.material = flatMaterial(scene, "projection-walls", color.scale(0.75), 1);
  return mesh;
}

export function buildProjection(scene: BABYLON.Scene, box: IProjectionBox, color: BABYLON.Color3, detail?: IProjectionDetail, rim: BABYLON.Color3 = RimCyan): IProjection
{
  const meshes: BABYLON.Mesh[] = [];
  const materials: BABYLON.Material[] = [];
  const tags: { element: HTMLElement; x: number; y: number; z: number; slot: number | null; left: boolean }[] = [];
  const discs = new Map<number, BABYLON.StandardMaterial>();

  const keep = (mesh: BABYLON.Mesh): BABYLON.Mesh =>
  {
    mesh.isPickable = false;
    glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    if (mesh.material) materials.push(mesh.material);
    return mesh;
  };
  const tag = (text: string, className: string, x: number, y: number, z: number, slot: number | null = null): void =>
  {
    const element = document.createElement("div");
    element.className = "projection-tag " + className;
    element.textContent = text;
    labels.appendChild(element);
    tags.push({ element, x, y, z, slot, left: slot === null });
  };

  const width = box.maxX - box.minX, depth = box.maxZ - box.minZ;
  const cx = (box.minX + box.maxX) / 2, cz = (box.minZ + box.maxZ) / 2;

  keep(wallsMesh(scene, box, rim));

  const ground = BABYLON.MeshBuilder.CreateGround("projection-floor", { width, height: depth }, scene);
  ground.material = flatMaterial(scene, "projection-floor", new BABYLON.Color3(0.1, 0.2, 0.3), 0.14);
  ground.position.set(cx, 0.004, cz);
  keep(ground);

  const outline = [new V3(box.minX, 0.012, box.minZ), new V3(box.maxX, 0.012, box.minZ), new V3(box.maxX, 0.012, box.maxZ), new V3(box.minX, 0.012, box.maxZ), new V3(box.minX, 0.012, box.minZ)];
  const edge = BABYLON.MeshBuilder.CreateLineSystem("projection-edge", { lines: [outline], colors: [outline.map(() => new BABYLON.Color4(rim.r, rim.g, rim.b, 1))], useVertexAlpha: true }, scene);
  keep(edge);
  // A second, slightly inset loop thickens the emitter band so it reads from far away.
  const inset = 0.06;
  const band = [new V3(box.minX + inset, 0.02, box.minZ + inset), new V3(box.maxX - inset, 0.02, box.minZ + inset), new V3(box.maxX - inset, 0.02, box.maxZ - inset), new V3(box.minX + inset, 0.02, box.maxZ - inset), new V3(box.minX + inset, 0.02, box.minZ + inset)];
  keep(BABYLON.MeshBuilder.CreateLineSystem("projection-band", { lines: [band], colors: [band.map(() => new BABYLON.Color4(rim.r, rim.g, rim.b, 0.6))], useVertexAlpha: true }, scene));

  if (detail)
  {
    detail.strips.forEach((strip, i) =>
    {
      const tint = BABYLON.Color3.FromHexString(strip.color);
      const mesh = BABYLON.MeshBuilder.CreateGround("projection-strip", { width, height: Math.max(0.2, strip.depth - 0.08) }, scene);
      mesh.material = flatMaterial(scene, "projection-strip", tint.scale(0.7), 0.22);
      mesh.position.set(cx, 0.008 + i * 0.0005, strip.z);
      keep(mesh);
      tag(strip.folder === "" ? "(root)" : strip.folder + "/", "projection-folder", box.minX + 0.1, 0.05, strip.z);
      const rim = [new V3(box.minX, 0.014, strip.z - strip.depth / 2), new V3(box.maxX, 0.014, strip.z - strip.depth / 2)];
      const line = BABYLON.MeshBuilder.CreateLineSystem("projection-strip-edge", { lines: [rim], colors: [rim.map(() => new BABYLON.Color4(tint.r, tint.g, tint.b, 0.5))], useVertexAlpha: true }, scene);
      keep(line);
    });

    for (const slot of detail.slots)
    {
      const disc = BABYLON.MeshBuilder.CreateDisc("projection-disc", { radius: 0.3, tessellation: 28 }, scene);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(slot.x, 0.02, detail.stepZ);
      const material = flatMaterial(scene, "projection-disc", new BABYLON.Color3(color.r * 0.55, color.g * 0.55, color.b * 0.55), 0.9);
      disc.material = material;
      discs.set(slot.index, material);
      keep(disc);
      tag(slot.label, "projection-step", slot.x, 0.04, detail.stepZ, slot.index);
    }

    for (const badge of detail.badges ?? []) tag(badge.text, "projection-hub", badge.x, badge.y, badge.z);

    const frameLines: BABYLON.Vector3[][] = [], frameColors: BABYLON.Color4[][] = [];
    const frameColor = new BABYLON.Color4(0.75, 0.88, 1, 0.55);
    for (const layer of detail.layers)
    {
      const loop = [new V3(box.minX, layer.y, box.minZ), new V3(box.maxX, layer.y, box.minZ), new V3(box.maxX, layer.y, box.maxZ), new V3(box.minX, layer.y, box.maxZ), new V3(box.minX, layer.y, box.minZ)];
      for (const piece of dashPolyline(loop, 0.3, 0.22)) { frameLines.push(piece); frameColors.push(piece.map(() => frameColor)); }
      tag(layer.name, "projection-layer", box.maxX, layer.y, box.maxZ);
    }
    if (frameLines.length > 0) keep(BABYLON.MeshBuilder.CreateLineSystem("projection-frames", { lines: frameLines, colors: frameColors, useVertexAlpha: true }, scene));

    const strandColor = new BABYLON.Color4(color.r, color.g, color.b, 0.55);
    const strands: BABYLON.Vector3[][] = [];
    for (const back of detail.returns)
      strands.push(...dashPolyline([new V3(back.from.x, back.from.y, back.from.z), new V3(back.to.x, back.to.y, back.to.z)], 0.12, 0.1));
    if (strands.length > 0) keep(BABYLON.MeshBuilder.CreateLineSystem("projection-returns", { lines: strands, colors: strands.map((s) => s.map(() => strandColor)), useVertexAlpha: true }, scene));
  }
  labels.hidden = false;

  return {
    dispose(): void
    {
      for (const mesh of meshes) mesh.dispose();
      for (const material of materials) material.dispose();
      for (const one of tags) one.element.remove();
      if (labels.childElementCount === 0) labels.hidden = true;
    },
    place(transform, viewport): void
    {
      for (const one of tags)
      {
        const p = V3.Project(new V3(one.x, one.y, one.z), BABYLON.Matrix.IdentityReadOnly, transform, viewport);
        one.element.style.transform = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(" + (one.left ? "0" : "-50%") + ", -50%)";
      }
    },
    highlight(slot): void
    {
      for (const one of tags) if (one.slot !== null) one.element.classList.toggle("on", one.slot === slot);
      for (const [index, material] of discs)
        material.emissiveColor = index === slot ? color : new BABYLON.Color3(color.r * 0.55, color.g * 0.55, color.b * 0.55);
    },
  };
}
