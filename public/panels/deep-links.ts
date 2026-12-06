import { On } from "../core/events.js";
import { Chosen, S, FileIndex } from "../core/state.js";
import { Select, SelectFile } from "./info.js";
import { RenderOutliner } from "./outliner.js";

// The file or folder named in the address bar, if any, so a view can be shared or reloaded.
function PathFromHash(): string | null
{
  if (location.hash.length < 2)
  {
    return null;
  }
  try
  {
    return location.hash.slice(1).split("/").map((part) => decodeURIComponent(part)).join("/");
  }
  catch
  {
    return null;
  }
}

function OpenPath(path: string): void
{
  const [nodeIndex, fileIndexInNode] = FileIndex(path);
  if (nodeIndex >= 0)
  {
    SelectFile(nodeIndex, fileIndexInNode);
    return;
  }
  Select(S.NODES.findIndex((node) => node.id === path));
}

On("codespace:built", () =>
{
  const path = PathFromHash();
  if (path !== null && Chosen.node < 0)
  {
    OpenPath(path);
  }
  RenderOutliner();
});

window.addEventListener("hashchange", () =>
{
  const path = PathFromHash();
  if (path !== null)
  {
    OpenPath(path);
  }
});
