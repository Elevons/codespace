import { MaxFlowName, type IFlow, type IFlowStep, type IFlowView } from '../../../public/data/flows.ts'
import { CodespaceFolder, JsonStore } from '../JsonStore.ts'
import { MaxFileNote, MaxNote, MaxShown, MaxTitle } from '../ShowLimits.ts'
import type { IArchitecture } from '../describe/Architecture.ts'

const FlowsPath = `${CodespaceFolder}/flows.json`

export const MaxTourSteps = 12

function text(value: unknown, max: number): string
{
    return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function validName(name: string): boolean
{
    return name.length > 0 && name.length <= MaxFlowName && !/[\u0000-\u001f\u007f]/.test(name)
}

function names(value: unknown): string[]
{
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter((item) => item !== '')
        : []
}

function viewOf(value: unknown): IFlowView | undefined
{
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'object' || Array.isArray(value)) throw new Error("A flow's view must be an object.")
    const raw = value as Record<string, unknown>
    const view: IFlowView = {}
    if (raw.lens !== undefined)
    {
        if (raw.lens !== 'design' && raw.lens !== 'folders' && raw.lens !== 'churn') throw new Error(`A flow's lens must be "design", "folders", or "churn".`)
        view.lens = raw.lens
    }
    if (raw.open !== undefined)
    {
        const open = raw.open as { kind?: unknown, name?: unknown } | null
        const kind = open === null || typeof open !== 'object' ? undefined : open.kind
        if (kind !== 'operation' && kind !== 'subsystem' && kind !== 'datum' && kind !== 'root') throw new Error("A flow's open must name an operation, a subsystem, a data entry, or root.")
        const openName = text(open!.name, MaxFlowName)
        if (kind !== 'root' && openName === '') throw new Error(`A flow that opens a ${kind} needs its name.`)
        view.open = { kind, name: kind === 'root' ? '' : openName }
    }
    if (raw.filter !== undefined)
    {
        const filter = raw.filter as { subsystems?: unknown, layers?: unknown } | null
        if (typeof filter !== 'object' || filter === null) throw new Error("A flow's filter must be an object.")
        view.filter = { subsystems: names(filter.subsystems), layers: names(filter.layers) }
    }
    return Object.keys(view).length > 0 ? view : undefined
}

export function NormaliseFlow(input: unknown, known?: ReadonlySet<string>): IFlow
{
    if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Error('A flow must be a JSON object with a name and a files list.')
    const flow = input as Record<string, unknown>
    const name = text(flow.name, MaxFlowName)
    if (!validName(name)) throw new Error(`A flow needs a name of 1 to ${MaxFlowName} characters.`)
    const view = viewOf(flow.view)
    if (!Array.isArray(flow.files) && view === undefined) throw new Error(`The flow "${name}" needs at least one file or a view to open.`)
    const listed = Array.isArray(flow.files) ? flow.files : []
    if (listed.length > MaxShown) throw new Error(`The flow "${name}" names more than ${MaxShown} files.`)

    const files: IFlowStep[] = []
    const unknown: string[] = []
    for (const item of listed)
    {
        const step = typeof item === 'string' ? { path: item } : item
        if (typeof step !== 'object' || step === null) throw new Error(`A step of the flow "${name}" must be a path or an object with a path.`)
        const path = text((step as { path?: unknown }).path, 1000).replace(/^\.?\/+|\/+$/g, '')
        if (path === '') throw new Error(`A step of the flow "${name}" has no path.`)
        if (known !== undefined && !known.has(path)) { unknown.push(path); continue }
        files.push({ path, note: text((step as { note?: unknown }).note, MaxFileNote) })
    }
    if (unknown.length > 0) throw new Error(`The flow "${name}" names files that are not in the repository: ${unknown.slice(0, 6).join(', ')}.`)
    if (files.length === 0 && view === undefined) throw new Error(`The flow "${name}" needs at least one file or a view to open.`)

    const kept: IFlow = {
        name,
        title: text(flow.title, MaxTitle) || name,
        note: text(flow.note, MaxNote),
        trace: flow.trace === true,
        files,
    }
    if (view !== undefined) kept.view = view
    return kept
}

export async function ReadFlowsAsync(root: string): Promise<IFlow[]>
{
    const stored = await JsonStore.ReadAsync(root, FlowsPath)
    if (stored === null) return []
    let parsed: unknown
    try { parsed = JSON.parse(stored) }
    catch (error) { throw new Error(`${FlowsPath} is not valid JSON: ${(error as Error).message}`) }
    const list = (parsed as { flows?: unknown } | null)?.flows
    if (!Array.isArray(list)) throw new Error(`${FlowsPath} must hold {"flows": [...]}, with one entry for each flow.`)
    return list.map((item) => NormaliseFlow(item))
}

export async function WriteFlowsAsync(root: string, flows: readonly IFlow[]): Promise<void>
{
    await JsonStore.WriteAsync(root, FlowsPath, JSON.stringify({ flows }, null, 2) + '\n')
}

export function DraftTour(architecture: IArchitecture, edges: ReadonlyArray<readonly [string, string]>, repoName: string): IFlow | null
{
    const described = Object.keys(architecture.files).filter((path) => architecture.files[path]?.summary !== undefined)
    if (described.length < 2) return null
    const describedSet = new Set(described)
    const rank = new Map(architecture.layers.map((layer, index) => [layer, index]))
    const rankOf = (path: string): number =>
    {
        const layer = architecture.files[path]?.layer
        return layer === undefined ? -1 : rank.get(layer) ?? -1
    }

    const imports = new Map<string, string[]>()
    const importers = new Map<string, number>()
    for (const [from, to] of edges)
    {
        if (from === to || !describedSet.has(from) || !describedSet.has(to)) continue
        imports.set(from, [...(imports.get(from) ?? []), to])
        importers.set(to, (importers.get(to) ?? 0) + 1)
    }

    const byRank = (a: string, b: string): number => rankOf(b) - rankOf(a) || (a < b ? -1 : a > b ? 1 : 0)
    let seeds = described.filter((path) => architecture.files[path]?.tags?.includes('entry') === true)
    if (seeds.length === 0) seeds = described.filter((path) => (importers.get(path) ?? 0) === 0)
    if (seeds.length === 0) seeds = [...described]
    seeds.sort(byRank)

    const steps: IFlowStep[] = []
    const seen = new Set<string>()
    let frontier = seeds
    const take = (path: string): void =>
    {
        if (seen.has(path) || steps.length >= MaxTourSteps) return
        seen.add(path)
        steps.push({ path, note: architecture.files[path]?.summary ?? '' })
    }
    for (const seed of seeds) take(seed)
    while (frontier.length > 0 && steps.length < MaxTourSteps)
    {
        const next: string[] = []
        for (const path of frontier)
        {
            for (const other of [...(imports.get(path) ?? [])].sort(byRank)) if (!seen.has(other)) { take(other); next.push(other) }
            if (steps.length >= MaxTourSteps) break
        }
        frontier = next
    }
    // A repository whose files import nothing still gets a tour: the entry files, then the rest by layer.
    if (steps.length < 2) for (const path of [...described].sort(byRank)) { if (seen.has(path)) continue; take(path); if (steps.length >= 2) break }
    if (steps.length < 2) return null

    return {
        name: 'start-here',
        title: 'Start here',
        note: `A first pass over ${repoName}: where it starts, then what that reaches.`,
        trace: true,
        files: steps,
    }
}
