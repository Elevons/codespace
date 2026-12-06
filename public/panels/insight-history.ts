import { S, pathIndex, render as paintMap } from "../core/state.js";
import { escapeHtml } from "./code.js";
import { buildTimeline, historyHeat, type IHistoryCommit } from "../data/history.js";
import { pulseFile } from "../render/meshes.js";
import { body, byId, draw, getJson, insight, stat } from "./insight-common.js";

let commits: IHistoryCommit[] = [];
let playTimer: number | null = null;

/* ---- history ---- */

// The highlight lives only while its tab is open, so it never outlives its controls.
function leaveHistory(): void
{
  stopPlaying();
  if (S.history !== null) { S.history = null; paintMap(); }
}

function stopPlaying(): void
{
  if (playTimer !== null) window.clearInterval(playTimer);
  playTimer = null;
  const button = document.getElementById("history-play");
  if (button) button.textContent = "Play";
}

async function renderHistory(mine: number): Promise<void>
{
  const answer = await getJson("history");
  if (mine !== insight.wanted) return;
  commits = answer.commits as IHistoryCommit[];
  if (commits.length === 0)
  {
    S.history = null;
    paintMap();
    body.innerHTML = '<p class="hint">No git history here. The map reads it from git log, so a folder outside git has none.</p>';
    return;
  }
  S.history = buildTimeline(commits);
  S.historyAt = commits.length - 1;
  paintMap();
  pulseCommit();
  const most = Math.max(...commits.map((commit) => commit.files.length), 1);
  body.innerHTML =
    '<div class="istats" id="history-stats"></div>' +
    '<div class="hbars" id="history-bars">' + commits.map((commit, index) =>
      '<button type="button" class="hbar" data-at="' + index + '" style="height:' + Math.max(6, Math.round(Math.sqrt(commit.files.length / most) * 100)) + '%" title="' +
      escapeHtml(commit.date + " · " + commit.subject + " · " + commit.files.length + " files") + '"></button>').join("") + "</div>" +
    '<div class="hscrub"><button type="button" class="iact" id="history-play" data-act="history-play">Play</button>' +
    '<input type="range" id="history-at" min="0" max="' + (commits.length - 1) + '" value="' + S.historyAt + '"></div>' +
    '<div class="hnow" id="history-now"></div>' +
    '<div class="iacts"><button type="button" class="iact" data-act="show-commit">Show this commit\'s files</button></div>' +
    '<p class="hint">Each file keeps the colour its mode gives it. One the commit touched is lit, brightest on that commit and fading over ten commits, and a green ring rises on its folder\'s floor as the scrubber lands on it. Renamed files keep their history under the name they have now.</p>';
  paintHistory();
}

function paintHistory(): void
{
  const commit = commits[S.historyAt];
  if (!commit || !S.history) return;
  const known = pathIndex().files;
  let existing = 0;
  for (const path of known.keys()) if (historyHeat(S.history, path, S.historyAt) >= 0) existing++;
  const touched = commit.files.filter((path) => known.has(path)).length;
  byId("history-stats").innerHTML = stat(S.historyAt + 1 + " / " + commits.length, "commit") + stat(existing, "files exist") + stat(touched, "touched");
  byId("history-now").innerHTML = "<b>" + escapeHtml(commit.date) + "</b>" + escapeHtml(commit.subject);
  byId<HTMLInputElement>("history-at").value = String(S.historyAt);
  byId("history-bars").querySelectorAll<HTMLElement>(".hbar").forEach((bar, index) =>
  {
    bar.classList.toggle("now", index === S.historyAt);
    bar.classList.toggle("past", index < S.historyAt);
  });
}

// Rings the files of the commit under the scrubber, the way a live edit rings the files it touched.
function pulseCommit(): void
{
  const commit = commits[S.historyAt];
  if (!commit) return;
  for (const path of commit.files) pulseFile(path);
}

// Moves the scrubber, and rings the commit it lands on unless a drag is still in progress.
function goToCommit(index: number, pulse = true): void
{
  S.historyAt = Math.max(0, Math.min(commits.length - 1, index));
  paintHistory();
  paintMap();
  if (pulse) pulseCommit();
}

function togglePlay(): void
{
  if (playTimer !== null) { stopPlaying(); return; }
  if (S.historyAt >= commits.length - 1) goToCommit(0);
  byId("history-play").textContent = "Pause";
  playTimer = window.setInterval(() =>
  {
    if (S.historyAt >= commits.length - 1) { stopPlaying(); return; }
    goToCommit(S.historyAt + 1);
  }, 450);
}

async function showCommit(): Promise<void>
{
  const commit = commits[S.historyAt];
  if (commit) await draw(commit.subject, commit.files.map((path) => ({ path, note: "" })), false, commit.date);
}

export { leaveHistory, renderHistory, goToCommit, pulseCommit, togglePlay, showCommit };
