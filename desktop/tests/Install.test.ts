import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Agents, DetectAgents, FindOnPath, InstallAsync, IsEphemeralPath, RunAsync, StageNodeAsync, UninstallAsync, type IAgentCommand } from '../mcp/Install.ts'

async function HomeAsync(): Promise<string>
{
    return mkdtemp(join(tmpdir(), 'codespace-agent-home-'))
}

const Server: IAgentCommand = { command: '/home/jordan/.codespace/agent/node', args: ['--experimental-transform-types', 'Main.ts', '--repo', '.'] }

test('A folder marker or a PATH binary reveals an agent', async () =>
{
    const home = await HomeAsync()
    const bin = await mkdtemp(join(tmpdir(), 'codespace-agent-bin-'))
    try
    {
        await mkdir(join(home, '.cursor'), { recursive: true })
        await writeFile(join(bin, 'claude'), '')
        const found = DetectAgents(home, bin)
        assert.deepEqual(found.map((agent) => agent.id).sort(), ['claude', 'cursor'])
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
        await rm(bin, { recursive: true, force: true })
    }
})

test('Nothing is found on a bare home and an empty PATH', async () =>
{
    const home = await HomeAsync()
    try
    {
        assert.deepEqual(DetectAgents(home, ''), [])
        assert.equal(FindOnPath(['claude'], ''), null)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Installing writes the entry and keeps the servers that were there', async () =>
{
    const home = await HomeAsync()
    try
    {
        await mkdir(join(home, '.cursor'), { recursive: true })
        await writeFile(join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' } } }))
        const [cursor] = DetectAgents(home, '')
        const outcome = await InstallAsync(cursor!, home, Server)

        const written = JSON.parse(await readFile(outcome.config, 'utf8')) as { mcpServers: Record<string, IAgentCommand> }
        assert.deepEqual(Object.keys(written.mcpServers).sort(), ['codespace', 'other'])
        assert.equal(written.mcpServers.codespace!.command, Server.command)
        assert.deepEqual(written.mcpServers.codespace!.args, Server.args)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('A dry run lists the agents and writes nothing', async () =>{
    const home = await HomeAsync()
    try
    {
        await mkdir(join(home, '.cursor'), { recursive: true })
        const message = await RunAsync({ home, pathValue: '', write: false, remove: false, json: false })
        assert.match(message, /Cursor/)
        await assert.rejects(readFile(join(home, '.cursor', 'mcp.json'), 'utf8'))
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Staging over a copy of Node that is running still succeeds', async () =>
{
    const folder = await mkdtemp(join(tmpdir(), 'codespace-busy-'))
    try
    {
        // Lay down the binary, then run it, so the destination file is busy exactly as it is when an
        // agent keeps a previously installed MCP alive.
        const plain = await StageNodeAsync(folder)
        const child = spawn(plain, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore' })
        try
        {
            await new Promise((resolve) => setTimeout(resolve, 400))
            const again = await StageNodeAsync(folder)
            assert.ok(existsSync(again), 'a runnable Node is handed back while the other copy runs')
        }
        finally
        {
            child.kill()
        }
    }
    finally
    {
        await rm(folder, { recursive: true, force: true })
    }
})

test('A node that cannot be replaced is kept under a versioned name, and a real fault still rises', async () =>
{
    const folder = await mkdtemp(join(tmpdir(), 'codespace-busy-'))
    const plain = join(folder, process.platform === 'win32' ? 'node.exe' : 'node')
    // A locked plain node is refused, as Windows refuses it; the versioned name is written instead.
    const refused = async (_from: string, to: string): Promise<void> =>
    {
        if (to === plain)
        {
            const error = new Error('EPERM: operation not permitted, rename') as NodeJS.ErrnoException
            error.code = 'EPERM'
            throw error
        }
        await writeFile(to, 'a stand-in for the binary')
    }
    try
    {
        const path = await StageNodeAsync(folder, refused)
        assert.equal(path, join(folder, `node-${process.versions.node}${process.platform === 'win32' ? '.exe' : ''}`))
        await assert.rejects(StageNodeAsync(folder, async () => { throw new Error('a real fault') }), /a real fault/)
    }
    finally
    {
        await rm(folder, { recursive: true, force: true })
    }
})

test('Mounted DMGs, translocated downloads, and temp mounts count as ephemeral paths', () =>
{
    assert.equal(IsEphemeralPath('/tmp/mount/codespace', '/tmp'), true)
    assert.equal(IsEphemeralPath('/Volumes/Codespace/Codespace.app/Contents/Resources/codespace', '/tmp'), true)
    assert.equal(IsEphemeralPath('/private/var/folders/aa/bb/T/AppTranslocation/1234/d/Codespace.app/Contents/Resources/codespace', '/tmp'), true)
    assert.equal(IsEphemeralPath('/Applications/Codespace.app/Contents/Resources/codespace', '/tmp'), false)
})

function Spec(id: string)
{
    return Agents.find((agent) => agent.id === id)!
}

test('Codex, OpenCode, and Antigravity are revealed by their folders or binary', async () =>
{
    const home = await HomeAsync()
    const bin = await mkdtemp(join(tmpdir(), 'codespace-agent-bin-'))
    try
    {
        await mkdir(join(home, '.codex'), { recursive: true })
        await mkdir(join(home, '.config', 'opencode'), { recursive: true })
        await writeFile(join(bin, 'agy'), '')
        assert.deepEqual(DetectAgents(home, bin).map((agent) => agent.id).sort(), ['antigravity', 'codex', 'opencode'])
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
        await rm(bin, { recursive: true, force: true })
    }
})

test('Codex gets a TOML table and keeps its other tables and comments', async () =>
{
    const home = await HomeAsync()
    try
    {
        const file = join(home, '.codex', 'config.toml')
        await mkdir(join(home, '.codex'), { recursive: true })
        const before = 'model = "gpt-5"\n# my servers\n[mcp_servers.other]\ncommand = "x"\n\n[mcp_servers.codespace]\ncommand = "old"\n[mcp_servers.codespace.env]\nA = "1"\n\n[tui]\ntheme = "dark"\n'
        await writeFile(file, before)
        await InstallAsync(Spec('codex'), home, Server)
        await InstallAsync(Spec('codex'), home, Server)
        const text = await readFile(file, 'utf8')
        assert.match(text, /model = "gpt-5"\n# my servers\n\[mcp_servers\.other\]\ncommand = "x"/)
        assert.match(text, /\[tui\]\ntheme = "dark"/)
        assert.equal(text.match(/\[mcp_servers\.codespace\]/g)!.length, 1)
        assert.doesNotMatch(text, /old|codespace\.env/)
        assert.match(text, new RegExp(`command = "${Server.command}"`))
        assert.match(text, /args = \["--experimental-transform-types", "Main\.ts", "--repo", "\."\]/)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Codex creates a missing config', async () =>
{
    const home = await HomeAsync()
    try
    {
        const outcome = await InstallAsync(Spec('codex'), home, Server)
        assert.match(await readFile(outcome.config, 'utf8'), /^\[mcp_servers\.codespace\]\ncommand = /)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Codex leaves a config it cannot edit safely untouched', async () =>
{
    const home = await HomeAsync()
    try
    {
        const file = join(home, '.codex', 'config.toml')
        await mkdir(join(home, '.codex'), { recursive: true })
        for (const before of ['mcp_servers = { codespace = { command = "x" } }\n', 'note = """\n[mcp_servers.codespace]\n"""\n', 'mcp_servers.codespace.command = "x"\n'])
        {
            await writeFile(file, before)
            await assert.rejects(InstallAsync(Spec('codex'), home, Server), /left untouched/)
            assert.equal(await readFile(file, 'utf8'), before)
        }
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('OpenCode takes a local command array and keeps its other servers in either schema', async () =>
{
    const home = await HomeAsync()
    try
    {
        const file = join(home, '.config', 'opencode', 'opencode.json')
        await mkdir(join(home, '.config', 'opencode'), { recursive: true })
        const flat = { theme: 'x', mcp: { other: { type: 'local', command: ['y'] } } }
        await writeFile(file, JSON.stringify(flat))
        await InstallAsync(Spec('opencode'), home, Server)
        let written = JSON.parse(await readFile(file, 'utf8'))
        assert.equal(written.theme, 'x')
        assert.deepEqual(written.mcp.other, flat.mcp.other)
        assert.deepEqual(written.mcp.codespace, { type: 'local', command: [Server.command, ...Server.args] })

        await writeFile(file, JSON.stringify({ mcp: { servers: { other: { type: 'local', command: ['y'] } } } }))
        await InstallAsync(Spec('opencode'), home, Server)
        written = JSON.parse(await readFile(file, 'utf8'))
        assert.deepEqual(Object.keys(written.mcp.servers).sort(), ['codespace', 'other'])

        await rm(file)
        await InstallAsync(Spec('opencode'), home, Server)
        written = JSON.parse(await readFile(file, 'utf8'))
        assert.deepEqual(written.mcp.servers.codespace.command, [Server.command, ...Server.args])
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Antigravity writes mcpServers to its shared config and keeps other servers', async () =>
{
    const home = await HomeAsync()
    try
    {
        const file = join(home, '.gemini', 'config', 'mcp_config.json')
        await mkdir(join(home, '.gemini', 'config'), { recursive: true })
        await writeFile(file, JSON.stringify({ mcpServers: { other: { command: 'x' } } }))
        await InstallAsync(Spec('antigravity'), home, Server)
        const written = JSON.parse(await readFile(file, 'utf8')) as { mcpServers: Record<string, IAgentCommand> }
        assert.deepEqual(Object.keys(written.mcpServers).sort(), ['codespace', 'other'])
        assert.equal(written.mcpServers.codespace!.command, Server.command)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('A JSON config that does not parse is never overwritten', async () =>
{
    const home = await HomeAsync()
    try
    {
        const file = join(home, '.config', 'opencode', 'opencode.json')
        await mkdir(join(home, '.config', 'opencode'), { recursive: true })
        const before = '{ // comment\n "mcp": {} }'
        await writeFile(file, before)
        await assert.rejects(InstallAsync(Spec('opencode'), home, Server), /left untouched/)
        assert.equal(await readFile(file, 'utf8'), before)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Reinstalling overwrites the entry that was already there', async () =>
{
    const home = await HomeAsync()
    try
    {
        await mkdir(join(home, '.cursor'), { recursive: true })
        const [cursor] = DetectAgents(home, '')
        await InstallAsync(cursor!, home, { command: 'old-node', args: ['old'] })
        await InstallAsync(cursor!, home, Server)
        const written = JSON.parse(await readFile(join(home, '.cursor', 'mcp.json'), 'utf8')) as { mcpServers: Record<string, IAgentCommand> }
        assert.equal(written.mcpServers.codespace!.command, Server.command)
        assert.deepEqual(written.mcpServers.codespace!.args, Server.args)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Uninstalling strips the entry and keeps the other servers, in every format', async () =>
{
    const home = await HomeAsync()
    try
    {
        await mkdir(join(home, '.cursor'), { recursive: true })
        await writeFile(join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { codespace: { command: 'x' }, other: { command: 'y' } } }))
        let outcome = await UninstallAsync(Spec('cursor'), home)
        assert.equal(outcome.removed, true)
        let written = JSON.parse(await readFile(join(home, '.cursor', 'mcp.json'), 'utf8')) as { mcpServers: Record<string, unknown> }
        assert.deepEqual(Object.keys(written.mcpServers), ['other'])

        await mkdir(join(home, '.codex'), { recursive: true })
        await writeFile(join(home, '.codex', 'config.toml'), '[mcp_servers.codespace]\ncommand = "x"\n\n[mcp_servers.other]\ncommand = "y"\n\n[tui]\ntheme = "dark"\n')
        outcome = await UninstallAsync(Spec('codex'), home)
        assert.equal(outcome.removed, true)
        const toml = await readFile(join(home, '.codex', 'config.toml'), 'utf8')
        assert.doesNotMatch(toml, /codespace/)
        assert.match(toml, /\[mcp_servers\.other\]\ncommand = "y"/)
        assert.match(toml, /\[tui\]\ntheme = "dark"/)

        await mkdir(join(home, '.config', 'opencode'), { recursive: true })
        await writeFile(join(home, '.config', 'opencode', 'opencode.json'), JSON.stringify({ theme: 'x', mcp: { servers: { codespace: { type: 'local', command: ['z'] }, other: { type: 'local', command: ['y'] } } } }))
        outcome = await UninstallAsync(Spec('opencode'), home)
        assert.equal(outcome.removed, true)
        const opencode = JSON.parse(await readFile(join(home, '.config', 'opencode', 'opencode.json'), 'utf8')) as { theme: string; mcp: { servers: Record<string, unknown> } }
        assert.equal(opencode.theme, 'x')
        assert.deepEqual(Object.keys(opencode.mcp.servers), ['other'])
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Nothing to remove reports false and leaves the config as it was', async () =>
{
    const home = await HomeAsync()
    try
    {
        assert.equal((await UninstallAsync(Spec('cursor'), home)).removed, false)
        await mkdir(join(home, '.cursor'), { recursive: true })
        const before = { mcpServers: { other: { command: 'y' } } }
        await writeFile(join(home, '.cursor', 'mcp.json'), JSON.stringify(before))
        assert.equal((await UninstallAsync(Spec('cursor'), home)).removed, false)
        assert.deepEqual(JSON.parse(await readFile(join(home, '.cursor', 'mcp.json'), 'utf8')), before)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('Uninstall removes a config the install created, and refuses one it cannot edit', async () =>
{
    const home = await HomeAsync()
    try
    {
        await InstallAsync(Spec('codex'), home, Server)
        const file = join(home, '.codex', 'config.toml')
        assert.ok(existsSync(file))
        assert.equal((await UninstallAsync(Spec('codex'), home)).removed, true)
        assert.equal(existsSync(file), false)

        await mkdir(join(home, '.codex'), { recursive: true })
        const unusual = 'mcp_servers.codespace.command = "x"\n'
        await writeFile(file, unusual)
        await assert.rejects(UninstallAsync(Spec('codex'), home), /left untouched/)
        assert.equal(await readFile(file, 'utf8'), unusual)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})

test('A remove run strips each agent and clears the staged app folder', async () =>
{
    const home = await HomeAsync()
    try
    {
        await mkdir(join(home, '.cursor'), { recursive: true })
        await writeFile(join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { codespace: { command: 'x' } } }))
        await mkdir(join(home, '.codespace', 'agent'), { recursive: true })
        await writeFile(join(home, '.codespace', 'agent', 'node'), 'a stand-in for the binary')

        const message = await RunAsync({ home, pathValue: '', write: true, remove: true, json: false })
        assert.match(message, /Disconnected Codespace from/)
        assert.equal(existsSync(join(home, '.cursor', 'mcp.json')), false)
        assert.equal(existsSync(join(home, '.codespace', 'agent')), false)
    }
    finally
    {
        await rm(home, { recursive: true, force: true })
    }
})
