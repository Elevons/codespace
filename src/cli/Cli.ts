/**
 * The ingest commands an agent runs from a shell, with no server and no MCP: they read the
 * repository's files, write `.codespace/architecture.json`, and the map picks the change up.
 *
 *   node src/cli/Cli.ts next [--size N]      the next files or folders without a complete entry
 *   node src/cli/Cli.ts apply --file <json>  write layers, subsystems, tags, summaries, operations, and data back; - reads stdin
 *   node src/cli/Cli.ts design [--size N] [--page N]    what design work remains: the whole codebase overview (paged), missing steps/reads/writes/layers, and a review check
 *   node src/cli/Cli.ts refine [--size N]    the second pass: layer breaks, files that fit elsewhere, and layering problems
 *   node src/cli/Cli.ts sync                 carry entries along with moved files and drop those for files that are gone
 *   node src/cli/Cli.ts install              leave the upkeep rules in the repository, so its architecture file is kept true
 *   node src/cli/Cli.ts lift-notes           move JSDoc and //> step comments out of the scripts into the architecture file's notes
 *   node src/cli/Cli.ts status               how much is left to describe
 *   node src/cli/Cli.ts repo                 which repository it reads, and where
 *   node src/cli/Cli.ts hook                 a Claude Code hook: read its JSON from stdin and show the tool on the map
 *   node src/cli/Cli.ts activity             draw what an agent is doing, or pin a sentence on files, on a running map
 *   node src/cli/Cli.ts install-hook         add the hook to Claude Code's settings, for the user or one project
 *   node src/cli/Cli.ts mcp                  an MCP server on stdin and stdout that offers the map's tools to any MCP client
 *
 * Each takes `--repo <folder>`, which defaults to CODESPACE_REPO or the current folder.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Architecture, type IArchitecturePatch } from '../repo/describe/Architecture.ts'
import { DesignNextAsync, DefaultDesignSize, ReadPage, RecordAppliedAsync } from '../repo/describe/Design.ts'
import { Graph } from '../repo/read/Graph.ts'
import { ClampSize, DefaultBatch, MaxBatchSize, StatusAsync } from '../repo/describe/Ingest.ts'
import { InstallAsync } from '../repo/describe/Install.ts'
import { LiftNotesAsync } from '../repo/read/LiftNotes.ts'
import { TakeNextAsync } from '../repo/describe/Next.ts'
import { DefaultRefineSize, Refine } from '../repo/describe/Refine.ts'
import { SyncAsync } from '../repo/describe/Sync.ts'
import { Repo } from '../repo/read/Repo.ts'
import { RunActivityAsync } from './Activity.ts'
import { RunHookAsync } from './Hook.ts'
import { InstallHook } from './InstallHook.ts'
import { ReadOption } from './Options.ts'

/** The usage, printed by --help and by a command that is missing. */
const Usage = `Usage: node src/cli/Cli.ts <command> [--repo <folder>]

  repo                       which repository it reads, and where
  status                     how many files and folders still need a summary, have changed, or are stale
  sync                       carry entries along with moved files and drop those for files that are gone (next does this too)
  next [--size N]            the next files or folders to describe or review, with their source
  refine [--size N]          the second pass, once everything is described: the imports that point up the layers,
                             files that would sit better on another layer, and layering problems
  design [--size N] [--page N]    the design pass: every described file (paged), operations and data
                             still missing steps, reads and writes, or a layer, and a review check against the imports
  install                    write the upkeep rules into the repository (a note in AGENTS.md, the rules in .codespace/README.md),
                             so whoever changes the code later keeps its architecture file true
  lift-notes [--dry-run]     move every script's JSDoc (/** */) and step (//>) comments into the architecture file's
                             notes, and take them out of the code; --dry-run only counts them
  hook [--server <url>]      for a Claude Code PreToolUse hook: read the hook's JSON on stdin and show the file or command
                             on a running map (default http://localhost:5190); it never fails and says nothing
  activity [--kind narrate] [--text <sentence>] [--paths a.ts,b.ts] [--agent <name>] [--server <url>]
                             draw an agent's activity on a running map, found from the server registry when no --server is given
  install-hook [--scope user|project]
                             merge the PreToolUse hook into ~/.claude/settings.json (user) or <repo>/.claude/settings.json (project)
  mcp [--server <url>]       an MCP server on stdio that offers every map tool (GET /api/tools) to an MCP client
  apply --file <json>        write {"layers": [...], "subsystems": {...}, "files": {...}, "folders": {...}, "operations": {...}, "data": {...}} back; - reads stdin

Options:
  --repo <folder>            the repository (default CODESPACE_REPO, else the current folder)
  --size <n>                 how many files, folders, or report items next, refine, and design hand back, at most ${MaxBatchSize}
  --file <path>              the JSON change for apply`

/**
 * Runs one command.
 * @param args the command line, without node and the script
 */
export async function RunAsync(args: readonly string[]): Promise<number>
{
    const [command, ...rest] = args

    if (command === undefined || command === '--help' || command === '-h')
    {
        console.log(Usage)
        return command === undefined ? 1 : 0
    }

    if (command === 'hook') return await RunHookAsync(rest, await ReadStdinAsync())

    if (command === 'activity') return await RunActivityAsync(rest)

    if (command === 'install-hook')
    {
        try
        {
            const result = InstallHook(rest, process.env, process.cwd(), fileURLToPath(import.meta.url))
            console.log(JSON.stringify({ ok: true, ...result }))
            return 0
        }
        catch (error)
        {
            console.error((error as Error).message)
            return 1
        }
    }

    if (command === 'mcp')
    {
        const { RunMcpAsync } = await import('../mcp/Mcp.ts')
        return await RunMcpAsync(rest)
    }

    try
    {
        const repo = await Repo.OpenAsync(ReadOption(rest, '--repo') ?? process.env.CODESPACE_REPO ?? process.cwd())

        if (command === 'repo')
        {
            console.log(JSON.stringify({ name: repo.Name, root: repo.Root }))
            return 0
        }

        if (command === 'status')
        {
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...await StatusAsync(repo, architecture) }))
            return 0
        }

        if (command === 'sync')
        {
            console.log(JSON.stringify({ ok: true, ...await SyncAsync(repo) }))
            return 0
        }

        if (command === 'next')
        {
            const batch = await TakeNextAsync(repo, ClampSize(ReadOption(rest, '--size'), DefaultBatch))
            console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...batch }))
            return 0
        }

        if (command === 'install')
        {
            console.log(JSON.stringify({ ok: true, ...await InstallAsync(repo.Root) }))
            return 0
        }

        if (command === 'refine')
        {
            const size = ClampSize(ReadOption(rest, '--size'), DefaultRefineSize)
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            const graph = await Graph.BuildAsync(repo)
            console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...Refine(architecture, graph.Edges(), size) }))
            return 0
        }

        if (command === 'design')
        {
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            const size = ClampSize(ReadOption(rest, '--size'), DefaultDesignSize)
            const page = ReadPage(ReadOption(rest, '--page'))
            console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...await DesignNextAsync(repo, architecture, await Graph.BuildAsync(repo), size, fileURLToPath(import.meta.url), page) }))
            return 0
        }

        if (command === 'lift-notes')
        {
            console.log(JSON.stringify({ ok: true, ...await LiftNotesAsync(repo, rest.includes('--dry-run')) }))
            return 0
        }

        if (command === 'apply')
        {
            const source = ReadOption(rest, '--file')
            if (source === undefined) throw new Error('apply needs --file <json>, or --file - to read stdin.')
            const text = source === '-' ? await ReadStdinAsync() : await readFile(resolve(source), 'utf8')
            const change: unknown = JSON.parse(text)
            if (typeof change !== 'object' || change === null || Array.isArray(change)) throw new Error('The change must be a JSON object: {"files": {...}, "folders": {...}}.')
            const patch = change as IArchitecturePatch
            const updated = await Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), patch)
            // Every file the change names is now described from its text as it stands, so it is not offered again until it changes.
            await RecordAppliedAsync(repo, patch, updated.architecture)
            console.log(JSON.stringify({ ok: true, notes: updated.notes }))
            return 0
        }

        throw new Error(`Unknown command "${command}". Try --help.`)
    }
    catch (error)
    {
        console.error((error as Error).message)
        return 1
    }
}

/** Reads everything on standard input. */
async function ReadStdinAsync(): Promise<string>
{
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks).toString('utf8')
}

// Only run when started as a program, so importing this module never runs a command.
const started = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (started) process.exitCode = await RunAsync(process.argv.slice(2))
