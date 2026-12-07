import { QuietHex } from "../core/tags.js";
import { Chosen, S, ColorFor, MatchesFilters, NodeMatchesFilters } from "../core/state.js";
import { V3, scene, camera, canvas, labelLayer } from "./scene.js";
import { LabelOf, PlateLabel } from "../data/repo.js";
import { RouteFolderHues, RouteRuns, RunLine } from "./route.js";
import { BoxesOverlap, type IScreenBox } from "../core/declutter.js";
import { OpenDiffAsync } from "../panels/diff.js";

import { UpdateGauge, UpdateRail } from "./overlays.js";


interface ILabelItem
{
  key: string;
  text: string;
  pos: BABYLON.Vector3;
  cls: string;
  caption: string;
  priority: number;
  color: string;
  opacity: number;
  path?: string;      // set on a file's name: what the CHANGED chip opens
  changed?: boolean;  // whether that file differs from the last commit
  diffPaths?: string[];  // set on a folder's name: the changed files its roll-up chip opens
  chip?: string;      // the roll-up chip's text, e.g. "3 CHANGED"
}

// Past this many changed files the city stops naming each one and chips their folders instead.
const NamedChangesMax = 8;
// Pixels a chip adds to a label: its margin, padding and border around the text.
const ChipPadding = 16;
const ChipCharWidth = 5.6;

const labelPool: HTMLDivElement[] = [];

// What to name on screen: shallow folders and the chosen block's neighbourhood,
// the chosen folder's files once you are close, the file under the pointer, and
// every file that differs from the last commit.
// A traced code path's files are named in the step rail instead (see UpdateRail).
function CollectLabels(): ILabelItem[]
{
  const wanted: ILabelItem[] = [];
  const folderItems = new Map<string, ILabelItem>();
  const hues = RouteFolderHues();
  for (const [index, node] of S.NODES.entries())
  {
    if (node.hidden || node.cx === undefined)
    {
      continue;
    }
    const hue = hues.get(index);
    const filtered = !NodeMatchesFilters(index);
    const labelled = hue !== undefined || index === Chosen.node || (S.focusSet !== null && S.focusSet.has(index)) || (node.level ?? 0) <= 1;
    if (!labelled)
    {
      continue;
    }
    const position = new V3(node.cx, node.topY! + 0.5, node.cz!);
    const dim = filtered || (S.focusSet !== null && !S.focusSet.has(index) && hue === undefined);
    const routed = hue !== undefined && !filtered;
    const fallbackColor = filtered ? QuietHex : hue || ColorFor(node.layer);
    let cls = routed ? "folder routed" : "folder";
    let priority = dim ? 5 : 3;
    let color = index === Chosen.node ? "" : fallbackColor;
    if (index === Chosen.node)
    {
      cls = "folder sel";
      priority = 2;
    }
    else if (routed)
    {
      priority = 2;
    }
    const item: ILabelItem = { key: "d" + index, text: PlateLabel(node), pos: position, cls, caption: "", priority, color, opacity: dim ? 0.25 : 1 };
    wanted.push(item);
    folderItems.set(item.key, item);
  }

  // Each floor strip under the route's lane is named for its folder at its leading end.
  for (const [index, run] of RouteRuns().entries())
  {
    const node = S.NODES[run.node];
    if (node === undefined)
    {
      continue;
    }
    wanted.push({ key: "r" + index, text: LabelOf(node), pos: RunLine(run)[0], cls: "folder routed strip", caption: "", priority: 2, color: run.hue, opacity: 1 });
  }

  // File names: the chosen folder's files when close up, the file under the pointer, and every file that
  // differs from the last commit. A changed file is named without waiting for a pointer, so the Folders
  // view shows what changed the way the design view's buildings and projected tags do.
  const railed = S.trace !== null && S.trace.trace;
  let changedCount = 0;
  for (const record of S.fileRecords.values())
  {
    if ((S.FILE_CHANGES.get(record.path) ?? 0) > 0 && MatchesFilters(record.path))
    {
      changedCount++;
    }
  }
  const rollUp = changedCount > NamedChangesMax;
  const rolled = new Map<number, string[]>();
  for (const record of S.fileRecords.values())
  {
    const near = camera.radius < 40;
    const shown = S.trace !== null && S.trace.set.has(record.path);
    const hovered = record.path === Chosen.hovered;
    // A file that differs from the last commit carries the same CHANGED chip the design view shows on
    // its projected files, so the change is one click away in the city too.
    const changed = (S.FILE_CHANGES.get(record.path) ?? 0) > 0;
    if (railed && shown && !hovered)
    {
      continue;
    }
    const inChosen = record.node === Chosen.node;
    // Many changes: a file keeps its own chip only when pointed at, traced, or in the chosen folder.
    const chipped = changed && (!rollUp || hovered || shown || inChosen);
    if (changed && !chipped && MatchesFilters(record.path))
    {
      const list = rolled.get(record.node);
      if (list === undefined)
      {
        rolled.set(record.node, [record.path]);
      }
      else
      {
        list.push(record.path);
      }
    }
    const named = shown || hovered || chipped || (near && inChosen);
    if (!named)
    {
      continue;
    }
    // While a tag filter is on, dim every other file's name out of the way.
    if (!hovered && !MatchesFilters(record.path))
    {
      continue;
    }
    const position = record.shape.position.clone();
    position.y += record.shape.scaling.y / 2 + 0.12;
    const name = record.path.split("/").pop()!;
    const chosenFile = record.node === Chosen.node && record.file === Chosen.file;
    const tags = S.FILE_TAGS.get(record.path);
    // Only the file you chose or point at gets the tags line; the rest stay to one row.
    const caption = (chosenFile || hovered) && tags ? tags.join(" · ") : "";
    // A changed file's name outranks the routine ones, so its CHANGED chip wins the screen space it needs.
    const priority = hovered ? 0 : chosenFile ? 1 : chipped ? 2 : 4;
    wanted.push({ key: "f" + record.path, text: name, pos: position, caption, priority, cls: hovered ? "file hover" : "file", color: "", opacity: 1, path: record.path, changed: chipped });
  }

  // The rest of the changes are counted on their folder's label, one chip per folder.
  for (const [index, paths] of rolled)
  {
    const node = S.NODES[index];
    if (node === undefined || node.hidden || node.cx === undefined || !NodeMatchesFilters(index))
    {
      continue;
    }
    const chip = paths.length + " CHANGED";
    const existing = folderItems.get("d" + index);
    if (existing !== undefined)
    {
      existing.diffPaths = paths;
      existing.chip = chip;
      continue;
    }
    wanted.push({ key: "d" + index, text: PlateLabel(node), pos: new V3(node.cx, node.topY! + 0.5, node.cz!), cls: "folder", caption: "", priority: 2, color: ColorFor(node.layer), opacity: 1, diffPaths: paths, chip });
  }
  return wanted.sort((first, second) => first.priority - second.priority);
}


// One delegated listener serves every CHANGED chip. The labels are pooled and reused, so a listener per
// chip would pile up on the same element each time its markup was rebuilt.
let chipsWired = false;
function WireChips(): void
{
  if (chipsWired)
  {
    return;
  }
  chipsWired = true;
  labelLayer.addEventListener("click", (event) =>
  {
    const target = event.target as HTMLElement;
    const chip = target.closest?.("[data-diff]") as HTMLElement | null;
    if (chip === null || chip === undefined)
    {
      return;
    }
    event.stopPropagation();
    void OpenDiffAsync(chip.dataset.diff!.split("\n"));
  });
}

function UpdateLabels(): void
{
  WireChips();
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(width, height);
  let used = 0;
  // The screen boxes already claimed this frame, so names never pile up; the step rail goes first.
  const taken = UpdateRail(width, height, transform, viewport);
  taken.push(...UpdateGauge(width, height));
  for (const item of CollectLabels())
  {
    const projected = V3.Project(item.pos, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
    const onScreen = projected.z >= 0 && projected.z <= 1 && projected.x >= -80 && projected.x <= width + 80 && projected.y >= -30 && projected.y <= height + 30;
    if (!onScreen)
    {
      continue;
    }
    // Try the label with its caption, nudged a little up or down if its spot is crowded;
    // failing that, the name alone; failing that, it is left off this frame.
    const chipText = item.diffPaths !== undefined ? item.chip! : item.changed === true ? "CHANGED" : "";
    const chipWidth = chipText === "" ? 0 : chipText.length * ChipCharWidth + ChipPadding;
    const nameHalf = item.text.length * (item.cls.startsWith("file") ? 3.1 : 3.5) + 6 + chipWidth / 2;
    const fits = (candidate: IScreenBox): boolean => !taken.some((takenBox) => BoxesOverlap(candidate, takenBox));
    let caption = "";
    let box: IScreenBox | null = null;
    let shift = 0;
    const offsets = [0, -16, 16, -32, 32];
    const tries: [boolean, number][] = (item.caption ? [true, false] : [false]).flatMap((withCaption) => offsets.map((offset): [boolean, number] => [withCaption, offset]));
    for (const [withCaption, offset] of tries)
    {
      const half = withCaption ? Math.max(nameHalf, item.caption.length * 2.9 + 6) : nameHalf;
      const candidate = { left: projected.x - half, right: projected.x + half, top: projected.y + offset - (withCaption ? 30 : 17), bottom: projected.y + offset };
      if (fits(candidate))
      {
        box = candidate;
        caption = withCaption ? item.caption : "";
        shift = offset;
        break;
      }
    }
    if (box === null)
    {
      continue;
    }
    projected.y += shift;
    taken.push(box);
    let element = labelPool[used];
    if (element === undefined)
    {
      element = document.createElement("div");
      labelLayer.appendChild(element);
      labelPool.push(element);
    }
    used++;
    const signature = item.key + "|" + item.cls + "|" + item.text + "|" + caption + (item.changed ? "|changed" : "") + "|" + (item.chip ?? "");
    if (element.dataset.signature !== signature)
    {
      element.dataset.signature = signature;
      element.className = "label " + item.cls + (item.changed || item.diffPaths !== undefined ? " changed" : "");
      element.replaceChildren(document.createTextNode(item.text));
      if (item.changed === true && item.path !== undefined)
      {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chg";
        chip.textContent = "CHANGED";
        chip.title = "Show the change in " + item.path;
        chip.dataset.diff = item.path;
        element.appendChild(chip);
      }
      else if (item.diffPaths !== undefined)
      {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "chg";
        chip.textContent = item.chip!;
        chip.title = "Show the changes in " + item.diffPaths.length + " files here";
        chip.dataset.diff = item.diffPaths.join("\n");
        element.appendChild(chip);
      }
      if (caption !== "")
      {
        const line = document.createElement("small");
        line.textContent = caption;
        element.appendChild(line);
      }
    }
    element.style.color = item.color;
    element.style.opacity = String(item.opacity);
    element.style.transform = "translate(" + projected.x.toFixed(1) + "px," + projected.y.toFixed(1) + "px) translate(-50%,-100%)";
    element.style.display = "";
  }
  for (let index = used; index < labelPool.length; index++)
  {
    labelPool[index].style.display = "none";
  }
}

export { UpdateLabels };
