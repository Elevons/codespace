import { S, V3, scene, camera, colorForSystem, systemLabel, materialFor, glowMaterial, layerRank, filePath } from "./state.js";
import { folderColor, folderGroups, folderOf, isPlumbingFile } from "./rules.js";
import type { PlannedFile, PortDirection, WallPort } from "./types.js";
import { ZONE_GAP, calmBridges, rayBox, zoneBreaches, zoneBridges, zoneLayout, zoneMisplaced, type IZoneBreach, type IZoneBridge, type IZoneSpot } from "./rules.js";

// The zones view has two heights. The campus draws every zone as a glass block with no files,
// joined by one bridge per pair of zones that import each other. Stepping into a zone draws only
// its files, on their floors, with a stub on its wall for each zone it talks to.
let zones: IZoneSpot[] = [];
let bridges: IZoneBridge[] = [];
// Files that talk more to another zone than to their own, with the zone each leans toward.
let misplaced = new Map<string, string>();
// Imports into a zone that miss its declared ports.
let breaches: IZoneBreach[] = [];
// Inside a zone, its folders as sub-zones, packed around the zone's own centre; and the zone's
// footprint grown or shrunk to hold them. Empty on the campus.
let subZones: IZoneSpot[] = [];
let localRect: IZoneSpot | null = null;
// How far into the zone the view has drilled: each step a folder, the last the one drawn. A step
// marked exact holds only that folder's own files, for when a file was chosen from the tree.
let drill: { folder: string; exact: boolean }[] = [];
// Whether the drawn part of the zone is too crowded to show its files: it is drawn as one block per
// folder instead, and a tap on a block drills into it.
let crowded = false;
const CROWD = 40;
let hiddenPlumbing = 0;
let totalPlumbing = 0;
let hiddenPlumbingPaths = new Set<string>();
// The planned files not built yet, by path: drawn as wire ghosts where they will go.
let ghosts = new Map<string, PlannedFile>();
// Which zone each laid-out file sits in.
let zoneOf = new Map<string, string>();
let meshes: BABYLON.Mesh[] = [];
// The zone the pointer rests on, on the campus: its bridges are drawn and named, the rest hidden.
let hovered: string | null = null;
// The folder block the pointer rests on inside a crowded zone.
let hoveredSub: string | null = null;

// The tallest a file box grows, so a zone's roof clears its top floor's files.
const ROOF = 2.1;
const CLEAN = "#56d4dd", TWO_WAY = "#e3b341", UPWARD = "#ff5c5c", SHIELD = "#ffb020", PORT = "#7ee787", GHOST = "#b4c8ff";

// Lays out the zones from every laid-out box, then keeps only the boxes the current height
// draws: none on the campus, the chosen zone's inside it. Retires the folder tiles either way.
export function placeZones(): void
{
  const rankOf = new Map<string, number>();
  const files = S.boxes.map((box) =>
  {
    const layer = S.FILE_LAYERS.get(box.path);
    const rank = layer === undefined ? -1 : layerRank(layer);
    rankOf.set(box.path, rank);
    return { path: box.path, system: S.FILE_SYSTEMS.get(box.path) ?? "", rank };
  });
  // Planned files not built yet take their place in their zone too, so a ghost zone has a footprint
  // and a real zone makes room for what is coming. A zone planned from nothing is laid out after the
  // real ones, so planning never moves the zones already there.
  ghosts = new Map(S.PLANNED.filter((file) => !file.built).map((file) => [file.path, file]));
  for (const file of ghosts.values()) rankOf.set(file.path, layerRank(file.layer));
  const planned = [...ghosts.values()].map((file) => ({ path: file.path, system: file.zone, rank: layerRank(file.layer) }));
  const real = new Set(files.map((file) => file.system));
  zones = zoneLayout([...files, ...planned.filter((file) => real.has(file.system))], S.SYSTEMS);
  const fresh = zoneLayout(planned.filter((file) => !real.has(file.system)), [...S.PLANNED_ZONES.keys()]);
  if (fresh.length > 0)
  {
    const right = zones.reduce((edge, zone) => Math.max(edge, zone.x + zone.w), -Infinity);
    const left = fresh.reduce((edge, zone) => Math.min(edge, zone.x), Infinity);
    const shift = (zones.length > 0 ? right + ZONE_GAP * 2 : 0) - left;
    for (const zone of fresh)
    {
      zone.x += shift;
      for (const spot of zone.files.values()) spot.x += shift;
    }
    zones.push(...fresh);
  }
  zoneOf = new Map<string, string>();
  for (const zone of zones) for (const path of zone.files.keys()) zoneOf.set(path, zone.name);
  bridges = zoneBridges(S.FILE_EDGES, zoneOf, rankOf);
  misplaced = zoneMisplaced(S.FILE_EDGES, zoneOf);
  breaches = zoneBreaches(S.FILE_EDGES, zoneOf, S.SYSTEM_PORTS, S.LOCKED_SYSTEMS);
  if (S.localZone !== null && !zones.some((zone) => zone.name === S.localZone)) S.localZone = null;

  if (S.localZone === null) drill = [];
  // Inside a zone, a peeled floor takes away the files above it, so the floors below read clearly,
  // and only the folder drilled into is drawn.
  const peel = peelRank();
  const baseShown = (path: string) => S.localZone !== null && zoneOf.get(path) === S.localZone && underDrill(path) && (peel < 0 || (rankOf.get(path) ?? -1) <= peel);
  const allInside = S.boxes.filter((box) => baseShown(box.path));
  const chosenPath = S.selected >= 0 && S.selectedFile >= 0 ? filePath(S.selected, S.selectedFile) : null;
  const localPortFiles = S.localZone === null ? new Set<string>()
    : new Set([
      ...(S.SYSTEM_PORTS.get(S.localZone) ?? []),
      ...(S.SYSTEM_PORT_CONTRACTS.get(S.localZone) ?? []).flatMap((contract) => contract.files),
    ]);
  const breachFiles = new Set<string>();
  for (const breach of breaches) { breachFiles.add(breach.importer); breachFiles.add(breach.imported); }
  const canHidePlumbing = (path: string): boolean =>
    isPlumbingFile(path, S.FILE_TAGS.get(path)) &&
    path !== chosenPath &&
    !S.extraFiles.has(path) &&
    !(S.trace?.set.has(path) ?? false) &&
    !localPortFiles.has(path) &&
    !breachFiles.has(path);

  const nonPlumbing = allInside.filter((box) => !canHidePlumbing(box.path));
  const ghostInside = [...ghosts.keys()].filter(baseShown);
  const keepPlumbing = S.showPlumbing || (nonPlumbing.length === 0 && ghostInside.length === 0);
  const inside = keepPlumbing ? allInside : nonPlumbing;
  totalPlumbing = allInside.length - nonPlumbing.length;
  hiddenPlumbing = keepPlumbing ? 0 : totalPlumbing;
  hiddenPlumbingPaths = keepPlumbing ? new Set<string>() : new Set(allInside.filter((box) => canHidePlumbing(box.path)).map((box) => box.path));
  const insidePaths = [...inside.map((box) => box.path), ...ghostInside];
  const groups = folderGroups(insidePaths);
  crowded = insidePaths.length > CROWD && new Set(groups.values()).size > 1;
  placeSubZones(insidePaths.map((path) => ({ path, system: groups.get(path)!, rank: rankOf.get(path) ?? -1 })));
  const kept = crowded ? [] : inside;
  const spots = new Map<string, { x: number; z: number }>();
  for (const sub of subZones) for (const [path, spot] of sub.files) spots.set(path, spot);
  for (const box of kept)
  {
    const spot = spots.get(box.path)!;
    box.terrace.x = spot.x;
    box.terrace.z = spot.z;
  }
  S.boxes.length = 0;
  S.boxes.push(...kept);
  for (const n of S.NODES) n.cx = undefined;
}

// Whether a file sits in the folder drilled into (or below it, unless the step is exact).
function underDrill(path: string): boolean
{
  const step = drill[drill.length - 1];
  if (step === undefined) return true;
  const folder = folderOf(path);
  return folder === step.folder || (!step.exact && (step.folder === "" || folder.startsWith(step.folder + "/")));
}

// Packs the stepped-in zone's files into one sub-zone per folder, centred where the zone stands on the
// campus, and sizes the zone's glass to hold them. Nothing inside a zone on the campus.
function placeSubZones(files: { path: string; system: string; rank: number }[]): void
{
  const zone = zones.find((candidate) => candidate.name === S.localZone);
  if (!zone || files.length === 0) { subZones = []; localRect = null; return; }
  subZones = zoneLayout(files, [], 1.1);
  const centreX = zone.x + zone.w / 2, centreZ = zone.z + zone.d / 2;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const sub of subZones)
  {
    sub.x += centreX; sub.z += centreZ;
    for (const spot of sub.files.values()) { spot.x += centreX; spot.z += centreZ; }
    minX = Math.min(minX, sub.x); maxX = Math.max(maxX, sub.x + sub.w);
    minZ = Math.min(minZ, sub.z); maxZ = Math.max(maxZ, sub.z + sub.d);
  }
  const pad = 0.6;
  localRect = { ...zone, x: minX - pad, z: minZ - pad, w: maxX - minX + pad * 2, d: maxZ - minZ + pad * 2 };
}

// The words a sub-zone is named by: its folder, less the part every folder in the zone shares.
function subZoneNames(): Map<string, string>
{
  const parts = subZones.map((sub) => sub.name.split("/"));
  let shared = 0;
  while (parts.length > 1 && parts.every((part) => part.length > shared + 1 && part[shared] === parts[0]![shared])) shared++;
  return new Map(subZones.map((sub, index) => [sub.name, parts[index]!.slice(shared).join("/") || "(top)"]));
}

// Where the view stands inside the zone, for the roof and the panel: the zone, then the folder drilled into.
function whereLabel(): string
{
  const step = drill[drill.length - 1];
  return systemLabel(S.localZone ?? "") + (step ? " › " + (step.folder || "(top)") : "");
}

// Steps into a chosen file's zone and folder, so it is drawn. Answers whether the view moved.
export function stepToFile(path: string): boolean
{
  if (!S.zones || S.SYSTEMS.length === 0) return false;
  const zone = S.FILE_SYSTEMS.get(path) ?? "";
  if (S.localZone === zone && underDrill(path) && !crowded && S.fileRecords.has(path)) return false;
  S.localZone = zone;
  hovered = null;
  drill = [{ folder: folderOf(path), exact: true }];
  return true;
}

// Forgets the zones, for when the view goes back to folders.
export function clearZones(): void
{
  zones = [];
  bridges = [];
  subZones = [];
  localRect = null;
  ghosts = new Map();
  drill = [];
  crowded = false;
  hiddenPlumbing = 0;
  totalPlumbing = 0;
  hiddenPlumbingPaths = new Set();
  misplaced.clear();
  breaches = [];
  zoneOf.clear();
  S.localZone = null;
  drawZones();
}

function floorY(rank: number): number
{
  return Math.max(0, rank) * S.layerGap;
}

// The floor picked on the layer gauge, which peels every zone's roof off above it, or -1 for none.
function peelRank(): number
{
  return S.spotLayer === null ? -1 : layerRank(S.spotLayer);
}

// A folder's sub-zone from just over its lowest floor to the top of its highest files.
function subSpan(sub: IZoneSpot): { low: number; high: number }
{
  return { low: floorY(sub.ranks[0]) - 0.1, high: floorY(sub.ranks[sub.ranks.length - 1]) + ROOF * 0.8 };
}

// The zone's glass from just under its lowest floor to above its highest, cut down to the peeled
// floor when one is picked; a zone that starts above it lies flat, so its footprint still shows.
function zoneSpan(zone: IZoneSpot): { low: number; high: number }
{
  const low = floorY(zone.ranks[0]) - 0.1;
  const peel = peelRank();
  const top = peel < 0 ? zone.ranks[zone.ranks.length - 1] : Math.min(peel, zone.ranks[zone.ranks.length - 1]);
  if (peel >= 0 && zone.ranks[0] > peel) return { low, high: low + 0.06 };
  return { low, high: floorY(top) + ROOF };
}

function centre(zone: IZoneSpot): { x: number; z: number }
{
  return { x: zone.x + zone.w / 2, z: zone.z + zone.d / 2 };
}

// The zones this height draws: all of them on the campus, only the chosen one inside it.
function drawnZones(): IZoneSpot[]
{
  if (S.localZone === null) return zones;
  if (localRect !== null) return [localRect];
  return zones.filter((zone) => zone.name === S.localZone);
}

// How many imports between a bridge's two zones miss a declared port.
function bridgeBreaches(bridge: IZoneBridge): number
{
  return breaches.filter((breach) => (breach.from === bridge.from && breach.into === bridge.to) || (breach.from === bridge.to && breach.into === bridge.from)).length;
}

function bridgeColor(bridge: IZoneBridge): string
{
  if (bridge.upward > 0 || bridgeBreaches(bridge) > 0) return UPWARD;
  return bridge.forward > 0 && bridge.backward > 0 ? TWO_WAY : CLEAN;
}

function rectangle(x0: number, z0: number, x1: number, z1: number, y: number): BABYLON.Vector3[]
{
  return [new V3(x0, y, z0), new V3(x1, y, z0), new V3(x1, y, z1), new V3(x0, y, z1), new V3(x0, y, z0)];
}

// Where a line from the zone's middle toward a point leaves its wall, at the given height.
function wallPoint(zone: IZoneSpot, toward: { x: number; z: number }, y: number): BABYLON.Vector3
{
  const mid = centre(zone);
  const dx = toward.x - mid.x, dz = toward.z - mid.z;
  const scale = Math.min(Math.abs(dx) > 1e-6 ? zone.w / 2 / Math.abs(dx) : Infinity, Math.abs(dz) > 1e-6 ? zone.d / 2 / Math.abs(dz) : Infinity);
  return new V3(mid.x + dx * scale, y, mid.z + dz * scale);
}

// A bridge's arc from one roof to the other, rising with the distance it covers.
function arc(from: BABYLON.Vector3, to: BABYLON.Vector3): BABYLON.Vector3[]
{
  const lift = 1.2 + V3.Distance(from, to) * 0.18;
  const mid = new V3((from.x + to.x) / 2, Math.max(from.y, to.y) + lift, (from.z + to.z) / 2);
  const points: BABYLON.Vector3[] = [];
  for (let step = 0; step <= 20; step++)
  {
    const t = step / 20, u = 1 - t;
    points.push(new V3(
      u * u * from.x + 2 * u * t * mid.x + t * t * to.x,
      u * u * from.y + 2 * u * t * mid.y + t * t * to.y,
      u * u * from.z + 2 * u * t * mid.z + t * t * to.z));
  }
  return points;
}

// The bridges the campus draws: the hovered zone's own, or at rest the calm set.
function shownBridges(): IZoneBridge[]
{
  if (hovered !== null) return bridges.filter((bridge) => bridge.from === hovered || bridge.to === hovered);
  const calm = calmBridges(bridges, zones.length);
  return bridges.filter((bridge) => calm.has(bridge));
}

function arcFor(bridge: IZoneBridge): BABYLON.Vector3[]
{
  const from = zones.find((zone) => zone.name === bridge.from)!, to = zones.find((zone) => zone.name === bridge.to)!;
  const start = centre(from), end = centre(to);
  return arc(new V3(start.x, zoneSpan(from).high, start.z), new V3(end.x, zoneSpan(to).high, end.z));
}

// The zone's doorways toward one neighbour: its own files that import from it or are imported by it.
function doorways(zone: string, neighbour: string): string[]
{
  const found = new Set<string>();
  for (const [importer, imported] of S.FILE_EDGES)
  {
    if (zoneOf.get(importer) === zone && zoneOf.get(imported) === neighbour) found.add(importer);
    if (zoneOf.get(imported) === zone && zoneOf.get(importer) === neighbour) found.add(imported);
  }
  return [...found].sort();
}

// Whether a file is entered from one neighbour other than through a port.
function breachedFrom(path: string, neighbour: string): boolean
{
  return breaches.some((breach) => breach.imported === path && breach.from === neighbour);
}

// The other zones one zone talks to, each with its bridge.
function neighbours(name: string): { zone: IZoneSpot; bridge: IZoneBridge }[]
{
  const found: { zone: IZoneSpot; bridge: IZoneBridge }[] = [];
  for (const bridge of bridges)
  {
    const other = bridge.from === name ? bridge.to : bridge.to === name ? bridge.from : null;
    const zone = other === null ? undefined : zones.find((candidate) => candidate.name === other);
    if (zone) found.push({ zone, bridge });
  }
  return found;
}

// Rebuilds the glass, floors, bridges, and stubs; the layer gap changes their heights, so restack
// calls this too.
export function drawZones(): void
{
  for (const mesh of meshes) mesh.dispose();
  meshes = [];
  if (zones.length === 0 || S.conceptZoom) return;
  const campus = S.localZone === null;
  const movie = S.movie;
  const activeMovieZone = movie && movie.stations.length > 0
    ? movie.stations[Math.min(movie.stations.length - 1, Math.floor(movie.at))]?.zone ?? ""
    : "";
  const parts: BABYLON.Mesh[] = [];
  const lines: BABYLON.Vector3[][] = [], colors: BABYLON.Color4[][] = [];
  for (const zone of drawnZones())
  {
    const { low, high } = zoneSpan(zone);
    const x0 = zone.x, z0 = zone.z, x1 = zone.x + zone.w, z1 = zone.z + zone.d;
    const ghost = isGhostZone(zone);
    const movieDim = campus && movie !== null && !movie.activeZones.has(zone.name);
    const movieHot = campus && movie !== null && activeMovieZone === zone.name;
    const shell = BABYLON.MeshBuilder.CreateBox("zone:" + zone.name, { width: zone.w, height: high - low, depth: zone.d }, scene);
    shell.position.set(x0 + zone.w / 2, (low + high) / 2, z0 + zone.d / 2);
    // A zone that is only planned is a faint ghost of glass, so it never reads as built.
    const glass = movieDim ? materialFor("#18202c", 0.025, 0.02)
      : ghost ? materialFor(GHOST, 0.05, 0.2)
      : materialFor(colorForSystem(zone.name), campus ? (movieHot ? 0.26 : movie ? 0.14 : 0.22) : 0.04, campus ? (movieHot ? 0.56 : movie ? 0.28 : 0.35) : 0.05);
    glass.backFaceCulling = !campus;
    shell.material = glass;
    shell.isPickable = false;
    parts.push(shell);

    const hex = movieDim ? "#2b3749" : ghost ? GHOST : colorForSystem(zone.name);
    const edge = BABYLON.Color3.FromHexString(hex).toColor4(movieDim ? 0.14 : ghost ? 0.55 : 0.8);
    const floor = BABYLON.Color3.FromHexString(hex).toColor4(movieDim ? 0.08 : campus ? 0.5 : 0.35);
    lines.push(rectangle(x0, z0, x1, z1, low), rectangle(x0, z0, x1, z1, high));
    colors.push([edge, edge, edge, edge, edge], [edge, edge, edge, edge, edge]);
    for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]])
    {
      lines.push([new V3(x, low, z), new V3(x, high, z)]);
      colors.push([edge, edge]);
    }
    // A locked zone wears an amber shield: a second outline just outside its glass.
    if (S.LOCKED_SYSTEMS.has(zone.name) && !movieDim)
    {
      const shield = BABYLON.Color3.FromHexString(SHIELD).toColor4(0.9);
      const pad = 0.25;
      for (const y of [low, high + pad, (low + high) / 2])
      {
        lines.push(rectangle(x0 - pad, z0 - pad, x1 + pad, z1 + pad, y));
        colors.push([shield, shield, shield, shield, shield]);
      }
    }
    // A floor line for each layer the zone holds, but only once a building is stepped into: layers
    // are not drawn on the glass campus, and inside a building they stay within its own footprint.
    if (!campus)
    {
      for (const rank of zone.ranks)
      {
        lines.push(rectangle(x0 + 0.15, z0 + 0.15, x1 - 0.15, z1 - 0.15, floorY(rank) + 0.01));
        colors.push([floor, floor, floor, floor, floor]);
      }
    }
  }
  // Inside a zone, each folder is a sub-zone: a footprint on its lowest floor and a roof line, in the
  // folder's own colour, so the files read as grouped where they live on disk.
  if (!campus)
  {
    for (const sub of subZones)
    {
      const { low: blockLow, high: blockHigh } = subSpan(sub);
      const low = blockLow + 0.12, high = blockHigh;
      // A crowded zone draws each folder as a solid block to drill into, as the campus draws zones.
      if (crowded)
      {
        const block = BABYLON.MeshBuilder.CreateBox("sub:" + sub.name, { width: sub.w - 0.2, height: high - low, depth: sub.d - 0.2 }, scene);
        block.position.set(sub.x + sub.w / 2, (low + high) / 2, sub.z + sub.d / 2);
        const glass = materialFor(folderColor(sub.name + "/x"), sub.name === hoveredSub ? 0.4 : 0.22, 0.35);
        glass.backFaceCulling = false;
        block.material = glass;
        parts.push(block);
      }
      const tint = BABYLON.Color3.FromHexString(folderColor(sub.name + "/x")).toColor4(0.55);
      const x0 = sub.x + 0.1, z0 = sub.z + 0.1, x1 = sub.x + sub.w - 0.1, z1 = sub.z + sub.d - 0.1;
      lines.push(rectangle(x0, z0, x1, z1, low), rectangle(x0, z0, x1, z1, high));
      colors.push([tint, tint, tint, tint, tint], [tint, tint, tint, tint, tint]);
      for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]])
      {
        lines.push([new V3(x, low, z), new V3(x, high, z)]);
        colors.push([tint, tint]);
      }
    }
  }
  meshes.push(...parts);
  meshes.push(BABYLON.MeshBuilder.CreateLineSystem("zone-outlines", { lines, colors, useVertexAlpha: true }, scene));

  if (campus)
  {
    if (movie === null)
    {
      // One bridge per pair, thicker the more imports it carries. At rest only the upward ones and
      // the busiest few are drawn; pointing at a zone draws all of its bridges and none of the rest.
      for (const bridge of shownBridges())
      {
        const count = bridge.forward + bridge.backward;
        const tube = BABYLON.MeshBuilder.CreateTube("bridge", {
          path: arcFor(bridge),
          radius: Math.min(0.28, 0.035 + Math.sqrt(count) * 0.03), tessellation: 8,
        }, scene);
        tube.material = glowMaterial(bridgeColor(bridge));
        meshes.push(tube);
      }
      // Each planned zone's planned use of another zone is a faint ghost bridge.
      for (const [name, plan] of S.PLANNED_ZONES)
      {
        const from = zones.find((zone) => zone.name === name);
        for (const use of plan.uses)
        {
          const to = zones.find((zone) => zone.name === use);
          if (!from || !to) continue;
          const start = centre(from), end = centre(to);
          const tube = BABYLON.MeshBuilder.CreateTube("planned-bridge", {
            path: arc(new V3(start.x, zoneSpan(from).high, start.z), new V3(end.x, zoneSpan(to).high, end.z)), radius: 0.05, tessellation: 6,
          }, scene);
          tube.material = materialFor(GHOST, 0.45, 0.6);
          meshes.push(tube);
        }
      }
    }
  }
  else
  {
    // A short stub out of the wall toward each zone this one talks to, where that zone lies.
    const local = drawnZones()[0];
    const threads: BABYLON.Vector3[][] = [], threadColors: BABYLON.Color4[][] = [];
    // A busy zone has dozens of doorways; then the ordinary threads fade to a trace and only
    // breaches and ports stay bright, so the wall stays readable.
    const busy = local !== undefined && neighbours(local.name).reduce((sum, { zone }) => sum + doorways(local.name, zone.name).length, 0) > 24;
    if (local)
    {
      const y = (zoneSpan(local).low + zoneSpan(local).high) / 2;
      for (const { zone, bridge } of neighbours(local.name))
      {
        const wall = wallPoint(local, centre(zone), y);
        const out = wall.subtract(new V3(centre(local).x, y, centre(local).z)).normalize().scale(1.6);
        const tube = BABYLON.MeshBuilder.CreateTube("stub", { path: [wall, wall.add(out)], radius: 0.07, tessellation: 8 }, scene);
        tube.material = glowMaterial(bridgeColor(bridge));
        meshes.push(tube);
        // A thread from each doorway file to the port, so the wall shows which files the
        // connection really runs through.
        const color = BABYLON.Color3.FromHexString(CLEAN).toColor4(busy ? 0.1 : 0.45);
        const breached = BABYLON.Color3.FromHexString(UPWARD).toColor4(0.95);
        const ported = BABYLON.Color3.FromHexString(PORT).toColor4(0.9);
        const portFiles = new Set((S.SYSTEM_PORT_CONTRACTS.get(local.name) ?? []).flatMap((contract) => contract.files));
        for (const path of doorways(local.name, zone.name))
        {
          const rec = S.fileRecords.get(path);
          if (!rec) continue;
          const tint = breachedFrom(path, zone.name) ? breached : portFiles.has(path) ? ported : color;
          threads.push([new V3(rec.target.x, rec.target.y + rec.targetSize.y / 2, rec.target.z), wall]);
          threadColors.push([tint, tint]);
        }
      }
    }
    // A stub in ghost colour toward each zone this one plans to use and does not use yet.
    if (local)
    {
      const y = (zoneSpan(local).low + zoneSpan(local).high) / 2;
      for (const zone of plannedUses(local.name))
      {
        const wall = wallPoint(local, centre(zone), y);
        const out = wall.subtract(new V3(centre(local).x, y, centre(local).z)).normalize().scale(1.6);
        const tube = BABYLON.MeshBuilder.CreateTube("planned-stub", { path: [wall, wall.add(out)], radius: 0.05, tessellation: 6 }, scene);
        tube.material = materialFor(GHOST, 0.6, 0.6);
        meshes.push(tube);
      }
    }
    if (threads.length > 0) meshes.push(BABYLON.MeshBuilder.CreateLineSystem("doorways", { lines: threads, colors: threadColors, useVertexAlpha: true }, scene));
    // Each planned file drawn here is a wire ghost on its floor, where it will go.
    if (!crowded)
    {
      const wires: BABYLON.Vector3[][] = [], wireColors: BABYLON.Color4[][] = [];
      const tint = BABYLON.Color3.FromHexString(GHOST).toColor4(0.85);
      for (const sub of subZones)
      {
        for (const [path, spot] of sub.files)
        {
          const plan = ghosts.get(path);
          if (!plan) continue;
          for (const line of boxEdges(spot.x, floorY(layerRank(plan.layer)), spot.z, 0.36, 0.8))
          {
            wires.push(line);
            wireColors.push(line.map(() => tint));
          }
        }
      }
      if (wires.length > 0) meshes.push(BABYLON.MeshBuilder.CreateLineSystem("planned-files", { lines: wires, colors: wireColors, useVertexAlpha: true }, scene));
    }
  }
  for (const mesh of meshes) mesh.isPickable = false;
}

// Each drawn zone's name and file count on its roof, and inside a zone, each stub's neighbour.
export function zoneLabels(): { key: string; text: string; pos: BABYLON.Vector3; color: string }[]
{
  if (S.conceptZoom) return [];
  const movie = S.movie;
  const labels = drawnZones()
    .filter((zone) => S.localZone !== null || movie === null || movie.activeZones.has(zone.name))
    .map((zone) => ({
      key: "z" + zone.name,
      text: S.localZone === null
        ? (movie !== null ? systemLabel(zone.name)
          : isGhostZone(zone) ? zone.name + " · planned " + zone.files.size : systemLabel(zone.name) + " · " + (zone.files.size - plannedIn(zone)) + stressNote(zone))
        : whereLabel() + (drill.length > 0 ? "  (Esc: up)" : " · " + Math.max(0, zone.files.size - hiddenPlumbing) + (hiddenPlumbing > 0 ? " (+" + hiddenPlumbing + " plumbing hidden)" : "") + stressNote(zone) + "  (Esc: back to campus)"),
      pos: new V3(centre(zone).x, zoneSpan(zone).high + 0.3, centre(zone).z),
      color: isGhostZone(zone) ? GHOST : colorForSystem(zone.name),
    }));
  if (S.localZone === null && hovered !== null && movie === null)
  {
    for (const bridge of shownBridges())
    {
      const other = bridge.from === hovered ? bridge.to : bridge.from;
      const uses = hovered === bridge.from ? bridge.forward : bridge.backward;
      const usedBy = hovered === bridge.from ? bridge.backward : bridge.forward;
      const points = arcFor(bridge);
      labels.push({
        key: "b" + other,
        text: (uses > 0 ? "uses " + uses : "") + (uses > 0 && usedBy > 0 ? " · " : "") + (usedBy > 0 ? "used by " + usedBy : "") + (bridge.upward > 0 ? " · " + bridge.upward + " up" : "") + (bridgeBreaches(bridge) > 0 ? " · " + bridgeBreaches(bridge) + " breach" : ""),
        pos: points[Math.floor(points.length / 2)],
        color: bridgeColor(bridge),
      });
    }
  }
  const local = S.localZone === null ? undefined : drawnZones()[0];
  const portArrow = (direction: PortDirection) => direction === "out" ? "→" : direction === "both" ? "↔" : "←";
  if (local)
  {
    const y = (zoneSpan(local).low + zoneSpan(local).high) / 2;
    const namedContracts = S.SYSTEM_NAMED_PORTS.has(local.name) ? (S.SYSTEM_PORT_CONTRACTS.get(local.name) ?? []) : [];
    for (const { zone, bridge } of neighbours(local.name))
    {
      const wall = wallPoint(local, centre(zone), y);
      const out = wall.subtract(new V3(centre(local).x, y, centre(local).z)).normalize().scale(2.1);
      const uses = local.name === bridge.from ? bridge.forward : bridge.backward;
      const usedBy = local.name === bridge.from ? bridge.backward : bridge.forward;
      const doors = new Set(doorways(local.name, zone.name));
      const matched = namedContracts.filter((contract) => contract.connectsTo.includes(zone.name) || contract.files.some((file) => doors.has(file)));
      const contractText = matched.length > 0 ? " · " + matched.slice(0, 2).map((c) => portArrow(c.direction) + " " + c.name).join(", ") : "";
      labels.push({
        key: "s" + zone.name,
        text: systemLabel(zone.name) + (uses > 0 ? "  uses " + uses : "") + (usedBy > 0 ? "  used by " + usedBy : "") + contractText,
        pos: wall.add(out),
        color: bridgeColor(bridge),
      });
    }
  }
  // Inside a zone, each folder's sub-zone is named on its roof.
  if (local && (subZones.length > 1 || crowded))
  {
    const names = subZoneNames();
    for (const sub of subZones)
    {
      labels.push({
        key: "f" + sub.name,
        text: names.get(sub.name)! + "/ · " + sub.files.size,
        pos: new V3(sub.x + sub.w / 2, subSpan(sub).high + 0.2, sub.z + sub.d / 2),
        color: folderColor(sub.name + "/x"),
      });
    }
  }
  // Inside a zone, each zone it plans to use is named at the end of its ghost stub.
  if (local)
  {
    const y = (zoneSpan(local).low + zoneSpan(local).high) / 2;
    for (const zone of plannedUses(local.name))
    {
      const wall = wallPoint(local, centre(zone), y);
      const out = wall.subtract(new V3(centre(local).x, y, centre(local).z)).normalize().scale(2.1);
      labels.push({ key: "u" + zone.name, text: "will use " + systemLabel(zone.name), pos: wall.add(out), color: GHOST });
    }
  }
  // Inside a zone, a file says so above its box when it is a port, is entered around one, or leans
  // toward another zone.
  if (local && !crowded)
  {
    for (const sub of subZones)
    {
      for (const [path, spot] of sub.files)
      {
        const plan = ghosts.get(path);
        if (!plan) continue;
        labels.push({ key: "p" + path, text: "+ " + path.split("/").pop(), pos: new V3(spot.x, floorY(layerRank(plan.layer)) + 1.2, spot.z), color: GHOST });
      }
    }
    const ports = S.SYSTEM_PORTS.get(local.name);
    const namedContracts = S.SYSTEM_NAMED_PORTS.has(local.name) ? (S.SYSTEM_PORT_CONTRACTS.get(local.name) ?? []) : [];
    for (const path of local.files.keys())
    {
      const rec = S.fileRecords.get(path);
      if (!rec) continue;
      const name = path.split("/").pop()!;
      const entered = [...new Set(breaches.filter((breach) => breach.imported === path).map((breach) => systemLabel(breach.from)))];
      const contracts = namedContracts.filter((contract) => contract.files.includes(path));
      const toward = misplaced.get(path);
      let text = "", color = "";
      if (entered.length > 0) { text = name + " ⚠ entered from " + entered.join(", "); color = UPWARD; }
      else if (contracts.length > 0) { text = name + " ◆ " + contracts.map((c) => portArrow(c.direction) + " " + c.name).join(", "); color = PORT; }
      else if (ports?.has(path)) { text = name + " ◆ port"; color = PORT; }
      else if (toward !== undefined) { text = name + " → " + systemLabel(toward) + "?"; color = TWO_WAY; }
      else continue;
      labels.push({ key: "m" + path, text, pos: new V3(rec.shape.position.x, rec.shape.position.y + rec.shape.scaling.y / 2 + 0.5, rec.shape.position.z), color });
    }
  }
  return labels;
}

// A zone's stress on its roof: imports from it or into it that point up, and files that lean away.
function stressNote(zone: IZoneSpot): string
{
  const upward = bridges.reduce((sum, bridge) => sum + (bridge.from === zone.name || bridge.to === zone.name ? bridge.upward : 0), 0);
  let leaning = 0;
  for (const path of zone.files.keys()) if (misplaced.has(path)) leaning++;
  const breached = breaches.filter((breach) => breach.into === zone.name).length;
  const coming = plannedIn(zone);
  return (coming > 0 ? " · +" + coming + " planned" : "") + (S.LOCKED_SYSTEMS.has(zone.name) ? " · locked" : "") + (upward > 0 ? " · ↑" + upward : "") +
    (breached > 0 ? " · " + breached + " breach" + (breached === 1 ? "" : "es") : "") + (leaning > 0 ? " · " + leaning + " leaning" : "");
}

// The block under a screen point that a tap would step into: a zone on the campus, or a folder block
// inside a crowded zone; the nearest along the pick ray, or null.
function pickZone(x: number, y: number): IZoneSpot | null
{
  if (!S.zones || S.conceptZoom) return null;
  const candidates = S.localZone === null ? zones : crowded ? subZones : [];
  if (candidates.length === 0) return null;
  const ray = scene.createPickingRay(x, y, BABYLON.Matrix.IdentityReadOnly, camera);
  let best: IZoneSpot | null = null, bestT = Infinity;
  for (const zone of candidates)
  {
    const { low, high } = S.localZone === null ? zoneSpan(zone) : subSpan(zone);
    const t = rayBox(ray.origin, ray.direction, zone.x, zone.x + zone.w, low, high, zone.z, zone.z + zone.d);
    if (t !== null && t < bestT) { bestT = t; best = zone; }
  }
  return best;
}

// A tap on the campus steps into the zone under it; inside a crowded zone, into the folder block under
// it. Answers whether it took the tap.
export function zoneTap(x: number, y: number): boolean
{
  const block = pickZone(x, y);
  if (block === null) return false;
  if (S.localZone === null) { S.localZone = block.name; drill = []; }
  else drill.push({ folder: block.name, exact: false });
  hovered = null;
  hoveredSub = null;
  return true;
}

export function zoneAt(x: number, y: number): string | null
{
  if (!S.zones || S.conceptZoom || S.localZone !== null) return null;
  return pickZone(x, y)?.name ?? null;
}

export function stepIntoZone(name: string): boolean
{
  if (!S.zones || S.SYSTEMS.length === 0) return false;
  if (!zones.some((zone) => zone.name === name)) return false;
  S.localZone = name;
  drill = [];
  hovered = null;
  hoveredSub = null;
  return true;
}

export function zoneFileSpot(path: string): { x: number; y: number; z: number } | null
{
  const zoneName = zoneOf.get(path);
  if (zoneName !== undefined)
  {
    const spot = zones.find((candidate) => candidate.name === zoneName)?.files.get(path);
    if (spot)
    {
      const layer = S.FILE_LAYERS.get(path);
      const rank = layer === undefined ? -1 : layerRank(layer);
      return { x: spot.x, y: floorY(rank) + 0.55, z: spot.z };
    }
  }
  const rec = S.fileRecords.get(path);
  return rec ? { x: rec.terrace.x, y: rec.terrace.y, z: rec.terrace.z } : null;
}

export function fileBreaches(path: string): IZoneBreach[]
{
  return breaches.filter((breach) => breach.imported === path);
}

export function fileLeaning(path: string): string | null
{
  return misplaced.get(path) ?? null;
}

export function zoneBrief(name: string): string
{
  const zone = zones.find((candidate) => candidate.name === name);
  const files = zone ? [...zone.files.keys()].filter((path) => !ghosts.has(path)).sort()
    : [...S.FILE_SYSTEMS.entries()].filter(([, sys]) => sys === name).map(([path]) => path).sort();
  const layers = [...new Set(files.map((path) => S.FILE_LAYERS.get(path) ?? "").filter((layer) => layer !== ""))];
  const contracts = S.SYSTEM_PORT_CONTRACTS.get(name) ?? [];
  const named = S.SYSTEM_NAMED_PORTS.has(name);
  const ports = [...(S.SYSTEM_PORTS.get(name) ?? [])].sort();
  const summary = S.SYSTEM_SUMMARIES.get(name) || S.PLANNED_ZONES.get(name)?.summary || "";
  const locked = S.LOCKED_SYSTEMS.has(name);
  const portLines = named && contracts.length > 0
    ? "Ports:\n" + contracts.map((port) =>
      "- " + port.name + " (" + port.direction + "): " + port.files.join(", ") +
      (port.connectsTo.length > 0 ? " -> " + port.connectsTo.join(", ") : "") +
      (port.summary ? " — " + port.summary : "")).join("\n") + "\n"
    : ports.length > 0 ? "Ports: " + ports.join(", ") + "\n" : "";
  const talks = neighbours(name).map(({ zone: other, bridge }) =>
  {
    const uses = name === bridge.from ? bridge.forward : bridge.backward;
    const usedBy = name === bridge.from ? bridge.backward : bridge.forward;
    return systemLabel(other.name) + " (uses " + uses + ", used by " + usedBy + ")";
  });
  const zoneBreachList = breaches.filter((breach) => breach.into === name);
  return "Zone \"" + name + "\"" + (summary ? ": " + summary : "") + "\n" +
    (layers.length > 0 ? "Floors: " + layers.join(", ") + "\n" : "") +
    portLines +
    (locked ? "Its walls are locked: other zones may only import its inbound ports.\n" : "") +
    (zoneBreachList.length > 0 ? "Breaches:\n" + zoneBreachList.map((b) => "- " + b.importer + " -> " + b.imported).join("\n") + "\n" : "") +
    (talks.length > 0 ? "Talks to: " + talks.join("; ") + "\n" : "") +
    "Files (" + files.length + "):\n" + files.slice(0, 30).map((file) => "- " + file).join("\n") +
    (files.length > 30 ? "\n- ...and " + (files.length - 30) + " more" : "") + "\n";
}

// Points at the block under the pointer, redrawing when that changes: on the campus a zone's bridges
// show, inside a crowded zone the folder block brightens. Answers whether a block is under it, for the cursor.
export function zoneHover(x: number, y: number): boolean
{
  const name = pickZone(x, y)?.name ?? null;
  const campus = S.localZone === null;
  if (campus ? name !== hovered : name !== hoveredSub)
  {
    if (campus) hovered = name;
    else hoveredSub = name;
    drawZones();
  }
  return name !== null;
}

// Steps back up one folder, or out to the campus from the top of a zone. Answers whether it moved.
export function leaveZone(): boolean
{
  if (S.localZone === null) return false;
  if (drill.length > 0) { drill.pop(); return true; }
  S.localZone = null;
  return true;
}

// The space the drawn zones take, so the camera can frame a campus that has no files on it.
export function zoneBounds(): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  const drawn = drawnZones();
  if (drawn.length === 0 || S.conceptZoom) return null;
  const min = new V3(Infinity, Infinity, Infinity), max = new V3(-Infinity, -Infinity, -Infinity);
  for (const zone of drawn)
  {
    const { low, high } = zoneSpan(zone);
    min.set(Math.min(min.x, zone.x), Math.min(min.y, low), Math.min(min.z, zone.z));
    max.set(Math.max(max.x, zone.x + zone.w), Math.max(max.y, high), Math.max(max.z, zone.z + zone.d));
  }
  return { min, max };
}

// The building the view stands in, for the layer floors: its footprint and the layers it holds.
// Null on the campus, where layers are not drawn, and while the concept zoom is on.
export function localFloorScope(): { x: number; z: number; w: number; d: number; ranks: number[] } | null
{
  if (!S.zones || S.conceptZoom || S.localZone === null) return null;
  const zone = zones.find((candidate) => candidate.name === S.localZone);
  if (!zone) return null;
  const rect = localRect ?? zone;
  return { x: rect.x, z: rect.z, w: rect.w, d: rect.d, ranks: zone.ranks };
}

/** What the details panel shows for the zone stepped into. */
export interface IZoneDetails
{
  /** The system's own name, as the architecture file keys it. */
  key: string
  name: string
  where: string
  drilled: boolean
  summary: string
  color: string
  layers: string[]
  locked: boolean
  ports: string[]
  portContracts: WallPort[]
  namedPorts: boolean
  breaches: { importer: string; imported: string; from: string }[]
  planned: PlannedFile[]
  ghost: boolean
  hiddenPlumbing: number
  totalPlumbing: number
  files: { path: string; layer: string; leaning: string | null }[]
  neighbours: { name: string; color: string; uses: number; usedBy: number; upward: number; doorways: string[] }[]
}

// The zone stepped into, described for the details panel: its files top floor first, and each
// neighbour with the imports going each way. Null on the campus.
export function zoneDetails(): IZoneDetails | null
{
  const zone = S.localZone === null ? undefined : zones.find((candidate) => candidate.name === S.localZone);
  if (!zone) return null;
  const layerOf = (path: string) => S.FILE_LAYERS.get(path) ?? "";
  const files = [...zone.files.keys()].filter((path) => underDrill(path) && !ghosts.has(path) && !hiddenPlumbingPaths.has(path))
    .map((path) => ({ path, layer: layerOf(path), leaning: misplaced.get(path) ?? null }))
    .sort((a, b) => layerRank(b.layer) - layerRank(a.layer) || a.path.localeCompare(b.path));
  return {
    key: zone.name,
    name: systemLabel(zone.name),
    where: whereLabel(),
    drilled: drill.length > 0,
    summary: S.SYSTEM_SUMMARIES.get(zone.name) || S.PLANNED_ZONES.get(zone.name)?.summary || "",
    planned: S.PLANNED.filter((file) => file.zone === zone.name),
    ghost: isGhostZone(zone),
    hiddenPlumbing,
    totalPlumbing,
    color: colorForSystem(zone.name),
    layers: [...new Set(files.map((file) => file.layer))].filter((layer) => layer !== ""),
    locked: S.LOCKED_SYSTEMS.has(zone.name),
    ports: [...(S.SYSTEM_PORTS.get(zone.name) ?? [])].sort(),
    portContracts: S.SYSTEM_PORT_CONTRACTS.get(zone.name) ?? [],
    namedPorts: S.SYSTEM_NAMED_PORTS.has(zone.name),
    breaches: breaches.filter((breach) => breach.into === zone.name).map((breach) => ({ importer: breach.importer, imported: breach.imported, from: systemLabel(breach.from) })),
    files,
    neighbours: neighbours(zone.name).map(({ zone: other, bridge }) => ({
      name: systemLabel(other.name),
      color: bridgeColor(bridge),
      uses: zone.name === bridge.from ? bridge.forward : bridge.backward,
      usedBy: zone.name === bridge.from ? bridge.backward : bridge.forward,
      upward: bridge.upward,
      doorways: doorways(zone.name, other.name),
    })).sort((a, b) => (b.uses + b.usedBy) - (a.uses + a.usedBy)),
  };
}

// The zones' meshes, so the concept zoom can put them away with the rest of the ground.
export function zoneMeshes(): BABYLON.Mesh[]
{
  return meshes;
}

// The zones a zone's plan says it will use and that it does not use already.
function plannedUses(name: string): IZoneSpot[]
{
  const talking = new Set(neighbours(name).map(({ zone }) => zone.name));
  return (S.PLANNED_ZONES.get(name)?.uses ?? []).filter((use) => !talking.has(use))
    .map((use) => zones.find((zone) => zone.name === use)).filter((zone): zone is IZoneSpot => zone !== undefined);
}

// Whether a zone is only planned: none of its files exist yet.
function isGhostZone(zone: IZoneSpot): boolean
{
  for (const path of zone.files.keys()) if (!ghosts.has(path)) return false;
  return true;
}

// How many of a zone's files are planned and not built.
function plannedIn(zone: IZoneSpot): number
{
  let count = 0;
  for (const path of zone.files.keys()) if (ghosts.has(path)) count++;
  return count;
}

// The twelve edges of a box, for drawing a planned file as a wire ghost.
function boxEdges(x: number, y: number, z: number, half: number, height: number): BABYLON.Vector3[][]
{
  const x0 = x - half, x1 = x + half, z0 = z - half, z1 = z + half, y1 = y + height;
  return [
    [new V3(x0, y, z0), new V3(x1, y, z0), new V3(x1, y, z1), new V3(x0, y, z1), new V3(x0, y, z0)],
    [new V3(x0, y1, z0), new V3(x1, y1, z0), new V3(x1, y1, z1), new V3(x0, y1, z1), new V3(x0, y1, z0)],
    [new V3(x0, y, z0), new V3(x0, y1, z0)], [new V3(x1, y, z0), new V3(x1, y1, z0)],
    [new V3(x1, y, z1), new V3(x1, y1, z1)], [new V3(x0, y, z1), new V3(x0, y1, z1)],
  ];
}
