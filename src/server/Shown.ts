import { Architecture } from '../repo/describe/Architecture.ts'
import { BlockNames } from '../repo/read/BlockNames.ts'
import type { IFlowChecks } from '../repo/report/Flows.ts'
import { NormaliseConcepts, NormaliseMarks } from '../repo/report/Marks.ts'
import { MaxFileNote, MaxNote, MaxShown, MaxTitle } from '../repo/ShowLimits.ts'
import type { IShown, IShownFile } from '../../public/data/shown.ts'
import type { Workspace } from './Workspace.ts'

const MaxBlockChars = 200

export interface IShownAnswer
{
    shown: IShown
    unknown: string[]
}

// The block names of each file that a list asks a block of. A file that cannot be read has no entry, so its blocks are unknown.
export async function ReadBlockNamesAsync(workspace: Workspace, paths: Iterable<string>): Promise<Map<string, BlockNames>>
{
    const wanted = [...new Set(paths)]
    const found = new Map<string, BlockNames>()
    if (wanted.length === 0)
    {
        return found
    }
    const architecture = await Architecture.ReadAsync(workspace.repo.Root, await workspace.repo.ListFilesAsync())
    for (const path of wanted)
    {
        try
        {
            found.set(path, BlockNames.Of(path, await workspace.repo.ReadFileAsync(path), architecture.files[path]?.notes))
        }
        catch
        {
            continue
        }
    }
    return found
}

export async function ReadDataNamesAsync(workspace: Workspace): Promise<ReadonlySet<string>>
{
    return new Set(Object.keys((await Architecture.ReadAsync(workspace.repo.Root, await workspace.repo.ListFilesAsync())).data))
}

function BlockOf(item: unknown): string
{
    const block = typeof item === 'object' && item !== null ? (item as { block?: unknown }).block : undefined
    return typeof block === 'string' ? block.trim().slice(0, MaxBlockChars) : ''
}

// Reads what an agent asked to show. A path, block, or anchor that does not exist is left out and listed in unknown;
// a malformed mark or link throws. Step anchors count the files as asked, so a step whose file is left out is unknown too.
export async function ParseShownAsync(body: Record<string, unknown>, knownFiles: ReadonlySet<string>, workspace: Workspace): Promise<IShownAnswer>
{
    const asked = Array.isArray(body.files) ? body.files.slice(0, MaxShown) : []
    const blocked = asked.filter((item) => BlockOf(item) !== '').map((item) => (item as { path?: unknown }).path)
    const names = await ReadBlockNamesAsync(workspace, blocked.filter((path): path is string => typeof path === 'string' && knownFiles.has(path)))
    const files: IShownFile[] = []
    const unknown: string[] = []
    const stepOf = new Map<number, number>()
    asked.forEach((item, index) =>
    {
        const filePath = typeof item === 'string' ? item : (item as { path?: unknown })?.path
        const note = typeof item === 'object' && item !== null && typeof (item as { note?: unknown }).note === 'string' ? (item as { note: string }).note : ''
        if (typeof filePath !== 'string')
        {
            return
        }
        if (!knownFiles.has(filePath))
        {
            unknown.push(filePath)
            return
        }
        const entry: IShownFile = { path: filePath, note: note.slice(0, MaxFileNote) }
        const block = BlockOf(item)
        if (block !== '')
        {
            if (names.get(filePath)?.Has(block) === true)
            {
                entry.block = block
            }
            else
            {
                unknown.push(`${filePath}#${block}`)
            }
        }
        stepOf.set(index, files.length)
        files.push(entry)
    })
    if (files.length === 0)
    {
        throw new Error('None of those paths are files in the repository.')
    }

    const drawn = NormaliseMarks(body.marks, body.links, {
        steps: asked.length,
        dataNames: await ReadDataNamesAsync(workspace),
        fileNames: knownFiles,
        liveSteps: new Set(stepOf.keys()),
    })
    unknown.push(...drawn.unknown)
    const shown: IShown = {
        files, trace: body.trace === true,
        title: typeof body.title === 'string' ? body.title.slice(0, MaxTitle) : '',
        note: typeof body.note === 'string' ? body.note.slice(0, MaxNote) : '',
    }
    if (drawn.marks.length > 0)
    {
        shown.marks = drawn.marks.map((mark) => 'step' in mark.at ? { ...mark, at: { step: stepOf.get(mark.at.step)! } } : mark)
        shown.links = drawn.links
        const concepts = NormaliseConcepts(body.concepts, drawn.marks)
        if (Object.keys(concepts).length > 0)
        {
            shown.concepts = concepts
        }
    }
    return { shown, unknown }
}

// Reads a request to explain an idea with marks and links alone, without a route of files.
// A mark anchored to a file or data entry that does not exist is left out and listed in unknown; a malformed mark or link throws.
export async function ParseExplainAsync(body: Record<string, unknown>, knownFiles: ReadonlySet<string>, workspace: Workspace): Promise<IShownAnswer>
{
    const drawn = NormaliseMarks(body.marks, body.links, { steps: 0, dataNames: await ReadDataNamesAsync(workspace), fileNames: knownFiles })
    if (drawn.marks.length === 0)
    {
        throw new Error(drawn.unknown.length > 0
            ? `None of those anchors exist in the repository: ${drawn.unknown.join(', ')}.`
            : 'Give at least one mark on a file or a data entry of the repository.')
    }
    const shown: IShown = {
        files: [], trace: false,
        title: typeof body.title === 'string' ? body.title.slice(0, MaxTitle) : '',
        note: typeof body.note === 'string' ? body.note.slice(0, MaxNote) : '',
        marks: drawn.marks, links: drawn.links,
    }
    const concepts = NormaliseConcepts(body.concepts, drawn.marks)
    if (Object.keys(concepts).length > 0)
    {
        shown.concepts = concepts
    }
    return { shown, unknown: drawn.unknown }
}

// What a flow save checks beyond its file paths: the blocks its steps name, and the data entries and files its marks anchor to.
export async function ReadFlowChecksAsync(flow: unknown, workspace: Workspace, knownFiles: ReadonlySet<string>): Promise<IFlowChecks>
{
    const steps = typeof flow === 'object' && flow !== null && Array.isArray((flow as { files?: unknown }).files) ? (flow as { files: unknown[] }).files : []
    const paths = steps.filter((step) => BlockOf(step) !== '').map((step) => (step as { path?: unknown }).path)
    return {
        blocks: await ReadBlockNamesAsync(workspace, paths.filter((path): path is string => typeof path === 'string')),
        data: await ReadDataNamesAsync(workspace),
        files: knownFiles,
    }
}
