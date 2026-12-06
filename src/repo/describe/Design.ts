import { dirname } from 'node:path'
import { SubsystemOfPath } from '../../../public/core/subsystems.ts'
import { type IArchitecture } from './Architecture.ts'
import type { IArchitecturePatch } from './ArchitectureWrite.ts'
import { DesignGuide } from './DesignGuide.ts'
import { BuildGraphIndex, DataUsage, DesignFiles, OperationFiles, ReviewDesign, type IDesignReview } from './DesignReview.ts'
import { Graph } from '../read/Graph.ts'
import { SkippedSummary } from '../../../public/data/folders.ts'
import { Ledger } from './Ledger.ts'
import type { Repo } from '../read/Repo.ts'

// Budgets keep every response comfortably under host tool caps (e.g. 40 KB) even on large repos;
// the overview is paged rather than trimmed, so the agent always sees every file.
const MaxBatchSourceChars = 12_000
const MinFileSourceChars = 400
const MaxFileSourceChars = 5_000
const MaxOperationsPerBatch = 3
const MaxFilesPerOperation = 8
const MaxOverviewPageChars = 12_000
const MaxFileLinks = 16
const MaxNearby = 8
const MaxPlaceBatch = 20

interface IDesignFile
{
    path: string
    summary: string
    layer: string
    subsystem: string
    tags: string[]
    source: string
    truncated: boolean
    imports: string[]
    usedBy: string[]
}

interface IDesignNearby
{
    path: string
    relation: 'imports' | 'usedBy'
    layer: string
    subsystem: string
    tags: string[]
    summary: string
}

interface IDesignUnplaced
{
    path: string
    subsystem: string
    layer: string
    tags: string[]
    summary: string
    imports: string[]
    usedBy: string[]
    near: string[]
}

interface IDesignOverviewFile
{
    path: string
    subsystem: string
    layer: string
    tags: string[]
    summary: string
    imports: number
    usedBy: number
}

interface IDesignOverview
{
    fileCount: number
    page: number
    pages: number
    subsystems: Record<string, { summary: string, folders: string[], files: number, layers: string[] }>
    folders: Array<{ path: string, summary: string, files: number }>
    files: IDesignOverviewFile[]
}

interface IDesignChanged
{
    kind: 'operation' | 'data'
    name: string
    reason: 'changed'
    changedFiles: string[]
    current: Record<string, unknown>
}

interface IDesignBatch
{
    mode: 'overview' | 'operations' | 'data' | 'place' | 'changed' | 'review' | 'done'
    remaining: number
    guide: string
    layers: string[]
    overview?: IDesignOverview
    data: Array<{ name: string, summary?: string, layer?: string, files: string[], missing: string[], readBy: string[], writtenBy: string[], suggestedLayers: string[] }>
    operations: Array<{
        name: string
        summary?: string
        missing: string[]
        optional: string[]
        reads: string[]
        writes: string[]
        steps: Array<{ text: string, files: string[] }>
        rules: string[]
        files: IDesignFile[]
        nearby: IDesignNearby[]
    }>
    unplaced: IDesignUnplaced[]
    changed: IDesignChanged[]
    review?: IDesignReview
}

export function ReadPage(value: string | null | undefined): number | undefined
{
    if (value === null || value === undefined || value.trim() === '')
    {
        return undefined
    }
    const page = Number.parseInt(value, 10)
    return Number.isFinite(page) && page >= 1 ? page : undefined
}

// The files the design must place: every described one but the generated and vendored ones.
function FilesToPlace(architecture: IArchitecture): string[]
{
    return Object.entries(architecture.files).filter(([path, entry]) => entry.summary !== undefined && SkippedSummary(path) === null).map(([path]) => path).sort()
}

function PlacedFiles(architecture: IArchitecture): Set<string>
{
    const placed = new Set<string>()
    for (const datum of Object.values(architecture.data))
    {
        for (const path of datum.files ?? [])
        {
            placed.add(path)
        }
    }
    for (const op of Object.values(architecture.operations))
    {
        for (const path of OperationFiles(op))
        {
            placed.add(path)
        }
    }
    return placed
}

function DataMissing(datum: { layer?: string, files?: string[] }): string[]
{
    const missing: string[] = []
    if (datum.layer === undefined)
    {
        missing.push('layer')
    }
    if ((datum.files ?? []).length === 0)
    {
        missing.push('files')
    }
    return missing
}

function OperationMissing(operation: { steps: Array<{ files: unknown[] }>, reads: unknown[], writes: unknown[] }): string[]
{
    const missing: string[] = []
    if (operation.steps.length === 0)
    {
        missing.push('steps')
    }
    else if (operation.steps.every((step) => step.files.length === 0))
    {
        missing.push('step files')
    }
    if (operation.reads.length === 0 && operation.writes.length === 0)
    {
        missing.push('reads or writes')
    }
    return missing
}

interface IDesignLeft
{
    started: boolean
    operations: number
    data: number
    unplaced: number
    changedOperations: number
    changedData: number
}

interface IDesignDrift
{
    operations: Array<{ name: string, changedFiles: string[] }>
    data: Array<{ name: string, changedFiles: string[] }>
}

const NoDrift: IDesignDrift = { operations: [], data: [] }

// An entry is only compared with the stamps it was written with; one written before stamps existed has none and counts as current.
export async function DesignDriftAsync(repo: Repo, architecture: IArchitecture): Promise<IDesignDrift>
{
    const stamps = await Ledger.ReadDesignAsync(repo.Root)
    const wanted = new Set<string>()
    for (const kind of ['operations', 'data'] as const)
    {
        for (const name of Object.keys(kind === 'operations' ? architecture.operations : architecture.data))
        {
            for (const path of Object.keys(stamps[kind][name] ?? {}))
            {
                wanted.add(path)
            }
        }
    }
    if (wanted.size === 0)
    {
        return NoDrift
    }
    const hashes = await Ledger.HashesAsync(repo, wanted)
    const Drifted = (recorded: Record<string, string> | undefined, named: readonly string[]): string[] =>
    {
        if (recorded === undefined)
        {
            return []
        }
        return named.filter((path) => recorded[path] !== undefined && hashes.has(path) && hashes.get(path) !== recorded[path]).sort()
    }
    const operations: IDesignDrift['operations'] = []
    for (const [name, operation] of Object.entries(architecture.operations))
    {
        const changedFiles = Drifted(stamps.operations[name], OperationFiles(operation))
        if (changedFiles.length > 0)
        {
            operations.push({ name, changedFiles })
        }
    }
    const data: IDesignDrift['data'] = []
    for (const [name, datum] of Object.entries(architecture.data))
    {
        const changedFiles = Drifted(stamps.data[name], datum.files ?? [])
        if (changedFiles.length > 0)
        {
            data.push({ name, changedFiles })
        }
    }
    return { operations, data }
}

// Records an apply: the files it names, and the files each operation and data entry it writes names, as they are now.
export async function RecordAppliedAsync(repo: Repo, patch: IArchitecturePatch, architecture: IArchitecture): Promise<void>
{
    await Ledger.RecordAsync(repo, Object.keys(patch.files ?? {}))
    const Names = (section: unknown): string[] => typeof section === 'object' && section !== null ? Object.keys(section) : []
    const entries: Array<{ kind: 'operations' | 'data', name: string, files: string[] }> = []
    const removed: Record<'operations' | 'data', string[]> = { operations: [], data: [] }
    for (const name of Names(patch.data))
    {
        const datum = architecture.data[name]
        if (datum === undefined)
        {
            removed.data.push(name)
        }
        else
        {
            entries.push({ kind: 'data', name, files: datum.files ?? [] })
        }
    }
    for (const name of Names(patch.operations))
    {
        const operation = architecture.operations[name]
        if (operation === undefined)
        {
            removed.operations.push(name)
        }
        else
        {
            entries.push({ kind: 'operations', name, files: OperationFiles(operation) })
        }
    }
    if (entries.length > 0)
    {
        await Ledger.RecordDesignAsync(repo, entries)
    }
    if (removed.data.length > 0)
    {
        await Ledger.ForgetDesignAsync(repo.Root, 'data', removed.data)
    }
    if (removed.operations.length > 0)
    {
        await Ledger.ForgetDesignAsync(repo.Root, 'operations', removed.operations)
    }
}

export function DesignLeft(architecture: IArchitecture, drift: IDesignDrift = NoDrift): IDesignLeft
{
    const operations = Object.values(architecture.operations).filter((operation) => OperationMissing(operation).length > 0).length
    const data = Object.values(architecture.data).filter((datum) => DataMissing(datum).length > 0).length
    const started = Object.keys(architecture.operations).length > 0
    const placed = PlacedFiles(architecture)
    const unplaced = started ? FilesToPlace(architecture).filter((path) => !placed.has(path)).length : 0
    return { started, operations, data, unplaced, changedOperations: drift.operations.length, changedData: drift.data.length }
}

function OverviewFile(path: string, architecture: IArchitecture, imports: ReadonlyMap<string, string[]>, usedBy: ReadonlyMap<string, string[]>): IDesignOverviewFile
{
    const entry = architecture.files[path]
    return {
        path,
        subsystem: SubsystemOfPath(architecture.subsystems, path) ?? '',
        layer: entry?.layer ?? '',
        tags: entry?.tags ?? [],
        summary: entry?.summary ?? '',
        imports: (imports.get(path) ?? []).length,
        usedBy: (usedBy.get(path) ?? []).length,
    }
}

// The whole described codebase in path order, cut into pages by size so nothing is ever left out.
function BuildOverview(architecture: IArchitecture, files: readonly string[], imports: ReadonlyMap<string, string[]>, usedBy: ReadonlyMap<string, string[]>, page: number): IDesignOverview
{
    const subsystems: IDesignOverview['subsystems'] = {}
    const subsystemLayers = new Map<string, Set<string>>()
    for (const [name, entry] of Object.entries(architecture.subsystems))
    {
        subsystems[name] = { summary: entry.summary ?? '', folders: entry.folders, files: 0, layers: [] }
        subsystemLayers.set(name, new Set())
    }
    const folderCounts = new Map<string, number>()
    const rows: IDesignOverviewFile[] = []
    for (const path of files)
    {
        const row = OverviewFile(path, architecture, imports, usedBy)
        rows.push(row)
        if (row.subsystem !== '' && subsystems[row.subsystem])
        {
            subsystems[row.subsystem]!.files++
            if (row.layer !== '')
            {
                subsystemLayers.get(row.subsystem)!.add(row.layer)
            }
        }
        const folder = dirname(path) === '.' ? '' : dirname(path)
        if (folder !== '')
        {
            folderCounts.set(folder, (folderCounts.get(folder) ?? 0) + 1)
        }
    }
    for (const [name, layers] of subsystemLayers)
    {
        subsystems[name]!.layers = architecture.layers.filter((layer) => layers.has(layer))
    }

    const pages: IDesignOverviewFile[][] = [[]]
    let pageChars = 0
    for (const row of rows)
    {
        const cost = JSON.stringify(row).length + 1
        if (pageChars + cost > MaxOverviewPageChars && pages[pages.length - 1]!.length > 0)
        {
            pages.push([])
            pageChars = 0
        }
        pages[pages.length - 1]!.push(row)
        pageChars += cost
    }
    const index = Math.min(Math.max(1, page), pages.length)
    const first = index === 1
    return {
        fileCount: rows.length,
        page: index,
        pages: pages.length,
        subsystems: first ? subsystems : {},
        folders: first ? [...folderCounts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, count]) => ({ path, summary: architecture.folders[path] ?? '', files: count })) : [],
        files: pages[index - 1]!,
    }
}

// page: which page of the overview to return; given, it is returned whatever stage the pass is at.
export async function DesignNextAsync(repo: Repo, architecture: IArchitecture, graph: Graph, size: number, cliPath: string, page?: number): Promise<IDesignBatch>
{
    const known = await repo.ListFilesAsync()
    const files = DesignFiles(known)
    const inDesign = new Set(files)
    const { imports, usedBy } = BuildGraphIndex(graph, inDesign)

    const DescribeFile = async (path: string, sourceCap: number): Promise<IDesignFile> =>
    {
        const fullSource = await repo.ReadFileAsync(path).catch(() => '')
        const entry = architecture.files[path]
        return {
            path,
            summary: entry?.summary ?? '',
            layer: entry?.layer ?? '',
            subsystem: SubsystemOfPath(architecture.subsystems, path) ?? '',
            tags: entry?.tags ?? [],
            source: fullSource.slice(0, sourceCap),
            truncated: fullSource.length > sourceCap,
            imports: graph.ImportsOf(path).slice(0, MaxFileLinks),
            usedBy: (usedBy.get(path) ?? []).slice(0, MaxFileLinks),
        }
    }

    const { data, operations } = architecture
    const { readBy, writtenBy, touchedLayers } = DataUsage(architecture)

    const dataRows = Object.entries(data).map(([name, datum]) =>
    {
        return {
            name,
            summary: datum.summary,
            layer: datum.layer,
            files: datum.files ?? [],
            missing: DataMissing(datum),
            readBy: readBy.get(name) ?? [],
            writtenBy: writtenBy.get(name) ?? [],
            suggestedLayers: architecture.layers.filter((layer) => touchedLayers.get(name)?.has(layer)),
        }
    })
    const operationRows = Object.entries(operations).map(([name, operation]) => ({ name, operation, missing: OperationMissing(operation) }))
    const operationsLeft = operationRows.filter((row) => row.missing.length > 0)
    const dataLeft = dataRows.filter((row) => row.missing.length > 0)
    const hasOperations = Object.keys(operations).length > 0
    const review = hasOperations ? ReviewDesign(architecture, graph, known, size) : undefined
    const placedNow = PlacedFiles(architecture)
    const unplaced = hasOperations ? FilesToPlace(architecture).filter((path) => !placedNow.has(path)) : []
    const drift = hasOperations ? await DesignDriftAsync(repo, architecture) : NoDrift
    const remaining = !hasOperations ? 1 : operationsLeft.length + dataLeft.length + unplaced.length + drift.operations.length + drift.data.length + review!.blocking.length

    // Keep overview near the top of the serialized JSON so it is never clipped if a host truncates long tool replies.
    const batch: IDesignBatch = {
        mode: 'done',
        remaining,
        guide: DesignGuide(cliPath, repo.Root),
        layers: architecture.layers,
        overview: page !== undefined ? BuildOverview(architecture, files, imports, usedBy, page) : undefined,
        data: dataRows,
        operations: [],
        unplaced: [],
        changed: [],
        review: undefined,
    }

    if (!hasOperations)
    {
        batch.mode = 'overview'
        batch.overview ??= BuildOverview(architecture, files, imports, usedBy, 1)
        return batch
    }

    if (operationsLeft.length > 0)
    {
        batch.mode = 'operations'
        const selected = operationsLeft.slice(0, Math.min(size, MaxOperationsPerBatch))
        const opFilesByRow = selected.map((row) => OperationFiles(row.operation))
        const totalFiles = opFilesByRow.reduce((sum, list) => sum + Math.min(MaxFilesPerOperation, list.length), 0)
        const perFile = totalFiles === 0
            ? MaxFileSourceChars
            : Math.max(MinFileSourceChars, Math.min(MaxFileSourceChars, Math.floor(MaxBatchSourceChars / totalFiles)))
        for (let index = 0; index < selected.length; index++)
        {
            const row = selected[index]!
            const opFileList = opFilesByRow[index]!
            const described: IDesignFile[] = []
            for (const path of opFileList.slice(0, MaxFilesPerOperation))
            {
                described.push(await DescribeFile(path, perFile))
            }

            const inOp = new Set(opFileList)
            const nearbyMap = new Map<string, 'imports' | 'usedBy'>()
            for (const path of opFileList)
            {
                for (const target of imports.get(path) ?? [])
                {
                    if (!inOp.has(target) && !nearbyMap.has(target))
                    {
                        nearbyMap.set(target, 'imports')
                    }
                }
            }
            for (const path of opFileList)
            {
                for (const caller of usedBy.get(path) ?? [])
                {
                    if (!inOp.has(caller) && !nearbyMap.has(caller))
                    {
                        nearbyMap.set(caller, 'usedBy')
                    }
                }
            }
            const nearby: IDesignNearby[] = [...nearbyMap.entries()]
                .slice(0, MaxNearby)
                .map(([path, relation]) =>
                {
                    const entry = architecture.files[path]
                    return { path, relation, layer: entry?.layer ?? '', subsystem: SubsystemOfPath(architecture.subsystems, path) ?? '', tags: entry?.tags ?? [], summary: entry?.summary ?? '' }
                })

            const optional: string[] = []
            if (row.operation.summary === undefined)
            {
                optional.push('summary')
            }
            if (row.operation.rules.length === 0)
            {
                optional.push('rules')
            }
            batch.operations.push({
                name: row.name,
                summary: row.operation.summary,
                missing: row.missing,
                optional,
                reads: row.operation.reads,
                writes: row.operation.writes,
                steps: row.operation.steps,
                rules: row.operation.rules,
                files: described,
                nearby,
            })
        }
        return batch
    }

    if (dataLeft.length > 0)
    {
        batch.mode = 'data'
        return batch
    }

    if (unplaced.length > 0)
    {
        // Each file comes with where its neighbours already sit, as a hint, never a decision.
        const homes = new Map<string, Set<string>>()
        const AddHome = (path: string, home: string): void =>
        {
            const homeSet = homes.get(path) ?? new Set<string>()
            homeSet.add(home)
            homes.set(path, homeSet)
        }
        for (const [name, datum] of Object.entries(data))
        {
            for (const path of datum.files ?? [])
            {
                AddHome(path, `data: ${name}`)
            }
        }
        for (const [name, op] of Object.entries(operations))
        {
            for (const path of OperationFiles(op))
            {
                AddHome(path, `operation: ${name}`)
            }
        }
        batch.mode = 'place'
        batch.unplaced = unplaced.slice(0, Math.max(size, MaxPlaceBatch)).map((path) =>
        {
            const entry = architecture.files[path]
            const near = new Set<string>()
            for (const other of [...(imports.get(path) ?? []), ...(usedBy.get(path) ?? [])])
            {
                for (const home of homes.get(other) ?? [])
                {
                    near.add(home)
                }
            }
            return {
                path, subsystem: SubsystemOfPath(architecture.subsystems, path) ?? '', layer: entry?.layer ?? '', tags: entry?.tags ?? [], summary: entry?.summary ?? '',
                imports: (imports.get(path) ?? []).slice(0, MaxFileLinks), usedBy: (usedBy.get(path) ?? []).slice(0, MaxFileLinks),
                near: [...near].sort().slice(0, MaxNearby),
            }
        })
        return batch
    }

    if (drift.operations.length + drift.data.length > 0)
    {
        batch.mode = 'changed'
        const BuildChangedRow = (kind: 'operation' | 'data', item: { name: string, changedFiles: string[] }): IDesignChanged =>
        {
            return {
                kind, name: item.name, reason: 'changed', changedFiles: item.changedFiles,
                current: { ...(kind === 'operation' ? operations[item.name]! : data[item.name]!) },
            }
        }
        batch.changed = [...drift.operations.map((item) => BuildChangedRow('operation', item)), ...drift.data.map((item) => BuildChangedRow('data', item))].slice(0, Math.min(size, MaxOperationsPerBatch))
        return batch
    }

    batch.review = review
    batch.mode = review!.blocking.length > 0 ? 'review' : 'done'
    return batch
}
