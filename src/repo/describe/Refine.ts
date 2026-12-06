import { Architecture, SubsystemOf, type IArchitecture } from './Architecture.ts'
import { Graph } from '../read/Graph.ts'

export const DefaultRefineSize = 12

const ExamplesPerGroup = 3
const HorizontalLayers = new Set(['docs', 'tests'])

interface IRefineFile
{
    path: string
    layer: string
    subsystem: string
    summary: string
}

interface IBreakGroup
{
    from: string
    to: string
    count: number
    ordinary: number
    examples: Array<{ from: IRefineFile, to: IRefineFile, typeOnly?: true }>
}

interface IMove
{
    file: IRefineFile
    suggestLayer: string
    breaksNow: number
    breaksIfMoved: number
}

interface ISubsystemProfile
{
    summary: string
    folders: string[]
    files: number
    layers: Record<string, number>
    uses: Record<string, number>
}

interface IRefineReport
{
    layers: string[]
    subsystems: Record<string, ISubsystemProfile>
    breaks: IBreakGroup[]
    breakCount: number
    moves: IMove[]
    issues: string[]
    remaining: number
}

export function Refine(architecture: IArchitecture, edges: ReadonlyArray<readonly [string, string]>, size = DefaultRefineSize, typeOnly: ReadonlySet<string> = new Set()): IRefineReport
{
    const { layers, files } = architecture
    const rank = new Map(layers.map((layer, index) => [layer, index]))
    const layerOf = (path: string): string | undefined => files[path]?.layer
    const rankOf = (path: string): number | undefined => { const layer = layerOf(path); return layer === undefined ? undefined : rank.get(layer) }
    const describe = (path: string): IRefineFile => ({ path, layer: layerOf(path) ?? '', subsystem: SubsystemOf(architecture, path) ?? '', summary: files[path]?.summary ?? '' })

    // Only imports between two files that both have a layer can be judged.
    const placed = edges.filter(([from, to]) => from !== to && rankOf(from) !== undefined && rankOf(to) !== undefined)

    // The breaks, grouped by the pair of layers they cross.
    const groups = new Map<string, IBreakGroup>()
    const ordinary = new Map<string, number>()
    let breakCount = 0
    for (const [from, to] of placed)
    {
        const lower = layerOf(from)!, upper = layerOf(to)!
        if (rankOf(from)! < rankOf(to)!)
        {
            breakCount++
            const key = `${lower}\u0000${upper}`
            const group = groups.get(key) ?? { from: lower, to: upper, count: 0, ordinary: 0, examples: [] }
            group.count++
            if (group.examples.length < ExamplesPerGroup) group.examples.push({ from: describe(from), to: describe(to), ...(typeOnly.has(Graph.EdgeKey(from, to)) ? { typeOnly: true as const } : {}) })
            groups.set(key, group)
        }
        else if (lower !== upper)
        {
            const key = `${upper}\u0000${lower}`
            ordinary.set(key, (ordinary.get(key) ?? 0) + 1)
        }
    }
    for (const [key, group] of groups) group.ordinary = ordinary.get(key) ?? 0
    const breaks = [...groups.values()].sort((a, b) => b.count - a.count)

    // For each file, the layer where it would be part of the fewest breaks, holding every other file still.
    const { imports, usedBy: importers } = Graph.Index(placed)
    const breaksAt = (path: string, at: number): number =>
        (imports.get(path) ?? []).filter((to) => at < rankOf(to)!).length + (importers.get(path) ?? []).filter((from) => rankOf(from)! < at).length
    const moves: IMove[] = []
    for (const path of new Set([...imports.keys(), ...importers.keys()]))
    {
        const now = rankOf(path)!
        const here = breaksAt(path, now)
        if (here === 0) continue
        let best = now, fewest = here
        for (let at = 0; at < layers.length; at++)
        {
            const count = breaksAt(path, at)
            if (count < fewest || (count === fewest && count < here && Math.abs(at - now) < Math.abs(best - now))) { best = at; fewest = count }
        }
        if (best !== now) moves.push({ file: describe(path), suggestLayer: layers[best]!, breaksNow: here, breaksIfMoved: fewest })
    }
    moves.sort((a, b) => (b.breaksNow - b.breaksIfMoved) - (a.breaksNow - a.breaksIfMoved) || (a.file.path < b.file.path ? -1 : 1))

    // Subsystems: where each sits in the layers and what it imports from the others.
    const profiles: Record<string, ISubsystemProfile> = {}
    for (const [name, entry] of Object.entries(architecture.subsystems)) profiles[name] = { summary: entry.summary ?? '', folders: entry.folders, files: 0, layers: {}, uses: {} }
    for (const [path, entry] of Object.entries(files))
    {
        const owner = SubsystemOf(architecture, path)
        const profile = owner === undefined ? undefined : profiles[owner]
        if (!profile) continue
        profile.files++
        if (entry.layer !== undefined) profile.layers[entry.layer] = (profile.layers[entry.layer] ?? 0) + 1
    }
    for (const [from, to] of edges)
    {
        if (from === to) continue
        const a = SubsystemOf(architecture, from), b = SubsystemOf(architecture, to)
        if (a !== undefined && b !== undefined && a !== b && profiles[a]) profiles[a]!.uses[b] = (profiles[a]!.uses[b] ?? 0) + 1
    }

    // Problems with the layers and subsystems as a whole, in the terms of the architecture rules.
    const issues: string[] = []
    const subsystemNames = Object.keys(architecture.subsystems)
    for (const layer of layers)
    {
        const inLayer = Object.values(files).filter((entry) => entry.layer === layer).length
        if (subsystemNames.includes(layer)) issues.push(`The layer "${layer}" has the same name as a subsystem; a layer is a file's job in the stack, not its subsystem, so rename it for the job.`)
        if (inLayer === 0) issues.push(`The layer "${layer}" holds no files; remove it, or move the files that belong there.`)
        else if (inLayer === 1) issues.push(`The layer "${layer}" holds one file; it is probably part of a neighbouring layer.`)
    }
    const described = Object.keys(files)
    if (subsystemNames.length === 0 && described.length > 0) issues.push('No subsystem is declared; bundle the folders into subsystems, each a part of the app that performs operations.')
    if (subsystemNames.length > 0)
    {
        const unowned = Architecture.UnownedFolders(architecture.subsystems, described)
        if (unowned.length > 0) issues.push(`No subsystem owns ${unowned.length === 1 ? 'the folder' : 'these folders'} ${unowned.slice(0, size).map((folder) => `"${folder}"`).join(', ')}${unowned.length > size ? ', …' : ''}; add each to a subsystem's folders.`)
    }
    for (const [name, profile] of Object.entries(profiles))
    {
        const used = Object.keys(profile.layers)
        if (profile.files === 0) issues.push(`The subsystem "${name}" owns no described files; remove it, or fix its folders.`)
        else if (profile.files === 1) issues.push(`The subsystem "${name}" has one file; it is probably part of a neighbouring subsystem.`)
        else if (used.length === 1 && !HorizontalLayers.has(used[0]!)) issues.push(`Every file of the subsystem "${name}" is in the layer "${used[0]}"; a subsystem's files normally span several layers, so the layering is probably wrong.`)
        if (profile.summary === '') issues.push(`The subsystem "${name}" has no summary.`)
    }

    return {
        layers, subsystems: profiles,
        breaks: breaks.slice(0, size), breakCount, moves: moves.slice(0, size), issues: issues.slice(0, size),
        remaining: breakCount + issues.length,
    }
}
