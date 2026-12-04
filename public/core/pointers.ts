// Where an agent's pointer lands, and how the pointers sit on the screen. Pure: the map describes what it
// draws as an IDrawn, and nothing here reads the scene, so the choices can be tested.

export type AnchorKind = "file" | "header" | "building" | "tray";

export interface IAnchor
{
  kind: AnchorKind;
  /** The file path, the folder, the operation, or the subsystem the anchor stands for. */
  name: string;
  /** Two pointers with the same key land on the same thing and become one. */
  key: string;
}

export interface INamingOperation { name: string; subsystem: string | null; shown: boolean }

/** What the map draws right now, as far as an agent's pointer cares. */
export interface IDrawn
{
  /** The design campus (Design and Churn) rather than the city of folders (Folders). */
  campus: boolean;
  /** The operation whose projection is open, if any. */
  operation: string | null;
  /** The subsystem that is open, if any. */
  subsystem: string | null;
  /** Whether a file box, slab, or floor tile is drawn for the file now. */
  fileBox(path: string): boolean;
  /** The folded folder's header that holds the file on the open projection's floor, or null. */
  headerOf(path: string): string | null;
  /** The operations that name the file, in the map's order, each with whether the filters leave it drawn. */
  operationsNaming(path: string): readonly INamingOperation[];
  /** Whether a tray is drawn for the subsystem. */
  hasTray(subsystem: string): boolean;
  subsystemOf(path: string): string | null;
  /** Whether the filters and the eyes leave the file in the scene. */
  shown(path: string): boolean;
}

/** The most specific thing drawn for a file, or null when nothing drawn stands for it. */
export function resolveAnchor(path: string, drawn: IDrawn): IAnchor | null
{
  if (!drawn.campus) return drawn.fileBox(path) ? { kind: "file", name: path, key: "file:" + path } : null;
  if (drawn.operation !== null)
  {
    if (drawn.fileBox(path)) return { kind: "file", name: path, key: "file:" + path };
    const header = drawn.headerOf(path);
    if (header !== null) return { kind: "header", name: header, key: "header:" + header };
  }
  const naming = drawn.operationsNaming(path);
  if (naming.length > 0)
  {
    // The open operation's own building has sunk into its projection, so another one that names the file is pointed at.
    const shown = naming.filter((one) => one.shown && one.name !== drawn.operation);
    if (shown.length === 0) return null;
    const pick = (drawn.subsystem !== null ? shown.find((one) => one.subsystem === drawn.subsystem) : undefined) ?? shown[0];
    return { kind: "building", name: pick.name, key: "building:" + pick.name };
  }
  const subsystem = drawn.subsystemOf(path);
  if (subsystem !== null && drawn.hasTray(subsystem) && drawn.shown(path)) return { kind: "tray", name: subsystem, key: "tray:" + subsystem };
  return null;
}

export interface IRecent { path: string; weight: number; kind: string }

export interface IPointerGroup
{
  anchor: IAnchor;
  /** The files that landed here, the newest first. */
  files: string[];
  /** The newest file's kind, for its colour and its verb. */
  kind: string;
  /** How strongly it is drawn, from 1 down to 0 as the touch fades; the cursor's group stays at 1. */
  weight: number;
  cursor: boolean;
}

export const MaxPointers = 3;

/**
 * Turns the files an agent touched, newest first, into at most three pointers: the cursor's, then the two
 * latest other places. Files that land on one anchor share a pointer. A file with no anchor has none.
 */
export function groupPointers(recent: readonly IRecent[], cursor: string | null, anchorOf: (path: string) => IAnchor | null, limit = MaxPointers): IPointerGroup[]
{
  const groups: IPointerGroup[] = [];
  const byKey = new Map<string, IPointerGroup>();
  for (const one of recent)
  {
    if (one.weight <= 0) continue;
    const anchor = anchorOf(one.path);
    if (anchor === null) continue;
    const found = byKey.get(anchor.key);
    if (found !== undefined)
    {
      found.files.push(one.path);
      if (one.path === cursor) found.cursor = true;
      continue;
    }
    if (groups.length >= limit) continue;
    const made: IPointerGroup = { anchor, files: [one.path], kind: one.kind, weight: one.weight, cursor: one.path === cursor };
    byKey.set(anchor.key, made);
    groups.push(made);
  }
  for (const group of groups) if (group.cursor) group.weight = 1;
  return groups;
}

const Verbs: Record<string, string> = { read: "reading", narrate: "reading", edit: "editing", search: "searching", run: "running a command on" };

export function verbOf(kind: string): string
{
  return Verbs[kind] ?? "touching";
}

export function baseName(path: string): string
{
  return path.split("/").pop() ?? path;
}

/** The words on a pointer: who, what it is doing, to which file, and where that file stands when the anchor is bigger than the file. */
export function pointerTitle(agent: string, group: IPointerGroup): { who: string; what: string; where: string }
{
  const one = group.files.length === 1;
  const what = verbOf(group.kind) + " " + (one ? baseName(group.files[0]) : group.files.length + " files");
  const where = group.anchor.kind === "building" || group.anchor.kind === "tray" ? group.anchor.name : "";
  return { who: agent, what, where };
}

export interface ISafeArea { left: number; top: number; right: number; bottom: number }

export interface ICalloutInput
{
  id: string;
  /** The anchor on the screen; behind is set when it is behind the camera. */
  x: number;
  y: number;
  behind: boolean;
  w: number;
  h: number;
}

export interface ICalloutPlace
{
  id: string;
  /** The callout's top-left corner. */
  x: number;
  y: number;
  /** Whether the anchor is inside the safe area, so a leader line can run to it. */
  onScreen: boolean;
  /** For an anchor off the screen: where to draw the arrow, on the safe area's edge, and the way it points in degrees. */
  edge: { x: number; y: number; angle: number } | null;
}

const overlaps = (a: ISafeArea, b: ISafeArea): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function clampBox(x: number, y: number, w: number, h: number, safe: ISafeArea): { x: number; y: number }
{
  return {
    x: Math.max(safe.left, Math.min(safe.right - w, x)),
    y: Math.max(safe.top, Math.min(safe.bottom - h, y)),
  };
}

/** Where the line from the safe area's middle towards (x, y) leaves the safe area. */
export function edgePoint(x: number, y: number, behind: boolean, safe: ISafeArea): { x: number; y: number; angle: number }
{
  const cx = (safe.left + safe.right) / 2, cy = (safe.top + safe.bottom) / 2;
  let dx = x - cx, dy = y - cy;
  if (behind) { dx = -dx; dy = -dy; }
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) dy = 1;
  const halfW = (safe.right - safe.left) / 2, halfH = (safe.bottom - safe.top) / 2;
  const scale = Math.min(dx === 0 ? Infinity : halfW / Math.abs(dx), dy === 0 ? Infinity : halfH / Math.abs(dy));
  return { x: cx + dx * scale, y: cy + dy * scale, angle: Math.atan2(dy, dx) * 180 / Math.PI };
}

// Tried in order: up and to the right of the anchor, then the other corners, then further up.
const Offsets: [number, number][] = [[18, -14], [-18, -14], [18, 14], [-18, 14], [18, -64], [-18, -64], [18, 64], [-18, 64]];

/**
 * Seats each callout near its anchor, inside the safe area and clear of the ones seated before it. A callout
 * whose anchor is off the screen, or behind the camera, is seated at the edge towards it, with an arrow.
 */
export function layoutCallouts(items: readonly ICalloutInput[], safe: ISafeArea): ICalloutPlace[]
{
  const taken: ISafeArea[] = [];
  const places: ICalloutPlace[] = [];
  for (const item of items)
  {
    const inside = !item.behind && item.x >= safe.left && item.x <= safe.right && item.y >= safe.top && item.y <= safe.bottom;
    const edge = inside ? null : edgePoint(item.x, item.y, item.behind, safe);
    const home = edge ?? { x: item.x, y: item.y };
    let best: { x: number; y: number } | null = null;
    for (const [dx, dy] of Offsets)
    {
      const x = home.x + (dx < 0 ? dx - item.w : dx);
      const y = home.y + (dy < 0 ? dy - item.h : dy);
      const clamped = clampBox(x, y, item.w, item.h, safe);
      const box = { left: clamped.x, top: clamped.y, right: clamped.x + item.w, bottom: clamped.y + item.h };
      if (!taken.some((one) => overlaps(one, box))) { best = clamped; break; }
    }
    if (best === null)
    {
      const x = home.x + 18, y = home.y - 14 - item.h;
      best = clampBox(x, y, item.w, item.h, safe);
    }
    taken.push({ left: best.x, top: best.y, right: best.x + item.w, bottom: best.y + item.h });
    places.push({ id: item.id, x: best.x, y: best.y, onScreen: inside, edge });
  }
  return places;
}
