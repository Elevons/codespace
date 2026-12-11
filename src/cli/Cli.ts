import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Architecture } from '../repo/describe/Architecture.ts'
import type { IArchitecturePatch } from '../repo/describe/ArchitectureWrite.ts'
import { DesignNextAsync, ReadPage, RecordAppliedAsync } from '../repo/describe/Design.ts'
import { DefaultDesignSize } from '../repo/describe/DesignReview.ts'
import { DescribeGuide } from '../repo/describe/DescribeGuide.ts'
import { Graph } from '../repo/read/Graph.ts'
import { ClampSize, ConfirmAsync, DefaultBatch, MaxBatchSize, StatusAsync } from '../repo/describe/Ingest.ts'
import { InstallAsync } from '../repo/describe/Install.ts'
import { LiftNotesAsync } from '../repo/read/LiftNotes.ts'
import { TakeNextAsync } from '../repo/describe/Next.ts'
import { DefaultRefineSize, Refine } from '../repo/describe/Refine.ts'
import { SyncAsync } from '../repo/describe/Sync.ts'
import { RefineGuide } from '../repo/describe/RefineGuide.ts'
import { Repo } from '../repo/read/Repo.ts'
import { ReadOption } from './Options.ts'

const Usage = `Usage: node src/cli/Cli.ts <command> [--repo <folder>]

  repo                       which repository it reads, and where
  status                     how many files and folders still need a summary, have changed, or are stale
  sync                       carry entries along with moved files and drop those for files that are gone (next does this too)
  next [--size N]            the next files or folders to describe or review, with their source
  confirm [--paths a,b]      restamp changed files (and the operations and data built on them) whose descriptions are still true,
                             without rewriting them; every changed one when --paths is left out
  refine [--size N]          the second pass, once everything is described: the imports that point up the layers,
                             files that would sit better on another layer, and layering problems
  design [--size N] [--page N]    the design pass: every described file (paged), operations and data
                             still missing steps, reads and writes, or a layer, and a review check against the imports
  install                    write the upkeep rules into the repository (a note in AGENTS.md, the rules in .codespace/README.md),
                             so whoever changes the code later keeps its architecture file true
  lift-notes [--dry-run]     move every script's JSDoc (/** */) and step (//>) comments into the architecture file's
                             notes, and take them out of the code; --dry-run only counts them
  apply --file <json>        write {"layers": [...], "subsystems": {...}, "systems": {...}, "files": {...}, "folders": {...}, "operations": {...}, "data": {...}} back; - reads stdin

Options:
  --repo <folder>            the repository (default CODESPACE_REPO, else the current folder)
  --size <n>                 how many files, folders, or report items next, refine, and design hand back, at most ${MaxBatchSize}
  --file <path>              the JSON change for apply`

export async function RunAsync(args: readonly string[]): Promise<number>
{
    const [command, ...rest] = args

    if (command === undefined || command === '--help' || command === '-h')
    {
        console.log(Usage)
        return command === undefined ? 1 : 0
    }

    try
    {
        const repo = await Repo.OpenAsync(ReadOption(rest, '--repo') ?? process.env.CODESPACE_REPO ?? process.cwd())
        await RunCommandAsync(command, repo, rest)
        return 0
    }
    catch (error)
    {
        console.error((error as Error).message)
        return 1
    }
}

async function RunCommandAsync(command: string, repo: Repo, rest: readonly string[]): Promise<void>
{
    switch (command)
    {
        case 'repo':
            RunRepoCommand(repo)
            return
        case 'status':
            await RunStatusCommandAsync(repo)
            return
        case 'sync':
            await RunSyncCommandAsync(repo)
            return
        case 'next':
            await RunNextCommandAsync(repo, rest)
            return
        case 'confirm':
            await RunConfirmCommandAsync(repo, rest)
            return
        case 'install':
            await RunInstallCommandAsync(repo)
            return
        case 'refine':
            await RunRefineCommandAsync(repo, rest)
            return
        case 'design':
            await RunDesignCommandAsync(repo, rest)
            return
        case 'lift-notes':
            await RunLiftNotesCommandAsync(repo, rest)
            return
        case 'apply':
            await RunApplyCommandAsync(repo, rest)
            return
        default:
            throw new Error(`Unknown command "${command}". Try --help.`)
    }
}

function RunRepoCommand(repo: Repo): void
{
    console.log(JSON.stringify({ name: repo.Name, root: repo.Root }))
}

async function RunStatusCommandAsync(repo: Repo): Promise<void>
{
    const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
    console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...await StatusAsync(repo, architecture) }))
}

async function RunSyncCommandAsync(repo: Repo): Promise<void>
{
    console.log(JSON.stringify({ ok: true, ...await SyncAsync(repo) }))
}

async function RunNextCommandAsync(repo: Repo, rest: readonly string[]): Promise<void>
{
    const batch = await TakeNextAsync(repo, ClampSize(ReadOption(rest, '--size'), DefaultBatch))
    const cliPath = fileURLToPath(import.meta.url)
    console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...batch, ...(batch.remaining > 0 ? { guide: DescribeGuide(cliPath, repo.Root) } : {}) }))
}

async function RunConfirmCommandAsync(repo: Repo, rest: readonly string[]): Promise<void>
{
    const paths = ReadOption(rest, '--paths')?.split(',').map((path) => path.trim()).filter((path) => path !== '')
    const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
    console.log(JSON.stringify({ ok: true, ...await ConfirmAsync(repo, architecture, paths) }))
}

async function RunInstallCommandAsync(repo: Repo): Promise<void>
{
    console.log(JSON.stringify({ ok: true, ...await InstallAsync(repo.Root) }))
}

async function RunRefineCommandAsync(repo: Repo, rest: readonly string[]): Promise<void>
{
    const size = ClampSize(ReadOption(rest, '--size'), DefaultRefineSize)
    const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
    const graph = await Graph.BuildAsync(repo)
    console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...Refine(architecture, graph.Edges(), size, new Set(graph.Edges().filter(([from, to]) => graph.IsTypeOnly(from, to)).map(([from, to]) => Graph.EdgeKey(from, to)))), guide: RefineGuide(fileURLToPath(import.meta.url), repo.Root) }))
}

async function RunDesignCommandAsync(repo: Repo, rest: readonly string[]): Promise<void>
{
    const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
    const size = ClampSize(ReadOption(rest, '--size'), DefaultDesignSize)
    const page = ReadPage(ReadOption(rest, '--page'))
    console.log(JSON.stringify({ name: repo.Name, root: repo.Root, ...await DesignNextAsync(repo, architecture, await Graph.BuildAsync(repo), size, fileURLToPath(import.meta.url), page) }))
}

async function RunLiftNotesCommandAsync(repo: Repo, rest: readonly string[]): Promise<void>
{
    console.log(JSON.stringify({ ok: true, ...await LiftNotesAsync(repo, rest.includes('--dry-run')) }))
}

async function RunApplyCommandAsync(repo: Repo, rest: readonly string[]): Promise<void>
{
    const source = ReadOption(rest, '--file')
    if (source === undefined)
    {
        throw new Error('apply needs --file <json>, or --file - to read stdin.')
    }
    const text = source === '-' ? await ReadStdinAsync() : await readFile(resolve(source), 'utf8')
    const change: unknown = JSON.parse(text)
    if (typeof change !== 'object' || change === null || Array.isArray(change))
    {
        throw new Error('The change must be a JSON object: {"files": {...}, "folders": {...}}.')
    }
    const patch = change as IArchitecturePatch
    const updated = await Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), patch)
    // Every file the change names is now described from its text as it stands, so it is not offered again until it changes.
    await RecordAppliedAsync(repo, patch, updated.architecture)
    console.log(JSON.stringify({ ok: true, notes: updated.notes }))
}

async function ReadStdinAsync(): Promise<string>
{
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin)
    {
        chunks.push(chunk as Buffer)
    }
    return Buffer.concat(chunks).toString('utf8')
}

// Only run when started as a program, so importing this module never runs a command.
const started = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href
if (started)
{
    process.exitCode = await RunAsync(process.argv.slice(2))
}
