import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DetectAgents, FindOnPath, InstallAsync, ReplaceAsync, RunAsync, type IAgentCommand } from '../mcp/Install.ts'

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
        const message = await RunAsync({ home, pathValue: '', write: false, json: false })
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
    const target = join(folder, 'node')
    try
    {
        // Lay down the binary, then run it, so the destination file is busy exactly as it is when an
        // agent keeps a previously installed MCP alive.
        await ReplaceAsync(process.execPath, target)
        const child = spawn(target, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore' })
        try
        {
            await new Promise((resolve) => setTimeout(resolve, 400))
            await ReplaceAsync(process.execPath, target)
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
