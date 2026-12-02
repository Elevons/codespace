import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TS_JS_FILE } from '../../public/symbols.ts'
import { diffEdges, emptyVerifyDiff, type IVerifyDiff } from '../../public/verify.ts'
import type { IArchitecture } from './Architecture.ts'
import { ConceptsDriftAsync } from './Concepts.ts'
import { Graph } from './Graph.ts'
import { SkippedSummary } from './Ingest.ts'
import type { Repo } from './Repo.ts'
import type { ISnapshot } from './Snapshot.ts'

const Run = promisify(execFile)

/** The most modified or deleted code files read from HEAD to reconstruct the baseline import graph. */
const MaxHeadReads = 200

/** How many `git show` reads run in parallel while reconstructing HEAD sources. */
const ReadLimit = 16

/** The machine-local description ledger, ignored even if tracked or seen by git. */
const IgnoredMeta = '.codespace/ingested.json'

const CSharpFile = /\.cs$/i

interface ICachedBaseline
{
    key: string
    added: string[]
    modified: string[]
    deleted: string[]
    headEdges: Array<[string, string]>
}

const Cache = new WeakMap<Repo, ICachedBaseline>()

function IsGraphFile(path: string): boolean
{
    return TS_JS_FILE.test(path) || CSharpFile.test(path)
}

function StripPrefix(rawPath: string, prefix: string): string | null
{
    if (prefix === '') return rawPath
    return rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : null
}

function ParseGitStatus(
    stdout: string,
    prefix: string,
    repo: Repo,
    snapshotSet: ReadonlySet<string>,
): { added: string[], modified: string[], deleted: string[] }
{
    const addedSet = new Set<string>()
    const modifiedSet = new Set<string>()
    const deletedSet = new Set<string>()
    const tokens = stdout.split('\0')

    for (let i = 0; i < tokens.length; i++)
    {
        const entry = tokens[i]!
        if (entry.length < 4) continue
        const x = entry[0]!
        const y = entry[1]!
        const rawPath = entry.slice(3)

        if (x === 'R' || x === 'C' || y === 'R' || y === 'C')
        {
            const rawOrig = tokens[++i]
            const nextPath = StripPrefix(rawPath, prefix)
            if (nextPath !== null && nextPath !== IgnoredMeta && repo.IsAllowed(nextPath) && snapshotSet.has(nextPath))
            {
                addedSet.add(nextPath)
            }
            if ((x === 'R' || y === 'R') && rawOrig !== undefined)
            {
                const origPath = StripPrefix(rawOrig, prefix)
                if (origPath !== null && origPath !== IgnoredMeta && repo.IsAllowed(origPath) && !snapshotSet.has(origPath))
                {
                    deletedSet.add(origPath)
                }
            }
            continue
        }

        const path = StripPrefix(rawPath, prefix)
        if (path === null || path === IgnoredMeta || !repo.IsAllowed(path)) continue

        if (x === '?' || y === '?' || x === 'A' || y === 'A')
        {
            if (y === 'D') continue
            if (snapshotSet.has(path)) addedSet.add(path)
        }
        else if (x === 'D' || y === 'D')
        {
            if (snapshotSet.has(path)) modifiedSet.add(path)
            else deletedSet.add(path)
        }
        else if (snapshotSet.has(path))
        {
            modifiedSet.add(path)
        }
    }

    return {
        added: [...addedSet].sort(),
        modified: [...modifiedSet].sort(),
        deleted: [...deletedSet].sort(),
    }
}

async function ReadHeadTextsAsync(root: string, prefix: string, paths: readonly string[]): Promise<Map<string, string>>
{
    const texts = new Map<string, string>()
    const queue = paths.filter(IsGraphFile).slice(0, MaxHeadReads)
    let next = 0
    const workers = Array.from({ length: Math.min(ReadLimit, queue.length) }, async () =>
    {
        while (next < queue.length)
        {
            const path = queue[next++]!
            try
            {
                const { stdout } = await Run('git', ['-C', root, 'show', `HEAD:${prefix}${path}`], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
                texts.set(path, stdout)
            }
            catch
            {
                texts.set(path, '')
            }
        }
    })
    await Promise.all(workers)
    return texts
}

function PlacedConceptFiles(architecture: IArchitecture): Set<string>
{
    const placed = new Set<string>()
    for (const datum of Object.values(architecture.concepts.data))
    {
        for (const path of datum.files ?? []) placed.add(path)
    }
    for (const operation of Object.values(architecture.concepts.operations))
    {
        for (const path of operation.files) placed.add(path)
        for (const step of operation.steps) for (const path of step.files) placed.add(path)
    }
    return placed
}

/**
 * Compares the working tree's files and parsed import graph against HEAD, and checks concept drift
 * and unplaced edits against the architecture file.
 * @param repo the repository to inspect
 * @param snapshot the current snapshot on disk
 * @param architecture the architecture description
 */
export async function ReadVerifyAsync(repo: Repo, snapshot: ISnapshot, architecture: IArchitecture): Promise<IVerifyDiff>
{
    const drift = await ConceptsDriftAsync(repo, architecture)
    const driftedOperations = drift.operations.map((entry) => entry.name).sort()
    const driftedData = drift.data.map((entry) => entry.name).sort()

    let headSha: string
    let prefix: string
    let statusStdout: string
    try
    {
        const [headOut, prefixOut] = await Promise.all([
            Run('git', ['-C', repo.Root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }),
            Run('git', ['-C', repo.Root, 'rev-parse', '--show-prefix'], { encoding: 'utf8' }),
        ])
        headSha = headOut.stdout.trim()
        prefix = prefixOut.stdout.replace(/\r?\n$/, '')
        statusStdout = (await Run(
            'git',
            ['-c', 'core.quotePath=false', '-C', repo.Root, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'],
            { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
        )).stdout
    }
    catch
    {
        return { ...emptyVerifyDiff(), driftedOperations, driftedData }
    }

    const cacheKey = `${snapshot.fingerprint}\0${headSha}\0${prefix}\0${statusStdout}`
    let cached = Cache.get(repo)
    if (cached === undefined || cached.key !== cacheKey)
    {
        const snapshotSet = new Set(snapshot.files)
        const { added, modified, deleted } = ParseGitStatus(statusStdout, prefix, repo, snapshotSet)
        let headEdges: Array<[string, string]>
        if (added.length === 0 && modified.length === 0 && deleted.length === 0)
        {
            headEdges = snapshot.edges.map(([from, to]) => [from, to])
        }
        else
        {
            const headFileSet = new Set(snapshot.files)
            for (const path of added) headFileSet.delete(path)
            for (const path of deleted) headFileSet.add(path)
            const headFiles = [...headFileSet].sort()
            const headTexts = await ReadHeadTextsAsync(repo.Root, prefix, [...modified, ...deleted])
            const headGraph = await Graph.BuildAsync(
                repo,
                headFiles,
                (path) => headTexts.has(path) ? Promise.resolve(headTexts.get(path)!) : repo.ReadFileAsync(path).catch(() => ''),
            )
            headEdges = headGraph.Edges()
        }
        cached = { key: cacheKey, added, modified, deleted, headEdges }
        Cache.set(repo, cached)
    }

    const { added, modified, deleted, headEdges } = cached
    const fileLayers = new Map<string, string>()
    for (const [path, entry] of Object.entries(architecture.files))
    {
        if (entry.layer !== undefined) fileLayers.set(path, entry.layer)
    }

    const { edgesAdded, edgesRemoved, newBreaks, fixedBreaks } = diffEdges(headEdges, snapshot.edges, fileLayers, architecture.layers)

    const inDegree = new Map<string, number>()
    for (const [, to] of snapshot.edges) inDegree.set(to, (inDegree.get(to) ?? 0) + 1)

    const orphans = added.filter((path) =>
    {
        if (!IsGraphFile(path) || SkippedSummary(path) !== null) return false
        if (/(^|\/)tests\//.test(path) || /\.test\.[^/]+$/.test(path)) return false
        const tags = architecture.files[path]?.tags ?? []
        if (tags.includes('entry') || tags.includes('test')) return false
        return (inDegree.get(path) ?? 0) === 0
    })

    let unplacedChanged: string[] = []
    if (Object.keys(architecture.concepts.operations).length > 0)
    {
        const placed = PlacedConceptFiles(architecture)
        const changedSet = new Set<string>([...added, ...modified])
        unplacedChanged = [...changedSet]
            .filter((path) => SkippedSummary(path) === null && !path.startsWith('.codespace/') && !/(^|\/)tests\//.test(path) && !path.startsWith('docs/') && !placed.has(path))
            .sort()
    }

    return {
        inGit: true,
        added,
        modified,
        deleted,
        edgesAdded,
        edgesRemoved,
        newBreaks,
        fixedBreaks,
        orphans,
        unplacedChanged,
        driftedOperations,
        driftedData,
    }
}
