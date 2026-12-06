// Where an agent's pointer lands, and how the pointers sit on the screen. Pure: the map describes what it
// draws as an IDrawn, and nothing here reads the scene, so the choices can be tested.

import { IsFolderPath } from "../data/activity.js";
import { BoxesOverlap } from "./declutter.js";

type AnchorKind = "file" | "folder" | "header" | "building" | "tray";

export interface IAnchor
{
  kind: AnchorKind;
  name: string;
  key: string;
}

interface INamingOperation { name: string; subsystem: string | null; shown: boolean }

export interface IDrawn
{
  campus: boolean;
  operation: string | null;
  subsystem: string | null;
  fileBox(path: string): boolean;
  folderBox(folder: string): boolean;
  headerOfFolder(folder: string): string | null;
  headerOf(path: string): string | null;
  operationsNaming(path: string): readonly INamingOperation[];
  hasTray(subsystem: string): boolean;
  subsystemOf(path: string): string | null;
  shown(path: string): boolean;
}

// A folder points at its tile on the city, else its header on the open projection, else the tray of the subsystem
// owning it; a folder above the subsystems, or spread over several, owns no tray and has no pointer.
function ResolveFolderAnchor(path: string, drawn: IDrawn): IAnchor | null
{
  const folder = path.replace(/\/+$/, "");
  if (folder === "")
  {
    return null;
  }
  if (!drawn.campus)
  {
    return drawn.folderBox(folder) ? { kind: "folder", name: folder, key: "folder:" + folder } : null;
  }
  if (drawn.operation !== null)
  {
    const header = drawn.headerOfFolder(folder);
    if (header !== null)
    {
      return { kind: "header", name: header, key: "header:" + header };
    }
  }
  const subsystem = drawn.subsystemOf(folder);
  return subsystem !== null && drawn.hasTray(subsystem) ? { kind: "tray", name: subsystem, key: "tray:" + subsystem } : null;
}

export function ResolveAnchor(path: string, drawn: IDrawn): IAnchor | null
{
  if (IsFolderPath(path))
  {
    return ResolveFolderAnchor(path, drawn);
  }
  if (!drawn.campus)
  {
    return drawn.fileBox(path) ? { kind: "file", name: path, key: "file:" + path } : null;
  }
  if (drawn.operation !== null)
  {
    if (drawn.fileBox(path))
    {
      return { kind: "file", name: path, key: "file:" + path };
    }
    const header = drawn.headerOf(path);
    if (header !== null)
    {
      return { kind: "header", name: header, key: "header:" + header };
    }
  }
  const naming = drawn.operationsNaming(path);
  if (naming.length > 0)
  {
    // The open operation's own building has sunk into its projection, so another one that names the file is pointed at.
    const shown = naming.filter((one) => one.shown && one.name !== drawn.operation);
    if (shown.length === 0)
    {
      return null;
    }
    const pick = (drawn.subsystem !== null ? shown.find((one) => one.subsystem === drawn.subsystem) : undefined) ?? shown[0];
    return { kind: "building", name: pick.name, key: "building:" + pick.name };
  }
  const subsystem = drawn.subsystemOf(path);
  if (subsystem !== null && drawn.hasTray(subsystem) && drawn.shown(path))
  {
    return { kind: "tray", name: subsystem, key: "tray:" + subsystem };
  }
  return null;
}

interface IRecent { path: string; weight: number; kind: string }

export interface IPointerGroup
{
  anchor: IAnchor;
  files: string[];
  kind: string;
  weight: number;
  cursor: boolean;
}

const MaxPointers = 3;

export function GroupPointers(recent: readonly IRecent[], cursor: string | null, anchorOf: (path: string) => IAnchor | null, limit = MaxPointers): IPointerGroup[]
{
  const groups: IPointerGroup[] = [];
  const byKey = new Map<string, IPointerGroup>();
  for (const one of recent)
  {
    if (one.weight <= 0)
    {
      continue;
    }
    const anchor = anchorOf(one.path);
    if (anchor === null)
    {
      continue;
    }
    const found = byKey.get(anchor.key);
    if (found !== undefined)
    {
      found.files.push(one.path);
      if (one.path === cursor)
      {
        found.cursor = true;
      }
      continue;
    }
    if (groups.length >= limit)
    {
      continue;
    }
    const made: IPointerGroup = { anchor, files: [one.path], kind: one.kind, weight: one.weight, cursor: one.path === cursor };
    byKey.set(anchor.key, made);
    groups.push(made);
  }
  for (const group of groups)
  {
    if (group.cursor)
    {
      group.weight = 1;
    }
  }
  return groups;
}

export function BaseName(path: string): string
{
  return IsFolderPath(path) ? path : path.split("/").pop() ?? path;
}

export function PointerTitle(agent: string, group: IPointerGroup, verb: string): { who: string; what: string; where: string }
{
  const oneFile = group.files.length === 1;
  const what = verb + " " + (oneFile ? BaseName(group.files[0]) : group.files.length + " files");
  const where = group.anchor.kind === "building" || group.anchor.kind === "tray" ? group.anchor.name : "";
  return { who: agent, what, where };
}

export interface ISafeArea { left: number; top: number; right: number; bottom: number }

export interface ICalloutInput
{
  id: string;
  x: number;
  y: number;
  behind: boolean;
  w: number;
  h: number;
}

interface ICalloutPlace
{
  id: string;
  x: number;
  y: number;
  onScreen: boolean;
  edge: { x: number; y: number; angle: number } | null;
}

function ClampBox(x: number, y: number, width: number, height: number, safe: ISafeArea): { x: number; y: number }
{
  return {
    x: Math.max(safe.left, Math.min(safe.right - width, x)),
    y: Math.max(safe.top, Math.min(safe.bottom - height, y)),
  };
}

export function EdgePoint(x: number, y: number, behind: boolean, safe: ISafeArea): { x: number; y: number; angle: number }
{
  const centerX = (safe.left + safe.right) / 2, centerY = (safe.top + safe.bottom) / 2;
  let deltaX = x - centerX, deltaY = y - centerY;
  if (behind)
  {
    deltaX = -deltaX;
    deltaY = -deltaY;
  }
  if (Math.abs(deltaX) < 1e-6 && Math.abs(deltaY) < 1e-6)
  {
    deltaY = 1;
  }
  const halfWidth = (safe.right - safe.left) / 2, halfHeight = (safe.bottom - safe.top) / 2;
  const scale = Math.min(deltaX === 0 ? Infinity : halfWidth / Math.abs(deltaX), deltaY === 0 ? Infinity : halfHeight / Math.abs(deltaY));
  return { x: centerX + deltaX * scale, y: centerY + deltaY * scale, angle: Math.atan2(deltaY, deltaX) * 180 / Math.PI };
}

// Tried in order: up and to the right of the anchor, then the other corners, then further up.
const Offsets: [number, number][] = [[18, -14], [-18, -14], [18, 14], [-18, 14], [18, -64], [-18, -64], [18, 64], [-18, 64]];

export function LayoutCallouts(items: readonly ICalloutInput[], safe: ISafeArea): ICalloutPlace[]
{
  const taken: ISafeArea[] = [];
  const places: ICalloutPlace[] = [];
  for (const item of items)
  {
    const inside = !item.behind && item.x >= safe.left && item.x <= safe.right && item.y >= safe.top && item.y <= safe.bottom;
    const edge = inside ? null : EdgePoint(item.x, item.y, item.behind, safe);
    const home = edge ?? { x: item.x, y: item.y };
    let best: { x: number; y: number } | null = null;
    for (const [offsetX, offsetY] of Offsets)
    {
      const x = home.x + (offsetX < 0 ? offsetX - item.w : offsetX);
      const y = home.y + (offsetY < 0 ? offsetY - item.h : offsetY);
      const clamped = ClampBox(x, y, item.w, item.h, safe);
      const box = { left: clamped.x, top: clamped.y, right: clamped.x + item.w, bottom: clamped.y + item.h };
      if (!taken.some((one) => BoxesOverlap(one, box)))
      {
        best = clamped;
        break;
      }
    }
    if (best === null)
    {
      const x = home.x + 18, y = home.y - 14 - item.h;
      best = ClampBox(x, y, item.w, item.h, safe);
    }
    taken.push({ left: best.x, top: best.y, right: best.x + item.w, bottom: best.y + item.h });
    places.push({ id: item.id, x: best.x, y: best.y, onScreen: inside, edge });
  }
  return places;
}
