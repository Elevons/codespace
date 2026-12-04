import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer, request as httpRequest, type ClientRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Chat } from '../src/agent/Chat.ts'
import { Api } from '../src/server/Api.ts'
import { Server as CodespaceServer } from '../src/server/Server.ts'
import { Workspace, Workspaces } from '../src/server/Workspace.ts'

/** Makes an empty temporary repository folder, named with the given prefix. */
export function makeTemp(prefix: string): Promise<string>
{
    return mkdtemp(join(tmpdir(), prefix))
}

/** Removes one or more temporary folders, and everything under them. */
export async function removeTemp(...roots: string[]): Promise<void>
{
    await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })))
}

/** Makes a temporary public folder holding just an index page. */
export async function makePublicRoot(prefix: string, html = '<!doctype html><title>Map</title>'): Promise<string>
{
    const root = await makeTemp(prefix)
    await writeFile(join(root, 'index.html'), html)
    return root
}

const Run = promisify(execFile)

/** The environment git runs in, so a machine's own settings and hooks cannot change the result. */
const GitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }

/** Runs one git command in a repository, without signing, user config, or hooks. */
export async function git(root: string, ...args: string[]): Promise<void>
{
    await Run('git', ['-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${join(root, '.git', 'no-hooks')}`, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', '-C', root, ...args], { env: GitEnv })
}

/** Whether git is installed, so a test can skip instead of failing. */
export async function hasGit(): Promise<boolean>
{
    try { await Run('git', ['--version'], { env: GitEnv }); return true }
    catch { return false }
}

/**
 * Makes a temporary repository holding the given files.
 * @param files each repository-relative path and its text
 * @param prefix the temporary folder's prefix
 */
export async function makeRepo(files: Record<string, string>, prefix = 'codespace-repo-'): Promise<string>
{
    const root = await makeTemp(prefix)
    for (const [path, text] of Object.entries(files))
    {
        await mkdir(dirname(join(root, path)), { recursive: true })
        await writeFile(join(root, path), text)
    }
    return root
}

/** A running API over one repository, and how to call and stop it. */
export interface IApiHandle
{
    port: number
    workspace: Workspace
    api: Api
    stop: () => Promise<void>
}

/**
 * Starts the endpoints over a repository on an ephemeral local port.
 * @param root the repository folder
 * @param options the write rule, the CLI path the prompt names, and the chat to expose
 */
export async function startApi(root: string, options: { allowWrites?: boolean, cli?: string, chat?: Chat | null } = {}): Promise<IApiHandle>
{
    const workspace = await Workspace.OpenAsync(root)
    const workspaces = new Workspaces(workspace)
    let api: Api
    const server: Server = createServer((req, res) =>
    {
        const url = new URL(req.url!, 'http://localhost')
        workspaces.ForAsync(url.searchParams.get('repo'))
            .then((chosen) => api.HandleAsync(req, res, url, chosen))
            .then((handled) => { if (!handled) { res.writeHead(404); res.end() } })
            .catch((error) => { res.writeHead(500); res.end(String(error)) })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const port = (server.address() as AddressInfo).port
    api = new Api(options.allowWrites ?? false, options.cli ?? 'src/cli/Cli.ts', options.chat ?? null)
    return { port, workspace, api, stop: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); workspaces.Close() }) }
}

/** A running full server over one repository and one public folder, and how to call and stop it. */
export interface IServerHandle
{
    port: number
    workspace: Workspace
    stop: () => Promise<void>
}

/**
 * Starts the full map server on an ephemeral local port.
 * @param repoRoot the repository folder
 * @param publicRoot the folder holding the page and its assets
 * @param options the write rule, the address the chat's agent reaches the server at, and whether it runs the chat (off unless asked, and then it keeps its files in a temporary folder)
 */
export async function startServer(repoRoot: string, publicRoot: string, options: { allowWrites?: boolean, mapUrl?: string, withChat?: boolean } = {}): Promise<IServerHandle>
{
    const workspace = await Workspace.OpenAsync(repoRoot)
    const agentDir = options.withChat === true ? await makeTemp('codespace-agent-') : undefined
    const { http } = await CodespaceServer.CreateAsync(workspace, publicRoot, options.allowWrites ?? false, options.mapUrl ?? 'http://localhost:5190', options.withChat ?? false, agentDir)
    await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
    const port = (http.address() as AddressInfo).port
    return { port, workspace, stop: () => new Promise((done) => { http.closeAllConnections(); http.close(() => { (agentDir === undefined ? Promise.resolve() : removeTemp(agentDir)).then(() => done()) }); workspace.Close() }) }
}

/** One HTTP answer: the status, the headers, the parsed JSON body (or null), and the raw text. */
export interface IResponse
{
    status: number
    headers: Record<string, string | string[] | undefined>
    body: any
    text: string
}

/**
 * Sends one request, with an optional JSON body, and returns the status, headers, text, and body.
 * @param port the port the API listens on
 * @param method the HTTP method
 * @param path the request path and query
 * @param body a value to send as JSON, or undefined for none
 * @param headers headers to add, which override the JSON content type
 */
export function request(port: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<IResponse>
{
    return new Promise((done, fail) =>
    {
        const text = body === undefined ? undefined : JSON.stringify(body)
        const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...(text !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) =>
        {
            const chunks: Buffer[] = []
            res.on('data', (chunk) => chunks.push(chunk as Buffer))
            res.on('end', () =>
            {
                const raw = Buffer.concat(chunks).toString('utf8')
                const json = (res.headers['content-type'] ?? '').includes('application/json')
                done({ status: res.statusCode!, headers: res.headers, body: json && raw !== '' ? JSON.parse(raw) : null, text: raw })
            })
        })
        req.on('error', fail)
        req.end(text)
    })
}

/** Sends one GET request, returning the status, headers, text, and parsed JSON body. */
export function send(port: number, path: string, headers: Record<string, string> = {}): Promise<IResponse>
{
    return request(port, 'GET', path, undefined, headers)
}

/** Sends one GET request and returns the status, headers, and raw body, without decoding it. */
export function raw(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number, headers: Record<string, string | string[] | undefined>, body: Buffer }>
{
    return new Promise((done, fail) =>
    {
        const req = httpRequest({ host: '127.0.0.1', port, method: 'GET', path, headers }, (res) =>
        {
            const chunks: Buffer[] = []
            res.on('data', (chunk) => chunks.push(chunk as Buffer))
            res.on('end', () => done({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }))
        })
        req.on('error', fail)
        req.end()
    })
}

/** Opens a page's view event stream, collecting every message into `messages`, for a test to await. */
export function watchStream(port: number, path: string, messages: string[]): ClientRequest
{
    const req = httpRequest({ host: '127.0.0.1', port, path }, (res) => res.on('data', (chunk) => messages.push(String(chunk))))
    req.on('error', () => undefined)
    return req
}

/** The model settings a test supplies, so nothing is read from the environment. */
export const ChatSettings = { baseUrl: 'http://model.test', model: 'test', apiKey: 'key', keySource: 'test', contextWindow: 1000, maxTokens: 100 }

/** The fields a chat's state has, sorted. */
export const ChatStateKeys = ['busy', 'chats', 'current', 'lines', 'model', 'problem']

/** Waits until a predicate holds, so a stream test does not depend on a fixed sleep. */
export async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void>
{
    const start = Date.now()
    while (!check())
    {
        if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for the stream')
        await new Promise((done) => setTimeout(done, 10))
    }
}
