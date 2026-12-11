import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { SubsystemOfPath } from '../../../public/core/subsystems.ts'
import { ArchitecturePath, CodespaceFolder, JsonStore } from '../JsonStore.ts'
import { ApplyArchitectureUpdateAsync, CleanPath, FoldersOf, IsObject, MaxSummary, RetiredKeys,
    type IArchitecturePatch } from './ArchitectureWrite.ts'

interface IFileEntry
{
    layer?: string
    tags?: string[]
    summary?: string
    notes?: Record<string, string>
}

interface ISubsystemEntry
{
    summary?: string
    folders: string[]
}

interface ISystemEntry
{
    summary?: string
    subsystems: string[]
}

interface IDataEntry
{
    summary?: string
    layer?: string
    files?: string[]
    rules?: string[]
}

interface IStep
{
    text: string
    files: string[]
}

interface IOperation
{
    summary?: string
    files: string[]
    reads: string[]
    writes: string[]
    steps: IStep[]
    rules: string[]
}

export interface IArchitecture
{
    layers: string[]
    subsystems: Record<string, ISubsystemEntry>
    systems: Record<string, ISystemEntry>
    files: Record<string, IFileEntry>
    folders: Record<string, string>
    operations: Record<string, IOperation>
    data: Record<string, IDataEntry>
    warnings: string[]
    error: string
}

interface IUpdated
{
    architecture: IArchitecture
    notes: string[]
}

export class Architecture
{
    public static async ReadAsync(root: string, known: readonly string[]): Promise<IArchitecture>
    {
        const result: IArchitecture = { layers: [], subsystems: {}, systems: {}, files: {}, folders: {}, operations: {}, data: {}, warnings: [], error: '' }

        // First we read the file, making sure a link cannot point it outside the repository.
        let text: string | null
        try { text = await JsonStore.ReadAsync(root, ArchitecturePath) }
        catch (error)
        {
            result.error = `${ArchitecturePath} could not be read: ${(error as Error).message}`
            return result
        }
        if (text === null) return result

        // Then we parse it, and keep what is well formed.
        let data: unknown
        try { data = JSON.parse(text) }
        catch (error)
        {
            result.error = `${ArchitecturePath} is not valid JSON: ${(error as Error).message}`
            return result
        }
        if (typeof data !== 'object' || data === null || Array.isArray(data))
        {
            result.error = `${ArchitecturePath} must be a JSON object with "layers" and "files".`
            return result
        }
        const sections = data as Record<string, unknown>

        if (Array.isArray(sections.layers))
        {
            for (const layer of sections.layers)
            {
                if (typeof layer === 'string' && layer.trim() !== '' && !result.layers.includes(layer.trim())) result.layers.push(layer.trim())
                else result.warnings.push(`"layers" holds ${JSON.stringify(layer)}, which is not a new layer name.`)
            }
        }
        else if (sections.layers !== undefined) result.warnings.push('"layers" should be a list of layer names.')

        // Subsystems are declared by name: an optional summary and the folders each owns.
        if (IsObject(sections.subsystems))
        {
            const claimed = new Map<string, string>()
            for (const [rawName, rawEntry] of Object.entries(sections.subsystems))
            {
                const name = rawName.trim()
                if (name === '')
                {
                    result.warnings.push('"subsystems" holds an empty name; it is ignored.')
                    continue
                }
                if (!IsObject(rawEntry))
                {
                    result.warnings.push(`The subsystem "${name}" should be an object with folders.`)
                    continue
                }
                const entry: ISubsystemEntry = { folders: [] }
                if (typeof rawEntry.summary === 'string' && rawEntry.summary.trim() !== '') entry.summary = rawEntry.summary.trim().slice(0, MaxSummary)
                else if (rawEntry.summary !== undefined) result.warnings.push(`The subsystem "${name}" should have a text summary.`)
                if (Array.isArray(rawEntry.folders))
                {
                    for (const item of rawEntry.folders)
                    {
                        const folder = typeof item === 'string' ? CleanPath(item) : ''
                        if (folder === '')
                        {
                            result.warnings.push(`The subsystem "${name}" lists a folder that is not a path.`)
                            continue
                        }
                        const other = claimed.get(folder)
                        if (other !== undefined)
                        {
                            result.warnings.push(`The folder "${folder}" is listed by the subsystem "${other}" and by "${name}"; only the first is kept.`)
                            continue
                        }
                        claimed.set(folder, name)
                        entry.folders.push(folder)
                    }
                }
                else result.warnings.push(`The subsystem "${name}" should list its folders.`)
                result.subsystems[name] = entry
            }
        }
        else if (sections.subsystems !== undefined) result.warnings.push('"subsystems" should be an object keyed by subsystem name.')
        const retiredKeys = RetiredKeys.filter((key) => sections[key] !== undefined)
        if (retiredKeys.length > 0)
            result.warnings.push(`The file still has ${retiredKeys.map((key) => `"${key}"`).join(' and ')}, which ${retiredKeys.length === 1 ? 'is' : 'are'} no longer read; describe the repository again to write "subsystems", "operations", and "data".`)

        const files = typeof sections.files === 'object' && sections.files !== null && !Array.isArray(sections.files)
            ? sections.files as Record<string, unknown>
            : {}
        if (sections.files !== undefined && files !== sections.files) result.warnings.push('"files" should be an object keyed by file path.')

        // Then we check each entry against the files that exist.
        const exists = new Set(known)
        for (const [path, raw] of Object.entries(files))
        {
            if (!exists.has(path))
            {
                result.warnings.push(`"${path}" is not a file in the repository; its entry is ignored.`)
                continue
            }
            if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
            {
                result.warnings.push(`The entry for "${path}" should be an object.`)
                continue
            }
            result.files[path] = Architecture.ReadEntry(path, raw as Record<string, unknown>, result)
        }

        // And each folder's summary, against the folders that exist.
        const folders = FoldersOf(known)
        if (typeof sections.folders === 'object' && sections.folders !== null && !Array.isArray(sections.folders))
        {
            for (const [path, raw] of Object.entries(sections.folders as Record<string, unknown>))
            {
                const summary = (raw as { summary?: unknown } | null)?.summary
                if (!folders.has(path)) result.warnings.push(`"${path}" is not a folder in the repository; its entry is ignored.`)
                else if (typeof summary === 'string' && summary.trim() !== '') result.folders[path] = summary.trim().slice(0, MaxSummary)
                else result.warnings.push(`The folder "${path}" should have a summary.`)
            }
        }
        else if (sections.folders !== undefined) result.warnings.push('"folders" should be an object keyed by folder path.')

        // Subsystems name folders that exist, and every folder should belong to one.
        const declared = Object.keys(result.subsystems).length > 0
        for (const [name, entry] of Object.entries(result.subsystems))
            for (const folder of entry.folders) if (!folders.has(folder)) result.warnings.push(`The subsystem "${name}" lists "${folder}", which is not a folder in the repository.`)
        if (declared)
        {
            const unowned = Architecture.UnownedFolders(result.subsystems, known)
            if (unowned.length > 0) result.warnings.push(`No subsystem owns ${unowned.length === 1 ? 'the folder' : 'these folders'}: ${unowned.slice(0, 5).join(', ')}${unowned.length > 5 ? ', …' : ''}.`)
        }

        // Systems group subsystems, each subsystem in exactly one: a larger part drawn over the subsystem trays.
        if (IsObject(sections.systems))
        {
            const grouped = new Map<string, string>()
            for (const [rawName, rawEntry] of Object.entries(sections.systems))
            {
                const name = rawName.trim()
                if (name === '')
                {
                    result.warnings.push('"systems" holds an empty name; it is ignored.')
                    continue
                }
                if (!IsObject(rawEntry))
                {
                    result.warnings.push(`The system "${name}" should be an object with subsystems.`)
                    continue
                }
                const entry: ISystemEntry = { subsystems: [] }
                if (typeof rawEntry.summary === 'string' && rawEntry.summary.trim() !== '') entry.summary = rawEntry.summary.trim().slice(0, MaxSummary)
                else if (rawEntry.summary !== undefined) result.warnings.push(`The system "${name}" should have a text summary.`)
                if (Array.isArray(rawEntry.subsystems))
                {
                    for (const item of rawEntry.subsystems)
                    {
                        const subsystem = typeof item === 'string' ? item.trim() : ''
                        if (subsystem === '')
                        {
                            result.warnings.push(`The system "${name}" lists a subsystem that is not a name.`)
                            continue
                        }
                        if (result.subsystems[subsystem] === undefined)
                        {
                            result.warnings.push(`The system "${name}" groups "${subsystem}", which is not a declared subsystem.`)
                            continue
                        }
                        const other = grouped.get(subsystem)
                        if (other !== undefined)
                        {
                            result.warnings.push(`The subsystem "${subsystem}" is claimed by the system "${other}" and by "${name}"; only the first is kept.`)
                            continue
                        }
                        grouped.set(subsystem, name)
                        entry.subsystems.push(subsystem)
                    }
                }
                else result.warnings.push(`The system "${name}" should list its subsystems.`)
                result.systems[name] = entry
            }
            const unplaced = Object.keys(result.subsystems).filter((subsystem) => !grouped.has(subsystem))
            if (Object.keys(result.systems).length > 0 && unplaced.length > 0)
                result.warnings.push(`No system groups ${unplaced.length === 1 ? 'the subsystem' : 'these subsystems'}: ${unplaced.slice(0, 5).join(', ')}${unplaced.length > 5 ? ', …' : ''}.`)
        }
        else if (sections.systems !== undefined) result.warnings.push('"systems" should be an object keyed by system name.')

        Architecture.ReadDesign(sections, exists, result)
        return result
    }

    public static UnownedFolders(subsystems: Readonly<Record<string, ISubsystemEntry>>, known: readonly string[]): string[]
    {
        const declaredFolders = Object.values(subsystems).flatMap((entry) => entry.folders)
        const directFolders = new Set(known.map((path) => path.slice(0, Math.max(0, path.lastIndexOf('/')))))
        const NeedsOwner = (folder: string): boolean =>
        {
            return SubsystemOfPath(subsystems, folder) === undefined
                && (directFolders.has(folder) || !declaredFolders.some((one) => one.startsWith(`${folder}/`)))
        }
        return [...FoldersOf(known)]
            .filter((folder) => NeedsOwner(folder))
            .filter((folder) => { for (let cutIndex = folder.lastIndexOf('/'); cutIndex > 0; cutIndex = folder.lastIndexOf('/', cutIndex - 1)) if (NeedsOwner(folder.slice(0, cutIndex))) return false; return true })
            .sort()
    }

    private static ReadDesign(raw: Record<string, unknown>, exists: ReadonlySet<string>, result: IArchitecture): void
    {
        const SummaryOf = (entry: Record<string, unknown>, what: string): string | undefined =>
        {
            if (typeof entry.summary === 'string' && entry.summary.trim() !== '') return entry.summary.trim().slice(0, MaxSummary)
            if (entry.summary !== undefined) result.warnings.push(`${what} should have a text summary.`)
            return undefined
        }
        const TextList = (entry: Record<string, unknown>, key: string, what: string): string[] =>
        {
            const value = entry[key]
            if (value === undefined) return []
            if (!Array.isArray(value))
            {
                result.warnings.push(`${what} should list its ${key} as text.`)
                return []
            }
            return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim().slice(0, MaxSummary))
        }

        const data = IsObject(raw.data) ? raw.data : {}
        if (raw.data !== undefined && !IsObject(raw.data)) result.warnings.push('"data" should be an object keyed by name.')
        for (const [rawName, entry] of Object.entries(data))
        {
            const name = rawName.trim()
            if (name === '' || !IsObject(entry))
            {
                result.warnings.push(`The data "${rawName}" should be an object with a summary.`)
                continue
            }
            const datum: IDataEntry = {}
            const summary = SummaryOf(entry, `The data "${name}"`)
            if (summary !== undefined) datum.summary = summary
            if (typeof entry.layer === 'string' && entry.layer.trim() !== '')
            {
                if (result.layers.includes(entry.layer.trim())) datum.layer = entry.layer.trim()
                else result.warnings.push(`The data "${name}" is on layer "${entry.layer}", which "layers" does not list.`)
            }
            else if (entry.layer !== undefined) result.warnings.push(`The data "${name}": layer should be a name.`)
            if (Array.isArray(entry.files))
            {
                const held: string[] = []
                for (const item of entry.files)
                {
                    if (typeof item !== 'string') continue
                    if (!exists.has(item))
                    {
                        result.warnings.push(`The data "${name}" names "${item}", which is not a file in the repository.`)
                        continue
                    }
                    if (!held.includes(item)) held.push(item)
                }
                if (held.length > 0) datum.files = held
            }
            else if (entry.files !== undefined) result.warnings.push(`The data "${name}" should list its files.`)
            const rules = TextList(entry, 'rules', `The data "${name}"`)
            if (rules.length > 0) datum.rules = rules
            result.data[name] = datum
        }

        const operations = IsObject(raw.operations) ? raw.operations : {}
        if (raw.operations !== undefined && !IsObject(raw.operations)) result.warnings.push('"operations" should be an object keyed by name.')
        for (const [rawName, entry] of Object.entries(operations))
        {
            const name = rawName.trim()
            if (name === '' || !IsObject(entry))
            {
                result.warnings.push(`The operation "${rawName}" should be an object.`)
                continue
            }
            const ListOf = (key: 'files' | 'reads' | 'writes'): string[] =>
            {
                const value = entry[key]
                if (value === undefined) return []
                if (!Array.isArray(value))
                {
                    result.warnings.push(`The operation "${name}" should list its ${key}.`)
                    return []
                }
                const kept: string[] = []
                for (const item of value)
                {
                    if (typeof item !== 'string') continue
                    if (key === 'files' && !exists.has(item))
                    {
                        result.warnings.push(`The operation "${name}" names "${item}", which is not a file in the repository.`)
                        continue
                    }
                    if (key !== 'files' && result.data[item] === undefined)
                    {
                        result.warnings.push(`The operation "${name}" ${key} "${item}", which is not declared data.`)
                        continue
                    }
                    if (!kept.includes(item)) kept.push(item)
                }
                return kept
            }
            const operation: IOperation = { files: ListOf('files'), reads: ListOf('reads'), writes: ListOf('writes'), steps: [], rules: TextList(entry, 'rules', `The operation "${name}"`) }
            if (Array.isArray(entry.steps))
            {
                for (const step of entry.steps)
                {
                    if (!IsObject(step) || typeof step.text !== 'string' || step.text.trim() === '')
                    {
                        result.warnings.push(`A step of the operation "${name}" should be an object with text.`)
                        continue
                    }
                    const stepFiles: string[] = []
                    for (const item of Array.isArray(step.files) ? step.files : [])
                    {
                        if (typeof item !== 'string') continue
                        if (!exists.has(item))
                        {
                            result.warnings.push(`A step of the operation "${name}" names "${item}", which is not a file in the repository.`)
                            continue
                        }
                        if (!stepFiles.includes(item)) stepFiles.push(item)
                    }
                    operation.steps.push({ text: step.text.trim().slice(0, MaxSummary), files: stepFiles })
                    // A step's files are evidence, so the operation holds them too.
                    for (const item of stepFiles) if (!operation.files.includes(item)) operation.files.push(item)
                }
            }
            else if (entry.steps !== undefined) result.warnings.push(`The operation "${name}" should list its steps.`)
            const summary = SummaryOf(entry, `The operation "${name}"`)
            if (summary !== undefined) operation.summary = summary
            result.operations[name] = operation
        }
    }

    public static UpdateAsync(root: string, known: readonly string[], patch: IArchitecturePatch): Promise<IUpdated>
    {
        return JsonStore.RunAsync(root, async () =>
        {
            const notes = await ApplyArchitectureUpdateAsync(root, known, patch)
            return { architecture: await Architecture.ReadAsync(root, known), notes }
        })
    }

    public static async StaleAsync(root: string, known: readonly string[]): Promise<{ files: string[], folders: string[] }>
    {
        const stale = { files: [] as string[], folders: [] as string[] }
        try
        {
            const text = await JsonStore.ReadAsync(root, ArchitecturePath)
            if (text === null) return stale
            const parsed = JSON.parse(text) as { files?: unknown, folders?: unknown } | null
            const exists = new Set(known), folders = FoldersOf(known)
            if (typeof parsed?.files === 'object' && parsed.files !== null) stale.files = Object.keys(parsed.files).filter((path) => !exists.has(path)).sort()
            if (typeof parsed?.folders === 'object' && parsed.folders !== null) stale.folders = Object.keys(parsed.folders).filter((path) => !folders.has(path)).sort()
        }
        catch
        {
            /* No readable file means nothing is stale. */
        }
        return stale
    }

    public static DeleteAsync(root: string): Promise<void>
    {
        return JsonStore.RunAsync(root, async () =>
        {
            // The path is fixed and inside the repository. A symlink of that name is removed, not followed,
            // so this can never delete through it.
            await rm(join(root, CodespaceFolder), { recursive: true, force: true })
        })
    }

    public static Lacks(architecture: IArchitecture, path: string): string[]
    {
        const entry = architecture.files[path]
        const lacks: string[] = []
        if (entry?.summary === undefined) lacks.push('summary')
        const layer = entry?.layer
        if (layer === undefined || (architecture.layers.length > 0 && !architecture.layers.includes(layer))) lacks.push('layer')
        if ((entry?.tags?.length ?? 0) === 0) lacks.push('tags')
        return lacks
    }

    private static ReadEntry(path: string, raw: Record<string, unknown>, result: IArchitecture): IFileEntry
    {
        const entry: IFileEntry = {}
        if (typeof raw.layer === 'string' && raw.layer.trim() !== '')
        {
            entry.layer = raw.layer.trim()
            if (result.layers.length > 0 && !result.layers.includes(entry.layer)) result.warnings.push(`"${path}" is in layer "${entry.layer}", which "layers" does not list.`)
        }
        else if (raw.layer !== undefined) result.warnings.push(`"${path}": layer should be a name.`)

        if (Array.isArray(raw.tags))
        {
            entry.tags = raw.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '').map((tag) => tag.trim())
        }
        else if (raw.tags !== undefined) result.warnings.push(`"${path}": tags should be a list.`)

        if (typeof raw.summary === 'string' && raw.summary.trim() !== '') entry.summary = raw.summary.trim().slice(0, MaxSummary)
        else if (raw.summary !== undefined) result.warnings.push(`"${path}": summary should be text.`)

        if (IsObject(raw.notes))
        {
            const notes: Record<string, string> = {}
            for (const [key, note] of Object.entries(raw.notes)) if (typeof note === 'string' && note.trim() !== '') notes[key] = note.trim().slice(0, MaxSummary)
            if (Object.keys(notes).length > 0) entry.notes = notes
        }
        else if (raw.notes !== undefined) result.warnings.push(`"${path}": notes should be an object of text, keyed by name.`)
        return entry
    }
}
