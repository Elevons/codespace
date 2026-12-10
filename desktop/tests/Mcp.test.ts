import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { Bridge } from '../mcp/Bridge.ts'
import { Host } from '../mcp/Host.ts'
import { MapTools } from '../../src/server/Tools.ts'

const CodespaceRoot = resolve(import.meta.dirname, '..', '..')

const MainFile = resolve(import.meta.dirname, '..', 'mcp', 'Main.ts')

async function BuildFixtureAsync(): Promise<string>
{
    const root = await mkdtemp(join(tmpdir(), 'codespace-desktop-repo-'))
    const files: Record<string, string> = {
        'src/a.ts': "import { b } from './b.ts'\nexport const a = b\n",
        'src/b.ts': 'export const b = 1\n',
        '.codespace/architecture.json': JSON.stringify({ layers: ['base'], subsystems: {}, files: {} }),
    }
    for (const [path, text] of Object.entries(files))
    {
        await mkdir(dirname(join(root, path)), { recursive: true })
        await writeFile(join(root, path), text)
    }
    return root
}

function TextOf(reply: unknown): string
{
    const content = (reply as { content: { type: string, text?: string }[] }).content
    return content.map((part) => part.text ?? '').join('')
}

test('The MCP server lists the map tools and forwards calls to the live map', async () =>
{
    const root = await BuildFixtureAsync()
    const desktopFile = join(root, 'desktop.json')
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--experimental-transform-types', MainFile, '--repo', root, '--no-attach', '--codespace', CodespaceRoot],
        env: { ...process.env, CODESPACE_DESKTOP_FILE: desktopFile } as Record<string, string>,
        stderr: 'ignore',
    })
    const client = new Client({ name: 'test', version: '0.0.0' })
    try
    {
        await client.connect(transport)

        const listed = await client.listTools()
        assert.deepEqual(listed.tools.map((tool) => tool.name), MapTools.map((tool) => tool.name))

        const repo = await client.callTool({ name: 'repo', arguments: {} })
        assert.notEqual(repo.isError, true)
        assert.match(TextOf(repo), /^Map: http:\/\//)

        const shown = await client.callTool({ name: 'show', arguments: { title: 'A route', files: [{ path: 'src/a.ts', note: 'First.' }] } })
        assert.notEqual(shown.isError, true, TextOf(shown))

        const missing = await client.callTool({ name: 'no_such_tool', arguments: {} })
        assert.equal(missing.isError, true)
    }
    finally
    {
        await client.close()
        await rm(root, { recursive: true, force: true })
    }
})

test('A forwarded call reports activity to the map without the model asking', async () =>
{
    const root = await BuildFixtureAsync()
    const desktopFile = join(root, 'desktop.json')
    process.env.CODESPACE_DESKTOP_FILE = desktopFile
    const started = await Host.StartAsync({ repo: root, codespace: CodespaceRoot, attach: false })
    try
    {
        const bridge = await Bridge.LoadAsync({ baseUrl: started.baseUrl, repoQuery: started.repoQuery, viewerUrl: started.viewerUrl })
        const reply = await bridge.CallAsync('source', { path: 'src/a.ts' })
        assert.notEqual(reply.isError, true)

        const activity = await (await fetch(`${started.baseUrl}/api/activity`)).json() as { trail: { kind: string, paths: string[] }[] }
        const row = [...activity.trail].reverse().find((item) => item.paths.includes('src/a.ts'))
        assert.equal(row?.kind, 'read')
    }
    finally
    {
        started.Stop()
        delete process.env.CODESPACE_DESKTOP_FILE
        await rm(root, { recursive: true, force: true })
    }
})

test('The bridge refuses a tool whose shape it does not know', () =>
{
    const known = MapTools[0]!
    assert.equal(Bridge.ValidateTool(JSON.parse(JSON.stringify(known))).name, known.name)
    assert.throws(() => Bridge.ValidateTool({ ...known, surprise: true }), /surprise/)
})

test('A second repository attaches to a running map and is named with ?repo=', async () =>
{
    const first = await BuildFixtureAsync()
    const second = await BuildFixtureAsync()
    const desktopFile = join(first, 'desktop.json')
    process.env.CODESPACE_DESKTOP_FILE = desktopFile
    const started = await Host.StartAsync({ repo: first, codespace: CodespaceRoot, attach: false })
    try
    {
        await writeFile(desktopFile, JSON.stringify({ port: Number(new URL(started.baseUrl).port), pid: process.pid, repo: first }))

        const same = await Host.StartAsync({ repo: first, codespace: CodespaceRoot, attach: true })
        assert.equal(same.baseUrl, started.baseUrl)
        assert.equal(same.repoQuery, null)

        const other = await Host.StartAsync({ repo: second, codespace: CodespaceRoot, attach: true })
        assert.equal(other.baseUrl, started.baseUrl)
        assert.equal(other.repoQuery, second)
        assert.ok(other.viewerUrl.includes(`?repo=${encodeURIComponent(second)}`))
    }
    finally
    {
        started.Stop()
        delete process.env.CODESPACE_DESKTOP_FILE
        await rm(first, { recursive: true, force: true })
        await rm(second, { recursive: true, force: true })
    }
})

test('An agent with no repository follows the one the app has open', async () =>
{
    const root = await BuildFixtureAsync()
    const desktopFile = join(root, 'desktop.json')
    process.env.CODESPACE_DESKTOP_FILE = desktopFile
    const started = await Host.StartAsync({ repo: root, codespace: CodespaceRoot, attach: false })
    try
    {
        await writeFile(desktopFile, JSON.stringify({ port: Number(new URL(started.baseUrl).port), pid: process.pid, repo: root }))

        const followed = await Host.StartAsync({ codespace: CodespaceRoot, attach: true })
        assert.equal(followed.baseUrl, started.baseUrl)
        assert.equal(followed.repoQuery, null)
        assert.equal(followed.viewerUrl, `${started.baseUrl}/`)
    }
    finally
    {
        started.Stop()
        delete process.env.CODESPACE_DESKTOP_FILE
        await rm(root, { recursive: true, force: true })
    }
})
