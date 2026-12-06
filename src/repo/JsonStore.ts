import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'

export const CodespaceFolder = '.codespace'

export const ArchitecturePath = `${CodespaceFolder}/architecture.json`

export const LedgerPath = `${CodespaceFolder}/ingested.json`

export const GuidePath = `${CodespaceFolder}/README.md`

export const GitignorePath = `${CodespaceFolder}/.gitignore`

const LockFile = `${CodespaceFolder}.lock`

const LockTries = 60

const LockDelay = 25

export function IsInside(root: string, absolutePath: string): boolean
{
    return absolutePath === root || absolutePath.startsWith(root + sep)
}

function IsProcessAlive(pid: number): boolean
{
    try { process.kill(pid, 0); return true }
    catch (error)
    {
        return (error as NodeJS.ErrnoException).code === 'EPERM'
    }
}

export class JsonStore
{
    private static queue: Promise<unknown> = Promise.resolve()

    public static async ReadAsync(root: string, relativePath: string): Promise<string | null>
    {
        let realPath: string
        try { realPath = await realpath(join(root, relativePath)) }
        catch (error)
        {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
            throw error
        }
        if (!IsInside(root, realPath)) throw new Error('it points outside the repository')
        return readFile(realPath, 'utf8')
    }

    public static RunAsync<T>(root: string, work: () => Promise<T>): Promise<T>
    {
        const run = async (): Promise<T> =>
        {
            const release = await JsonStore.LockAsync(root)
            try { return await work() }
            finally { await release() }
        }
        const result = JsonStore.queue.then(run, run)
        JsonStore.queue = result.catch(() => undefined)
        return result
    }

    public static async WriteAsync(root: string, relativePath: string, text: string): Promise<void>
    {
        await JsonStore.AssertFolderAsync(root)
        await JsonStore.WriteTextAsync(root, relativePath, text)
    }

    public static async WriteTextAsync(root: string, relativePath: string, text: string): Promise<void>
    {
        const target = join(root, relativePath)
        let realPath: string
        try { realPath = await realpath(target) }
        catch (error)
        {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
            const folder = await realpath(dirname(target))
            if (!IsInside(root, folder)) throw new Error('it points outside the repository')
            realPath = join(folder, basename(target))
        }
        if (!IsInside(root, realPath)) throw new Error('it points outside the repository')
        const temporary = `${realPath}.${process.pid}.tmp`
        await writeFile(temporary, text, 'utf8')
        await rename(temporary, realPath)
    }

    private static async AssertFolderAsync(root: string): Promise<void>
    {
        const folder = join(root, CodespaceFolder)
        try
        {
            const info = await lstat(folder)
            if (info.isSymbolicLink()) throw new Error(`The ${CodespaceFolder} folder is a link; Codespace will not write through it.`)
            if (!info.isDirectory()) throw new Error(`The ${CodespaceFolder} path is not a folder.`)
        }
        catch (error)
        {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
            await mkdir(folder, { recursive: true })
        }
    }

    private static async LockAsync(root: string): Promise<() => Promise<void>>
    {
        const path = join(root, LockFile)
        for (let attempt = 0; ; attempt++)
        {
            try
            {
                const handle = await open(path, 'wx')
                await handle.writeFile(String(process.pid))
                await handle.close()
                return async () => { await unlink(path).catch(() => undefined) }
            }
            catch (error)
            {
                if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
                // A lock left by a process that died belongs to no one: reclaim it and try again.
                const owner = Number.parseInt(await readFile(path, 'utf8').catch(() => ''), 10)
                if (Number.isInteger(owner) && owner !== process.pid && !IsProcessAlive(owner))
                {
                    // Re-read right before the unlink: another process may have reclaimed the lock after we read it,
                    // so only the very same dead pid may be removed.
                    const confirmed = Number.parseInt(await readFile(path, 'utf8').catch(() => ''), 10)
                    if (confirmed === owner) await unlink(path).catch(() => undefined)
                    continue
                }
                if (attempt >= LockTries) throw new Error(`Another Codespace process is writing to the repository (${LockFile}).`)
                await new Promise((resolve) => setTimeout(resolve, LockDelay))
            }
        }
    }
}
