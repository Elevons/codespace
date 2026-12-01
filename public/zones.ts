import { S, V3, scene, colorForSystem, systemLabel, materialFor, layerRank } from "./state.js";
import { zoneLayout, type IZoneSpot } from "./rules.js";

// What the zones view draws: a glass box per system, a floor outline per layer it holds.
let zones: IZoneSpot[] = [];
let shells: BABYLON.Mesh | null = null;
let outlines: BABYLON.Mesh | null = null;

// The tallest a file box grows, so a zone's roof clears its top floor's files.
const ROOF = 2.1;

// Moves every laid-out box into its system's zone, keeping its layer height, and retires the
// folder tiles so the zones are the only ground. Called by the city build when the view is on.
export function placeZones(): void
{
  const files = S.boxes.map((box) =>
  {
    const layer = S.FILE_LAYERS.get(box.path);
    return { path: box.path, system: S.FILE_SYSTEMS.get(box.path) ?? "", rank: layer === undefined ? -1 : layerRank(layer) };
  });
  zones = zoneLayout(files, S.SYSTEMS);
  const spots = new Map<string, { x: number; z: number }>();
  for (const zone of zones) for (const [path, spot] of zone.files) spots.set(path, spot);
  for (const box of S.boxes)
  {
    const spot = spots.get(box.path);
    if (spot) { box.terrace.x = spot.x; box.terrace.z = spot.z; }
  }
  for (const n of S.NODES) n.cx = undefined;
}

// Forgets the zones, for when the view goes back to folders.
export function clearZones(): void
{
  zones = [];
  drawZones();
}

function floorY(rank: number): number
{
  return Math.max(0, rank) * S.layerGap;
}

// The zone's glass from just under its lowest floor to above its highest.
function zoneSpan(zone: IZoneSpot): { low: number; high: number }
{
  return { low: floorY(zone.ranks[0]) - 0.1, high: floorY(zone.ranks[zone.ranks.length - 1]) + ROOF };
}

function rectangle(x0: number, z0: number, x1: number, z1: number, y: number): BABYLON.Vector3[]
{
  return [new V3(x0, y, z0), new V3(x1, y, z0), new V3(x1, y, z1), new V3(x0, y, z1), new V3(x0, y, z0)];
}

// Rebuilds the glass and outlines; the layer gap changes their heights, so restack calls this too.
export function drawZones(): void
{
  if (shells) { shells.dispose(); shells = null; }
  if (outlines) { outlines.dispose(); outlines = null; }
  if (zones.length === 0 || S.conceptZoom) return;
  const parts: BABYLON.Mesh[] = [];
  const lines: BABYLON.Vector3[][] = [], colors: BABYLON.Color4[][] = [];
  for (const zone of zones)
  {
    const { low, high } = zoneSpan(zone);
    const x0 = zone.x, z0 = zone.z, x1 = zone.x + zone.w, z1 = zone.z + zone.d;
    const shell = BABYLON.MeshBuilder.CreateBox("zone:" + zone.name, { width: zone.w, height: high - low, depth: zone.d }, scene);
    shell.position.set(x0 + zone.w / 2, (low + high) / 2, z0 + zone.d / 2);
    parts.push(shell);

    const hex = colorForSystem(zone.name);
    const edge = BABYLON.Color3.FromHexString(hex).toColor4(0.7);
    const floor = BABYLON.Color3.FromHexString(hex).toColor4(0.35);
    lines.push(rectangle(x0, z0, x1, z1, low), rectangle(x0, z0, x1, z1, high));
    colors.push([edge, edge, edge, edge, edge], [edge, edge, edge, edge, edge]);
    for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]])
    {
      lines.push([new V3(x, low, z), new V3(x, high, z)]);
      colors.push([edge, edge]);
    }
    // One faint floor per layer the zone holds, so its own stack reads inside the glass.
    for (const rank of zone.ranks)
    {
      lines.push(rectangle(x0 + 0.15, z0 + 0.15, x1 - 0.15, z1 - 0.15, floorY(rank) + 0.01));
      colors.push([floor, floor, floor, floor, floor]);
    }
  }
  shells = BABYLON.Mesh.MergeMeshes(parts, true, true);
  if (shells)
  {
    shells.name = "zones";
    const material = materialFor("#9fd8ff", 0.045, 0.05);
    material.backFaceCulling = false;
    shells.material = material;
    shells.isPickable = false;
  }
  outlines = BABYLON.MeshBuilder.CreateLineSystem("zone-outlines", { lines, colors, useVertexAlpha: true }, scene);
  outlines.isPickable = false;
}

// Each zone's name and file count, set on its roof, for the label pass.
export function zoneLabels(): { key: string; text: string; pos: BABYLON.Vector3; color: string }[]
{
  if (S.conceptZoom) return [];
  return zones.map((zone) => ({
    key: "z" + zone.name,
    text: systemLabel(zone.name) + " · " + zone.files.size,
    pos: new V3(zone.x + zone.w / 2, zoneSpan(zone).high + 0.3, zone.z + zone.d / 2),
    color: colorForSystem(zone.name),
  }));
}

// The zones' meshes, so the concept zoom can put them away with the rest of the ground.
export function zoneMeshes(): BABYLON.Mesh[]
{
  return [shells, outlines].filter((mesh): mesh is BABYLON.Mesh => mesh !== null);
}
