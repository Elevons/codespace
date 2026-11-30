// Plain-number geometry for the VR mode, kept free of Babylon so the tests can run it.
// Coordinates are Babylon's left-handed world (x right, y up, z forward) unless a name says RH.

export interface P3 { x: number; y: number; z: number }

export const add = (a: P3, b: P3): P3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: P3, b: P3): P3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: P3, k: number): P3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const dot = (a: P3, b: P3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: P3, b: P3): P3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
export const length = (a: P3): number => Math.sqrt(dot(a, a));
export const mid = (a: P3, b: P3): P3 => scale(add(a, b), 0.5);
export function normalize(a: P3): P3
{
  const l = length(a);
  return l > 1e-9 ? scale(a, 1 / l) : { x: 0, y: 0, z: 0 };
}

// A point given in a WebXR pose's own space, carried into Babylon's world. WebXR is right-handed and
// Babylon left-handed, so the transformed point's z is flipped, as Babylon does for the camera.
export function xrPoint(matrix: ArrayLike<number>, x = 0, y = 0, z = 0): P3
{
  const m = matrix;
  return {
    x: m[0] * x + m[4] * y + m[8] * z + m[12],
    y: m[1] * x + m[5] * y + m[9] * z + m[13],
    z: -(m[2] * x + m[6] * y + m[10] * z + m[14]),
  };
}

// A pose's pointing ray: WebXR points along its own -z.
export function xrRay(matrix: ArrayLike<number>): { origin: P3; direction: P3 }
{
  const origin = xrPoint(matrix);
  return { origin, direction: normalize(sub(xrPoint(matrix, 0, 0, -1), origin)) };
}

// Turning a vector about world up by `angle`, the same way Babylon's RotationAxis(Up, angle) turns it.
export function rotateY(v: P3, angle: number): P3
{
  const c = Math.cos(angle), s = Math.sin(angle);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

// The heading of a vector in the ground plane, measured so rotateY(v, a) adds a to it.
export const heading = (v: P3): number => Math.atan2(v.x, v.z);

// Which way a palm faces, from its wrist and the knuckles of the index and little fingers, all given
// in Babylon's world. The knuckles' order around the palm flips between the hands.
export function palmNormal(wrist: P3, index: P3, pinky: P3, hand: "left" | "right"): P3
{
  const a = sub(index, wrist), b = sub(pinky, wrist);
  // Worked in WebXR's right-handed frame (flip z in, flip z back out), where the left palm's normal is
  // pinky × index and the right palm's is index × pinky.
  const ra = { x: a.x, y: a.y, z: -a.z }, rb = { x: b.x, y: b.y, z: -b.z };
  const n = normalize(hand === "left" ? cross(rb, ra) : cross(ra, rb));
  return { x: n.x, y: n.y, z: -n.z };
}

// Where the model stands: its origin, its turn about world up, and its uniform size.
export interface Placement { position: P3; yaw: number; scale: number }

// One hand dragging the model: it follows the hand's move since the grab began.
export function dragOne(start: Placement, from: P3, to: P3): Placement
{
  return { position: add(start.position, sub(to, from)), yaw: start.yaw, scale: start.scale };
}

// Two hands holding the model: the midpoint carries it, the spread sizes it, and the turn of the line
// between the hands about world up turns it, so the points under the hands stay under them.
export function dragTwo(start: Placement, fromA: P3, fromB: P3, toA: P3, toB: P3, minScale: number, maxScale: number): Placement
{
  const spanFrom = Math.hypot(fromB.x - fromA.x, fromB.z - fromA.z, (fromB.y - fromA.y));
  const spanTo = Math.hypot(toB.x - toA.x, toB.z - toA.z, (toB.y - toA.y));
  let factor = spanFrom > 1e-4 ? spanTo / spanFrom : 1;
  const scaleTo = Math.min(maxScale, Math.max(minScale, start.scale * factor));
  factor = scaleTo / start.scale;
  const turn = heading(sub(toB, toA)) - heading(sub(fromB, fromA));
  const pivotFrom = mid(fromA, fromB), pivotTo = mid(toA, toB);
  const offset = rotateY(scale(sub(start.position, pivotFrom), factor), turn);
  return { position: add(pivotTo, offset), yaw: start.yaw + turn, scale: scaleTo };
}

// Sizing (and turning) the model about a fixed world point.
export function aboutPoint(start: Placement, pivot: P3, factor: number, turn: number, minScale: number, maxScale: number): Placement
{
  const scaleTo = Math.min(maxScale, Math.max(minScale, start.scale * factor));
  const k = scaleTo / start.scale;
  return { position: add(pivot, rotateY(scale(sub(start.position, pivot), k), turn)), yaw: start.yaw + turn, scale: scaleTo };
}

// A flat panel in the world: its centre, its unit right, up, and forward (away from the viewer), and its
// size in metres.
export interface PanelFrame { centre: P3; right: P3; up: P3; forward: P3; width: number; height: number }

// A panel at `centre` turned to face `eye`, kept upright against `up`.
export function facing(centre: P3, eye: P3, up: P3, width: number, height: number): PanelFrame
{
  const forward = normalize(sub(centre, eye));
  let right = cross(up, forward);
  if (length(right) < 1e-6) right = { x: 1, y: 0, z: 0 };
  right = normalize(right);
  return { centre, right, up: normalize(cross(forward, right)), forward, width, height };
}

// Where a ray meets a panel, as a fraction across (0 left) and down (0 top), and how far along the ray;
// null when it misses or comes from behind.
export function rayPanel(origin: P3, direction: P3, panel: PanelFrame): { u: number; v: number; t: number } | null
{
  const facingDot = dot(direction, panel.forward);
  if (facingDot <= 1e-6) return null;
  const t = dot(sub(panel.centre, origin), panel.forward) / facingDot;
  if (t <= 0) return null;
  const hit = sub(add(origin, scale(direction, t)), panel.centre);
  const u = dot(hit, panel.right) / panel.width + 0.5, v = 0.5 - dot(hit, panel.up) / panel.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return { u, v, t };
}

// A fingertip near a panel: its place on the face (0 to 1 across and down) and how far it sits in
// front of it (positive in front, where the viewer is), or null when off the panel's edges.
export function touchPanel(point: P3, panel: PanelFrame): { u: number; v: number; depth: number } | null
{
  const local = sub(point, panel.centre);
  const u = dot(local, panel.right) / panel.width + 0.5, v = 0.5 - dot(local, panel.up) / panel.height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return { u, v, depth: -dot(local, panel.forward) };
}
