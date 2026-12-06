// The chat built into the map: a prompt box and the conversation above it. The server runs the
// agent in the repository being mapped; what it draws arrives on the map the usual way, and its
// reply streams in here as it is written. It keeps out of the way: closed, the Chat button (or the
// phone's Chat tab) only says when it is working or has a reply waiting. Open, a status line says
// what it is doing now, its steps fold into one line, and file names in a reply lead to the file.

import { Api } from "../net/endpoint.js";
import { Emit, On } from "../core/events.js";
import { S, IsPhone } from "../core/state.js";
import { EscapeHtml } from "../panels/code.js";
import { focusPath } from "../panels/view.js";
import { ById } from "../panels/dom.js";

import type { IChatLine as ChatLine, IChatState as ChatState } from "./chatwire.js";

const button = ById<HTMLButtonElement>("chat-btn");
const panel = ById<HTMLDivElement>("chat-panel");
const sheet = ById<HTMLElement>("msheet");
const tabBadge = document.querySelector<HTMLElement>('#mtabs [data-tab="chat"] .mbadge');
const modelNote = ById<HTMLParagraphElement>("chat-model");
const history = ById<HTMLSelectElement>("chat-history");
const newButton = ById<HTMLButtonElement>("chat-new");
const closeButton = ById<HTMLButtonElement>("chat-close");
const status = ById<HTMLDivElement>("chat-status");
const statusText = ById<HTMLSpanElement>("chat-status-text");
const statusTime = ById<HTMLSpanElement>("chat-status-time");
const log = ById<HTMLDivElement>("chat-log");
const form = ById<HTMLFormElement>("chat-form");
const input = ById<HTMLTextAreaElement>("chat-input");
const sendButton = ById<HTMLButtonElement>("chat-send");

const STARTERS = [
  "Give me a short tour of this repository on the map",
  "Trace how the main entry point starts up",
  "Describe the files the map doesn't know yet",
];

let lines: ChatLine[] = [];
let busy = false;
let available = true;
let unread = false;
let doing = "";
let startedAt = 0;
let clock = 0;

function IsVisible(): boolean
{
  return IsPhone() ? !sheet.hidden && sheet.dataset.pane === "chat" : !panel.hidden;
}

/* ------------------------------------------------------- tool words ---- */

const DONE: Record<string, string> = { read: "Read", bash: "Ran", grep: "Searched for", find: "Looked for", ls: "Listed", edit: "Edited", write: "Wrote" };
const DOING: Record<string, string> = { read: "Reading", bash: "Running", grep: "Searching for", find: "Looking for", ls: "Listing", edit: "Editing", write: "Writing" };

function MapAction(line: ChatLine): string
{
  if (line.tool !== "bash" || !/\/api\/view\b/.test(line.text))
  {
    return "";
  }
  if (/"action"\s*:\s*"clear"/.test(line.text))
  {
    return "Cleared the map";
  }
  if (/"action"\s*:\s*"focus"/.test(line.text))
  {
    return "Moved the map";
  }
  return "Drew on the map";
}

function StepText(line: ChatLine, words: Record<string, string>): string
{
  const action = MapAction(line);
  if (action !== "")
  {
    return action;
  }
  return (words[line.tool ?? ""] ?? line.tool ?? "") + " " + line.text;
}

/* ------------------------------------------------------------- text ---- */

function KnownPath(text: string): string
{
  const path = text.trim().replace(/^\.\//, "").replace(/:\d+(:\d+)?$/, "");
  return S.fileRecords.has(path) ? path : "";
}

function RenderText(text: string): string
{
  return text.split(/```[^\n]*\n?([\s\S]*?)(?:```|$)/g).map((part, index) =>
  {
    if (index % 2 === 1)
    {
      return "<pre>" + EscapeHtml(part.replace(/\n$/, "")) + "</pre>";
    }
    return part.split("\n").map((raw) =>
    {
      const line = EscapeHtml(raw)
        .replace(/`([^`]+)`/g, (_, code: string) =>
        {
          const path = KnownPath(code.replace(/&amp;/g, "&"));
          return path ? '<code class="path" data-path="' + EscapeHtml(path) + '" title="Show on the map">' + code + "</code>" : "<code>" + code + "</code>";
        })
        .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
      if (/^#{1,6}\s/.test(raw))
      {
        return '<p class="h">' + line.replace(/^#{1,6}\s/, "") + "</p>";
      }
      if (/^\s*([-*]|\d+\.)\s/.test(raw))
      {
        return '<p class="li">' + line.replace(/^\s*([-*]|\d+\.)\s/, (marker) => '<span class="mk">' + (/\d/.test(marker) ? marker.trim() : "•") + "</span>") + "</p>";
      }
      return line.trim() ? "<p>" + line + "</p>" : "";
    }).join("");
  }).join("");
}

/* ----------------------------------------------------------- drawing ---- */

// The conversation, newest at the bottom: the person's messages, the replies, a folded line for
// each run of steps, and a line of its own whenever the map was drawn on. It stays scrolled to
// the bottom unless the reader has scrolled up.
function RenderLog(): void
{
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (lines.length === 0)
  {
    log.innerHTML = '<p class="hint">Ask about the code, or ask it to trace something on the map.</p>' +
      '<div class="starters">' + STARTERS.map((text) => '<button type="button" class="starter">' + EscapeHtml(text) + "</button>").join("") + "</div>";
    return;
  }

  const html: string[] = [];
  let steps: ChatLine[] = [];
  const Flush = (last: boolean): void =>
  {
    if (steps.length === 0)
    {
      return;
    }
    const failed = steps.filter((step) => step.role === "error").length;
    const summary = (last && busy ? "Working through " : "Took ") + steps.length + (steps.length === 1 ? " step" : " steps") +
      (failed ? ' <span class="bad">· ' + failed + " failed</span>" : "");
    html.push('<details class="csteps"><summary>' + summary + "</summary>" +
      steps.map((step) => '<div class="cstep' + (step.role === "error" ? " failed" : "") + '">' + EscapeHtml(StepText(step, DONE)) + "</div>").join("") +
      "</details>");
    steps = [];
  };
  for (const [index, line] of lines.entries())
  {
    const isStep = line.role === "tool" || (line.role === "error" && line.tool !== undefined);
    if (isStep)
    {
      steps.push(line);
      const action = MapAction(line);
      if (action !== "" && line.role !== "error")
      {
        Flush(false);
        html.push('<div class="cline map"><span>' + action + '</span><button type="button" class="see">See it</button></div>');
      }
      continue;
    }
    Flush(index === lines.length - 1);
    if (line.role === "assistant")
    {
      html.push('<div class="cline assistant">' + RenderText(line.text) + "</div>");
    }
    else
    {
      html.push('<div class="cline ' + line.role + '">' + EscapeHtml(line.text) + "</div>");
    }
  }
  Flush(true);
  log.innerHTML = html.join("");
  if (atBottom || busy)
  {
    log.scrollTop = log.scrollHeight;
  }
}

// The line under the header while a reply is under way: what it is doing now, and for how long.
function RenderStatus(): void
{
  status.hidden = !busy;
  if (!busy)
  {
    clearInterval(clock);
    clock = 0;
    return;
  }
  statusText.textContent = doing || "Thinking…";
  const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  statusTime.textContent = seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
  if (clock === 0)
  {
    clock = window.setInterval(RenderStatus, 1000);
  }
}

// The Chat button and the phone's tab say when the chat is working or has a reply waiting.
function RenderSignals(): void
{
  let state = "";
  if (busy)
  {
    state = "working";
  }
  else if (unread)
  {
    state = "unread";
  }
  button.dataset.state = state;
  let title = "Talk to the agent about this repository";
  if (busy)
  {
    title = "The agent is working";
  }
  else if (unread)
  {
    title = "A reply is waiting";
  }
  button.title = title;
  if (tabBadge !== null)
  {
    tabBadge.hidden = state === "";
    tabBadge.classList.toggle("working", busy);
  }
}

function RenderControls(): void
{
  sendButton.textContent = busy ? "Stop" : "Send";
  sendButton.classList.toggle("stop", busy);
  sendButton.disabled = !available && !busy;
  input.disabled = !available;
  history.disabled = busy;
  newButton.disabled = busy;
  RenderStatus();
  RenderSignals();
}

/* ----------------------------------------------------------- server ---- */

async function PostAsync(body: Record<string, unknown>): Promise<boolean>
{
  const response = await fetch(Api("chat"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (response !== null && response.ok)
  {
    return true;
  }
  const error = response !== null ? ((await response.json().catch(() => ({}))) as { error?: string }).error : "The server could not be reached.";
  const message = error === undefined || error === "" ? "That did not work." : error;
  lines.push({ role: "error", text: message });
  RenderLog();
  return false;
}

// Reads the whole chat back from the server, which holds the truth once a reply has ended.
async function LoadAsync(): Promise<void>
{
  const response = await fetch(Api("chat"), { cache: "no-store" }).catch(() => null);
  if (response === null || !response.ok)
  {
    // A server started before the chat existed has no /api/chat at all, so say to restart it.
    // A server without the chat, or a page on a repository opened with ?repo=, says why in its error.
    const said = response !== null ? ((await response.json().catch(() => ({}))) as { error?: string }).error ?? "" : "";
    let error = "";
    if (response === null)
    {
      error = "The server could not be reached.";
    }
    else if (said !== "")
    {
      error = said;
    }
    else if (response.status === 404)
    {
      error = "This server has no chat yet. Restart it (npm start) to load the chat.";
    }
    available = false;
    modelNote.textContent = error !== "" ? error : "The chat is not available.";
    modelNote.classList.add("problem");
    RenderControls();
    return;
  }
  const state = (await response.json()) as ChatState;
  available = state.problem === "";
  if (state.busy && !busy)
  {
    startedAt = Date.now();
  }
  busy = state.busy;
  lines = state.lines;
  // "model at https://host/path" reads as "model · host"; the full address is in the tooltip.
  modelNote.textContent = state.problem !== "" ? state.problem : state.model.replace(/ at https?:\/\/([^/]+).*$/, " · $1");
  modelNote.title = state.problem !== "" ? state.problem : state.model;
  modelNote.classList.toggle("problem", state.problem !== "");
  history.innerHTML = '<option value="">' + (state.current ? "This chat" : "New chat") + "</option>" +
    state.chats.filter((chat) => chat.id !== state.current)
      .map((chat) => '<option value="' + EscapeHtml(chat.id) + '">' + EscapeHtml(chat.title) + "</option>").join("");
  history.hidden = state.chats.length === 0;
  RenderControls();
  RenderLog();
}

/* ----------------------------------------------------------- events ---- */

// The reply as it is written, passed on from the map's event stream (view.ts).
On("codespace:chat", (chat) =>
{
  if (chat.kind === "start")
  {
    busy = true;
    startedAt = Date.now();
    doing = "";
    RenderControls();
  }
  else if (chat.kind === "text")
  {
    doing = "Writing the reply";
    const last: ChatLine | undefined = lines[lines.length - 1];
    if (last !== undefined && last.role === "assistant")
    {
      last.text += chat.delta;
    }
    else
    {
      lines.push({ role: "assistant", text: chat.delta });
    }
  }
  else if (chat.kind === "tool")
  {
    const line: ChatLine = { role: "tool", tool: chat.name, text: chat.detail };
    lines.push(line);
    doing = StepText(line, DOING);
  }
  else if (chat.kind === "tool-end")
  {
    if (chat.error)
    {
      const failed = [...lines].reverse().find((line) => line.role === "tool" && line.tool === chat.name);
      if (failed !== undefined)
      {
        failed.role = "error";
      }
    }
    doing = "Thinking…";
  }
  else if (chat.kind === "end")
  {
    busy = false;
    doing = "";
    if (!IsVisible())
    {
      unread = true;
    }
    LoadAsync();
    return;
  }
  else if (chat.kind === "changed")
  {
    LoadAsync();
    return;
  }
  RenderStatus();
  RenderLog();
});

form.addEventListener("submit", async (event) =>
{
  event.preventDefault();
  if (busy)
  {
    await PostAsync({ action: "stop" });
    return;
  }
  const text = input.value.trim();
  if (text === "")
  {
    return;
  }
  input.value = "";
  lines.push({ role: "user", text });
  busy = true;
  startedAt = Date.now();
  doing = "";
  RenderControls();
  RenderLog();
  if (!(await PostAsync({ action: "send", text })))
  {
    busy = false;
    RenderControls();
    RenderLog();
  }
});

// Enter sends and Shift+Enter starts a new line; on a phone the keyboard's own key adds a line.
input.addEventListener("keydown", (event) =>
{
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !IsPhone())
  {
    event.preventDefault();
    form.requestSubmit();
  }
  else if (event.key === "Escape" && !IsPhone())
  {
    SetOpen(false);
  }
});

// A starter fills the box rather than sending, so it can be edited first; a path leads to its file;
// "See it" on a phone closes the sheet so the map shows.
log.addEventListener("click", (event) =>
{
  const target = event.target as HTMLElement;
  const starter = target.closest(".starter");
  if (starter !== null)
  {
    input.value = starter.textContent ?? "";
    input.focus();
    return;
  }
  const path = target.closest<HTMLElement>("code.path");
  if (path !== null)
  {
    focusPath(path.dataset.path!);
    Emit("codespace:see-map");
    return;
  }
  if (target.closest(".see") !== null)
  {
    Emit("codespace:see-map");
  }
});

newButton.addEventListener("click", () =>
{
  PostAsync({ action: "new" });
  input.focus();
});
history.addEventListener("change", () =>
{
  if (history.value !== "")
  {
    PostAsync({ action: "open", id: history.value });
  }
});

function SetOpen(open: boolean): void
{
  panel.hidden = !open;
  button.classList.toggle("on", open);
  document.body.classList.toggle("chat-open", open && !IsPhone());
  // The chat shares the right column, so it needs the outliner beside it rather than the tab that replaced it.
  if (open && document.body.classList.contains("outliner-hidden"))
  {
    document.getElementById("outliner-show")?.click();
  }
  if (open)
  {
    unread = false;
    LoadAsync();
    input.focus();
  }
  RenderSignals();
}
button.addEventListener("click", () => SetOpen(panel.hidden));
closeButton.addEventListener("click", () => SetOpen(false));

// Another panel can open the chat, as Ingest Codebase does; on a phone mobile.ts opens its tab instead.
On("codespace:open-chat", () =>
{
  if (!IsPhone())
  {
    SetOpen(true);
  }
});

// On a phone the chat is a tab (mobile.ts); opening it reads the chat and clears the waiting dot.
On("codespace:pane", (pane) =>
{
  if (pane !== "chat")
  {
    return;
  }
  unread = false;
  LoadAsync();
});

// Knowing early whether a reply is under way lets the button say so before the panel is opened.
LoadAsync();
