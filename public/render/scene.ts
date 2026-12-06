import { STACK_SCALE } from "../core/blocks.js";
import { Emit } from "../core/events.js";
import { DEFAULT_ALPHA, DEFAULT_BETA, S, IsDesign, IsPhone } from "../core/state.js";
import { PulseGreenHex, QuietHex } from "../core/tags.js";
import type { ICamGoal, IFileRecord, IGraphNode } from "../core/types.js";

export const V3 = BABYLON.Vector3;

export const canvas = document.getElementById("scene") as HTMLCanvasElement;
export const labelLayer = document.getElementById("labels") as HTMLElement;
export const loadingNote = document.getElementById("loading") as HTMLElement;

export const engine = new BABYLON.Engine(canvas, true, { antialias: true, stencil: true }, true);
export const scene = new BABYLON.Scene(engine);

// A software rasteriser (a headless preview, a VM) cannot afford the frame's full pixel work.
// There, the page renders a little smaller and starts with bloom off; a real GPU keeps both.
const softwareRenderer = (() =>
{
  const gl = (engine as unknown as { _gl?: WebGLRenderingContext })._gl;
  if (!gl)
  {
    return false;
  }
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  const rendererName = String((debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? "");
  return /swiftshader|llvmpipe|software|basic render|mesa offscreen/i.test(rendererName);
})();
if (softwareRenderer)
{
  engine.setHardwareScalingLevel(1.5);
}
// A phone's screen can be three device pixels to each CSS pixel; past two, the extra pixels cost
// frame time and battery without making the map any easier to read.
else if (window.devicePixelRatio > 2)
{
  engine.setHardwareScalingLevel(1 / 2);
}

const BACKGROUND = BABYLON.Color3.FromHexString("#070b14");
scene.clearColor = BACKGROUND.toColor4(1);
scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
scene.fogColor = BABYLON.Color3.FromHexString("#0e3350");
scene.fogDensity = 0.007;

// Quiet bloom, so what matters (the chosen file, a traced route, a layer break) lights up
// against a matte city instead of every box glowing alike.
export const glow = new BABYLON.GlowLayer("glow", scene, {
  mainTextureFixedSize: 256,
  blurKernelSize: 16,
  blurTextureSizeRatio: 0.5,
  mainTextureSamples: 1,
});
glow.intensity = 0.55;
if (softwareRenderer)
{
  glow.isEnabled = false;
}

export const camera = new BABYLON.ArcRotateCamera("camera", DEFAULT_ALPHA, DEFAULT_BETA, 46, V3.Zero(), scene);
camera.attachControl(canvas, true);
camera.minZ = 0.1;
camera.maxZ = 2000;
camera.lowerRadiusLimit = 2;
camera.upperRadiusLimit = 600;
camera.lowerBetaLimit = 0.02;
camera.upperBetaLimit = Math.PI - 0.02;
camera.wheelDeltaPercentage = 0.02;

// Keep the wheel on the canvas so a framing board does not scroll the outer page while zooming.
canvas.addEventListener("wheel", (event) => event.preventDefault(), { passive: false });
camera.pinchDeltaPercentage = 0.004;
camera.panningSensibility = 80;
camera.inertia = 0.82;

const sky = new BABYLON.HemisphericLight("sky", new V3(0.35, 1, 0.2), scene);
sky.intensity = 0.95;
sky.groundColor = new BABYLON.Color3(0.22, 0.25, 0.3);

const materials = new Map<string, BABYLON.StandardMaterial>();

// The quiet grey a box wears when its entry gives it no colour at all.
export function MaterialFor(hex: string, alpha: number, emissive: number): BABYLON.StandardMaterial
{
  const key = hex + "|" + alpha.toFixed(2) + "|" + emissive.toFixed(2);
  let material = materials.get(key);
  if (material !== undefined)
  {
    return material;
  }
  const color = BABYLON.Color3.FromHexString(hex === "" ? QuietHex : hex);
  material = new BABYLON.StandardMaterial("m" + materials.size, scene);
  material.diffuseColor = color;
  material.emissiveColor = color.scale(emissive);
  material.specularColor = new BABYLON.Color3(0.06, 0.06, 0.06);
  material.alpha = alpha;
  materials.set(key, material);
  return material;
}

// The green ring a live edit draws, on the city's floor and on the campus building alike.
export function PulseMaterial(name: string): BABYLON.StandardMaterial
{
  const material = new BABYLON.StandardMaterial(name, scene);
  material.disableLighting = true;
  material.emissiveColor = BABYLON.Color3.FromHexString(PulseGreenHex);
  material.alpha = 0.9;
  return material;
}

// A flat surface: one colour, no diffuse shading, and see-through from both sides. The campus floor,
// walls, and tiles wear it.
export function FlatMaterial(scene: BABYLON.Scene, name: string, color: BABYLON.Color3, alpha: number, disableLighting = false): BABYLON.StandardMaterial
{
  const material = new BABYLON.StandardMaterial(name, scene);
  material.diffuseColor = BABYLON.Color3.Black();
  material.emissiveColor = color;
  material.specularColor = BABYLON.Color3.Black();
  material.disableLighting = disableLighting;
  material.alpha = alpha;
  material.backFaceCulling = false;
  return material;
}

// A flat-coloured material that ignores the light, for edges and arrowheads.
export function GlowMaterial(hex: string): BABYLON.StandardMaterial
{
  const key = "glow|" + hex;
  let material = materials.get(key);
  if (material !== undefined)
  {
    return material;
  }
  material = new BABYLON.StandardMaterial(key, scene);
  material.disableLighting = true;
  material.emissiveColor = BABYLON.Color3.FromHexString(hex);
  materials.set(key, material);
  return material;
}

// Moves the camera to follow a choice, unless the person has turned that off.
function GlideTo(goal: ICamGoal): void
{
  if (S.followCamera)
  {
    S.camGoal = goal;
  }
}

// Glides the camera to one file, close enough to read it and the block stack it opens into.
export function FrameFile(record: IFileRecord): void
{
  S.autoSpin = false;
  Emit("codespace:spin", false);
  if (IsDesign())
  {
    const radius = Math.min(camera.radius, 9);
    // On a phone the sheet covers the lower half, so aim below the dot to lift it into the upper half.
    const lift = IsPhone() ? radius * Math.tan(camera.fov / 2) * 0.5 : 0;
    const alpha = camera.alpha, beta = camera.beta;
    const upVector = new V3(-Math.cos(alpha) * Math.cos(beta), Math.sin(beta), -Math.sin(alpha) * Math.cos(beta));
    GlideTo({ target: record.target.subtract(upVector.scale(lift)), radius });
    return;
  }
  const height = record.targetSize.y;
  const stack = height * STACK_SCALE;
  GlideTo({
    target: new V3(record.target.x, record.target.y + height * (STACK_SCALE - 1) / 2, record.target.z),
    radius: Math.max(3, stack * 1.8),
  });
}

export function FrameBlock(record: IFileRecord): boolean
{
  const anchors = S.floorAnchors;
  if (IsDesign() || anchors === null || anchors.path !== record.path || anchors.chosenBox === null)
  {
    return false;
  }
  S.autoSpin = false;
  Emit("codespace:spin", false);
  const { center, size } = anchors.chosenBox;
  GlideTo({ target: center.clone(), radius: Math.max(2.5, Math.min(12, Math.max(size.y, size.x) * 6)) });
  return true;
}

// Glides the camera to one folder, close enough that its files read.
export function FrameFolder(folderNode: IGraphNode, currentRadius: number): void
{
  if (folderNode.cx === undefined || IsDesign())
  {
    return;
  }
  const reach = Math.max(folderNode.tileW ?? 8, folderNode.tileD ?? 8);
  S.autoSpin = false;
  Emit("codespace:spin", false);
  GlideTo({ target: new V3(folderNode.cx, folderNode.topY!, folderNode.cz!), radius: Math.max(8, Math.min(currentRadius, reach * 0.9 + 6)) });
}
