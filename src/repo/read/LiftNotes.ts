import ts from 'typescript'
import { TS_JS_FILE } from '../../../public/core/symbols.ts'
import { Architecture, type IArchitecture } from '../describe/Architecture.ts'
import { MaxSummary, type IArchitecturePatch } from '../describe/ArchitectureWrite.ts'
import { JsonStore } from '../JsonStore.ts'
import { Ledger } from '../describe/Ledger.ts'
import type { Repo } from './Repo.ts'

interface ILifted
{
    text: string
    notes: Record<string, string>
    stepped: string[]
    count: number
}

interface ILiftReport
{
    files: number
    comments: number
    notes: number
    cut: string[]
    written: boolean
}

interface INoteState
{
    seen: Set<number>
    cuts: Array<{ start: number, end: number }>
    notes: Record<string, string>
    steps: Map<string, string[]>
}

function NameOf(node: ts.Node): string | null
{
    if (ts.isConstructorDeclaration(node))
    {
        return 'constructor'
    }
    if (ts.isVariableStatement(node))
    {
        const first = node.declarationList.declarations[0]
        return first !== undefined && ts.isIdentifier(first.name) ? first.name.text : null
    }
    const named = ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node) ||
        ts.isMethodDeclaration(node) || ts.isMethodSignature(node) || ts.isPropertyDeclaration(node) ||
        ts.isPropertySignature(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) ||
        ts.isEnumMember(node) || ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)
    if (!named)
    {
        return null
    }
    const name = (node as ts.NamedDeclaration).name
    if (name === undefined)
    {
        return null
    }
    if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
    {
        return name.text
    }
    return null
}

function CleanDoc(raw: string): string
{
    const lines = raw.replace(/^\/\*\*+/, '').replace(/\*+\/$/, '').split('\n').map((line) => line.replace(/^\s*\*+ ?/, '').trimEnd())
    const prose: string[] = []
    const tags: string[] = []
    let inTags = false
    for (const line of lines)
    {
        const tag = /^@(\w+)\s*(.*)$/.exec(line.trim())
        if (tag !== null)
        {
            inTags = true
            const [, name, rest] = tag
            if (name === 'param')
            {
                tags.push(rest!.replace(/^\{[^}]*\}\s*/, '').replace(/^(\[?[\w$.]+\]?)\s*-?\s*/, '$1: '))
            }
            else if (name === 'returns' || name === 'return')
            {
                tags.push('Returns ' + rest!.replace(/^\{[^}]*\}\s*/, ''))
            }
            else
            {
                tags.push('@' + name + (rest ? ' ' + rest : ''))
            }
            continue
        }
        if (inTags && tags.length > 0 && line.trim() !== '')
        {
            tags[tags.length - 1] += ' ' + line.trim()
        }
        else if (!inTags)
        {
            prose.push(line.trim())
        }
    }
    const text = prose.join('\n').replace(/\n{3,}/g, '\n\n').trim().replace(/(?<!\n)\n(?!\n)/g, ' ')
    return [text, ...tags].filter((part) => part !== '').join('\n')
}

function CleanSteps(lines: string[]): string
{
    return lines.map((line) => line.replace(/^\/\/>\s?/, '').trim()).filter((line) => line !== '').join(' ')
}

function StepOf(steps: Map<string, string[]>, key: string, prose: string): void
{
    if (prose === '')
    {
        return
    }
    const list = steps.get(key) ?? []
    list.push(prose)
    steps.set(key, list)
}

function NoteOf(notes: Record<string, string>, key: string, prose: string): void
{
    if (prose === '')
    {
        return
    }
    notes[key] = notes[key] === undefined ? prose : notes[key] + '\n\n' + prose
}

// The comments in front of one position, taken in order. A run of `//>` lines is one step of the
// declaration they sit in; a JSDoc comment is the note of the declaration it sits on.
function TakeComments(text: string, state: INoteState, position: number, owner: string | null, enclosing: string): void
{
    const ranges = ts.getLeadingCommentRanges(text, position) ?? []
    let run: string[] = []
    const flush = (): void =>
    {
        if (run.length > 0)
        {
            StepOf(state.steps, enclosing, CleanSteps(run))
            run = []
        }
    }
    for (const [at, range] of ranges.entries())
    {
        if (state.seen.has(range.pos))
        {
            continue
        }
        state.seen.add(range.pos)
        const raw = text.slice(range.pos, range.end)
        if (raw.startsWith('//>'))
        {
            run.push(raw)
            state.cuts.push({ start: range.pos, end: range.end })
            // A run ends at a comment of another kind or a blank line.
            const next = ranges[at + 1]
            if (next === undefined || text.slice(next.pos, next.end).startsWith('//>') === false || /\n\s*\n/.test(text.slice(range.end, next.pos)))
            {
                flush()
            }
            continue
        }
        flush()
        if (raw.startsWith('/**') === false || raw === '/**/' || raw.startsWith('/***'))
        {
            continue
        }
        state.cuts.push({ start: range.pos, end: range.end })
        const prose = CleanDoc(raw)
        // The last JSDoc before a declaration is its note; any other is a step of where it sits.
        const last = ranges.slice(at + 1).every((later) => text.slice(later.pos, later.end).startsWith('/**') === false)
        if (owner !== null && last)
        {
            NoteOf(state.notes, owner, prose)
        }
        else if (enclosing === '#file')
        {
            NoteOf(state.notes, '#file', prose)
        }
        else
        {
            StepOf(state.steps, enclosing, prose)
        }
    }
    flush()
}

// The deepest named declaration starting where a node starts, which the comments in front of it describe.
function OwnerAt(source: ts.SourceFile, node: ts.Node): ts.Node | null
{
    let at: ts.Node | undefined = node
    while (at !== undefined)
    {
        if (NameOf(at) !== null)
        {
            return at
        }
        const first: ts.Node | undefined = at.getChildren(source)[0]
        if (first === undefined || first.pos !== node.pos)
        {
            return null
        }
        at = first
    }
    return null
}

// Whether a declaration is the first of a variable statement, which already gave the scope its name.
function NamedByStatement(node: ts.Node): boolean
{
    return ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent) && ts.isVariableStatement(node.parent.parent) &&
        node.parent.declarations[0] === node
}

function Visit(source: ts.SourceFile, text: string, node: ts.Node, scope: string[], state: INoteState): void
{
    const here = scope.length === 0 ? '#file' : scope.join('.')
    for (const child of node.getChildren(source))
    {
        const owner = OwnerAt(source, child)
        TakeComments(text, state, child.pos, owner === null ? null : [...scope, NameOf(owner)!].join('.'), here)
        const name = NameOf(child)
        Visit(source, text, child, name !== null && NamedByStatement(child) === false ? [...scope, name] : scope, state)
    }
}

function NumberSteps(steps: Map<string, string[]>, notes: Record<string, string>): void
{
    // Each function's steps are numbered in the order they come.
    for (const [key, list] of steps)
    {
        for (const [index, prose] of list.entries())
        {
            notes[`${key}:${index + 1}`] = prose
        }
    }
}

function CutComments(text: string, cuts: Array<{ start: number, end: number }>): string
{
    // The comments are cut out, last first, with the line each stood on when nothing else was on it.
    cuts.sort((first, second) => second.start - first.start)
    let result = text
    for (const { start, end } of cuts)
    {
        const lineStart = result.lastIndexOf('\n', start - 1) + 1
        let lineEnd = result.indexOf('\n', end)
        if (lineEnd === -1)
        {
            lineEnd = result.length
        }
        const before = result.slice(lineStart, start)
        const after = result.slice(end, lineEnd)
        if (before.trim() === '' && after.trim() === '')
        {
            result = result.slice(0, lineStart) + result.slice(Math.min(result.length, lineEnd + 1))
        }
        else
        {
            result = result.slice(0, start) + result.slice(end).replace(/^[ \t]+/, after.trim() === '' ? '' : ' ')
        }
    }
    return result
}

export function LiftNotes(path: string, text: string): ILifted
{
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : undefined)
    const state: INoteState = { seen: new Set(), cuts: [], notes: {}, steps: new Map() }
    Visit(source, text, source, [], state)
    NumberSteps(state.steps, state.notes)
    return { text: CutComments(text, state.cuts), notes: state.notes, stepped: [...state.steps.keys()], count: state.cuts.length }
}

async function LiftOneFileAsync(repo: Repo, path: string, architecture: IArchitecture, report: ILiftReport, patch: IArchitecturePatch, rewritten: Map<string, string>): Promise<void>
{
    if (!TS_JS_FILE.test(path) || path.endsWith('.d.ts'))
    {
        return
    }
    const text = await repo.ReadFileAsync(path)
    if (!text.includes('/**') && !text.includes('//>'))
    {
        return
    }
    const lifted = LiftNotes(path, text)
    if (lifted.count === 0)
    {
        return
    }
    // The notes kept before, less the steps of each function whose steps were lifted again.
    const kept = { ...(architecture.files[path]?.notes ?? {}) }
    for (const key of Object.keys(kept))
    {
        if (lifted.stepped.some((name) => key.startsWith(name + ':')))
        {
            delete kept[key]
        }
    }
    const merged: Record<string, string> = { ...kept }
    for (const [key, note] of Object.entries(lifted.notes))
    {
        if (note.length > MaxSummary)
        {
            report.cut.push(`${path}: ${key}`)
        }
        merged[key] = note.length > MaxSummary ? note.slice(0, MaxSummary - 1) + '…' : note
    }
    patch.files![path] = { notes: merged, replaceNotes: true }
    rewritten.set(path, lifted.text)
    report.files++
    report.comments += lifted.count
    report.notes += Object.keys(lifted.notes).length
}

export async function LiftNotesAsync(repo: Repo, dryRun: boolean): Promise<ILiftReport>
{
    const files = await repo.ListFilesAsync()
    const architecture = await Architecture.ReadAsync(repo.Root, files)
    const record = await Ledger.ReadAsync(repo.Root)
    const report: ILiftReport = { files: 0, comments: 0, notes: 0, cut: [], written: false }
    const patch: IArchitecturePatch = { files: {} }
    const rewritten = new Map<string, string>()

    for (const path of files)
    {
        await LiftOneFileAsync(repo, path, architecture, report, patch, rewritten)
    }
    if (dryRun || rewritten.size === 0)
    {
        return report
    }

    // The files whose description matched their text before, to stamp again once the comments are out.
    const current = new Set(Object.keys(architecture.files).filter((path) => record[path] !== undefined))
    const changed = new Set(await Ledger.ChangedAsync(repo, record, [...current]))

    // The notes are written first, so a refused note leaves every script as it was.
    await Architecture.UpdateAsync(repo.Root, files, patch)
    for (const [path, text] of rewritten)
    {
        await JsonStore.WriteTextAsync(repo.Root, path, text)
    }
    await Ledger.RecordAsync(repo, [...rewritten.keys()].filter((path) => current.has(path) && !changed.has(path)))
    report.written = true
    return report
}
