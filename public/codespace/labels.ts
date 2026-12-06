import { S, ChosenFilePath } from "../core/state.js";
import { V3, scene, camera, canvas } from "../render/scene.js";
import { StableClaimer, type ICandidate, type IScreenBox } from "../core/declutter.js";
import { IsChanged, type Choice, trail } from "./designconst.js";
import { D, Hooks, overlay, type IPin } from "./designstate.js";

const tagSizes = new WeakMap<HTMLElement, { w: number; h: number }>();
let shownTags = new Set<string>();
let shownNames = new Set<string>();

function StepFiles(): Set<string>
{
  const index = D.hover.hoverStep ?? D.hover.chosenStep;
  const operation = trail.operation === null ? undefined : S.DESIGN.operations[trail.operation];
  return new Set(index === null || !operation ? [] : operation.steps[index]?.files ?? []);
}

const plainSizes = new WeakMap<HTMLElement, { w: number; h: number; key: string }>();
const ClaimTags = StableClaimer();
const ClaimNames = StableClaimer();
const ClaimPlain = StableClaimer();

function SizeOf(element: HTMLElement): { w: number; h: number }
{
  let size = tagSizes.get(element);
  if (size === undefined || size.w === 0)
  {
    size = { w: element.offsetWidth, h: element.offsetHeight };
    tagSizes.set(element, size);
  }
  return size;
}

function FocusedOperation(focus: Choice): (typeof S.DESIGN.operations)[string] | undefined
{
  if (focus !== null && focus.kind === "op")
  {
    return S.DESIGN.operations[focus.name];
  }
  if (trail.operation !== null)
  {
    return S.DESIGN.operations[trail.operation];
  }
  return undefined;
}

function TierOfFile(path: string, selected: string | null, inStep: Set<string>): number
{
  if (path === selected)
  {
    return 0;
  }
  if (inStep.has(path))
  {
    return 1;
  }
  if (IsChanged(path))
  {
    return 2;
  }
  return 3;
}

function TierOfName(name: string, focus: Choice, wired: Set<string>): number
{
  if (focus !== null && focus.kind === "datum" && focus.name === name)
  {
    return 0;
  }
  if (wired.has(name))
  {
    return 1;
  }
  return 2;
}

export function PlaceDesignLabels(): void
{
  if (overlay.hidden)
  {
    return;
  }
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const transform = scene.getTransformMatrix();
  const viewport = camera.viewport.toGlobal(width, height);
  const Project = (point: BABYLON.Vector3): BABYLON.Vector3 => V3.Project(point, BABYLON.Matrix.IdentityReadOnly, transform, viewport);
  const taken: IScreenBox[] = [];
  const files: { one: IPin; x: number; y: number; depth: number }[] = [];
  const names: { one: IPin; x: number; y: number; depth: number }[] = [];
  // Reads (sizes) come first and writes after, so a frame forces at most one layout.
  const placed: { one: IPin; p: BABYLON.Vector3 | null }[] = [];
  const plain: { one: IPin; p: BABYLON.Vector3 }[] = [];
  for (const one of D.pins.pins)
  {
    // A name that is put away is not drawn at all: no projection, no claiming, no transform. On a
    // repository of a few hundred operations most of the pins are put away on any one frame, so this
    // is where the frame goes; a pin that comes back is placed by the same call that reveals it.
    if (one.el.classList.contains("quiet") || one.el.style.display === "none")
    {
      if (one.el.style.visibility !== "hidden")
      {
        one.el.style.visibility = "hidden";
      }
      continue;
    }
    if (one.el.style.visibility !== "")
    {
      one.el.style.visibility = "";
    }
    const point = one.at();
    const p = point === null ? null : Project(point);
    placed.push({ one, p });
    if (p !== null && one.file === undefined && one.datum === undefined && one.offset === "-50%,-50%")
    {
      plain.push({ one, p });
    }
    else if (p !== null && (one.file !== undefined || one.datum !== undefined))
    {
      SizeOf(one.el);
    }
  }
  // The tray names (and any roof name a hover revealed) are the map's own furniture. A narrow canvas
  // packs the trays together, so they claim their boxes the way the file and data names do, and a name
  // that loses its place is culled rather than drawn over its neighbour.
  if (plain.length > 0)
  {
    const candidates: ICandidate[] = plain.map(({ one, p }) =>
    {
      const key = one.el.className + "|" + one.el.textContent;
      let size = plainSizes.get(one.el);
      if (size === undefined || size.key !== key || size.w === 0)
      {
        size = { w: one.el.offsetWidth, h: one.el.offsetHeight, key };
        plainSizes.set(one.el, size);
      }
      return { key, box: { left: p.x - size.w / 2, right: p.x + size.w / 2, top: p.y - size.h / 2, bottom: p.y + size.h / 2 }, tier: 0, shown: true, depth: p.z };
    });
    const kept = ClaimPlain(candidates, []);
    for (const { one } of plain)
    {
      one.el.classList.toggle("culled", !kept.has(one.el.className + "|" + one.el.textContent));
    }
    for (const candidate of candidates)
    {
      if (kept.has(candidate.key))
      {
        taken.push(candidate.box);
      }
    }
  }
  for (const { one, p } of placed)
  {
    if (p === null)
    {
      if (one.el.style.visibility !== "hidden")
      {
        one.el.style.visibility = "hidden";
      }
      continue;
    }
    if (one.el.style.visibility !== "")
    {
      one.el.style.visibility = "";
    }
    const transformText = "translate(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px) translate(" + one.offset + ")" + (one.angle ? " rotate(" + one.angle(Project).toFixed(1) + "deg)" : "");
    if (transformText !== one.last)
    {
      one.el.style.transform = transformText;
      one.last = transformText;
    }
    if (one.file !== undefined)
    {
      files.push({ one, x: p.x, y: p.y, depth: p.z });
    }
    else if (one.datum !== undefined)
    {
      names.push({ one, x: p.x, y: p.y, depth: p.z });
    }
  }
  if (files.length > 0)
  {
    const selected = ChosenFilePath();
    const inStep = StepFiles();
    const candidates: ICandidate[] = files.map(({ one, x, y, depth }) =>
    {
      const path = one.file as string;
      const size = SizeOf(one.el);
      return {
        key: path,
        box: { left: x - size.w / 2, right: x + size.w / 2, top: y - size.h, bottom: y },
        tier: TierOfFile(path, selected, inStep),
        shown: shownTags.has(path),
        depth,
      };
    });
    const kept = ClaimTags(candidates, taken);
    if (kept !== shownTags)
    {
      for (const { one } of files)
      {
        one.el.classList.toggle("culled", !kept.has(one.file as string));
      }
    }
    shownTags = kept;
  }
  if (names.length > 0)
  {
    const focus = D.hover.active ?? D.hover.hovered;
    const operation = FocusedOperation(focus);
    const wired = new Set([...(operation?.reads ?? []), ...(operation?.writes ?? [])]);
    const candidates: ICandidate[] = names.filter(({ one }) => !one.el.classList.contains("quiet")).map(({ one, x, y, depth }) =>
    {
      const name = one.datum as string;
      const size = SizeOf(one.el);
      return {
        key: name,
        box: { left: x - size.w / 2, right: x + size.w / 2, top: y + 16, bottom: y + 16 + size.h },
        tier: TierOfName(name, focus, wired),
        shown: shownNames.has(name),
        depth,
      };
    });
    const kept = ClaimNames(candidates, taken);
    if (kept !== shownNames)
    {
      for (const { one } of names)
      {
        one.el.classList.toggle("culled", !kept.has(one.datum as string));
      }
    }
    shownNames = kept;
  }
  D.open.projection?.Place(transform, viewport);
  Hooks.placeLeaders(transform, viewport);
}
