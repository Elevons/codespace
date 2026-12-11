import { CODE_FILE } from "./symbols.js";
import type { IBlocksReport } from "./blocks.js";
import { HistoryHeat, type ITimeline } from "../data/history.js";
import type { ActivityKind } from "../data/activity.js";
import { IsExtraFolder } from "../data/folders.js";
import { PassesSliceValues, type GroupAxis } from "./filter.js";
import { FolderColor, FolderOf, IsFileVisible as IsFileVisiblePure, LayerRank as LayerRankPure, MixHex, NodeMatchesFilters as NodeMatchesFiltersPure, SizeColor } from "./rules.js";
import { QuietHex, TAG_COLORS, UnassignedHex, type Tag } from "./tags.js";
import type { IBox, ICamGoal, ColorBy, IDesign, IFileRecord, IFileSpot, IGraphNode, IOutlinerState, ISubsystemDef, ISystemDef, ITrace } from "./types.js";

// ---- constants ----
export const FILE_SIZE = 0.72, FILE_H = 0.46;
// The treemap gives each file this much floor: its box, centred, with air all round.
export const AREA_PER_WEIGHT = 2.0;
// Spacing: between sibling folder tiles, and from a tile's edge to what it holds.
export const TILE_GAP = 0.7, MARGIN = 0.55, PLATE_H = 0.06, FLOOR_STEP = 0.035;
export const DEFAULT_ALPHA = -Math.PI / 2 - 0.62, DEFAULT_BETA = 0.95;
// The map is read from the front-right with a long lens, so it looks nearly orthographic.
export const CODESPACE_ALPHA = -Math.PI / 4 - Math.PI / 2, CODESPACE_FOV = 0.42, CITY_FOV = 0.8;
const LAYER_GAP = 3;
// The narrowest the spread slider allows.
export const MIN_LAYER_GAP = 0.3;

// ---- the mutable world ----
export const S = {
  NODES: [] as IGraphNode[],                    // the live graph, read from the server
  EDGES: [] as [string, string, number][],     // [from folder id, to folder id, count]
  FILE_EDGES: [] as [string, string][],        // [importer path, imported path] for every import between two files
  FILE_LINES: new Map<string, number>(),       // each code file's line count, which sets its size
  FILE_TAGS: new Map<string, string[]>(),      // path -> the tags the architecture file gives it
  FILE_SUMMARIES: new Map<string, string>(),   // path -> what the architecture file says the file is for
  FILE_SYMBOLS: new Map<string, string[]>(),   // path -> the names it declares, for search
  FILE_STAMPS: new Map<string, string>(),      // path -> its size and modified time, to tell an edited file
  FILE_IMPORT_NAMES: new Map<string, Map<string, string[]>>(), // importer -> imported -> names it takes
  flashes: new Map<string, number>(),          // path -> how much of its edit flash is left, from 1 to 0
  agentOn: true,                               // whether the map draws what an agent is doing (the View tab's Agent row)
  agentTrail: new Map<string, { weight: number; kind: ActivityKind }>(), // path -> how lit the agent's touch still is, from 1 to 0
  agentCursor: null as string | null,          // the file the agent touched last, the brightest
  agentWho: "",                                // which agent is acting, for the line at the bottom
  agentWhat: "",                               // what it is doing now, as a short phrase
  agentSay: "",                                // the latest sentence it said
  agentNarrate: "",                            // the sentence it pinned, which wins for a few seconds
  agentNarrateLeft: 0,                         // seconds the pinned sentence still wins
  agentIdle: 0,                                // seconds since the agent last did anything
  agentEnded: false,                           // whether its turn is over
  agentFollow: true,                           // whether the view drills to where the agent is working (the View tab's Agent row)
  BLOCKS: new Map<string, IBlocksReport>(),    // path -> the blocks its text is made of, read when the file is opened
  floorAnchors: null as {
    path: string,
    user: BABYLON.Vector3,
    used: BABYLON.Vector3,
    chosen: BABYLON.Vector3 | null,
    chosenBox: { center: BABYLON.Vector3, size: BABYLON.Vector3 } | null,
    points: Map<string, BABYLON.Vector3>,
    kinds: Map<string, string>,
  } | null, // where the opened file's wires join its floors, and the chosen floor's box
  FILE_CHANGES: new Map<string, number>(),     // path -> changed lines since HEAD, for the changes colouring
  ARCH_NOTES: [] as string[],                  // problems found in the architecture file, to show
  DESIGN: { data: {}, operations: {} } as IDesign, // the operations and data the architecture file declares
  designZoom: false,                          // whether the map (operations and data) is drawn in place of the city
  phone: false,                               // whether the narrow (phone) layout is in force
  FILE_LAYERS: new Map<string, string>(),      // path -> the layer the architecture file puts it in
  FILE_SUBSYSTEMS: new Map<string, string>(),     // path -> the subsystem the architecture file puts it in
  LAYERS: [] as string[],                      // the layer names, bottom plane first
  SUBSYSTEMS: [] as string[],                     // the declared subsystem names, in deck order
  SUBSYSTEM_DEFS: {} as Record<string, ISubsystemDef>, // the declared subsystems and the folders each owns
  SYSTEMS: [] as string[],                        // the declared system names, in deck order
  SYSTEM_DEFS: {} as Record<string, ISystemDef>,  // the declared systems and the subsystems each groups
  outliner: {
    query: "",
    subsystems: new Set<string>(),
    layers: new Set<string>(),
    group: "folder",
    hiddenFiles: new Set<string>(),
    shownFiles: new Set<string>(),
    shownExtraFolders: new Set<string>(),
    collapsed: new Set<string>(),
  } as IOutlinerState,
  layerPlanes: [] as BABYLON.Mesh[],           // the translucent planes, one per layer
  shownLayers: [] as string[],                 // the layers that still hold a drawn file, bottom plane first
  layerGap: LAYER_GAP,                         // the vertical spacing between layer planes, set by the spread slider
  boxes: [] as IBox[],                          // one entry per visible file, with its terrace spot
  trace: null as ITrace | null,                 // what the map is asked to show: { paths, set, notes, blocks, marks, links, trace, title, note }, or null
  hiddenFolders: new Set<string>(),            // folder ids the map has hidden, with their subtrees
  fileRecords: new Map<string, IFileRecord>(),  // path -> { shape, slot, node, file, path, target, targetSize }
  autoSpin: true,
  focusSet: null as Set<number> | null,        // node indices kept bright while one folder is chosen
  dirty: true,                                 // the highlight and edges need redrawing on the next frame
  edgesDirty: false,                           // the import strands and pillars need rebuilding, not just recolouring
  camGoal: null as ICamGoal | null,             // where the camera is gliding to, or null once it is there
  followCamera: false,                         // whether the map may glide the camera by itself when a choice is made
  liveOn: true,
  hasCentered: false,
  graphSignature: "",
  extrasShown: false,                          // whether the extras (tests, docs, library code) are shown
  colorBy: "layer" as ColorBy,                 // what the boxes are coloured by; the layer is the default
  history: null as ITimeline | null,           // the git history the map highlights by, or null while no scrubber is open
  historyAt: 0,                                // the commit the history highlight stands at
  changesOn: false,                            // whether the Changes tab is lighting the files that differ from HEAD
  insightLight: true,                          // whether the Insights tabs light the map at all: the panel head's light button switches it
  insightShown: false,                         // whether the Insights panel is on screen, so its light never outlives the tab that casts it
  tagFilter: null as string | null,            // the tag the tag filter is set to, or null for none
  spotLayer: null as string | null,           // the layer picked from the gauge: it stays bright and every other layer fades in place
  gaugeOnly: null as string[] | null,         // the layers the gauge may list: null for all of them, a list (maybe empty) when the map narrows it
  gaugeLayer: null as string | null,          // the layer pointed at or tapped on the gauge: its plane's outline is drawn bright
  isolatedFiles: null as Set<string> | null,   // an ad-hoc filter: only these files are drawn, or null for none
  fingerprint: "",                             // the repository's change stamp from the last full read
  repoName: "Codespace",                       // the repository being shown, as the server names it
  repoRoot: "",                                // its folder on the machine running Codespace
  build: "",                                   // the page build stamp the map was loaded with
  ingestOnly: true,                            // show only files that the architecture file already describes
  undescribed: 0,                              // how many files that leaves out of the map
};

// The design-mode flag, read and set through one accessor so no caller touches the field.
export function IsDesign(): boolean
{
  return S.designZoom;
}

export function SetDesign(enabled: boolean): void
{
  S.designZoom = enabled;
}

// The phone-layout flag, read and set through one accessor so no caller reads the body class.
export function IsPhone(): boolean
{
  return S.phone;
}

export function SetPhone(enabled: boolean): void
{
  S.phone = enabled;
}

export function HiddenByExtras(folderId: string): boolean
{
  return !S.extrasShown && PathIndex().extras.has(folderId) && !S.outliner.shownExtraFolders.has(folderId);
}

// ---- the layers ----

const LAYER_PALETTE = ["#2aa198", "#3b78c2", "#e0a72e", "#9b59b6", "#3fb950", "#e06c75", "#8b949e", "#ff8ac4"];
const layerColors = new Map<string, string>();   // layer name -> colour

// The colour of one layer, taken from the palette and kept for the whole run.
export function ColorFor(layer: string): string
{
  if (!layerColors.has(layer))
  {
    layerColors.set(layer, LAYER_PALETTE[layerColors.size % LAYER_PALETTE.length]);
  }
  return layerColors.get(layer)!;
}

// Subsystems are slices of the repository; each keeps a steady colour, apart from the layer palette.
const SUBSYSTEM_PALETTE = ["#58a6ff", "#3fb950", "#c297ff", "#ffa657", "#56d4dd", "#e3b341", "#f778ba", "#ff7b72"];
const subsystemColors = new Map<string, string>();

export function ColorForSubsystem(subsystem: string): string
{
  if (subsystem === "")
  {
    return QuietHex;
  }
  if (!subsystemColors.has(subsystem))
  {
    const index = S.SUBSYSTEMS.indexOf(subsystem);
    subsystemColors.set(subsystem, index >= 0 ? SUBSYSTEM_PALETTE[index % SUBSYSTEM_PALETTE.length] : UnassignedHex);
  }
  return subsystemColors.get(subsystem)!;
}

export function SubsystemLabel(subsystem: string): string
{
  return subsystem === "" ? "unassigned" : subsystem;
}

function ColorForTag(tag: string): string
{
  return TAG_COLORS[tag as Tag] ?? UnassignedHex;
}

export function ChangeWeight(path: string): number
{
  return Math.min(1, Math.sqrt(Math.max(0, S.FILE_CHANGES.get(path) || 0) / 60));
}

// A warm-to-hot ramp by changed lines, with neutral grey for a file untouched since HEAD.
function ChangeColor(path: string): string
{
  const weight = ChangeWeight(path);
  if (weight <= 0)
  {
    return "#2b3440";
  }
  return MixHex("#e3b341", "#f85149", weight);
}

export function HistoryMark(path: string): number
{
  if (S.history === null)
  {
    return 0;
  }
  const heat = HistoryHeat(S.history, path, S.historyAt);
  return heat > 0 ? heat : 0;
}

// The colour of one file: by the map's chosen colouring, which defaults to the file's layer.
export function FileColor(path: string): string
{
  const layer = S.FILE_LAYERS.get(path) ?? "";
  if (S.colorBy === "subsystem")
  {
    return ColorForSubsystem(S.FILE_SUBSYSTEMS.get(path) ?? "");
  }
  if (S.colorBy === "folder")
  {
    return FolderColor(path);
  }
  if (S.colorBy === "size")
  {
    return SizeColor(LinesOf(path));
  }
  if (S.colorBy === "changes")
  {
    return ChangeColor(path);
  }
  if (S.colorBy === "layer")
  {
    return ColorFor(layer);
  }
  const tags = S.FILE_TAGS.get(path);
  return tags && tags.length > 0 ? ColorForTag(tags[0]) : ColorFor(layer);
}

// Whether a file carries the tag the tag filter is set to, or any tag when nothing is filtered.
export function MatchesTagFilter(path: string): boolean
{
  if (S.tagFilter === null)
  {
    return true;
  }
  return (S.FILE_TAGS.get(path) || []).includes(S.tagFilter);
}

// One file's value on an axis, with "" for a file that has none.
export function SliceValue(path: string, axis: GroupAxis): string
{
  if (axis === "subsystem")
  {
    return S.FILE_SUBSYSTEMS.get(path) ?? "";
  }
  if (axis === "layer")
  {
    return S.FILE_LAYERS.get(path) ?? "";
  }
  return FolderOf(path);
}

// Whether a file passes the filter strip: it must sit in a selected subsystem and a selected layer,
// when either strip has a selection. `skip` ignores one axis, so that axis can count its own values.
export function PassesSlice(path: string, skip: GroupAxis | null = null): boolean
{
  return PassesSliceValues(SliceValue(path, "subsystem"), SliceValue(path, "layer"), S.outliner.subsystems, S.outliner.layers, skip);
}

// Whether a file passes the ad-hoc isolation, the tag filter, and the filter strip, so the scene
// can draw only the rest.
export function MatchesFilters(path: string): boolean
{
  if (S.isolatedFiles !== null && !S.isolatedFiles.has(path))
  {
    return false;
  }
  return MatchesTagFilter(path) && PassesSlice(path);
}

// Whether a file is on the layer picked from the legend, or no layer is picked. A file off it is
// faded and grey, but stays where it stands, so the picked layer keeps its place in the stack.
export function InSpotLayer(path: string): boolean
{
  return S.spotLayer === null || S.FILE_LAYERS.get(path) === S.spotLayer;
}

// Whether a file stays bright under the current choice: the files being shown (S.trace) when there
// are some, the chosen folder and its neighbours otherwise, and always the filters when any are on.
export function IsLitRecord(record: IFileRecord): boolean
{
  if (!MatchesFilters(record.path) || !InSpotLayer(record.path))
  {
    return false;
  }
  if (S.trace !== null)
  {
    return S.trace.set.has(record.path);
  }
  if (S.focusSet !== null)
  {
    return S.focusSet.has(record.node);
  }
  return true;
}

export function HasFilters(): boolean
{
  return S.isolatedFiles !== null || S.tagFilter !== null || S.outliner.subsystems.size > 0 || S.outliner.layers.size > 0;
}

// How many filters are in force: each selected subsystem and layer, the tag filter, and an isolation.
export function FilterCount(): number
{
  return S.outliner.subsystems.size + S.outliner.layers.size + (S.tagFilter !== null ? 1 : 0) + (S.isolatedFiles !== null ? 1 : 0);
}

// Whether a folder holds a file that passes both filters.
export function NodeMatchesFilters(nodeIndex: number): boolean
{
  const node = S.NODES[nodeIndex];
  return NodeMatchesFiltersPure(node.files.map((_name, fileIndex) => FilePath(nodeIndex, fileIndex)), MatchesFilters);
}

// Whether a file is hidden from the scene altogether: an eye on its file, or on a folder above it.
export function IsFileVisible(path: string): boolean
{
  return IsFileVisiblePure(path, {
    shownFiles: S.outliner.shownFiles,
    hiddenFiles: S.outliner.hiddenFiles,
    hiddenFolders: S.hiddenFolders,
    extrasShown: S.extrasShown,
    hiddenByExtras: HiddenByExtras,
  });
}

// Brings files back from an eye that hid them, so a chosen design or slice always draws its files.
// A file's own eye wins over a folder's, so this opens the folders above it without showing the rest.
export function RevealFiles(paths: Iterable<string>): boolean
{
  let changed = false;
  for (const path of paths)
  {
    if (IsFileVisible(path))
    {
      continue;
    }
    S.outliner.hiddenFiles.delete(path);
    S.outliner.shownFiles.add(path);
    changed = true;
  }
  return changed;
}

// Whether a file is drawn in the scene: no eye hides it, and it passes every active filter.
export function InScene(path: string): boolean
{
  return IsFileVisible(path) && MatchesFilters(path);
}

// A layer's place among the layers that still hold a drawn file, or -1 when it holds none. Planes
// stack by this rank, so hiding or filtering a layer away closes the gap it leaves.
export function LayerRank(layer: string): number
{
  return LayerRankPure(layer, S.shownLayers);
}

// Whether a path names a code file whose line count sets its box height.
export function IsCode(path: string): boolean
{
  return CODE_FILE.test(path);
}

// A code file's line count, or zero when it has not been read.
export function LinesOf(path: string): number
{
  return S.FILE_LINES.get(path) || 0;
}

// Every redraw request just marks the scene dirty; the frame loop does the work once.
export function Render(): void
{
  S.dirty = true;
}

// A change that moves the strands' endpoints or their colours: a choice, filter, trace, or layout.
export function RenderEdges(): void
{
  S.dirty = true;
  S.edgesDirty = true;
}

export function FlashFiles(paths: readonly string[]): void
{
  for (const path of paths)
  {
    S.flashes.set(path, 1);
  }
  Render();
}

// Copies text, falling back to a hidden box when the page is not secure enough for the Clipboard API.
export async function CopyTextAsync(text: string): Promise<boolean>
{
  try
  {
    if (navigator.clipboard !== undefined && window.isSecureContext)
    {
      await navigator.clipboard.writeText(text);
      return true;
    }
  }
  catch
  {
    // fall through to the old way
  }
  try
  {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
  catch
  {
    return false;
  }
}

// The repository-relative path of one file within a folder block. Read from the node list,
// so the layout, the edges, and the panels all name files the same way.
export function FilePath(nodeIndex: number, fileIndex: number): string
{
  const node = S.NODES[nodeIndex];
  const file = node.files[fileIndex];
  return node.id ? node.id + "/" + file : file;
}

// What is chosen and what is under the pointer: one folder or one file, the extra files a multi-selection
// adds, the block the rail picked, and the file being hovered. They live here, behind the readers and
// writers below, so no other file reaches in and no two of them can disagree over the same field.
let chosenNode = -1;
let chosenFile = -1;
let chosenBlock = -1;
let chosenExtras = new Set<string>();
let hoveredPath: string | null = null;

export const Chosen = {
  get node(): number { return chosenNode; },
  get file(): number { return chosenFile; },
  get block(): number { return chosenBlock; },
  get extras(): ReadonlySet<string> { return chosenExtras; },
  get hovered(): string | null { return hoveredPath; },
};

// Choosing a folder, or nothing, ends the file, the block, and the rest of the selection.
export function ChooseFolder(nodeIndex: number): void
{
  chosenNode = nodeIndex;
  chosenFile = -1;
  chosenBlock = -1;
  chosenExtras.clear();
}

// Choosing one file inside the chosen folder keeps the folder chosen.
export function ChooseFileInFolder(nodeIndex: number, fileIndex: number): void
{
  chosenNode = nodeIndex;
  chosenFile = fileIndex;
}

// Ends the file highlight while the folder stays chosen.
export function ClearChosenFile(): void
{
  chosenNode = -1;
  chosenFile = -1;
}

export function ChooseBlock(index: number): void
{
  chosenBlock = index;
}

export function AddExtraFile(path: string): void
{
  chosenExtras.add(path);
}

export function TakeExtraFile(path: string): boolean
{
  return chosenExtras.delete(path);
}

export function SetHoveredPath(path: string | null): void
{
  hoveredPath = path;
}

// The path of the file the person has chosen, or null when a folder, a route, or nothing is chosen.
export function ChosenFilePath(): string | null
{
  return chosenNode >= 0 && chosenFile >= 0 ? FilePath(chosenNode, chosenFile) : null;
}

interface IPathIndex
{
  nodes: IGraphNode[];
  files: Map<string, [number, number]>;
  folders: Map<string, number>;
  extras: Set<string>;
  ordered: IFileSpot[];
}
let pathIndexCache: IPathIndex | null = null;

export function PathIndex(): IPathIndex
{
  if (pathIndexCache === null || pathIndexCache.nodes !== S.NODES)
  {
    const files = new Map<string, [number, number]>();
    const folders = new Map<string, number>();
    const extras = new Set<string>();
    const ordered: IFileSpot[] = [];
    for (let nodeIndex = 0; nodeIndex < S.NODES.length; nodeIndex++)
    {
      const node = S.NODES[nodeIndex];
      folders.set(node.id, nodeIndex);
      if (IsExtraFolder(node.id))
      {
        extras.add(node.id);
      }
      for (let fileIndex = 0; fileIndex < node.files.length; fileIndex++)
      {
        const path = FilePath(nodeIndex, fileIndex);
        files.set(path, [nodeIndex, fileIndex]);
        ordered.push({ path, node: nodeIndex, file: fileIndex });
      }
    }
    pathIndexCache = { nodes: S.NODES, files, folders, extras, ordered };
  }
  return pathIndexCache;
}

export function FileIndex(path: string): [number, number]
{
  return PathIndex().files.get(path) ?? [-1, -1];
}
