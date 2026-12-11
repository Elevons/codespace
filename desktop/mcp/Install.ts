import { cp, chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'

// How an agent stores its MCP servers: a JSON `mcpServers` map, Codex's TOML `mcp_servers` tables, or
// OpenCode's JSON `mcp` map.
export type ConfigFormat = 'mcpServers' | 'codex' | 'opencode'

// One coding agent the installer knows how to reach: the executables that reveal it on PATH, folders or
// files whose presence reveals it too, and the file that holds its MCP servers, in its own format.
export interface IAgentSpec
{
    id: string
    name: string
    binaries: readonly string[]
    markers: readonly string[]
    config: string
    format: ConfigFormat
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

export interface IUninstallOutcome
{
    agent: IAgentSpec
    config: string
    removed: boolean
}

// Codex, OpenCode, and Antigravity paths and schemas were checked against their docs
// (developers.openai.com/codex/mcp, opencode.ai/docs/mcp-servers, antigravity.google/docs/mcp).
// `agy` is the Antigravity CLI; its config file is shared by the CLI and the IDE.
export const Agents: readonly IAgentSpec[] = [
    { id: 'claude', name: 'Claude Code', binaries: ['claude'], markers: ['.claude.json'], config: '.claude.json', format: 'mcpServers' },
    { id: 'cursor', name: 'Cursor', binaries: ['cursor'], markers: ['.cursor'], config: '.cursor/mcp.json', format: 'mcpServers' },
    { id: 'codex', name: 'Codex', binaries: ['codex'], markers: ['.codex'], config: '.codex/config.toml', format: 'codex' },
    { id: 'opencode', name: 'OpenCode', binaries: ['opencode'], markers: ['.config/opencode'], config: '.config/opencode/opencode.json', format: 'opencode' },
    { id: 'antigravity', name: 'Antigravity', binaries: ['agy'], markers: ['.gemini/antigravity', '.gemini/antigravity-cli', '.gemini/config'], config: '.gemini/config/mcp_config.json', format: 'mcpServers' },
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
        if (binary !== null || agent.markers.some((marker) => existsSync(join(home, marker))))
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

// Reads a JSON config, treating a missing or empty file as an empty object. A file that does not parse
// or is not an object throws, so it is never overwritten.
async function ReadJsonAsync(file: string): Promise<Record<string, unknown>>
{
    if (!existsSync(file))
    {
        return {}
    }
    const text = await readFile(file, 'utf8')
    if (text.trim() === '')
    {
        return {}
    }
    let data: unknown
    try
    {
        data = JSON.parse(text)
    }
    catch
    {
        throw new Error(`${file} is not plain JSON (a comment or a syntax error?), so it was left untouched.`)
    }
    if (typeof data !== 'object' || data === null || Array.isArray(data))
    {
        throw new Error(`${file} does not hold a JSON object, so it was left untouched.`)
    }
    return data as Record<string, unknown>
}

function AsRecord(value: unknown): Record<string, unknown>
{
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

// OpenCode 2.x nests servers under `mcp.servers`; 1.x keeps them directly under `mcp`. An existing file
// decides which; a new one gets the form the current docs show.
export function OpenCodeEntry(data: Record<string, unknown>, server: IAgentCommand): void
{
    const mcp = AsRecord(data.mcp)
    const nested = AsRecord(mcp.servers)
    const entry = { type: 'local', command: [server.command, ...server.args] }
    const hasNested = typeof mcp.servers === 'object' && mcp.servers !== null && typeof nested.type !== 'string'
    const hasFlat = Object.values(mcp).some((value) => typeof AsRecord(value).type === 'string')
    if (hasNested || !hasFlat)
    {
        mcp.servers = { ...nested, [ServerName]: entry }
    }
    else
    {
        mcp[ServerName] = entry
    }
    data.mcp = mcp
}

// Removes Codespace's entry from a JSON `mcpServers` map, dropping the map when it is left empty so an
// install that created the file leaves nothing behind. Reports whether an entry was there to remove.
export function RemoveMcpServers(data: Record<string, unknown>): boolean
{
    const servers = AsRecord(data.mcpServers)
    if (!(ServerName in servers))
    {
        return false
    }
    delete servers[ServerName]
    if (Object.keys(servers).length === 0)
    {
        delete data.mcpServers
    }
    else
    {
        data.mcpServers = servers
    }
    return true
}

// Removes Codespace's entry from an OpenCode config, whichever schema holds it, and drops the `mcp`
// containers it leaves empty.
export function RemoveOpenCode(data: Record<string, unknown>): boolean
{
    const mcp = AsRecord(data.mcp)
    let removed = false
    const nested = AsRecord(mcp.servers)
    if (ServerName in nested)
    {
        delete nested[ServerName]
        removed = true
        if (Object.keys(nested).length === 0)
        {
            delete mcp.servers
        }
        else
        {
            mcp.servers = nested
        }
    }
    if (ServerName in mcp)
    {
        delete mcp[ServerName]
        removed = true
    }
    if (Object.keys(mcp).length === 0)
    {
        delete data.mcp
    }
    else
    {
        data.mcp = mcp
    }
    return removed
}

const CodespaceHeader = /^\[\s*mcp_servers\s*\.\s*(?:"codespace"|'codespace'|codespace)\s*(?:\.[^\]]*)?\]\s*(?:#.*)?$/

// Replaces Codespace's `[mcp_servers.codespace]` tables in Codex's TOML line by line, so every other
// table, key, and comment stays as it was. A shape it cannot edit safely throws instead of being rewritten.
export function CodexToml(text: string, server: IAgentCommand): string
{
    if (text.includes('"""') || text.includes("'''"))
    {
        throw new Error('The Codex config holds a multi-line string, so it was left untouched.')
    }
    const kept: string[] = []
    let skipping = false
    let section = ''
    for (const line of text.split('\n'))
    {
        const trimmed = line.trim()
        if (trimmed.startsWith('['))
        {
            skipping = CodespaceHeader.test(trimmed)
            section = trimmed
        }
        else if (!skipping && (/^mcp_servers\s*=/.test(trimmed) || /^mcp_servers\s*\.\s*["']?codespace/.test(trimmed)
            || (/^\[\s*mcp_servers\s*\]/.test(section) && /^["']?codespace["']?\s*[=.]/.test(trimmed))))
        {
            throw new Error('The Codex config declares its MCP servers in a form this installer cannot edit, so it was left untouched.')
        }
        if (!skipping)
        {
            kept.push(line)
        }
    }
    const base = kept.join('\n').trimEnd()
    const entry = [
        `[mcp_servers.${ServerName}]`,
        `command = ${JSON.stringify(server.command)}`,
        `args = [${server.args.map((argument) => JSON.stringify(argument)).join(', ')}]`,
    ].join('\n')
    return `${base === '' ? '' : `${base}\n\n`}${entry}\n`
}

// Strips Codespace's `[mcp_servers.codespace]` tables from Codex's TOML, keeping every other line. A
// form it cannot edit safely throws instead of being rewritten. The flag says whether any table went.
export function CodexTomlRemove(text: string): { text: string; removed: boolean }
{
    if (text.includes('"""') || text.includes("'''"))
    {
        throw new Error('The Codex config holds a multi-line string, so it was left untouched.')
    }
    const kept: string[] = []
    let skipping = false
    let removed = false
    for (const line of text.split('\n'))
    {
        const trimmed = line.trim()
        if (trimmed.startsWith('['))
        {
            skipping = CodespaceHeader.test(trimmed)
            removed = removed || skipping
        }
        else if (/^mcp_servers\s*\.\s*["']?codespace/.test(trimmed)
            || (/^mcp_servers\s*=\s*\{/.test(trimmed) && /\bcodespace\b/.test(trimmed)))
        {
            throw new Error('The Codex config declares its MCP servers in a form this installer cannot edit, so it was left untouched.')
        }
        if (!skipping)
        {
            kept.push(line)
        }
    }
    return { text: kept.join('\n').trimEnd(), removed }
}

// Writes the entry in the agent's own format, keeping every other server it already had.
export async function InstallAsync(agent: IAgentSpec, home: string, server: IAgentCommand): Promise<IInstallOutcome>
{
    const file = join(home, agent.config)
    let output: string
    if (agent.format === 'codex')
    {
        output = CodexToml(existsSync(file) ? await readFile(file, 'utf8') : '', server)
    }
    else
    {
        const data = await ReadJsonAsync(file)
        if (agent.format === 'opencode')
        {
            OpenCodeEntry(data, server)
        }
        else
        {
            const servers = AsRecord(data.mcpServers)
            servers[ServerName] = { command: server.command, args: server.args }
            data.mcpServers = servers
        }
        output = `${JSON.stringify(data, null, 2)}\n`
    }
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, output)
    return { agent, config: file }
}

// Removes Codespace's entry from one agent's config in that agent's own format, keeping every other
// server the agent had. A file that does not parse, or that holds the entry in a shape this installer
// cannot edit, is left untouched. A file left with no keys at all is removed.
export async function UninstallAsync(agent: IAgentSpec, home: string): Promise<IUninstallOutcome>
{
    const file = join(home, agent.config)
    const outcome: IUninstallOutcome = { agent, config: file, removed: false }
    if (!existsSync(file))
    {
        return outcome
    }
    if (agent.format === 'codex')
    {
        const { text, removed } = CodexTomlRemove(await readFile(file, 'utf8'))
        outcome.removed = removed
        if (removed)
        {
            if (text === '')
            {
                await rm(file, { force: true })
            }
            else
            {
                await writeFile(file, `${text}\n`)
            }
        }
        return outcome
    }
    const data = await ReadJsonAsync(file)
    const removed = agent.format === 'opencode' ? RemoveOpenCode(data) : RemoveMcpServers(data)
    outcome.removed = removed
    if (removed)
    {
        if (Object.keys(data).length === 0)
        {
            await rm(file, { force: true })
        }
        else
        {
            await writeFile(file, `${JSON.stringify(data, null, 2)}\n`)
        }
    }
    return outcome
}

// Removes the staged app folder after an uninstall. On Windows a running node cannot be deleted, so a
// refusal is returned as a sentence rather than raised.
async function ClearStagedAsync(folder: string): Promise<string>
{
    if (!existsSync(folder))
    {
        return 'The staged app folder was already gone.'
    }
    try
    {
        await rm(folder, { recursive: true, force: true })
        return 'The staged app folder was removed.'
    }
    catch (error)
    {
        return `The staged app folder could not be removed (${(error as Error).message}); close any agent still holding it open and try again.`
    }
}

// Copies a binary over its destination, even when that destination is currently executing. Writing
// onto a busy binary fails with ETXTBSY, so the copy lands beside it and a rename swaps the
// directory entry; a running process keeps the old inode and is unharmed. A refusal that leaves the
// staged copy behind is cleaned up before the reason is raised.
export async function ReplaceAsync(from: string, to: string): Promise<void>
{
    const staged = `${to}.${process.pid}.tmp`
    try
    {
        await copyFile(from, staged)
        await chmod(staged, 0o755)
        await rename(staged, to)
    }
    catch (error)
    {
        await rm(staged, { force: true })
        throw error
    }
}

// The ways a swap onto a file another process holds open can be turned down. On Windows that is
// EPERM on the rename; a share violation arrives as EBUSY or EACCES, and ETXTBSY is the Unix word.
function IsBusy(error: unknown): boolean
{
    const code = (error as NodeJS.ErrnoException).code
    return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES' || code === 'ETXTBSY'
}

// The Node the agent runs. A running executable cannot be replaced on Windows, so a busy node cannot
// be overwritten: the copy stays under a name that carries the Node version instead, and that file is
// reused on the next run rather than fought over again. The path the agent should launch is returned.
export async function StageNodeAsync(root: string, replace: (from: string, to: string) => Promise<void> = ReplaceAsync): Promise<string>
{
    const node = join(root, process.platform === 'win32' ? 'node.exe' : 'node')
    try
    {
        await replace(process.execPath, node)
        return node
    }
    catch (error)
    {
        if (!IsBusy(error))
        {
            throw error
        }
        const versioned = join(root, `node-${process.versions.node}${process.platform === 'win32' ? '.exe' : ''}`)
        if (!existsSync(versioned))
        {
            await replace(process.execPath, versioned)
        }
        return versioned
    }
}

// AppImage mounts under tmpdir, and macOS mounts DMGs under /Volumes or translocates unsigned
// downloads under AppTranslocation; none of those locations outlive the current session.
export function IsEphemeralPath(path: string, tempRoot: string = tmpdir()): boolean
{
    const clean = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '')
    const target = clean(path)
    const temp = clean(tempRoot)
    return (temp !== '' && (target === temp || target.startsWith(`${temp}/`))) ||
        target.startsWith('/Volumes/') ||
        target.includes('/AppTranslocation/')
}

// Copies the running Node, the MCP, its modules, and the map server into the stable folder, then
// describes the server an agent should launch.
export async function StageAgentAsync(home: string): Promise<IAgentCommand>
{
    const root = join(home, StableFolder)
    await mkdir(root, { recursive: true })

    const node = await StageNodeAsync(root)

    const here = import.meta.dirname
    const desktop = resolve(here, '..')
    await cp(join(desktop, 'node_modules'), join(root, 'node_modules'), { recursive: true })
    await cp(here, join(root, 'mcp'), { recursive: true })

    // A packaged app keeps the server beside the MCP. An AppImage, mounted DMG, or translocated app
    // folder vanishes or moves between runs, so it is copied; a deb, rpm, or Applications install
    // keeps a stable path that the config can name directly.
    const codespace = resolve(here, '..', '..', 'codespace')
    const args = ['--disable-warning=ExperimentalWarning', '--experimental-transform-types', join(root, 'mcp', 'Main.ts')]
    if (existsSync(join(codespace, 'src', 'server', 'Server.ts')))
    {
        const ephemeral = IsEphemeralPath(codespace)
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
    remove: boolean
    json: boolean
}

function ParseOptions(args: string[]): IInstallOptions
{
    const home = ReadOption(args, '--home') ?? homedir()
    return {
        home,
        pathValue: ReadOption(args, '--path') ?? (process.env.PATH ?? ''),
        write: args.includes('--yes'),
        remove: args.includes('--remove'),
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
        return `${options.remove ? 'Would disconnect' : 'Found'}:\n${agents.map((agent) => `  ${Describe(agent, options.home)}`).join('\n')}`
    }
    if (options.remove)
    {
        return UninstallAllAsync(agents, options.home)
    }

    const server = await StageAgentAsync(options.home)
    const lines: string[] = []
    for (const agent of agents)
    {
        try
        {
            const outcome = await InstallAsync(agent, options.home, server)
            lines.push(`  ${outcome.agent.name} — ${outcome.config}`)
        }
        catch (error)
        {
            lines.push(`  ${agent.name} — skipped: ${(error as Error).message}`)
        }
    }
    return `Connected Codespace to:\n${lines.join('\n')}\n\nStart the app, or run the map, then ask your agent about a repository.`
}

// Strips Codespace from each agent found and clears the staged app folder, so an uninstall leaves no
// trace behind. A config it cannot edit safely is skipped and the others still go.
async function UninstallAllAsync(agents: IAgentSpec[], home: string): Promise<string>
{
    const lines: string[] = []
    for (const agent of agents)
    {
        try
        {
            const outcome = await UninstallAsync(agent, home)
            lines.push(`  ${outcome.agent.name} — ${outcome.removed ? `removed from ${outcome.config}` : `nothing to remove in ${outcome.config}`}`)
        }
        catch (error)
        {
            lines.push(`  ${agent.name} — skipped: ${(error as Error).message}`)
        }
    }
    const cleared = await ClearStagedAsync(join(home, StableFolder))
    return `Disconnected Codespace from:\n${lines.join('\n')}\n\n${cleared}`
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
