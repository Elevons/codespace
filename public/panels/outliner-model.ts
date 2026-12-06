import { QuietHex } from "../core/tags.js";
import { S, colorFor, colorForSubsystem, isFileVisible, matchesFilters, matchesTagFilter, passesSlice, pathIndex, revealFiles, sliceValue, subsystemLabel } from "../core/state.js";
import { folderColor, labelFor } from "../core/rules.js";
import { matchesQueryTerms } from "../core/filter.js";
import type { FileSpot } from "../core/types.js";
import type { GroupAxis } from "../core/filter.js";
import { escapeHtml } from "./code.js";

// Every file the map holds, in the order the folders were built.
function outlineFiles(): FileSpot[]
{
  return pathIndex().ordered;
}

function groupLabel(axis: GroupAxis, value: string): string
{
  if (axis === "subsystem") return subsystemLabel(value);
  if (axis === "layer") return value === "" ? "no layer" : labelFor(value);
  return value === "" ? "(root)" : value + "/";
}

function groupColor(axis: GroupAxis, value: string): string
{
  if (axis === "subsystem") return colorForSubsystem(value);
  if (axis === "layer") return value === "" ? QuietHex : colorFor(value);
  return folderColor(value === "" ? "" : value + "/x");
}

// Whether the repository has any subsystems yet. Until it does, the Subsystem grouping and its chips
// would only name "unassigned", so both stay out of the panel.
function hasSubsystems(): boolean
{
  return S.SUBSYSTEMS.length > 0 || [...S.FILE_SUBSYSTEMS.values()].some((value) => value !== "");
}

// Whether the repository declares any layers. Until it does, the Layer grouping and its chips
// would only name "no layer", so both stay out of the panel.
function hasLayers(): boolean
{
  return S.LAYERS.length > 0;
}

function groupKeys(axis: GroupAxis, present: string[]): string[]
{
  const known = axis === "subsystem" ? S.SUBSYSTEMS : axis === "layer" ? S.LAYERS : [...present].sort();
  const ordered = known.filter((value) => present.includes(value));
  for (const value of present) if (!ordered.includes(value)) ordered.push(value);
  return ordered.filter((value, index) => ordered.indexOf(value) === index);
}

export function sliceSet(axis: GroupAxis): Set<string>
{
  return axis === "subsystem" ? S.outliner.subsystems : S.outliner.layers;
}

// Whether a file is drawn for the strip's purposes, ignoring one slice so that slice can count its
// own values. A folder eye or Extras being off keeps a file out of the count, as it does the scene.
function passesSlices(path: string, skip: GroupAxis | null, eyes = true, crossed = true): boolean
{
  if (eyes && !isFileVisible(path)) return false;
  if (!crossed) return matchesTagFilter(path);
  return passesSlice(path, skip) && matchesTagFilter(path);
}

function matchesQuery(item: FileSpot, terms: string[]): boolean
{
  return matchesQueryTerms(item.path, S.FILE_SYMBOLS.get(item.path) ?? [], terms);
}

function shownFiles(terms: string[]): FileSpot[]
{
  return outlineFiles().filter((item) => matchesFilters(item.path) && matchesQuery(item, terms));
}

// Wraps every part of a label a search matched, so the reason a row is listed is visible.
function markQuery(text: string, terms: string[]): string
{
  if (terms.length === 0) return escapeHtml(text);
  const pattern = new RegExp(terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  let out = "", last = 0;
  for (const match of text.matchAll(pattern))
  {
    if (match[0] === "") continue;
    out += escapeHtml(text.slice(last, match.index)) + "<mark>" + escapeHtml(match[0]) + "</mark>";
    last = match.index! + match[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

// Every file on the map, for the bulk all-or-none buttons.
function allFilePaths(): string[]
{
  return pathIndex().ordered.map((spot) => spot.path);
}

// A value switched on brings its files back if an eye hid them, so a chosen slice always draws something.
function revealValue(axis: GroupAxis, value: string): void
{
  revealFiles(allFilePaths().filter((path) => sliceValue(path, axis) === value && matchesTagFilter(path) && !isFileVisible(path)));
}

// Whether a selection names every value that has files, which is the same as naming none.
function coversEvery(axis: GroupAxis, set: ReadonlySet<string>): boolean
{
  return allFilePaths().every((path) => set.has(sliceValue(path, axis)));
}

// A subsystem switched on must be able to show its files: when the layers selected leave it with none,
// its layers are switched on too, and the same goes the other way for a layer and its subsystems. So a
// layer selection never locks the other subsystems out, and choosing one always draws something.
function reachSlices(axis: GroupAxis): void
{
  const other: GroupAxis = axis === "subsystem" ? "layer" : "subsystem";
  const mine = axis === "subsystem" ? S.outliner.subsystems : S.outliner.layers;
  const theirs = other === "subsystem" ? S.outliner.subsystems : S.outliner.layers;
  if (mine.size === 0 || theirs.size === 0) return;
  const drawable = allFilePaths().filter((path) => isFileVisible(path) && matchesTagFilter(path));
  for (const value of mine)
  {
    const files = drawable.filter((path) => sliceValue(path, axis) === value);
    if (files.length === 0 || files.some((path) => theirs.has(sliceValue(path, other)))) continue;
    for (const path of files) theirs.add(sliceValue(path, other));
  }
  // A selection that names every value is the same as naming none, and reads more simply as "all".
  const everyOther = new Set(allFilePaths().map((path) => sliceValue(path, other)));
  if ([...everyOther].every((value) => theirs.has(value))) theirs.clear();
}

// Which group rows are folded while a search is typed. A search opens every group so its matches
// show, but a fold made during it still works; this set is dropped when the search changes.
const searchFolds = new Set<string>();

// The folds that apply right now: the search's own while one is typed, otherwise the tree's.
function activeFolds(): Set<string>
{
  return S.outliner.query.trim() === "" ? S.outliner.collapsed : searchFolds;
}

function isFolded(key: string): boolean
{
  return activeFolds().has(key);
}

export { outlineFiles, groupLabel, groupColor, hasSubsystems, hasLayers, groupKeys, passesSlices, shownFiles, markQuery, allFilePaths, revealValue, coversEvery, reachSlices, searchFolds, activeFolds, isFolded };
