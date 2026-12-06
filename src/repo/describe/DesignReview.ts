import { type IArchitecture } from './Architecture.ts'
import { Graph } from '../read/Graph.ts'
import { SkippedSummary } from '../../../public/data/folders.ts'
import { SpreadOfFiles, SubsystemOfPath } from '../../../public/core/subsystems.ts'

export const DefaultDesignSize = 8

const MaxUncoveredImportsPerOp = 6
const MaxUnplacedListed = 150
const MaxDataFiles = 15
const CodeFileMention = /\b[\w-]+\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|cs|py|go|rs|java|kt|rb|php|swift|cpp|hpp|c|h|vue|svelte)\b/

interface IDesignCoverage
{
    files: number
    placedFiles: number
    ratio: number
    unplaced: string[]
    uncoveredSubsystems: Array<{ name: string, files: number, summary: string }>
}

interface IDesignOverlap
{
    operations: [string, string]
    sharedFiles: string[]
    similarity: number
}

interface IDesignDivergence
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

// Every file the design can name: all of them but the generated and vendored ones settled with a summary alone.
export function DesignFiles(known: readonly string[]): string[]
{
    return known.filter((path) => SkippedSummary(path) === null).sort()
}

export function OperationFiles(operation: { files: readonly string[], steps: ReadonlyArray<{ files: readonly string[] }> }): string[]
{
    return [...new Set([...operation.files, ...operation.steps.flatMap((step) => step.files)])]
}

export function DataUsage(architecture: IArchitecture): { readBy: Map<string, string[]>, writtenBy: Map<string, string[]>, touchedLayers: Map<string, Set<string>> }
{
    const readBy = new Map<string, string[]>()
    const writtenBy = new Map<string, string[]>()
    const touchedLayers = new Map<string, Set<string>>()
    for (const name of Object.keys(architecture.data))
    {
        readBy.set(name, [])
        writtenBy.set(name, [])
        touchedLayers.set(name, new Set())
    }
    for (const [opName, op] of Object.entries(architecture.operations))
    {
        const opLayers = OperationFiles(op).map((path) => architecture.files[path]?.layer).filter((layer): layer is string => layer !== undefined)
        for (const name of op.reads)
        {
            readBy.get(name)?.push(opName)
            for (const layer of opLayers)
            {
                touchedLayers.get(name)?.add(layer)
            }
        }
        for (const name of op.writes)
        {
            writtenBy.get(name)?.push(opName)
            for (const layer of opLayers)
            {
                touchedLayers.get(name)?.add(layer)
            }
        }
    }
    return { readBy, writtenBy, touchedLayers }
}

export function BuildGraphIndex(graph: Graph, inDesign: ReadonlySet<string>): { imports: Map<string, string[]>, usedBy: Map<string, string[]> }
{
    return Graph.Index(graph.Edges(), (from, to) => inDesign.has(from) && inDesign.has(to))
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
    const { readBy: readers, writtenBy: writers } = DataUsage(architecture)
    for (const datum of Object.values(data))
    {
        for (const path of datum.files ?? [])
        {
            placed.add(path)
        }
    }
    for (const [name, op] of opEntries)
    {
        const opFileSet = new Set(OperationFiles(op).filter((path) => inDesign.has(path)))
        for (const path of opFileSet)
        {
            placed.add(path)
        }
        opFiles.set(name, opFileSet)
    }

    const placedFiles = files.filter((path) => placed.has(path)).length
    const ratio = files.length === 0 ? 1 : Number((placedFiles / files.length).toFixed(2))
    const unplaced = files.filter((path) => !placed.has(path))

    const subsystemCounts = new Map<string, { total: number, placed: number }>()
    for (const path of files)
    {
        const subsystem = SubsystemOfPath(architecture.subsystems, path)
        if (subsystem === undefined)
        {
            continue
        }
        const tally = subsystemCounts.get(subsystem) ?? { total: 0, placed: 0 }
        tally.total++
        if (placed.has(path))
        {
            tally.placed++
        }
        subsystemCounts.set(subsystem, tally)
    }
    const uncoveredSubsystems = [...subsystemCounts.entries()]
        .filter(([, tally]) => tally.placed === 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, tally]) => ({ name, files: tally.total, summary: architecture.subsystems[name]?.summary ?? '' }))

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
            if (opEntries.length > 0)
            {
                blocking.push(`The data "${name}" is neither read nor written by any operation; connect it to an operation or remove it.`)
            }
        }
        else if (writeCount === 0)
        {
            externalInputs.push(name)
        }
        else if (readCount === 0)
        {
            finalOutputs.push(name)
        }
        if (datum.summary === undefined)
        {
            issues.push(`The data "${name}" has no summary.`)
        }
        if ((datum.files ?? []).length > MaxDataFiles)
        {
            issues.push(`The data "${name}" holds ${(datum.files ?? []).length} files; keep the few that define or store it, move code that uses it into operation steps, or split it into several entries.`)
        }
        if (subsystemNames.has(name.toLowerCase()) || name.includes('/') || CodeFileMention.test(name))
        {
            issues.push(`The data "${name}" looks like a subsystem, folder, or file path; check that it names data kept or passed, not a module.`)
        }
    }

    for (const subsystem of uncoveredSubsystems)
    {
        blocking.push(`The subsystem "${subsystem.name}" (${subsystem.files} files) has no file in any operation or data; decide where its files belong.`)
    }

    if (opEntries.length > 0 && unplaced.length > 0)
    {
        issues.push(`${unplaced.length} of ${files.length} files are in no operation and no data (listed in "coverage.unplaced"); for each, decide whether it does work in an operation or holds data.`)
    }

    const divergences: IDesignDivergence[] = []
    for (const [name, op] of opEntries)
    {
        if (op.summary === undefined)
        {
            issues.push(`The operation "${name}" has no summary.`)
        }
        const spread = SpreadOfFiles(architecture.subsystems, [...(opFiles.get(name) ?? [])])
        if (spread.others.length > 0)
        {
            issues.push(`The operation "${name}" spans ${spread.others.length + 1} subsystems: it stands on "${spread.principal}" and also touches ${spread.others.map((other) => `"${other}"`).join(', ')}; check it is one operation, not several.`)
        }
        const stepFileSet = new Set(op.steps.flatMap((step) => step.files))
        const untied = op.files.filter((path) => !stepFileSet.has(path))
        if (op.steps.length > 0 && untied.length > 0)
        {
            issues.push(`The operation "${name}" lists ${untied.length} file(s) not tied to any step: ${untied.slice(0, 5).join(', ')}.`)
        }
        if (op.steps.some((step) => CodeFileMention.test(step.text)))
        {
            issues.push(`A step in "${name}" names a file in its text; write steps in plain words and keep file paths in step.files.`)
        }

        // Files this operation's files import that nothing in the design names yet.
        const missing = new Set<string>()
        for (const path of opFiles.get(name) ?? [])
        {
            for (const target of imports.get(path) ?? [])
            {
                if (!placed.has(target))
                {
                    missing.add(target)
                }
            }
        }
        if (missing.size > 0)
        {
            const unplacedImports = [...missing].sort().slice(0, MaxUncoveredImportsPerOp).map((path) =>
            {
                const entry = architecture.files[path]
                return { path, layer: entry?.layer ?? '', tags: entry?.tags ?? [], summary: entry?.summary ?? '' }
            })
            divergences.push({ operation: name, unplacedImports })
        }
    }
    divergences.sort((a, b) => b.unplacedImports.length - a.unplacedImports.length || a.operation.localeCompare(b.operation))

    const overlaps: IDesignOverlap[] = []
    for (let index = 0; index < opEntries.length; index++)
    {
        const [nameA] = opEntries[index]!
        const fileSetA = opFiles.get(nameA)!
        if (fileSetA.size < 2)
        {
            continue
        }
        for (let other = index + 1; other < opEntries.length; other++)
        {
            const [nameB] = opEntries[other]!
            const fileSetB = opFiles.get(nameB)!
            if (fileSetB.size < 2)
            {
                continue
            }
            const shared = [...fileSetA].filter((path) => fileSetB.has(path)).sort()
            if (shared.length < 2)
            {
                continue
            }
            const union = fileSetA.size + fileSetB.size - shared.length
            const similarity = shared.length / union
            const containment = shared.length / Math.min(fileSetA.size, fileSetB.size)
            if (similarity >= 0.6 || containment >= 0.85)
            {
                overlaps.push({ operations: [nameA, nameB], sharedFiles: shared, similarity: Number(similarity.toFixed(2)) })
            }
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
