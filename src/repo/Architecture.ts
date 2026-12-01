import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { TAG_VOCABULARY } from '../../public/tags.ts'
import { ArchitecturePath, CodespaceFolder, JsonStore } from './JsonStore.ts'

/** The longest summary or note kept, in characters. */
export const MaxSummary = 2000

/** The longest name a note may be kept under, in characters. */
export const MaxNoteKey = 200

const ValidDirections = new Set<PortDirection>(['in', 'out', 'both'])

/** Whether a value is a plain JSON object, not null and not a list. */
function IsObject(value: unknown): value is Record<string, unknown>
{
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** What the architecture file says about one file. */
interface IFileEntry
{
    /** The system the file belongs to. */
    system?: string
    /** The layer the file belongs to. */
    layer?: string
    /** The role tags it carries, primary first. */
    tags?: string[]
    /** What it is for, in a sentence. */
    summary?: string
    /**
     * What the file's declarations are for, kept here rather than as comments in the code. Each is
     * keyed by the declaration's name, with a class's members as "Class.member", and the steps of a
     * function as "Function:1", "Function:2", in order.
     */
    notes?: Record<string, string>
}

export type PortDirection = 'in' | 'out' | 'both'

export interface IWallPort
{
    direction: PortDirection
    summary?: string
    files: string[]
    connectsTo?: string[]
}

export interface IWallPortPatch
{
    direction?: PortDirection | null
    summary?: string | null
    files?: string[] | null
    connectsTo?: string[] | null
}

/** What the architecture file says about one system: a slice of the repository that shares layers. */
interface ISystemEntry
{
    /** What the system is for, in a sentence. */
    summary?: string
    /** Whether the system's walls are locked: an import from another system into one of its files that is not a port is a breach. */
    locked?: boolean
    /** The system's ports: file paths or named directional contracts that declare its public doorways. */
    ports?: string[] | Record<string, IWallPort>
}

export interface IDataEntry
{
    summary?: string
    layer?: string
    files?: string[]
    rules?: string[]
}

export interface IStep
{
    text: string
    files: string[]
}

export interface IOperation
{
    summary?: string
    files: string[]
    reads: string[]
    writes: string[]
    steps: IStep[]
    rules: string[]
}

export interface IConcepts
{
    data: Record<string, IDataEntry>
    operations: Record<string, IOperation>
}

export interface IDataPatch
{
    summary?: string | null
    layer?: string | null
    files?: string[] | null
    rules?: string[] | null
}

export interface IOperationPatch
{
    summary?: string | null
    files?: string[] | null
    reads?: string[] | null
    writes?: string[] | null
    steps?: Array<{ text: string, files?: string[] }> | null
    rules?: string[] | null
}

export interface IConceptsPatch
{
    data?: Record<string, IDataPatch | null>
    operations?: Record<string, IOperationPatch | null>
}

/** A repository's architecture, as the map reads it. */
export interface IArchitecture
{
    concepts: IConcepts
    /** The layer names, bottom plane first. Layers are shared by every system. */
    layers: string[]
    /** The systems, by name. A system groups files without owning its own layers. */
    systems: Record<string, ISystemEntry>
    /** What is known about each file, by repository-relative path. */
    files: Record<string, IFileEntry>
    /** What each folder is for, in a sentence, by repository-relative path. */
    folders: Record<string, string>
    /** Problems worth fixing in the file that did not stop it being read. */
    warnings: string[]
    /** Why the file could not be read at all, or empty. */
    error: string
}

/** A change to the architecture file. Nothing in it is required. */
export interface IArchitecturePatch
{
    /** The new layer order, replacing the old one. Layers are shared by every system. */
    layers?: string[]
    /** Systems to add, change, or remove. Null removes one that no file or port uses. */
    systems?: Record<string, { summary?: string | null, locked?: boolean | null, ports?: string[] | Record<string, IWallPortPatch | null> | null } | null>
    /** Changes to individual files by path. A field set to null is removed. */
    files?: Record<string, { system?: string | null, layer?: string | null, tags?: string[] | null, summary?: string | null,
        notes?: Record<string, string | null> | null, replaceNotes?: boolean }>
    /** Changes to folder summaries by path. Null removes one. */
    folders?: Record<string, { summary?: string | null }>
    /** Data and operations to add, change, or remove, merged by name. Null removes one; a field set to null is removed. */
    concepts?: IConceptsPatch
    /** Entries to move to a new path, for a file that was moved or renamed. Applied first. */
    renames?: Array<{ from: string, to: string }>
    /** Entries to delete for files and folders that are gone. A path that still exists is refused. */
    forget?: string[]
}

/** The result of a change that was made. */
interface IUpdated
{
    /** The architecture as it now reads. */
    architecture: IArchitecture
    /** Notes worth knowing about the change that did not stop it. */
    notes: string[]
}

/** Reads the one file that says how a repository is laid out: its layers, tags, and summaries. */
// Data was first called "things": a file or a patch that still says so is read as data.
function LegacyConcepts(value: unknown): unknown
{
    if (!IsObject(value) || value.things === undefined) return value
    const { things, ...rest } = value
    return rest.data === undefined ? { ...rest, data: things } : rest
}

export class Architecture
{
    /**
     * Reads a repository's architecture file. A repository without one simply has none.
     * @param root the repository's real path
     * @param known every file in the repository, so entries for files that are gone can be reported
     */
    public static async ReadAsync(root: string, known: readonly string[]): Promise<IArchitecture>
    {
        const result: IArchitecture = { layers: [], systems: {}, files: {}, folders: {}, concepts: { data: {}, operations: {} }, warnings: [], error: '' }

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
        catch (error) { result.error = `${ArchitecturePath} is not valid JSON: ${(error as Error).message}`; return result }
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

        // Systems are declared by name, each with an optional summary; they do not own layers.
        if (typeof sections.systems === 'object' && sections.systems !== null && !Array.isArray(sections.systems))
        {
            for (const [rawName, rawEntry] of Object.entries(sections.systems as Record<string, unknown>))
            {
                const name = rawName.trim()
                if (name === '') { result.warnings.push('"systems" holds an empty name; it is ignored.'); continue }
                if (typeof rawEntry !== 'object' || rawEntry === null || Array.isArray(rawEntry))
                {
                    result.warnings.push(`The system "${name}" should be an object with a summary.`)
                    continue
                }
                const entry: ISystemEntry = {}
                const summary = (rawEntry as { summary?: unknown }).summary
                if (typeof summary === 'string' && summary.trim() !== '') entry.summary = summary.trim().slice(0, MaxSummary)
                else if (summary !== undefined) result.warnings.push(`The system "${name}" should have a text summary.`)
                const locked = (rawEntry as { locked?: unknown }).locked
                if (locked === true) entry.locked = true
                else if (locked !== undefined && locked !== false) result.warnings.push(`The system "${name}": locked should be true or false.`)
                const ports = (rawEntry as { ports?: unknown }).ports
                if (Array.isArray(ports) && ports.every((port) => typeof port === 'string')) { if (ports.length > 0) entry.ports = [...new Set(ports as string[])] }
                else if (IsObject(ports))
                {
                    const named = Architecture.ReadPorts(ports, name, result.warnings)
                    if (Object.keys(named).length > 0) entry.ports = named
                }
                else if (ports !== undefined) result.warnings.push(`The system "${name}": ports should be a list of file paths or named port contracts.`)
                result.systems[name] = entry
            }
            for (const [sysName, sys] of Object.entries(result.systems))
            {
                if (!sys.ports || Array.isArray(sys.ports)) continue
                for (const [portName, port] of Object.entries(sys.ports))
                {
                    for (const peer of port.connectsTo ?? [])
                    {
                        if (!(peer in result.systems)) result.warnings.push(`The system "${sysName}": port "${portName}" connects to unknown system "${peer}".`)
                    }
                }
            }
        }
        else if (sections.systems !== undefined) result.warnings.push('"systems" should be an object keyed by system name.')

        const files = typeof sections.files === 'object' && sections.files !== null && !Array.isArray(sections.files)
            ? sections.files as Record<string, unknown>
            : {}
        if (sections.files !== undefined && files !== sections.files) result.warnings.push('"files" should be an object keyed by file path.')

        // Then we check each entry against the files that exist.
        const exists = new Set(known)
        for (const [path, raw] of Object.entries(files))
        {
            if (!exists.has(path)) { result.warnings.push(`"${path}" is not a file in the repository; its entry is ignored.`); continue }
            if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { result.warnings.push(`The entry for "${path}" should be an object.`); continue }
            result.files[path] = Architecture.ReadEntry(path, raw as Record<string, unknown>, result)
        }

        // And each folder's summary, against the folders that exist.
        const folders = Architecture.Folders(known)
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

        if (sections.concepts !== undefined) Architecture.ReadConcepts(sections.concepts, exists, result)
        return result
    }

    private static ReadConcepts(given: unknown, exists: ReadonlySet<string>, result: IArchitecture): void
    {
        const raw = LegacyConcepts(given)
        if (!IsObject(raw)) { result.warnings.push('"concepts" should be an object with "data" and "operations".'); return }
        const summaryOf = (entry: Record<string, unknown>, what: string): string | undefined =>
        {
            if (typeof entry.summary === 'string' && entry.summary.trim() !== '') return entry.summary.trim().slice(0, MaxSummary)
            if (entry.summary !== undefined) result.warnings.push(`${what} should have a text summary.`)
            return undefined
        }
        const textList = (entry: Record<string, unknown>, key: string, what: string): string[] =>
        {
            const value = entry[key]
            if (value === undefined) return []
            if (!Array.isArray(value)) { result.warnings.push(`${what} should list its ${key} as text.`); return [] }
            return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim().slice(0, MaxSummary))
        }

        const data = IsObject(raw.data) ? raw.data : {}
        if (raw.data !== undefined && !IsObject(raw.data)) result.warnings.push('"concepts.data" should be an object keyed by name.')
        for (const [rawName, entry] of Object.entries(data))
        {
            const name = rawName.trim()
            if (name === '' || !IsObject(entry)) { result.warnings.push(`The data "${rawName}" should be an object with a summary.`); continue }
            const datum: IDataEntry = {}
            const summary = summaryOf(entry, `The data "${name}"`)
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
                    if (!exists.has(item)) { result.warnings.push(`The data "${name}" names "${item}", which is not a file in the repository.`); continue }
                    if (!held.includes(item)) held.push(item)
                }
                if (held.length > 0) datum.files = held
            }
            else if (entry.files !== undefined) result.warnings.push(`The data "${name}" should list its files.`)
            const rules = textList(entry, 'rules', `The data "${name}"`)
            if (rules.length > 0) datum.rules = rules
            result.concepts.data[name] = datum
        }

        const operations = IsObject(raw.operations) ? raw.operations : {}
        if (raw.operations !== undefined && !IsObject(raw.operations)) result.warnings.push('"concepts.operations" should be an object keyed by name.')
        for (const [rawName, entry] of Object.entries(operations))
        {
            const name = rawName.trim()
            if (name === '' || !IsObject(entry)) { result.warnings.push(`The operation "${rawName}" should be an object.`); continue }
            const list = (key: 'files' | 'reads' | 'writes'): string[] =>
            {
                const value = entry[key]
                if (value === undefined) return []
                if (!Array.isArray(value)) { result.warnings.push(`The operation "${name}" should list its ${key}.`); return [] }
                const kept: string[] = []
                for (const item of value)
                {
                    if (typeof item !== 'string') continue
                    if (key === 'files' && !exists.has(item)) { result.warnings.push(`The operation "${name}" names "${item}", which is not a file in the repository.`); continue }
                    if (key !== 'files' && result.concepts.data[item] === undefined) { result.warnings.push(`The operation "${name}" ${key} "${item}", which is not declared data.`); continue }
                    if (!kept.includes(item)) kept.push(item)
                }
                return kept
            }
            const operation: IOperation = { files: list('files'), reads: list('reads'), writes: list('writes'), steps: [], rules: textList(entry, 'rules', `The operation "${name}"`) }
            if (Array.isArray(entry.steps))
            {
                for (const step of entry.steps)
                {
                    if (!IsObject(step) || typeof step.text !== 'string' || step.text.trim() === '') { result.warnings.push(`A step of the operation "${name}" should be an object with text.`); continue }
                    const stepFiles: string[] = []
                    for (const item of Array.isArray(step.files) ? step.files : [])
                    {
                        if (typeof item !== 'string') continue
                        if (!exists.has(item)) { result.warnings.push(`A step of the operation "${name}" names "${item}", which is not a file in the repository.`); continue }
                        if (!stepFiles.includes(item)) stepFiles.push(item)
                    }
                    operation.steps.push({ text: step.text.trim().slice(0, MaxSummary), files: stepFiles })
                    // A step's files are evidence, so the operation holds them too.
                    for (const item of stepFiles) if (!operation.files.includes(item)) operation.files.push(item)
                }
            }
            else if (entry.steps !== undefined) result.warnings.push(`The operation "${name}" should list its steps.`)
            const summary = summaryOf(entry, `The operation "${name}"`)
            if (summary !== undefined) operation.summary = summary
            result.concepts.operations[name] = operation
        }
    }

    /**
     * Changes the architecture file, all or nothing: if any part of the change is wrong, nothing is written.
     * @param root the repository's real path
     * @param known every file in the repository
     * @param patch the change to make
     * @returns the architecture as it now reads
     */
    public static UpdateAsync(root: string, known: readonly string[], patch: IArchitecturePatch): Promise<IUpdated>
    {
        return JsonStore.RunAsync(root, () => Architecture.ApplyAsync(root, known, patch))
    }

    /**
     * Lists the entries the file keeps for files and folders that are gone: read from the raw file,
     * since reading it for the map drops them.
     * @param root the repository's real path
     * @param known every file in the repository
     */
    public static async StaleAsync(root: string, known: readonly string[]): Promise<{ files: string[], folders: string[] }>
    {
        const stale = { files: [] as string[], folders: [] as string[] }
        try
        {
            const text = await JsonStore.ReadAsync(root, ArchitecturePath)
            if (text === null) return stale
            const parsed = JSON.parse(text) as { files?: unknown, folders?: unknown } | null
            const exists = new Set(known), folders = Architecture.Folders(known)
            if (typeof parsed?.files === 'object' && parsed.files !== null) stale.files = Object.keys(parsed.files).filter((path) => !exists.has(path)).sort()
            if (typeof parsed?.folders === 'object' && parsed.folders !== null) stale.folders = Object.keys(parsed.folders).filter((path) => !folders.has(path)).sort()
        }
        catch { /* No readable file means nothing is stale. */ }
        return stale
    }

    /**
     * Deletes a repository's architecture folder, so the map draws it with no layers, systems, or
     * summaries, as a repository that was never described. This removes the whole `.codespace` folder,
     * including the upkeep rules and ledger kept there, and nothing else in the repository.
     * @param root the repository's real path
     */
    public static DeleteAsync(root: string): Promise<void>
    {
        return JsonStore.RunAsync(root, async () =>
        {
            // The path is fixed and inside the repository. A symlink of that name is removed, not followed,
            // so this can never delete through it.
            await rm(join(root, CodespaceFolder), { recursive: true, force: true })
        })
    }

    /**
     * Makes one change to the file.
     * @param root the repository's real path
     * @param known every file in the repository
     * @param patch the change to make
     */
    private static async ApplyAsync(root: string, known: readonly string[], patch: IArchitecturePatch): Promise<IUpdated>
    {
        // First we check the change's shape, so a wrongly typed field can never reach the file.
        const shape = Architecture.ShapeProblems(patch)
        if (shape.length > 0) throw new Error(shape.join('\n'))

        // Then we read what is there, refusing to overwrite a file we cannot understand.
        let raw: Record<string, unknown> = {}
        try
        {
            const text = await JsonStore.ReadAsync(root, ArchitecturePath)
            if (text !== null)
            {
                const parsed: unknown = JSON.parse(text)
                if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('it is not a JSON object')
                raw = parsed as Record<string, unknown>
            }
        }
        catch (error)
        {
            throw new Error(`${ArchitecturePath} cannot be changed until it is fixed: ${(error as Error).message}`)
        }
        const { layers: oldLayers, systems: oldSystems, files: oldFiles, folders: oldFolders, concepts: oldConcepts, ...others } = raw
        let layers = Array.isArray(oldLayers) ? oldLayers.filter((layer): layer is string => typeof layer === 'string') : []
        const systems: Record<string, Record<string, unknown>> = {}
        if (typeof oldSystems === 'object' && oldSystems !== null && !Array.isArray(oldSystems))
        {
            for (const [name, entry] of Object.entries(oldSystems))
            {
                if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) systems[name] = { ...entry }
                else if (name.trim() !== '') systems[name] = {}
            }
        }
        const files: Record<string, Record<string, unknown>> = {}
        if (typeof oldFiles === 'object' && oldFiles !== null && !Array.isArray(oldFiles))
        {
            for (const [path, entry] of Object.entries(oldFiles)) if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) files[path] = { ...entry }
        }

        const folders: Record<string, Record<string, unknown>> = {}
        if (typeof oldFolders === 'object' && oldFolders !== null && !Array.isArray(oldFolders))
        {
            for (const [path, entry] of Object.entries(oldFolders)) if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) folders[path] = { ...entry }
        }

        const concepts = { data: {} as Record<string, Record<string, unknown>>, operations: {} as Record<string, Record<string, unknown>> }
        if (IsObject(oldConcepts))
        {
            const old = LegacyConcepts(oldConcepts) as Record<string, unknown>
            for (const kind of ['data', 'operations'] as const)
            {
                const section = old[kind]
                if (IsObject(section)) for (const [name, entry] of Object.entries(section)) if (IsObject(entry)) concepts[kind][name] = { ...entry }
            }
        }

        // Then we apply the change in memory, collecting every problem rather than stopping at the first.
        const exists = new Set(known)
        const problems: string[] = []
        const notes: string[] = []

        for (const { from, to } of patch.renames ?? [])
        {
            if (files[from] === undefined) problems.push(`Cannot rename "${from}": it has no entry.`)
            else if (!exists.has(to)) problems.push(`Cannot rename "${from}" to "${to}": "${to}" is not a file in the repository.`)
            else if (files[to] !== undefined) problems.push(`Cannot rename "${from}" to "${to}": "${to}" already has an entry.`)
            else
            {
                files[to] = files[from]!; delete files[from]
                // A port follows its file to the new path.
                for (const system of Object.values(systems))
                {
                    if (Array.isArray(system.ports)) system.ports = (system.ports as string[]).map((port) => (port === from ? to : port))
                    else if (IsObject(system.ports))
                    {
                        for (const port of Object.values(system.ports))
                        {
                            if (IsObject(port) && Array.isArray(port.files))
                                port.files = [...new Set((port.files as string[]).map((file) => (file === from ? to : file)))]
                        }
                    }
                }
                for (const operation of Object.values(concepts.operations)) Architecture.RenameInOperation(operation, from, to)
                for (const datum of Object.values(concepts.data)) Architecture.RenameInOperation(datum, from, to)
            }
        }

        for (const path of patch.forget ?? [])
        {
            if (exists.has(path) || Architecture.Folders(known).has(path)) problems.push(`Cannot forget "${path}": it is still in the repository.`)
            else
            {
                delete files[path]; delete folders[path]
                // A port whose file is gone is dropped, so a zone never names a doorway that is not there.
                for (const system of Object.values(systems))
                {
                    if (Array.isArray(system.ports))
                    {
                        const kept = (system.ports as string[]).filter((port) => port !== path)
                        if (kept.length > 0) system.ports = kept
                        else delete system.ports
                    }
                    else if (IsObject(system.ports))
                    {
                        const named = system.ports as Record<string, unknown>
                        for (const [portName, rawPort] of Object.entries(named))
                        {
                            if (!IsObject(rawPort) || !Array.isArray(rawPort.files)) continue
                            const kept = (rawPort.files as string[]).filter((file) => file !== path)
                            if (kept.length > 0) rawPort.files = kept
                            else delete named[portName]
                        }
                        if (Object.keys(named).length === 0) delete system.ports
                    }
                }
            }
        }

        if (patch.layers !== undefined)
        {
            const wanted = patch.layers.map((layer) => (typeof layer === 'string' ? layer.trim() : ''))
            if (wanted.some((layer) => layer === '') || new Set(wanted).size !== wanted.length) problems.push('"layers" must be unique, non-empty names.')
            else layers = wanted
        }

        // A system is a name and an optional summary. Layers stay global, so a layer can appear in several systems.
        for (const [rawName, change] of Object.entries(patch.systems ?? {}))
        {
            const name = typeof rawName === 'string' ? rawName.trim() : ''
            if (name === '') { problems.push('A system needs a non-empty name.'); continue }
            if (change === null)
            {
                // The files this patch leaves in the system: a file in this same patch that names it
                // stays, whether or not it was there before, and a file that moves away is free.
                const projected = (path: string): string | undefined =>
                {
                    const fileChange = patch.files?.[path]
                    if (fileChange !== undefined && fileChange.system !== undefined) return fileChange.system ?? undefined
                    const system = files[path]?.system
                    return typeof system === 'string' ? system : undefined
                }
                const users = [...exists].filter((path) => projected(path) === name)
                if (users.length > 0) problems.push(`Cannot remove system "${name}": ${users.length} file${users.length === 1 ? ' is' : 's are'} still in it (${users.slice(0, 3).join(', ')}${users.length > 3 ? ', …' : ''}).`)
                else delete systems[name]
                continue
            }
            const entry = systems[name] ?? {}
            if (change.summary !== undefined)
            {
                if (change.summary === null || change.summary.trim() === '') delete entry.summary
                else if (change.summary.length > MaxSummary) problems.push(`The system "${name}": summary is over ${MaxSummary} characters.`)
                else entry.summary = change.summary.trim()
            }
            if (change.locked !== undefined)
            {
                if (change.locked === true) entry.locked = true
                else if (change.locked === null || change.locked === false) delete entry.locked
                else problems.push(`The system "${name}": locked must be true or false.`)
            }
            if (change.ports !== undefined)
            {
                if (change.ports === null || (Array.isArray(change.ports) && change.ports.length === 0)) delete entry.ports
                else if (Array.isArray(change.ports)) entry.ports = [...new Set(change.ports)]
                else if (IsObject(change.ports))
                {
                    const named = IsObject(entry.ports) ? { ...(entry.ports as Record<string, Record<string, unknown>>) } : {}
                    Architecture.ApplyNamedPorts(name, change.ports, named, problems)
                    if (Object.keys(named).length === 0) delete entry.ports
                    else entry.ports = named
                }
                else problems.push(`The system "${name}": ports must be a list of file paths or named port contracts.`)
            }
            systems[name] = entry
        }

        for (const [path, change] of Object.entries(patch.files ?? {}))
        {
            if (!exists.has(path)) { problems.push(`"${path}" is not a file in the repository.`); continue }
            const entry = files[path] ?? {}
            if (change.system !== undefined)
            {
                if (change.system === null) delete entry.system
                else if (change.system.trim() === '') problems.push(`"${path}": system must be a non-empty name.`)
                else if (!(change.system.trim() in systems)) problems.push(`"${path}": system "${change.system.trim()}" is not in systems (${Object.keys(systems).join(', ') || 'none'}). Add it to "systems" first.`)
                else entry.system = change.system.trim()
            }
            if (change.layer !== undefined)
            {
                if (change.layer === null) delete entry.layer
                else if (!layers.includes(change.layer)) problems.push(`"${path}": layer "${change.layer}" is not in layers (${layers.join(', ') || 'none'}). Add it to "layers" first.`)
                else entry.layer = change.layer
            }
            if (change.tags !== undefined)
            {
                if (change.tags === null) delete entry.tags
                else if (!Array.isArray(change.tags) || change.tags.some((tag) => typeof tag !== 'string' || tag.trim() === '')) problems.push(`"${path}": tags must be a list of names.`)
                else
                {
                    entry.tags = change.tags.map((tag) => tag.trim())
                    for (const tag of entry.tags as string[]) if (!(TAG_VOCABULARY as readonly string[]).includes(tag)) notes.push(`"${path}": tag "${tag}" is not in the vocabulary (${TAG_VOCABULARY.join(', ')}); it will be grey.`)
                }
            }
            if (change.summary !== undefined)
            {
                if (change.summary === null || change.summary.trim() === '') delete entry.summary
                else if (change.summary.length > MaxSummary) problems.push(`"${path}": summary is over ${MaxSummary} characters.`)
                else entry.summary = change.summary.trim()
            }
            if (change.notes !== undefined)
            {
                // Notes are merged by name: a note set to null is removed, and null for all of them clears them.
                // replaceNotes drops the old notes first, so the given set is the whole set.
                const kept: Record<string, string> = change.notes === null || change.replaceNotes === true || !IsObject(entry.notes)
                    ? {}
                    : { ...(entry.notes as Record<string, string>) }
                for (const [rawKey, note] of Object.entries(change.notes ?? {}))
                {
                    const key = rawKey.trim()
                    if (key === '' || key.length > MaxNoteKey) { problems.push(`"${path}": a note needs a name of 1 to ${MaxNoteKey} characters.`); continue }
                    if (note === null || note.trim() === '') delete kept[key]
                    else if (note.length > MaxSummary) problems.push(`"${path}": the note "${key}" is over ${MaxSummary} characters.`)
                    else kept[key] = note.trim()
                }
                if (Object.keys(kept).length === 0) delete entry.notes
                else entry.notes = kept
            }
            if (Object.keys(entry).length === 0) delete files[path]
            else files[path] = entry
        }
        const knownFolders = Architecture.Folders(known)
        for (const [path, change] of Object.entries(patch.folders ?? {}))
        {
            if (!knownFolders.has(path)) { problems.push(`"${path}" is not a folder in the repository.`); continue }
            const summary = change?.summary
            if (summary === undefined) continue
            if (summary === null || summary.trim() === '') delete folders[path]
            else if (summary.length > MaxSummary) problems.push(`"${path}": summary is over ${MaxSummary} characters.`)
            else folders[path] = { ...folders[path], summary: summary.trim() }
        }
        // A port is one of its own system's files, checked once every file in this patch has its system.
        for (const [rawName, change] of Object.entries(patch.systems ?? {}))
        {
            const name = rawName.trim()
            if (change === null)
            {
                for (const [otherName, other] of Object.entries(systems))
                {
                    if (!IsObject(other.ports)) continue
                    for (const [portName, rawPort] of Object.entries(other.ports))
                    {
                        if (IsObject(rawPort) && Array.isArray(rawPort.connectsTo) && rawPort.connectsTo.includes(name))
                            problems.push(`Cannot remove system "${name}": port "${portName}" in "${otherName}" connects to it.`)
                    }
                }
                continue
            }
            if (change?.ports === undefined || change.ports === null) continue
            const ports = systems[name]?.ports
            if (Array.isArray(ports))
            {
                for (const port of ports)
                {
                    if (typeof port !== 'string') continue
                    if (!exists.has(port)) problems.push(`The system "${name}": port "${port}" is not a file in the repository.`)
                    else if (files[port]?.system !== name) problems.push(`The system "${name}": port "${port}" is not one of its files.`)
                }
            }
            else if (IsObject(ports))
            {
                for (const [portName, rawPort] of Object.entries(ports))
                {
                    if (!IsObject(rawPort)) continue
                    const portFiles = Array.isArray(rawPort.files) ? rawPort.files as string[] : []
                    for (const file of portFiles)
                    {
                        if (!exists.has(file)) problems.push(`The system "${name}": port "${portName}" file "${file}" is not in the repository.`)
                        else if (files[file]?.system !== name) problems.push(`The system "${name}": port "${portName}" file "${file}" is not one of its files.`)
                    }
                    const connectsTo = Array.isArray(rawPort.connectsTo) ? rawPort.connectsTo as string[] : []
                    for (const peer of connectsTo)
                    {
                        if (peer === name) problems.push(`The system "${name}": port "${portName}" cannot connect to its own system.`)
                        else if (!(peer in systems)) problems.push(`The system "${name}": port "${portName}" connects to unknown system "${peer}".`)
                    }
                }
            }
        }
        Architecture.ApplyConcepts(LegacyConcepts(patch.concepts) as IConceptsPatch | undefined, concepts, layers, exists, problems)
        if (problems.length > 0) throw new Error(problems.join('\n'))

        // Finally we write it whole, so a reader never sees half of it.
        await JsonStore.WriteAsync(root, ArchitecturePath, Architecture.Serialize(layers, systems, files, folders, concepts, others))
        return { architecture: await Architecture.ReadAsync(root, known), notes }
    }

    /**
     * Writes the file the way it is kept by hand: one entry per file, tags on one line.
     * @param layers the layer order
     * @param systems each system's entry, in the order they were declared
     * @param files each file's entry, by path
     * @param folders each folder's entry, by path
     * @param others any other top-level fields the file had, which are kept
     */
    private static Serialize(layers: readonly string[], systems: Record<string, Record<string, unknown>>, files: Record<string, Record<string, unknown>>, folders: Record<string, Record<string, unknown>>, concepts: { data: Record<string, Record<string, unknown>>, operations: Record<string, Record<string, unknown>> }, others: Record<string, unknown>): string
    {
        const order = ['system', 'layer', 'tags', 'summary']
        const section = (entries: Record<string, Record<string, unknown>>, declared = false): string =>
        {
            const keysOf = declared ? Object.keys(entries) : Object.keys(entries).sort()
            const lines = keysOf.map((path) =>
            {
                const entry = entries[path]!
                const keys = [...order.filter((key) => key in entry), ...Object.keys(entry).filter((key) => !order.includes(key))]
                // Notes are many and long, so each goes on its own line.
                const value = (key: string): string => key === 'notes' && IsObject(entry[key])
                    ? Architecture.Block(entry[key] as Record<string, unknown>)
                    : key === 'ports' && IsObject(entry[key])
                        ? Architecture.PortsBlock(entry[key] as Record<string, unknown>)
                        : Architecture.Inline(entry[key])
                const body = keys.length === 0 ? '{}' : `{\n${keys.map((key) => `      ${JSON.stringify(key)}: ${value(key)}`).join(',\n')}\n    }`
                return `    ${JSON.stringify(path)}: ${body}`
            })
            return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n  }`
        }
        // Systems keep the order they were declared in, so the map's deck of cards stays stable.
        const systemSection = Object.keys(systems).length === 0 ? '' : `,\n  "systems": ${section(systems, true)}`
        const folderSection = Object.keys(folders).length === 0 ? '' : `,\n  "folders": ${section(folders)}`
        const conceptSection = Object.keys(concepts.data).length + Object.keys(concepts.operations).length === 0 ? '' : `,\n  "concepts": ${Architecture.ConceptsBlock(concepts)}`
        const extra = Object.entries(others).map(([key, value]) => `,\n  ${JSON.stringify(key)}: ${JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')}`).join('')
        return `{\n  "layers": ${Architecture.Inline(layers)}${systemSection},\n  "files": ${section(files)}${folderSection}${conceptSection}${extra}\n}\n`
    }

    /**
     * Checks that a change has the shape it claims, before any of it is applied.
     * @param patch the change to make
     * @returns a sentence for each field whose type or shape is wrong
     */
    private static ShapeProblems(patch: IArchitecturePatch): string[]
    {
        if (!IsObject(patch)) return ['The change must be a JSON object: {"files": {...}, "folders": {...}}.']
        const problems: string[] = []

        if (patch.layers !== undefined && (!Array.isArray(patch.layers) || patch.layers.some((layer) => typeof layer !== 'string')))
            problems.push('"layers" must be a list of layer names.')

        if (patch.systems !== undefined)
        {
            if (!IsObject(patch.systems)) problems.push('"systems" must be an object keyed by system name.')
            else for (const [name, change] of Object.entries(patch.systems))
            {
                if (change === null) continue
                if (!IsObject(change)) { problems.push(`The system "${name}" must be an object with an optional summary.`); continue }
                if (change.summary !== undefined && change.summary !== null && typeof change.summary !== 'string') problems.push(`The system "${name}": summary must be text.`)
                if (change.locked !== undefined && change.locked !== null && typeof change.locked !== 'boolean') problems.push(`The system "${name}": locked must be true or false.`)
                const ports = change.ports
                if (ports === undefined || ports === null) continue
                if (Array.isArray(ports))
                {
                    if (ports.some((port) => typeof port !== 'string')) problems.push(`The system "${name}": ports must be a list of file paths.`)
                }
                else if (IsObject(ports))
                {
                    for (const [portName, portChange] of Object.entries(ports))
                    {
                        if (portChange === null) continue
                        if (!IsObject(portChange)) { problems.push(`The system "${name}": port "${portName}" must be an object or null.`); continue }
                        if (portChange.direction !== undefined && portChange.direction !== null && !ValidDirections.has(portChange.direction as PortDirection))
                            problems.push(`The system "${name}": port "${portName}" direction must be "in", "out", or "both".`)
                        if (portChange.summary !== undefined && portChange.summary !== null && typeof portChange.summary !== 'string')
                            problems.push(`The system "${name}": port "${portName}" summary must be text.`)
                        if (portChange.files !== undefined && portChange.files !== null && (!Array.isArray(portChange.files) || portChange.files.some((file) => typeof file !== 'string')))
                            problems.push(`The system "${name}": port "${portName}" files must be a list of paths.`)
                        if (portChange.connectsTo !== undefined && portChange.connectsTo !== null && (!Array.isArray(portChange.connectsTo) || portChange.connectsTo.some((peer) => typeof peer !== 'string')))
                            problems.push(`The system "${name}": port "${portName}" connectsTo must be a list of system names.`)
                    }
                }
                else problems.push(`The system "${name}": ports must be a list of file paths or named port contracts.`)
            }
        }

        if (patch.files !== undefined)
        {
            if (!IsObject(patch.files)) problems.push('"files" must be an object keyed by file path.')
            else for (const [path, change] of Object.entries(patch.files))
            {
                if (!IsObject(change)) { problems.push(`The entry for "${path}" must be an object.`); continue }
                for (const field of ['system', 'layer', 'summary'] as const)
                    if (change[field] !== undefined && change[field] !== null && typeof change[field] !== 'string') problems.push(`"${path}": ${field} must be text.`)
                const notes = change.notes
                if (notes !== undefined && notes !== null && (!IsObject(notes) || Object.values(notes).some((note) => note !== null && typeof note !== 'string')))
                    problems.push(`"${path}": notes must be an object of text, keyed by name.`)
                if (change.replaceNotes !== undefined && typeof change.replaceNotes !== 'boolean') problems.push(`"${path}": replaceNotes must be true or false.`)
                const tags = change.tags
                if (tags !== undefined && tags !== null && (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string'))) problems.push(`"${path}": tags must be a list of names.`)
            }
        }

        if (patch.folders !== undefined)
        {
            if (!IsObject(patch.folders)) problems.push('"folders" must be an object keyed by folder path.')
            else for (const [path, change] of Object.entries(patch.folders))
            {
                if (!IsObject(change)) { problems.push(`The folder "${path}" must be an object with an optional summary.`); continue }
                if (change.summary !== undefined && change.summary !== null && typeof change.summary !== 'string') problems.push(`"${path}": summary must be text.`)
            }
        }

        if (patch.concepts !== undefined) problems.push(...Architecture.ConceptShapeProblems(LegacyConcepts(patch.concepts) as IConceptsPatch))

        if (patch.renames !== undefined && (!Array.isArray(patch.renames) || patch.renames.some((rename) => !IsObject(rename) || typeof rename.from !== 'string' || typeof rename.to !== 'string')))
            problems.push('"renames" must be a list of {"from", "to"} paths.')

        if (patch.forget !== undefined && (!Array.isArray(patch.forget) || patch.forget.some((path) => typeof path !== 'string')))
            problems.push('"forget" must be a list of paths.')

        return problems
    }

    private static RenameInOperation(operation: Record<string, unknown>, from: string, to: string): void
    {
        const swap = (list: unknown): unknown => Array.isArray(list) ? list.map((item) => (item === from ? to : item)) : list
        if (operation.files !== undefined) operation.files = swap(operation.files)
        if (Array.isArray(operation.steps))
            operation.steps = operation.steps.map((step) => (IsObject(step) && step.files !== undefined ? { ...step, files: swap(step.files) } : step))
    }

    private static ConceptShapeProblems(change: IConceptsPatch): string[]
    {
        if (!IsObject(change)) return ['"concepts" must be an object with "data" and "operations".']
        const problems: string[] = []
        const isText = (value: unknown): boolean => value === undefined || value === null || typeof value === 'string'
        const isTextList = (value: unknown): boolean => value === undefined || value === null || (Array.isArray(value) && value.every((item) => typeof item === 'string'))
        for (const kind of ['data', 'operations'] as const)
        {
            const section = change[kind]
            if (section === undefined) continue
            if (!IsObject(section)) { problems.push(`"concepts.${kind}" must be an object keyed by name.`); continue }
            for (const [name, entry] of Object.entries(section))
            {
                if (entry === null) continue
                if (!IsObject(entry)) { problems.push(`The ${kind === 'data' ? 'data' : 'operation'} "${name}" must be an object, or null to remove it.`); continue }
                const fields = entry as Record<string, unknown>
                if (!isText(fields.summary)) problems.push(`"${name}": summary must be text.`)
                if (!isTextList(fields.rules)) problems.push(`"${name}": rules must be a list of text.`)
                if (kind === 'data')
                {
                    if (!isText(fields.layer)) problems.push(`"${name}": layer must be a layer name.`)
                    if (!isTextList(fields.files)) problems.push(`"${name}": files must be a list of text.`)
                    continue
                }
                for (const key of ['files', 'reads', 'writes']) if (!isTextList(fields[key])) problems.push(`"${name}": ${key} must be a list of text.`)
                const steps = fields.steps
                if (steps === undefined || steps === null) continue
                if (!Array.isArray(steps)) { problems.push(`"${name}": steps must be a list of {"text", "files"}.`); continue }
                for (const step of steps)
                    if (!IsObject(step) || typeof step.text !== 'string' || !isTextList(step.files) || step.files === null) problems.push(`"${name}": each step needs "text" and an optional list of "files".`)
            }
        }
        return problems
    }

    private static ApplyConcepts(change: IConceptsPatch | undefined, concepts: { data: Record<string, Record<string, unknown>>, operations: Record<string, Record<string, unknown>> }, layers: readonly string[], exists: ReadonlySet<string>, problems: string[]): void
    {
        if (change === undefined) return
        const removedData = new Set<string>()
        const touched = new Set<string>()

        const rulesOf = (name: string, value: string[], into: Record<string, unknown>): void =>
        {
            const rules = value.map((rule) => rule.trim())
            if (rules.some((rule) => rule === '' || rule.length > MaxSummary)) problems.push(`"${name}": each rule needs 1 to ${MaxSummary} characters.`)
            else if (rules.length === 0) delete into.rules
            else into.rules = rules
        }
        const summaryOf = (name: string, value: string | null, into: Record<string, unknown>): void =>
        {
            if (value === null || value.trim() === '') delete into.summary
            else if (value.length > MaxSummary) problems.push(`"${name}": summary is over ${MaxSummary} characters.`)
            else into.summary = value.trim()
        }

        for (const [rawName, entry] of Object.entries(change.data ?? {}))
        {
            const name = rawName.trim()
            if (name === '') { problems.push('A data entry needs a non-empty name.'); continue }
            if (entry === null)
            {
                if (name in concepts.data) removedData.add(name)
                else problems.push(`Cannot remove the data "${name}": it is not declared.`)
                delete concepts.data[name]
                continue
            }
            const datum = concepts.data[name] ?? {}
            if (entry.summary !== undefined) summaryOf(name, entry.summary, datum)
            if (entry.layer !== undefined)
            {
                if (entry.layer === null) delete datum.layer
                else if (!layers.includes(entry.layer)) problems.push(`The data "${name}": layer "${entry.layer}" is not in layers (${layers.join(', ') || 'none'}).`)
                else datum.layer = entry.layer
            }
            if (entry.files !== undefined)
            {
                if (entry.files === null || entry.files.length === 0) delete datum.files
                else
                {
                    for (const path of entry.files) if (!exists.has(path)) problems.push(`The data "${name}": "${path}" is not a file in the repository.`)
                    datum.files = [...new Set(entry.files)]
                }
            }
            if (entry.rules !== undefined) { if (entry.rules === null) delete datum.rules; else rulesOf(name, entry.rules, datum) }
            concepts.data[name] = datum
        }

        for (const [rawName, entry] of Object.entries(change.operations ?? {}))
        {
            const name = rawName.trim()
            if (name === '') { problems.push('An operation needs a non-empty name.'); continue }
            if (entry === null)
            {
                if (!(name in concepts.operations)) problems.push(`Cannot remove the operation "${name}": it is not declared.`)
                delete concepts.operations[name]
                continue
            }
            touched.add(name)
            const operation = concepts.operations[name] ?? {}
            if (entry.summary !== undefined) summaryOf(name, entry.summary, operation)
            if (entry.files !== undefined)
            {
                if (entry.files === null || entry.files.length === 0) delete operation.files
                else
                {
                    for (const path of entry.files) if (!exists.has(path)) problems.push(`The operation "${name}": "${path}" is not a file in the repository.`)
                    operation.files = [...new Set(entry.files)]
                }
            }
            for (const key of ['reads', 'writes'] as const)
            {
                const value = entry[key]
                if (value === undefined) continue
                if (value === null || value.length === 0) delete operation[key]
                else operation[key] = [...new Set(value)]
            }
            if (entry.steps !== undefined)
            {
                if (entry.steps === null || entry.steps.length === 0) delete operation.steps
                else
                {
                    const steps: Array<{ text: string, files: string[] }> = []
                    for (const step of entry.steps)
                    {
                        const text = step.text.trim()
                        if (text === '' || text.length > MaxSummary) { problems.push(`The operation "${name}": each step needs text of 1 to ${MaxSummary} characters.`); continue }
                        const stepFiles = [...new Set(step.files ?? [])]
                        for (const path of stepFiles) if (!exists.has(path)) problems.push(`The operation "${name}": step "${text.slice(0, 40)}" names "${path}", which is not a file in the repository.`)
                        steps.push({ text, files: stepFiles })
                    }
                    operation.steps = steps
                }
            }
            if (entry.rules !== undefined) { if (entry.rules === null) delete operation.rules; else rulesOf(name, entry.rules, operation) }
            concepts.operations[name] = operation
        }

        // A data entry an operation still reads or writes cannot go; and an operation this change touched may only name declared data.
        for (const [name, operation] of Object.entries(concepts.operations))
        {
            for (const key of ['reads', 'writes'] as const)
            {
                for (const item of Array.isArray(operation[key]) ? operation[key] as unknown[] : [])
                {
                    if (typeof item !== 'string' || item in concepts.data) continue
                    if (removedData.has(item)) problems.push(`Cannot remove the data "${item}": the operation "${name}" still ${key === 'reads' ? 'reads' : 'writes'} it.`)
                    else if (touched.has(name)) problems.push(`The operation "${name}" ${key === 'reads' ? 'reads' : 'writes'} "${item}", which is not declared data.`)
                }
            }
        }
    }

    private static ConceptsBlock(concepts: { data: Record<string, Record<string, unknown>>, operations: Record<string, Record<string, unknown>> }): string
    {
        const order = ['summary', 'layer', 'reads', 'writes', 'files', 'steps', 'rules']
        const entryText = (entry: Record<string, unknown>): string =>
        {
            const keys = [...order.filter((key) => key in entry), ...Object.keys(entry).filter((key) => !order.includes(key))]
            if (keys.length === 0) return '{}'
            const value = (key: string): string =>
            {
                const item = entry[key]
                if ((key === 'steps' || key === 'rules') && Array.isArray(item) && item.length > 0)
                    return `[\n${item.map((one) => `          ${IsObject(one) ? `{ "text": ${JSON.stringify(one.text)}, "files": ${Architecture.Inline(one.files ?? [])} }` : JSON.stringify(one)}`).join(',\n')}\n        ]`
                return Architecture.Inline(item)
            }
            return `{\n${keys.map((key) => `        ${JSON.stringify(key)}: ${value(key)}`).join(',\n')}\n      }`
        }
        const section = (entries: Record<string, Record<string, unknown>>): string =>
        {
            const lines = Object.entries(entries).map(([name, entry]) => `      ${JSON.stringify(name)}: ${entryText(entry)}`)
            return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n    }`
        }
        return `{\n    "data": ${section(concepts.data)},\n    "operations": ${section(concepts.operations)}\n  }`
    }

    /**
     * Lists every folder that holds a file, at any depth. The repository root is not one.
     * @param known every file in the repository
     */
    public static Folders(known: readonly string[]): Set<string>
    {
        const folders = new Set<string>()
        for (const path of known) for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) folders.add(path.slice(0, cut))
        return folders
    }

    /**
     * Writes an object of notes with one note per line, in the order they were given.
     * @param notes the notes, by name
     */
    private static Block(notes: Record<string, unknown>): string
    {
        const lines = Object.entries(notes).map(([key, note]) => `        ${JSON.stringify(key)}: ${JSON.stringify(note)}`)
        return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n      }`
    }

    private static PortsBlock(ports: Record<string, unknown>): string
    {
        const portOrder = ['direction', 'summary', 'files', 'connectsTo']
        const lines = Object.entries(ports).map(([key, raw]) =>
        {
            if (!IsObject(raw)) return `        ${JSON.stringify(key)}: ${Architecture.Inline(raw)}`
            const keys = [...portOrder.filter((field) => field in raw), ...Object.keys(raw).filter((field) => !portOrder.includes(field))]
            const body = keys.map((field) => `${JSON.stringify(field)}: ${Architecture.Inline(raw[field])}`).join(', ')
            return `        ${JSON.stringify(key)}: { ${body} }`
        })
        return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n      }`
    }

    private static ReadPorts(ports: Record<string, unknown>, systemName: string, warnings: string[]): Record<string, IWallPort>
    {
        const named: Record<string, IWallPort> = {}
        for (const [rawPort, rawDef] of Object.entries(ports))
        {
            const portName = rawPort.trim()
            if (portName === '') { warnings.push(`The system "${systemName}": a port needs a non-empty name.`); continue }
            if (!IsObject(rawDef)) { warnings.push(`The system "${systemName}": port "${portName}" should be an object.`); continue }
            let direction: PortDirection = 'in'
            if (rawDef.direction !== undefined)
            {
                if (typeof rawDef.direction === 'string' && ValidDirections.has(rawDef.direction as PortDirection)) direction = rawDef.direction as PortDirection
                else warnings.push(`The system "${systemName}": port "${portName}" direction should be "in", "out", or "both".`)
            }
            if (!Array.isArray(rawDef.files)) { warnings.push(`The system "${systemName}": port "${portName}" should list its files.`); continue }
            const files = [...new Set(rawDef.files.filter((file): file is string => typeof file === 'string' && file.trim() !== '').map((file) => file.trim()))]
            if (files.length === 0) { warnings.push(`The system "${systemName}": port "${portName}" should list at least one file.`); continue }
            const port: IWallPort = { direction, files }
            if (typeof rawDef.summary === 'string' && rawDef.summary.trim() !== '') port.summary = rawDef.summary.trim().slice(0, MaxSummary)
            else if (rawDef.summary !== undefined) warnings.push(`The system "${systemName}": port "${portName}" should have a text summary.`)
            if (Array.isArray(rawDef.connectsTo))
            {
                const peers = [...new Set(rawDef.connectsTo.filter((peer): peer is string => typeof peer === 'string' && peer.trim() !== '').map((peer) => peer.trim()))]
                if (peers.length > 0) port.connectsTo = peers
            }
            else if (rawDef.connectsTo !== undefined) warnings.push(`The system "${systemName}": port "${portName}" connectsTo should be a list of system names.`)
            named[portName] = port
        }
        return named
    }

    private static ApplyNamedPorts(systemName: string, changes: Record<string, unknown>, target: Record<string, Record<string, unknown>>, problems: string[]): void
    {
        for (const [rawPort, rawChange] of Object.entries(changes))
        {
            const portName = rawPort.trim()
            if (portName === '') { problems.push(`The system "${systemName}": a port needs a non-empty name.`); continue }
            if (rawChange === null) { delete target[portName]; continue }
            if (!IsObject(rawChange)) continue
            const entry = IsObject(target[portName]) ? { ...target[portName] } : {}
            if (rawChange.direction !== undefined)
                entry.direction = rawChange.direction === null ? 'in' : rawChange.direction
            else if (entry.direction === undefined)
                entry.direction = 'in'
            if (rawChange.summary !== undefined)
            {
                if (rawChange.summary === null || typeof rawChange.summary !== 'string' || rawChange.summary.trim() === '') delete entry.summary
                else if (rawChange.summary.length > MaxSummary) problems.push(`The system "${systemName}": port "${portName}" summary is over ${MaxSummary} characters.`)
                else entry.summary = rawChange.summary.trim()
            }
            if (rawChange.files !== undefined)
            {
                if (rawChange.files === null || !Array.isArray(rawChange.files) || rawChange.files.length === 0)
                    problems.push(`The system "${systemName}": port "${portName}" must list at least one file.`)
                else
                {
                    const kept = [...new Set((rawChange.files as string[]).map((file) => file.trim()).filter((file) => file !== ''))]
                    if (kept.length === 0) problems.push(`The system "${systemName}": port "${portName}" must list at least one file.`)
                    else entry.files = kept
                }
            }
            else if (!Array.isArray(entry.files) || entry.files.length === 0)
            {
                problems.push(`The system "${systemName}": port "${portName}" must list at least one file.`)
            }
            if (rawChange.connectsTo !== undefined)
            {
                if (rawChange.connectsTo === null || !Array.isArray(rawChange.connectsTo) || rawChange.connectsTo.length === 0) delete entry.connectsTo
                else
                {
                    const peers = [...new Set((rawChange.connectsTo as string[]).map((peer) => peer.trim()).filter((peer) => peer !== ''))]
                    if (peers.length === 0) delete entry.connectsTo
                    else entry.connectsTo = peers
                }
            }
            target[portName] = entry
        }
    }

    /**
     * Writes a value on one line, with a space after each comma in a list.
     * @param value the value to write
     */
    private static Inline(value: unknown): string
    {
        return Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(', ')}]` : JSON.stringify(value)
    }

    /**
     * What one file's entry still lacks: "summary", "system", "layer", or "tags". A system or layer the
     * architecture does not declare counts as missing, since the map cannot place it on a layer or colour it by system.
     * @param architecture what the architecture file says
     * @param path the file's repository-relative path
     */
    public static Lacks(architecture: IArchitecture, path: string): string[]
    {
        const entry = architecture.files[path]
        const lacks: string[] = []
        if (entry?.summary === undefined) lacks.push('summary')
        if (entry?.system === undefined || !(entry.system in architecture.systems)) lacks.push('system')
        const layer = entry?.layer
        if (layer === undefined || (architecture.layers.length > 0 && !architecture.layers.includes(layer))) lacks.push('layer')
        if ((entry?.tags?.length ?? 0) === 0) lacks.push('tags')
        return lacks
    }

    /**
     * Keeps the well-formed fields of one file's entry.
     * @param path the file's path, for messages
     * @param raw the entry as written
     * @param result the architecture being built, which collects warnings and knows the layers
     */
    private static ReadEntry(path: string, raw: Record<string, unknown>, result: IArchitecture): IFileEntry
    {
        const entry: IFileEntry = {}
        if (typeof raw.system === 'string' && raw.system.trim() !== '')
        {
            entry.system = raw.system.trim()
            if (!(entry.system in result.systems)) result.warnings.push(`"${path}" is in system "${entry.system}", which "systems" does not list.`)
        }
        else if (raw.system !== undefined) result.warnings.push(`"${path}": system should be a name.`)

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
