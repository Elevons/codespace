import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface IHostOptions
{
    repo?: string
    codespace: string
    attach: boolean
}

interface IDesktopFile
{
    port: number
    pid: number
    repo: string
}

const StartTimeoutMs = 30000

const PollIntervalMs = 150

const StderrTailChars = 2000

export class Host
{
    public readonly baseUrl: string

    public readonly repoQuery: string | null

    private readonly child: ChildProcess | null

    private constructor(baseUrl: string, repoQuery: string | null, child: ChildProcess | null)
    {
        this.baseUrl = baseUrl
        this.repoQuery = repoQuery
        this.child = child
    }

    public get viewerUrl(): string
    {
        return this.repoQuery === null ? `${this.baseUrl}/` : `${this.baseUrl}/?repo=${encodeURIComponent(this.repoQuery)}`
    }

    public static DesktopFilePath(): string
    {
        return process.env.CODESPACE_DESKTOP_FILE ?? join(homedir(), '.codespace', 'desktop.json')
    }

    public static async StartAsync(options: IHostOptions): Promise<Host>
    {
        const requested = options.repo === undefined ? undefined : resolve(options.repo)
        if (options.attach)
        {
            const attached = await Host.TryAttachAsync(requested)
            if (attached !== null)
            {
                return attached
            }
        }
        return Host.SpawnAsync(requested ?? process.cwd(), resolve(options.codespace))
    }

    public Stop(): void
    {
        if (this.child !== null && this.child.exitCode === null && !this.child.killed)
        {
            this.child.kill()
        }
    }

    private static async TryAttachAsync(repo: string | undefined): Promise<Host | null>
    {
        const file = await Host.ReadDesktopFileAsync()
        if (file === null || !Host.IsAlive(file.pid))
        {
            return null
        }

        const baseUrl = `http://127.0.0.1:${file.port}`
        const root = await Host.ReadRootAsync(baseUrl)
        if (root === null)
        {
            return null
        }
        // With no repository asked for, follow the map the app has open, so the agent reads the same
        // files the window shows rather than the folder the agent happened to be launched from.
        if (repo === undefined || resolve(root) === repo)
        {
            return new Host(baseUrl, null, null)
        }
        return new Host(baseUrl, repo, null)
    }

    private static async ReadDesktopFileAsync(): Promise<IDesktopFile | null>
    {
        try
        {
            const parsed = JSON.parse(await readFile(Host.DesktopFilePath(), 'utf8')) as Partial<IDesktopFile>
            if (typeof parsed.port !== 'number' || typeof parsed.pid !== 'number')
            {
                return null
            }
            return { port: parsed.port, pid: parsed.pid, repo: String(parsed.repo ?? '') }
        }
        catch
        {
            return null
        }
    }

    private static IsAlive(pid: number): boolean
    {
        try
        {
            process.kill(pid, 0)
            return true
        }
        catch (error)
        {
            // EPERM means the process exists but belongs to someone else.
            return (error as NodeJS.ErrnoException).code === 'EPERM'
        }
    }

    private static async ReadRootAsync(baseUrl: string): Promise<string | null>
    {
        try
        {
            const response = await fetch(`${baseUrl}/api/repo`, { signal: AbortSignal.timeout(2000) })
            if (!response.ok)
            {
                return null
            }
            const body = await response.json() as { root?: unknown }
            return typeof body.root === 'string' ? body.root : null
        }
        catch
        {
            return null
        }
    }

    private static FreePortAsync(): Promise<number>
    {
        return new Promise((done, fail) =>
        {
            const probe = createServer()
            probe.on('error', fail)
            probe.listen(0, '127.0.0.1', () =>
            {
                const address = probe.address()
                const port = typeof address === 'object' && address !== null ? address.port : 0
                probe.close(() => done(port))
            })
        })
    }

    private static async SpawnAsync(repo: string, codespace: string): Promise<Host>
    {
        const serverFile = join(codespace, 'src', 'server', 'Server.ts')
        if (!existsSync(serverFile))
        {
            throw new Error(`The Codespace server was not found at ${serverFile}. Pass --codespace <dir> or set CODESPACE_HOME.`)
        }

        const port = await Host.FreePortAsync()
        const child = spawn(process.execPath, ['--experimental-transform-types', serverFile, '--repo', repo, '--port', String(port)], {
            cwd: codespace,
            env: { ...process.env, HOST: '127.0.0.1' },
            stdio: ['ignore', 'ignore', 'pipe'],
        })

        let stderr = ''
        child.stderr!.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-StderrTailChars) })
        const host = new Host(`http://127.0.0.1:${port}`, null, child)
        Host.KillOnExit(host)

        const startedAt = Date.now()
        while (await Host.ReadRootAsync(host.baseUrl) === null)
        {
            if (child.exitCode !== null || Date.now() - startedAt > StartTimeoutMs)
            {
                host.Stop()
                throw new Error(`The Codespace server did not start (exit ${child.exitCode}).\n${stderr}`)
            }
            await new Promise((done) => setTimeout(done, PollIntervalMs))
        }
        return host
    }

    private static KillOnExit(host: Host): void
    {
        const stop = (): void => host.Stop()
        const exitAfterStop = (): void => { stop(); process.exit(0) }
        process.stdin.on('end', exitAfterStop)
        process.on('SIGINT', exitAfterStop)
        process.on('SIGTERM', exitAfterStop)
        process.on('exit', stop)
    }
}
