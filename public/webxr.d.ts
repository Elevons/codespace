// The slice of the WebXR Device API the VR mode reads. TypeScript's DOM library does not carry
// WebXR, so these are declared here, as babylon.d.ts declares Babylon.

interface XRSpace {}
interface XRReferenceSpace extends XRSpace {}
interface XRJointSpace extends XRSpace { readonly jointName: string }

interface XRRigidTransform
{
  readonly matrix: Float32Array;
}

interface XRPose
{
  readonly transform: XRRigidTransform;
}

interface XRJointPose extends XRPose
{
  readonly radius: number | undefined;
}

interface XRHand
{
  readonly size: number;
  get(joint: string): XRJointSpace | undefined;
  values(): IterableIterator<XRJointSpace>;
}

interface XRInputSource
{
  readonly handedness: "none" | "left" | "right";
  readonly targetRayMode: "gaze" | "tracked-pointer" | "screen" | "transient-pointer";
  readonly targetRaySpace: XRSpace;
  readonly gripSpace?: XRSpace;
  readonly hand?: XRHand;
  readonly gamepad?: Gamepad;
  readonly profiles: readonly string[];
}

interface XRFrame
{
  getPose(space: XRSpace, baseSpace: XRSpace): XRPose | undefined;
  getJointPose?(joint: XRJointSpace, baseSpace: XRSpace): XRJointPose | undefined;
  getViewerPose(baseSpace: XRReferenceSpace): XRPose | undefined;
}

interface XRInputSourceEvent extends Event
{
  readonly inputSource: XRInputSource;
}

interface XRSession extends EventTarget
{
  readonly inputSources: Iterable<XRInputSource>;
  end(): Promise<void>;
}

interface XRSystem
{
  isSessionSupported(mode: string): Promise<boolean>;
}

interface Navigator
{
  readonly xr?: XRSystem;
}
