import { CodespaceFolder, JsonStore } from './JsonStore.ts'
import { MaxSummary } from './Architecture.ts'

/** Where a repository's blueprint lives, relative to its root. */
export const BlueprintPath = `${CodespaceFolder}/blueprint.json`

/** The most planned files a blueprint holds, so a runaway plan cannot swamp the map. */
export const MaxPlannedFiles = 500

/** The longest a zone name or a planned path may be. */
const MaxZoneName = 120, MaxPlannedPath = 400

/** One file a blueprint plans: the layer it will sit on and what it will be for. */
export interface IPlannedFile
{
    layer: string
    summary: string
}

/** One zone a blueprint plans or adds to: what it is for, the files it will hold, and the zones it will use. */
export interface IPlannedZone
{
    summary?: string
    files: Record<string, IPlannedFile>
    uses?: string[]
}

/** What is planned but not yet built, kept apart from the architecture file until it is. */
export interface IBlueprint
{
    zones: Record<string, IPlannedZone>
}

/** A change to the blueprint. A zone or a file set to null is removed; `clear` empties it first. */
export interface IBlueprintPatch
{
    clear?: boolean
    zones?: Record<string, { summary?: string | null, files?: Record<string, IPlannedFile | null>, uses?: string[] | null } | null>
}

/** Whether a planned path is a plain repository-relative file path. */
function plainPath(path: string): boolean
{
    return path.length > 0 && path.length <= MaxPlannedPath && !path.startsWith('/') && !path.endsWith('/') &&
        !path.split('/').some((part) => part === '' || part === '.' || part === '..') && !/[\u0000-\u001f\\]/.test(path)
}

/**
 * Reads a repository's blueprint. A missing file is an empty blueprint; one that is not the expected
 * shape is refused, so a broken plan is reported rather than drawn half.
 * @param root the repository's real path
 */
export async function ReadBlueprintAsync(root: string): Promise<IBlueprint>
{
    const stored = await JsonStore.ReadAsync(root, BlueprintPath)
    if (stored === null) return { zones: {} }
    let parsed: unknown
    try { parsed = JSON.parse(stored) }
    catch (error) { throw new Error(`${BlueprintPath} is not valid JSON: ${(error as Error).message}`) }
    const zones = (parsed as { zones?: unknown } | null)?.zones
    if (typeof zones !== 'object' || zones === null || Array.isArray(zones)) throw new Error(`${BlueprintPath} must hold {"zones": {...}}, keyed by zone name.`)
    const blueprint: IBlueprint = { zones: {} }
    for (const [name, raw] of Object.entries(zones as Record<string, unknown>))
    {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
        const entry = raw as { summary?: unknown, files?: unknown, uses?: unknown }
        const zone: IPlannedZone = { files: {} }
        if (typeof entry.summary === 'string' && entry.summary.trim() !== '') zone.summary = entry.summary.trim()
        if (typeof entry.files === 'object' && entry.files !== null && !Array.isArray(entry.files))
        {
            for (const [path, file] of Object.entries(entry.files as Record<string, unknown>))
            {
                const planned = file as { layer?: unknown, summary?: unknown } | null
                if (typeof planned?.layer === 'string' && typeof planned.summary === 'string') zone.files[path] = { layer: planned.layer, summary: planned.summary }
            }
        }
        if (Array.isArray(entry.uses)) zone.uses = entry.uses.filter((use): use is string => typeof use === 'string')
        blueprint.zones[name] = zone
    }
    return blueprint
}

/**
 * Changes a repository's blueprint, all or nothing: zones merge by name and their files by path, a null
 * removes one, and `clear` empties the blueprint first. Every planned file needs a layer the architecture
 * declares and a summary; every zone a planned zone uses must be planned or already a system.
 * @param root the repository's real path
 * @param layers the layers the architecture file declares
 * @param systems the systems the architecture file declares
 * @param patch the change
 * @returns the blueprint as it now stands
 */
export async function UpdateBlueprintAsync(root: string, layers: readonly string[], systems: readonly string[], patch: IBlueprintPatch): Promise<IBlueprint>
{
    if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) throw new Error('A blueprint change must be a JSON object.')
    if (patch.zones !== undefined && (typeof patch.zones !== 'object' || patch.zones === null || Array.isArray(patch.zones))) throw new Error('"zones" must be an object keyed by zone name.')
    return JsonStore.RunAsync(root, async () =>
    {
        const blueprint = patch.clear === true ? { zones: {} } as IBlueprint : await ReadBlueprintAsync(root)
        const problems: string[] = []
        for (const [rawName, change] of Object.entries(patch.zones ?? {}))
        {
            const name = rawName.trim()
            if (name === '' || name.length > MaxZoneName) { problems.push(`A zone needs a name of 1 to ${MaxZoneName} characters.`); continue }
            if (change === null) { delete blueprint.zones[name]; continue }
            if (typeof change !== 'object' || Array.isArray(change)) { problems.push(`The zone "${name}" must be an object.`); continue }
            const zone = blueprint.zones[name] ?? { files: {} }
            if (change.summary !== undefined)
            {
                if (change.summary === null || change.summary.trim() === '') delete zone.summary
                else if (change.summary.length > MaxSummary) problems.push(`The zone "${name}": summary is over ${MaxSummary} characters.`)
                else zone.summary = change.summary.trim()
            }
            if (change.uses !== undefined)
            {
                if (change.uses === null) delete zone.uses
                else if (!Array.isArray(change.uses) || change.uses.some((use) => typeof use !== 'string')) problems.push(`The zone "${name}": uses must be a list of zone names.`)
                else zone.uses = [...new Set(change.uses.map((use) => use.trim()))]
            }
            for (const [path, file] of Object.entries(change.files ?? {}))
            {
                if (!plainPath(path)) { problems.push(`The zone "${name}": "${path}" is not a plain repository-relative file path.`); continue }
                if (file === null) { delete zone.files[path]; continue }
                if (typeof file?.layer !== 'string' || !layers.includes(file.layer)) problems.push(`The zone "${name}": "${path}" needs a layer from ${layers.join(', ') || 'the architecture file (declare layers first)'}.`)
                else if (typeof file.summary !== 'string' || file.summary.trim() === '') problems.push(`The zone "${name}": "${path}" needs a summary of what it will be for.`)
                else if (file.summary.length > MaxSummary) problems.push(`The zone "${name}": "${path}" summary is over ${MaxSummary} characters.`)
                else zone.files[path] = { layer: file.layer, summary: file.summary.trim() }
            }
            blueprint.zones[name] = zone
        }
        const total = Object.values(blueprint.zones).reduce((sum, zone) => sum + Object.keys(zone.files).length, 0)
        if (total > MaxPlannedFiles) problems.push(`A blueprint holds at most ${MaxPlannedFiles} planned files; this one would hold ${total}.`)
        for (const [name, zone] of Object.entries(blueprint.zones))
        {
            for (const use of zone.uses ?? [])
            {
                if (use === name) problems.push(`The zone "${name}" cannot use itself.`)
                else if (!(use in blueprint.zones) && !systems.includes(use)) problems.push(`The zone "${name}" uses "${use}", which is neither a system nor a planned zone.`)
            }
        }
        if (problems.length > 0) throw new Error(problems.join('\n'))
        await JsonStore.WriteAsync(root, BlueprintPath, JSON.stringify(blueprint, null, 2) + '\n')
        return blueprint
    })
}
