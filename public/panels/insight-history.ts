import { S, PathIndex, Render as paintMap } from "../core/state.js";
import { EscapeHtml } from "./code.js";
import { BuildTimeline, HistoryHeat, type IHistoryCommit } from "../data/history.js";
import { PulseFile } from "../render/meshes.js";
import { body, DrawAsync, GetJsonAsync, insight, Stat } from "./insight-common.js";
import { ById } from "./dom.js";

let commits: IHistoryCommit[] = [];
let playTimer: number | null = null;

/* ---- history ---- */

// The highlight lives only while its tab is open, so it never outlives its controls.
function LeaveHistory(): void
{
  StopPlaying();
  if (S.history !== null)
  {
    S.history = null
    paintMap()
  }
}

function StopPlaying(): void
{
  if (playTimer !== null) window.clearInterval(playTimer);
  playTimer = null;
  const button = document.getElementById("history-play");
  if (button) button.textContent = "Play";
}

async function RenderHistoryAsync(requestId: number): Promise<void>
{
  const answer = (await GetJsonAsync("history")) as { commits?: IHistoryCommit[] };
  if (requestId !== insight.wanted) return;
  commits = answer.commits as IHistoryCommit[];
  if (commits.length === 0)
  {
    S.history = null;
    paintMap();
    body.innerHTML = '<p class="hint">No git history here. The map reads it from git log, so a folder outside git has none.</p>';
    return;
  }
  S.history = BuildTimeline(commits);
  S.historyAt = commits.length - 1;
  paintMap();
  PulseCommit();
  const most = Math.max(...commits.map((commit) => commit.files.length), 1);
  body.innerHTML =
    '<div class="istats" id="history-stats"></div>' +
    '<div class="hbars" id="history-bars">' + commits.map((commit, index) =>
    {
      return '<button type="button" class="hbar" data-at="' + index + '" style="height:' + Math.max(6, Math.round(Math.sqrt(commit.files.length / most) * 100)) + '%" title="' +
        EscapeHtml(commit.date + " · " + commit.subject + " · " + commit.files.length + " files") + '"></button>';
    }).join("") + "</div>" +
    '<div class="hscrub"><button type="button" class="iact" id="history-play" data-act="history-play">Play</button>' +
    '<input type="range" id="history-at" min="0" max="' + (commits.length - 1) + '" value="' + S.historyAt + '"></div>' +
    '<div class="hnow" id="history-now"></div>' +
    '<div class="iacts"><button type="button" class="iact" data-act="show-commit">Show this commit\'s files</button></div>' +
    '<p class="hint">Each file keeps the colour its mode gives it. One the commit touched is lit, brightest on that commit and fading over ten commits, and a green ring rises on its folder\'s floor as the scrubber lands on it. Renamed files keep their history under the name they have now.</p>';
  PaintHistory();
}

function PaintHistory(): void
{
  const commit = commits[S.historyAt];
  if (!commit || S.history === null) return;
  const known = PathIndex().files;
  let existing = 0;
  for (const path of known.keys())
  {
    if (HistoryHeat(S.history, path, S.historyAt) >= 0) existing++;
  }
  const touched = commit.files.filter((path) => known.has(path)).length;
  ById("history-stats").innerHTML = Stat(S.historyAt + 1 + " / " + commits.length, "commit") + Stat(existing, "files exist") + Stat(touched, "touched");
  ById("history-now").innerHTML = "<b>" + EscapeHtml(commit.date) + "</b>" + EscapeHtml(commit.subject);
  ById<HTMLInputElement>("history-at").value = String(S.historyAt);
  for (const [index, bar] of ById("history-bars").querySelectorAll<HTMLElement>(".hbar").entries())
  {
    bar.classList.toggle("now", index === S.historyAt);
    bar.classList.toggle("past", index < S.historyAt);
  }
}

// Rings the files of the commit under the scrubber, the way a live edit rings the files it touched.
function PulseCommit(): void
{
  const commit = commits[S.historyAt];
  if (!commit) return;
  for (const path of commit.files)
  {
    PulseFile(path);
  }
}

// Moves the scrubber, and rings the commit it lands on unless a drag is still in progress.
function GoToCommit(index: number, pulse = true): void
{
  S.historyAt = Math.max(0, Math.min(commits.length - 1, index));
  PaintHistory();
  paintMap();
  if (pulse) PulseCommit();
}

function TogglePlay(): void
{
  if (playTimer !== null)
  {
    StopPlaying()
    return
  }
  if (S.historyAt >= commits.length - 1) GoToCommit(0);
  ById("history-play").textContent = "Pause";
  playTimer = window.setInterval(() =>
  {
    if (S.historyAt >= commits.length - 1)
    {
      StopPlaying()
      return
    }
    GoToCommit(S.historyAt + 1);
  }, 450);
}

async function ShowCommitAsync(): Promise<void>
{
  const commit = commits[S.historyAt];
  if (commit)
  {
    await DrawAsync(commit.subject, commit.files.map((path) => ({ path, note: "" })), false, commit.date);
  }
}

export { LeaveHistory, RenderHistoryAsync, GoToCommit, PulseCommit, TogglePlay, ShowCommitAsync };
