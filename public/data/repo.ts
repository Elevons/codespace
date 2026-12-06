import { Api } from "../net/endpoint.js";
import { S, FlashFiles } from "../core/state.js";
import { FolderOf } from "../core/rules.js";
import type { IDesign, IGraph, IGraphNode, ISubsystemDef } from "../core/types.js";
import { SubsystemOfPath } from "../core/subsystems.js";
import type { IBlocksReport } from "../core/blocks.js";

// The deepest a folder's rank may rise, and the deepest a folder path may run before it folds
// into a shallower ancestor, so any tree lands somewhere sensible and stays legible.
const MAX_RANK_DEPTH = 6;
const MAX_FOLDER_DEPTH = 4;

// The layer and shelf rank for a folder: its top segment names the band, and its
// depth sets how high the band sits, so any tree lands somewhere sensible.
interface IClassification
{
  layer: string;
  rank: number;
}

function ClassifyFolder(folder: string): IClassification
{
  const segments = folder === "" ? [] : folder.split("/");
  return { layer: segments.length === 0 ? "root" : segments[0], rank: Math.min(MAX_RANK_DEPTH, segments.length) };
}

// The folder a file rolls up to: test trees collapse to one node each, and nests
// deeper than four levels fold into their ancestor, so the map stays legible.
function NodeIdFor(directory: string): string
{
  const segments = directory === "" ? [] : directory.split("/");
  const testIndex = segments.indexOf("tests");
  if (testIndex >= 0)
  {
    return segments.slice(0, testIndex + 1).join("/");
  }
  if (segments.length > MAX_FOLDER_DEPTH)
  {
    return segments.slice(0, MAX_FOLDER_DEPTH).join("/");
  }
  return directory;
}

// How the repository root is named on screen; it has no path of its own.
const RootFolderName = "(root)";

// How a folder is named in the details panel; the repository root is named for what it is.
function DisplayName(folderId: string): string
{
  return folderId === "" ? RootFolderName : folderId;
}

// How a folder is named on the map: its name below the nearest folder drawn above it
// (a merged chain reads whole, like "src/game"), else the last two path segments.
function LabelOf(node: IGraphNode): string
{
  if (node.id === "")
  {
    return RootFolderName;
  }
  return node.name !== undefined && node.name.includes("/") ? node.name : ShortLabel(node.id);
}

// A folder's name on its plate: only what it adds below the folder drawn around it, since the plate
// sits inside that folder's plate already; a top-level folder shows its whole name. Two segments of
// a deep path, as LabelOf gives, would read as a different, top-level folder.
function PlateLabel(node: IGraphNode): string
{
  if (node.id === "")
  {
    return RootFolderName;
  }
  if (node.name !== undefined && node.name !== "")
  {
    return node.name;
  }
  const parent = node.parent;
  return parent !== null && parent !== undefined && parent.id !== "" && node.id.startsWith(parent.id + "/") ? node.id.slice(parent.id.length + 1) : node.id;
}

// A short label for the map: the last two path segments, so deep folders stay legible.
function ShortLabel(folderId: string): string
{
  if (folderId === "")
  {
    return RootFolderName;
  }
  const parts = folderId.split("/");
  return parts.length <= 2 ? folderId : parts.slice(-2).join("/");
}

// What the bootstrap read answers: the whole repository in one response.
interface IArchitectureFileEntry
{
  layer?: string;
  tags?: string[];
  summary?: string;
}

interface IArchitecturePayload
{
  files: Record<string, IArchitectureFileEntry>;
  folders: Record<string, string>;
  layers: string[];
  subsystems: Record<string, ISubsystemDef>;
  data?: IDesign["data"];
  operations?: IDesign["operations"];
  error?: string;
  warnings: string[];
}

interface IBootstrap
{
  fingerprint: string;
  unchanged?: boolean;
  files: string[];
  architecture: IArchitecturePayload;
  edges: [string, string][];
  lines: Record<string, number>;
  symbols: Record<string, string[]>;
  stamps: Record<string, string>;
  importNames?: Record<string, Record<string, string[]>>;
  changes: Record<string, number>;
}

// The page starts this request before the scene library has downloaded; the first read takes it
// instead of asking again.
function TakePrefetched(): Promise<IBootstrap | null> | undefined
{
  const prefetched = (window as { __bootstrap?: Promise<IBootstrap | null> }).__bootstrap;
  delete (window as { __bootstrap?: Promise<IBootstrap | null> }).__bootstrap;
  return prefetched;
}

// How long the page waits for one answer before treating the read as failed, in milliseconds. A
// request that never settles would otherwise hold the one refresh the page allows at a time forever,
// so Live would stop for the rest of the session.
const BootstrapTimeout = 10000;

// Resolves to null after a delay, so a read that never settles can be abandoned.
function After(milliseconds: number): Promise<null>
{
  return new Promise((resolve) => setTimeout(() => resolve(null), milliseconds));
}

// Asks the server for everything in one request. With a stamp the page already holds, an
// unchanged repository answers with the stamp alone.
async function FetchBootstrapAsync(since: string | null): Promise<IBootstrap>
{
  const prefetched = since === null ? TakePrefetched() : undefined;
  const started = prefetched === undefined ? null : await Promise.race([prefetched, After(BootstrapTimeout)]);
  if (started !== null)
  {
    return started;
  }
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), BootstrapTimeout);
  try
  {
    const response = await fetch(Api("bootstrap", since === null ? {} : { since }), { cache: "no-cache", signal: abortController.signal });
    if (!response.ok)
    {
      throw new Error("bootstrap " + response.status);
    }
    return await response.json() as IBootstrap;
  }
  finally
  {
    clearTimeout(timer);
  }
}

// The architecture file decides what the map draws, and a big repository draws far faster
// when the files nobody has described yet are left out.
function DescribeArchitectureFiles(architecture: IArchitecturePayload): Set<string>
{
  return new Set(Object.entries(architecture.files)
    .filter(([, entry]) => entry.layer !== undefined || (entry.tags?.length ?? 0) > 0 || entry.summary !== undefined)
    .map(([path]) => path));
}

// One node per folder, linked into a tree: the root at the top, each folder
// holding its own files and its subfolders.
function BuildFolderNodes(paths: string[]): Map<string, IGraphNode>
{
  const folderNodes = new Map<string, IGraphNode>();
  function NodeFor(folderId: string): IGraphNode
  {
    let node = folderNodes.get(folderId);
    if (node === undefined)
    {
      const classification = ClassifyFolder(folderId);
      node = { id: folderId, layer: classification.layer, rank: classification.rank, files: [], children: [] };
      folderNodes.set(folderId, node);
    }
    return node;
  }

  const root = NodeFor("");
  for (const path of paths)
  {
    const folder = FolderOf(path);
    const nodeId = NodeIdFor(folder);
    let node = root;
    let builtPath = "";
    for (const segment of (nodeId === "" ? [] : nodeId.split("/")))
    {
      builtPath = builtPath === "" ? segment : builtPath + "/" + segment;
      const child = NodeFor(builtPath);
      if (!node.children.includes(child))
      {
        node.children.push(child);
      }
      node = child;
    }
    // The name is relative to the node that holds the file, not to its real folder: when a deep
    // folder folds into a shallower ancestor, keeping the rest of the path is what lets filePath()
    // rebuild the file's true path for its lines, symbols, and imports.
    node.files.push(nodeId === "" ? path : path.slice(nodeId.length + 1));
  }

  FoldChains(root, folderNodes);
  return folderNodes;
}

// A folder that holds no files and one subfolder is only a hop on the way down, so it
// folds into that subfolder, which is then named by the whole chain below its parent.
function FoldChains(parent: IGraphNode, folderNodes: Map<string, IGraphNode>): void
{
  parent.children = parent.children.map((child) =>
  {
    while (child.files.length === 0 && child.children.length === 1)
    {
      folderNodes.delete(child.id);
      child = child.children[0];
    }
    child.name = parent.id === "" ? child.id : child.id.slice(parent.id.length + 1);
    FoldChains(child, folderNodes);
    return child;
  });
}

interface IFileReadings
{
  lines: Map<string, number>;
  symbols: Map<string, string[]>;
}

// The server has already read every code file for its line count and declared names, and
// resolved every import, so the page takes those answers rather than reading the sources again.
function LoadFileReadings(paths: string[], bootstrap: IBootstrap): IFileReadings
{
  const lines = new Map<string, number>();
  const symbols = new Map<string, string[]>();
  for (const path of paths)
  {
    const lineCount = bootstrap.lines[path];
    if (lineCount !== undefined)
    {
      lines.set(path, lineCount);
    }
    const symbolNames = bootstrap.symbols[path];
    if (symbolNames !== undefined)
    {
      symbols.set(path, symbolNames);
    }
  }
  return { lines, symbols };
}

// A file whose own stamp moved since the last read was edited on disk: flash its box, so a
// save is visible on the map without hunting for it. The first read has nothing to compare.
function FlashEditedFiles(paths: string[], bootstrap: IBootstrap): void
{
  if (S.FILE_STAMPS.size === 0)
  {
    return;
  }
  const edited = paths.filter((path) =>
  {
    const previousStamp = S.FILE_STAMPS.get(path);
    const currentStamp = bootstrap.stamps?.[path];
    return previousStamp !== undefined && currentStamp !== undefined && previousStamp !== currentStamp;
  });
  if (edited.length > 0)
  {
    FlashFiles(edited);
  }
}

interface IFolderEdges
{
  counts: Map<string, number>;
  fileEdges: [string, string][];
}

function BuildFolderEdges(bootstrap: IBootstrap, knownPaths: string[], folderNodes: Map<string, IGraphNode>): IFolderEdges
{
  const knownSet = new Set(knownPaths);
  const counts = new Map<string, number>();
  const fileEdges: [string, string][] = [];
  for (const [fromPath, toPath] of bootstrap.edges)
  {
    if (fromPath === toPath || !knownSet.has(fromPath) || !knownSet.has(toPath))
    {
      continue;
    }
    fileEdges.push([fromPath, toPath]);
    const fromNode = NodeIdFor(FolderOf(fromPath));
    const toNode = NodeIdFor(FolderOf(toPath));
    if (toNode === "" || toNode === fromNode || !folderNodes.has(toNode))
    {
      continue;
    }
    const key = fromNode + "\u0001" + toNode;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return { counts, fileEdges };
}

interface IArchitectureMaps
{
  tags: Map<string, string[]>;
  layers: Map<string, string>;
  subsystems: Map<string, string>;
  summaries: Map<string, string>;
  subsystemOrder: string[];
  subsystemDefs: Record<string, ISubsystemDef>;
}

function BuildArchitectureMaps(architecture: IArchitecturePayload, paths: string[]): IArchitectureMaps
{
  const tags = new Map<string, string[]>();
  const layers = new Map<string, string>();
  const subsystems = new Map<string, string>();
  const summaries = new Map<string, string>();
  for (const [path, entry] of Object.entries(architecture.files))
  {
    if (entry.tags !== undefined && entry.tags.length > 0)
    {
      tags.set(path, entry.tags);
    }
    if (entry.layer !== undefined && entry.layer !== "")
    {
      layers.set(path, entry.layer);
    }
    if (entry.summary !== undefined && entry.summary !== "")
    {
      summaries.set(path, entry.summary);
    }
  }
  for (const [path, summary] of Object.entries(architecture.folders))
  {
    if (summary !== "")
    {
      summaries.set(path, summary);
    }
  }

  const subsystemDefs = architecture.subsystems;
  for (const path of paths)
  {
    const owner = SubsystemOfPath(subsystemDefs, path);
    if (owner !== undefined)
    {
      subsystems.set(path, owner);
    }
  }
  return { tags, layers, subsystems, summaries, subsystemOrder: Object.keys(subsystemDefs), subsystemDefs };
}

// Reads the whole codebase through the server and turns it into nodes and edges. Returns null
// when `since` is still the repository's stamp, so there is nothing new to draw.
async function LoadGraphAsync(since: string | null = null): Promise<IGraph | null>
{
  const bootstrap = await FetchBootstrapAsync(since);
  if (bootstrap.unchanged === true)
  {
    return null;
  }

  const architecture = bootstrap.architecture;
  const described = DescribeArchitectureFiles(architecture);
  const knownPaths: string[] = bootstrap.files;
  const filtering = S.ingestOnly && described.size > 0 && described.size < knownPaths.length;
  const paths = filtering ? knownPaths.filter((path) => described.has(path)) : knownPaths;
  S.undescribed = filtering ? knownPaths.length - paths.length : 0;

  const folderNodes = BuildFolderNodes(paths);
  const readings = LoadFileReadings(paths, bootstrap);
  FlashEditedFiles(paths, bootstrap);
  S.FILE_STAMPS = new Map(Object.entries(bootstrap.stamps ?? {}));
  S.FILE_IMPORT_NAMES = new Map(Object.entries(bootstrap.importNames ?? {}).map(([fromPath, nameMap]) => [fromPath, new Map(Object.entries(nameMap))]));
  const folderEdges = BuildFolderEdges(bootstrap, paths, folderNodes);
  const maps = BuildArchitectureMaps(architecture, paths);

  // How many lines each file has changed since HEAD, for the changes colouring. A repository that
  // is not under git, or has no git on the machine, simply has no changes.
  const changes = new Map<string, number>(Object.entries(bootstrap.changes));
  const layerOrder = architecture.layers.length > 0 ? architecture.layers : null;
  const notes = architecture.error !== undefined ? [architecture.error] : architecture.warnings;
  const design = { data: architecture.data ?? {}, operations: architecture.operations ?? {} };

  const nodes = Array.from(folderNodes.values());
  for (const node of nodes)
  {
    node.files.sort();
  }

  const edges: [string, string, number][] = Array.from(folderEdges.counts.entries()).map(([key, count]) =>
  {
    const [fromPath, toPath] = key.split("\u0001");
    return [fromPath, toPath, count];
  });

  return {
    fingerprint: bootstrap.fingerprint,
    nodes,
    edges,
    fileEdges: folderEdges.fileEdges,
    lines: readings.lines,
    tags: maps.tags,
    layers: maps.layers,
    subsystems: maps.subsystems,
    subsystemOrder: maps.subsystemOrder,
    subsystemDefs: maps.subsystemDefs,
    summaries: maps.summaries,
    symbols: readings.symbols,
    changes,
    layerOrder,
    notes,
    design,
  };
}

// Reads one file's text from the server, refusing a stale cached copy.
async function ReadSourceAsync(path: string): Promise<string>
{
  const response = await fetch(Api("source", { path }), { cache: "no-cache" });
  if (!response.ok)
  {
    throw new Error("source " + response.status);
  }
  return response.text();
}

// Reads the repository's display name before the first graph is drawn.
async function LoadRepoAsync(): Promise<void>
{
  try
  {
    const response = await fetch(Api("repo"), { cache: "no-cache" });
    if (!response.ok)
    {
      return;
    }
    const repository = await response.json();
    const name = repository.name || "Codespace";
    S.repoName = name;
    S.repoRoot = repository.root ?? "";
    S.build = typeof repository.build === "string" ? repository.build : "";
    document.title = name + " — 3D code map";
  }
  catch
  {
    // The default name is enough when it cannot be read.
  }
}

// Whether the page's own files were rebuilt since it loaded. A page holds the stamp it loaded with,
// so a changed stamp means the running code is old. False when either side has no stamp.
async function BuildChangedAsync(): Promise<boolean>
{
  try
  {
    const response = await fetch(Api("repo"), { cache: "no-cache" });
    if (!response.ok)
    {
      return false;
    }
    const repository = await response.json();
    return typeof repository.build === "string" && S.build !== "" && repository.build !== S.build;
  }
  catch
  {
    return false;
  }
}

// Reads the blocks one file is made of, on demand, when the panel opens it. The repository's
// other files are never cut into blocks, so describing a file costs nothing until it is read.
async function ReadBlocksAsync(path: string): Promise<IBlocksReport>
{
  const response = await fetch(Api("blocks", { path }), { cache: "no-cache" });
  if (!response.ok)
  {
    throw new Error("blocks " + response.status);
  }
  return await response.json() as IBlocksReport;
}

// Asks the server to write a sentence for each block of a file that the source leaves without a
// comment. The page shows the plain descriptions straight away and swaps them in when they arrive;
// a server with no model answers 503, and the plain ones stay.
async function ReadBlockSummariesAsync(path: string): Promise<Record<string, string> | null>
{
  const response = await fetch(Api("blocks/summaries"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-cache",
    body: JSON.stringify({ path }),
  });
  if (!response.ok)
  {
    return null;
  }
  const payload = await response.json() as { summaries?: Record<string, string> };
  return payload.summaries ?? null;
}

export { DisplayName, LabelOf, PlateLabel, LoadGraphAsync, LoadRepoAsync, ReadSourceAsync, ReadBlocksAsync, ReadBlockSummariesAsync, BuildChangedAsync };
