import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeRepo, removeTemp } from '../support.ts'
import { Architecture } from '../../src/repo/describe/Architecture.ts'
import { Graph } from '../../src/repo/read/Graph.ts'
import { NextBatchAsync, StatusAsync } from '../../src/repo/describe/Ingest.ts'
import { Ledger } from '../../src/repo/describe/Ledger.ts'
import { Repo } from '../../src/repo/read/Repo.ts'
import { SyncAsync } from '../../src/repo/describe/Sync.ts'

async function MakeDescribedRepoAsync(): Promise<{ root: string, repo: Repo }>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'export const b = 2\n' }, 'codespace-update-')
    const repo = await Repo.OpenAsync(root)
    const files = {
        'src/a.ts': { summary: 'A.', layer: 'base', tags: ['core'] },
        'src/b.ts': { summary: 'B.', layer: 'base', tags: ['core'] },
    }
    await Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), { layers: ['base'], subsystems: { app: { folders: ['src'] } }, files, folders: { src: { summary: 'Source.' } } })
    await Ledger.RecordAsync(repo, Object.keys(files))
    return { root, repo }
}

async function ReadRepoStateAsync(repo: Repo)
{
    const known = await repo.ListFilesAsync()
    const architecture = await Architecture.ReadAsync(repo.Root, known)
    return { status: await StatusAsync(repo, architecture), batch: await NextBatchAsync(repo, architecture, await Graph.BuildAsync(repo), 12) }
}

test('A described repository has nothing to update until a file changes, and then only that file comes back', async () =>
{
    const { root, repo } = await MakeDescribedRepoAsync()
    try
    {
        const before = await ReadRepoStateAsync(repo)
        assert.equal(before.status.remaining - before.status.folders, 0)
        assert.deepEqual(before.batch.files, [])

        // Only touching a file changes nothing, since its text is the same; rewriting it does.
        await utimes(join(root, 'src', 'a.ts'), new Date(), new Date(Date.now() + 5000))
        assert.equal((await ReadRepoStateAsync(repo)).status.changed, 0)
        await writeFile(join(root, 'src', 'a.ts'), 'export const a = 100 // changed\n')
        const after = await ReadRepoStateAsync(repo)
        assert.equal(after.status.changed, 1)
        assert.deepEqual(after.batch.files.map((file) => [file.path, file.reason, file.current.summary]), [['src/a.ts', 'changed', 'A.']])

        // Applying the entry again confirms it against the new text, so it is not offered again.
        await Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), { files: { 'src/a.ts': { summary: 'A, still.' } } })
        await Ledger.RecordAsync(repo, ['src/a.ts'])
        assert.equal((await ReadRepoStateAsync(repo)).status.changed, 0)
    }
    finally
    {
        await removeTemp(root)
    }
})

test('A file that is moved keeps its entry, and one that is deleted loses its entry, without being described again', async () =>
{
    const { root, repo } = await MakeDescribedRepoAsync()
    try
    {
        await rename(join(root, 'src', 'a.ts'), join(root, 'src', 'renamed.ts'))
        await rm(join(root, 'src', 'b.ts'))
        const stale = await ReadRepoStateAsync(repo)
        assert.equal(stale.status.stale, 2)
        assert.deepEqual(stale.batch.files.map((file) => file.path), ['src/renamed.ts'])

        const synced = await SyncAsync(repo)
        assert.deepEqual(synced.renamed, [{ from: 'src/a.ts', to: 'src/renamed.ts' }])
        assert.deepEqual(synced.forgotten, ['src/b.ts'])

        const after = await ReadRepoStateAsync(repo)
        assert.deepEqual([after.status.stale, after.status.files, after.status.changed], [0, 0, 0])
        const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
        assert.equal(architecture.files['src/renamed.ts']?.summary, 'A.')
        assert.deepEqual(await Architecture.StaleAsync(repo.Root, await repo.ListFilesAsync()), { files: [], folders: [] })
        assert.deepEqual((await SyncAsync(repo)), { renamed: [], forgotten: [], stamped: 0 })
    }
    finally
    {
        await removeTemp(root)
    }
})

test('A file moved and edited is new, not renamed, and an entry described before there was a record is taken as current', async () =>
{
    const { root, repo } = await MakeDescribedRepoAsync()
    try
    {
        await rename(join(root, 'src', 'a.ts'), join(root, 'src', 'moved.ts'))
        await writeFile(join(root, 'src', 'moved.ts'), 'export const different = true\n')
        const synced = await SyncAsync(repo)
        assert.deepEqual(synced.renamed, [])
        assert.deepEqual(synced.forgotten, ['src/a.ts'])
        assert.deepEqual((await ReadRepoStateAsync(repo)).batch.files.map((file) => [file.path, file.reason]), [['src/moved.ts', 'new']])

        // With no record at all, nothing counts as changed, and a sync stamps what is described.
        await rm(join(root, '.codespace', 'ingested.json'))
        assert.equal((await ReadRepoStateAsync(repo)).status.changed, 0)
        assert.equal((await SyncAsync(repo)).stamped, 1)
        await writeFile(join(root, 'src', 'b.ts'), 'export const b = 3\n')
        assert.equal((await ReadRepoStateAsync(repo)).status.changed, 1)
    }
    finally
    {
        await removeTemp(root)
    }
})

test('Forgetting an entry for a file that is still there is refused', async () =>
{
    const { root, repo } = await MakeDescribedRepoAsync()
    try
    {
        await assert.rejects(Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), { forget: ['src/a.ts'] }), /still in the repository/)
    }
    finally
    {
        await removeTemp(root)
    }
})

test('A file whose size and time are unchanged but whose text differs still counts as changed', async () =>
{
    const { root, repo } = await MakeDescribedRepoAsync()
    try
    {
        const path = join(root, 'src', 'a.ts')
        const before = await stat(path)
        await writeFile(path, 'export const a = 2\n')
        await utimes(path, before.atime, before.mtime)
        const after = await stat(path)
        assert.equal(after.size, before.size)
        assert.ok(Math.abs(after.mtimeMs - before.mtimeMs) <= 1)

        const record = await Ledger.ReadAsync(repo.Root)
        assert.deepEqual(await Ledger.ChangedAsync(repo, record, ['src/a.ts']), ['src/a.ts'])
    }
    finally
    {
        await removeTemp(root)
    }
})
