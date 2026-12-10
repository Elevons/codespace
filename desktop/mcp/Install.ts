import { cp, chmod, copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'

// One coding agent the installer knows how to reach: the executables that reveal it on PATH, a
// folder or file whose presence reveals it too, and the JSON file that holds its MCP servers.
export interface IAgentSpec
{
    id: string
    name: string
    binaries: readonly string[]
    marker: string
    config: string
}

export interface IAgentCommand
{
    command: string
    args: string[]
}

export interface IInstallOutcome
{
    agent: IAgentSpec
    config: string
}

export const Agents: readonly IAgentSpec[] = [
    { id: 'claude', name: 'Claude Code', binaries: ['claude'], marker: '.claude.json', config: '.claude.json' },
    { id: 'cursor', name: 'Cursor', binaries: ['cursor'], marker: '.cursor', config: '.cursor/mcp.json' },
]

export const ServerName = 'codespace'

// The folder a packaged app copies itself into, so an agent's config points at a path that outlives
// one run of an AppImage.
export const StableFolder = join('.codespace', 'agent')

export function FindOnPath(names: readonly string[], pathValue: string): string | null
{
    for (const folder of pathValue.split(delimiter))
    {
        if (folder === '')
        {
            continue
        }
        for (const name of names)
        {
            const file = join(folder, name)
            if (existsSync(file))
            {
                return file
            }
        }
    }
    return null
}

export function DetectAgents(home: string, pathValue: string): IAgentSpec[]
{
    const found: IAgentSpec[] = []
    for (const agent of Agents)
    {
        const binary = FindOnPath(agent.binaries, pathValue)
        if (binary !== null || existsSync(join(home, agent.marker)))
        {
            found.push(agent)
        }
    }
    return found
}

export function Describe(agent: IAgentSpec, home: string): string
{
    return `${agent.name} — ${join(home, agent.config)}`
}

// Writes the entry, keeping every other server the agent already had.
export async function InstallAsync(agent: IAgentSpec, home: string, server: IAgentCommand): Promise<IInstallOutcome>
{
    const file = join(home, agent.config)
    let data: Record<string, unknown> = {}
    if (existsSync(file))
    {
        data = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    }
    const servers = (data.mcpServers ?? {}) as Record<string, unknown>
    servers[ServerName] = { command: server.command, args: server.args }
    data.mcpServers = servers
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify(data, null, 2)}\n`)
    return { agent, config: file }
}

// Copies a binary over its destination, even when that destination is currently executing. Writing
// onto a busy binary fails with ETXTBSY, so the copy lands beside it and a rename swaps the
// directory entry; a running process keeps the old inode and is unharmed.
export async function ReplaceAsync(from: string, to: string): Promise<void>
{
    const staged = `${to}.${process.pid}.tmp`
    await copyFile(from, staged)
    await chmod(staged, 0o755)
    await rename(staged, to)
}

// Copies the running Node, the MCP, its modules, and the map server into the stable folder, then
// describes the server an agent should launch.
export async function StageAgentAsync(home: string): Promise<IAgentCommand>
{
    const root = join(home, StableFolder)
    await mkdir(root, { recursive: true })

    const node = join(root, process.platform === 'win32' ? 'node.exe' : 'node')
    await ReplaceAsync(process.execPath, node)

    const here = import.meta.dirname
    const desktop = resolve(here, '..')
    await cp(join(desktop, 'node_modules'), join(root, 'node_modules'), { recursive: true })
    await cp(here, join(root, 'mcp'), { recursive: true })

    // A packaged app keeps the server beside the MCP. An AppImage's folder vanishes each run, so it is
    // copied; a deb or rpm install keeps a stable path that the config can name directly.
    const codespace = resolve(here, '..', '..', 'codespace')
    const args = ['--disable-warning=ExperimentalWarning', '--experimental-transform-types', join(root, 'mcp', 'Main.ts')]
    if (existsSync(join(codespace, 'src', 'server', 'Server.ts')))
    {
        const ephemeral = codespace.startsWith(tmpdir())
        const target = ephemeral ? join(root, 'codespace') : codespace
        if (ephemeral)
        {
            await cp(codespace, target, { recursive: true })
        }
        args.push('--codespace', target)
    }

    return { command: node, args }
}

interface IInstallOptions
{
    home: string
    pathValue: string
    write: boolean
    json: boolean
}

function ParseOptions(args: string[]): IInstallOptions
{
    const home = ReadOption(args, '--home') ?? homedir()
    return {
        home,
        pathValue: ReadOption(args, '--path') ?? (process.env.PATH ?? ''),
        write: args.includes('--yes'),
        json: args.includes('--json'),
    }
}

function ReadOption(args: string[], name: string): string | undefined
{
    const equals = args.find((argument) => argument.startsWith(`${name}=`))
    if (equals !== undefined)
    {
        return equals.slice(name.length + 1)
    }
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
}

export async function RunAsync(options: IInstallOptions): Promise<string>
{
    const agents = DetectAgents(options.home, options.pathValue)
    if (agents.length === 0)
    {
        return 'No coding agent was found on this machine.'
    }
    if (!options.write)
    {
        return `Found:\n${agents.map((agent) => `  ${Describe(agent, options.home)}`).join('\n')}`
    }

    const server = await StageAgentAsync(options.home)
    const lines: string[] = []
    for (const agent of agents)
    {
        const outcome = await InstallAsync(agent, options.home, server)
        lines.push(`  ${outcome.agent.name} — ${outcome.config}`)
    }
    return `Connected Codespace to:\n${lines.join('\n')}\n\nStart the app, or run the map, then ask your agent about a repository.`
}

const started = process.argv[1] !== undefined && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href
if (started)
{
    const options = ParseOptions(process.argv.slice(2))
    RunAsync(options).then((message) =>
    {
        process.stdout.write(options.json ? `${JSON.stringify({ message })}\n` : `${message}\n`)
    }).catch((error: unknown) =>
    {
        process.stderr.write(`${(error as Error).message}\n`)
        process.exit(1)
    })
}
