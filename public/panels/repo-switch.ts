// The repository switcher: point the map at another folder, keep the ones opened before, and say
// how much of the codebase is still undescribed. Describing it is an agent's job, with the CLI: this
// panel copies the command prompt for an agent outside, and the Chat panel (chat.ts) runs one inside.

import { Api } from "../net/endpoint.js";
import { Emit, On } from "../core/events.js";
import { CopyTextAsync } from "../core/state.js";
import { RequiredById } from "./dom.js";
import type { IIngestStatus } from "../data/ingest.js";

interface IRepoInfo
{
  name: string;
  root: string;
  recent: Array<{ name: string; root: string }>;
  pinned?: boolean;
  chat?: boolean;
}

interface IBrowseEntry
{
  name: string;
  path: string;
}

interface IBrowse
{
  path: string;
  parent: string | null;
  repository: boolean;
  folders: IBrowseEntry[];
}

interface IBrowseResponse extends IBrowse
{
  error?: string;
}

interface IErrorResponse
{
  error?: string;
}

const button = RequiredById<HTMLButtonElement>("repo");
const panel = RequiredById<HTMLDivElement>("repo-panel");
const form = RequiredById<HTMLFormElement>("repo-form");
const pathInput = RequiredById<HTMLInputElement>("repo-path");
const openButton = form.querySelector("button")!;
const errorNote = RequiredById<HTMLParagraphElement>("repo-error");
const ingest = RequiredById<HTMLDivElement>("repo-ingest");
const ingestNote = RequiredById<HTMLParagraphElement>("repo-ingest-note");
const copyButton = RequiredById<HTMLButtonElement>("repo-ingest-copy");
const runButton = RequiredById<HTMLButtonElement>("repo-ingest-run");
const refineButton = RequiredById<HTMLButtonElement>("repo-ingest-refine");
const promptBox = RequiredById<HTMLTextAreaElement>("repo-prompt");
const savedNote = RequiredById<HTMLParagraphElement>("repo-ingest-saved");
const recent = RequiredById<HTMLDivElement>("repo-recent");
const upButton = RequiredById<HTMLButtonElement>("repo-up");
const browsePath = RequiredById<HTMLParagraphElement>("repo-browse-path");
const browseList = RequiredById<HTMLDivElement>("repo-browse-list");
const deleteButton = RequiredById<HTMLButtonElement>("repo-delete-architecture");
const deleteConfirm = RequiredById<HTMLDivElement>("repo-delete-confirm");
const deleteQuestion = RequiredById<HTMLParagraphElement>("repo-delete-question");
const deleteYes = RequiredById<HTMLButtonElement>("repo-delete-yes");
const deleteCancel = RequiredById<HTMLButtonElement>("repo-delete-cancel");

let ingestPrompt = "";

let info: IRepoInfo | null = null;

let statusTimer: number | null = null;

let browsing: string | null = null;

let browsingParent: string | null = null;

// One word form for a count, so a singular and a plural read the same everywhere in the note.
function PluralForm(count: number, singular: string, plural: string): string
{
  return count === 1 ? singular : plural;
}

// The file, change, and folder counts that still need a description.
function IngestCountParts(status: IIngestStatus): string[]
{
  const countParts: string[] = [];
  if (status.files > 0)
  {
    countParts.push(status.files + PluralForm(status.files, " file", " files"));
  }
  if (status.changed > 0)
  {
    countParts.push(status.changed + " changed");
  }
  if (status.stale > 0)
  {
    countParts.push(status.stale + " gone");
  }
  if (status.incomplete > 0)
  {
    countParts.push(status.incomplete + " to fill in");
  }
  if (status.folders > 0)
  {
    countParts.push(status.folders + PluralForm(status.folders, " folder", " folders"));
  }
  return countParts;
}

// What the design pass still has to write or place.
function DesignRemainingParts(design: IIngestStatus["design"]): string[]
{
  const remainingParts: string[] = [];
  if (design.operations > 0)
  {
    remainingParts.push(design.operations + PluralForm(design.operations, " operation", " operations"));
  }
  if (design.data > 0)
  {
    remainingParts.push(design.data + PluralForm(design.data, " data entry", " data entries"));
  }
  const changedOperations = design.changedOperations ?? 0;
  const changedData = design.changedData ?? 0;
  if (changedOperations > 0)
  {
    remainingParts.push(changedOperations + PluralForm(changedOperations, " operation changed", " operations changed"));
  }
  if (changedData > 0)
  {
    remainingParts.push(changedData + " data changed");
  }
  if (design.unplaced > 0)
  {
    remainingParts.push(design.unplaced + PluralForm(design.unplaced, " file to place", " files to place"));
  }
  return remainingParts;
}

function DesignNoteText(design: IIngestStatus["design"]): string
{
  if (!design.started)
  {
    return "No operations written yet.";
  }
  const remainingParts = DesignRemainingParts(design);
  if (remainingParts.length === 0)
  {
    return "";
  }
  return remainingParts.join(" and ") + " to finish.";
}

// Once everything is described, the second pass says how many imports still point up the layers,
// and the design pass says what is left of the operations and data, all of which the ingest runs.
function UpToDateText(status: IIngestStatus): string
{
  const refine = status.refine;
  if (refine.remaining <= 0)
  {
    return "Up to date.";
  }
  const layerBreaks = refine.breaks;
  if (layerBreaks > 0)
  {
    return "Up to date. " + layerBreaks + PluralForm(layerBreaks, " layer break", " layer breaks") + " to refine.";
  }
  return "Up to date. Layers could be refined.";
}

function IngestNoteText(status: IIngestStatus): string
{
  const countParts = IngestCountParts(status);
  if (countParts.length > 0)
  {
    return (status.described > 0 ? "To update: " : "To describe: ") + countParts.join(" · ");
  }
  return [UpToDateText(status), DesignNoteText(status.design)].filter((text) => text.length > 0).join(" ");
}

function SyncIngestControls(status: IIngestStatus): void
{
  const refine = status.refine;
  const described = status.described;
  refineButton.hidden = status.remaining !== 0 || refine.remaining === 0;
  copyButton.hidden = status.remaining === 0 && described === 0;
  // Once there is a description the button stays, as Update Map, so an update can be run on demand at any
  // time: it picks up whatever changed, even when the page has not counted it yet.
  runButton.hidden = status.remaining === 0 && described === 0;
  runButton.textContent = described > 0 ? "Update Map" : "Ingest Codebase";
  runButton.title = described > 0 ? "Have the built-in agent bring the description, the layers, and the design up to date, in the chat" : "Have the built-in agent describe this repository, its layers, and its design, in the chat";
}

async function RefreshStatusAsync(): Promise<void>
{
  try
  {
    const status: IIngestStatus = await fetch(Api("ingest/status"), { cache: "no-cache" }).then((response) => response.json());
    ingest.hidden = false;
    ingestPrompt = status.prompt;
    savedNote.textContent = "The chat saves to .codespace/architecture.json as it goes.";
    ingestNote.textContent = IngestNoteText(status);
    SyncIngestControls(status);
  }
  catch
  {
    ingest.hidden = true;
  }
}

async function BrowseAsync(path: string | null): Promise<void>
{
  try
  {
    const response = await fetch(Api("browse", path === null ? {} : { path }), { cache: "no-cache" });
    const body: IBrowseResponse = await response.json();
    if (!response.ok)
    {
      throw new Error(body.error ?? "That folder cannot be listed.");
    }
    browsing = body.path;
    browsingParent = body.parent;
    pathInput.value = body.path;
    browsePath.textContent = body.path + (body.repository ? " · repository" : "");
    upButton.disabled = body.parent === null;
    browseList.replaceChildren();
    if (body.folders.length === 0)
    {
      const empty = document.createElement("p");
      empty.className = "hint empty";
      empty.textContent = "No folders inside.";
      browseList.append(empty);
    }
    for (const folder of body.folders)
    {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = folder.name + "/";
      item.title = folder.path;
      item.addEventListener("click", () => { void BrowseAsync(folder.path); });
      browseList.append(item);
    }
  }
  catch (error)
  {
    errorNote.textContent = error instanceof Error ? error.message : String(error);
    errorNote.hidden = false;
  }
}

function RenderRecentRepos(): void
{
  recent.replaceChildren();
  for (const entry of info?.recent ?? [])
  {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = entry.name + " — " + entry.root;
    item.title = "Open " + entry.root;
    item.addEventListener("click", () => { pathInput.value = entry.root; void OpenAsync(entry.root); });
    recent.append(item);
  }
}

async function RefreshInfoAsync(): Promise<void>
{
  const repoInfo: IRepoInfo = await fetch(Api("repo"), { cache: "no-cache" }).then((response) => response.json());
  info = repoInfo;
  // A page opened with ?repo= keeps to that repository, and a server run by a host with its own agent has no
  // chat, so the controls for either are taken away (style.css).
  document.body.classList.toggle("pinned", repoInfo.pinned === true);
  document.body.classList.toggle("no-chat", repoInfo.chat === false);
  const name = document.createElement("span");
  name.className = "repo-name";
  name.textContent = repoInfo.name;
  button.replaceChildren("Repo", name);
  button.title = repoInfo.root + (repoInfo.pinned ? "" : " — click to open another repository");
  pathInput.placeholder = repoInfo.root;
  RenderRecentRepos();
}

async function OpenAsync(path: string): Promise<void>
{
  errorNote.hidden = true;
  openButton.disabled = true;
  try
  {
    const response = await fetch(Api("repo"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
    const body: IErrorResponse = await response.json();
    if (!response.ok)
    {
      throw new Error(body.error ?? "That folder could not be opened.");
    }
    location.reload();
  }
  catch (error)
  {
    errorNote.textContent = error instanceof Error ? error.message : String(error);
    errorNote.hidden = false;
  }
  finally
  {
    openButton.disabled = false;
  }
}

async function DeleteArchitectureAsync(): Promise<void>
{
  errorNote.hidden = true;
  deleteYes.disabled = true;
  deleteCancel.disabled = true;
  try
  {
    const response = await fetch(Api("architecture"), { method: "DELETE", headers: { "Content-Type": "application/json" } });
    const body: IErrorResponse = await response.json();
    if (!response.ok)
    {
      throw new Error(body.error ?? "The architecture folder could not be deleted.");
    }
    location.reload();
  }
  catch (error)
  {
    errorNote.textContent = error instanceof Error ? error.message : String(error);
    errorNote.hidden = false;
  }
  finally
  {
    deleteYes.disabled = false;
    deleteCancel.disabled = false;
  }
}

function ShowPanel(): void
{
  document.getElementById("codeblock")!.hidden = true;
  errorNote.hidden = true;
  panel.hidden = false;
  button.classList.add("on");
  if (info !== null)
  {
    pathInput.value = info.root;
  }
  if (info?.pinned !== true)
  {
    pathInput.focus();
    pathInput.select();
    void BrowseAsync(browsing);
  }
  void RefreshStatusAsync();
  // An agent may describe the codebase from outside the page, which sends no event.
  if (statusTimer === null)
  {
    statusTimer = window.setInterval(() => { if (!panel.hidden) void RefreshStatusAsync(); }, 4000);
  }
}

function HidePanel(): void
{
  panel.hidden = true;
  button.classList.remove("on");
  AskDelete(false);
  if (statusTimer !== null)
  {
    clearInterval(statusTimer);
    statusTimer = null;
  }
}

button.addEventListener("click", (event) =>
{
  event.stopPropagation();
  if (panel.hidden)
  {
    ShowPanel();
  }
  else
  {
    HidePanel();
  }
});

// The code panel and the repository picker share the middle of the screen, so one closes the other.
On("codespace:close-repo", () =>
{
  if (!panel.hidden)
  {
    HidePanel();
  }
});

form.addEventListener("submit", (event) =>
{
  event.preventDefault();
  void OpenAsync(pathInput.value);
});

upButton.addEventListener("click", () =>
{
  if (browsingParent !== null)
  {
    void BrowseAsync(browsingParent);
  }
});

function AskDelete(asking: boolean): void
{
  deleteButton.hidden = asking;
  deleteConfirm.hidden = !asking;
  if (!asking)
  {
    return;
  }
  const architecturePath = info === null ? ".codespace" : info.root.replace(/\/+$/, "") + "/.codespace";
  deleteQuestion.textContent = `Delete ${architecturePath}? Its layers, subsystems, and summaries are lost, so the repository can be described again from nothing.`;
  deleteCancel.focus();
}

deleteButton.addEventListener("click", () => AskDelete(true));
deleteCancel.addEventListener("click", () => AskDelete(false));
deleteYes.addEventListener("click", () => void DeleteArchitectureAsync());

// Ingest hands the describing to the chat's agent: the server starts a new chat with the prompt,
// and the chat opens so its progress can be followed while the map fills in.
async function StartChatAsync(action: "describe" | "refine", sourceButton: HTMLButtonElement): Promise<void>
{
  sourceButton.disabled = true;
  try
  {
    const response = await fetch(Api("chat"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
    if (!response.ok)
    {
      const body: IErrorResponse = await response.json().catch(() => ({}));
      throw new Error(body.error ?? "The chat could not start.");
    }
    HidePanel();
    Emit("codespace:open-chat");
  }
  catch (error)
  {
    errorNote.textContent = (error as Error).message;
    errorNote.hidden = false;
  }
  finally
  {
    sourceButton.disabled = false;
  }
}

runButton.addEventListener("click", () => StartChatAsync("describe", runButton));

// Refine hands the second pass to the chat's agent the same way, on a repository already described.
refineButton.addEventListener("click", () => StartChatAsync("refine", refineButton));

copyButton.addEventListener("click", async () =>
{
  if (await CopyTextAsync(ingestPrompt))
  {
    copyButton.textContent = "Copied";
    setTimeout(() => { copyButton.textContent = "Copy prompt"; }, 1400);
    return;
  }
  // Nothing could reach the clipboard, so show the prompt to copy by hand.
  promptBox.value = ingestPrompt;
  promptBox.hidden = false;
  promptBox.focus();
  promptBox.select();
  copyButton.textContent = "Select above and copy";
});

// A click anywhere else closes the panel, and Escape does from the keyboard.
document.addEventListener("pointerdown", (event) =>
{
  if (!panel.hidden && !panel.contains(event.target as Node) && !button.contains(event.target as Node))
  {
    HidePanel();
  }
});
document.addEventListener("keydown", (event) =>
{
  if (event.key === "Escape" && !panel.hidden)
  {
    HidePanel();
    event.stopPropagation();
  }
});

// Describing the codebase happens while the page is open, so the count follows along.
On("codespace:architecture", () =>
{
  if (!panel.hidden)
  {
    void RefreshStatusAsync();
  }
});

void RefreshInfoAsync().catch(() => { button.textContent = "Repo: unavailable"; });
