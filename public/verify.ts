/**
 * The structural verification diff since HEAD, shared by the server that computes it, the map
 * that overlays it, and the panels that compare an agent's claim against git truth. Pure types
 * and helpers: no DOM, no Babylon, and no Node imports.
 */

export interface IVerifyDiff
{
  inGit: boolean;
  added: string[];
  modified: string[];
  deleted: string[];
  edgesAdded: [string, string][];
  edgesRemoved: [string, string][];
  newBreaks: [string, string][];
  fixedBreaks: [string, string][];
  orphans: string[];
  unplacedChanged: string[];
  driftedOperations: string[];
  driftedData: string[];
}

export function emptyVerifyDiff(): IVerifyDiff
{
  return {
    inGit: false,
    added: [],
    modified: [],
    deleted: [],
    edgesAdded: [],
    edgesRemoved: [],
    newBreaks: [],
    fixedBreaks: [],
    orphans: [],
    unplacedChanged: [],
    driftedOperations: [],
    driftedData: [],
  };
}

export function actualChangedSet(verify: IVerifyDiff, fileChanges: ReadonlyMap<string, number>): Set<string>
{
  const out = new Set<string>(fileChanges.keys());
  for (const path of verify.added) out.add(path);
  for (const path of verify.modified) out.add(path);
  for (const path of verify.deleted) out.add(path);
  return out;
}

export function hasVerifyDiff(verify: IVerifyDiff): boolean
{
  return verify.added.length > 0 ||
    verify.modified.length > 0 ||
    verify.deleted.length > 0 ||
    verify.edgesAdded.length > 0 ||
    verify.edgesRemoved.length > 0 ||
    verify.newBreaks.length > 0 ||
    verify.fixedBreaks.length > 0 ||
    verify.orphans.length > 0 ||
    verify.unplacedChanged.length > 0 ||
    verify.driftedOperations.length > 0 ||
    verify.driftedData.length > 0;
}

export function compareClaim(
  claimedPaths: readonly string[],
  actualChanged: ReadonlySet<string>,
): { confirmed: string[]; unmentioned: string[]; untouched: string[] }
{
  const claimed = new Set<string>(claimedPaths);
  const confirmed: string[] = [];
  const untouched: string[] = [];
  for (const path of claimed)
  {
    if (actualChanged.has(path)) confirmed.push(path);
    else untouched.push(path);
  }
  const unmentioned: string[] = [];
  for (const path of actualChanged)
  {
    if (!claimed.has(path)) unmentioned.push(path);
  }
  confirmed.sort();
  untouched.sort();
  unmentioned.sort();
  return { confirmed, unmentioned, untouched };
}

function pointsUpLayer(
  from: string,
  to: string,
  fileLayers: ReadonlyMap<string, string>,
  layers: readonly string[],
): boolean
{
  if (layers.length === 0) return false;
  const fromLayer = fileLayers.get(from);
  const toLayer = fileLayers.get(to);
  if (fromLayer === undefined || toLayer === undefined) return false;
  const fromRank = layers.indexOf(fromLayer);
  const toRank = layers.indexOf(toLayer);
  return fromRank >= 0 && toRank >= 0 && fromRank < toRank;
}

function compareEdge(a: [string, string], b: [string, string]): number
{
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  return 0;
}

export function diffEdges(
  headEdges: ReadonlyArray<[string, string]>,
  currentEdges: ReadonlyArray<[string, string]>,
  fileLayers: ReadonlyMap<string, string>,
  layers: readonly string[],
): {
  edgesAdded: [string, string][];
  edgesRemoved: [string, string][];
  newBreaks: [string, string][];
  fixedBreaks: [string, string][];
}
{
  const edgeKey = (from: string, to: string): string => from + "\u0000" + to;
  const headMap = new Map<string, [string, string]>();
  for (const [from, to] of headEdges)
  {
    if (from === to) continue;
    headMap.set(edgeKey(from, to), [from, to]);
  }
  const currentMap = new Map<string, [string, string]>();
  for (const [from, to] of currentEdges)
  {
    if (from === to) continue;
    currentMap.set(edgeKey(from, to), [from, to]);
  }

  const edgesAdded: [string, string][] = [];
  const newBreaks: [string, string][] = [];
  for (const [key, edge] of currentMap)
  {
    if (headMap.has(key)) continue;
    edgesAdded.push(edge);
    if (pointsUpLayer(edge[0], edge[1], fileLayers, layers)) newBreaks.push(edge);
  }

  const edgesRemoved: [string, string][] = [];
  const fixedBreaks: [string, string][] = [];
  for (const [key, edge] of headMap)
  {
    if (currentMap.has(key)) continue;
    edgesRemoved.push(edge);
    if (pointsUpLayer(edge[0], edge[1], fileLayers, layers)) fixedBreaks.push(edge);
  }

  edgesAdded.sort(compareEdge);
  edgesRemoved.sort(compareEdge);
  newBreaks.sort(compareEdge);
  fixedBreaks.sort(compareEdge);
  return { edgesAdded, edgesRemoved, newBreaks, fixedBreaks };
}
