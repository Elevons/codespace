import { TAG_VOCABULARY } from '../../../public/core/tags.ts'
import { ArchitecturePath, JsonStore } from '../JsonStore.ts'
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

export interface ISystemPatch
{
    summary?: string | null
    subsystems?: string[] | null
}

export interface IArchitecturePatch
{
    layers?: string[]
    subsystems?: Record<string, { summary?: string | null, folders?: string[] | null } | null>
    systems?: Record<string, ISystemPatch | null>
    files?: Record<string, { layer?: string | null, tags?: string[] | null, summary?: string | null,
        notes?: Record<string, string | null> | null, replaceNotes?: boolean }>
    folders?: Record<string, { summary?: string | null }>
    operations?: Record<string, IOperationPatch | null>
    data?: Record<string, IDataPatch | null>
    renames?: Array<{ from: string, to: string }>
    forget?: string[]
}

export const MaxSummary = 2000

const MaxNoteKey = 200

export const RetiredKeys = ['concepts']
const RetiredFileFields = ['system']
const RetiredOperationFields = ['group']

const FileFields = ['layer', 'tags', 'summary', 'notes', 'replaceNotes']
const OperationFields = ['summary', 'files', 'reads', 'writes', 'steps', 'rules']
const DataFields = ['summary', 'layer', 'files', 'rules']
const PatchKeys = ['layers', 'subsystems', 'systems', 'files', 'folders', 'operations', 'data', 'renames', 'forget']

export function IsObject(value: unknown): value is Record<string, unknown>
{
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// A repository-relative path, cleaned the one way: no leading "./" or "/", no trailing "/".
export function CleanPath(path: string): string
{
    return path.trim().replace(/^\.?\/+/, '').replace(/\/+$/, '')
}

export function FoldersOf(known: readonly string[]): Set<string>
{
    const folders = new Set<string>()
    for (const path of known) for (let cutIndex = path.lastIndexOf('/'); cutIndex > 0; cutIndex = path.lastIndexOf('/', cutIndex - 1)) folders.add(path.slice(0, cutIndex))
    return folders
}

function Inline(value: unknown): string
{
    return Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(', ')}]` : JSON.stringify(value)
}

function Block(notes: Record<string, unknown>): string
{
    const lines = Object.entries(notes).map(([key, note]) => `        ${JSON.stringify(key)}: ${JSON.stringify(note)}`)
    return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n      }`
}

function DesignBlock(entries: Record<string, Record<string, unknown>>): string
{
    const order = ['summary', 'layer', 'reads', 'writes', 'files', 'steps', 'rules']
    const EntryText = (entry: Record<string, unknown>): string =>
    {
        const keys = [...order.filter((key) => key in entry), ...Object.keys(entry).filter((key) => !order.includes(key))]
        if (keys.length === 0) return '{}'
        const ValueOf = (key: string): string =>
        {
            const item = entry[key]
            if ((key === 'steps' || key === 'rules') && Array.isArray(item) && item.length > 0)
                return `[\n${item.map((one) => `          ${IsObject(one) ? `{ "text": ${JSON.stringify(one.text)}, "files": ${Inline(one.files ?? [])} }` : JSON.stringify(one)}`).join(',\n')}\n        ]`
            return Inline(item)
        }
        return `{\n${keys.map((key) => `        ${JSON.stringify(key)}: ${ValueOf(key)}`).join(',\n')}\n      }`
    }
    const lines = Object.entries(entries).map(([name, entry]) => `    ${JSON.stringify(name)}: ${EntryText(entry)}`)
    return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n  }`
}

function Serialize(layers: readonly string[], subsystems: Record<string, Record<string, unknown>>, systems: Record<string, Record<string, unknown>>, files: Record<string, Record<string, unknown>>, folders: Record<string, Record<string, unknown>>, operations: Record<string, Record<string, unknown>>, data: Record<string, Record<string, unknown>>, others: Record<string, unknown>): string
{
    const order = ['layer', 'tags', 'summary']
    const Section = (entries: Record<string, Record<string, unknown>>, declared = false): string =>
    {
        const keysOf = declared ? Object.keys(entries) : Object.keys(entries).sort()
        const lines = keysOf.map((path) =>
        {
            const entry = entries[path]!
            const keys = [...order.filter((key) => key in entry), ...Object.keys(entry).filter((key) => !order.includes(key))]
            // Notes are many and long, so each goes on its own line.
            const ValueOf = (key: string): string =>
            {
                if (key === 'notes' && IsObject(entry[key]))
                {
                    return Block(entry[key] as Record<string, unknown>)
                }
                return Inline(entry[key])
            }
            const body = keys.length === 0 ? '{}' : `{\n${keys.map((key) => `      ${JSON.stringify(key)}: ${ValueOf(key)}`).join(',\n')}\n    }`
            return `    ${JSON.stringify(path)}: ${body}`
        })
        return lines.length === 0 ? '{}' : `{\n${lines.join(',\n')}\n  }`
    }
    // Subsystems keep the order they were declared in, so the map's deck of cards stays stable.
    const subsystemSection = Object.keys(subsystems).length === 0 ? '' : `,\n  "subsystems": ${Section(subsystems, true)}`
    const systemSection = Object.keys(systems).length === 0 ? '' : `,\n  "systems": ${Section(systems, true)}`
    const folderSection = Object.keys(folders).length === 0 ? '' : `,\n  "folders": ${Section(folders)}`
    const operationSection = Object.keys(operations).length === 0 ? '' : `,\n  "operations": ${DesignBlock(operations)}`
    const dataSection = Object.keys(data).length === 0 ? '' : `,\n  "data": ${DesignBlock(data)}`
    const extra = Object.entries(others).map(([key, value]) => `,\n  ${JSON.stringify(key)}: ${JSON.stringify(value, null, 2).replace(/\n/g, '\n  ')}`).join('')
    return `{\n  "layers": ${Inline(layers)}${subsystemSection}${systemSection},\n  "files": ${Section(files)}${folderSection}${operationSection}${dataSection}${extra}\n}\n`
}

function DesignShapeProblems(section: Record<string, IOperationPatch | IDataPatch | null> | undefined, kind: 'operations' | 'data'): string[]
{
    if (section === undefined) return []
    if (!IsObject(section)) return [`"${kind}" must be an object keyed by name.`]
    const problems: string[] = []
    const IsText = (value: unknown): boolean => value === undefined || value === null || typeof value === 'string'
    const IsTextList = (value: unknown): boolean => value === undefined || value === null || (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    for (const [name, entry] of Object.entries(section))
    {
        if (entry === null) continue
        if (!IsObject(entry))
        {
            problems.push(`The ${kind === 'data' ? 'data' : 'operation'} "${name}" must be an object, or null to remove it.`)
            continue
        }
        const fields = entry as Record<string, unknown>
        if (!IsText(fields.summary)) problems.push(`"${name}": summary must be text.`)
        if (!IsTextList(fields.rules)) problems.push(`"${name}": rules must be a list of text.`)
        if (kind === 'data')
        {
            for (const field of Object.keys(fields)) if (!DataFields.includes(field)) problems.push(`"${name}": "${field}" is not a field of data; use ${DataFields.map((key) => `"${key}"`).join(', ')}.`)
            if (!IsText(fields.layer)) problems.push(`"${name}": layer must be a layer name.`)
            if (!IsTextList(fields.files)) problems.push(`"${name}": files must be a list of text.`)
            continue
        }
        for (const field of Object.keys(fields)) if (!OperationFields.includes(field)) problems.push(`"${name}": "${field}" is not a field of an operation; use ${OperationFields.map((key) => `"${key}"`).join(', ')}.`)
        for (const key of ['files', 'reads', 'writes']) if (!IsTextList(fields[key])) problems.push(`"${name}": ${key} must be a list of text.`)
        const steps = fields.steps
        if (steps === undefined || steps === null) continue
        if (!Array.isArray(steps))
        {
            problems.push(`"${name}": steps must be a list of {"text", "files"}.`)
            continue
        }
        for (const step of steps)
            if (!IsObject(step) || typeof step.text !== 'string' || !IsTextList(step.files) || step.files === null) problems.push(`"${name}": each step needs "text" and an optional list of "files".`)
    }
    return problems
}

function ShapeProblems(patch: IArchitecturePatch): string[]
{
    if (!IsObject(patch)) return ['The change must be a JSON object: {"files": {...}, "folders": {...}}.']
    const problems: string[] = []

    if (patch.layers !== undefined && (!Array.isArray(patch.layers) || patch.layers.some((layer) => typeof layer !== 'string')))
        problems.push('"layers" must be a list of layer names.')

    for (const key of Object.keys(patch)) if (!PatchKeys.includes(key)) problems.push(`"${key}" is not a key of a change; use ${PatchKeys.map((name) => `"${name}"`).join(', ')}.`)

    if (patch.subsystems !== undefined)
    {
        if (!IsObject(patch.subsystems)) problems.push('"subsystems" must be an object keyed by subsystem name.')
        else for (const [name, change] of Object.entries(patch.subsystems))
        {
            if (change === null) continue
            if (!IsObject(change))
            {
                problems.push(`The subsystem "${name}" must be an object with a summary and folders.`)
                continue
            }
            if (change.summary !== undefined && change.summary !== null && typeof change.summary !== 'string') problems.push(`The subsystem "${name}": summary must be text.`)
            const folders = change.folders
            if (folders !== undefined && folders !== null && (!Array.isArray(folders) || folders.some((folder) => typeof folder !== 'string'))) problems.push(`The subsystem "${name}": folders must be a list of folder paths.`)
        }
    }

    if (patch.systems !== undefined)
    {
        if (!IsObject(patch.systems)) problems.push('"systems" must be an object keyed by system name.')
        else for (const [name, change] of Object.entries(patch.systems))
        {
            if (change === null) continue
            if (!IsObject(change))
            {
                problems.push(`The system "${name}" must be an object with a summary and subsystems.`)
                continue
            }
            if (change.summary !== undefined && change.summary !== null && typeof change.summary !== 'string') problems.push(`The system "${name}": summary must be text.`)
            const subsystems = change.subsystems
            if (subsystems !== undefined && subsystems !== null && (!Array.isArray(subsystems) || subsystems.some((item) => typeof item !== 'string'))) problems.push(`The system "${name}": subsystems must be a list of subsystem names.`)
        }
    }

    if (patch.files !== undefined)
    {
        if (!IsObject(patch.files)) problems.push('"files" must be an object keyed by file path.')
        else for (const [path, change] of Object.entries(patch.files))
        {
            if (!IsObject(change))
            {
                problems.push(`The entry for "${path}" must be an object.`)
                continue
            }
            for (const field of Object.keys(change)) if (!FileFields.includes(field)) problems.push(`"${path}": "${field}" is not a field of a file entry; use ${FileFields.map((name) => `"${name}"`).join(', ')}.`)
            for (const field of ['layer', 'summary'] as const)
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
            if (!IsObject(change))
            {
                problems.push(`The folder "${path}" must be an object with an optional summary.`)
                continue
            }
            if (change.summary !== undefined && change.summary !== null && typeof change.summary !== 'string') problems.push(`"${path}": summary must be text.`)
        }
    }

    const { operations, data } = patch as IArchitecturePatch
    problems.push(...DesignShapeProblems(operations, 'operations'), ...DesignShapeProblems(data, 'data'))

    if (patch.renames !== undefined && (!Array.isArray(patch.renames) || patch.renames.some((rename) => !IsObject(rename) || typeof rename.from !== 'string' || typeof rename.to !== 'string')))
        problems.push('"renames" must be a list of {"from", "to"} paths.')

    if (patch.forget !== undefined && (!Array.isArray(patch.forget) || patch.forget.some((path) => typeof path !== 'string')))
        problems.push('"forget" must be a list of paths.')

    return problems
}

function RenameInOperation(operation: Record<string, unknown>, from: string, to: string): void
{
    const Swap = (list: unknown): unknown => Array.isArray(list) ? list.map((item) => (item === from ? to : item)) : list
    if (operation.files !== undefined) operation.files = Swap(operation.files)
    if (Array.isArray(operation.steps))
        operation.steps = operation.steps.map((step) => (IsObject(step) && step.files !== undefined ? { ...step, files: Swap(step.files) } : step))
}

function ApplyDesign(change: IArchitecturePatch, operations: Record<string, Record<string, unknown>>, data: Record<string, Record<string, unknown>>, layers: readonly string[], exists: ReadonlySet<string>, problems: string[]): void
{
    if (change.operations === undefined && change.data === undefined) return
    const removedData = new Set<string>()
    const touched = new Set<string>()

    const RulesOf = (name: string, value: string[], into: Record<string, unknown>): void =>
    {
        const rules = value.map((rule) => rule.trim())
        if (rules.some((rule) => rule === '' || rule.length > MaxSummary)) problems.push(`"${name}": each rule needs 1 to ${MaxSummary} characters.`)
        else if (rules.length === 0) delete into.rules
        else into.rules = rules
    }
    const SummaryOf = (name: string, value: string | null, into: Record<string, unknown>): void =>
    {
        if (value === null || value.trim() === '') delete into.summary
        else if (value.length > MaxSummary) problems.push(`"${name}": summary is over ${MaxSummary} characters.`)
        else into.summary = value.trim()
    }

    for (const [rawName, entry] of Object.entries(change.data ?? {}))
    {
        const name = rawName.trim()
        if (name === '')
        {
            problems.push('A data entry needs a non-empty name.')
            continue
        }
        if (entry === null)
        {
            if (name in data) removedData.add(name)
            else problems.push(`Cannot remove the data "${name}": it is not declared.`)
            delete data[name]
            continue
        }
        const datum = data[name] ?? {}
        if (entry.summary !== undefined) SummaryOf(name, entry.summary, datum)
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
        if (entry.rules !== undefined)
        {
            if (entry.rules === null) delete datum.rules
            else RulesOf(name, entry.rules, datum)
        }
        data[name] = datum
    }

    for (const [rawName, entry] of Object.entries(change.operations ?? {}))
    {
        const name = rawName.trim()
        if (name === '')
        {
            problems.push('An operation needs a non-empty name.')
            continue
        }
        if (entry === null)
        {
            if (!(name in operations)) problems.push(`Cannot remove the operation "${name}": it is not declared.`)
            delete operations[name]
            continue
        }
        touched.add(name)
        const operation = operations[name] ?? {}
        if (entry.summary !== undefined) SummaryOf(name, entry.summary, operation)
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
                    if (text === '' || text.length > MaxSummary)
                    {
                        problems.push(`The operation "${name}": each step needs text of 1 to ${MaxSummary} characters.`)
                        continue
                    }
                    const stepFiles = [...new Set(step.files ?? [])]
                    for (const path of stepFiles) if (!exists.has(path)) problems.push(`The operation "${name}": step "${text.slice(0, 40)}" names "${path}", which is not a file in the repository.`)
                    steps.push({ text, files: stepFiles })
                }
                operation.steps = steps
            }
        }
        if (entry.rules !== undefined)
        {
            if (entry.rules === null) delete operation.rules
            else RulesOf(name, entry.rules, operation)
        }
        operations[name] = operation
    }

    // A data entry an operation still reads or writes cannot go; and an operation this change touched may only name declared data.
    for (const [name, operation] of Object.entries(operations))
    {
        for (const key of ['reads', 'writes'] as const)
        {
            for (const item of Array.isArray(operation[key]) ? operation[key] as unknown[] : [])
            {
                if (typeof item !== 'string' || item in data) continue
                if (removedData.has(item)) problems.push(`Cannot remove the data "${item}": the operation "${name}" still ${key === 'reads' ? 'reads' : 'writes'} it.`)
                else if (touched.has(name)) problems.push(`The operation "${name}" ${key === 'reads' ? 'reads' : 'writes'} "${item}", which is not declared data.`)
            }
        }
    }
}

export async function ApplyArchitectureUpdateAsync(root: string, known: readonly string[], patch: IArchitecturePatch): Promise<string[]>
{
    // First we check the change's shape, so a wrongly typed field can never reach the file.
    const shape = ShapeProblems(patch)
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
    // Retired keys are dropped when the file is next written.
    const { layers: oldLayers, subsystems: oldSubsystems, systems: oldSystems, files: oldFiles, folders: oldFolders, operations: oldOperations, data: oldData, ...rest } = raw
    const others = Object.fromEntries(Object.entries(rest).filter(([key]) => !RetiredKeys.includes(key)))
    let layers = Array.isArray(oldLayers) ? oldLayers.filter((layer): layer is string => typeof layer === 'string') : []
    const subsystems: Record<string, Record<string, unknown>> = {}
    if (IsObject(oldSubsystems))
    {
        for (const [name, entry] of Object.entries(oldSubsystems)) if (IsObject(entry)) subsystems[name] =
        {
            ...entry
        }
    }
    const systems: Record<string, Record<string, unknown>> = {}
    if (IsObject(oldSystems))
    {
        for (const [name, entry] of Object.entries(oldSystems)) if (IsObject(entry)) systems[name] =
        {
            ...entry
        }
    }
    const files: Record<string, Record<string, unknown>> = {}
    if (typeof oldFiles === 'object' && oldFiles !== null && !Array.isArray(oldFiles))
    {
        for (const [path, entry] of Object.entries(oldFiles))
        {
            if (!IsObject(entry)) continue
            files[path] = Object.fromEntries(Object.entries(entry).filter(([key]) => !RetiredFileFields.includes(key)))
        }
    }

    const folders: Record<string, Record<string, unknown>> = {}
    if (typeof oldFolders === 'object' && oldFolders !== null && !Array.isArray(oldFolders))
    {
        for (const [path, entry] of Object.entries(oldFolders)) if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) folders[path] =
        {
            ...entry
        }
    }

    const operations: Record<string, Record<string, unknown>> = {}
    if (IsObject(oldOperations))
        for (const [name, entry] of Object.entries(oldOperations)) if (IsObject(entry)) operations[name] = Object.fromEntries(Object.entries(entry).filter(([key]) => !RetiredOperationFields.includes(key)))
    const data: Record<string, Record<string, unknown>> = {}
    if (IsObject(oldData)) for (const [name, entry] of Object.entries(oldData)) if (IsObject(entry)) data[name] =
    {
        ...entry
    }

    // Then we apply the change in memory, collecting every problem rather than stopping at the first.
    const exists = new Set(known)
    const knownFolders = FoldersOf(known)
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
            for (const operation of Object.values(operations)) RenameInOperation(operation, from, to)
            for (const datum of Object.values(data)) RenameInOperation(datum, from, to)
        }
    }

    for (const path of patch.forget ?? [])
    {
        if (exists.has(path) || knownFolders.has(path)) problems.push(`Cannot forget "${path}": it is still in the repository.`)
        else
        {
            delete files[path]
            delete folders[path]
        }
    }

    if (patch.layers !== undefined)
    {
        const wanted = patch.layers.map((layer) => (typeof layer === 'string' ? layer.trim() : ''))
        if (wanted.some((layer) => layer === '') || new Set(wanted).size !== wanted.length) problems.push('"layers" must be unique, non-empty names.')
        else layers = wanted
    }

    // A subsystem is a name, an optional summary, and the folders it owns. A folder may be listed once.
    for (const [rawName, change] of Object.entries(patch.subsystems ?? {}))
    {
        const name = typeof rawName === 'string' ? rawName.trim() : ''
        if (name === '')
        {
            problems.push('A subsystem needs a non-empty name.')
            continue
        }
        if (change === null)
        {
            delete subsystems[name]
            continue
        }
        const entry = subsystems[name] ?? {}
        if (change.summary !== undefined)
        {
            if (change.summary === null || change.summary.trim() === '') delete entry.summary
            else if (change.summary.length > MaxSummary) problems.push(`The subsystem "${name}": summary is over ${MaxSummary} characters.`)
            else entry.summary = change.summary.trim()
        }
        if (change.folders !== undefined)
        {
            const wanted = (change.folders ?? []).map((folder) => CleanPath(folder))
            if (wanted.some((folder) => folder === '')) problems.push(`The subsystem "${name}": a folder must be a path.`)
            for (const folder of wanted) if (folder !== '' && !knownFolders.has(folder)) problems.push(`The subsystem "${name}": "${folder}" is not a folder in the repository.`)
            entry.folders = [...new Set(wanted.filter((folder) => folder !== ''))]
        }
        subsystems[name] = entry
    }
    // Every subsystem owns at least one folder, and no folder is owned by two.
    const owners = new Map<string, string>()
    for (const [name, entry] of Object.entries(subsystems))
    {
        const list = Array.isArray(entry.folders) ? entry.folders.filter((folder): folder is string => typeof folder === 'string') : []
        if (list.length === 0) problems.push(`The subsystem "${name}" has no folders; list the folders it owns, or remove it.`)
        for (const folder of list)
        {
            const other = owners.get(folder)
            if (other !== undefined && other !== name) problems.push(`The folder "${folder}" is listed by both "${other}" and "${name}"; a folder belongs to one subsystem.`)
            owners.set(folder, name)
        }
    }

    // A system is a name, an optional summary, and the subsystems it groups. A subsystem belongs to one system.
    for (const [rawName, change] of Object.entries(patch.systems ?? {}))
    {
        const name = typeof rawName === 'string' ? rawName.trim() : ''
        if (name === '')
        {
            problems.push('A system needs a non-empty name.')
            continue
        }
        if (change === null)
        {
            delete systems[name]
            continue
        }
        const entry = systems[name] ?? {}
        if (change.summary !== undefined)
        {
            if (change.summary === null || change.summary.trim() === '') delete entry.summary
            else if (change.summary.length > MaxSummary) problems.push(`The system "${name}": summary is over ${MaxSummary} characters.`)
            else entry.summary = change.summary.trim()
        }
        if (change.subsystems !== undefined) entry.subsystems = (change.subsystems ?? []).map((sub) => sub.trim()).filter((sub) => sub !== '')
        systems[name] = entry
    }
    // Every named subsystem is declared, none is grouped twice, and a system holds at least one.
    const grouped = new Map<string, string>()
    for (const [name, entry] of Object.entries(systems))
    {
        const list = Array.isArray(entry.subsystems) ? entry.subsystems.filter((sub): sub is string => typeof sub === 'string') : []
        const kept: string[] = []
        for (const sub of list)
        {
            if (subsystems[sub] === undefined)
            {
                problems.push(`The system "${name}" groups "${sub}", which is not a declared subsystem.`)
                continue
            }
            const other = grouped.get(sub)
            if (other !== undefined && other !== name)
            {
                problems.push(`The subsystem "${sub}" is in both "${other}" and "${name}"; a subsystem belongs to one system.`)
                continue
            }
            grouped.set(sub, name)
            kept.push(sub)
        }
        if (kept.length === 0) problems.push(`The system "${name}" holds no subsystems; list the subsystems it groups, or remove it.`)
        entry.subsystems = kept
    }

    for (const [path, change] of Object.entries(patch.files ?? {}))
    {
        if (!exists.has(path))
        {
            problems.push(`"${path}" is not a file in the repository.`)
            continue
        }
        const entry = files[path] ?? {}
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
                if (key === '' || key.length > MaxNoteKey)
                {
                    problems.push(`"${path}": a note needs a name of 1 to ${MaxNoteKey} characters.`)
                    continue
                }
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
    for (const [path, change] of Object.entries(patch.folders ?? {}))
    {
        if (!knownFolders.has(path))
        {
            problems.push(`"${path}" is not a folder in the repository.`)
            continue
        }
        const summary = change?.summary
        if (summary === undefined) continue
        if (summary === null || summary.trim() === '') delete folders[path]
        else if (summary.length > MaxSummary) problems.push(`"${path}": summary is over ${MaxSummary} characters.`)
        else folders[path] =
        {
            ...folders[path], summary: summary.trim()
        }
    }
    ApplyDesign(patch, operations, data, layers, exists, problems)
    if (problems.length > 0) throw new Error(problems.join('\n'))

    // Finally we write it whole, so a reader never sees half of it.
    await JsonStore.WriteAsync(root, ArchitecturePath, Serialize(layers, subsystems, systems, files, folders, operations, data, others))
    return notes
}
