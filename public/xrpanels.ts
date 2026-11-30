import { scene } from "./state.js";
import { DomMirror, type Box } from "./xrmirror.js";
import { type P3, type PanelFrame, add, facing, normalize, rayPanel, scale, touchPanel } from "./xrmath.js";
import { ownMesh, textureMaterial } from "./xrworld.js";

export type PanelMode = "hand" | "hud" | "pinned";
export type SurfaceName = "bar" | "content";

interface Content
{
  readonly id: string;
  readonly label: string;
  available(): boolean;
  // Repaints when what it shows has changed; true when the canvas did.
  refresh(now: number): boolean;
  canvas(): HTMLCanvasElement | null;
  size(): { w: number; h: number } | null;
  hover(u: number, v: number): { box: Box; title: string } | null;
  press(u: number, v: number): void;
  scroll(u: number, v: number, dy: number): void;
}

/* ---- the page's own panels, mirrored ---- */

class MirrorContent implements Content
{
  private readonly mirror: DomMirror;
  private last = 0;
  constructor(readonly id: string, readonly label: string, source: () => HTMLElement | null)
  {
    this.mirror = new DomMirror(source);
  }
  available(): boolean { return this.mirror.region() !== null; }
  refresh(now: number): boolean
  {
    if (!this.mirror.needsPaint() || now - this.last < 140) return false;
    this.last = now;
    return this.mirror.paint();
  }
  canvas(): HTMLCanvasElement | null { return this.mirror.box ? this.mirror.canvas : null; }
  size(): { w: number; h: number } | null
  {
    const b = this.mirror.box;
    return b ? { w: b.right - b.left, h: b.bottom - b.top } : null;
  }
  hover(u: number, v: number): { box: Box; title: string } | null
  {
    const p = this.mirror.pagePoint(u, v);
    return p ? this.mirror.hoverAt(p.x, p.y) : null;
  }
  press(u: number, v: number): void
  {
    const p = this.mirror.pagePoint(u, v);
    if (p) this.mirror.press(p.x, p.y);
  }
  scroll(u: number, v: number, dy: number): void
  {
    const p = this.mirror.pagePoint(u, v);
    if (p) this.mirror.scroll(p.x, p.y, dy);
  }
  touch(): void { this.mirror.touch(); }
}

/* ---- panels the VR mode draws itself ---- */

export interface Item { id: string; label: string; on?: boolean; title?: string; wide?: boolean }
export type Op = { kind: "head"; text: string } | { kind: "row"; items: Item[] } | { kind: "text"; text: string };

const DENSITY = 2;
const PAD = 14;

class NativeContent implements Content
{
  private readonly el = document.createElement("canvas");
  private ctx = this.el.getContext("2d")!;
  private key = "";
  private buttons: { box: Box; item: Item }[] = [];
  private height = 100;
  constructor(readonly id: string, readonly label: string, private readonly width: number,
    private readonly build: () => Op[], private readonly act: (id: string) => void) {}

  available(): boolean { return true; }
  canvas(): HTMLCanvasElement { return this.el; }
  size(): { w: number; h: number } { return { w: this.width, h: this.height }; }

  refresh(): boolean
  {
    const ops = this.build();
    const key = JSON.stringify(ops);
    if (key === this.key) return false;
    this.key = key;
    this.paint(ops);
    return true;
  }

  private paint(ops: Op[]): void
  {
    const ctx0 = this.ctx;
    const w = this.width;
    // Measure first, with the same rules, so the canvas is as tall as what it holds.
    const lines = (text: string): string[] =>
    {
      ctx0.font = "14px system-ui, sans-serif";
      const out: string[] = [];
      for (const para of text.split("\n"))
      {
        let line = "";
        for (const word of para.split(" "))
        {
          const next = line ? `${line} ${word}` : word;
          if (ctx0.measureText(next).width > w - PAD * 2 && line) { out.push(line); line = word; }
          else line = next;
        }
        out.push(line);
      }
      return out;
    };
    let h = PAD;
    for (const op of ops) h += op.kind === "head" ? 30 : op.kind === "row" ? 46 : lines(op.text).length * 20 + 6;
    this.height = Math.max(60, h + PAD);
    this.el.width = w * DENSITY;
    this.el.height = this.height * DENSITY;
    const ctx = this.ctx = this.el.getContext("2d")!;
    ctx.scale(DENSITY, DENSITY);
    ctx.fillStyle = "rgba(9, 12, 18, 0.95)";
    ctx.beginPath();
    ctx.roundRect(0, 0, w, this.height, 12);
    ctx.fill();
    ctx.strokeStyle = "#30363d";
    ctx.lineWidth = 1;
    ctx.stroke();
    this.buttons = [];
    let y = PAD;
    ctx.textBaseline = "middle";
    for (const op of ops)
    {
      if (op.kind === "head")
      {
        ctx.fillStyle = "#8b949e";
        ctx.font = "600 12px system-ui, sans-serif";
        ctx.fillText(op.text.toUpperCase(), PAD, y + 18);
        y += 30;
      }
      else if (op.kind === "text")
      {
        ctx.fillStyle = "#c9d1d9";
        ctx.font = "14px system-ui, sans-serif";
        for (const line of lines(op.text)) { ctx.fillText(line, PAD, y + 10); y += 20; }
        y += 6;
      }
      else
      {
        const gap = 8;
        const each = (w - PAD * 2 - gap * (op.items.length - 1)) / op.items.length;
        op.items.forEach((item, i) =>
        {
          const box = { left: PAD + i * (each + gap), top: y + 4, right: PAD + i * (each + gap) + each, bottom: y + 40 };
          ctx.beginPath();
          ctx.roundRect(box.left, box.top, each, 36, 8);
          ctx.fillStyle = item.on ? "#1f6feb" : "#21262d";
          ctx.fill();
          ctx.strokeStyle = item.on ? "#58a6ff" : "#30363d";
          ctx.stroke();
          ctx.fillStyle = "#e6edf3";
          ctx.font = "500 14px system-ui, sans-serif";
          const tw = Math.min(ctx.measureText(item.label).width, each - 12);
          ctx.fillText(item.label, box.left + (each - tw) / 2, y + 22, each - 12);
          this.buttons.push({ box, item });
        });
        y += 46;
      }
    }
  }

  private at(u: number, v: number): { box: Box; item: Item } | null
  {
    const x = u * this.width, y = v * this.height;
    return this.buttons.find((b) => x >= b.box.left && x <= b.box.right && y >= b.box.top && y <= b.box.bottom) ?? null;
  }
  hover(u: number, v: number): { box: Box; title: string } | null
  {
    const hit = this.at(u, v);
    if (!hit) return null;
    const k = DENSITY, b = hit.box;
    return { box: { left: b.left * k, top: b.top * k, right: b.right * k, bottom: b.bottom * k }, title: hit.item.title ?? hit.item.label };
  }
  press(u: number, v: number): void
  {
    const hit = this.at(u, v);
    if (hit) { this.act(hit.item.id); this.key = ""; }
  }
  scroll(): void {}
}

/* ---- a flat surface in the world that shows one canvas ---- */

class Surface
{
  readonly mesh: BABYLON.Mesh;
  private texture: BABYLON.DynamicTexture | null = null;
  private readonly material: BABYLON.StandardMaterial;
  private tw = 0;
  private th = 0;
  frame: PanelFrame | null = null;

  constructor(name: string)
  {
    this.mesh = ownMesh(BABYLON.MeshBuilder.CreatePlane(`xr-${name}`, { size: 1 }, scene));
    this.material = textureMaterial(`xr-${name}`, this.blank());
    this.mesh.material = this.material;
    this.mesh.renderingGroupId = 1;
    this.mesh.setEnabled(false);
  }

  private blank(): BABYLON.DynamicTexture
  {
    const t = new BABYLON.DynamicTexture("xr-blank", { width: 4, height: 4 }, scene, false);
    t.hasAlpha = true;
    return t;
  }

  draw(source: HTMLCanvasElement, ring: Box | null): void
  {
    if (source.width !== this.tw || source.height !== this.th || !this.texture)
    {
      this.texture?.dispose();
      this.tw = source.width;
      this.th = source.height;
      this.texture = new BABYLON.DynamicTexture("xr-panel", { width: this.tw, height: this.th }, scene, true);
      this.texture.hasAlpha = true;
      this.material.emissiveTexture = this.texture;
      this.material.opacityTexture = this.texture;
    }
    const ctx = this.texture.getContext();
    ctx.clearRect(0, 0, this.tw, this.th);
    ctx.drawImage(source, 0, 0);
    if (ring)
    {
      ctx.fillStyle = "rgba(88, 166, 255, 0.16)";
      ctx.strokeStyle = "#58a6ff";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(ring.left - 2, ring.top - 2, ring.right - ring.left + 4, ring.bottom - ring.top + 4, 10);
      ctx.fill();
      ctx.stroke();
    }
    try { this.texture.update(); } catch (error) { console.warn("A VR panel could not be drawn", error); }
  }

  place(frame: PanelFrame): void
  {
    this.frame = frame;
    this.mesh.position.set(frame.centre.x, frame.centre.y, frame.centre.z);
    const toward = new BABYLON.Vector3(-frame.forward.x, -frame.forward.y, -frame.forward.z);
    const up = new BABYLON.Vector3(frame.up.x, frame.up.y, frame.up.z);
    this.mesh.rotationQuaternion = BABYLON.Quaternion.FromLookDirectionLH(toward, up);
    this.mesh.scaling.set(frame.width, frame.height, 1);
    this.mesh.setEnabled(true);
  }

  hide(): void
  {
    this.frame = null;
    this.mesh.setEnabled(false);
  }
}

/* ---- the panel stack: a tab bar over the chosen page ---- */

export interface PanelHost
{
  act(id: string): void;
  viewItems(): Op[];
  helpText(): string;
}

const BAR_W = 460;
const MM_PER_PX: Record<PanelMode, number> = { hand: 0.00048, hud: 0.0008, pinned: 0.0008 };
const UP = { x: 0, y: 1, z: 0 };

export class Panels
{
  mode: PanelMode = "hand";
  shown = true;
  sizeFactor = 1;
  private tab = "map";
  private status = "";
  private readonly bar = new Surface("bar");
  private readonly body = new Surface("content");
  private readonly contents: Content[];
  private readonly barContent: NativeContent;
  private hudAnchor: P3 | null = null;
  private pinned: { centre: P3; right: P3; up: P3; forward: P3 } | null = null;
  private ring: { surface: SurfaceName; box: Box } | null = null;
  private drawnRing = "";
  private hintFallback = "";

  constructor(host: PanelHost)
  {
    const byId = (id: string) => () => document.getElementById(id);
    this.contents = [
      new MirrorContent("map", "Map", byId("dock-left")),
      new MirrorContent("files", "Files", byId("dock-right")),
      new MirrorContent("code", "Code", byId("codeblock")),
      new NativeContent("view", "View", 420, () => host.viewItems(), (id) => host.act(id)),
      new NativeContent("help", "Help", 420, () => [{ kind: "head", text: "In VR" }, { kind: "text", text: host.helpText() }], (id) => host.act(id)),
    ];
    this.barContent = new NativeContent("bar", "", BAR_W, () => this.barOps(), (id) => this.barAct(id));
  }

  private barOps(): Op[]
  {
    const tabs = this.contents.filter((c) => c.id === this.tab || c.id !== "code" || c.available());
    const modeLabel = this.mode === "hand" ? "On hand" : this.mode === "hud" ? "Head-up" : "Pinned";
    return [
      { kind: "row", items: [...tabs.map((c) => ({ id: `tab:${c.id}`, label: c.label, on: c.id === this.tab })), { id: "mode", label: modeLabel, title: "Where the panel sits: on your hand, ahead of you, or pinned in place" }] },
      { kind: "text", text: this.status || this.hintFallback || " " },
    ];
  }

  private barAct(id: string): void
  {
    if (id.startsWith("tab:")) this.setTab(id.slice(4));
    else if (id === "mode") this.setMode(this.mode === "hand" ? "hud" : this.mode === "hud" ? "pinned" : "hand");
  }

  setTab(id: string): void
  {
    if (this.contents.some((c) => c.id === id)) this.tab = id;
    const c = this.active();
    if (c instanceof MirrorContent) c.touch();
  }

  setMode(mode: PanelMode): void
  {
    if (mode === "pinned" && this.bar.frame && this.body.frame)
    {
      // Pinning keeps the panel exactly where it is, facing the way it faces now.
      const f = this.body.frame;
      this.pinned = { centre: this.stackCentre(), right: f.right, up: f.up, forward: f.forward };
    }
    if (mode === "hud") this.hudAnchor = null;
    this.mode = mode;
  }

  hint(text: string): void { this.hintFallback = text; }

  private active(): Content
  {
    let c = this.contents.find((x) => x.id === this.tab)!;
    if (!c.available()) { this.tab = "map"; c = this.contents[0]; }
    return c;
  }

  private stackCentre(): P3
  {
    const b = this.bar.frame!, c = this.body.frame!;
    return scale(add(b.centre, c.centre), 0.5);
  }

  // Lays the stack out for this frame. `hand` is where an on-hand panel sits (its bottom), or null
  // when the hand holding it is not turned to the viewer.
  update(now: number, dt: number, head: P3, look: P3, hand: P3 | null): void
  {
    const content = this.active();
    const barChanged = this.barContent.refresh();
    const bodyChanged = content.refresh(now);
    const contentCanvas = content.canvas();
    const size = content.size();
    const visible = this.shown && (this.mode !== "hand" || hand !== null);
    if (!visible || !contentCanvas || !size)
    {
      this.bar.hide();
      this.body.hide();
      if (visible && this.barContent.canvas()) this.placeBarOnly(dt, head, look, hand);
      return;
    }

    const ringKey = this.ring ? `${this.ring.surface}:${this.ring.box.left},${this.ring.box.top}` : "";
    if (barChanged || ringKey !== this.drawnRing) this.bar.draw(this.barContent.canvas(), this.ring?.surface === "bar" ? this.ring.box : null);
    if (bodyChanged || ringKey !== this.drawnRing || !this.body.frame) this.body.draw(contentCanvas, this.ring?.surface === "content" ? this.ring.box : null);
    this.drawnRing = ringKey;

    const mpp = MM_PER_PX[this.mode] * this.sizeFactor;
    const barSize = this.barContent.size();
    const bodyH = Math.min(size.h, 1100) * mpp, bodyW = size.w * mpp;
    const barH = barSize.h * mpp, barW = barSize.w * mpp;
    const gap = 0.006;
    const total = bodyH + gap + barH;

    let centre: P3, frame: PanelFrame;
    if (this.mode === "pinned" && this.pinned)
    {
      centre = this.pinned.centre;
      frame = { centre, right: this.pinned.right, up: this.pinned.up, forward: this.pinned.forward, width: 1, height: 1 };
    }
    else if (this.mode === "hand" && hand)
    {
      const guess = add(hand, scale(UP, total / 2));
      frame = facing(guess, head, UP, 1, 1);
      centre = add(hand, scale(frame.up, total / 2));
    }
    else
    {
      const flat = normalize({ x: look.x, y: 0, z: look.z });
      const target = add(head, add(scale(flat, 0.7), { x: 0, y: -0.14, z: 0 }));
      const follow = 1 - Math.exp(-dt * 3);
      this.hudAnchor = this.hudAnchor ? add(this.hudAnchor, scale({ x: target.x - this.hudAnchor.x, y: target.y - this.hudAnchor.y, z: target.z - this.hudAnchor.z }, follow)) : target;
      centre = this.hudAnchor;
      frame = facing(centre, head, UP, 1, 1);
      if (this.mode === "pinned") this.pinned = { centre, right: frame.right, up: frame.up, forward: frame.forward };
    }
    const top = add(centre, scale(frame.up, total / 2));
    this.bar.place({ ...frame, centre: add(top, scale(frame.up, -barH / 2)), width: barW, height: barH });
    this.body.place({ ...frame, centre: add(top, scale(frame.up, -(barH + gap + bodyH / 2))), width: bodyW, height: bodyH });
  }

  private placeBarOnly(dt: number, head: P3, look: P3, hand: P3 | null): void
  {
    this.barContent.refresh();
    this.bar.draw(this.barContent.canvas(), null);
    const mpp = MM_PER_PX[this.mode] * this.sizeFactor;
    const s = this.barContent.size();
    const flat = normalize({ x: look.x, y: 0, z: look.z });
    const centre = hand ?? add(head, add(scale(flat, 0.7), { x: 0, y: -0.14, z: 0 }));
    void dt;
    this.bar.place({ ...facing(centre, head, UP, 1, 1), width: s.w * mpp, height: s.h * mpp });
  }

  // How many page pixels tall a surface shows, so a drag across it scrolls by as much as it moved.
  pixelHeight(surface: SurfaceName): number
  {
    return this.content(surface).size()?.h ?? 1;
  }

  metresPerPixel(): number
  {
    return MM_PER_PX[this.mode] * this.sizeFactor;
  }

  private surface(name: SurfaceName): Surface { return name === "bar" ? this.bar : this.body; }
  private content(name: SurfaceName): Content { return name === "bar" ? this.barContent : this.active(); }

  hitRay(origin: P3, direction: P3): { surface: SurfaceName; u: number; v: number; t: number } | null
  {
    let best: { surface: SurfaceName; u: number; v: number; t: number } | null = null;
    for (const name of ["bar", "content"] as const)
    {
      const frame = this.surface(name).frame;
      if (!frame) continue;
      const hit = rayPanel(origin, direction, frame);
      if (hit && (!best || hit.t < best.t)) best = { surface: name, ...hit };
    }
    return best;
  }

  touch(point: P3): { surface: SurfaceName; u: number; v: number; depth: number } | null
  {
    let best: { surface: SurfaceName; u: number; v: number; depth: number } | null = null;
    for (const name of ["bar", "content"] as const)
    {
      const frame = this.surface(name).frame;
      if (!frame) continue;
      const hit = touchPanel(point, frame);
      if (hit && hit.depth > -0.03 && hit.depth < 0.08 && (!best || Math.abs(hit.depth) < Math.abs(best.depth))) best = { surface: name, ...hit };
    }
    return best;
  }

  hover(at: { surface: SurfaceName; u: number; v: number } | null): void
  {
    const hit = at ? this.content(at.surface).hover(at.u, at.v) : null;
    this.ring = hit && at ? { surface: at.surface, box: hit.box } : null;
    this.status = hit?.title ?? "";
  }

  // Whether a press there lands on a control, so pressing elsewhere on the bar can drag it instead.
  onControl(surface: SurfaceName, u: number, v: number): boolean
  {
    return this.content(surface).hover(u, v) !== null;
  }

  press(surface: SurfaceName, u: number, v: number): void
  {
    this.content(surface).press(u, v);
    this.drawnRing = "";
  }

  scroll(surface: SurfaceName, u: number, v: number, dy: number): void
  {
    this.content(surface).scroll(u, v, dy);
  }

  // Dragging the bar moves the whole stack, pinning it where it is let go.
  dragBy(delta: P3, head: P3): void
  {
    if (!this.body.frame && !this.bar.frame) return;
    if (this.mode !== "pinned" || !this.pinned) this.setMode("pinned");
    if (!this.pinned) return;
    const centre = add(this.pinned.centre, delta);
    const f = facing(centre, head, UP, 1, 1);
    this.pinned = { centre, right: f.right, up: f.up, forward: f.forward };
  }

  hideAll(): void
  {
    this.bar.hide();
    this.body.hide();
    this.ring = null;
    this.hudAnchor = null;
  }
}
