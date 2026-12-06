import { scene, glow } from "../render/scene.js";
import { registerPulseHost } from "../render/meshes.js";
import { D, Spot } from "./designstate.js";

// How much of a live edit's pulse is left on an operation's building, 0 when none is running.
export function pulseShare(name: string, now: number): number
{
  let left = 0;
  for (const one of opPulses)
  {
    if (one.spot.name !== name) continue;
    const age = one.start < 0 ? 0 : Math.max(0, now - one.start);
    left = Math.max(left, 1 - age / OpPulseLife);
  }
  return left;
}

// A live edit draws its ring on the owning operation in the design view: a green ring rises from the
// building while the building's own fill warms to the edit's colour and settles back, which placeCampus
// reads from the pulse. The city's own ring, on the folder's floor, is left to meshes.ts.
interface OpPulse { spot: Spot; ring: BABYLON.Mesh; material: BABYLON.StandardMaterial; start: number }
const opPulses: OpPulse[] = [];
let pendingPulses: string[] = [];
export const OpPulseGreen = BABYLON.Color3.FromHexString("#3fb950");
const OpPulseLife = 2.5;

// A live edit also moves a line count, which is part of the campus key, so the campus often rebuilds in
// the same breath as the pulse. The path is therefore held, and taken up on whatever campus stands next,
// rather than tied to the buildings that are about to be replaced.
function pulseOperation(path: string): void
{
  pendingPulses.push(path);
}

function startOpPulse(path: string): void
{
  // The pulse host is only called while the campus is drawn; a build may still be pending.
  if (D.view.codespace === null) return;
  const spot = D.view.codespace.owner.get(path);
  if (spot === undefined) return;
  // The open operation's own building has sunk away; its slabs stand in for it, so leave it be.
  if (spot.sink > 0.5) return;
  const ring = BABYLON.MeshBuilder.CreateTorus("op-pulse:" + path, { diameter: 1, thickness: 0.03, tessellation: 32 }, scene);
  ring.isPickable = false;
  glow.addExcludedMesh(ring);
  const material = new BABYLON.StandardMaterial("op-pulse", scene);
  material.disableLighting = true;
  material.emissiveColor = OpPulseGreen;
  material.alpha = 0.9;
  ring.material = material;
  opPulses.push({ spot, ring, material, start: -1 });
}

export function clearOpPulses(): void
{
  for (const pulse of opPulses) pulse.ring.dispose();
  opPulses.length = 0;
}

// Leaving the design view abandons a pulse that was never drawn.
export function dropPendingPulses(): void
{
  pendingPulses = [];
}

export function updateOpPulses(now: number): void
{
  if (pendingPulses.length > 0)
  {
    for (const path of pendingPulses) startOpPulse(path);
    pendingPulses = [];
  }
  for (let i = opPulses.length - 1; i >= 0; i--)
  {
    const pulse = opPulses[i];
    if (pulse.start < 0) pulse.start = now;
    const age = now - pulse.start;
    if (age > OpPulseLife)
    {
      pulse.ring.dispose();
      opPulses.splice(i, 1);
      continue;
    }
    const t = age / OpPulseLife;
    const tall = pulse.spot.height * (1 - pulse.spot.sink);
    pulse.ring.position.set(pulse.spot.x, 0.06 + tall, pulse.spot.z);
    const scale = 1.4 + t * 3.2;
    pulse.ring.scaling.set(scale, 1, scale);
    pulse.material.alpha = 0.9 * (1 - t);
  }
}

// The campus starts a pulse through this host. It registers at boot, not at import, so a bare
// side-effect import never decides when the pulses are ready.
export function registerPulses(): void
{
  registerPulseHost({ pulse: pulseOperation });
}
