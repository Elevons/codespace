import { MapLenses, MaxFlowName, OpenKinds, type IFlow, type IFlowStep, type IFlowView, type MapLens, type OpenKind } from '../../../public/data/flows.ts'
import { CodespaceFolder, JsonStore } from '../JsonStore.ts'
import { MaxFileNote, MaxNote, MaxShown, MaxTitle } from '../ShowLimits.ts'
import { type IArchitecture } from '../describe/Architecture.ts'
import { CleanPath } from '../describe/ArchitectureWrite.ts'
import { Graph } from '../read/Graph.ts'
import type { BlockNames } from '../read/BlockNames.ts'
import { ClipText, NormaliseConcepts, NormaliseMarks } from './Marks.ts'

const FlowsPath = `${CodespaceFolder}/flows.json`

const MaxPathChars = 1000

export const MaxTourSteps = 12

const MaxBlockChars = 200

export interface IFlowChecks
{
    blocks?: ReadonlyMap<string, BlockNames>
    data?: ReadonlySet<string>
    files?: ReadonlySet<string>
}

function IsValidName(name: string): boolean
{
    return name.length > 0 && name.length <= MaxFlowName && !/[\u0000-\u001f\u007f]/.test(name)
}

function NonEmptyStrings(value: unknown): string[]
{
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter((item) => item !== '')
        : []
}

function ParseView(value: unknown): IFlowView | undefined
{
    if (value === undefined || value === null)
    {
        return undefined
    }
    if (typeof value !== 'object' || Array.isArray(value))
    {
        throw new Error("A flow's view must be an object.")
    }
    const raw = value as Record<string, unknown>
    const view: IFlowView = {}
    if (raw.lens !== undefined)
    {
        if (typeof raw.lens !== 'string' || !(MapLenses as readonly string[]).includes(raw.lens))
        {
            throw new Error(`A flow's lens must be "design", "folders", or "churn".`)
        }
        view.lens = raw.lens as MapLens
    }
    if (raw.open !== undefined)
    {
        const open = raw.open as { kind?: unknown, name?: unknown } | null
        const kind = open === null || typeof open !== 'object' ? undefined : open.kind
        if (typeof kind !== 'string' || !(OpenKinds as readonly string[]).includes(kind))
        {
            throw new Error("A flow's open must name an operation, a subsystem, a data entry, or root.")
        }
        const openName = ClipText(open!.name, MaxFlowName)
        if (kind !== 'root' && openName === '')
        {
            throw new Error(`A flow that opens a ${kind} needs its name.`)
        }
        view.open = { kind: kind as OpenKind, name: kind === 'root' ? '' : openName }
    }
    if (raw.filter !== undefined)
    {
        const filter = raw.filter as { subsystems?: unknown, layers?: unknown } | null
        if (typeof filter !== 'object' || filter === null)
        {
            throw new Error("A flow's filter must be an object.")
        }
        view.filter = { subsystems: NonEmptyStrings(filter.subsystems), layers: NonEmptyStrings(filter.layers) }
    }
    return Object.keys(view).length > 0 ? view : undefined
}

export function NormaliseFlow(input: unknown, known?: ReadonlySet<string>, checks: IFlowChecks = {}): IFlow
{
    if (typeof input !== 'object' || input === null || Array.isArray(input))
    {
        throw new Error('A flow must be a JSON object with a name and a files list.')
    }
    const flow = input as Record<string, unknown>
    const name = ClipText(flow.name, MaxFlowName)
    if (!IsValidName(name))
    {
        throw new Error(`A flow needs a name of 1 to ${MaxFlowName} characters.`)
    }
    const view = ParseView(flow.view)
    if (!Array.isArray(flow.files) && view === undefined)
    {
        throw new Error(`The flow "${name}" needs at least one file or a view to open.`)
    }
    const listed = Array.isArray(flow.files) ? flow.files : []
    if (listed.length > MaxShown)
    {
        throw new Error(`The flow "${name}" names more than ${MaxShown} files.`)
    }

    const files: IFlowStep[] = []
    const unknown: string[] = []
    const badBlocks: string[] = []
    for (const item of listed)
    {
        const step = typeof item === 'string' ? { path: item } : item
        if (typeof step !== 'object' || step === null)
        {
            throw new Error(`A step of the flow "${name}" must be a path or an object with a path.`)
        }
        const path = CleanPath(ClipText((step as { path?: unknown }).path, MaxPathChars))
        if (path === '')
        {
            throw new Error(`A step of the flow "${name}" has no path.`)
        }
        if (known !== undefined && !known.has(path))
        {
            unknown.push(path)
            continue
        }
        const kept: IFlowStep = { path, note: ClipText((step as { note?: unknown }).note, MaxFileNote) }
        const block = ClipText((step as { block?: unknown }).block, MaxBlockChars)
        if (block !== '')
        {
            const names = checks.blocks?.get(path)
            if (checks.blocks !== undefined && (names === undefined || !names.Has(block)))
            {
                badBlocks.push(`${path}#${block}`)
                continue
            }
            kept.block = block
        }
        files.push(kept)
    }
    if (unknown.length > 0)
    {
        throw new Error(`The flow "${name}" names files that are not in the repository: ${unknown.slice(0, 6).join(', ')}.`)
    }
    if (badBlocks.length > 0)
    {
        throw new Error(`The flow "${name}" names blocks that are not in their files: ${badBlocks.slice(0, 6).join(', ')}.`)
    }
    const drawn = NormaliseMarks(flow.marks, flow.links, { steps: files.length, dataNames: checks.data ?? null, fileNames: checks.files ?? known ?? null })
    if (drawn.unknown.length > 0)
    {
        throw new Error(`The flow "${name}" anchors marks to things that do not exist: ${drawn.unknown.slice(0, 6).join(', ')}.`)
    }
    if (files.length === 0 && view === undefined)
    {
        throw new Error(`The flow "${name}" needs at least one file or a view to open.`)
    }

    const kept: IFlow = {
        name,
        title: ClipText(flow.title, MaxTitle) || name,
        note: ClipText(flow.note, MaxNote),
        trace: flow.trace === true,
        files,
    }
    if (drawn.marks.length > 0)
    {
        kept.marks = drawn.marks
        kept.links = drawn.links
        const concepts = NormaliseConcepts(flow.concepts, drawn.marks)
        if (Object.keys(concepts).length > 0)
        {
            kept.concepts = concepts
        }
    }
    if (view !== undefined)
    {
        kept.view = view
    }
    return kept
}

export async function ReadFlowsAsync(root: string): Promise<IFlow[]>
{
    const stored = await JsonStore.ReadAsync(root, FlowsPath)
    if (stored === null)
    {
        return []
    }
    let parsed: unknown
    try { parsed = JSON.parse(stored) }
    catch (error)
    {
        throw new Error(`${FlowsPath} is not valid JSON: ${(error as Error).message}`)
    }
    const list = (parsed as { flows?: unknown } | null)?.flows
    if (!Array.isArray(list))
    {
        throw new Error(`${FlowsPath} must hold {"flows": [...]}, with one entry for each flow.`)
    }
    return list.map((item) => NormaliseFlow(item))
}

export async function WriteFlowsAsync(root: string, flows: readonly IFlow[]): Promise<void>
{
    await JsonStore.WriteAsync(root, FlowsPath, JSON.stringify({ flows }, null, 2) + '\n')
}

function CompareNames(first: string, second: string): number
{
    if (first < second)
    {
        return -1
    }
    if (first > second)
    {
        return 1
    }
    return 0
}

function ChooseTourSeeds(described: string[], importers: Map<string, string[]>, architecture: IArchitecture, byRank: (first: string, second: string) => number): string[]
{
    let seeds = described.filter((path) => architecture.files[path]?.tags?.includes('entry') === true)
    if (seeds.length === 0)
    {
        seeds = described.filter((path) => !importers.has(path))
    }
    if (seeds.length === 0)
    {
        seeds = [...described]
    }
    seeds.sort(byRank)
    return seeds
}

function WalkTour(
    seeds: string[],
    described: string[],
    imports: Map<string, string[]>,
    rank: (first: string, second: string) => number,
    noteOf: (path: string) => string,
): IFlowStep[]
{
    const steps: IFlowStep[] = []
    const seen = new Set<string>()
    const take = (path: string): void =>
    {
        if (seen.has(path) || steps.length >= MaxTourSteps)
        {
            return
        }
        seen.add(path)
        steps.push({ path, note: noteOf(path) })
    }
    for (const seed of seeds)
    {
        take(seed)
    }
    let frontier = seeds
    while (frontier.length > 0 && steps.length < MaxTourSteps)
    {
        const next: string[] = []
        for (const path of frontier)
        {
            for (const other of [...(imports.get(path) ?? [])].sort(rank))
            {
                if (!seen.has(other))
                {
                    take(other)
                    next.push(other)
                }
            }
            if (steps.length >= MaxTourSteps)
            {
                break
            }
        }
        frontier = next
    }
    // A repository whose files import nothing still gets a tour: the entry files, then the rest by layer.
    if (steps.length < 2)
    {
        for (const path of [...described].sort(rank))
        {
            if (seen.has(path))
            {
                continue
            }
            take(path)
            if (steps.length >= 2)
            {
                break
            }
        }
    }
    return steps
}

export function DraftTour(architecture: IArchitecture, edges: ReadonlyArray<readonly [string, string]>, repoName: string): IFlow | null
{
    const described = Object.keys(architecture.files).filter((path) => architecture.files[path]?.summary !== undefined)
    if (described.length < 2)
    {
        return null
    }
    const describedSet = new Set(described)
    const rank = new Map(architecture.layers.map((layer, index) => [layer, index]))
    const rankOf = (path: string): number =>
    {
        const layer = architecture.files[path]?.layer
        return layer === undefined ? -1 : rank.get(layer) ?? -1
    }

    const { imports, usedBy: importers } = Graph.Index(edges, (from, to) => describedSet.has(from) && describedSet.has(to))

    const byRank = (first: string, second: string): number =>
    {
        const difference = rankOf(second) - rankOf(first)
        if (difference !== 0)
        {
            return difference
        }
        return CompareNames(first, second)
    }
    const seeds = ChooseTourSeeds(described, importers, architecture, byRank)

    const steps = WalkTour(seeds, described, imports, byRank, (path) => architecture.files[path]?.summary ?? '')
    if (steps.length < 2)
    {
        return null
    }

    return {
        name: 'start-here',
        title: 'Start here',
        note: `A first pass over ${repoName}: where it starts, then what that reaches.`,
        trace: true,
        files: steps,
    }
}
