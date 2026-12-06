import { api } from "../net/endpoint.js";
import { pathIndex } from "../core/state.js";
import { selectFile } from "./info.js";
import { escapeHtml } from "./code.js";
import type { IShownFile } from "../data/shown.js";
import { changeView } from "../net/viewcall.js";
import { byId } from "./dom.js";

export type Tab = "recent" | "flows" | "history" | "health" | "agents";

// The tab modules reach byId through here as before; the definition now lives in dom.ts.
export { byId };

export const panel = byId<HTMLElement>("insight");
export const body = byId<HTMLElement>("insight-body");

// The open tab and the latest draw request, so a slow read cannot paint over a newer choice.
export const insight = { tab: "recent" as Tab, wanted: 0 };

// The shell draws the panel again after an action; the tab modules reach it through here.
export const hooks = { render: async (): Promise<void> => {} };

export async function getJson(path: string, query: Record<string, string> = {}): Promise<any>
{
  const response = await fetch(api(path, query), { cache: "no-cache" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "The server could not answer.");
  return data;
}

export async function post(path: string, payload: unknown): Promise<any>
{
  const response = await fetch(api(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  // A host that serves the map read only refuses every write, or does not pass it on at all.
  if (response.status === 404 || response.status === 405) throw new Error("This map is read only here, so flows cannot be saved or deleted. Open Codespace itself to change them.");
  if (!response.ok) throw new Error(data.error ?? "The server refused the change.");
  return data;
}

export async function draw(title: string, files: IShownFile[], trace = false, note = ""): Promise<void>
{
  const known = files.filter((file) => pathIndex().files.has(file.path));
  if (known.length === 0) return;
  await changeView({ type: "show", shown: { title, note, trace, files: known } });
}

export async function only(files: string[]): Promise<void>
{
  await changeView({ type: "isolate", files });
}

export function choose(path: string): void
{
  const spot = pathIndex().files.get(path);
  if (spot) selectFile(spot[0], spot[1]);
}

export function stat(value: number | string, label: string): string
{
  return '<div class="istat"><b>' + escapeHtml(String(value)) + "</b><span>" + escapeHtml(label) + "</span></div>";
}

export function fileRow(path: string, value: string, sub = "", name = path): string
{
  return '<button type="button" class="irow" data-path="' + escapeHtml(path) + '">' +
    '<span class="iname">' + escapeHtml(name) + '</span><span class="inum">' + escapeHtml(value) + "</span>" +
    (sub ? '<span class="isub">' + escapeHtml(sub) + "</span>" : "") + "</button>";
}

export function setHtml(element: HTMLElement, html: string): void
{
  if (element.dataset.h === html) return;
  element.dataset.h = html;
  element.innerHTML = html;
}
