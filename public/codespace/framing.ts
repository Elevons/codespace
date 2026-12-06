import { S, CODESPACE_ALPHA, DEFAULT_BETA } from "../core/state.js";
import { V3, camera, canvas } from "../render/scene.js";
import type { CamGoal } from "../core/types.js";
import { centerView, clearOfPanel } from "../render/meshes.js";
import { designFraming } from "../core/rules.js";
import { Box, Choice, trail } from "./designconst.js";
import { Codespace, D, phoneQuery } from "./designstate.js";
import type { ICurrentDrill } from "./drill.js";

// The world box of the open operation's projection: the operation alone, not the whole campus.
// The drill layout is already placed at the operation's spot, so its box needs no offset.
function openOperationBounds(at: Codespace, view: ICurrentDrill): { min: BABYLON.Vector3; max: BABYLON.Vector3 } | null
{
  if (trail.operation === null || D.open.openFoot === null || D.open.openFoot.name !== trail.operation) return null;
  if (!at.spots.some((one) => one.name === trail.operation)) return null;
  const box = view.box;
  return { min: new V3(box.minX, 0, box.minZ), max: new V3(box.maxX, box.height, box.maxZ) };
}

// The strip of the map a phone still shows when a sheet is open: below the top bar, above the sheet
// and the tab bar. A framed operation fits into it rather than into the whole canvas.
function phoneBand(): { top: number; bottom: number } | null
{
  if (!phoneQuery.matches) return null;
  const height = canvas.clientHeight;
  const top = (document.getElementById("topbar")?.offsetHeight ?? 38) + 8;
  const sheet = document.getElementById("design-list");
  const tabs = document.getElementById("mtabs");
  const edges = [sheet, tabs].map((one) => one !== null && one.offsetHeight > 0 ? one.getBoundingClientRect().top - 8 : height);
  const bottom = Math.min(height, ...edges);
  if (bottom - top < 120) return null;
  return { top, bottom };
}

// Fits a set of world points into a strip of the screen: it returns the aim and the distance that put
// them there, with a margin. The camera's angles are the design view's, so the picture is solved
// directly instead of measured from a scene that is still gliding to its place.
function fitStrip(points: readonly { x: number; y: number; z: number }[], top: number, bottom: number): { centre: BABYLON.Vector3; radius: number } | null
{
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (points.length === 0 || width <= 0 || height <= 0) return null;
  const fov = camera.fov, wide = width / height, flat = Math.tan(fov / 2);
  const f = new V3(-Math.cos(CODESPACE_ALPHA) * Math.sin(DEFAULT_BETA), -Math.cos(DEFAULT_BETA), -Math.sin(CODESPACE_ALPHA) * Math.sin(DEFAULT_BETA));
  const cross = (a: BABYLON.Vector3, b: BABYLON.Vector3): BABYLON.Vector3 => new V3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  const dot = (a: BABYLON.Vector3, b: BABYLON.Vector3): number => a.x * b.x + a.y * b.y + a.z * b.z;
  const across = cross(V3.Up(), f); across.normalize();
  const up = cross(f, across); up.normalize();
  const topN = 1 - (2 * top) / height, bottomN = 1 - (2 * bottom) / height;
  const seen = (centre: BABYLON.Vector3, radius: number): { minX: number; minY: number; maxX: number; maxY: number } | null =>
  {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points)
    {
      const v = new V3(p.x - centre.x, p.y - centre.y, p.z - centre.z).add(f.scale(radius));
      const depth = dot(v, f);
      if (depth <= 0.05) return null;
      const x = dot(v, across) / (depth * flat * wide), y = dot(v, up) / (depth * flat);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return { minX, minY, maxX, maxY };
  };
  let centre = new V3(points.reduce((s, p) => s + p.x, 0) / points.length, points.reduce((s, p) => s + p.y, 0) / points.length, points.reduce((s, p) => s + p.z, 0) / points.length);
  let radius = 20;
  for (let step = 0; step < 10; step++)
  {
    const rect = seen(centre, radius);
    if (!rect) { radius *= 1.5; continue; }
    const spanX = Math.max(0.001, rect.maxX - rect.minX), spanY = Math.max(0.001, rect.maxY - rect.minY);
    const grow = Math.min(1.8 / spanX, ((topN - bottomN) * 0.9) / spanY);
    radius = Math.max(6, radius / grow);
    const now = seen(centre, radius);
    if (now === null) continue;
    const shiftX = ((now.minX + now.maxX) / 2) * radius * flat * wide;
    const shiftY = -(((topN + bottomN) / 2) - (now.minY + now.maxY) / 2) * radius * flat;
    centre = centre.add(across.scale(shiftX)).add(up.scale(shiftY));
  }
  return { centre, radius };
}

// Opening an operation frames that operation's own projection, the way a chosen building is framed:
// on a phone it fits the strip above the sheet, so the sheet never covers it.
export function frameOpenOperation(view: ICurrentDrill): void
{
  if (D.view.codespace === null) return;
  const box = openOperationBounds(D.view.codespace, view);
  if (!box) return;
  const points: { x: number; y: number; z: number }[] = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) points.push({ x, y, z });
  const band = phoneBand();
  if (band !== null)
  {
    const fit = fitStrip(points, band.top, band.bottom);
    if (fit !== null) { focusTo({ target: fit.centre, radius: fit.radius, alpha: CODESPACE_ALPHA, beta: DEFAULT_BETA }); return; }
  }
  const frame = designFraming(points, camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (!frame) return;
  focusTo({ target: clearOfPanel(new V3(frame.center.x, frame.center.y, frame.center.z), frame.radius, CODESPACE_ALPHA), radius: frame.radius, alpha: CODESPACE_ALPHA, beta: DEFAULT_BETA });
}

// The design view answers a choice by going there: opening a building or a hexagon is a camera
// instruction, not the map drifting on its own, so it moves even when the Camera option is off. That
// option governs the city view, where a map moving under the reader is what it was added for.
function focusTo(goal: CamGoal): void
{
  S.camGoal = goal;
}

// Brings the chosen building or hexagon towards the middle of the canvas — on a phone into the upper
// half, since the sheet covers the lower.
export function frameChoice(choice: NonNullable<Choice>): void
{
  if (!D.view.codespace) return;
  let point: BABYLON.Vector3 | null = null;
  if (choice.kind === "op")
  {
    const spot = D.view.codespace.spots.find((candidate) => candidate.name === choice.name);
    if (spot) point = new V3(spot.goalX, spot.height / 2, spot.goalZ);
  }
  else
  {
    const datum = D.view.codespace.data.find((candidate) => candidate.name === choice.name);
    if (datum) point = new V3(datum.goalX, 0.2, datum.goalZ);
  }
  if (!point) return;
  const a = camera.alpha, b = camera.beta;
  const up = new V3(-Math.cos(a) * Math.cos(b), Math.sin(b), -Math.sin(a) * Math.cos(b));
  const lift = camera.radius * Math.tan(camera.fov / 2) * 0.5;
  focusTo({ target: point.subtract(up.scale(lift)), radius: camera.radius });
}

// The first look is centred on the middle of all the buildings, at a distance that frames every one.
export function frameCentroid(at: Codespace): void
{
  if (at.spots.length === 0) { centerView(true); return; }
  const cx = at.spots.reduce((sum, spot) => sum + spot.goalX, 0) / at.spots.length;
  const cz = at.spots.reduce((sum, spot) => sum + spot.goalZ, 0) / at.spots.length;
  const points = at.spots.flatMap((spot) => [0, spot.height].flatMap((y) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: spot.goalX + sx * Box / 2, y, z: spot.goalZ + sz * Box / 2 })))));
  for (const datum of at.data) for (const y of [0, 0.4]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) points.push({ x: datum.goalX + sx * 0.8, y, z: datum.goalZ + sz * 0.8 });
  const mirrored = points.map((p) => ({ x: 2 * cx - p.x, y: p.y, z: 2 * cz - p.z }));
  const frame = designFraming([...points, ...mirrored], camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (!frame) { centerView(true); return; }
  const radius = frame.radius * 0.95;
  const target = clearOfPanel(new V3(cx, frame.center.y, cz), radius, CODESPACE_ALPHA);
  camera.target.copyFrom(target);
  camera.radius = radius;
  S.camGoal = null;
}

export function frameSubsystem(name: string | null): void
{
  if (!D.view.codespace) return;
  const members = name === null ? [] : D.view.codespace.spots.filter((spot) => spot.subsystem === name);
  const points = members.flatMap((spot) => [0, spot.height].flatMap((y) => [-1, 1].flatMap((sx) => [-1, 1].map((sz) => ({ x: spot.goalX + sx * Box / 2, y, z: spot.goalZ + sz * Box / 2 })))));
  const frame = designFraming(points, camera.fov, canvas.clientWidth / Math.max(1, canvas.clientHeight), 6);
  if (frame) { focusTo({ target: clearOfPanel(new V3(frame.center.x, frame.center.y, frame.center.z), frame.radius, CODESPACE_ALPHA), radius: frame.radius, alpha: CODESPACE_ALPHA, beta: DEFAULT_BETA }); return; }
  centerView(false);
  if (S.camGoal) S.camGoal.alpha = CODESPACE_ALPHA;
}
