import { Chosen, S, CODESPACE_ALPHA, DEFAULT_ALPHA, FilePath, HasFilters, IsDesign } from "../core/state.js";
import { camera, FrameBlock, FrameFile, FrameFolder } from "../render/scene.js";
import { CenterView } from "../render/meshes.js";
import { Select, SelectFile } from "./info.js";
import { ClearOutliner } from "./outliner-actions.js";
import { SetHelp, ToggleHelp } from "./help.js";
import { OpenSearch, searchInput } from "./search.js";

// Whether a keystroke is going into something the user is typing in, which keeps its keys.
function IsTyping(target: EventTarget | null): boolean
{
  const element = target as HTMLElement | null;
  return element !== null && (/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) || element.isContentEditable);
}

function ResetView(): void
{
  camera.alpha = IsDesign() ? CODESPACE_ALPHA : DEFAULT_ALPHA;
  CenterView(false);
  Select(-1);
}

// Glides to the chosen block, else the chosen file, else the chosen folder, close enough to read it.
function FrameSelection(): void
{
  if (Chosen.node < 0)
  {
    return;
  }
  if (Chosen.file >= 0)
  {
    const fileRecord = S.fileRecords.get(FilePath(Chosen.node, Chosen.file));
    if (fileRecord !== undefined && (Chosen.block < 0 || !FrameBlock(fileRecord)))
    {
      FrameFile(fileRecord);
    }
    return;
  }
  FrameFolder(S.NODES[Chosen.node], camera.radius);
}

// Steps through the chosen folder's files, wrapping at either end.
function StepFile(direction: number): void
{
  if (Chosen.node < 0)
  {
    return;
  }
  const folderNode = S.NODES[Chosen.node];
  if (folderNode.files.length === 0)
  {
    return;
  }
  let startFileIndex = Chosen.file;
  if (startFileIndex < 0)
  {
    startFileIndex = direction > 0 ? -1 : 0;
  }
  SelectFile(Chosen.node, (startFileIndex + direction + folderNode.files.length) % folderNode.files.length);
}

document.addEventListener("keydown", (event) =>
{
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
  {
    event.preventDefault();
    OpenSearch();
    return;
  }
  if (IsTyping(event.target))
  {
    if (event.key === "Escape")
    {
      searchInput.blur();
    }
    return;
  }
  if (event.key === "/")
  {
    event.preventDefault();
    OpenSearch();
    return;
  }
  if (event.key === "r" || event.key === "R")
  {
    ResetView();
    return;
  }
  if (event.key === "f" || event.key === "F")
  {
    FrameSelection();
    return;
  }
  if (event.key === "[")
  {
    StepFile(-1);
    return;
  }
  if (event.key === "]")
  {
    StepFile(1);
    return;
  }
  if (event.key === "?")
  {
    event.preventDefault();
    ToggleHelp();
    return;
  }
  if (event.key === "Escape")
  {
    SetHelp(false);
    if (HasFilters())
    {
      ClearOutliner(false);
      return;
    }
    Select(-1);
  }
});

export { ResetView };
