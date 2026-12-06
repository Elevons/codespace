import { Api } from "../net/endpoint.js";
import { PathIndex } from "../core/state.js";
import { SelectFile } from "./info.js";
import { EscapeHtml } from "./code.js";
import type { IShownFile } from "../data/shown.js";
import { ChangeViewAsync } from "../net/viewcall.js";
import { ById } from "./dom.js";

export type Tab = "recent" | "flows" | "history" | "health" | "agents";

export const panel = ById<HTMLElement>("insight");
export const body = ById<HTMLElement>("insight-body");

// The open tab and the latest draw request, so a slow read cannot paint over a newer choice.
export const insight = { tab: "recent" as Tab, wanted: 0 };

// The shell draws the panel again after an action; the tab modules reach it through here.
export const hooks = { render: async (): Promise<void> => {} };

export async function GetJsonAsync(path: string, query: Record<string, string> = {}): Promise<unknown>
{
  const response = await fetch(Api(path, query), { cache: "no-cache" });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? "The server could not answer.");
  return data;
}

export async function PostAsync(path: string, payload: unknown): Promise<unknown>
{
  const response = await fetch(Api(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  // A host that serves the map read only refuses every write, or does not pass it on at all.
  if (response.status === 404 || response.status === 405) throw new Error("This map is read only here, so flows cannot be saved or deleted. Open Codespace itself to change them.");
  if (!response.ok) throw new Error(data.error ?? "The server refused the change.");
  return data;
}

export async function DrawAsync(title: string, files: IShownFile[], trace = false, note = ""): Promise<void>
{
  const known = files.filter((file) => PathIndex().files.has(file.path));
  if (known.length === 0) return;
  await ChangeViewAsync({ type: "show", shown: { title, note, trace, files: known } });
}

export async function ShowOnlyAsync(files: string[]): Promise<void>
{
  await ChangeViewAsync({ type: "isolate", files });
}

export function ChooseFile(path: string): void
{
  const spot = PathIndex().files.get(path);
  if (spot !== undefined) SelectFile(spot[0], spot[1]);
}

export function Stat(value: number | string, label: string): string
{
  return '<div class="istat"><b>' + EscapeHtml(String(value)) + "</b><span>" + EscapeHtml(label) + "</span></div>";
}

export function FileRow(path: string, value: string, sub = "", name = path): string
{
  return '<button type="button" class="irow" data-path="' + EscapeHtml(path) + '">' +
    '<span class="iname">' + EscapeHtml(name) + '</span><span class="inum">' + EscapeHtml(value) + "</span>" +
    (sub ? '<span class="isub">' + EscapeHtml(sub) + "</span>" : "") + "</button>";
}

export function SetHtml(element: HTMLElement, html: string): void
{
  if (element.dataset.h === html) return;
  element.dataset.h = html;
  element.innerHTML = html;
}
