// Draws a live part of the page onto a canvas for the headset, and plays the headset's presses and
// scrolls back into the page. The browser still lays the page out while it is hidden behind the
// session, so the painter reads each element's own box and style instead of laying anything out.

export interface Box { left: number; top: number; right: number; bottom: number }

const CLICKABLE = "button, a[href], input, select, textarea, label, summary, [role='tab'], [role='treeitem'], [role='button'], [role='option'], [role='menuitem'], [tabindex], [data-path]";
const MAX_SIDE = 2048;

const meets = (a: Box, b: Box): boolean => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
const meet = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
const transparent = (color: string): boolean => color === "transparent" || /rgba\(.*,\s*0(\.0+)?\)$/.test(color) || /\/\s*0\)$/.test(color);

let mirrorsDirty = 0;
// Scrolling and typing change what is drawn without changing the DOM, so they count as changes too.
for (const kind of ["scroll", "input", "change"]) document.addEventListener(kind, () => { mirrorsDirty++; }, true);

export class DomMirror
{
  readonly canvas = document.createElement("canvas");
  box: Box | null = null;
  private seen = -1;
  private stale = true;
  private observed: HTMLElement | null = null;
  private readonly observer = new MutationObserver(() => { this.stale = true; });
  private readonly range = document.createRange();
  private ctx = this.canvas.getContext("2d")!;
  private scaleBy = 2;

  constructor(private readonly source: () => HTMLElement | null) {}

  element(): HTMLElement | null
  {
    const el = this.source();
    if (el !== this.observed)
    {
      this.observer.disconnect();
      if (el) this.observer.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
      this.observed = el;
      this.stale = true;
    }
    return el;
  }

  // The part of the viewport the source's visible children cover; a dock is as tall as the
  // window, but its panels often are not.
  region(): Box | null
  {
    const el = this.element();
    if (!el || el.hidden || getComputedStyle(el).display === "none") return null;
    const view: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    let box: Box | null = null;
    const parts = el.children.length > 0 ? Array.from(el.children) : [el];
    for (const part of parts)
    {
      const r = part.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      box = box ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) }
        : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    if (!box) return null;
    box = meet(box, view);
    return box.right - box.left < 8 || box.bottom - box.top < 8 ? null : box;
  }

  needsPaint(): boolean
  {
    return this.stale || this.seen !== mirrorsDirty;
  }

  touch(): void
  {
    this.stale = true;
  }

  // Paints the source; false when there is nothing of it on the page to show.
  paint(): boolean
  {
    this.stale = false;
    this.seen = mirrorsDirty;
    const el = this.element();
    const box = this.region();
    this.box = box;
    if (!el || !box) return false;
    const w = box.right - box.left, h = box.bottom - box.top;
    this.scaleBy = Math.min(2, MAX_SIDE / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * this.scaleBy)), ch = Math.max(1, Math.round(h * this.scaleBy));
    if (this.canvas.width !== cw || this.canvas.height !== ch)
    {
      this.canvas.width = cw;
      this.canvas.height = ch;
      this.ctx = this.canvas.getContext("2d")!;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = "rgba(9, 12, 18, 0.94)";
    ctx.fillRect(0, 0, cw, ch);
    ctx.setTransform(this.scaleBy, 0, 0, this.scaleBy, -box.left * this.scaleBy, -box.top * this.scaleBy);
    this.paintElement(el, box, 1);
    return true;
  }

  private paintElement(el: Element, clip: Box, alpha: number): void
  {
    const cs = getComputedStyle(el);
    if (cs.display === "none") return;
    const r = el.getBoundingClientRect();
    const contents = cs.display === "contents";
    if (!contents && (r.width <= 0 || r.height <= 0)) return;
    if (!contents && !meets(r, clip)) return;
    const a = alpha * (cs.opacity === "" ? 1 : parseFloat(cs.opacity));
    if (a < 0.03) return;
    const shown = cs.visibility !== "hidden";
    const ctx = this.ctx;
    ctx.globalAlpha = a;

    if (shown && !contents && !(el instanceof SVGElement)) this.paintBox(r, cs);
    if (el instanceof SVGSVGElement) { if (shown) this.paintSvg(el, r); return; }
    if (el instanceof HTMLInputElement) { if (shown) this.paintInput(el, r, cs); return; }
    if (el instanceof HTMLTextAreaElement) { if (shown) this.paintField(el.value, el.placeholder, r, cs, true); return; }
    if (el instanceof HTMLSelectElement)
    {
      if (shown) this.paintField(`${el.selectedOptions[0]?.text ?? ""}  ▾`, "", r, cs, false);
      return;
    }
    if (el instanceof HTMLCanvasElement)
    {
      try { if (shown && el.width > 0 && el.height > 0) ctx.drawImage(el, r.left, r.top, r.width, r.height); } catch { /* a canvas another origin drew is skipped */ }
      return;
    }
    if (el instanceof HTMLImageElement || el instanceof HTMLIFrameElement || el instanceof HTMLVideoElement) return;

    let inner = clip;
    let clipped = false;
    if (!contents && (cs.overflowX !== "visible" || cs.overflowY !== "visible"))
    {
      inner = meet(clip, r);
      if (inner.right <= inner.left || inner.bottom <= inner.top) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(inner.left, inner.top, inner.right - inner.left, inner.bottom - inner.top);
      ctx.clip();
      clipped = true;
    }
    for (const child of Array.from(el.childNodes))
    {
      if (child.nodeType === Node.TEXT_NODE) { if (shown) this.paintText(child as Text, cs, inner, a); }
      else if (child instanceof Element) this.paintElement(child, inner, a);
    }
    if (clipped) ctx.restore();
    ctx.globalAlpha = a;
  }

  private paintBox(r: DOMRect, cs: CSSStyleDeclaration): void
  {
    const ctx = this.ctx;
    const radius = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
    if (!transparent(cs.backgroundColor))
    {
      ctx.fillStyle = cs.backgroundColor;
      ctx.beginPath();
      ctx.roundRect(r.left, r.top, r.width, r.height, radius);
      ctx.fill();
    }
    const top = parseFloat(cs.borderTopWidth) || 0, right = parseFloat(cs.borderRightWidth) || 0;
    const bottom = parseFloat(cs.borderBottomWidth) || 0, left = parseFloat(cs.borderLeftWidth) || 0;
    if (top + right + bottom + left === 0) return;
    if (top === right && top === bottom && top === left && cs.borderTopColor === cs.borderLeftColor && cs.borderTopColor === cs.borderBottomColor)
    {
      if (transparent(cs.borderTopColor) || cs.borderTopStyle === "none") return;
      ctx.strokeStyle = cs.borderTopColor;
      ctx.lineWidth = top;
      ctx.beginPath();
      ctx.roundRect(r.left + top / 2, r.top + top / 2, r.width - top, r.height - top, Math.max(0, radius - top / 2));
      ctx.stroke();
      return;
    }
    const side = (width: number, color: string, style: string, x: number, y: number, w: number, h: number): void =>
    {
      if (width <= 0 || style === "none" || transparent(color)) return;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    };
    side(top, cs.borderTopColor, cs.borderTopStyle, r.left, r.top, r.width, top);
    side(bottom, cs.borderBottomColor, cs.borderBottomStyle, r.left, r.bottom - bottom, r.width, bottom);
    side(left, cs.borderLeftColor, cs.borderLeftStyle, r.left, r.top, left, r.height);
    side(right, cs.borderRightColor, cs.borderRightStyle, r.right - right, r.top, right, r.height);
  }

  private font(cs: CSSStyleDeclaration): string
  {
    return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  }

  private paintText(node: Text, cs: CSSStyleDeclaration, clip: Box, alpha: number): void
  {
    const raw = node.data;
    if (!/\S/.test(raw)) return;
    const ctx = this.ctx;
    const range = this.range;
    range.selectNodeContents(node);
    const whole = range.getBoundingClientRect();
    if (!meets(whole, clip)) return;
    const rects = range.getClientRects();
    if (rects.length === 0) return;

    ctx.globalAlpha = alpha;
    ctx.font = this.font(cs);
    ctx.fillStyle = cs.color;
    ctx.textBaseline = "middle";
    const shape = cs.textTransform === "uppercase" ? (t: string) => t.toUpperCase()
      : cs.textTransform === "lowercase" ? (t: string) => t.toLowerCase() : (t: string) => t;
    const draw = (text: string, rect: DOMRect): void =>
    {
      ctx.fillText(shape(text), rect.left, rect.top + rect.height / 2, Math.max(1, rect.width + 1));
    };

    const pre = cs.whiteSpace.startsWith("pre") || cs.whiteSpace === "break-spaces";
    if (rects.length === 1 && !pre && !/^\s|\s$/.test(raw)) { draw(raw.replace(/\s+/g, " "), rects[0]); return; }
    if (rects.length === 1 && pre && !/[\t\n]/.test(raw)) { draw(raw, rects[0]); return; }

    // Wrapped or spaced text is drawn word by word at the place the page set each word.
    const words = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = words.exec(raw)) !== null)
    {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const rect = range.getClientRects()[0];
      if (!rect) continue;
      if (rect.top > clip.bottom) break;
      if (!meets(rect, clip)) continue;
      draw(match[0], rect);
    }
  }

  private paintField(value: string, placeholder: string, r: DOMRect, cs: CSSStyleDeclaration, multiline: boolean): void
  {
    const ctx = this.ctx;
    const text = value || placeholder;
    if (!text) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.left, r.top, r.width, r.height);
    ctx.clip();
    ctx.font = this.font(cs);
    ctx.fillStyle = value ? cs.color : "#6e7681";
    const left = r.left + (parseFloat(cs.paddingLeft) || 4);
    if (!multiline)
    {
      ctx.textBaseline = "middle";
      ctx.fillText(text, left, r.top + r.height / 2);
    }
    else
    {
      ctx.textBaseline = "top";
      const line = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 13) * 1.35;
      let y = r.top + (parseFloat(cs.paddingTop) || 4);
      for (const part of text.split("\n")) { ctx.fillText(part, left, y); y += line; if (y > r.bottom) break; }
    }
    ctx.restore();
  }

  private paintInput(el: HTMLInputElement, r: DOMRect, cs: CSSStyleDeclaration): void
  {
    const ctx = this.ctx;
    if (el.type === "checkbox" || el.type === "radio")
    {
      const size = Math.min(r.width, r.height, 16);
      const x = r.left + (r.width - size) / 2, y = r.top + (r.height - size) / 2;
      ctx.beginPath();
      if (el.type === "radio") ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
      else ctx.roundRect(x, y, size, size, 3);
      ctx.fillStyle = el.checked ? "#2f81f7" : "#0d1117";
      ctx.fill();
      ctx.strokeStyle = el.checked ? "#2f81f7" : "#6e7681";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (el.checked)
      {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + size * 0.25, y + size * 0.52);
        ctx.lineTo(x + size * 0.43, y + size * 0.7);
        ctx.lineTo(x + size * 0.76, y + size * 0.32);
        ctx.stroke();
      }
      return;
    }
    if (el.type === "range")
    {
      const min = parseFloat(el.min) || 0, max = parseFloat(el.max) || 100;
      const f = Math.min(1, Math.max(0, (parseFloat(el.value) - min) / (max - min || 1)));
      const y = r.top + r.height / 2, x = r.left + 6, w = r.width - 12;
      ctx.fillStyle = "#30363d";
      ctx.fillRect(x, y - 2, w, 4);
      ctx.fillStyle = "#58a6ff";
      ctx.fillRect(x, y - 2, w * f, 4);
      ctx.beginPath();
      ctx.arc(x + w * f, y, 6, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    this.paintField(el.value, el.placeholder, r, cs, false);
  }

  // Icons are drawn from their own shapes, as paths on the canvas, so no image ever taints it.
  private paintSvg(svg: SVGSVGElement, r: DOMRect): void
  {
    const ctx = this.ctx;
    const vb = svg.viewBox?.baseVal;
    const vw = vb && vb.width > 0 ? vb.width : r.width, vh = vb && vb.height > 0 ? vb.height : r.height;
    const k = Math.min(r.width / vw, r.height / vh);
    const baseAlpha = ctx.globalAlpha;
    ctx.save();
    ctx.translate(r.left + (r.width - vw * k) / 2, r.top + (r.height - vh * k) / 2);
    ctx.scale(k, k);
    if (vb) ctx.translate(-vb.x, -vb.y);
    for (const shape of Array.from(svg.querySelectorAll("path, circle, rect, line, polyline, polygon, ellipse")))
    {
      const cs = getComputedStyle(shape);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const path = new Path2D();
      const num = (name: string): number => parseFloat(shape.getAttribute(name) ?? "0") || 0;
      switch (shape.tagName.toLowerCase())
      {
        case "path": path.addPath(new Path2D(shape.getAttribute("d") ?? "")); break;
        case "circle": path.arc(num("cx"), num("cy"), num("r"), 0, Math.PI * 2); break;
        case "ellipse": path.ellipse(num("cx"), num("cy"), num("rx"), num("ry"), 0, 0, Math.PI * 2); break;
        case "rect": path.roundRect(num("x"), num("y"), num("width"), num("height"), num("rx")); break;
        case "line": path.moveTo(num("x1"), num("y1")); path.lineTo(num("x2"), num("y2")); break;
        default:
        {
          const points = (shape.getAttribute("points") ?? "").trim().split(/[\s,]+/).map(Number);
          for (let i = 0; i + 1 < points.length; i += 2) i === 0 ? path.moveTo(points[i], points[i + 1]) : path.lineTo(points[i], points[i + 1]);
          if (shape.tagName.toLowerCase() === "polygon") path.closePath();
        }
      }
      ctx.globalAlpha = baseAlpha * (cs.opacity === "" ? 1 : parseFloat(cs.opacity));
      if (cs.fill && cs.fill !== "none" && !cs.fill.startsWith("url"))
      {
        ctx.fillStyle = cs.fill;
        ctx.fill(path, cs.fillRule === "evenodd" ? "evenodd" : "nonzero");
      }
      if (cs.stroke && cs.stroke !== "none" && !cs.stroke.startsWith("url"))
      {
        ctx.strokeStyle = cs.stroke;
        ctx.lineWidth = parseFloat(cs.strokeWidth) || 1;
        ctx.lineCap = (cs.strokeLinecap as CanvasLineCap) || "butt";
        ctx.lineJoin = (cs.strokeLinejoin as CanvasLineJoin) || "miter";
        ctx.stroke(path);
      }
    }
    ctx.restore();
  }

  /* ---- playing the headset's input back into the page ---- */

  // A place on the painted canvas (0 to 1 across and down) as a point on the page.
  pagePoint(u: number, v: number): { x: number; y: number } | null
  {
    const b = this.box;
    if (!b) return null;
    return { x: b.left + u * (b.right - b.left), y: b.top + v * (b.bottom - b.top) };
  }

  private targetAt(x: number, y: number): Element | null
  {
    const root = this.element();
    if (!root) return null;
    const hit = document.elementFromPoint(x, y);
    if (hit && root.contains(hit)) return hit;
    // Something else on the page covers this spot; find the deepest element of the source under it.
    let found: Element | null = null;
    const walk = (el: Element): void =>
    {
      for (const child of Array.from(el.children))
      {
        const r = child.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && getComputedStyle(child).display !== "none") { found = child; walk(child); }
      }
    };
    walk(root);
    return found;
  }

  private clickableAt(x: number, y: number): HTMLElement | null
  {
    const root = this.element();
    let el = this.targetAt(x, y);
    while (el && el !== root)
    {
      if (el instanceof HTMLElement && (el.matches(CLICKABLE) || getComputedStyle(el).cursor === "pointer")) return el;
      el = el.parentElement;
    }
    return null;
  }

  // What a press there would reach, as a box on the canvas and its name, for the hover ring.
  hoverAt(x: number, y: number): { box: Box; title: string } | null
  {
    const el = this.clickableAt(x, y);
    const b = this.box;
    if (!el || !b) return null;
    const r = el.getBoundingClientRect();
    const k = this.scaleBy;
    const named = el.closest("[title], [aria-label]");
    const title = named?.getAttribute("title") || named?.getAttribute("aria-label") || (el.textContent ?? "").trim().slice(0, 80);
    return { box: { left: (r.left - b.left) * k, top: (r.top - b.top) * k, right: (r.right - b.left) * k, bottom: (r.bottom - b.top) * k }, title };
  }

  press(x: number, y: number): void
  {
    const target = this.targetAt(x, y);
    if (!target) return;
    const control = this.clickableAt(x, y);
    this.stale = true;
    if (control instanceof HTMLInputElement && control.type === "range")
    {
      const r = control.getBoundingClientRect();
      const min = parseFloat(control.min) || 0, max = parseFloat(control.max) || 100, step = parseFloat(control.step) || 1;
      const f = Math.min(1, Math.max(0, (x - r.left - 6) / Math.max(1, r.width - 12)));
      control.value = String(Math.round((min + f * (max - min)) / step) * step);
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    if (control instanceof HTMLSelectElement)
    {
      // A native list cannot open in the headset, so a press steps to the next choice.
      if (control.options.length > 0) control.selectedIndex = (control.selectedIndex + 1) % control.options.length;
      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: 0, view: window };
    const pointer = { pointerId: 41, pointerType: "mouse", isPrimary: true };
    target.dispatchEvent(new PointerEvent("pointerdown", { ...base, ...pointer, buttons: 1 }));
    target.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1 }));
    target.dispatchEvent(new PointerEvent("pointerup", { ...base, ...pointer, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0 }));
    target.dispatchEvent(new MouseEvent("click", { ...base, buttons: 0, detail: 1 }));
    if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) control.focus();
  }

  scroll(x: number, y: number, dy: number): void
  {
    const root = this.element();
    let el = this.targetAt(x, y);
    while (el)
    {
      if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))
      {
        el.scrollTop += dy;
        this.stale = true;
        return;
      }
      if (el === root) break;
      el = el.parentElement;
    }
  }
}
