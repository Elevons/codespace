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

export function makeTemp(prefix: string): Promise<string>
{
    return mkdtemp(join(tmpdir(), prefix))
}

export async function removeTemp(...roots: string[]): Promise<void>
{
    await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })))
}

export async function makePublicRoot(prefix: string, html = '<!doctype html><title>Map</title>'): Promise<string>
{
    const root = await makeTemp(prefix)
    await writeFile(join(root, 'index.html'), html)
    return root
}

const Run = promisify(execFile)

const GitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }

export async function git(root: string, ...args: string[]): Promise<void>
{
    await Run('git', ['-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${join(root, '.git', 'no-hooks')}`, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', '-C', root, ...args], { env: GitEnv })
}

export async function hasGit(): Promise<boolean>
{
    try
    {
        await Run('git', ['--version'], { env: GitEnv })
        return true
    }
    catch
    {
        return false
    }
}

export async function makeRepo(files: Record<string, string>, prefix = 'codespace-repo-'): Promise<string>
{
    const root = await makeTemp(prefix)

    for (const [filePath, text] of Object.entries(files))
    {
        await mkdir(dirname(join(root, filePath)), { recursive: true })
        await writeFile(join(root, filePath), text)
    }

    return root
}

interface IApiHandle
{
    port: number
    workspace: Workspace
    api: Api
    stop: () => Promise<void>
}

export async function startApi(root: string, options: { allowWrites?: boolean, cli?: string, chat?: Chat | null } = {}): Promise<IApiHandle>
{
    const workspace = await Workspace.OpenAsync(root)
    const workspaces = new Workspaces(workspace)
    const api = new Api(options.allowWrites ?? false, options.cli ?? 'src/cli/Cli.ts', options.chat ?? null)
    const server: Server = createServer((incomingRequest, serverResponse) =>
    {
        const requestUrl = new URL(incomingRequest.url!, 'http://localhost')
        workspaces.ForAsync(requestUrl.searchParams.get('repo'))
            .then((chosen) => api.HandleAsync(incomingRequest, serverResponse, requestUrl, chosen))
            .then((handled) =>
            {
                if (!handled)
                {
                    serverResponse.writeHead(404)
                    serverResponse.end()
                }
            })
            .catch((error) =>
            {
                serverResponse.writeHead(500)
                serverResponse.end(String(error))
            })
    })

    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const port = (server.address() as AddressInfo).port
    return { port, workspace, api, stop: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); workspaces.Close() }) }
}

interface IServerHandle
{
    port: number
    workspace: Workspace
    stop: () => Promise<void>
}

export async function startServer(repoRoot: string, publicRoot: string, options: { allowWrites?: boolean, mapUrl?: string, withChat?: boolean } = {}): Promise<IServerHandle>
{
    const workspace = await Workspace.OpenAsync(repoRoot)
    const agentDir = options.withChat === true ? await makeTemp('codespace-agent-') : undefined
    const { http } = await CodespaceServer.CreateAsync(workspace, publicRoot, options.allowWrites ?? false, options.mapUrl ?? 'http://localhost:5190', options.withChat ?? false, agentDir)

    await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
    const port = (http.address() as AddressInfo).port
    return { port, workspace, stop: () => new Promise((done) => { http.closeAllConnections(); http.close(() => { (agentDir === undefined ? Promise.resolve() : removeTemp(agentDir)).then(() => done()) }); workspace.Close() }) }
}

interface IResponse
{
    status: number
    headers: Record<string, string | string[] | undefined>
    body: any
    text: string
}

export function request(port: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<IResponse>
{
    return new Promise((done, fail) =>
    {
        const text = body === undefined ? undefined : JSON.stringify(body)
        const clientRequest = httpRequest({ host: '127.0.0.1', port, method, path, headers: { ...(text !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (response) =>
        {
            const chunks: Buffer[] = []
            response.on('data', (chunk) => chunks.push(chunk as Buffer))
            response.on('end', () =>
            {
                const raw = Buffer.concat(chunks).toString('utf8')
                const json = (response.headers['content-type'] ?? '').includes('application/json')
                done({ status: response.statusCode!, headers: response.headers, body: json && raw !== '' ? JSON.parse(raw) : null, text: raw })
            })
        })

        clientRequest.on('error', fail)
        clientRequest.end(text)
    })
}

export function send(port: number, path: string, headers: Record<string, string> = {}): Promise<IResponse>
{
    return request(port, 'GET', path, undefined, headers)
}

export function raw(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number, headers: Record<string, string | string[] | undefined>, body: Buffer }>
{
    return new Promise((done, fail) =>
    {
        const clientRequest = httpRequest({ host: '127.0.0.1', port, method: 'GET', path, headers }, (response) =>
        {
            const chunks: Buffer[] = []
            response.on('data', (chunk) => chunks.push(chunk as Buffer))
            response.on('end', () => done({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }))
        })

        clientRequest.on('error', fail)
        clientRequest.end()
    })
}

export function watchStream(port: number, path: string, messages: string[]): ClientRequest
{
    const clientRequest = httpRequest({ host: '127.0.0.1', port, path }, (response) => response.on('data', (chunk) => messages.push(String(chunk))))
    clientRequest.on('error', () => undefined)
    return clientRequest
}

export const ChatSettings = { baseUrl: 'http://model.test', model: 'test', apiKey: 'key', keySource: 'test', contextWindow: 1000, maxTokens: 100 }

export const ChatStateKeys = ['busy', 'chats', 'current', 'lines', 'model', 'problem']

export async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void>
{
    const startedAt = Date.now()

    while (!check())
    {
        if (Date.now() - startedAt > timeoutMs)
        {
            throw new Error('Timed out waiting for the stream')
        }

        await new Promise((done) => setTimeout(done, 10))
    }
}

// A stand-in for the pi agent session the chat opens, so a test can drive the chat without a model.
export interface IFakeSession
{
    sessionId: string
    messages: readonly unknown[]
    prompts: string[]
    aborted: boolean
    disposed: boolean
    prompt: (text: string) => Promise<void>
    abort: () => Promise<void>
    dispose: () => void
    subscribe: () => undefined
    agent: { state: { errorMessage: string | undefined } }
}

export function FakeSession(prompt: () => Promise<void>, messages: readonly unknown[] = []): IFakeSession
{
    const prompts: string[] = []
    const result: IFakeSession = {
        sessionId: 'test-session',
        messages,
        prompts,
        aborted: false,
        disposed: false,
        prompt: async (text: string) => { prompts.push(text); await prompt() },
        abort: async () => { result.aborted = true },
        dispose: () => { result.disposed = true },
        subscribe: () => undefined,
        agent: { state: { errorMessage: undefined as string | undefined } },
    }
    return result
}
