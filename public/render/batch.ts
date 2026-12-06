import { scene } from "./scene.js";
import { QuietHex } from "../core/tags.js";

// What a batch needs to know about the thing it draws. A city batch keeps the defaults: a copy with no
// colour of its own must never show as the plain white prototype, and nothing ever picks it. A campus
// batch is the other way about: white is a colour it uses, and a tap has to find the copy it lands on.
interface IBatchOptions
{
  // White is a colour of its own: a copy at rest wears it over its own baked vertex colours.
  plain?: boolean;
  // Keep the batch's bounding box around its copies, which thin-instance picking tests, and let the
  // copies be picked.
  pickable?: boolean;
}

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

// The colour a copy wears until it is given one of its own: the quiet grey a file box takes when it is
// stepped back, so a copy that slips past the highlight pass reads as part of the map, never as a print
// of the batch's plain white box.
const QuietColor = colorOf(QuietHex);
const Quiet = { r: QuietColor.r, g: QuietColor.g, b: QuietColor.b };

export class Batch
{
  private readonly mesh: BABYLON.Mesh;
  private readonly plain: boolean;
  private readonly bounds: boolean;
  private matrices = new Float32Array(0);
  private colors = new Float32Array(0);
  private painted = new Uint8Array(0);
  private count = 0;
  private matricesDirty = false;
  private colorsDirty = false;

  constructor(mesh: BABYLON.Mesh, options: IBatchOptions = {})
  {
    this.mesh = mesh;
    this.plain = options.plain === true;
    this.bounds = options.pickable === true;
    mesh.isPickable = this.bounds;
    if (this.bounds) mesh.thinInstanceEnablePicking = true;
    // The copies move every frame while they glide, so skip culling entirely; a batch a tap has to
    // find keeps its bounds in step with its copies instead, which picking tests.
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = !this.bounds;
    // One hidden copy from the start, so the bare prototype is never drawn before the first resize.
    this.resize(0);
  }

  // Puts the batch's bounding box back around where its copies now stand, so a thin-instance tap
  // finds them; a batch nothing picks skips it, as its bounds are never asked for.
  refreshBounds(): void
  {
    if (this.bounds) this.mesh.thinInstanceRefreshBoundingInfo();
  }

  // Makes room for exactly `count` slots, every one hidden until it is placed. A slot never given a
  // colour of its own wears the batch's resting colour rather than the raw prototype's, and colours
  // already chosen survive the resizing. With no slots at all one hidden copy is kept, so the mesh
  // itself is not drawn either.
  resize(count: number): void
  {
    if (count === this.count && this.matrices.length > 0) return;
    const wasColors = this.colors, wasPainted = this.painted;
    this.count = count;
    const slots = Math.max(1, count);
    // A campus copy rests at white, which leaves its own vertex colours alone; a city copy rests at the
    // quiet grey, so it can never draw as the batch's plain white prototype.
    const rest = this.plain ? 1 : Quiet.r;
    this.matrices = new Float32Array(slots * 16);
    this.colors = new Float32Array(slots * 4);
    for (let i = 0; i < this.colors.length; i += 4)
    {
      this.colors[i] = rest; this.colors[i + 1] = rest; this.colors[i + 2] = rest; this.colors[i + 3] = 1;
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
    // A city copy that reaches the screen without a colour of its own wears the quiet grey, so it can
    // never appear as the batch's plain white prototype.
    if (!this.plain && slot < this.painted.length && this.painted[slot] === 0) this.paint(slot, Quiet.r, Quiet.g, Quiet.b);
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
    // No city copy is ever drawn in the batch's plain white prototype colour. Its colour buffer starts
    // white and a copy painted before its colour was worked out would show as a solid white box — the
    // city's palettes never use white, so a white there is always that forgotten copy and takes the
    // quiet grey. A campus copy passes white on purpose, so it keeps it.
    const blank = !this.plain && r > 0.98 && g > 0.98 && b > 0.98;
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

export class PairedBatch
{
  private readonly bright: Batch;
  private readonly faint: Batch;

  constructor(bright: Batch, faint: Batch)
  {
    this.bright = bright;
    this.faint = faint;
  }

  resize(count: number): void
  {
    this.bright.resize(count);
    this.faint.resize(count);
  }

  hide(slot: number): void
  {
    this.bright.hide(slot);
    this.faint.hide(slot);
  }

  place(slot: number, lit: boolean, x: number, y: number, z: number, sx: number, sy: number, sz: number): void
  {
    const into = lit ? this.bright : this.faint;
    (lit ? this.faint : this.bright).hide(slot);
    into.place(slot, x, y, z, sx, sy, sz);
  }

  paint(slot: number, color: BABYLON.Color3): void
  {
    this.bright.paint(slot, color.r, color.g, color.b);
    this.faint.paint(slot, color.r, color.g, color.b);
  }

  flush(): void
  {
    this.bright.flush();
    this.faint.flush();
  }
}

// One name and alpha for each copy of a pair, so a caller names its bright copy and its faint twin
// without repeating the shape's emissive twice.
export interface IBatchName
{
  name: string;
  alpha: number;
}

// One lazily-made pair of batches: a bright copy and its faint twin share one mesh shape and glow and
// differ only in alpha, so a whole family of copies costs two draws however many stand in it. Both
// copies are built together, the first time the pair is asked for, and kept.
export interface LazyPair
{
  // The pair, built on the first call and reused after.
  pair(): PairedBatch;
  // The pair only if it has already been built, so a flush can skip a family nobody drew.
  made(): PairedBatch | null;
}

// Builds a pair-builder from the mesh it draws: the callback makes one mesh by name, and the two names
// and alphas give the bright copy and its faint twin. The pair is made once, on the first call.
export function lazyPair(mesh: (name: string) => BABYLON.Mesh, emissive: number, bright: IBatchName, faint: IBatchName): LazyPair
{
  let pair: PairedBatch | null = null;
  return {
    pair(): PairedBatch
    {
      if (!pair)
      {
        pair = new PairedBatch(
          batchOf(mesh(bright.name), emissive, bright.alpha),
          batchOf(mesh(faint.name), emissive, faint.alpha));
      }
      return pair;
    },
    made(): PairedBatch | null { return pair; }
  };
}
