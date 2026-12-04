import { scene } from "../core/state.js";
import { QuietHex } from "../core/tags.js";

// A batch's shared look: white copies tinted per slot, with a quiet glow and the one alpha.
export function batchOf(mesh: BABYLON.Mesh, emissive: number, alpha: number): Batch
{
  const material = new BABYLON.StandardMaterial(mesh.name, scene);
  material.diffuseColor = BABYLON.Color3.White();
  material.emissiveColor = new BABYLON.Color3(emissive, emissive, emissive);
  material.specularColor = new BABYLON.Color3(0.06, 0.06, 0.06);
  material.alpha = alpha;
  mesh.material = material;
  return new Batch(mesh);
}

// Parsed colours, kept: a repaint touches every file, and parsing hex each time adds up.
const parsedColors = new Map<string, BABYLON.Color3>();
export function colorOf(hex: string): BABYLON.Color3
{
  let color = parsedColors.get(hex);
  if (!color) { color = BABYLON.Color3.FromHexString(hex); parsedColors.set(hex, color); }
  return color;
}

/**
 * Many copies of one shape drawn in a single call: a Babylon mesh with thin instances, one
 * slot per copy, each slot with its own spot, size, and colour. A thousand file boxes cost one
 * draw this way instead of a thousand. A slot is hidden by giving it no size.
 */
// The colour a copy wears until it is given one of its own: the quiet grey a file box takes when it is
// stepped back, so a copy that slips past the highlight pass reads as part of the map, never as a print
// of the batch's plain white box.
const Quiet = { r: parseInt(QuietHex.slice(1, 3), 16) / 255, g: parseInt(QuietHex.slice(3, 5), 16) / 255, b: parseInt(QuietHex.slice(5, 7), 16) / 255 };

export class Batch
{
  private readonly mesh: BABYLON.Mesh;
  private matrices = new Float32Array(0);
  private colors = new Float32Array(0);
  private painted = new Uint8Array(0);
  private count = 0;
  private matricesDirty = false;
  private colorsDirty = false;

  constructor(mesh: BABYLON.Mesh)
  {
    this.mesh = mesh;
    mesh.isPickable = false;
    // The copies move every frame while they glide, so skip culling and bounds upkeep entirely.
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    // One hidden copy from the start, so the bare prototype is never drawn before the first resize.
    this.resize(0);
  }

  // Makes room for exactly `count` slots, every one hidden until it is placed. A slot never given a
  // colour of its own wears the quiet grey instead of the batch's plain white, and colours already
  // chosen survive the resizing, so no copy can ever draw as the raw prototype. With no slots at all
  // one hidden copy is kept, so the mesh itself is not drawn either.
  resize(count: number): void
  {
    if (count === this.count && this.matrices.length > 0) return;
    const wasColors = this.colors, wasPainted = this.painted;
    this.count = count;
    const slots = Math.max(1, count);
    this.matrices = new Float32Array(slots * 16);
    this.colors = new Float32Array(slots * 4);
    for (let i = 0; i < this.colors.length; i += 4)
    {
      this.colors[i] = Quiet.r; this.colors[i + 1] = Quiet.g; this.colors[i + 2] = Quiet.b; this.colors[i + 3] = 1;
    }
    this.painted = new Uint8Array(slots);
    this.colors.set(wasColors.subarray(0, Math.min(wasColors.length, this.colors.length)));
    this.painted.set(wasPainted.subarray(0, Math.min(wasPainted.length, this.painted.length)));
    this.mesh.thinInstanceSetBuffer("matrix", this.matrices, 16, false);
    this.mesh.thinInstanceSetBuffer("color", this.colors, 4, false);
    this.mesh.thinInstanceCount = slots;
    this.matricesDirty = this.colorsDirty = false;
  }

  // Puts one slot at a spot and size; a slot with no size is not drawn.
  place(slot: number, x: number, y: number, z: number, sx: number, sy: number, sz: number): void
  {
    // A copy that reaches the screen without a colour of its own wears the quiet grey, so it can
    // never appear as the batch's plain white prototype.
    if (slot < this.painted.length && this.painted[slot] === 0) this.paint(slot, Quiet.r, Quiet.g, Quiet.b);
    const m = this.matrices, o = slot * 16;
    m[o] = sx; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = sy; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = sz; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    this.matricesDirty = true;
  }

  hide(slot: number): void
  {
    this.matrices.fill(0, slot * 16, slot * 16 + 16);
    this.matricesDirty = true;
  }

  paint(slot: number, r: number, g: number, b: number): void
  {
    if (slot >= this.painted.length) return;
    this.painted[slot] = 1;
    // No copy is ever drawn in the batch's plain white prototype colour. The colour buffer starts white
    // and a copy painted before its colour was worked out would show as a solid white box — the map's
    // palettes never use white, so a white here is always that forgotten copy and takes the quiet grey.
    const blank = r > 0.98 && g > 0.98 && b > 0.98;
    const c = this.colors, o = slot * 4;
    c[o] = blank ? Quiet.r : r; c[o + 1] = blank ? Quiet.g : g; c[o + 2] = blank ? Quiet.b : b; c[o + 3] = 1;
    this.colorsDirty = true;
  }

  // Sends what changed this frame to the GPU, once.
  flush(): void
  {
    if (this.count === 0) return;
    if (this.matricesDirty) this.mesh.thinInstanceBufferUpdated("matrix");
    if (this.colorsDirty) this.mesh.thinInstanceBufferUpdated("color");
    this.matricesDirty = this.colorsDirty = false;
  }
}

/**
 * Two batches of one shape, a bright one and a faded one, sharing a slot per file: a file is
 * placed in whichever it fits and hidden in the other, so drawing the whole map costs two draws
 * and choosing a file costs no extra one.
 */
export class PairedBatch
{
  private readonly bright: Batch;
  private readonly faint: Batch;

  constructor(bright: Batch, faint: Batch)
  {
    this.bright = bright;
    this.faint = faint;
  }

  /** Makes room for exactly `count` slots in both batches. */
  resize(count: number): void
  {
    this.bright.resize(count);
    this.faint.resize(count);
  }

  /** Hides one slot in both batches. */
  hide(slot: number): void
  {
    this.bright.hide(slot);
    this.faint.hide(slot);
  }

  /** Places a slot in the bright or faded batch, and hides it in the other. */
  place(slot: number, lit: boolean, x: number, y: number, z: number, sx: number, sy: number, sz: number): void
  {
    const into = lit ? this.bright : this.faint;
    (lit ? this.faint : this.bright).hide(slot);
    into.place(slot, x, y, z, sx, sy, sz);
  }

  /** Tints one slot in both batches, so it keeps its colour whichever one draws it. */
  paint(slot: number, color: BABYLON.Color3): void
  {
    this.bright.paint(slot, color.r, color.g, color.b);
    this.faint.paint(slot, color.r, color.g, color.b);
  }

  /** Sends what changed this frame to the GPU, once per batch. */
  flush(): void
  {
    this.bright.flush();
    this.faint.flush();
  }
}
