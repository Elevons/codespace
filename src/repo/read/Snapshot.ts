import { CODE_FILE, SymbolsOf } from '../../../public/core/symbols.ts'
import { Graph } from './Graph.ts'
import type { Repo } from './Repo.ts'

const ReadLimit = 16

const MaxScanChars = 1_000_000

interface ISnapshot
{
    fingerprint: string

    stamps: Record<string, string>

    files: string[]

    edges: Array<[string, string]>

    lines: Record<string, number>

    symbols: Record<string, string[]>

    importNames: Record<string, Record<string, string[]>>
}

const Cache = new WeakMap<Repo, { fingerprint: string, snapshot: Promise<ISnapshot> }>()

export class Snapshot
{
    public static async ReadAsync(repo: Repo): Promise<ISnapshot>
    {
        const { files, fingerprint, stamps } = await repo.StampAsync()
        const cached = Cache.get(repo)
        if (cached !== undefined && cached.fingerprint === fingerprint)
        {
            return cached.snapshot
        }

        const snapshot = Snapshot.BuildAsync(repo, files, stamps, fingerprint)
        Cache.set(repo, { fingerprint, snapshot })
        // A failed read must not be remembered, or every later request would fail the same way.
        snapshot.catch(() =>
        {
            if (Cache.get(repo)?.snapshot === snapshot)
            {
                Cache.delete(repo)
            }
        })
        return snapshot
    }

    private static async BuildAsync(repo: Repo, files: string[], stamps: Record<string, string>, fingerprint: string): Promise<ISnapshot>
    {
        const texts = new Map<string, string>()
        const queue = files.filter((path) => CODE_FILE.test(path))
        let next = 0
        const workers = Array.from({ length: Math.min(ReadLimit, queue.length) }, async () =>
        {
            while (next < queue.length)
            {
                const path = queue[next++]!
                // An unreadable file is simply shown, not scanned.
                try { texts.set(path, await repo.ReadFileAsync(path)) }
                catch
                {
                    /* left out */
                }
            }
        })
        await Promise.all(workers)

        const lines: Record<string, number> = {}
        const symbols: Record<string, string[]> = {}
        for (const [path, text] of texts)
        {
            lines[path] = text.split('\n').length
            const found = SymbolsOf(text.slice(0, MaxScanChars))
            const names = [...found.functions, ...found.classes, ...found.interfaces, ...found.variables].map((item) => item.name)
            if (names.length > 0)
            {
                symbols[path] = names
            }
        }

        const graph = await Graph.BuildAsync(repo, files, (path) => texts.has(path) ? Promise.resolve(texts.get(path)!) : repo.ReadFileAsync(path))
        return { fingerprint, files, stamps, edges: graph.Edges(), lines, symbols, importNames: graph.ImportNames() }
    }
}
