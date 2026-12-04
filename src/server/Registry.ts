import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export interface IServerEntry
{
    url: string
    pid: number
    root: string
    repos: string[]
    started: string
}

const LockStale = 5000

const LockWait = 3000

export function RegistryPath(env: NodeJS.ProcessEnv = process.env): string
{
    return join(env.CODESPACE_HOME ?? join(homedir(), '.codespace'), 'servers.json')
}

export function IsAlive(pid: number): boolean
{
    try { process.kill(pid, 0); return true }
    catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM' }
}

function Sleep(ms: number): void
{
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function Parse(text: string): IServerEntry[]
{
    const data: unknown = JSON.parse(text)
    if (!Array.isArray(data)) return []
    return data.filter((one): one is IServerEntry => typeof one === 'object' && one !== null
        && typeof (one as IServerEntry).url === 'string' && Number.isInteger((one as IServerEntry).pid)
        && typeof (one as IServerEntry).root === 'string' && Array.isArray((one as IServerEntry).repos))
}

function ReadRaw(file: string): IServerEntry[]
{
    try { return Parse(readFileSync(file, 'utf8')) }
    catch { return [] }
}

// A directory is the lock because mkdir either makes it or fails, whoever else is trying; a lock older than LockStale belongs to a server that died holding it.
function Locked<T>(file: string, work: () => T): T
{
    mkdirSync(dirname(file), { recursive: true })
    const lock = file + '.lock'
    const give = Date.now() + LockWait
    for (;;)
    {
        try { mkdirSync(lock); break }
        catch (error)
        {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
            try { if (Date.now() - statSync(lock).mtimeMs > LockStale) rmSync(lock, { recursive: true, force: true }) } catch { /* it was released */ }
            if (Date.now() > give) rmSync(lock, { recursive: true, force: true })
            else Sleep(15)
        }
    }
    try { return work() }
    finally { rmSync(lock, { recursive: true, force: true }) }
}

function Write(file: string, entries: IServerEntry[]): void
{
    const temp = `${file}.${process.pid}.tmp`
    writeFileSync(temp, JSON.stringify(entries, null, 2) + '\n')
    renameSync(temp, file)
}

export function ReadServers(env: NodeJS.ProcessEnv = process.env, alive: (pid: number) => boolean = IsAlive): IServerEntry[]
{
    const file = RegistryPath(env)
    const all = ReadRaw(file)
    const live = all.filter((entry) => alive(entry.pid))
    if (live.length === all.length) return live
    try { return Locked(file, () => { const kept = ReadRaw(file).filter((entry) => alive(entry.pid)); Write(file, kept); return kept }) }
    catch { return live }
}

export function RecordServer(entry: IServerEntry, env: NodeJS.ProcessEnv = process.env): void
{
    const file = RegistryPath(env)
    Locked(file, () => Write(file, [...ReadRaw(file).filter((one) => one.pid !== entry.pid && IsAlive(one.pid)), entry]))
}

export function ForgetServer(pid: number, env: NodeJS.ProcessEnv = process.env): void
{
    const file = RegistryPath(env)
    if (!existsSync(file)) return
    Locked(file, () => Write(file, ReadRaw(file).filter((one) => one.pid !== pid && IsAlive(one.pid))))
}

export function FindServer(root: string, entries: readonly IServerEntry[], alive: (pid: number) => boolean = IsAlive): IServerEntry | undefined
{
    const live = entries.filter((entry) => alive(entry.pid)).sort((a, b) => b.started.localeCompare(a.started))
    const wanted = resolve(root)
    return live.find((entry) => resolve(entry.root) === wanted || entry.repos.some((repo) => resolve(repo) === wanted)) ?? live[0]
}
