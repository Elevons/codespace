import { MarkShapes, MaxConcept, MaxLinks, MaxMarkId, MaxMarks, MaxMeans, type IConcepts, type ILink, type IMark, type IMarkAnchor, type MarkShape } from '../../../public/data/marks.ts'

const MarkId = /^[A-Za-z0-9_-]+$/

const MarkColor = /^#[0-9a-fA-F]{6}$/

const MaxFilePath = 1000

export interface INormalisedMarks
{
    marks: IMark[]
    links: ILink[]
    unknown: string[]
}

// What the anchors of a list of marks are checked against. A null set skips that kind of check.
export interface IMarkScope
{
    steps: number
    dataNames: ReadonlySet<string> | null
    fileNames: ReadonlySet<string> | null
    liveSteps?: ReadonlySet<number>
}

export function ClipText(value: unknown, max: number): string
{
    return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function AsObject(value: unknown, what: string): Record<string, unknown>
{
    if (typeof value !== 'object' || value === null || Array.isArray(value))
    {
        throw new Error(`${what} must be an object.`)
    }
    return value as Record<string, unknown>
}

function ParseAnchor(value: unknown, id: string): IMarkAnchor
{
    const raw = AsObject(value, `The "at" of the mark "${id}"`)
    const given = [raw.step !== undefined, raw.file !== undefined, raw.datum !== undefined].filter((present) => present).length
    if (given !== 1)
    {
        throw new Error(`The mark "${id}" must anchor with exactly one of at.step, at.file, or at.datum.`)
    }
    if (raw.step !== undefined)
    {
        if (typeof raw.step !== 'number' || !Number.isInteger(raw.step) || raw.step < 0)
        {
            throw new Error(`The at.step of the mark "${id}" must be a whole number from 0.`)
        }
        return { step: raw.step }
    }
    if (raw.file !== undefined)
    {
        const file = ClipText(raw.file, MaxFilePath)
        if (file === '')
        {
            throw new Error(`The at.file of the mark "${id}" must name a file.`)
        }
        return { file }
    }
    const datum = ClipText(raw.datum, MaxMeans)
    if (datum === '')
    {
        throw new Error(`The at.datum of the mark "${id}" must name a data entry.`)
    }
    return { datum }
}

function ParseMark(item: unknown, seen: Set<string>): IMark
{
    const raw = AsObject(item, 'A mark')
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (id === '' || id.length > MaxMarkId || !MarkId.test(id))
    {
        throw new Error(`A mark needs an id of 1 to ${MaxMarkId} letters, digits, "_" or "-".`)
    }
    if (seen.has(id))
    {
        throw new Error(`The mark id "${id}" is used twice.`)
    }
    seen.add(id)
    if (typeof raw.shape !== 'string' || !(MarkShapes as readonly string[]).includes(raw.shape))
    {
        throw new Error(`The mark "${id}" needs a shape: ${MarkShapes.join(', ')}.`)
    }
    const means = ClipText(raw.means, MaxMeans)
    if (means === '')
    {
        throw new Error(`The mark "${id}" needs "means", the sentence drawn beside it.`)
    }
    const mark: IMark = { id, shape: raw.shape as MarkShape, means, at: ParseAnchor(raw.at, id) }
    if (raw.color !== undefined && raw.color !== null)
    {
        if (typeof raw.color !== 'string' || !MarkColor.test(raw.color.trim()))
        {
            throw new Error(`The color of the mark "${id}" must look like #rrggbb.`)
        }
        mark.color = raw.color.trim().toLowerCase()
    }
    return mark
}

function ParseLink(item: unknown, ids: ReadonlySet<string>): ILink
{
    const raw = AsObject(item, 'A link')
    const from = typeof raw.from === 'string' ? raw.from.trim() : ''
    const to = typeof raw.to === 'string' ? raw.to.trim() : ''
    for (const end of [from, to])
    {
        if (!ids.has(end))
        {
            throw new Error(`A link joins the mark "${end}", which is not in the list of marks.`)
        }
    }
    if (from === to)
    {
        throw new Error(`A link cannot join the mark "${from}" to itself.`)
    }
    const means = ClipText(raw.means, MaxMeans)
    if (means === '')
    {
        throw new Error(`The link from "${from}" to "${to}" needs "means", the sentence drawn beside it.`)
    }
    return { from, to, means }
}

function ParseList(value: unknown, what: string, max: number): unknown[]
{
    if (value === undefined || value === null)
    {
        return []
    }
    if (!Array.isArray(value))
    {
        throw new Error(`The ${what} must be a list.`)
    }
    if (value.length > max)
    {
        throw new Error(`At most ${max} ${what} are allowed.`)
    }
    return value
}

// Shape errors throw. An anchor that points nowhere is dropped and listed in unknown, along with the links that touch it.
// A null set in the scope skips that kind of check. liveSteps names the step indexes that survived, so a step whose file was dropped is unknown too.
export function NormaliseMarks(marksInput: unknown, linksInput: unknown, scope: IMarkScope): INormalisedMarks
{
    const seen = new Set<string>()
    const parsed = ParseList(marksInput, 'marks', MaxMarks).map((item) => ParseMark(item, seen))
    const parsedLinks = ParseList(linksInput, 'links', MaxLinks).map((item) => ParseLink(item, seen))

    const unknown: string[] = []
    const kept = new Set<string>()
    const marks: IMark[] = []
    for (const mark of parsed)
    {
        const at = mark.at
        if ('step' in at && (at.step >= scope.steps || (scope.liveSteps !== undefined && !scope.liveSteps.has(at.step))))
        {
            unknown.push(`step:${at.step}`)
        }
        else if ('file' in at && scope.fileNames !== null && !scope.fileNames.has(at.file))
        {
            unknown.push(`file:${at.file}`)
        }
        else if ('datum' in at && scope.dataNames !== null && !scope.dataNames.has(at.datum))
        {
            unknown.push(`datum:${at.datum}`)
        }
        else
        {
            marks.push(mark)
            kept.add(mark.id)
        }
    }
    const links = parsedLinks.filter((link) => kept.has(link.from) && kept.has(link.to))
    return { marks, links, unknown }
}

// Names what each shape stands for, one concept per shape, so the same shape teaches the same idea in
// every mark. A concept for a shape no kept mark wears is left out; an unknown shape or an empty concept throws.
export function NormaliseConcepts(conceptsInput: unknown, marks: ReadonlyArray<IMark>): IConcepts
{
    const kept: IConcepts = {}
    if (conceptsInput === undefined || conceptsInput === null)
    {
        return kept
    }
    const raw = AsObject(conceptsInput, 'The "concepts"')
    const used = new Set(marks.map((mark) => mark.shape))
    for (const [shape, value] of Object.entries(raw))
    {
        if (!(MarkShapes as readonly string[]).includes(shape))
        {
            throw new Error(`Concepts name a shape: ${MarkShapes.join(', ')}.`)
        }
        const text = ClipText(value, MaxConcept)
        if (text === '')
        {
            throw new Error(`The concept for the shape "${shape}" must be a short text.`)
        }
        if (used.has(shape as MarkShape))
        {
            kept[shape as MarkShape] = text
        }
    }
    return kept
}
