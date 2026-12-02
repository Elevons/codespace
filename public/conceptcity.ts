import { S, V3, scene, glow, materialFor, colorForSystem } from "./state.js";
import { tacticalConceptLayout, type ITacticalConceptLayout, type ITacticalDistrict } from "./rules.js";

// The tactical concepts campus: flat system districts on the ground, hollow cyan operation reticles
// with vertical layer-span brackets, hollow amber data hexagons along a central bus, and crisp
// 45-degree chamfered write/read vectors. Opening a concept expands its files into a roomy runway
// in front of the campus so file boxes and their 1.5x block stacks never crowd each other or ghosts.

interface IOpReticle
{
  name: string;
  system: string;
  x: number;
  z: number;
  y: number;
  layerRank: number;
  minLayerRank: number;
  maxLayerRank: number;
  fileCount: number;
  hitMesh: BABYLON.Mesh;
  vecMesh: BABYLON.Mesh;
  stemMesh: BABYLON.Mesh;
}

interface IDatumHex
{
  name: string;
  x: number;
  z: number;
  y: number;
  layerRank: number;
  hitMesh: BABYLON.Mesh;
  vecMesh: BABYLON.Mesh;
  stemMesh: BABYLON.Mesh;
}

interface IDistrictPlate
{
  system: string;
  mesh: BABYLON.Mesh;
}

export interface IRowSpot
{
  path: string;
  x: number;
  z: number;
  y: number;
  side: number;
}

interface IRowMark
{
  key: string;
  text: string;
  pos: BABYLON.Vector3;
  cls: string;
  caption?: string;
  color?: string;
}

let reticles: IOpReticle[] = [];
let dataHexes: IDatumHex[] = [];
let districtPlates: IDistrictPlate[] = [];
let districtLineMesh: BABYLON.Mesh | null = null;
let linkMesh: BABYLON.Mesh | null = null;
let lastLayout: ITacticalConceptLayout | null = null;
let lastBounds: { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null = null;
let districtMarks: IRowMark[] = [];

// Meshes for open concept runways (decks, station frames, data hexes, reuse lines, origin tethers).
let rowMeshes: BABYLON.Mesh[] = [];
let rowMarks: IRowMark[] = [];

let hoveredOp: string | null = null;
let hoveredDatum: string | null = null;
let opened: string[] = [];
let rising = new Set<string>();
let wired = new Set<string>();

const RETICLE_OUTER = 1.65;
const RETICLE_INNER = 1.02;
const BRACKET_R = 1.92;
const DATA_OUTER = 1.12;
const DATA_INNER = 0.78;
const OP_COLOR = "#5ad1c8";
const DATA_COLOR = "#e09f3e";

// Generous runway spacing so 1.5x block stacks never collide with neighbors or station headings.
const CELL = 2.2, BOX = 1.15, STATION_DEPTH = 4, STATION_GAP = 2.2;
const DRAWER_GAP = 4.5, SHELF_DEPTH = STATION_DEPTH * CELL + 4.4;

export function addOpenedConcept(name: string): void
{
  if (!opened.includes(name)) opened.push(name);
}

export function clearOpenedConcepts(): void
{
  opened = [];
}

export function openedConcepts(): readonly string[]
{
  return opened;
}

export function openedFiles(): Set<string> | null
{
  return opened.length === 0 ? null : new Set(opened.flatMap(conceptFiles));
}

export function conceptCityOn(): boolean
{
  return Object.keys(S.CONCEPTS.operations).length > 0;
}

// Home system of an operation: the declared system most of its files belong to, else "".
function conceptSystem(name: string): string
{
  const counts = new Map<string, number>();
  for (const path of conceptFiles(name))
  {
    const sys = S.FILE_SYSTEMS.get(path);
    if (sys) counts.set(sys, (counts.get(sys) ?? 0) + 1);
  }
  let best = "", most = 0;
  for (const [sys, count] of counts)
  {
    if (count > most || (count === most && S.SYSTEMS.indexOf(sys) >= 0 && (best === "" || S.SYSTEMS.indexOf(sys) < S.SYSTEMS.indexOf(best))))
    {
      best = sys;
      most = count;
    }
  }
  return best;
}

function conceptLayer(name: string): string | undefined
{
  const declared = S.CONCEPTS.operations[name]?.layer;
  if (declared !== undefined && S.LAYERS.includes(declared)) return declared;
  const counts = new Map<string, number>();
  for (const path of conceptFiles(name))
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer !== undefined) counts.set(layer, (counts.get(layer) ?? 0) + 1);
  }
  let best: string | undefined, most = 0;
  for (const [layer, count] of counts) if (count > most) { best = layer; most = count; }
  return best;
}

// Layers touched by any operation (primary or files) or declared data entry, bottom plane first.
export function conceptLayers(): string[]
{
  const used = new Set<string>();
  for (const name of Object.keys(S.CONCEPTS.operations))
  {
    const primary = conceptLayer(name);
    if (primary !== undefined) used.add(primary);
    for (const path of conceptFiles(name))
    {
      const layer = S.FILE_LAYERS.get(path);
      if (layer !== undefined) used.add(layer);
    }
  }
  for (const datum of Object.values(S.CONCEPTS.data))
  {
    if (datum.layer !== undefined) used.add(datum.layer);
  }
  return S.LAYERS.filter((layer) => used.has(layer));
}

function opLayerSpan(name: string, layers: readonly string[]): { layerRank: number; minLayerRank: number; maxLayerRank: number }
{
  const primary = conceptLayer(name);
  const primaryRank = primary === undefined ? -1 : layers.indexOf(primary);
  let minR = primaryRank >= 0 ? primaryRank : Infinity;
  let maxR = primaryRank >= 0 ? primaryRank : -Infinity;
  for (const path of conceptFiles(name))
  {
    const layer = S.FILE_LAYERS.get(path);
    if (layer === undefined) continue;
    const r = layers.indexOf(layer);
    if (r < 0) continue;
    minR = Math.min(minR, r);
    maxR = Math.max(maxR, r);
  }
  if (minR === Infinity) return { layerRank: 0, minLayerRank: 0, maxLayerRank: 0 };
  return { layerRank: primaryRank >= 0 ? primaryRank : minR, minLayerRank: minR, maxLayerRank: maxR };
}

function buildLayout(): { layout: ITacticalConceptLayout; layers: string[] }
{
  const layers = conceptLayers();
  const operations = Object.entries(S.CONCEPTS.operations).map(([name, op]) =>
  {
    const span = opLayerSpan(name, layers);
    return {
      name,
      system: S.SYSTEMS.length > 0 ? conceptSystem(name) : "",
      layerRank: span.layerRank,
      minLayerRank: span.minLayerRank,
      maxLayerRank: span.maxLayerRank,
      fileCount: conceptFiles(name).length,
      reads: op.reads ?? [],
      writes: op.writes ?? [],
    };
  });
  const data = Object.entries(S.CONCEPTS.data).map(([name, datum]) =>
  {
    const r = datum.layer !== undefined ? layers.indexOf(datum.layer) : -1;
    return { name, layerRank: r >= 0 ? r : 0 };
  });
  const layout = tacticalConceptLayout({ operations, data, systemOrder: S.SYSTEMS });
  return { layout, layers };
}

function circlePoints(radius: number, y: number, a0: number, a1: number, steps: number): BABYLON.Vector3[]
{
  const pts: BABYLON.Vector3[] = [];
  for (let i = 0; i <= steps; i++)
  {
    const a = a0 + (a1 - a0) * (i / steps);
    pts.push(new V3(Math.cos(a) * radius, y, Math.sin(a) * radius));
  }
  return pts;
}

function hexPoints(radius: number, y: number): BABYLON.Vector3[]
{
  const pts: BABYLON.Vector3[] = [];
  for (let i = 0; i <= 6; i++)
  {
    const a = (i / 6) * Math.PI * 2;
    pts.push(new V3(Math.cos(a) * radius, y, Math.sin(a) * radius));
  }
  return pts;
}

function disposeCampusMeshes(): void
{
  for (const r of reticles)
  {
    r.vecMesh.dispose();
    r.stemMesh.dispose();
    r.hitMesh.dispose();
  }
  reticles = [];
  for (const d of dataHexes)
  {
    d.vecMesh.dispose();
    d.stemMesh.dispose();
    d.hitMesh.dispose();
  }
  dataHexes = [];
  for (const dp of districtPlates) dp.mesh.dispose();
  districtPlates = [];
  if (districtLineMesh) { districtLineMesh.dispose(); districtLineMesh = null; }
  if (linkMesh) { linkMesh.dispose(); linkMesh = null; }
  districtMarks = [];
}

function buildDistricts(districts: readonly ITacticalDistrict[]): void
{
  if (S.SYSTEMS.length === 0) return;
  const lines: BABYLON.Vector3[][] = [];
  const colors: BABYLON.Color4[][] = [];
  for (const d of districts)
  {
    if (d.system === "") continue;
    const hex = colorForSystem(d.system);
    const plate = BABYLON.MeshBuilder.CreateGround("concept-district:" + d.system, { width: d.width, height: d.depth }, scene);
    plate.position.set(d.x, 0.02, d.z);
    plate.isPickable = false;
    const mat = materialFor(hex, 0.045, 0.12);
    mat.backFaceCulling = false;
    plate.material = mat;
    glow.addExcludedMesh(plate);
    districtPlates.push({ system: d.system, mesh: plate });

    const hw = d.width / 2, hd = d.depth / 2;
    const y0 = 0.025, y1 = 0.032;
    const baseC = BABYLON.Color3.FromHexString(hex).toColor4(0.38);
    const cornerC = BABYLON.Color3.FromHexString(hex).toColor4(0.75);
    const box = [
      new V3(d.x - hw, y0, d.z - hd),
      new V3(d.x + hw, y0, d.z - hd),
      new V3(d.x + hw, y0, d.z + hd),
      new V3(d.x - hw, y0, d.z + hd),
      new V3(d.x - hw, y0, d.z - hd),
    ];
    lines.push(box);
    colors.push(box.map(() => baseC));

    const tick = Math.min(0.85, d.width * 0.16, d.depth * 0.16);
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
    {
      const cx = d.x + sx * hw, cz = d.z + sz * hd;
      const corner = [new V3(cx - sx * tick, y1, cz), new V3(cx, y1, cz), new V3(cx, y1, cz - sz * tick)];
      lines.push(corner);
      colors.push(corner.map(() => cornerC));
    }

    districtMarks.push({
      key: "dist:" + d.system,
      text: d.system.toUpperCase(),
      pos: new V3(d.x - hw + 0.35, 0.06, d.z - hd - 0.18),
      cls: "conceptcube district",
      color: hex,
    });
  }
  if (lines.length > 0)
  {
    districtLineMesh = BABYLON.MeshBuilder.CreateLineSystem("concept:districts", { lines, colors, useVertexAlpha: true }, scene);
    districtLineMesh.isPickable = false;
  }
}

// Draws flat system districts, hollow cyan operation reticles with layer-span brackets, and hollow
// amber data hexagons along the central bus.
export function placeConceptCity(): void
{
  disposeCampusMeshes();
  if (opened.length === 0) clearRow();
  const { layout, layers } = buildLayout();
  lastLayout = layout;

  buildDistricts(layout.districts);

  // Track scene bounds across districts, operations (full layer span), and data hexes.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, maxY = 1;
  const expand = (x0: number, x1: number, y1: number, z0: number, z1: number): void =>
  {
    minX = Math.min(minX, x0); maxX = Math.max(maxX, x1);
    minZ = Math.min(minZ, z0); maxZ = Math.max(maxZ, z1);
    maxY = Math.max(maxY, y1);
  };
  for (const d of layout.districts) expand(d.x - d.width / 2, d.x + d.width / 2, 0.2, d.z - d.depth / 2, d.z + d.depth / 2);

  for (const spot of layout.operations)
  {
    const baseY = Math.max(0, spot.layerRank) * S.layerGap + 0.06;
    const spanTop = Math.max(baseY, spot.maxLayerRank * S.layerGap + 0.12);
    expand(spot.x - BRACKET_R, spot.x + BRACKET_R, spanTop, spot.z - BRACKET_R, spot.z + BRACKET_R);

    if (opened.includes(spot.name)) continue;

    const startScale = rising.has(spot.name) ? 1.35 : 1;
    const hitMesh = BABYLON.MeshBuilder.CreateCylinder("concept:" + spot.name, { diameter: 3.6, height: 0.08, tessellation: 24 }, scene);
    hitMesh.position.set(spot.x, baseY, spot.z);
    hitMesh.scaling.set(startScale, 1, startScale);
    hitMesh.isPickable = true;
    hitMesh.metadata = { concept: spot.name };
    glow.addExcludedMesh(hitMesh);

    const vecLines: BABYLON.Vector3[][] = [];
    for (let s = 0; s < 3; s++)
    {
      const a0 = s * (Math.PI * 2 / 3) + 0.15;
      const a1 = (s + 1) * (Math.PI * 2 / 3) - 0.15;
      vecLines.push(circlePoints(RETICLE_OUTER, 0.045, a0, a1, 14));
    }
    vecLines.push(circlePoints(RETICLE_INNER, 0.045, 0, Math.PI * 2, 30));

    // Corner L-brackets
    const tick = 0.42;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
    {
      const bx = sx * BRACKET_R, bz = sz * BRACKET_R;
      vecLines.push([new V3(bx - sx * tick, 0.045, bz), new V3(bx, 0.045, bz), new V3(bx, 0.045, bz - sz * tick)]);
    }

    // Radial file-count ticks around inner ring
    const ticks = Math.min(24, spot.fileCount);
    for (let t = 0; t < ticks; t++)
    {
      const a = (t / Math.max(1, ticks)) * Math.PI * 2;
      vecLines.push([
        new V3(Math.cos(a) * RETICLE_INNER, 0.045, Math.sin(a) * RETICLE_INNER),
        new V3(Math.cos(a) * (RETICLE_INNER + 0.22), 0.045, Math.sin(a) * (RETICLE_INNER + 0.22)),
      ]);
    }
    const vecMesh = BABYLON.MeshBuilder.CreateLineSystem("concept-reticle:" + spot.name, { lines: vecLines }, scene);
    vecMesh.parent = hitMesh;
    vecMesh.isPickable = false;

    // Hairline vertical drop-pin to ground crosshair + vertical layer-span brackets when multi-layer
    const stemLines: BABYLON.Vector3[][] = [
      [new V3(spot.x, 0.02, spot.z), new V3(spot.x, baseY, spot.z)],
      [new V3(spot.x - 0.3, 0.025, spot.z), new V3(spot.x + 0.3, 0.025, spot.z)],
      [new V3(spot.x, 0.025, spot.z - 0.3), new V3(spot.x, 0.025, spot.z + 0.3)],
    ];
    if (spot.minLayerRank < spot.maxLayerRank && layers.length > 0)
    {
      const minY = spot.minLayerRank * S.layerGap + 0.04;
      const maxY = spot.maxLayerRank * S.layerGap + 0.08;
      for (const side of [-1, 1])
      {
        const bx = spot.x + side * BRACKET_R;
        stemLines.push([new V3(bx, minY, spot.z), new V3(bx, maxY, spot.z)]);
        stemLines.push([new V3(bx, minY, spot.z), new V3(bx - side * 0.32, minY, spot.z)]);
        stemLines.push([new V3(bx, maxY, spot.z), new V3(bx - side * 0.32, maxY, spot.z)]);
        stemLines.push([new V3(bx, baseY, spot.z), new V3(bx - side * 0.22, baseY, spot.z)]);
      }
    }
    const stemMesh = BABYLON.MeshBuilder.CreateLineSystem("concept-stem:" + spot.name, { lines: stemLines }, scene);
    stemMesh.isPickable = false;

    reticles.push({
      name: spot.name,
      system: spot.system,
      x: spot.x,
      z: spot.z,
      y: baseY,
      layerRank: spot.layerRank,
      minLayerRank: spot.minLayerRank,
      maxLayerRank: spot.maxLayerRank,
      fileCount: spot.fileCount,
      hitMesh,
      vecMesh,
      stemMesh,
    });
  }

  for (const dSpot of layout.data)
  {
    const baseY = Math.max(0, dSpot.layerRank) * S.layerGap + 0.06;
    expand(dSpot.x - DATA_OUTER, dSpot.x + DATA_OUTER, baseY + 0.15, dSpot.z - DATA_OUTER, dSpot.z + DATA_OUTER);

    const hitMesh = BABYLON.MeshBuilder.CreateCylinder("datum:" + dSpot.name, { diameter: 2.3, height: 0.08, tessellation: 6 }, scene);
    hitMesh.position.set(dSpot.x, baseY, dSpot.z);
    hitMesh.isPickable = true;
    hitMesh.metadata = { datum: dSpot.name };
    glow.addExcludedMesh(hitMesh);

    const vecMesh = BABYLON.MeshBuilder.CreateLineSystem("datum-hex:" + dSpot.name, {
      lines: [hexPoints(DATA_OUTER, 0.045), hexPoints(DATA_INNER, 0.045)],
    }, scene);
    vecMesh.parent = hitMesh;
    vecMesh.isPickable = false;

    const stemMesh = BABYLON.MeshBuilder.CreateLineSystem("datum-stem:" + dSpot.name, {
      lines: [
        [new V3(dSpot.x, 0.02, dSpot.z), new V3(dSpot.x, baseY, dSpot.z)],
        [new V3(dSpot.x - 0.22, 0.025, dSpot.z), new V3(dSpot.x + 0.22, 0.025, dSpot.z)],
        [new V3(dSpot.x, 0.025, dSpot.z - 0.22), new V3(dSpot.x, 0.025, dSpot.z + 0.22)],
      ],
    }, scene);
    stemMesh.isPickable = false;

    dataHexes.push({
      name: dSpot.name,
      x: dSpot.x,
      z: dSpot.z,
      y: baseY,
      layerRank: dSpot.layerRank,
      hitMesh,
      vecMesh,
      stemMesh,
    });
  }

  lastBounds = minX < Infinity ? { min: new V3(minX, 0, minZ), max: new V3(maxX, maxY, maxZ) } : null;
  paintConceptCity();
  drawLinks();
}

function opTouchesLayer(name: string, targetLayer: string): boolean
{
  if (conceptLayer(name) === targetLayer) return true;
  return conceptFiles(name).some((path) => S.FILE_LAYERS.get(path) === targetLayer);
}

function partnerOpsOfDatum(datum: string): Set<string>
{
  const set = new Set<string>();
  for (const link of lastLayout?.links ?? []) if (link.data === datum) set.add(link.op);
  return set;
}

function partnerDataOfOp(op: string): Set<string>
{
  const set = new Set<string>();
  for (const link of lastLayout?.links ?? []) if (link.op === op) set.add(link.data);
  return set;
}

function isOpLit(name: string, activeLayer: string | null, datumPartners: Set<string> | null): boolean
{
  if (activeLayer !== null && !opTouchesLayer(name, activeLayer)) return false;
  if (opened.length > 0) return wired.has(name);
  if (hoveredOp !== null) return name === hoveredOp;
  if (datumPartners !== null) return datumPartners.has(name);
  return true;
}

function isDatumLit(name: string, activeLayer: string | null, opData: Set<string> | null): boolean
{
  if (activeLayer !== null && S.CONCEPTS.data[name]?.layer !== activeLayer) return false;
  if (opened.length > 0) return false;
  if (hoveredDatum !== null) return name === hoveredDatum;
  if (opData !== null) return opData.has(name);
  return true;
}

export function paintConceptCity(): void
{
  const activeLayer = S.gaugeLayer ?? S.spotLayer;
  const datumPartners = hoveredDatum !== null ? partnerOpsOfDatum(hoveredDatum) : null;
  const opData = hoveredOp !== null ? partnerDataOfOp(hoveredOp) : null;
  const opBase = BABYLON.Color3.FromHexString(OP_COLOR);
  const dataBase = BABYLON.Color3.FromHexString(DATA_COLOR);
  const dimOpen = opened.length > 0;

  for (const dp of districtPlates)
  {
    dp.mesh.visibility = dimOpen ? 0.25 : 1;
  }
  if (districtLineMesh) districtLineMesh.visibility = dimOpen ? 0.22 : 1;

  for (const r of reticles)
  {
    const lit = isOpLit(r.name, activeLayer, datumPartners);
    const active = r.name === hoveredOp || wired.has(r.name);
    r.hitMesh.material = materialFor(OP_COLOR, active ? 0.22 : lit ? 0.11 : 0.025, active ? 0.75 : lit ? 0.35 : 0.04);
    r.vecMesh.color = opBase;
    r.vecMesh.alpha = active ? 1 : lit ? 0.88 : dimOpen ? 0.16 : 0.24;
    r.stemMesh.color = opBase;
    r.stemMesh.alpha = active ? 0.75 : lit ? 0.38 : 0.09;
  }

  for (const d of dataHexes)
  {
    const lit = isDatumLit(d.name, activeLayer, opData);
    const active = d.name === hoveredDatum;
    d.hitMesh.material = materialFor(DATA_COLOR, active ? 0.24 : lit ? 0.12 : 0.025, active ? 0.75 : lit ? 0.35 : 0.04);
    d.vecMesh.color = dataBase;
    d.vecMesh.alpha = active ? 1 : lit ? 0.88 : dimOpen ? 0.12 : 0.22;
    d.stemMesh.color = dataBase;
    d.stemMesh.alpha = active ? 0.75 : lit ? 0.36 : 0.08;
  }
}

// Chamfered 45-degree link between an operation reticle and a data hexagon, trimmed outside both rims
// and stepped cleanly between altitudes so crossing vectors stay legible.
function chamferVector(from: BABYLON.Vector3, to: BABYLON.Vector3, fromTrim: number, toTrim: number, lateral: number): BABYLON.Vector3[]
{
  const dx = to.x - from.x, dz = to.z - from.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-3) return [from.clone(), to.clone()];
  const ux = dx / dist, uz = dz / dist;
  const px = -uz * lateral, pz = ux * lateral;
  const ax = from.x + ux * Math.min(fromTrim, dist * 0.35) + px;
  const az = from.z + uz * Math.min(fromTrim, dist * 0.35) + pz;
  const bx = to.x - ux * Math.min(toTrim, dist * 0.35) + px;
  const bz = to.z - uz * Math.min(toTrim, dist * 0.35) + pz;

  const sx = bx - ax, sz = bz - az;
  const alongX = Math.abs(sx) >= Math.abs(sz);
  const cut = Math.min(1.1, Math.abs(sx) * 0.45, Math.abs(sz) * 0.45);
  const y0 = from.y + 0.045, y1 = to.y + 0.045;
  const pts: BABYLON.Vector3[] = [new V3(ax, y0, az)];
  if (cut > 0.08)
  {
    if (alongX)
    {
      pts.push(new V3(ax + Math.sign(sx) * (Math.abs(sx) - cut), y0, az));
      pts.push(new V3(bx, y0, az + Math.sign(sz) * cut));
    }
    else
    {
      pts.push(new V3(ax, y0, az + Math.sign(sz) * (Math.abs(sz) - cut)));
      pts.push(new V3(ax + Math.sign(sx) * cut, y0, bz));
    }
  }
  else
  {
    pts.push(new V3((ax + bx) / 2, y0, (az + bz) / 2));
  }
  if (Math.abs(y1 - y0) > 0.05) pts.push(new V3(bx, y0, bz));
  pts.push(new V3(bx, y1, bz));
  return pts;
}

function dashPolyline(points: readonly BABYLON.Vector3[], dash = 0.45, gap = 0.28): BABYLON.Vector3[][]
{
  const segs: BABYLON.Vector3[][] = [];
  for (let i = 1; i < points.length; i++)
  {
    const a = points[i - 1]!, b = points[i]!;
    const len = V3.Distance(a, b);
    if (len < 1e-4) continue;
    let pos = 0;
    while (pos < len)
    {
      const end = Math.min(len, pos + dash);
      segs.push([V3.Lerp(a, b, pos / len), V3.Lerp(a, b, end / len)]);
      pos += dash + gap;
    }
  }
  return segs;
}

function chevronAt(from: BABYLON.Vector3, tip: BABYLON.Vector3, size = 0.28): BABYLON.Vector3[][]
{
  const len = V3.Distance(from, tip);
  if (len < 1e-3) return [];
  const dir = tip.subtract(from).scale(1 / len);
  let side = new V3(-dir.z, 0, dir.x);
  if (side.lengthSquared() < 1e-4) side = new V3(1, 0, 0);
  side.normalize();
  const back = tip.subtract(dir.scale(size));
  return [
    [back.add(side.scale(size * 0.55)), tip.clone()],
    [back.subtract(side.scale(size * 0.55)), tip.clone()],
  ];
}

function drawLinks(): void
{
  if (linkMesh) { linkMesh.dispose(); linkMesh = null; }
  if (opened.length > 0 || !lastLayout) return;

  const opMap = new Map(reticles.map((r) => [r.name, r]));
  const dataMap = new Map(dataHexes.map((d) => [d.name, d]));
  const hasBidirectional = new Map<string, Set<string>>();
  for (const link of lastLayout.links)
  {
    const key = link.op + "\u0000" + link.data;
    const set = hasBidirectional.get(key) ?? new Set<string>();
    set.add(link.kind);
    hasBidirectional.set(key, set);
  }

  const lines: BABYLON.Vector3[][] = [];
  const colors: BABYLON.Color4[][] = [];
  const activeHover = hoveredOp !== null || hoveredDatum !== null;

  for (const link of lastLayout.links)
  {
    const op = opMap.get(link.op), datum = dataMap.get(link.data);
    if (!op || !datum) continue;
    const bi = (hasBidirectional.get(link.op + "\u0000" + link.data)?.size ?? 0) > 1;
    const offset = bi ? (link.kind === "write" ? 0.22 : -0.22) : 0;
    const opPt = new V3(op.x, op.y, op.z);
    const dataPt = new V3(datum.x, datum.y, datum.z);
    const hit = hoveredOp === link.op || hoveredDatum === link.data;

    if (link.kind === "write")
    {
      const poly = chamferVector(opPt, dataPt, RETICLE_OUTER, DATA_OUTER, offset);
      const alpha = hit ? 0.95 : activeHover ? 0.035 : 0.36;
      const col = new BABYLON.Color4(0.35, 0.82, 0.78, alpha);
      lines.push(poly);
      colors.push(poly.map(() => col));
      if (poly.length >= 2)
      {
        for (const ch of chevronAt(poly[poly.length - 2]!, poly[poly.length - 1]!))
        {
          lines.push(ch);
          colors.push([col, col]);
        }
      }
    }
    else
    {
      const poly = chamferVector(dataPt, opPt, DATA_OUTER, RETICLE_OUTER, offset);
      const alpha = hit ? 0.95 : activeHover ? 0.035 : 0.28;
      const col = new BABYLON.Color4(0.88, 0.62, 0.24, alpha);
      for (const seg of dashPolyline(poly))
      {
        lines.push(seg);
        colors.push([col, col]);
      }
    }
  }
  if (lines.length === 0) return;
  linkMesh = BABYLON.MeshBuilder.CreateLineSystem("concept:links", { lines, colors, useVertexAlpha: true }, scene);
  linkMesh.isPickable = false;
}

export function hoverConcept(name: string | null): boolean
{
  if (name === hoveredOp && (name === null || hoveredDatum === null)) return false;
  hoveredOp = name;
  if (name !== null) hoveredDatum = null;
  paintConceptCity();
  drawLinks();
  return true;
}

export function hoverDatum(name: string | null): boolean
{
  if (name === hoveredDatum && (name === null || hoveredOp === null)) return false;
  hoveredDatum = name;
  if (name !== null) hoveredOp = null;
  paintConceptCity();
  drawLinks();
  return true;
}

export function clearConceptCity(): void
{
  disposeCampusMeshes();
  lastLayout = null;
  lastBounds = null;
  clearRow();
}

export function conceptCityBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  return lastBounds;
}

export function pickConceptCube(x: number, y: number): string | null
{
  const hit = scene.pick(x, y, (mesh) => (mesh.metadata as { concept?: string } | null)?.concept !== undefined);
  const mesh = hit.pickedMesh;
  return mesh ? (mesh.metadata as { concept: string }).concept : null;
}

export function pickConceptDatum(x: number, y: number): string | null
{
  const hit = scene.pick(x, y, (mesh) => (mesh.metadata as { datum?: string } | null)?.datum !== undefined);
  const mesh = hit.pickedMesh;
  return mesh ? (mesh.metadata as { datum: string }).datum : null;
}

export function conceptCubeCenter(name: string): { x: number; y: number; z: number } | null
{
  const reticle = reticles.find((candidate) => candidate.name === name);
  return reticle ? { x: reticle.x, y: reticle.y, z: reticle.z } : null;
}

export function wireConcepts(names: Set<string>): void
{
  if (names.size === wired.size && [...names].every((name) => wired.has(name))) return;
  wired = names;
  paintConceptCity();
}

export function conceptCubeFor(path: string): { name: string; point: BABYLON.Vector3 } | null
{
  for (const name of Object.keys(S.CONCEPTS.operations))
  {
    const reticle = reticles.find((candidate) => candidate.name === name);
    if (reticle && conceptFiles(name).includes(path)) return { name, point: new V3(reticle.x, reticle.y, reticle.z) };
  }
  return null;
}

/* ------------------------------------------------- the opened runway ---- */

function clearRow(): void
{
  for (const mesh of rowMeshes) mesh.dispose();
  rowMeshes = [];
  rowMarks = [];
}

interface IStation { key: string; heading: string; files: string[]; data: string[]; cls: string; reused: string[]; first?: number }

interface IRow { name: string; spotX: number; spotZ: number; base: number; stations: IStation[]; width: number; left: number; z: number }

function layoutRows(names: readonly string[]): IRow[]
{
  const layout = lastLayout ?? buildLayout().layout;
  const spots = new Map(layout.operations.map((op) => [op.name, op]));
  const placed = new Set<string>();
  const rows: IRow[] = [];
  for (const name of names)
  {
    const operation = S.CONCEPTS.operations[name];
    const spot = spots.get(name);
    if (!operation || !spot) continue;
    const base = Math.max(0, spot.layerRank) * S.layerGap;
    const stations: IStation[] = [];
    const station = (key: string, heading: string, cls: string, paths: readonly string[], data: readonly string[] = []): void =>
    {
      const fresh = paths.filter((path) => !placed.has(path));
      for (const path of fresh) placed.add(path);
      stations.push({ key: name + ":" + key, heading, files: fresh, data: [...data], cls, reused: paths.filter((path) => !fresh.includes(path)) });
    };
    if ((operation.reads ?? []).length > 0) station("in", "Reads", "station in", [], operation.reads);
    const named = new Set<string>();
    (operation.steps ?? []).forEach((step, index) =>
    {
      const paths = [...new Set(step.files ?? [])];
      for (const path of paths) named.add(path);
      const last = stations[stations.length - 1];
      if (last?.first !== undefined && paths.every((path) => placed.has(path)))
      {
        last.heading = last.first + "\u2013" + (index + 1);
        for (const path of paths) if (!last.files.includes(path) && !last.reused.includes(path)) last.reused.push(path);
        return;
      }
      station("step" + index, String(index + 1), "station", paths);
      stations[stations.length - 1].first = index + 1;
    });
    const loose = conceptFiles(name).filter((path) => !named.has(path));
    if (loose.length > 0) station("loose", "Not in a step", "station loose", loose);
    if ((operation.writes ?? []).length > 0) station("out", "Writes", "station out", [], operation.writes);
    const width = stations.reduce((sum, item) => sum + columnsOf(item) * CELL, 0) + Math.max(0, stations.length - 1) * STATION_GAP;
    rows.push({ name, spotX: spot.x, spotZ: spot.z, base, stations, width, left: 0, z: 0 });
  }

  const front = layout.frontEdgeZ;
  [...rows].sort((a, b) => b.base - a.base || a.spotX - b.spotX).forEach((row, index) =>
  {
    row.z = front - DRAWER_GAP - SHELF_DEPTH / 2 - index * SHELF_DEPTH;
    row.left = row.spotX - row.width / 2;
  });
  return rows;
}

export function drawerCentre(name: string, names: readonly string[]): BABYLON.Vector3 | null
{
  const row = layoutRows(names).find((candidate) => candidate.name === name);
  return row ? new V3(row.left + row.width / 2, row.base, row.z) : null;
}

export function conceptRows(): IRowSpot[]
{
  clearRow();
  const rows = layoutRows(opened);
  const result: IRowSpot[] = [];
  const spotOf = new Map<string, IRowSpot>();
  const reuse: { from: BABYLON.Vector3; path: string }[] = [];
  const frameLines: BABYLON.Vector3[][] = [];
  const frameColors: BABYLON.Color4[][] = [];
  const tealC = new BABYLON.Color4(0.35, 0.82, 0.78, 0.55);
  const spineC = new BABYLON.Color4(0.35, 0.82, 0.78, 0.32);
  const tetherC = new BABYLON.Color4(0.35, 0.82, 0.78, 0.28);

  for (const row of rows)
  {
    const floor = row.base + 0.06;
    const deckW = Math.max(4, row.width + 2.4);
    const deckD = STATION_DEPTH * CELL + 2.2;
    const deckCx = row.left + row.width / 2;
    const deck = BABYLON.MeshBuilder.CreateGround("row-deck:" + row.name, { width: deckW, height: deckD }, scene);
    deck.position.set(deckCx, floor - 0.04, row.z);
    const mat = materialFor("#0c1624", 0.42, 0.14);
    mat.backFaceCulling = false;
    deck.material = mat;
    deck.isPickable = false;
    glow.addExcludedMesh(deck);
    rowMeshes.push(deck);

    const hw = deckW / 2, hd = deckD / 2, fy = floor - 0.025;
    const border = [
      new V3(deckCx - hw, fy, row.z - hd),
      new V3(deckCx + hw, fy, row.z - hd),
      new V3(deckCx + hw, fy, row.z + hd),
      new V3(deckCx - hw, fy, row.z + hd),
      new V3(deckCx - hw, fy, row.z - hd),
    ];
    frameLines.push(border);
    frameColors.push(border.map(() => tealC));

    // Faint origin ring where this concept sat on the campus, linked by a 45-degree tether to its runway.
    const originRing = circlePoints(RETICLE_OUTER, row.base + 0.04, 0, Math.PI * 2, 28)
      .map((p) => new V3(row.spotX + p.x, p.y, row.spotZ + p.z));
    frameLines.push(originRing);
    frameColors.push(originRing.map(() => tealC));

    const tether = chamferVector(
      new V3(row.spotX, row.base + 0.04, row.spotZ),
      new V3(deckCx, floor - 0.02, row.z + hd),
      RETICLE_OUTER,
      0.05,
      0,
    );
    frameLines.push(tether);
    frameColors.push(tether.map(() => tetherC));

    const spinePoints: BABYLON.Vector3[] = [];
    let left = row.left;
    row.stations.forEach((station, sIdx) =>
    {
      const columns = columnsOf(station);
      const items = [...station.data.map((data) => ({ data })), ...station.files.map((path) => ({ path }))];
      const deep = Math.min(STATION_DEPTH, Math.max(1, items.length));
      const top = row.z - (deep * CELL) / 2;
      items.forEach((item, index) =>
      {
        const x = left + (Math.floor(index / STATION_DEPTH) + 0.5) * CELL;
        const z = top + ((index % STATION_DEPTH) + 0.5) * CELL;
        if ("path" in item)
        {
          const spot = { path: item.path, x, z, y: floor, side: BOX };
          result.push(spot);
          spotOf.set(item.path, spot);
          return;
        }
        // Hollow amber hexagonal depot inside Reads / Writes stations.
        const pad = BABYLON.MeshBuilder.CreateCylinder("row-data:" + item.data, { diameter: 1.25, height: 0.1, tessellation: 6 }, scene);
        pad.position.set(x, floor + 0.05, z);
        pad.material = materialFor(DATA_COLOR, 0.22, 0.3);
        pad.isPickable = false;
        glow.addExcludedMesh(pad);
        rowMeshes.push(pad);

        const rim = BABYLON.MeshBuilder.CreateLines("row-data-rim:" + item.data, {
          points: hexPoints(0.68, floor + 0.11).map((p) => new V3(x + p.x, p.y, z + p.z)),
        }, scene);
        rim.color = BABYLON.Color3.FromHexString(DATA_COLOR);
        rim.isPickable = false;
        rowMeshes.push(rim);

        rowMarks.push({ key: "rd:" + station.key + ":" + item.data, text: item.data, pos: new V3(x, floor + 0.35, z), cls: "conceptcube data" });
      });

      const stationMidX = left + (columns * CELL) / 2;
      const centre = new V3(stationMidX, floor, top - 0.65);
      rowMarks.push({ key: "rs:" + station.key, text: station.heading, pos: centre.clone(), cls: station.cls });
      spinePoints.push(new V3(stationMidX, fy + 0.01, row.z - hd + 0.45));
      for (const path of station.reused) reuse.push({ from: centre, path });

      if (sIdx + 1 < row.stations.length)
      {
        const divX = left + columns * CELL + STATION_GAP / 2;
        frameLines.push([new V3(divX, fy, row.z - hd + 0.3), new V3(divX, fy, row.z + hd - 0.3)]);
        frameColors.push([tetherC, tetherC]);
      }
      left += columns * CELL + STATION_GAP;
    });

    if (spinePoints.length > 1)
    {
      frameLines.push(spinePoints);
      frameColors.push(spinePoints.map(() => spineC));
    }
    rowMarks.push({ key: "rn:" + row.name, text: row.name, pos: new V3(row.left, floor + 0.25, row.z + hd + 0.55), cls: "conceptcube op" });
  }

  if (frameLines.length > 0)
  {
    const frameMesh = BABYLON.MeshBuilder.CreateLineSystem("row-frames", { lines: frameLines, colors: frameColors, useVertexAlpha: true }, scene);
    frameMesh.isPickable = false;
    rowMeshes.push(frameMesh);
  }

  const reuseLines: BABYLON.Vector3[][] = [];
  for (const { from, path } of reuse)
  {
    const spot = spotOf.get(path);
    if (spot) reuseLines.push([from, new V3(spot.x, spot.y, spot.z)]);
  }
  if (reuseLines.length > 0)
  {
    const mesh = BABYLON.MeshBuilder.CreateLineSystem("row-reuse", { lines: reuseLines }, scene);
    mesh.color = new BABYLON.Color3(0.55, 0.62, 0.72);
    mesh.alpha = 0.45;
    mesh.isPickable = false;
    rowMeshes.push(mesh);
  }
  return result;
}

function columnsOf(station: IStation): number
{
  return Math.max(1, Math.ceil((station.files.length + station.data.length) / STATION_DEPTH));
}

/* --------------------------------------------------- opening a concept ---- */

let sink: { name: string; t: number } | null = null;
const SINK_TIME = 0.28, FILE_WAIT = 0.16;

function smooth(k: number): number
{
  return k * k * (3 - 2 * k);
}

export function sinkConcept(name: string): void
{
  sink = { name, t: 0 };
}

export const conceptFileWait = FILE_WAIT;

export function stepConceptOpen(seconds: number): "build" | null
{
  if (sink === null) return null;
  sink.t += seconds;
  const k = Math.min(1, sink.t / SINK_TIME);
  const s = 1 + 0.35 * smooth(k);
  const reticle = reticles.find((candidate) => candidate.name === sink!.name);
  if (reticle)
  {
    reticle.hitMesh.scaling.set(s, 1, s);
    reticle.vecMesh.alpha = Math.max(0.05, 1 - smooth(k));
  }
  if (k >= 1) { sink = null; return "build"; }
  return null;
}

/* --------------------------------------------------- closing a concept ---- */

let close: { names: string[]; t: number; phase: number } | null = null;
const RETRACT_TIME = 0.3, RISE_TIME = 0.28;

export function startConceptClose(name: string | null): boolean
{
  const names = name === null ? [...opened] : opened.filter((candidate) => candidate === name);
  if (names.length === 0 || close !== null) return false;
  close = { names, t: 0, phase: 0 };
  const kept = new Set(opened.filter((candidate) => !names.includes(candidate)).flatMap(conceptFiles));
  for (const rec of S.fileRecords.values()) if (!kept.has(rec.path)) rec.targetSize.set(0.001, 0.001, 0.001);
  return true;
}

export function stepConceptClose(seconds: number): "rebuild" | "done" | null
{
  if (close === null) return null;
  close.t += seconds;
  if (close.phase === 0)
  {
    if (close.t < RETRACT_TIME) return null;
    const names = close.names;
    rising = new Set(names);
    opened = opened.filter((candidate) => !names.includes(candidate));
    close.phase = 1;
    close.t = 0;
    return "rebuild";
  }
  const k = Math.min(1, close.t / RISE_TIME);
  const s = 1.35 - 0.35 * smooth(k);
  for (const reticle of reticles)
  {
    if (!rising.has(reticle.name)) continue;
    reticle.hitMesh.scaling.set(s, 1, s);
    reticle.vecMesh.alpha = Math.max(0.2, smooth(k));
  }
  if (k >= 1) { rising = new Set(); close = null; paintConceptCity(); return "done"; }
  return null;
}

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
  const activeLayer = S.gaugeLayer ?? S.spotLayer;
  const datumPartners = hoveredDatum !== null ? partnerOpsOfDatum(hoveredDatum) : null;
  const opData = hoveredOp !== null ? partnerDataOfOp(hoveredOp) : null;

  const labels: { key: string; text: string; pos: BABYLON.Vector3; cls: string; caption: string; priority: number; color: string; opacity: number }[] = [];

  for (const r of reticles)
  {
    const lit = isOpLit(r.name, activeLayer, datumPartners);
    const active = r.name === hoveredOp || wired.has(r.name);
    const partner = datumPartners?.has(r.name) ?? false;
    const caption = active ? [r.fileCount + (r.fileCount === 1 ? " file" : " files"), r.system].filter(Boolean).join(" · ") : "";
    labels.push({
      key: "c:" + r.name,
      text: r.name,
      pos: new V3(r.x, r.y + 0.32, r.z),
      cls: "conceptcube op",
      caption,
      priority: active ? 0 : partner ? 1 : 2,
      color: "",
      opacity: lit ? 1 : 0.25,
    });
  }

  for (const d of dataHexes)
  {
    const lit = isDatumLit(d.name, activeLayer, opData);
    const active = d.name === hoveredDatum;
    const linked = opData?.has(d.name) ?? false;
    labels.push({
      key: "d:" + d.name,
      text: d.name,
      pos: new V3(d.x, d.y + 0.28, d.z),
      cls: "conceptcube data",
      caption: active ? conceptFiles(d.name).length + " files" : "",
      priority: active ? 0 : linked ? 1 : 3,
      color: "",
      opacity: lit ? 0.95 : 0.22,
    });
  }

  if (opened.length === 0)
  {
    for (const mark of districtMarks)
    {
      labels.push({
        key: mark.key,
        text: mark.text,
        pos: mark.pos,
        cls: mark.cls,
        caption: "",
        priority: 4,
        color: mark.color ?? "",
        opacity: 0.72,
      });
    }
  }

  for (const mark of rowMarks)
  {
    labels.push({ key: mark.key, text: mark.text, pos: mark.pos, cls: mark.cls, caption: mark.caption ?? "", priority: 1, color: "", opacity: 1 });
  }
  return labels;
}
