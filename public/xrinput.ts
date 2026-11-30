import { scene } from "./state.js";
import { type P3, add, mid, normalize, scale, sub, xrPoint, xrRay } from "./xrmath.js";
import { flatMaterial, ownMesh } from "./xrworld.js";

export type Press = "select" | "squeeze";

// One controller or tracked hand, read straight from WebXR each frame, so controllers and hands
// share one set of gestures: a hand's pinch is its select, as the browser reports it.
export interface Source
{
  readonly input: XRInputSource;
  readonly side: "left" | "right" | "none";
  readonly isHand: boolean;
  ray: { origin: P3; direction: P3 } | null;
  grip: { point: P3; forward: P3; up: P3 } | null;
  pinch: P3 | null;
  // What touches things: the index fingertip of a hand, or just ahead of a controller's nose.
  tip: P3 | null;
  stick: { x: number; y: number };
  tapped: Set<number>;
  dot: P3 | null;
  visuals: Visuals | null;
}

interface Visuals
{
  dot: BABYLON.Mesh;
  body: BABYLON.Mesh | null;
  joints: BABYLON.Mesh | null;
  matrices: Float32Array | null;
}

// A short buzz on a controller, so a touch is felt as well as seen.
export function buzz(source: Source): void
{
  const pad = source.input.gamepad as (Gamepad & { hapticActuators?: { pulse(value: number, ms: number): Promise<boolean> }[] }) | undefined;
  void pad?.hapticActuators?.[0]?.pulse(0.35, 25).catch(() => false);
}

export function handPoint(source: Source): P3 | null
{
  return source.pinch ?? source.grip?.point ?? source.ray?.origin ?? null;
}

const JOINT_COUNT = 25;
let materials: { dot: BABYLON.StandardMaterial; body: BABYLON.StandardMaterial; joint: BABYLON.StandardMaterial } | null = null;

function mats(): NonNullable<typeof materials>
{
  materials ??= {
    dot: flatMaterial("xr-dot", "#e6edf3", 0.95),
    body: flatMaterial("xr-controller", "#3d4450", 1),
    joint: flatMaterial("xr-joint", "#9ecbff", 0.85),
  };
  return materials;
}

function makeVisuals(isHand: boolean): Visuals
{
  const m = mats();
  const dot = ownMesh(BABYLON.MeshBuilder.CreateSphere("xr-dot", { diameter: 0.012, segments: 8 }, scene));
  dot.material = m.dot;
  let body: BABYLON.Mesh | null = null, joints: BABYLON.Mesh | null = null, matrices: Float32Array | null = null;
  if (isHand)
  {
    joints = ownMesh(BABYLON.MeshBuilder.CreateSphere("xr-joints", { diameter: 1, segments: 6 }, scene));
    joints.material = m.joint;
    matrices = new Float32Array(16 * JOINT_COUNT);
    joints.thinInstanceSetBuffer("matrix", matrices, 16, false);
    joints.alwaysSelectAsActiveMesh = true;
  }
  else
  {
    body = ownMesh(BABYLON.MeshBuilder.CreateBox("xr-controller", { width: 0.032, height: 0.022, depth: 0.1 }, scene));
    body.material = m.body;
  }
  for (const mesh of [dot, body, joints]) mesh?.setEnabled(false);
  return { dot, body, joints, matrices };
}

function disposeVisuals(v: Visuals | null): void
{
  if (!v) return;
  for (const mesh of [v.dot, v.body, v.joints]) mesh?.dispose();
}

const v3 = (p: P3): BABYLON.Vector3 => new BABYLON.Vector3(p.x, p.y, p.z);

function aim(mesh: BABYLON.Mesh, direction: P3, up: P3 = { x: 0, y: 1, z: 0 }): void
{
  const along = Math.abs(direction.y) > 0.98 && up.y === 1 ? { x: 1, y: 0, z: 0 } : up;
  mesh.rotationQuaternion = BABYLON.Quaternion.FromLookDirectionLH(v3(direction), v3(along));
}

export class Inputs
{
  readonly sources = new Map<XRInputSource, Source>();
  private session: XRSession | null = null;
  private readonly previous = new Map<XRInputSource, boolean[]>();
  private readonly listeners: [string, (event: Event) => void][];

  constructor(press: (source: Source, kind: Press) => void, release: (source: Source, kind: Press) => void)
  {
    const on = (kind: Press, down: boolean) => (event: Event): void =>
    {
      const source = this.track((event as XRInputSourceEvent).inputSource);
      if (down) press(source, kind);
      else release(source, kind);
    };
    this.listeners = [
      ["selectstart", on("select", true)], ["selectend", on("select", false)],
      ["squeezestart", on("squeeze", true)], ["squeezeend", on("squeeze", false)],
    ];
    this.lost = (source) => { release(source, "select"); release(source, "squeeze"); };
  }

  private readonly lost: (source: Source) => void;

  start(session: XRSession): void
  {
    this.session = session;
    for (const [name, fn] of this.listeners) session.addEventListener(name, fn);
  }

  stop(): void
  {
    if (this.session) for (const [name, fn] of this.listeners) this.session.removeEventListener(name, fn);
    this.session = null;
    for (const source of this.sources.values()) disposeVisuals(source.visuals);
    this.sources.clear();
    this.previous.clear();
  }

  private track(input: XRInputSource): Source
  {
    let source = this.sources.get(input);
    if (!source)
    {
      source = {
        input, side: input.handedness, isHand: !!input.hand,
        ray: null, grip: null, pinch: null, tip: null,
        stick: { x: 0, y: 0 }, tapped: new Set(), dot: null, visuals: null,
      };
      this.sources.set(input, source);
    }
    return source;
  }

  update(frame: XRFrame, space: XRReferenceSpace): void
  {
    const present = new Set<XRInputSource>();
    for (const input of this.session?.inputSources ?? [])
    {
      present.add(input);
      const source = this.track(input);
      // A controller put down for hands (or picked back up) comes back as a new input; the old one is dropped below.
      if (source.isHand !== !!input.hand) continue;
      source.visuals ??= makeVisuals(source.isHand);

      const rayPose = frame.getPose(input.targetRaySpace, space);
      source.ray = rayPose ? xrRay(rayPose.transform.matrix) : null;

      const gripPose = input.gripSpace ? frame.getPose(input.gripSpace, space) : undefined;
      if (gripPose)
      {
        const m = gripPose.transform.matrix, point = xrPoint(m);
        source.grip = { point, forward: normalize(sub(xrPoint(m, 0, 0, -1), point)), up: normalize(sub(xrPoint(m, 0, 1, 0), point)) };
      }
      else source.grip = null;

      source.pinch = null;
      let handTip: P3 | null = null;
      if (input.hand && frame.getJointPose)
      {
        const joint = (name: string): { point: P3; radius: number } | null =>
        {
          const space0 = input.hand!.get(name);
          const pose = space0 ? frame.getJointPose!(space0, space) : undefined;
          return pose ? { point: xrPoint(pose.transform.matrix), radius: pose.radius ?? 0.008 } : null;
        };
        const thumb = joint("thumb-tip"), index = joint("index-finger-tip");
        if (thumb && index) source.pinch = mid(thumb.point, index.point);
        handTip = index?.point ?? null;
        const v = source.visuals;
        if (v.matrices && v.joints)
        {
          let i = 0;
          for (const space1 of input.hand.values())
          {
            if (i >= JOINT_COUNT) break;
            const pose = frame.getJointPose(space1, space);
            const p = pose ? xrPoint(pose.transform.matrix) : { x: 0, y: -1000, z: 0 };
            const d = (pose?.radius ?? 0.008) * 1.6;
            v.matrices.set([d, 0, 0, 0, 0, d, 0, 0, 0, 0, d, 0, p.x, p.y, p.z, 1], i * 16);
            i++;
          }
          v.joints.thinInstanceCount = i;
          v.joints.thinInstanceBufferUpdated("matrix");
        }
      }

      source.tip = input.hand ? handTip : source.grip ? add(source.grip.point, scale(source.grip.forward, 0.065)) : null;

      const pad = input.gamepad;
      source.tapped.clear();
      if (pad)
      {
        const ax = pad.axes.length >= 4 ? 2 : 0;
        source.stick = { x: pad.axes[ax] ?? 0, y: pad.axes[ax + 1] ?? 0 };
        const before = this.previous.get(input) ?? [];
        const now = pad.buttons.map((b) => b.pressed);
        now.forEach((down, i) => { if (down && !before[i]) source.tapped.add(i); });
        this.previous.set(input, now);
      }
      else source.stick = { x: 0, y: 0 };
    }
    for (const [input, source] of this.sources)
    {
      if (present.has(input) && source.isHand === !!input.hand) continue;
      this.lost(source);
      disposeVisuals(source.visuals);
      this.sources.delete(input);
      this.previous.delete(input);
    }
  }

  draw(): void
  {
    for (const source of this.sources.values())
    {
      const v = source.visuals;
      if (!v) continue;
      if (source.dot)
      {
        v.dot.position.set(source.dot.x, source.dot.y, source.dot.z);
        v.dot.setEnabled(true);
      }
      else v.dot.setEnabled(false);
      if (v.body)
      {
        if (source.grip)
        {
          const g = source.grip;
          const p = add(g.point, scale(g.forward, 0.02));
          v.body.position.set(p.x, p.y, p.z);
          aim(v.body, g.forward, g.up);
          v.body.setEnabled(true);
        }
        else v.body.setEnabled(false);
      }
      v.joints?.setEnabled(source.isHand && source.pinch !== null);
    }
  }
}
