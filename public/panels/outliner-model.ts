import { QuietHex } from "../core/tags.js";
import { S, ColorFor, ColorForSubsystem, IsFileVisible, MatchesFilters, MatchesTagFilter, PassesSlice, PathIndex, RevealFiles, SliceValue, SubsystemLabel } from "../core/state.js";
import { FolderColor, LabelFor } from "../core/rules.js";
import { MatchesQueryTerms } from "../core/filter.js";
import type { IFileSpot } from "../core/types.js";
import type { GroupAxis } from "../core/filter.js";
import { EscapeHtml } from "./code.js";

// Every file the map holds, in the order the folders were built.
function OutlineFiles(): IFileSpot[]
{
  return PathIndex().ordered;
}

function GroupLabel(axis: GroupAxis, value: string): string
{
  if (axis === "subsystem")
  {
    return SubsystemLabel(value);
  }
  if (axis === "layer")
  {
    return value === "" ? "no layer" : LabelFor(value);
  }
  return value === "" ? "(root)" : value + "/";
}

function GroupColor(axis: GroupAxis, value: string): string
{
  if (axis === "subsystem")
  {
    return ColorForSubsystem(value);
  }
  if (axis === "layer")
  {
    return value === "" ? QuietHex : ColorFor(value);
  }
  return FolderColor(value === "" ? "" : value + "/x");
}

// Whether the repository has any subsystems yet. Until it does, the Subsystem grouping and its chips
// would only name "unassigned", so both stay out of the panel.
function HasSubsystems(): boolean
{
  return S.SUBSYSTEMS.length > 0 || [...S.FILE_SUBSYSTEMS.values()].some((value) => value !== "");
}

// Whether the repository declares any layers. Until it does, the Layer grouping and its chips
// would only name "no layer", so both stay out of the panel.
function HasLayers(): boolean
{
  return S.LAYERS.length > 0;
}

function GroupKeys(axis: GroupAxis, present: string[]): string[]
{
  let known: readonly string[] = [...present].sort();
  if (axis === "subsystem")
  {
    known = S.SUBSYSTEMS;
  }
  else if (axis === "layer")
  {
    known = S.LAYERS;
  }
  const ordered = known.filter((value) => present.includes(value));
  for (const value of present)
  {
    if (!ordered.includes(value))
    {
      ordered.push(value);
    }
  }
  return ordered.filter((value, index) => ordered.indexOf(value) === index);
}

export function SliceSet(axis: GroupAxis): Set<string>
{
  return axis === "subsystem" ? S.outliner.subsystems : S.outliner.layers;
}

// Whether a file is drawn for the strip's purposes, ignoring one slice so that slice can count its
// own values. A folder eye or Extras being off keeps a file out of the count, as it does the scene.
function PassesSlices(path: string, skip: GroupAxis | null, eyes: boolean = true, crossed: boolean = true): boolean
{
  if (eyes && !IsFileVisible(path))
  {
    return false;
  }
  if (!crossed)
  {
    return MatchesTagFilter(path);
  }
  return PassesSlice(path, skip) && MatchesTagFilter(path);
}

function MatchesQuery(item: IFileSpot, terms: string[]): boolean
{
  return MatchesQueryTerms(item.path, S.FILE_SYMBOLS.get(item.path) ?? [], terms);
}

function ShownFiles(terms: string[]): IFileSpot[]
{
  return OutlineFiles().filter((item) => MatchesFilters(item.path) && MatchesQuery(item, terms));
}

// Wraps every part of a label a search matched, so the reason a row is listed is visible.
function MarkQuery(text: string, terms: string[]): string
{
  if (terms.length === 0)
  {
    return EscapeHtml(text);
  }
  const pattern = new RegExp(terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  let html = "";
  let lastIndex = 0;
  for (const match of text.matchAll(pattern))
  {
    if (match[0] === "")
    {
      continue;
    }
    html += EscapeHtml(text.slice(lastIndex, match.index)) + "<mark>" + EscapeHtml(match[0]) + "</mark>";
    lastIndex = match.index! + match[0].length;
  }
  return html + EscapeHtml(text.slice(lastIndex));
}

// Every file on the map, for the bulk all-or-none buttons.
function AllFilePaths(): string[]
{
  return PathIndex().ordered.map((spot) => spot.path);
}

// A value switched on brings its files back if an eye hid them, so a chosen slice always draws something.
function RevealValue(axis: GroupAxis, value: string): void
{
  RevealFiles(AllFilePaths().filter((path) => SliceValue(path, axis) === value && MatchesTagFilter(path) && !IsFileVisible(path)));
}

// Whether a selection names every value that has files, which is the same as naming none.
function CoversEvery(axis: GroupAxis, selectedValues: ReadonlySet<string>): boolean
{
  return AllFilePaths().every((path) => selectedValues.has(SliceValue(path, axis)));
}

// A subsystem switched on must be able to show its files: when the layers selected leave it with none,
// its layers are switched on too, and the same goes the other way for a layer and its subsystems. So a
// layer selection never locks the other subsystems out, and choosing one always draws something.
function ReachSlices(axis: GroupAxis): void
{
  const other: GroupAxis = axis === "subsystem" ? "layer" : "subsystem";
  const mine = axis === "subsystem" ? S.outliner.subsystems : S.outliner.layers;
  const theirs = other === "subsystem" ? S.outliner.subsystems : S.outliner.layers;
  if (mine.size === 0 || theirs.size === 0)
  {
    return;
  }
  const drawable = AllFilePaths().filter((path) => IsFileVisible(path) && MatchesTagFilter(path));
  for (const value of mine)
  {
    const files = drawable.filter((path) => SliceValue(path, axis) === value);
    if (files.length === 0 || files.some((path) => theirs.has(SliceValue(path, other))))
    {
      continue;
    }
    for (const path of files)
    {
      theirs.add(SliceValue(path, other));
    }
  }
  // A selection that names every value is the same as naming none, and reads more simply as "all".
  const everyOther = new Set(AllFilePaths().map((path) => SliceValue(path, other)));
  if ([...everyOther].every((value) => theirs.has(value)))
  {
    theirs.clear();
  }
}

// Which group rows are folded while a search is typed. A search opens every group so its matches
// show, but a fold made during it still works; this set is dropped when the search changes.
const searchFolds = new Set<string>();

// The folds that apply right now: the search's own while one is typed, otherwise the tree's.
function ActiveFolds(): Set<string>
{
  return S.outliner.query.trim() === "" ? S.outliner.collapsed : searchFolds;
}

function IsFolded(key: string): boolean
{
  return ActiveFolds().has(key);
}

export { OutlineFiles, GroupLabel, GroupColor, HasSubsystems, HasLayers, GroupKeys, PassesSlices, ShownFiles, MarkQuery, AllFilePaths, RevealValue, CoversEvery, ReachSlices, searchFolds, ActiveFolds, IsFolded };
