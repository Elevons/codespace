import { S, fileIndex } from "../core/state.js";
import { select, selectFile } from "./info.js";
import { renderOutliner } from "./outliner.js";

// The file or folder named in the address bar, if any, so a view can be shared or reloaded.
function pathFromHash(): string | null
{
  if (location.hash.length < 2) return null;
  try { return location.hash.slice(1).split("/").map((part) => decodeURIComponent(part)).join("/"); }
  catch { return null; }
}
function openPath(path: string): void
{
  const [nodeIndex, at] = fileIndex(path);
  if (nodeIndex >= 0) { selectFile(nodeIndex, at); return; }
  select(S.NODES.findIndex((n) => n.id === path));
}
window.addEventListener("codespace:built", () =>
{
  const path = pathFromHash();
  if (path !== null && S.selected < 0) openPath(path);
  renderOutliner();
});
window.addEventListener("hashchange", () =>
{
  const path = pathFromHash();
  if (path !== null) openPath(path);
});
