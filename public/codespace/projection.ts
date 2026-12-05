import { V3, glow } from "../core/state.js";
import type { IDrillBand, IDrillStrip } from "./drill.js";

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
  rows: ({ color: string } & (IDrillBand | IDrillStrip))[];
  toggle: (folder: string) => void;
  slots: { index: number; label: string; x: number }[];
  stepZ: number;
  layers: { name: string; y: number; color: string }[];
  returns: { from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number } }[];
  drops: { x: number; y: number; z: number }[];
}

export interface IProjection
{
  dispose(): void;
  place(transform: BABYLON.Matrix, viewport: BABYLON.Viewport): void;
  highlight(slot: number | null): void;
  agent(slots: ReadonlySet<number>): void;
  agentFolders(folders: ReadonlySet<string>): void;
  folderAt(x: number, z: number): string | null;
}

const FadeShare = 0.25;
const Indent = 0.3;
// How many label pixels span one world unit when a folder name lies on its strip at its natural size.
const FlatPixelsPerUnit = 33;
const FlatScale = { min: 0.6, max: 2.2 };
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
  const tags: { element: HTMLElement; x: number; y: number; z: number; slot: number | null; anchor: "left" | "center" | "right"; folder?: string; flat?: boolean; last?: string }[] = [];
  const bands: { folder: string; left: number; z: number; depth: number }[] = [];
  const tiles = new Map<number, BABYLON.Mesh>();
  const tileRest = flatMaterial(scene, "projection-tile", new BABYLON.Color3(0.05, 0.09, 0.14), 0.96);
  const tileOn = flatMaterial(scene, "projection-tile", new BABYLON.Color3(0.1, 0.5, 0.62), 0.96);

  const keep = (mesh: BABYLON.Mesh): BABYLON.Mesh =>
  {
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = true;
    mesh.freezeWorldMatrix();
    glow.addExcludedMesh(mesh);
    meshes.push(mesh);
    if (mesh.material && !materials.includes(mesh.material)) { mesh.material.freeze(); materials.push(mesh.material); }
    return mesh;
  };
  const tag = (text: string, className: string, x: number, y: number, z: number, slot: number | null = null, anchor: "left" | "center" | "right" = slot === null ? "left" : "center"): HTMLElement =>
  {
    const element = document.createElement("div");
    element.className = "projection-tag " + className;
    element.textContent = text;
    labels.appendChild(element);
    tags.push({ element, x, y, z, slot, anchor, folder: undefined });
    return element;
  };


  keep(wallsMesh(scene, box, rim));

  const outline = [new V3(box.minX, 0.03, box.minZ), new V3(box.maxX, 0.03, box.minZ), new V3(box.maxX, 0.03, box.maxZ), new V3(box.minX, 0.03, box.maxZ), new V3(box.minX, 0.03, box.minZ)];
  const edge = BABYLON.MeshBuilder.CreateLineSystem("projection-edge", { lines: [outline], colors: [outline.map(() => new BABYLON.Color4(rim.r, rim.g, rim.b, 1))], useVertexAlpha: true }, scene);
  keep(edge);
  // A second, slightly inset loop thickens the emitter band so it reads from far away.
  const inset = 0.06;
  const band = [new V3(box.minX + inset, 0.034, box.minZ + inset), new V3(box.maxX - inset, 0.034, box.minZ + inset), new V3(box.maxX - inset, 0.034, box.maxZ - inset), new V3(box.minX + inset, 0.034, box.maxZ - inset), new V3(box.minX + inset, 0.034, box.minZ + inset)];
  keep(BABYLON.MeshBuilder.CreateLineSystem("projection-band", { lines: [band], colors: [band.map(() => new BABYLON.Color4(rim.r, rim.g, rim.b, 0.6))], useVertexAlpha: true }, scene));

  if (detail)
  {
    const groups = new Map<string, { tint: BABYLON.Color3; alpha: number; parts: BABYLON.Mesh[] }>();
    const stripEdges: BABYLON.Vector3[][] = [], stripEdgeColors: BABYLON.Color4[][] = [];
    detail.rows.forEach((row, i) =>
    {
      const tint = BABYLON.Color3.FromHexString(row.color);
      const left = box.minX + Math.min(row.level, 6) * Indent;
      const mesh = BABYLON.MeshBuilder.CreateGround("projection-strip", { width: box.maxX - left, height: Math.max(0.2, row.depth - 0.08) }, scene);
      mesh.position.set((left + box.maxX) / 2, 0.018 + i * 0.0005, row.z);
      const alpha = row.kind === "band" ? 0.34 : 0.22;
      const groupKey = row.color + "|" + alpha;
      let group = groups.get(groupKey);
      if (!group) { group = { tint, alpha, parts: [] }; groups.set(groupKey, group); }
      group.parts.push(mesh);
      if (row.kind === "band")
      {
        const text = (row.open ? "\u25be " : "\u25b8 ") + row.label + (row.open ? "" : " \u00b7 " + row.count + (row.count === 1 ? " file" : " files"));
        const element = tag(text, "projection-folder toggle", left + 0.1, 0.05, row.z);
        element.title = row.folder === "" ? "(root)" : row.folder + "/";
        tags[tags.length - 1].folder = row.folder;
        tags[tags.length - 1].flat = true;
        element.style.transformOrigin = "0 0";
        bands.push({ folder: row.folder, left, z: row.z, depth: row.depth });
        element.addEventListener("click", (event) => { event.stopPropagation(); detail.toggle(row.folder); });
      }
      const rim = [new V3(left, 0.022, row.z + row.depth / 2), new V3(box.maxX, 0.022, row.z + row.depth / 2)];
      stripEdges.push(rim);
      stripEdgeColors.push(rim.map(() => new BABYLON.Color4(tint.r, tint.g, tint.b, 0.5)));
    });
    // One mesh and one material per distinct colour, however many folders there are.
    let order = 0;
    for (const group of groups.values())
    {
      const merged = group.parts.length > 1 ? BABYLON.Mesh.MergeMeshes(group.parts, true) : group.parts[0];
      if (!merged) continue;
      const material = flatMaterial(scene, "projection-strip", group.tint.scale(0.7), group.alpha);
      material.disableDepthWrite = true;
      material.zOffset = -2;
      merged.material = material;
      merged.alphaIndex = 10 + order++;
      keep(merged);
    }
    if (stripEdges.length > 0) keep(BABYLON.MeshBuilder.CreateLineSystem("projection-strip-edges", { lines: stripEdges, colors: stripEdgeColors, useVertexAlpha: true }, scene));

    const outlines: BABYLON.Vector3[][] = [];
    for (const slot of detail.slots)
    {
      const tile = BABYLON.MeshBuilder.CreateBox("projection-tile", { width: 0.9, height: 0.06, depth: 0.9 }, scene);
      tile.position.set(slot.x, 0.05, detail.stepZ);
      tile.material = tileRest;
      tiles.set(slot.index, tile);
      keep(tile);
      const hw = 0.45, y = 0.085;
      outlines.push([new V3(slot.x - hw, y, detail.stepZ - hw), new V3(slot.x + hw, y, detail.stepZ - hw), new V3(slot.x + hw, y, detail.stepZ + hw), new V3(slot.x - hw, y, detail.stepZ + hw), new V3(slot.x - hw, y, detail.stepZ - hw)]);
      tag(slot.label, "projection-step", slot.x, 0.1, detail.stepZ, slot.index);
    }
    if (outlines.length > 0) keep(BABYLON.MeshBuilder.CreateLineSystem("projection-tile-edges", { lines: outlines, colors: outlines.map((line) => line.map(() => new BABYLON.Color4(rim.r, rim.g, rim.b, 0.45))), useVertexAlpha: true }, scene));
    // Dotted dividers make each step's column readable, since files sit above their step's slot.
    const xs = detail.slots.map((slot) => slot.x).sort((a, b) => a - b);
    if (xs.length >= 2) {
      const dividers: BABYLON.Vector3[][] = [];
      for (let i = 1; i < xs.length; i++) {
        const x = (xs[i - 1] + xs[i]) / 2;
        dividers.push(...dashPolyline([new V3(x, 0.026, box.minZ), new V3(x, 0.026, box.maxZ)], 0.2, 0.14));
      }
      keep(BABYLON.MeshBuilder.CreateLineSystem("projection-step-dividers", { lines: dividers, colors: dividers.map((line) => line.map(() => new BABYLON.Color4(rim.r, rim.g, rim.b, 0.7))), useVertexAlpha: true }, scene));
    }

    const dropLines: BABYLON.Vector3[][] = [], dropColors: BABYLON.Color4[][] = [];
    const dropColor = new BABYLON.Color4(rim.r, rim.g, rim.b, 0.5), diamondColor = new BABYLON.Color4(rim.r, rim.g, rim.b, 0.85);
    for (const drop of detail.drops)
    {
      dropLines.push([new V3(drop.x, 0.04, drop.z), new V3(drop.x, drop.y, drop.z)]);
      dropColors.push([dropColor, dropColor]);
      for (const r of [0.22, 0.11])
      {
        dropLines.push([new V3(drop.x - r, 0.04, drop.z), new V3(drop.x, 0.04, drop.z - r), new V3(drop.x + r, 0.04, drop.z), new V3(drop.x, 0.04, drop.z + r), new V3(drop.x - r, 0.04, drop.z)]);
        dropColors.push(new Array(5).fill(diamondColor));
      }
    }
    if (dropLines.length > 0) keep(BABYLON.MeshBuilder.CreateLineSystem("projection-drops", { lines: dropLines, colors: dropColors, useVertexAlpha: true }, scene));

    // Each layer's own outline is drawn in that layer's colour, so the frames read as the layers they are.
    const frameLines: BABYLON.Vector3[][] = [], frameColors: BABYLON.Color4[][] = [];
    for (const layer of detail.layers)
    {
      const tint = BABYLON.Color3.FromHexString(layer.color);
      const frameColor = new BABYLON.Color4(tint.r, tint.g, tint.b, 0.55);
      const loop = [new V3(box.minX, layer.y, box.minZ), new V3(box.maxX, layer.y, box.minZ), new V3(box.maxX, layer.y, box.maxZ), new V3(box.minX, layer.y, box.maxZ), new V3(box.minX, layer.y, box.minZ)];
      for (const piece of dashPolyline(loop, 0.3, 0.22)) { frameLines.push(piece); frameColors.push(piece.map(() => frameColor)); }
      tag(layer.name, "projection-layer", box.minX, layer.y, box.maxZ, null, "right").style.color = layer.color;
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
      tileOn.dispose();
      for (const one of tags) one.element.remove();
      if (labels.childElementCount === 0) labels.hidden = true;
    },
    place(transform, viewport): void
    {
      for (const one of tags)
      {
        const p = V3.Project(new V3(one.x, one.y, one.z), BABYLON.Matrix.IdentityReadOnly, transform, viewport);
        if (one.flat)
        {
          const px = V3.Project(new V3(one.x + 1, one.y, one.z), BABYLON.Matrix.IdentityReadOnly, transform, viewport);
          const pz = V3.Project(new V3(one.x, one.y, one.z + 1), BABYLON.Matrix.IdentityReadOnly, transform, viewport);
          const ax = px.x - p.x, ay = px.y - p.y;
          // Text runs along the strip (+X) and its lines go toward -Z, which is down the page seen from the front.
          const dx = p.x - pz.x, dy = p.y - pz.y;
          const along = Math.hypot(ax, ay);
          const natural = along / FlatPixelsPerUnit;
          const factor = natural > 1e-4 ? Math.min(FlatScale.max, Math.max(FlatScale.min, natural)) / natural : 0;
          const turned = ax < 0;
          const k = (turned ? -1 : 1) * factor / FlatPixelsPerUnit;
          const flat = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) matrix(" + [ax * k, ay * k, dx * k, dy * k].map((n) => n.toFixed(4)).join(",") + ",0,0) translate(" + (turned ? "-100%" : "0") + ",-50%)";
          if (flat !== one.last) { one.element.style.transform = flat; one.last = flat; }
          continue;
        }
        const text = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(" + (one.anchor === "left" ? "0" : one.anchor === "right" ? "-100%" : "-50%") + ", -50%)";
        if (text !== one.last) { one.element.style.transform = text; one.last = text; }
      }
    },
    folderAt(x, z): string | null
    {
      for (const one of bands) if (x >= one.left && x <= box.maxX && Math.abs(z - one.z) <= one.depth / 2) return one.folder;
      return null;
    },
    agent(slots): void
    {
      for (const one of tags) if (one.slot !== null) one.element.classList.toggle("agent", slots.has(one.slot));
    },
    agentFolders(folders): void
    {
      for (const one of tags) if (one.folder !== undefined) one.element.classList.toggle("agent", folders.has(one.folder));
    },
    highlight(slot): void
    {
      for (const one of tags) if (one.slot !== null) one.element.classList.toggle("on", one.slot === slot);
      for (const [index, tile] of tiles) tile.material = index === slot ? tileOn : tileRest;
    },
  };
}
