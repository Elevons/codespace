import { createHash } from 'node:crypto'
import { LedgerPath, JsonStore } from '../JsonStore.ts'
import type { Repo } from '../read/Repo.ts'

interface IStamp
{
    hash: string
}

interface IDesignStamps
{
    operations: Record<string, Record<string, string>>
    data: Record<string, Record<string, string>>
}

interface ILedger
{
    files: Record<string, IStamp>
    design: IDesignStamps
}

export class Ledger
{
    public static async ReadAsync(root: string): Promise<Record<string, IStamp>>
    {
        return (await Ledger.ReadAllAsync(root)).files
    }

    public static async ReadDesignAsync(root: string): Promise<IDesignStamps>
    {
        return (await Ledger.ReadAllAsync(root)).design
    }

    public static RecordDesignAsync(repo: Repo, entries: ReadonlyArray<{ kind: 'operations' | 'data', name: string, files: readonly string[] }>): Promise<void>
    {
        return Ledger.ChangeAsync(repo.Root, async (ledger) =>
        {
            for (const { kind, name, files } of entries)
            {
                const stamps: Record<string, string> = {}
                for (const path of files)
                {
                    const stamp = await Ledger.StampAsync(repo, path)
                    if (stamp !== null) stamps[path] = stamp.hash
                }
                ledger.design[kind][name] = stamps
            }
        })
    }

    public static ForgetDesignAsync(root: string, kind: 'operations' | 'data', names: readonly string[]): Promise<void>
    {
        return Ledger.ChangeAsync(root, async (ledger) =>
        {
            for (const name of names)
            {
                delete ledger.design[kind][name]
            }
        })
    }

    public static async HashesAsync(repo: Repo, paths: Iterable<string>): Promise<Map<string, string>>
    {
        const hashes = new Map<string, string>()
        await Promise.all([...new Set(paths)].map(async (path) =>
        {
            const stamp = await Ledger.StampAsync(repo, path)
            if (stamp !== null) hashes.set(path, stamp.hash)
        }))
        return hashes
    }

    private static async ReadAllAsync(root: string): Promise<ILedger>
    {
        const result: ILedger = { files: {}, design: { operations: {}, data: {} } }
        try
        {
            const text = await JsonStore.ReadAsync(root, LedgerPath)
            if (text === null) return result
            const parsed = JSON.parse(text) as { files?: unknown, design?: unknown } | null
            const files = parsed?.files
            if (typeof files === 'object' && files !== null && !Array.isArray(files))
                for (const [path, raw] of Object.entries(files))
                {
                    const stamp = raw as Partial<IStamp> | null
                    if (typeof stamp?.hash === 'string') result.files[path] =
                    {
                        hash: stamp.hash
                    }
                }
            const design = parsed?.design as Record<string, unknown> | null | undefined
            for (const kind of ['operations', 'data'] as const)
            {
                const section = design?.[kind]
                if (typeof section !== 'object' || section === null || Array.isArray(section)) continue
                for (const [name, raw] of Object.entries(section))
                {
                    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue
                    const stamps: Record<string, string> = {}
                    for (const [path, hash] of Object.entries(raw)) if (typeof hash === 'string') stamps[path] = hash
                    result.design[kind][name] = stamps
                }
            }
            return result
        }
        catch
        {
            return result
        }
    }

    public static RecordAsync(repo: Repo, paths: readonly string[]): Promise<void>
    {
        return Ledger.ChangeAsync(repo.Root, async ({ files }) =>
        {
            for (const path of paths)
            {
                const stamp = await Ledger.StampAsync(repo, path)
                if (stamp !== null) files[path] = stamp
            }
        })
    }

    public static ForgetAsync(root: string, moves: ReadonlyArray<{ from: string, to: string }>, forget: readonly string[]): Promise<void>
    {
        return Ledger.ChangeAsync(root, async ({ files, design }) =>
        {
            for (const { from, to } of moves)
            {
                if (files[from] !== undefined)
                {
                    files[to] = files[from]!
                    delete files[from]
                }
            }
            for (const path of forget)
            {
                delete files[path]
            }
            for (const section of [design.operations, design.data])
            {
                for (const stamps of Object.values(section))
                {
                    for (const { from, to } of moves)
                    {
                        if (stamps[from] !== undefined)
                        {
                            stamps[to] = stamps[from]!
                            delete stamps[from]
                        }
                    }
                    for (const path of forget)
                    {
                        delete stamps[path]
                    }
                }
            }
        })
    }

    public static async ChangedAsync(repo: Repo, record: Readonly<Record<string, IStamp>>, paths: readonly string[]): Promise<string[]>
    {
        const changed: string[] = []
        await Promise.all(paths.map(async (path) =>
        {
            const before = record[path]
            if (before === undefined) return
            const now = await Ledger.StampAsync(repo, path)
            if (now !== null && now.hash !== before.hash) changed.push(path)
        }))
        return changed.sort()
    }

    public static async StampAsync(repo: Repo, path: string): Promise<IStamp | null>
    {
        try
        {
            const text = await repo.ReadFileAsync(path)
            return { hash: createHash('sha1').update(text).digest('hex') }
        }
        catch
        {
            return null
        }
    }

    private static ChangeAsync(root: string, change: (ledger: ILedger) => Promise<void>): Promise<void>
    {
        return JsonStore.RunAsync(root, async () =>
        {
            const ledger = await Ledger.ReadAllAsync(root)
            await change(ledger)
            const sort = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)))
            const hasDesign = Object.keys(ledger.design.operations).length + Object.keys(ledger.design.data).length > 0
            const body: Record<string, unknown> = { files: sort(ledger.files) }
            if (hasDesign)
                body.design = { operations: sort(ledger.design.operations), data: sort(ledger.design.data) }
            await JsonStore.WriteAsync(root, LedgerPath, JSON.stringify(body, null, 1) + '\n')
        })
    }
}
