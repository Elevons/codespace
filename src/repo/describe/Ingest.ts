import { Architecture, type IArchitecture } from './Architecture.ts'
import { DesignDriftAsync } from './Design.ts'
import { OperationFiles } from './DesignReview.ts'
import { Graph } from '../read/Graph.ts'
import { Ledger } from './Ledger.ts'
import type { Repo } from '../read/Repo.ts'
import type { IIngestStatus } from '../../../public/data/ingest.ts'
import { SkippedSummary } from '../../../public/data/folders.ts'
import { FoldersOf } from './ArchitectureWrite.ts'

export const DefaultBatch = 12

export const MaxBatchSize = 40

export function ClampSize(requested: unknown, fallback: number): number
{
    const size = Math.floor(Number(requested)) || fallback
    return Math.max(1, Math.min(MaxBatchSize, size))
}

const MaxBatchFileChars = 20_000

interface IIngestFile
{
    path: string
    reason: 'new' | 'changed' | 'incomplete'
    current: { summary?: string, layer?: string, tags?: string[] }
    missing: string[]
    source: string
    truncated: boolean
    imports: string[]
    usedBy: string[]
}

interface IIngestFolder
{
    path: string
    children: Array<{ path: string, summary: string }>
}

type IIngestCounts = Pick<IIngestStatus, 'files' | 'incomplete' | 'changed' | 'stale' | 'folders' | 'remaining'>

export interface IIngestBatch
{
    files: IIngestFile[]
    folders: IIngestFolder[]
    skipped: Array<{ path: string, summary: string }>
    layers: string[]
    subsystems: Record<string, string[]>
    remaining: number
}

interface IPlan
{
    known: string[]
    pending: string[]
    changed: string[]
    incomplete: string[]
    stale: number
    skipped: Array<{ path: string, summary: string }>
    folders: string[]
}

async function PlanAsync(repo: Repo, architecture: IArchitecture): Promise<IPlan>
{
    const known = await repo.ListFilesAsync()
    const summaries = new Set(Object.entries(architecture.files).filter(([, entry]) => entry.summary !== undefined).map(([path]) => path))

    // Generated and vendored files are settled here, so the agent never spends a read on them.
    const skipped: Array<{ path: string, summary: string }> = []
    const pending: string[] = []
    const described: string[] = []
    const incomplete: string[] = []
    for (const path of known)
    {
        const fixed = SkippedSummary(path)
        if (fixed !== null)
        {
            if (!summaries.has(path))
            {
                skipped.push({ path, summary: fixed })
            }
            continue
        }
        if (!summaries.has(path))
        {
            pending.push(path)
            continue
        }
        described.push(path)
    }

    // A described file whose text is no longer what its entry was written from comes back for review.
    const changed = await Ledger.ChangedAsync(repo, await Ledger.ReadAsync(repo.Root), described)
    const changedSet = new Set(changed)

    // A file that is summarized but has no layer or tags comes back for a second pass.
    for (const path of described)
    {
        if (!changedSet.has(path) && Architecture.Lacks(architecture, path).some((field) => field !== 'summary'))
        {
            incomplete.push(path)
        }
    }

    const folders = [...FoldersOf(known)].filter((path) => architecture.folders[path] === undefined)
    const stale = await Architecture.StaleAsync(repo.Root, known)
    return { known, pending, changed, incomplete, stale: stale.files.length + stale.folders.length, skipped, folders }
}

export async function StatusAsync(repo: Repo, architecture: IArchitecture): Promise<IIngestCounts>
{
    const plan = await PlanAsync(repo, architecture)
    return {
        files: plan.pending.length, incomplete: plan.incomplete.length, changed: plan.changed.length, stale: plan.stale, folders: plan.folders.length,
        remaining: RemainingOf(plan),
    }
}

function RemainingOf(plan: Awaited<ReturnType<typeof PlanAsync>>): number
{
    return plan.pending.length + plan.incomplete.length + plan.changed.length + plan.stale + plan.folders.length
}

function ReasonOf(path: string, pendingSet: ReadonlySet<string>, changedSet: ReadonlySet<string>): IIngestFile['reason']
{
    if (pendingSet.has(path)) return 'new'
    if (changedSet.has(path)) return 'changed'
    return 'incomplete'
}

function CollectSummaries(architecture: IArchitecture): Map<string, string>
{
    const summaries = new Map<string, string>()
    for (const [path, entry] of Object.entries(architecture.files))
    {
        if (entry.summary !== undefined)
        {
            summaries.set(path, entry.summary)
        }
    }
    return summaries
}

async function BuildFileBatchAsync(repo: Repo, architecture: IArchitecture, graph: Graph, pool: readonly string[], size: number, pendingSet: ReadonlySet<string>, changedSet: ReadonlySet<string>): Promise<IIngestFile[]>
{
    const { usedBy } = Graph.Index(graph.Edges())
    const files: IIngestFile[] = []
    for (const path of pool.slice(0, size))
    {
        const full = await repo.ReadFileAsync(path).catch(() => '')
        const entry = architecture.files[path]
        files.push({
            path,
            reason: ReasonOf(path, pendingSet, changedSet),
            current: entry === undefined ? {} : { summary: entry.summary, layer: entry.layer, tags: entry.tags },
            missing: Architecture.Lacks(architecture, path),
            source: full.slice(0, MaxBatchFileChars),
            truncated: full.length > MaxBatchFileChars,
            imports: graph.ImportsOf(path),
            usedBy: usedBy.get(path) ?? [],
        })
    }
    return files
}

function BuildFolderBatch(architecture: IArchitecture, summaries: Map<string, string>, known: readonly string[], folders: readonly string[], size: number): IIngestFolder[]
{
    const done = (path: string): boolean => summaries.has(path) || architecture.folders[path] !== undefined
    const ready = folders
        .filter((folder) => known.every((path) => !path.startsWith(folder + '/') || done(path)))
        .filter((folder) => [...FoldersOf(known)].every((inner) => inner.slice(0, inner.lastIndexOf('/')) !== folder || done(inner)))
        .sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1))
        .slice(0, size)
    const batch: IIngestFolder[] = ready.map((path) =>
    {
        const children = known
            .filter((file) => file.slice(0, file.lastIndexOf('/')) === path)
            .map((file) => ({ path: file, summary: summaries.get(file) ?? '' }))
        const childFolders = [...FoldersOf(known)]
            .filter((folder) => folder.slice(0, folder.lastIndexOf('/')) === path)
            .map((folder) => ({ path: folder, summary: architecture.folders[folder] ?? '' }))
        return { path, children: [...childFolders, ...children].sort((a, b) => (a.path < b.path ? -1 : 1)) }
    })
    return batch
}

export async function NextBatchAsync(repo: Repo, architecture: IArchitecture, graph: Graph, size: number): Promise<IIngestBatch>
{
    const plan = await PlanAsync(repo, architecture)
    const summaries = CollectSummaries(architecture)
    const remaining = RemainingOf(plan)
    const layers = architecture.layers
    const subsystems = Object.fromEntries(Object.entries(architecture.subsystems).map(([name, entry]) => [name, entry.folders]))

    // Files come first: undescribed ones, then those that changed, then those whose entry is missing a layer
    // or tags. A folder is only ready once every file under it has been described.
    const pool = [...plan.pending, ...plan.changed, ...plan.incomplete]
    if (pool.length > 0)
    {
        const files = await BuildFileBatchAsync(repo, architecture, graph, pool, size, new Set(plan.pending), new Set(plan.changed))
        return { files, folders: [], skipped: plan.skipped, layers, subsystems, remaining }
    }

    // Then folders, deepest first, with what is inside them already summarized.
    const folders = BuildFolderBatch(architecture, summaries, plan.known, plan.folders, size)
    return { files: [], folders, skipped: plan.skipped, layers, subsystems, remaining }
}

interface IConfirmed
{
    files: string[]
    operations: string[]
    data: string[]
}

// Restamps entries whose text changed but whose descriptions are still true, without rewriting them.
export async function ConfirmAsync(repo: Repo, architecture: IArchitecture, paths?: readonly string[]): Promise<IConfirmed>
{
    const described = Object.entries(architecture.files).filter(([, entry]) => entry.summary !== undefined).map(([path]) => path)
    const changed = await Ledger.ChangedAsync(repo, await Ledger.ReadAsync(repo.Root), described)
    const wanted = paths === undefined ? undefined : new Set(paths)
    const files = wanted === undefined ? changed : changed.filter((path) => wanted.has(path))
    await Ledger.RecordAsync(repo, files)

    const drift = await DesignDriftAsync(repo, architecture)
    const covered = (changedFiles: readonly string[]): boolean => wanted === undefined || changedFiles.every((path) => wanted.has(path))
    const operations = drift.operations.filter((item) => covered(item.changedFiles)).map((item) => item.name)
    const data = drift.data.filter((item) => covered(item.changedFiles)).map((item) => item.name)
    const entries = [
        ...operations.map((name) => ({ kind: 'operations' as const, name, files: OperationFiles(architecture.operations[name]!) })),
        ...data.map((name) => ({ kind: 'data' as const, name, files: architecture.data[name]!.files ?? [] })),
    ]
    if (entries.length > 0)
    {
        await Ledger.RecordDesignAsync(repo, entries)
    }
    return { files, operations, data }
}
