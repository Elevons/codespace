import { dirname, posix } from 'node:path'
import { TS_JS_FILE } from '../../../public/core/symbols.ts'
import type { Repo } from './Repo.ts'

const CSharpFile = /\.cs$/

const MaxImportScanChars = 400_000

export class Graph
{
    private readonly imports: ReadonlyMap<string, readonly string[]>

    private readonly importNames: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>

    private constructor(imports: ReadonlyMap<string, readonly string[]>, importNames: ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>)
    {
        this.imports = imports
        this.importNames = importNames
    }

    public static async BuildAsync(
        repo: Repo,
        files?: readonly string[],
        read: (path: string) => Promise<string> = (path) => repo.ReadFileAsync(path),
    ): Promise<Graph>
    {
        files ??= await repo.ListFilesAsync()
        const known = new Set(files)
        const imports = new Map<string, string[]>()
        const importNames = new Map<string, Map<string, string[]>>()

        // C# imports name namespaces, not files, so first we index which files declare each one
        // and which namespaces each file uses, reading every C# file once for both.
        const declared = new Map<string, string[]>()
        const csharpUses = new Map<string, string[]>()
        for (const path of files)
        {
            if (!CSharpFile.test(path)) continue
            const text = (await read(path).catch(() => '')).slice(0, MaxImportScanChars)
            csharpUses.set(path, Graph.CSharpUses(text))
            const namespace = Graph.CSharpNamespace(text)
            if (namespace !== null) declared.set(namespace, [...(declared.get(namespace) ?? []), path])
        }

        for (const path of files)
        {
            const targets = new Set<string>()
            if (CSharpFile.test(path))
            {
                // A C# file imports every file that declares a namespace it names.
                for (const namespace of csharpUses.get(path) ?? [])
                    for (const target of declared.get(namespace) ?? []) if (target !== path) targets.add(target)
            }
            else if (TS_JS_FILE.test(path))
            {
                const text = await read(path).catch(() => '')
                for (const { specifier, names } of Graph.ParseImports(text.slice(0, MaxImportScanChars)))
                {
                    const folder = dirname(path) === '.' ? '' : dirname(path)
                    const target = Graph.Resolve(posix.join(folder, specifier), known)
                    if (target === null || target === path) continue
                    targets.add(target)
                    if (names.length === 0) continue
                    const perTarget = importNames.get(path) ?? new Map<string, string[]>()
                    perTarget.set(target, [...new Set([...(perTarget.get(target) ?? []), ...names])].sort())
                    importNames.set(path, perTarget)
                }
            }
            else continue
            imports.set(path, [...targets].sort())
        }
        return new Graph(imports, importNames)
    }

    public ImportsOf(path: string): string[]
    {
        return [...(this.imports.get(path) ?? [])]
    }

    public Edges(): Array<[string, string]>
    {
        const edges: Array<[string, string]> = []
        for (const [from, targets] of this.imports) for (const to of targets) edges.push([from, to])
        return edges
    }

    public ImportNames(): Record<string, Record<string, string[]>>
    {
        const out: Record<string, Record<string, string[]>> = {}
        for (const [from, toNames] of this.importNames) out[from] = Object.fromEntries([...toNames].map(([to, names]) => [to, [...names]]))
        return out
    }

    // Folds edges into a forward and a reverse map, skipping a self-edge and anything `keep` rejects, so
    // every reader of the graph builds the same index the same way.
    public static Index(
        edges: Iterable<readonly [string, string]>,
        keep?: (from: string, to: string) => boolean,
    ): { imports: Map<string, string[]>, usedBy: Map<string, string[]> }
    {
        const imports = new Map<string, string[]>()
        const usedBy = new Map<string, string[]>()
        for (const [from, to] of edges)
        {
            if (from === to || (keep !== undefined && !keep(from, to))) continue
            imports.set(from, [...(imports.get(from) ?? []), to])
            usedBy.set(to, [...(usedBy.get(to) ?? []), from])
        }
        return { imports, usedBy }
    }

    public static EdgesUnder(edges: ReadonlyArray<[string, string]>, folder = ''): Array<[string, string]>
    {
        if (folder === '') return [...edges]
        const prefix = folder.replace(/\/+$/, '') + '/'
        return edges.filter(([from, to]) => from.startsWith(prefix) || to.startsWith(prefix))
    }

    private static CSharpNamespace(text: string): string | null
    {
        const match = /\bnamespace\s+([A-Za-z_][\w.]*)/.exec(text)
        return match === null ? null : match[1]!
    }

    private static CSharpUses(text: string): string[]
    {
        const uses = new Set<string>()
        const pattern = /\busing\s+(?:static\s+)?([A-Za-z_][\w.]*)\s*(?:=\s*([A-Za-z_][\w.]*))?\s*;/g
        for (const match of text.matchAll(pattern)) uses.add(match[2] ?? match[1]!)
        return [...uses]
    }

    private static ParseImports(text: string): Array<{ specifier: string, names: string[] }>
    {
        const found = new Map<string, string[]>()
        // A clause may span lines, so it reads until its `from`; the side-effect form names no clause.
        const patterns = [
            /(?:^|\n)[ \t]*(?:import|export)\b([^;]*?)\bfrom\s*['"]([^'"]+)['"]/gs,
            /(?:^|\n)[ \t]*import\s*['"]([^'"]+)['"]/g,
        ]
        for (const match of text.matchAll(patterns[0]!))
        {
            const specifier = match[2]!
            if (specifier.startsWith('.') === false) continue
            const names = Graph.NamesOfImport(match[1]!)
            found.set(specifier, [...new Set([...(found.get(specifier) ?? []), ...names])])
        }
        for (const match of text.matchAll(patterns[1]!))
        {
            const specifier = match[1]!
            if (specifier.startsWith('.')) found.set(specifier, found.get(specifier) ?? [])
        }
        return [...found].map(([specifier, names]) => ({ specifier, names }))
    }

    private static NamesOfImport(clause: string): string[]
    {
        let text = clause.trim()
        if (text.startsWith('type ')) text = text.slice(5).trim()
        if (text.startsWith('*')) return ['*']
        const names: string[] = []
        const brace = text.indexOf('{')
        if (brace >= 0)
        {
            const inside = text.slice(brace + 1, text.indexOf('}', brace))
            for (const part of inside.split(','))
            {
                const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim()
                if (/^[A-Za-z_$][\w$]*$/.test(name)) names.push(name)
            }
        }
        const before = (brace >= 0 ? text.slice(0, brace) : text).replace(/,/g, ' ').trim()
        if (/^[A-Za-z_$][\w$]*$/.test(before)) names.push('default')
        return names
    }

    public static ResolveImport(fromPath: string, specifier: string, known: ReadonlySet<string>): string | null
    {
        const folder = dirname(fromPath) === '.' ? '' : dirname(fromPath)
        return Graph.Resolve(posix.join(folder, specifier), known)
    }

    private static Resolve(resolved: string, known: ReadonlySet<string>): string | null
    {
        const base = posix.normalize(resolved)
        const candidates = [
            base, base + '.ts', base + '.mts', base + '.cts',
            base.replace(/\.mjs$/, '.mts'), base.replace(/\.cjs$/, '.cts'), base.replace(/\.[cm]?js$/, '.ts'),
            base + '.tsx', base + '.js', base + '.jsx', base + '.mjs', base + '.cjs',
            base + '/index.ts', base + '/index.mts', base + '/index.cts', base + '/index.tsx', base + '/index.js', base + '/index.jsx',
        ]
        return candidates.find((candidate) => known.has(candidate)) ?? null
    }
}
