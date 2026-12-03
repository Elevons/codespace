import { dirname } from 'node:path'
import { SubsystemOf, type IArchitecture, type IArchitecturePatch } from './Architecture.ts'
import { DesignGuide } from './DesignGuide.ts'
import type { Graph } from '../read/Graph.ts'
import { SkippedSummary } from './Ingest.ts'
import { Ledger } from './Ledger.ts'
import type { Repo } from '../read/Repo.ts'
import { spreadOfFiles } from '../../../public/core/subsystems.ts'

export const DefaultDesignSize = 8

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
const MaxUncoveredImportsPerOp = 6
const MaxUnplacedListed = 150
const MaxPlaceBatch = 20
const MaxDataFiles = 15
const CodeFileMention = /\b[\w-]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|cs|py|go|rs|java|kt|rb|php|swift|cpp|hpp|c|h|vue|svelte)\b/

export interface IDesignFile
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

export interface IDesignNearby
{
    path: string
    relation: 'imports' | 'usedBy'
    layer: string
    subsystem: string
    tags: string[]
    summary: string
}

export interface IDesignUnplaced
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

export interface IDesignOverviewFile
{
    path: string
    subsystem: string
    layer: string
    tags: string[]
    summary: string
    imports: number
    usedBy: number
}

export interface IDesignOverview
{
    fileCount: number
    page: number
    pages: number
    subsystems: Record<string, { summary: string, folders: string[], files: number, layers: string[] }>
    folders: Array<{ path: string, summary: string, files: number }>
    files: IDesignOverviewFile[]
}

export interface IDesignCoverage
{
    files: number
    placedFiles: number
    ratio: number
    unplaced: string[]
    uncoveredSubsystems: Array<{ name: string, files: number, summary: string }>
}

export interface IDesignOverlap
{
    operations: [string, string]
    sharedFiles: string[]
    similarity: number
}

export interface IDesignDivergence
{
    operation: string
    unplacedImports: Array<{ path: string, layer: string, tags: string[], summary: string }>
}

export interface IDesignReview
{
    coverage: IDesignCoverage
    orphanData: string[]
    externalInputs: string[]
    finalOutputs: string[]
    overlaps: IDesignOverlap[]
    divergences: IDesignDivergence[]
    issues: string[]
    blocking: string[]
}

export interface IDesignChanged
{
    kind: 'operation' | 'data'
    name: string
    reason: 'changed'
    changedFiles: string[]
    current: Record<string, unknown>
}

export interface IDesignBatch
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
    if (value === null || value === undefined || value.trim() === '') return undefined
    const page = Number.parseInt(value, 10)
    return Number.isFinite(page) && page >= 1 ? page : undefined
}

// Every file the design can name: all of them but the generated and vendored ones settled with a summary alone.
function DesignFiles(known: readonly string[]): string[]
{
    return known.filter((path) => SkippedSummary(path) === null).sort()
}

// The files the design must place: every described one but the generated and vendored ones.
function FilesToPlace(architecture: IArchitecture): string[]
{
    return Object.entries(architecture.files).filter(([path, entry]) => entry.summary !== undefined && SkippedSummary(path) === null).map(([path]) => path).sort()
}

function PlacedFiles(architecture: IArchitecture): Set<string>
{
    const placed = new Set<string>()
    for (const datum of Object.values(architecture.data)) for (const path of datum.files ?? []) placed.add(path)
    for (const op of Object.values(architecture.operations))
    {
        for (const path of op.files) placed.add(path)
        for (const step of op.steps) for (const path of step.files) placed.add(path)
    }
    return placed
}

export function DataMissing(datum: { layer?: string, files?: string[] }): string[]
{
    const missing: string[] = []
    if (datum.layer === undefined) missing.push('layer')
    if ((datum.files ?? []).length === 0) missing.push('files')
    return missing
}

export function OperationMissing(operation: { steps: Array<{ files: unknown[] }>, reads: unknown[], writes: unknown[] }): string[]
{
    const missing: string[] = []
    if (operation.steps.length === 0) missing.push('steps')
    else if (operation.steps.every((step) => step.files.length === 0)) missing.push('step files')
    if (operation.reads.length === 0 && operation.writes.length === 0) missing.push('reads or writes')
    return missing
}

export interface IDesignLeft
{
    started: boolean
    operations: number
    data: number
    unplaced: number
    changedOperations: number
    changedData: number
}

export interface IDesignDrift
{
    operations: Array<{ name: string, changedFiles: string[] }>
    data: Array<{ name: string, changedFiles: string[] }>
}

const NoDrift: IDesignDrift = { operations: [], data: [] }

function OperationFiles(operation: { files: readonly string[], steps: ReadonlyArray<{ files: readonly string[] }> }): string[]
{
    return [...new Set([...operation.files, ...operation.steps.flatMap((step) => step.files)])]
}

// An entry is only compared with the stamps it was written with; one written before stamps existed has none and counts as current.
export async function DesignDriftAsync(repo: Repo, architecture: IArchitecture): Promise<IDesignDrift>
{
    const stamps = await Ledger.ReadDesignAsync(repo.Root)
    const wanted = new Set<string>()
    for (const kind of ['operations', 'data'] as const)
        for (const [name, entries] of Object.entries(kind === 'operations' ? architecture.operations : architecture.data))
            if (entries !== undefined) for (const path of Object.keys(stamps[kind][name] ?? {})) wanted.add(path)
    if (wanted.size === 0) return NoDrift
    const hashes = await Ledger.HashesAsync(repo, wanted)
    const drifted = (recorded: Record<string, string> | undefined, named: readonly string[]): string[] =>
        recorded === undefined ? [] : named.filter((path) => recorded[path] !== undefined && hashes.has(path) && hashes.get(path) !== recorded[path]).sort()
    const operations: IDesignDrift['operations'] = []
    for (const [name, operation] of Object.entries(architecture.operations))
    {
        const changedFiles = drifted(stamps.operations[name], OperationFiles(operation))
        if (changedFiles.length > 0) operations.push({ name, changedFiles })
    }
    const data: IDesignDrift['data'] = []
    for (const [name, datum] of Object.entries(architecture.data))
    {
        const changedFiles = drifted(stamps.data[name], datum.files ?? [])
        if (changedFiles.length > 0) data.push({ name, changedFiles })
    }
    return { operations, data }
}

// Records an apply: the files it names, and the files each operation and data entry it writes names, as they are now.
export async function RecordAppliedAsync(repo: Repo, patch: IArchitecturePatch, architecture: IArchitecture): Promise<void>
{
    await Ledger.RecordAsync(repo, Object.keys(patch.files ?? {}))
    const names = (section: unknown): string[] => typeof section === 'object' && section !== null ? Object.keys(section) : []
    const entries: Array<{ kind: 'operations' | 'data', name: string, files: string[] }> = []
    const removed: Record<'operations' | 'data', string[]> = { operations: [], data: [] }
    for (const name of names(patch.data))
    {
        const datum = architecture.data[name]
        if (datum === undefined) removed.data.push(name)
        else entries.push({ kind: 'data', name, files: datum.files ?? [] })
    }
    for (const name of names(patch.operations))
    {
        const operation = architecture.operations[name]
        if (operation === undefined) removed.operations.push(name)
        else entries.push({ kind: 'operations', name, files: OperationFiles(operation) })
    }
    if (entries.length > 0) await Ledger.RecordDesignAsync(repo, entries)
    if (removed.data.length > 0) await Ledger.ForgetDesignAsync(repo.Root, 'data', removed.data)
    if (removed.operations.length > 0) await Ledger.ForgetDesignAsync(repo.Root, 'operations', removed.operations)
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

function BuildGraphIndex(graph: Graph, inDesign: ReadonlySet<string>): { imports: Map<string, string[]>, usedBy: Map<string, string[]> }
{
    const imports = new Map<string, string[]>()
    const usedBy = new Map<string, string[]>()
    for (const [from, to] of graph.Edges())
    {
        if (from === to || !inDesign.has(from) || !inDesign.has(to)) continue
        imports.set(from, [...(imports.get(from) ?? []), to])
        usedBy.set(to, [...(usedBy.get(to) ?? []), from])
    }
    return { imports, usedBy }
}

function OverviewFile(path: string, architecture: IArchitecture, imports: ReadonlyMap<string, string[]>, usedBy: ReadonlyMap<string, string[]>): IDesignOverviewFile
{
    const entry = architecture.files[path]
    return {
        path,
        subsystem: SubsystemOf(architecture, path) ?? '',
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
            if (row.layer !== '') subsystemLayers.get(row.subsystem)!.add(row.layer)
        }
        const folder = dirname(path) === '.' ? '' : dirname(path)
        if (folder !== '') folderCounts.set(folder, (folderCounts.get(folder) ?? 0) + 1)
    }
    for (const [name, layers] of subsystemLayers) subsystems[name]!.layers = architecture.layers.filter((layer) => layers.has(layer))

    const pages: IDesignOverviewFile[][] = [[]]
    let size = 0
    for (const row of rows)
    {
        const cost = JSON.stringify(row).length + 1
        if (size + cost > MaxOverviewPageChars && pages[pages.length - 1]!.length > 0) { pages.push([]); size = 0 }
        pages[pages.length - 1]!.push(row)
        size += cost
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

export function ReviewDesign(architecture: IArchitecture, graph: Graph, known: readonly string[], size = DefaultDesignSize): IDesignReview
{
    const files = DesignFiles(known)
    const inDesign = new Set(files)
    const { imports } = BuildGraphIndex(graph, inDesign)

    const { data, operations } = architecture
    const opEntries = Object.entries(operations)
    const placed = new Set<string>()
    const opFiles = new Map<string, Set<string>>()
    const readers = new Map<string, string[]>()
    const writers = new Map<string, string[]>()
    for (const [name, datum] of Object.entries(data))
    {
        readers.set(name, []); writers.set(name, [])
        for (const path of datum.files ?? []) placed.add(path)
    }
    for (const [name, op] of opEntries)
    {
        const set = new Set<string>([...op.files, ...op.steps.flatMap((step) => step.files)].filter((path) => inDesign.has(path)))
        for (const path of set) placed.add(path)
        opFiles.set(name, set)
        for (const datum of op.reads) readers.get(datum)?.push(name)
        for (const datum of op.writes) writers.get(datum)?.push(name)
    }

    const placedFiles = files.filter((path) => placed.has(path)).length
    const ratio = files.length === 0 ? 1 : Number((placedFiles / files.length).toFixed(2))
    const unplaced = files.filter((path) => !placed.has(path))

    const subsystemCounts = new Map<string, { total: number, placed: number }>()
    for (const path of files)
    {
        const subsystem = SubsystemOf(architecture, path)
        if (subsystem === undefined) continue
        const counts = subsystemCounts.get(subsystem) ?? { total: 0, placed: 0 }
        counts.total++
        if (placed.has(path)) counts.placed++
        subsystemCounts.set(subsystem, counts)
    }
    const uncoveredSubsystems = [...subsystemCounts.entries()]
        .filter(([, counts]) => counts.placed === 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, counts]) => ({ name, files: counts.total, summary: architecture.subsystems[name]?.summary ?? '' }))

    const orphanData: string[] = []
    const externalInputs: string[] = []
    const finalOutputs: string[] = []
    const issues: string[] = []
    const blocking: string[] = []
    const subsystemNames = new Set(Object.keys(architecture.subsystems).map((name) => name.toLowerCase()))

    for (const [name, datum] of Object.entries(data))
    {
        const readCount = (readers.get(name) ?? []).length
        const writeCount = (writers.get(name) ?? []).length
        if (readCount === 0 && writeCount === 0)
        {
            orphanData.push(name)
            if (opEntries.length > 0) blocking.push(`The data "${name}" is neither read nor written by any operation; connect it to an operation or remove it.`)
        }
        else if (writeCount === 0) externalInputs.push(name)
        else if (readCount === 0) finalOutputs.push(name)
        if (datum.summary === undefined) issues.push(`The data "${name}" has no summary.`)
        if ((datum.files ?? []).length > MaxDataFiles)
            issues.push(`The data "${name}" holds ${(datum.files ?? []).length} files; keep the few that define or store it, move code that uses it into operation steps, or split it into several entries.`)
        if (subsystemNames.has(name.toLowerCase()) || name.includes('/') || CodeFileMention.test(name))
            issues.push(`The data "${name}" looks like a subsystem, folder, or file path; check that it names data kept or passed, not a module.`)
    }

    for (const subsystem of uncoveredSubsystems)
        blocking.push(`The subsystem "${subsystem.name}" (${subsystem.files} files) has no file in any operation or data; decide where its files belong.`)

    if (opEntries.length > 0 && unplaced.length > 0)
        issues.push(`${unplaced.length} of ${files.length} files are in no operation and no data (listed in "coverage.unplaced"); for each, decide whether it does work in an operation or holds data.`)

    const divergences: IDesignDivergence[] = []
    for (const [name, op] of opEntries)
    {
        if (op.summary === undefined) issues.push(`The operation "${name}" has no summary.`)
        const spread = spreadOfFiles(architecture.subsystems, [...(opFiles.get(name) ?? [])])
        if (spread.others.length > 0)
            issues.push(`The operation "${name}" spans ${spread.others.length + 1} subsystems: it stands on "${spread.principal}" and also touches ${spread.others.map((other) => `"${other}"`).join(', ')}; check it is one operation, not several.`)
        const stepFileSet = new Set(op.steps.flatMap((step) => step.files))
        const untied = op.files.filter((path) => !stepFileSet.has(path))
        if (op.steps.length > 0 && untied.length > 0)
            issues.push(`The operation "${name}" lists ${untied.length} file(s) not tied to any step: ${untied.slice(0, 5).join(', ')}.`)
        if (op.steps.some((step) => CodeFileMention.test(step.text)))
            issues.push(`A step in "${name}" names a file in its text; write steps in plain words and keep file paths in step.files.`)

        // Files this operation's files import that nothing in the design names yet.
        const missing = new Set<string>()
        for (const path of opFiles.get(name) ?? [])
            for (const target of imports.get(path) ?? []) if (!placed.has(target)) missing.add(target)
        if (missing.size > 0)
        {
            const list = [...missing].sort().slice(0, MaxUncoveredImportsPerOp).map((path) =>
            {
                const entry = architecture.files[path]
                return { path, layer: entry?.layer ?? '', tags: entry?.tags ?? [], summary: entry?.summary ?? '' }
            })
            divergences.push({ operation: name, unplacedImports: list })
        }
    }
    divergences.sort((a, b) => b.unplacedImports.length - a.unplacedImports.length || a.operation.localeCompare(b.operation))

    const overlaps: IDesignOverlap[] = []
    for (let i = 0; i < opEntries.length; i++)
    {
        const [nameA] = opEntries[i]!
        const setA = opFiles.get(nameA)!
        if (setA.size < 2) continue
        for (let j = i + 1; j < opEntries.length; j++)
        {
            const [nameB] = opEntries[j]!
            const setB = opFiles.get(nameB)!
            if (setB.size < 2) continue
            const shared = [...setA].filter((path) => setB.has(path)).sort()
            if (shared.length < 2) continue
            const union = setA.size + setB.size - shared.length
            const similarity = shared.length / union
            const containment = shared.length / Math.min(setA.size, setB.size)
            if (similarity >= 0.6 || containment >= 0.85)
                overlaps.push({ operations: [nameA, nameB], sharedFiles: shared, similarity: Number(similarity.toFixed(2)) })
        }
    }
    overlaps.sort((a, b) => b.similarity - a.similarity || a.operations[0].localeCompare(b.operations[0]))

    const reviewLimit = Math.min(size, 6)
    return {
        coverage: { files: files.length, placedFiles, ratio, unplaced: unplaced.slice(0, MaxUnplacedListed), uncoveredSubsystems },
        orphanData,
        externalInputs,
        finalOutputs,
        overlaps: overlaps.slice(0, reviewLimit),
        divergences: divergences.slice(0, reviewLimit),
        issues: issues.slice(0, Math.min(Math.max(size * 2, 16), 20)),
        blocking,
    }
}

// page: which page of the overview to return; given, it is returned whatever stage the pass is at.
export async function DesignNextAsync(repo: Repo, architecture: IArchitecture, graph: Graph, size: number, cli: string, page?: number): Promise<IDesignBatch>
{
    const known = await repo.ListFilesAsync()
    const files = DesignFiles(known)
    const inDesign = new Set(files)
    const { imports, usedBy } = BuildGraphIndex(graph, inDesign)

    const describe = async (path: string, cap: number): Promise<IDesignFile> =>
    {
        const full = await repo.ReadFileAsync(path).catch(() => '')
        const entry = architecture.files[path]
        return {
            path,
            summary: entry?.summary ?? '',
            layer: entry?.layer ?? '',
            subsystem: SubsystemOf(architecture, path) ?? '',
            tags: entry?.tags ?? [],
            source: full.slice(0, cap),
            truncated: full.length > cap,
            imports: graph.ImportsOf(path).slice(0, MaxFileLinks),
            usedBy: (usedBy.get(path) ?? []).slice(0, MaxFileLinks),
        }
    }

    const { data, operations } = architecture
    const readBy = new Map<string, string[]>()
    const writtenBy = new Map<string, string[]>()
    const touchedLayers = new Map<string, Set<string>>()
    for (const name of Object.keys(data))
    {
        readBy.set(name, [])
        writtenBy.set(name, [])
        touchedLayers.set(name, new Set())
    }
    for (const [opName, op] of Object.entries(operations))
    {
        const opLayers = op.files.map((path) => architecture.files[path]?.layer).filter((layer): layer is string => layer !== undefined)
        for (const name of op.reads)
        {
            readBy.get(name)?.push(opName)
            for (const layer of opLayers) touchedLayers.get(name)?.add(layer)
        }
        for (const name of op.writes)
        {
            writtenBy.get(name)?.push(opName)
            for (const layer of opLayers) touchedLayers.get(name)?.add(layer)
        }
    }

    const dataRows = Object.entries(data).map(([name, datum]) => ({
        name,
        summary: datum.summary,
        layer: datum.layer,
        files: datum.files ?? [],
        missing: DataMissing(datum),
        readBy: readBy.get(name) ?? [],
        writtenBy: writtenBy.get(name) ?? [],
        suggestedLayers: architecture.layers.filter((layer) => touchedLayers.get(name)?.has(layer)),
    }))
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
        guide: DesignGuide(cli, repo.Root),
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
        const totalFiles = selected.reduce((sum, row) => sum + Math.min(MaxFilesPerOperation, row.operation.files.length), 0)
        const perFile = totalFiles === 0
            ? MaxFileSourceChars
            : Math.max(MinFileSourceChars, Math.min(MaxFileSourceChars, Math.floor(MaxBatchSourceChars / totalFiles)))
        for (const row of selected)
        {
            const described: IDesignFile[] = []
            for (const path of row.operation.files.slice(0, MaxFilesPerOperation)) described.push(await describe(path, perFile))

            const inOp = new Set(row.operation.files)
            const nearbyMap = new Map<string, 'imports' | 'usedBy'>()
            for (const path of row.operation.files)
                for (const target of imports.get(path) ?? []) if (!inOp.has(target) && !nearbyMap.has(target)) nearbyMap.set(target, 'imports')
            for (const path of row.operation.files)
                for (const caller of usedBy.get(path) ?? []) if (!inOp.has(caller) && !nearbyMap.has(caller)) nearbyMap.set(caller, 'usedBy')
            const nearby: IDesignNearby[] = [...nearbyMap.entries()]
                .slice(0, MaxNearby)
                .map(([path, relation]) =>
                {
                    const entry = architecture.files[path]
                    return { path, relation, layer: entry?.layer ?? '', subsystem: SubsystemOf(architecture, path) ?? '', tags: entry?.tags ?? [], summary: entry?.summary ?? '' }
                })

            const optional: string[] = []
            if (row.operation.summary === undefined) optional.push('summary')
            if (row.operation.rules.length === 0) optional.push('rules')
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
        const addHome = (path: string, home: string): void => { const set = homes.get(path) ?? new Set(); set.add(home); homes.set(path, set) }
        for (const [name, datum] of Object.entries(data)) for (const path of datum.files ?? []) addHome(path, `data: ${name}`)
        for (const [name, op] of Object.entries(operations))
            for (const path of [...op.files, ...op.steps.flatMap((step) => step.files)]) addHome(path, `operation: ${name}`)
        batch.mode = 'place'
        batch.unplaced = unplaced.slice(0, Math.max(size, MaxPlaceBatch)).map((path) =>
        {
            const entry = architecture.files[path]
            const near = new Set<string>()
            for (const other of [...(imports.get(path) ?? []), ...(usedBy.get(path) ?? [])]) for (const home of homes.get(other) ?? []) near.add(home)
            return {
                path, subsystem: SubsystemOf(architecture, path) ?? '', layer: entry?.layer ?? '', tags: entry?.tags ?? [], summary: entry?.summary ?? '',
                imports: (imports.get(path) ?? []).slice(0, MaxFileLinks), usedBy: (usedBy.get(path) ?? []).slice(0, MaxFileLinks),
                near: [...near].sort().slice(0, MaxNearby),
            }
        })
        return batch
    }

    if (drift.operations.length + drift.data.length > 0)
    {
        batch.mode = 'changed'
        const row = (kind: 'operation' | 'data', item: { name: string, changedFiles: string[] }): IDesignChanged => ({
            kind, name: item.name, reason: 'changed', changedFiles: item.changedFiles,
            current: { ...(kind === 'operation' ? operations[item.name]! : data[item.name]!) },
        })
        batch.changed = [...drift.operations.map((item) => row('operation', item)), ...drift.data.map((item) => row('data', item))].slice(0, Math.min(size, MaxOperationsPerBatch))
        return batch
    }

    batch.review = review
    batch.mode = review!.blocking.length > 0 ? 'review' : 'done'
    return batch
}
