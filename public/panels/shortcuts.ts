import { S, CODESPACE_ALPHA, DEFAULT_ALPHA, filePath, hasFilters, isDesign } from "../core/state.js";
import { camera, frameBlock, frameFile, frameFolder } from "../render/scene.js";
import { centerView } from "../render/meshes.js";
import { select, selectFile } from "./info.js";
import { clearOutliner } from "./outliner-actions.js";
import { setHelp, toggleHelp } from "./help.js";
import { openSearch, searchInput } from "./search.js";

// Whether a keystroke is going into something the user is typing in, which keeps its keys.
function isTyping(target: EventTarget | null): boolean
{
  const element = target as HTMLElement | null;
  return !!element && (/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) || element.isContentEditable);
}

function resetView(): void
{
  camera.alpha = isDesign() ? CODESPACE_ALPHA : DEFAULT_ALPHA;
  centerView(false);
  select(-1);
}

// Glides to the chosen block, else the chosen file, else the chosen folder, close enough to read it.
function frameSelection(): void
{
  if (S.selected < 0) return;
  if (S.selectedFile >= 0)
  {
    const rec = S.fileRecords.get(filePath(S.selected, S.selectedFile));
    if (rec && (S.selectedBlock < 0 || !frameBlock(rec))) frameFile(rec);
    return;
  }
  frameFolder(S.NODES[S.selected], camera.radius);
}

// Steps through the chosen folder's files, wrapping at either end.
function stepFile(direction: number): void
{
  if (S.selected < 0) return;
  const n = S.NODES[S.selected];
  if (n.files.length === 0) return;
  const from = S.selectedFile < 0 ? (direction > 0 ? -1 : 0) : S.selectedFile;
  selectFile(S.selected, (from + direction + n.files.length) % n.files.length);
}

document.addEventListener("keydown", (event) =>
{
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
  {
    event.preventDefault();
    openSearch();
    return;
  }
  if (isTyping(event.target))
  {
    if (event.key === "Escape") searchInput.blur();
    return;
  }
  if (event.key === "/") { event.preventDefault(); openSearch(); return; }
  if (event.key === "r" || event.key === "R") { resetView(); return; }
  if (event.key === "f" || event.key === "F") { frameSelection(); return; }
  if (event.key === "[") { stepFile(-1); return; }
  if (event.key === "]") { stepFile(1); return; }
  if (event.key === "?") { event.preventDefault(); toggleHelp(); return; }
  if (event.key === "Escape")
  {
    setHelp(false);
    if (hasFilters()) { clearOutliner(false); return; }
    select(-1);
  }
});

export { resetView };
