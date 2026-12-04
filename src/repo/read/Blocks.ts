import ts from 'typescript'
import { TS_JS_FILE } from '../../../public/core/symbols.ts'
import { shortSummary, type BlockInfo, type BlockKind, type IBlocksReport } from '../../../public/core/blocks.ts'

const MaxRefs = 8

const GenericName = /^\d+ (constants|types)$/

export class Blocks
{
    public static Read(path: string, text: string, resolve: (specifier: string) => string | null = () => null, notes: Record<string, string> = {}): IBlocksReport
    {
        const blocks = TS_JS_FILE.test(path) ? ScriptBlocks(text, path, resolve) : LineBlocks(text, path)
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
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) return 'import'
    if (ts.isVariableStatement(node)) return 'constant'
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) return 'type'
    return null
}

function NamesOf(node: ts.Statement, source: ts.SourceFile): string[]
{
    if (ts.isImportDeclaration(node)) return [node.moduleSpecifier.getText(source).replace(/^['"]|['"]$/g, '')]
    if (ts.isImportEqualsDeclaration(node)) return [node.name.text]
    if (ts.isVariableStatement(node)) return node.declarationList.declarations.map((declaration) => declaration.name.getText(source))
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) return [node.name.text]
    return []
}

function ScriptBlocks(text: string, path: string, resolve: (specifier: string) => string | null): BlockInfo[]
{
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
    const statements = [...source.statements]
    const blocks: BlockInfo[] = []
    let index = 0

    while (index < statements.length)
    {
        const node = statements[index]
        const family = Family(node)

        // A run of imports, constants, or types reads as one block, so a file's four thresholds
        // are one floor, not four slivers.
        if (family !== null)
        {
            const group: ts.Statement[] = [node]
            let next = index + 1
            while (next < statements.length && Family(statements[next]) === family) group.push(statements[next++])
            blocks.push(GroupBlock(text, source, group, family))
            index = next
            continue
        }

        if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name !== undefined)
        {
            const name = node.name.text
            const line = LineOf(source, node.getStart(source))
            const endLine = EndLineOf(source, node)
            const kind: BlockKind = ts.isClassDeclaration(node) ? 'class' : 'function'
            const written = CommentAbove(text, line)
            blocks.push({
                name, kind, line, endLine,
                summary: written.summary !== '' ? written.summary : FallbackSummary(kind, name, endLine - line + 1),
                fromComment: written.summary !== '',
                exported: HasExport(node),
                refs: [],
            })
        }

        index++
    }

    AddImports(text, blocks, ImportBindings(source), resolve)
    return blocks
}

interface IImportBindings
{
    local: Map<string, string>
    all: Set<string>
}

function ImportBindings(source: ts.SourceFile): IImportBindings
{
    const local = new Map<string, string>(), all = new Set<string>()
    for (const statement of source.statements)
    {
        if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier))
        {
            const specifier = statement.moduleSpecifier.text
            all.add(specifier)
            const clause = statement.importClause
            if (clause === undefined) continue
            if (clause.name !== undefined) local.set(clause.name.text, specifier)
            if (clause.namedBindings === undefined) continue
            if (ts.isNamespaceImport(clause.namedBindings)) local.set(clause.namedBindings.name.text, specifier)
            else for (const element of clause.namedBindings.elements) local.set(element.name.text, specifier)
        }
        else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier))
        {
            all.add(statement.moduleSpecifier.text)
        }
        else if (ts.isImportEqualsDeclaration(statement) && ts.isExternalModuleReference(statement.moduleReference))
        {
            const expression = statement.moduleReference.expression
            if (ts.isStringLiteral(expression)) { all.add(expression.text); local.set(statement.name.text, expression.text) }
        }
    }
    return { local, all }
}

function AddImports(text: string, blocks: BlockInfo[], bindings: IImportBindings, resolve: (specifier: string) => string | null): void
{
    const lines = text.split('\n')
    for (const block of blocks)
    {
        const specs = new Set<string>()
        if (block.kind === 'import') for (const specifier of bindings.all) specs.add(specifier)
        else
        {
            const words = new Set(lines.slice(block.line - 1, block.endLine).join('\n').match(/[A-Za-z_$][\w$]*/g) ?? [])
            for (const [name, specifier] of bindings.local) if (words.has(name)) specs.add(specifier)
        }
        const files = new Set<string>()
        for (const specifier of specs)
        {
            const file = resolve(specifier)
            if (file !== null) files.add(file)
        }
        if (files.size > 0) block.imports = [...files].sort()
    }
}

function GroupBlock(text: string, source: ts.SourceFile, group: ts.Statement[], family: 'import' | 'constant' | 'type'): BlockInfo
{
    const names = group.flatMap((node) => NamesOf(node, source))
    const line = LineOf(source, group[0].getStart(source))
    const endLine = EndLineOf(source, group[group.length - 1])
    const kind: BlockKind = family
    const name = family === 'import' ? 'imports' : names.length === 1 ? names[0] : `${names.length} ${family === 'constant' ? 'constants' : 'types'}`
    const written = CommentAbove(text, line)
    const summary = written.summary !== ''
        ? written.summary
        : family === 'import'
            ? `The ${names.length === 1 ? 'module' : names.length + ' modules'} this file uses.`
            : `${family === 'constant' ? 'Constants' : 'Types'}: ${names.join(', ')}.`
    return { name, kind, line, endLine, summary, fromComment: written.summary !== '', members: names, exported: group.some(HasExport), refs: [] }
}

function FallbackSummary(kind: BlockKind, name: string, lines: number): string
{
    if (kind === 'function') return `${name}: a function of ${lines} lines.`
    if (kind === 'class') return `${name}: a class of ${lines} lines.`
    return `${name}: ${lines} lines.`
}

function CommentAbove(text: string, line: number): { lines: number, summary: string }
{
    const all = text.split('\n')
    const gathered: string[] = []
    for (let at = line - 2; at >= 0; at--)
    {
        const trimmed = all[at].trim()
        if (trimmed === '' || IsComment(trimmed) === false) break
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
        if (/^@\w/.test(part)) break
        if (part !== '') kept.push(part)
    }
    return shortSummary(kept.join(' '), 200)
}

const LineDeclaration = /^(?:export\s+)?(?:public\s+|private\s+|protected\s+|internal\s+|static\s+|async\s+|override\s+)*(function\*?|class|interface|struct|enum|impl|trait|func|fn|def|module|namespace|type)\s+([A-Za-z_$][\w$]*)|^(const|let|var)\s+([A-Za-z_$][\w$]*)|^([A-Z][A-Z0-9_]*)\s*=/

function LineBlocks(text: string, path: string): BlockInfo[]
{
    const lines = text.split('\n')
    const starts: { line: number, name: string, kind: BlockKind, exported: boolean }[] = []
    lines.forEach((raw, at) =>
    {
        if (/^\s/.test(raw) || raw.trim() === '') return
        const match = LineDeclaration.exec(raw)
        if (match === null) return
        const keyword = match[1] ?? '', name = match[2] ?? match[4] ?? match[5] ?? ''
        const kind: BlockKind = keyword === '' ? 'constant'
            : /^(function|func|fn|def)$/.test(keyword) ? 'function'
            : /^(class|interface|struct|enum|impl|trait)$/.test(keyword) ? 'type'
            : 'declaration'
        starts.push({ line: at + 1, name, kind, exported: /^(?:export|public)\b/.test(raw.trim()) })
    })

    if (starts.length === 0)
    {
        const name = path.split('/').pop() ?? path
        return [{
            name, kind: 'declaration', line: 1, endLine: lines.length,
            summary: `The whole of ${name}.`, fromComment: false, refs: [],
        }]
    }

    return starts.map((start, at) =>
    {
        const next = starts[at + 1]
        const endLine = next === undefined ? lines.length : Math.max(start.line, next.line - 1)
        const written = CommentAbove(text, start.line)
        return {
            name: start.name, kind: start.kind, line: start.line, endLine,
            summary: written.summary !== '' ? written.summary : FallbackSummary(start.kind, start.name, endLine - start.line + 1),
            fromComment: written.summary !== '', exported: start.exported, refs: [],
        }
    })
}

function AddNotes(blocks: BlockInfo[], notes: Record<string, string>): void
{
    const keys = Object.keys(notes)
    if (keys.length === 0) return
    // The notes under one name: the members ("Name.member") and steps ("Name:1") it holds.
    // Inside a block of one declaration the name is dropped; in a group it is kept, to say whose they are.
    const under = (name: string, whole = false): { name: string, note: string }[] => keys
        .filter((key) => key.startsWith(name + '.') || key.startsWith(name + ':'))
        .map((key) => ({ name: whole ? key : key[name.length] === ':' ? key.slice(name.length) : key.slice(name.length + 1), note: notes[key]! }))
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
        if (members.length === 1) details.push(...under(members[0]!))
        else for (const member of members)
        {
            if (notes[member] !== undefined) details.push({ name: member, note: notes[member]! })
            details.push(...under(member, true))
        }
        if (details.length > 0) block.details = details
    }
}

function AddReferences(text: string, blocks: BlockInfo[]): void
{
    const lines = text.split('\n')
    for (const block of blocks)
    {
        const words = new Set(lines.slice(block.line - 1, block.endLine).join('\n').match(/[A-Za-z_$][\w$]*/g) ?? [])
        const refs: string[] = []
        for (const other of blocks)
        {
            if (other === block || other.kind === 'import') continue
            const names = other.members !== undefined && GenericName.test(other.name) ? other.members : [other.name]
            const hit = names.find((name) => words.has(name))
            if (hit === undefined) continue
            if (refs.includes(hit) === false) refs.push(hit)
            if (refs.length >= MaxRefs) break
        }
        block.refs = refs
    }
}
