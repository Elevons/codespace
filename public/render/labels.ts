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
}

const labelPool: HTMLDivElement[] = [];

// What to name on screen: shallow folders and the chosen block's neighbourhood,
// the chosen folder's files once you are close, the file under the pointer, and
// every file that differs from the last commit.
// A traced code path's files are named in the step rail instead (see UpdateRail).
function CollectLabels(): ILabelItem[]
{
  const wanted: ILabelItem[] = [];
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
    wanted.push({ key: "d" + index, text: PlateLabel(node), pos: position, cls, caption: "", priority, color, opacity: dim ? 0.25 : 1 });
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
    const named = shown || hovered || changed || (near && record.node === Chosen.node);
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
    const priority = hovered ? 0 : chosenFile ? 1 : changed ? 2 : 4;
    wanted.push({ key: "f" + record.path, text: name, pos: position, caption, priority, cls: hovered ? "file hover" : "file", color: "", opacity: 1, path: record.path, changed });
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
    void OpenDiffAsync([chip.dataset.diff!]);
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
    const nameHalf = item.text.length * (item.cls.startsWith("file") ? 3.1 : 3.5) + 6;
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
    const signature = item.key + "|" + item.cls + "|" + item.text + "|" + caption + (item.changed ? "|changed" : "");
    if (element.dataset.signature !== signature)
    {
      element.dataset.signature = signature;
      element.className = "label " + item.cls + (item.changed ? " changed" : "");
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
