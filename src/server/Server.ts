import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { Api } from './Api.ts'
import { Chat } from '../agent/Chat.ts'
import { MaxBlocks, SummarizeBlocksAsync } from '../agent/BlockSummaries.ts'
import { ReadModelSettings } from '../agent/ModelSettings.ts'
import { ReadOption } from '../cli/Options.ts'
import { ReadJsonAsync, RefuseOutside, RefuseRemoteRead, RefuseWrite, SendJson } from './Guard.ts'
import { Architecture } from '../repo/describe/Architecture.ts'
import { Blocks } from '../repo/read/Blocks.ts'
import { Graph } from '../repo/read/Graph.ts'
import { ReadHistoryAsync } from '../repo/report/History.ts'
import { CodespaceFolder } from '../repo/JsonStore.ts'
import { Snapshot } from '../repo/read/Snapshot.ts'
import { BlockOutlineLimit, DiffByteLimit, DiffPathLimit } from '../repo/ShowLimits.ts'
import { Workspace, Workspaces, type IWorkspaceInfo } from './Workspace.ts'

// The distinct, trimmed, non-empty paths a repeated argument names, or null when the count is
// outside 1..limit, so each caller reports its own limit.
function CleanPaths(asked: string[], limit: number): string[] | null
{
    const wanted = [...new Set(asked.map((askedPath) => askedPath.trim()).filter((askedPath) => askedPath !== ''))]
    return wanted.length === 0 || wanted.length > limit ? null : wanted
}
const MaxBrowseFolders = 300

const Run = promisify(execFile)

const BrotliAsync = promisify(brotliCompress)
const GzipAsync = promisify(gzip)

const BabylonRoot = join(import.meta.dirname, '..', '..', 'node_modules', 'babylonjs')

const Compressible = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg'])

const ContentTypes: Readonly<Record<string, string>> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
}

export class Server
{
    private readonly workspaces: Workspaces

    private readonly publicRoot: string

    private readonly api: Api

    private readonly allowWrites: boolean

    private readonly compressed = new Map<string, { etag: string, body: Buffer }>()

    private constructor(workspaces: Workspaces, publicRoot: string, api: Api, allowWrites: boolean)
    {
        this.workspaces = workspaces
        this.publicRoot = publicRoot
        this.api = api
        this.allowWrites = allowWrites
    }

    public static async CreateAsync(workspace: Workspace, publicRoot: string, allowWrites = false, mapUrl = 'http://localhost:5190', withChat = true, agentDir?: string): Promise<{ server: Server, http: HttpServer }>
    {
        const cli = resolve(publicRoot, '..', 'src', 'cli', 'Cli.ts')
        const chat = withChat ? new Chat(() => workspace.repo.Root, { mapUrl, cli }, (event) => workspace.view.Chat(event), undefined, { activity: (activity) => workspace.view.Activity(activity), files: () => workspace.KnownFiles(), agentDir }) : null
        const server = new Server(new Workspaces(workspace), publicRoot, new Api(allowWrites, cli, chat), allowWrites)
        const http = createServer((request, response) =>
        {
            server.HandleAsync(request, response).catch((error) =>
            {
                console.error(error)
                SendJson(response, 500, { error: error instanceof Error ? error.message : 'Server error' })
            })
        })
        return { server, http }
    }

    public static async StartAsync(repoPath: string, publicRoot: string, port: number, host: string, allowWrites = false, withChat = true): Promise<void>
    {
        const workspace = await Workspace.OpenAsync(repoPath)
        const { http } = await Server.CreateAsync(workspace, publicRoot, allowWrites, `http://localhost:${port}`, withChat)
        await new Promise<void>((done) => http.listen(port, host, done))
        console.log(`Codespace reading ${workspace.repo.Name} at ${workspace.repo.Root}`)
        console.log(`Open http://localhost:${port}`)
        if (host === '0.0.0.0') console.log(`On the LAN, open http://<this machine>:${port}`)
        if (allowWrites) console.log('Changes are accepted from any machine that can reach it (--allow-writes).')
        if (!withChat) console.log('The built-in chat is off (--no-chat).')
    }

    private async HandleAsync(request: IncomingMessage, response: ServerResponse): Promise<void>
    {
        const url = new URL(request.url ?? '/', 'http://localhost')
        const pathname = decodeURIComponent(url.pathname)
        if (!url.pathname.startsWith('/api/'))
        {
            await this.SendStaticAsync(request, response, pathname)
            return
        }

        // A request may name its repository with ?repo=. Reading one already open is as open as reading the
        // server's own, but opening a new one reads a folder of this machine, so only this machine may ask.
        const repo = url.searchParams.get('repo')
        if (repo !== null && repo.trim() !== '' && !this.workspaces.IsOpen(repo))
        {
            const refusal = RefuseOutside(request, this.allowWrites)
            if (refusal !== null)
            {
                SendJson(response, 403, { error: `?repo= opens a repository only for this machine. ${refusal}` })
                return
            }
        }
        let workspace: Workspace
        try { workspace = await this.workspaces.ForAsync(repo) }
        catch (error)
        {
            SendJson(response, 400, { error: `${repo} could not be opened: ${(error as Error).message}` })
            return
        }

        if (await this.api.HandleAsync(request, response, url, workspace)) return

        if (url.pathname === '/api/repo')
        {
            if (request.method === 'GET' || request.method === 'HEAD') SendJson(response, 200, { ...this.InfoOf(workspace), build: await Server.BuildStampAsync(this.publicRoot) })
            else if (request.method === 'POST') await this.SwitchRepoAsync(request, response, workspace)
            else SendJson(response, 405, { error: 'The repository endpoint takes GET or POST.' })
            return
        }

        if (url.pathname === '/api/browse')
        {
            const refusal = RefuseRemoteRead(request)
            if (refusal !== null)
            {
                SendJson(response, 403, { error: refusal })
                return
            }
            await this.SendBrowseAsync(response, url.searchParams.get('path'), workspace)
            return
        }

        if (url.pathname === '/api/files')
        {
            SendJson(response, 200, { files: await workspace.repo.ListFilesAsync() }, request)
            return
        }

        if (url.pathname === '/api/bootstrap')
        {
            await this.SendBootstrapAsync(request, response, url.searchParams.get('since'), workspace)
            return
        }

        if (url.pathname === '/api/changes')
        {
            SendJson(response, 200, await Server.ReadChangesAsync(workspace.repo.Root))
            return
        }

        if (url.pathname === '/api/diff')
        {
            await this.SendDiffAsync(response, url.searchParams.getAll('path'), workspace)
            return
        }

        if (url.pathname === '/api/history')
        {
            SendJson(response, 200, { commits: await ReadHistoryAsync(workspace.repo.Root) })
            return
        }

        if (url.pathname === '/api/source')
        {
            await this.SendSourceAsync(response, url.searchParams.get('path'), workspace)
            return
        }

        if (url.pathname === '/api/blocks')
        {
            await this.SendBlocksAsync(response, url.searchParams.get('path'), workspace)
            return
        }

        if (url.pathname === '/api/blocks/outline')
        {
            await this.SendBlockOutlineAsync(response, url.searchParams.getAll('path'), workspace)
            return
        }

        if (url.pathname === '/api/blocks/summaries')
        {
            await this.SendBlockSummariesAsync(request, response, workspace)
            return
        }

        SendJson(response, 404, { error: 'Not found' })
    }

    private async SendBootstrapAsync(request: IncomingMessage, response: ServerResponse, since: string | null, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const snapshot = await Snapshot.ReadAsync(repo)
        if (since !== null && since === snapshot.fingerprint)
        {
            SendJson(response, 200, { fingerprint: snapshot.fingerprint, unchanged: true })
            return
        }
        const [architecture, changes] = await Promise.all([
            Architecture.ReadAsync(repo.Root, snapshot.files),
            Server.ReadChangesAsync(repo.Root),
        ])
        // The declarations' notes are read with a file's blocks, not with the whole map.
        for (const entry of Object.values(architecture.files)) delete entry.notes
        SendJson(response, 200, {
            repo: this.InfoOf(workspace),
            fingerprint: snapshot.fingerprint,
            files: snapshot.files,
            architecture,
            edges: snapshot.edges,
            lines: snapshot.lines,
            symbols: snapshot.symbols,
            stamps: snapshot.stamps,
            importNames: snapshot.importNames,
            changes: changes.files,
        }, request)
    }

    private InfoOf(workspace: Workspace): IWorkspaceInfo & { chat: boolean }
    {
        return { ...workspace.Info, chat: this.api.HasChat && !workspace.pinned }
    }

    private async SwitchRepoAsync(request: IncomingMessage, response: ServerResponse, workspace: Workspace): Promise<void>
    {
        const refusal = RefuseWrite(request, this.allowWrites)
        if (refusal !== null)
        {
            SendJson(response, 403, { error: refusal })
            return
        }
        let requestBody: Record<string, unknown>
        try { requestBody = await ReadJsonAsync(request) }
        catch (error)
        {
            SendJson(response, 400, { error: (error as Error).message })
            return
        }
        if (typeof requestBody.path !== 'string' || requestBody.path.trim() === '')
        {
            SendJson(response, 400, { error: 'Give the folder to open as "path".' })
            return
        }
        try
        {
            if (workspace.pinned)
            {
                SendJson(response, 409, { error: 'This page reads the repository it was opened with (?repo=), so it cannot switch.' })
                return
            }
            const info = await workspace.SwitchAsync(requestBody.path)
            console.log(`Codespace now reading ${info.name} at ${info.root}`)
            SendJson(response, 200, info)
        }
        catch (error)
        {
            SendJson(response, 400, { error: `${requestBody.path.trim()} could not be opened: ${(error as Error).message}` })
        }
    }

    private async SendBrowseAsync(response: ServerResponse, path: string | null, workspace: Workspace): Promise<void>
    {
        const target = Workspace.ResolvePath(path === null || path.trim() === '' ? workspace.repo.Root : path)
        try
        {
            const entries = await readdir(target, { withFileTypes: true })
            const entryNames = new Set(entries.map((entry) => entry.name))
            const parent = resolve(target) === resolve(target, '..') ? null : resolve(target, '..')
            const folders = entries
                .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
                .map((entry) => ({ name: entry.name, path: join(target, entry.name) }))
                .sort((first, second) => first.name.localeCompare(second.name))
                .slice(0, MaxBrowseFolders)
            const repository = entryNames.has('.git') || entryNames.has(CodespaceFolder)
            SendJson(response, 200, { path: target, parent, repository, folders })
        }
        catch (error)
        {
            SendJson(response, 400, { error: `${target} cannot be listed: ${(error as Error).message}` })
        }
    }

    private static async BuildStampAsync(publicRoot: string): Promise<string>
    {
        const fileNames = await readdir(publicRoot, { recursive: true })
        let newest = 0
        for (const name of fileNames)
        {
            try
            {
                const fileInfo = await stat(join(publicRoot, name))
                if (fileInfo.isFile()) newest = Math.max(newest, Math.trunc(fileInfo.mtimeMs))
            }
            catch
            {
                // A file removed while the folder is being read does not change the stamp.
            }
        }
        return newest.toString(36)
    }

    private async SendSourceAsync(response: ServerResponse, path: string | null, workspace: Workspace): Promise<void>
    {
        if (path === null)
        {
            SendJson(response, 400, { error: 'path is required' })
            return
        }

        try
        {
            const fileText = await workspace.repo.ReadFileAsync(path)
            response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
            response.end(fileText)
        }
        catch (error)
        {
            const message = (error as Error).message
            SendJson(response, message === 'Forbidden' ? 403 : 404, { error: message })
        }
    }

    private static async NotesOfAsync(workspace: Workspace, path: string, files: readonly string[]): Promise<Record<string, string> | undefined>
    {
        return (await Architecture.ReadAsync(workspace.repo.Root, files)).files[path]?.notes
    }

    private async SendDiffAsync(response: ServerResponse, asked: string[], workspace: Workspace): Promise<void>
    {
        const wanted = CleanPaths(asked, DiffPathLimit)
        if (wanted === null)
        {
            SendJson(response, 400, { error: `path (repeated) takes 1 to ${DiffPathLimit} file paths` })
            return
        }
        const known = new Set(await workspace.repo.ListFilesAsync())
        const files: { path: string; diff: string; truncated: boolean }[] = []
        const unknown: string[] = []
        for (const path of wanted)
        {
            if (!known.has(path))
            {
                unknown.push(path)
                continue
            }
            let diff = ''
            try
            {
                diff = (await Run('git', ['-C', workspace.repo.Root, 'diff', '--relative', 'HEAD', '--', path], { maxBuffer: 32 * 1024 * 1024 })).stdout
            }
            catch
            {
                /* outside git, or no HEAD yet: no diff */
            }
            const bytes = Buffer.from(diff)
            const truncated = bytes.length > DiffByteLimit
            files.push({ path, diff: truncated ? bytes.subarray(0, DiffByteLimit).toString('utf8') : diff, truncated })
        }
        SendJson(response, 200, { files, unknown })
    }

    private async SendBlocksAsync(response: ServerResponse, path: string | null, workspace: Workspace): Promise<void>
    {
        if (path === null || path.trim() === '')
        {
            SendJson(response, 400, { error: 'path is required' })
            return
        }

        try
        {
            const fileText = await workspace.repo.ReadFileAsync(path)
            const files = await workspace.repo.ListFilesAsync()
            const known = new Set(files)
            const notes = await Server.NotesOfAsync(workspace, path, files)
            // Each block carries the files its own text imports, so a chosen block can show its wires,
            // and the notes the architecture file keeps on it.
            SendJson(response, 200, Blocks.Read(path, fileText, (specifier) => Graph.ResolveImport(path, specifier, known), notes))
        }
        catch (error)
        {
            const message = (error as Error).message
            SendJson(response, message === 'Forbidden' ? 403 : 404, { error: message })
        }
    }

    private async SendBlockOutlineAsync(response: ServerResponse, asked: string[], workspace: Workspace): Promise<void>
    {
        const wanted = CleanPaths(asked, BlockOutlineLimit)
        if (wanted === null)
        {
            SendJson(response, 400, { error: `path (repeated) takes 1 to ${BlockOutlineLimit} file paths` })
            return
        }
        const outline: Record<string, { kind: string; start: number; end: number }[]> = {}
        for (const path of wanted)
        {
            try
            {
                const report = Blocks.Read(path, await workspace.repo.ReadFileAsync(path))
                outline[path] = report.blocks.map((block) => ({ kind: block.kind, start: block.line, end: block.endLine }))
            }
            catch
            {
                /* a missing or unreadable file has no outline
                the page keeps its plain box */
            }
        }
        SendJson(response, 200, outline)
    }

    private async SendBlockSummariesAsync(request: IncomingMessage, response: ServerResponse, workspace: Workspace): Promise<void>
    {
        const refusal = RefuseWrite(request, this.allowWrites)
        if (refusal !== null)
        {
            SendJson(response, 403, { error: refusal })
            return
        }
        if (request.method !== 'POST')
        {
            SendJson(response, 405, { error: 'The block summaries take POST.' })
            return
        }

        let requestBody: Record<string, unknown>
        try { requestBody = await ReadJsonAsync(request) }
        catch (error)
        {
            SendJson(response, 400, { error: (error as Error).message })
            return
        }
        const filePath = typeof requestBody.path === 'string' ? requestBody.path : ''

        let fileText: string
        try { fileText = await workspace.repo.ReadFileAsync(filePath) }
        catch (error)
        {
            const message = (error as Error).message
            SendJson(response, message === 'Forbidden' ? 403 : 404, { error: message })
            return
        }

        const notes = await Server.NotesOfAsync(workspace, filePath, await workspace.repo.ListFilesAsync())
        const report = Blocks.Read(filePath, fileText, undefined, notes)
        const lines = fileText.split('\n')
        const wanted = report.blocks.filter((block) => block.fromComment === false).slice(0, MaxBlocks)
        if (wanted.length === 0)
        {
            SendJson(response, 200, { ok: true, summaries: {} })
            return
        }

        const settings = ReadModelSettings(process.env)
        if (settings.apiKey === undefined)
        {
            SendJson(response, 503, { error: 'No model is configured, so these blocks keep a plain description of their shape.' })
            return
        }

        const requests = wanted.map((block, index) =>
        {
            return {
                id: `b${index}`, kind: block.kind, name: block.name, line: block.line, endLine: block.endLine,
                code: lines.slice(block.line - 1, block.endLine).join('\n'),
            }
        })
        try
        {
            const answers = await SummarizeBlocksAsync(requests, settings)
            const summaries: Record<string, string> = {}
            for (const [index, block] of wanted.entries())
            {
                const summary = answers[`b${index}`]
                if (summary !== undefined) summaries[block.name + '@' + block.line] = summary
            }
            SendJson(response, 200, { ok: true, summaries })
        }
        catch (error)
        {
            SendJson(response, 502, { error: (error as Error).message })
        }
    }

    private async SendStaticAsync(request: IncomingMessage, response: ServerResponse, pathname: string): Promise<void>
    {
        // Babylon is served from the installed package at one fixed address. Its ETag makes an unchanged
        // build a 304, and an upgrade is picked up on the next revalidation, with no version in the page.
        if (pathname === '/vendor/babylon.js')
        {
            await this.SendFileAsync(request, response, join(BabylonRoot, 'babylon.js'), 'no-cache')
            return
        }

        const requested = pathname === '/' ? 'index.html' : pathname.slice(1)
        const filePath = resolve(this.publicRoot, normalize(requested))

        if (filePath !== this.publicRoot && !filePath.startsWith(this.publicRoot + sep))
        {
            SendJson(response, 403, { error: 'Forbidden' })
            return
        }

        // The page's own files are small and change with every build, so they are never stored: a proxy
        // in front, such as Cloudflare, may turn `no-cache` into hours of browser caching, and a phone
        // would then run old scripts against a new page. `no-store` is passed through unchanged.
        await this.SendFileAsync(request, response, filePath, 'no-store')
    }

    private async SendFileAsync(request: IncomingMessage, response: ServerResponse, filePath: string, cacheControl: string): Promise<void>
    {
        try
        {
            const fileInfo = await stat(filePath)
            if (!fileInfo.isFile()) throw new Error('Not a file')
            const etag = `"${fileInfo.size.toString(16)}-${Math.trunc(fileInfo.mtimeMs).toString(16)}"`
            const extension = extname(filePath).toLowerCase()
            const headers: Record<string, string> = {
                'Content-Type': ContentTypes[extension] ?? 'application/octet-stream',
                'Cache-Control': cacheControl,
                ETag: etag,
                Vary: 'Accept-Encoding',
            }
            if (request.headers['if-none-match'] === etag)
            {
                response.writeHead(304, headers)
                response.end()
                return
            }

            const accepted = String(request.headers['accept-encoding'] ?? '')
            let encoding: string | null = null
            if (Compressible.has(extension) && /\bbr\b/.test(accepted)) encoding = 'br'
            else if (Compressible.has(extension) && /\bgzip\b/.test(accepted)) encoding = 'gzip'
            let fileBody: Buffer
            if (encoding === null) fileBody = await readFile(filePath)
            else
            {
                const key = `${encoding}:${filePath}`
                const cached = this.compressed.get(key)
                if (cached !== undefined && cached.etag === etag) fileBody = cached.body
                else
                {
                    const raw = await readFile(filePath)
                    fileBody = encoding === 'br' ? await BrotliAsync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }) : await GzipAsync(raw)
                    this.compressed.set(key, { etag, body: fileBody })
                }
                headers['Content-Encoding'] = encoding
            }
            response.writeHead(200, headers)
            response.end(fileBody)
        }
        catch
        {
            SendJson(response, 404, { error: 'Not found' })
        }
    }

    private static async ReadChangesAsync(root: string): Promise<{ files: Record<string, number> }>
    {
        try
        {
            const { stdout } = await Run('git', ['-C', root, 'diff', '--numstat', '--relative', 'HEAD'], { maxBuffer: 32 * 1024 * 1024 })
            const files: Record<string, number> = {}
            for (const line of stdout.split('\n'))
            {
                const [added, deleted, ...pathParts] = line.split('\t')
                if (pathParts.length === 0 || !/^\d+$/.test(added!) || !/^\d+$/.test(deleted!)) continue
                const path = pathParts.join('\t')
                const count = Number(added) + Number(deleted)
                if (count > 0) files[path] = count
            }
            return { files }
        }
        catch
        {
            return { files: {} }
        }
    }
}

// First we read the repository from --repo or CODESPACE_REPO, defaulting to the
// current folder; then the port and host, and finally we start the server. Only when
// started as a program, so importing this module never binds a port.
const started = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (started)
{
    // Codespace's own settings, such as the chat's model, come from a .env beside it when there is one.
    const envFile = join(import.meta.dirname, '..', '..', '.env')
    if (existsSync(envFile)) process.loadEnvFile(envFile)
    const args = process.argv.slice(2)
    const repoArg = ReadOption(args, '--repo') ?? process.env.CODESPACE_REPO ?? process.cwd()
    const port = Number(ReadOption(args, '--port') ?? process.env.PORT ?? 5190)
    const host = process.env.HOST ?? '0.0.0.0'
    const publicRoot = join(import.meta.dirname, '..', '..', 'public')
    const allowWrites = args.includes('--allow-writes') || process.env.CODESPACE_ALLOW_WRITES === '1'
    const withChat = !args.includes('--no-chat') && process.env.CODESPACE_CHAT !== '0'
    await Server.StartAsync(repoArg, publicRoot, port, host, allowWrites, withChat)
}
