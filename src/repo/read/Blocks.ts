import ts from 'typescript'
import { TS_JS_FILE } from '../../../public/core/symbols.ts'
import { ShortSummary, type IBlockInfo, type BlockKind, type IBlocksReport } from '../../../public/core/blocks.ts'

const MaxRefs = 8

const MaxCommentSummary = 200

const GenericName = /^\d+ (constants|types)$/

export class Blocks
{
    public static Read(path: string, text: string, resolve: (specifier: string) => string | null = () => null, notes: Record<string, string> = {}): IBlocksReport
    {
        const blocks = TS_JS_FILE.test(path) ? ScriptBlocks(text, path, resolve) : CSharpFile.test(path) ? CSharpBlocks(text, path) : LineBlocks(text, path)
        AddNotes(blocks, notes)
        AddReferences(text, blocks)
        return { path, lines: text.split('\n').length, blocks }
    }
}

function HasExport(node: ts.Node): boolean
{
    return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false)
}

function LineOf(source: ts.SourceFile, position: number): number
{
    return source.getLineAndCharacterOfPosition(position).line + 1
}

function EndLineOf(source: ts.SourceFile, node: ts.Node): number
{
    return LineOf(source, Math.max(node.getStart(source), node.getEnd() - 1))
}

function Family(node: ts.Statement): 'import' | 'constant' | 'type' | null
{
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node))
    {
        return 'import'
    }
    if (ts.isVariableStatement(node))
    {
        return 'constant'
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node))
    {
        return 'type'
    }
    return null
}

function NamesOf(node: ts.Statement, source: ts.SourceFile): string[]
{
    if (ts.isImportDeclaration(node))
    {
        return [node.moduleSpecifier.getText(source).replace(/^['"]|['"]$/g, '')]
    }
    if (ts.isImportEqualsDeclaration(node))
    {
        return [node.name.text]
    }
    if (ts.isVariableStatement(node))
    {
        return node.declarationList.declarations.map((declaration) => declaration.name.getText(source))
    }
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node))
    {
        return [node.name.text]
    }
    return []
}

function ScriptBlocks(text: string, path: string, resolve: (specifier: string) => string | null): IBlockInfo[]
{
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
    const statements = [...source.statements]
    const blocks: IBlockInfo[] = []
    let index = 0

    while (index < statements.length)
    {
        const node = statements[index]
        const family = Family(node)

        // A run of imports, constants, or types reads as one block, so a file's four thresholds
        // are one floor, not four slivers.
        if (family !== null)
        {
            const { block, next } = TakeGroup(text, source, statements, index, family)
            blocks.push(block)
            index = next
            continue
        }

        if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name !== undefined)
        {
            blocks.push(DeclarationBlock(text, source, node))
        }

        index++
    }

    AddImports(text, blocks, ImportBindings(source), resolve)
    return blocks
}

function TakeGroup(
    text: string,
    source: ts.SourceFile,
    statements: ts.Statement[],
    start: number,
    family: 'import' | 'constant' | 'type',
): { block: IBlockInfo, next: number }
{
    const group: ts.Statement[] = [statements[start]]
    let next = start + 1
    while (next < statements.length && Family(statements[next]) === family)
    {
        group.push(statements[next])
        next++
    }
    return { block: GroupBlock(text, source, group, family), next }
}

function DeclarationBlock(text: string, source: ts.SourceFile, node: ts.FunctionDeclaration | ts.ClassDeclaration): IBlockInfo
{
    const name = node.name!.text
    const line = LineOf(source, node.getStart(source))
    const endLine = EndLineOf(source, node)
    const kind: BlockKind = ts.isClassDeclaration(node) ? 'class' : 'function'
    const written = CommentAbove(text, line)
    return {
        name, kind, line, endLine,
        summary: written.summary !== '' ? written.summary : FallbackSummary(kind, name, endLine - line + 1),
        fromComment: written.summary !== '',
        exported: HasExport(node),
        refs: [],
    }
}

interface IImportBindings
{
    localNames: Map<string, string>
    specifiers: Set<string>
}

function ImportBindings(source: ts.SourceFile): IImportBindings
{
    const localNames = new Map<string, string>()
    const specifiers = new Set<string>()
    for (const statement of source.statements)
    {
        if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier))
        {
            const specifier = statement.moduleSpecifier.text
            specifiers.add(specifier)
            const clause = statement.importClause
            if (clause === undefined)
            {
                continue
            }
            if (clause.name !== undefined)
            {
                localNames.set(clause.name.text, specifier)
            }
            if (clause.namedBindings === undefined)
            {
                continue
            }
            if (ts.isNamespaceImport(clause.namedBindings))
            {
                localNames.set(clause.namedBindings.name.text, specifier)
            }
            else
            {
                for (const element of clause.namedBindings.elements)
                {
                    localNames.set(element.name.text, specifier)
                }
            }
        }
        else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier))
        {
            specifiers.add(statement.moduleSpecifier.text)
        }
        else if (ts.isImportEqualsDeclaration(statement) && ts.isExternalModuleReference(statement.moduleReference))
        {
            const expression = statement.moduleReference.expression
            if (ts.isStringLiteral(expression))
            {
                specifiers.add(expression.text)
                localNames.set(statement.name.text, expression.text)
            }
        }
    }
    return { localNames, specifiers }
}

function AddImports(text: string, blocks: IBlockInfo[], bindings: IImportBindings, resolve: (specifier: string) => string | null): void
{
    const lines = text.split('\n')
    for (const block of blocks)
    {
        const specs = new Set<string>()
        if (block.kind === 'import')
        {
            for (const specifier of bindings.specifiers)
            {
                specs.add(specifier)
            }
        }
        else
        {
            const words = new Set(lines.slice(block.line - 1, block.endLine).join('\n').match(/[A-Za-z_$][\w$]*/g) ?? [])
            for (const [name, specifier] of bindings.localNames)
            {
                if (words.has(name))
                {
                    specs.add(specifier)
                }
            }
        }
        const files = new Set<string>()
        for (const specifier of specs)
        {
            const file = resolve(specifier)
            if (file !== null)
            {
                files.add(file)
            }
        }
        if (files.size > 0)
        {
            block.imports = [...files].sort()
        }
    }
}

function GroupBlock(text: string, source: ts.SourceFile, group: ts.Statement[], family: 'import' | 'constant' | 'type'): IBlockInfo
{
    const names = group.flatMap((node) => NamesOf(node, source))
    const line = LineOf(source, group[0].getStart(source))
    const endLine = EndLineOf(source, group[group.length - 1])
    const kind: BlockKind = family
    let name = 'imports'
    if (family !== 'import')
    {
        const noun = family === 'constant' ? 'constants' : 'types'
        name = names.length === 1 ? names[0] : `${names.length} ${noun}`
    }
    const written = CommentAbove(text, line)
    let summary: string
    if (written.summary !== '')
    {
        summary = written.summary
    }
    else if (family === 'import')
    {
        summary = `The ${names.length === 1 ? 'module' : names.length + ' modules'} this file uses.`
    }
    else
    {
        summary = `${family === 'constant' ? 'Constants' : 'Types'}: ${names.join(', ')}.`
    }
    return { name, kind, line, endLine, summary, fromComment: written.summary !== '', members: names, exported: group.some(HasExport), refs: [] }
}

function FallbackSummary(kind: BlockKind, name: string, lines: number): string
{
    if (kind === 'function')
    {
        return `${name}: a function of ${lines} lines.`
    }
    if (kind === 'class')
    {
        return `${name}: a class of ${lines} lines.`
    }
    return `${name}: ${lines} lines.`
}

function CommentAbove(text: string, line: number): { lines: number, summary: string }
{
    const all = text.split('\n')
    const gathered: string[] = []
    for (let at = line - 2; at >= 0; at--)
    {
        const trimmed = all[at].trim()
        if (trimmed === '' || IsComment(trimmed) === false)
        {
            break
        }
        gathered.unshift(trimmed)
    }
    return { lines: gathered.length, summary: CleanComment(gathered) }
}

function IsComment(line: string): boolean
{
    return /^(\/\/|#(?!\!)|<!--|\*|\/\*)/.test(line)
}

function CleanComment(lines: string[]): string
{
    const kept: string[] = []
    for (const raw of lines)
    {
        const part = raw
            .replace(/^\/\/+\s?/, '')
            .replace(/^#+\s?/, '')
            .replace(/^\/\*+\s?/, '')
            .replace(/\*\/\s*$/, '')
            .replace(/^\*+\s?/, '')
            .trim()
        // JSDoc tags such as @param describe the code below; the sentence comes before them.
        if (/^@\w/.test(part))
        {
            break
        }
        if (part !== '')
        {
            kept.push(part)
        }
    }
    return ShortSummary(kept.join(' '), MaxCommentSummary)
}

const LineDeclaration = /^(?:export\s+)?(?:public\s+|private\s+|protected\s+|internal\s+|static\s+|async\s+|override\s+)*(function\*?|class|interface|struct|enum|impl|trait|func|fn|def|module|namespace|type)\s+([A-Za-z_$][\w$]*)|^(const|let|var)\s+([A-Za-z_$][\w$]*)|^([A-Z][A-Z0-9_]*)\s*=/

const CSharpFile = /\.cs$/

// A C# type, past the modifiers that lead it, with the name after the keyword.
const CSharpType = /^(?:(?:public|private|protected|internal|static|sealed|abstract|partial|readonly|unsafe|new|virtual|override|extern|ref|required)\s+)*(class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+([A-Za-z_]\w*)/

// A C# delegate, named before its parameter list, after its return type.
const CSharpDelegate = /^(?:(?:public|private|protected|internal|static|sealed|abstract|partial|readonly|unsafe|new|virtual|override|extern|ref|required)\s+)*delegate\s+[\w<>\[\],.?()\s]*?\s*([A-Za-z_]\w*)\s*\(/

interface ILineStart
{
    line: number
    name: string
    kind: BlockKind
    exported: boolean
}

function LineBlocks(text: string, path: string): IBlockInfo[]
{
    const lines = text.split('\n')
    const starts: ILineStart[] = []
    for (const [at, raw] of lines.entries())
    {
        if (/^\s/.test(raw) || raw.trim() === '')
        {
            continue
        }
        const match = LineDeclaration.exec(raw)
        if (match === null)
        {
            continue
        }
        const keyword = match[1] ?? ''
        const name = match[2] ?? match[4] ?? match[5] ?? ''
        let kind: BlockKind = 'declaration'
        if (keyword === '')
        {
            kind = 'constant'
        }
        else if (/^(function|func|fn|def)$/.test(keyword))
        {
            kind = 'function'
        }
        else if (/^(class|interface|struct|enum|impl|trait)$/.test(keyword))
        {
            kind = 'type'
        }
        starts.push({ line: at + 1, name, kind, exported: /^(?:export|public)\b/.test(raw.trim()) })
    }
    return BlocksFromStarts(text, path, starts)
}

// The blocks of a C# file: one for each type it declares. A type sits at the file's top level or
// inside a namespace, and its body opens at the line's end or below it, so every line is read, not
// just the column-one ones a file-scoped namespace would leave.
function CSharpBlocks(text: string, path: string): IBlockInfo[]
{
    const starts: ILineStart[] = []
    for (const [at, raw] of text.split('\n').entries())
    {
        const line = raw.trim()
        if (line === '')
        {
            continue
        }
        const type = CSharpType.exec(line)
        const delegate = type === null ? CSharpDelegate.exec(line) : null
        const name = type !== null ? type[2] : delegate !== null ? delegate[1] : null
        if (name === null)
        {
            continue
        }
        starts.push({ line: at + 1, name, kind: 'type', exported: /^(?:public|internal)\b/.test(line) })
    }
    return BlocksFromStarts(text, path, starts)
}

// Turns the declarations a scan found into blocks: the whole file when it found none, otherwise one
// block per declaration, each running to the line before the next.
function BlocksFromStarts(text: string, path: string, starts: ILineStart[]): IBlockInfo[]
{
    const total = text.split('\n').length
    if (starts.length === 0)
    {
        const name = path.split('/').pop() ?? path
        return [{
            name, kind: 'declaration', line: 1, endLine: total,
            summary: `The whole of ${name}.`, fromComment: false, refs: [],
        }]
    }

    return starts.map((start, at) =>
    {
        const next = starts[at + 1]
        const endLine = next === undefined ? total : Math.max(start.line, next.line - 1)
        const written = CommentAbove(text, start.line)
        return {
            name: start.name, kind: start.kind, line: start.line, endLine,
            summary: written.summary !== '' ? written.summary : FallbackSummary(start.kind, start.name, endLine - start.line + 1),
            fromComment: written.summary !== '', exported: start.exported, refs: [],
        }
    })
}

// The notes under one name: the members ("Name.member") and steps ("Name:1") it holds.
// Inside a block of one declaration the name is dropped; in a group it is kept, to say whose they are.
function NotesUnder(keys: string[], notes: Record<string, string>, name: string, whole: boolean): { name: string, note: string }[]
{
    const memberName = (key: string): string =>
    {
        if (whole)
        {
            return key
        }
        return key[name.length] === ':' ? key.slice(name.length) : key.slice(name.length + 1)
    }
    return keys
        .filter((key) => key.startsWith(name + '.') || key.startsWith(name + ':'))
        .map((key) => ({ name: memberName(key), note: notes[key]! }))
}

function AddNotes(blocks: IBlockInfo[], notes: Record<string, string>): void
{
    const keys = Object.keys(notes)
    if (keys.length === 0)
    {
        return
    }
    for (const block of blocks)
    {
        const members = block.members !== undefined && GenericName.test(block.name) ? block.members : [block.name]
        const own = members.length === 1 ? notes[members[0]!] : undefined
        if (own !== undefined)
        {
            block.summary = own
            block.fromComment = true
            block.fromNotes = true
        }
        const details: { name: string, note: string }[] = []
        if (members.length === 1)
        {
            details.push(...NotesUnder(keys, notes, members[0]!, false))
        }
        else
        {
            for (const member of members)
            {
                if (notes[member] !== undefined)
                {
                    details.push({ name: member, note: notes[member]! })
                }
                details.push(...NotesUnder(keys, notes, member, true))
            }
        }
        if (details.length > 0)
        {
            block.details = details
        }
    }
}

function AddReferences(text: string, blocks: IBlockInfo[]): void
{
    const lines = text.split('\n')
    for (const block of blocks)
    {
        const words = new Set(lines.slice(block.line - 1, block.endLine).join('\n').match(/[A-Za-z_$][\w$]*/g) ?? [])
        const refs: string[] = []
        for (const other of blocks)
        {
            if (other === block || other.kind === 'import')
            {
                continue
            }
            const names = other.members !== undefined && GenericName.test(other.name) ? other.members : [other.name]
            const hit = names.find((name) => words.has(name))
            if (hit === undefined)
            {
                continue
            }
            if (refs.includes(hit) === false)
            {
                refs.push(hit)
            }
            if (refs.length >= MaxRefs)
            {
                break
            }
        }
        block.refs = refs
    }
}
