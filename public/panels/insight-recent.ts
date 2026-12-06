import { S, pathIndex, render as paintMap } from "../core/state.js";
import { body, fileRow, only, draw, stat } from "./insight-common.js";

function renderRecent(): void
{
  const changes = [...S.FILE_CHANGES.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const lines = changes.reduce((sum, [, count]) => sum + count, 0);
  // The tab lights the files it lists, by how much each one changed, and the rest of the map steps
  // back while it is open; with nothing changed there is nothing to light.
  S.changesOn = changes.length > 0;
  paintMap();
  if (changes.length === 0)
  {
    body.innerHTML = '<p class="hint">No file differs from the last commit. Work that is already committed is not listed.</p>';
    return;
  }
  body.innerHTML =
    '<div class="istats">' + stat(changes.length, "files changed") + stat(lines.toLocaleString(), "lines changed") + "</div>" +
    '<div class="iacts"><button type="button" class="iact" data-act="show-changes">Show changed files</button>' +
    '<button type="button" class="iact" data-act="only-changes">Only changed files</button></div>' +
    '<div class="ilist">' + changes.map(([path, count]) => fileRow(path, "+" + count)).join("") + "</div>" +
    '<p class="hint">Counted against HEAD with git, so an uncommitted file shows and a committed one does not.</p>';
}

// The light the Changes tab gives the files it lists lives only while the tab is open.
function leaveChanges(): void
{
  if (S.changesOn) { S.changesOn = false; paintMap(); }
}

function changedPaths(): string[]
{
  return [...S.FILE_CHANGES.entries()].sort((a, b) => b[1] - a[1]).map(([path]) => path).filter((path) => pathIndex().files.has(path));
}

async function showChanges(): Promise<void>
{
  const paths = changedPaths();
  if (paths.length === 0) return;
  await draw("Changed since HEAD", paths.map((path) => ({ path, note: "+" + S.FILE_CHANGES.get(path) + " lines" })));
}

async function onlyChanges(): Promise<void>
{
  await only(changedPaths());
}

export { renderRecent, leaveChanges, showChanges, onlyChanges };
