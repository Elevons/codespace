import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { makeRepo, makeTemp, removeTemp } from '../support.ts'
import { join } from 'node:path'
import { Architecture } from '../../src/repo/describe/Architecture.ts'
import { SubsystemOfPath } from '../../public/core/subsystems.ts'
import { Repo } from '../../src/repo/read/Repo.ts'
import { TAG_COLORS, TAG_VOCABULARY } from '../../public/core/tags.ts'

function MakeArchRepo(architecture: string | null): Promise<string>
{
    return makeRepo({
        'src/a.ts': 'export const a = 1\n',
        'src/b.ts': 'export const b = 1\n',
        ...(architecture === null ? {} : { '.codespace/architecture.json': architecture }),
    }, 'codespace-arch-')
}

test('Architecture reads layers, tags, and summaries, and trims what it keeps', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({
        layers: ['base', 'ui', 'base', ' '],
        files: {
            'src/a.ts': { layer: 'base', tags: ['core', ' io ', 3], summary: '  Does a.  ' },
            'src/b.ts': { layer: 'ui' },
        },
    }))
    try
    {
        const result = await Architecture.ReadAsync((await Repo.OpenAsync(root)).Root, ['src/a.ts', 'src/b.ts'])
        assert.deepEqual(result.layers, ['base', 'ui'])
        assert.deepEqual(result.files['src/a.ts'], { layer: 'base', tags: ['core', 'io'], summary: 'Does a.' })
        assert.deepEqual(result.files['src/b.ts'], { layer: 'ui' })
        assert.equal(result.error, '')

        // The file is part of the repository, so the map lists it like any other.
        assert.deepEqual(await (await Repo.OpenAsync(root)).ListFilesAsync(), ['.codespace/architecture.json', 'src/a.ts', 'src/b.ts'])
        assert.equal(result.warnings.length, 2, 'a repeated layer and a blank one are each reported')
    }
    finally { await removeTemp(root) }
})

test('Architecture reports problems without failing: stale paths, unknown layers, bad shapes', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({
        layers: ['base'],
        files: { 'src/gone.ts': { layer: 'base' }, 'src/a.ts': { layer: 'viz', tags: 'core' }, 'src/b.ts': 'nope' },
    }))
    try
    {
        const result = await Architecture.ReadAsync((await Repo.OpenAsync(root)).Root, ['src/a.ts', 'src/b.ts'])
        assert.deepEqual(Object.keys(result.files), ['src/a.ts'])
        const text = result.warnings.join('\n')
        assert.match(text, /"src\/gone\.ts" is not a file/)
        assert.match(text, /layer "viz", which "layers" does not list/)
        assert.match(text, /tags should be a list/)
        assert.match(text, /entry for "src\/b\.ts" should be an object/)
    }
    finally { await removeTemp(root) }
})

test('Architecture is empty without a file, and says so for a broken one', async () =>
{
    const none = await MakeArchRepo(null)
    const broken = await MakeArchRepo('{ not json')
    const wrongShape = await MakeArchRepo('[1, 2]')
    try
    {
        const absent = await Architecture.ReadAsync(none, ['src/a.ts'])
        assert.deepEqual(absent, { layers: [], subsystems: {}, systems: {}, files: {}, folders: {}, operations: {}, data: {}, warnings: [], error: '' })
        assert.match((await Architecture.ReadAsync(broken, ['src/a.ts'])).error, /not valid JSON/)
        assert.match((await Architecture.ReadAsync(wrongShape, ['src/a.ts'])).error, /must be a JSON object/)
    }
    finally
    {
        for (const root of [none, broken, wrongShape]) await removeTemp(root)
    }
})

test('Architecture refuses a file that is a link out of the repository', async () =>
{
    const root = await MakeArchRepo(null)
    const outside = await makeTemp('codespace-out-')
    try
    {
        await writeFile(join(outside, 'elsewhere.json'), JSON.stringify({ layers: ['x'] }))
        await mkdir(join(root, '.codespace'))
        await symlink(join(outside, 'elsewhere.json'), join(root, '.codespace', 'architecture.json'))
        const repo = await Repo.OpenAsync(root)
        const result = await Architecture.ReadAsync(repo.Root, ['src/a.ts'])
        assert.deepEqual(result.layers, [])
        assert.match(result.error, /outside the repository/)
    }
    finally
    {
        await removeTemp(root)
        await removeTemp(outside)
    }
})

test('Architecture refuses to write through a symlinked .codespace folder', async () =>
{
    const root = await MakeArchRepo(null)
    const outside = await makeTemp('codespace-out-')
    try
    {
        await symlink(outside, join(root, '.codespace'))
        await assert.rejects(Architecture.UpdateAsync(root, ['src/a.ts'], { layers: ['base'] }), /link/)
        await assert.rejects(readFile(join(outside, 'architecture.json'), 'utf8'), /ENOENT/)
    }
    finally
    {
        await removeTemp(root)
        await removeTemp(outside)
    }
})

test('Architecture reads folder summaries, and reports folders that are not there', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: [], files: {}, folders: { src: { summary: '  The source.  ' }, 'src/gone': { summary: 'Nowhere.' }, lib: {} } }))
    const known = ['src/a.ts', 'src/b.ts', 'lib/x.ts']
    try
    {
        const result = await Architecture.ReadAsync(root, known)
        assert.deepEqual(result.folders, { src: 'The source.' })
        assert.match(result.warnings.join(' '), /"src\/gone" is not a folder/)
        assert.match(result.warnings.join(' '), /folder "lib" should have a summary/)
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync writes folder summaries, and clearing one removes it', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: [], files: { 'src/a.ts': { summary: 'Does a.' } } }))
    const known = ['src/a.ts', 'src/b.ts']
    try
    {
        await Architecture.UpdateAsync(root, known, { folders: { src: { summary: 'The source.' } } })
        assert.deepEqual((await Architecture.ReadAsync(root, known)).folders, { src: 'The source.' })
        const text = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
        assert.deepEqual(JSON.parse(text).folders, { src: { summary: 'The source.' } })

        await assert.rejects(Architecture.UpdateAsync(root, known, { folders: { ghost: { summary: 'x' } } }), /is not a folder/)
        await Architecture.UpdateAsync(root, known, { folders: { src: { summary: null } } })
        assert.deepEqual((await Architecture.ReadAsync(root, known)).folders, {})
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync moves a file to a layer, edits fields, and writes the file in a stable format', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: ['base', 'ui'], files: { 'src/a.ts': { layer: 'base', tags: ['core'], summary: 'Does a.' } }, notes: { keep: 'me' } }))
    const known = ['src/a.ts', 'src/b.ts']
    try
    {
        // Setting a layer, clearing a field with null, and adding an entry for a file that had none.
        const result = await Architecture.UpdateAsync(root, known, {
            files: { 'src/a.ts': { layer: 'ui', summary: null }, 'src/b.ts': { layer: 'base', tags: ['io', 'weird'] } },
        })
        assert.deepEqual(result.architecture.files['src/a.ts'], { layer: 'ui', tags: ['core'] })
        assert.deepEqual(result.architecture.files['src/b.ts'], { layer: 'base', tags: ['io', 'weird'] })
        assert.match(result.notes.join(' '), /"weird" is not in the vocabulary/)

        // The file is written whole and by hand-style: tags on one line, other top-level fields kept.
        const text = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
        assert.match(text, /"tags": \["io", "weird"\]/)
        assert.deepEqual(JSON.parse(text).notes, { keep: 'me' })

        // Clearing the last field of an entry removes the entry; a new layer list replaces the old.
        await Architecture.UpdateAsync(root, known, { files: { 'src/b.ts': { layer: null, tags: null } }, layers: ['ui', 'base', 'extra'] })
        const after = await Architecture.ReadAsync(root, known)
        assert.equal('src/b.ts' in after.files, false)
        assert.deepEqual(after.layers, ['ui', 'base', 'extra'])
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync is all or nothing, and reports every problem', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: ['base'], files: { 'src/a.ts': { layer: 'base' } } }))
    const known = ['src/a.ts', 'src/b.ts']
    const before = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
    try
    {
        await assert.rejects(Architecture.UpdateAsync(root, known, {
            files: { 'src/b.ts': { layer: 'nowhere' }, 'src/ghost.ts': { summary: 'x' }, 'src/a.ts': { tags: [''] } },
        }), (error: Error) =>
            /layer "nowhere" is not in layers/.test(error.message) && /"src\/ghost\.ts" is not a file/.test(error.message) && /tags must be a list/.test(error.message))
        await assert.rejects(Architecture.UpdateAsync(root, known, { layers: ['a', 'a'] }), /unique/)
        assert.equal(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'), before, 'nothing was written')

        // A file that cannot be understood is never overwritten.
        await writeFile(join(root, '.codespace', 'architecture.json'), '{ broken')
        await assert.rejects(Architecture.UpdateAsync(root, known, { layers: ['x'] }), /cannot be changed until it is fixed/)
        assert.equal(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'), '{ broken')
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync refuses a change whose fields have the wrong type, and writes nothing', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: ['base'], systems: {}, files: { 'src/a.ts': { layer: 'base' } } }))
    const known = ['src/a.ts', 'src/b.ts']
    const before = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
    try
    {
        await assert.rejects(Architecture.UpdateAsync(root, known, { files: { 'src/a.ts': { summary: 5 } } } as never), /summary must be text/)
        await assert.rejects(Architecture.UpdateAsync(root, known, { subsystems: { bogus: 'not-an-object' } } as never), /"bogus" must be an object/)
        await assert.rejects(Architecture.UpdateAsync(root, known, { layers: 'base' } as never), /"layers" must be a list/)
        await assert.rejects(Architecture.UpdateAsync(root, known, { files: { 'src/a.ts': { tags: [5] } } } as never), /tags must be a list/)
        assert.equal(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'), before, 'nothing was written')
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync renames an entry to follow a moved file, and creates the file when there is none', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: ['base'], files: { 'src/old.ts': { layer: 'base', summary: 'Moved.' }, 'src/a.ts': { layer: 'base' } } }))
    const known = ['src/a.ts', 'src/b.ts']
    try
    {
        await assert.rejects(Architecture.UpdateAsync(root, known, { renames: [{ from: 'src/old.ts', to: 'src/a.ts' }] }), /already has an entry/)
        await assert.rejects(Architecture.UpdateAsync(root, known, { renames: [{ from: 'src/old.ts', to: 'src/nowhere.ts' }] }), /not a file in the repository/)
        await Architecture.UpdateAsync(root, known, { renames: [{ from: 'src/old.ts', to: 'src/b.ts' }] })
        const after = await Architecture.ReadAsync(root, known)
        assert.deepEqual(after.files['src/b.ts'], { layer: 'base', summary: 'Moved.' })
        assert.deepEqual(after.warnings, [])
    }
    finally { await removeTemp(root) }

    // With no file at all, the first update makes it.
    const bare = await MakeArchRepo(null)
    try
    {
        await Architecture.UpdateAsync(bare, ['src/a.ts'], { layers: ['base'], files: { 'src/a.ts': { layer: 'base' } } })
        assert.deepEqual((await Architecture.ReadAsync(bare, ['src/a.ts'])).files, { 'src/a.ts': { layer: 'base' } })
    }
    finally { await removeTemp(bare) }
})

test('UpdateAsync keeps simultaneous changes from overwriting each other', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({ layers: ['base'], files: {} }))
    const known = ['src/a.ts', 'src/b.ts']
    try
    {
        await Promise.all([
            Architecture.UpdateAsync(root, known, { files: { 'src/a.ts': { layer: 'base' } } }),
            Architecture.UpdateAsync(root, known, { files: { 'src/b.ts': { layer: 'base' } } }),
        ])
        assert.deepEqual(Object.keys((await Architecture.ReadAsync(root, known)).files).sort(), ['src/a.ts', 'src/b.ts'])
    }
    finally { await removeTemp(root) }
})

function MakeFolders(architecture: object): Promise<string>
{
    return makeRepo({
        'src/repo/a.ts': 'export const a = 1\n',
        'src/repo/deep/b.ts': 'export const b = 1\n',
        'src/server/c.ts': 'export const c = 1\n',
        'public/d.ts': 'export const d = 1\n',
        'docs/e.md': '# E\n',
        '.codespace/architecture.json': JSON.stringify(architecture),
    }, 'codespace-sub-')
}
const folderFiles = ['src/repo/a.ts', 'src/repo/deep/b.ts', 'src/server/c.ts', 'public/d.ts', 'docs/e.md']

test('Architecture reads subsystems as bundles of folders, and a file belongs to the longest matching folder', async () =>
{
    const root = await MakeFolders({
        layers: ['base'],
        subsystems: { repo: { summary: '  Reads repositories.  ', folders: ['src/repo/'] }, deep: { folders: ['src/repo/deep'] }, server: { folders: ['src/server', './public'] } },
        files: { 'src/repo/a.ts': { layer: 'base' } },
    })
    try
    {
        const result = await Architecture.ReadAsync(root, folderFiles)
        assert.deepEqual(result.subsystems, { repo: { summary: 'Reads repositories.', folders: ['src/repo'] }, deep: { folders: ['src/repo/deep'] }, server: { folders: ['src/server', 'public'] } })
        assert.equal(SubsystemOfPath(result.subsystems, 'src/repo/a.ts'), 'repo')
        assert.equal(SubsystemOfPath(result.subsystems, 'src/repo/deep/b.ts'), 'deep')
        assert.equal(SubsystemOfPath(result.subsystems, 'public/d.ts'), 'server')
        assert.equal(SubsystemOfPath(result.subsystems, 'docs/e.md'), undefined)
        assert.equal(SubsystemOfPath(result.subsystems, 'src/repository/x.ts'), undefined, 'a folder matches whole path segments, not characters')
        assert.equal('system' in result.files['src/repo/a.ts']!, false, 'a file entry has no subsystem field')
    }
    finally { await removeTemp(root) }
})

test('Architecture warns about a folder no subsystem owns, a subsystem folder that is gone, and a folder listed twice', async () =>
{
    const root = await MakeFolders({
        layers: [],
        subsystems: { repo: { folders: ['src/repo', 'src/missing'] }, other: { folders: ['src/repo'] } },
        files: {},
    })
    try
    {
        const result = await Architecture.ReadAsync(root, folderFiles)
        const text = result.warnings.join('\n')
        assert.match(text, /No subsystem owns these folders: docs, public, src\/server\./)
        assert.doesNotMatch(text, /src\/repo\/deep|folders: .*\bsrc,/, 'a folder inside an owned folder is owned, and a folder of owned folders needs no owner')
        assert.match(text, /"repo" lists "src\/missing", which is not a folder/)
        assert.match(text, /"src\/repo" is listed by the subsystem "repo" and by "other"/)
        assert.deepEqual(result.subsystems.other, { folders: [] })
    }
    finally { await removeTemp(root) }
})

test('An architecture file with no subsystems warns about no folder', async () =>
{
    const root = await MakeFolders({ layers: [], files: {} })
    try { assert.deepEqual((await Architecture.ReadAsync(root, folderFiles)).warnings, []) }
    finally { await removeTemp(root) }
})

test('UpdateAsync declares, edits, and removes subsystems', async () =>
{
    const root = await MakeFolders({ layers: ['base'], files: {} })
    try
    {
        let updated = await Architecture.UpdateAsync(root, folderFiles, { subsystems: { repo: { summary: 'Repos.', folders: ['src/repo'] }, page: { folders: ['public'] } } })
        assert.deepEqual(updated.architecture.subsystems, { repo: { summary: 'Repos.', folders: ['src/repo'] }, page: { folders: ['public'] } })

        updated = await Architecture.UpdateAsync(root, folderFiles, { subsystems: { repo: { summary: null, folders: ['src/repo', 'src/server'] } } })
        assert.deepEqual(updated.architecture.subsystems.repo, { folders: ['src/repo', 'src/server'] })

        const text = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
        const saved = JSON.parse(text)
        assert.deepEqual(saved.subsystems.repo, { folders: ['src/repo', 'src/server'] })
        assert.ok('page' in saved.subsystems, 'the page subsystem is kept')

        updated = await Architecture.UpdateAsync(root, folderFiles, { subsystems: { repo: null } })
        assert.deepEqual(Object.keys(updated.architecture.subsystems), ['page'])
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync refuses a subsystem with no folders, a folder in two subsystems, and a folder that is not there', async () =>
{
    const root = await MakeFolders({ layers: [], subsystems: { repo: { folders: ['src/repo'] } }, files: {} })
    try
    {
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { subsystems: { empty: { summary: 'None.' } } }), /"empty" has no folders/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { subsystems: { empty: { folders: [] } } }), /"empty" has no folders/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { subsystems: { page: { folders: ['src/repo'] } } }), /"src\/repo" is listed by both "repo" and "page"/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { subsystems: { page: { folders: ['nowhere'] } } }), /"nowhere" is not a folder in the repository/)
        assert.deepEqual(Object.keys((await Architecture.ReadAsync(root, folderFiles)).subsystems), ['repo'], 'a refused change writes nothing')
    }
    finally { await removeTemp(root) }
})

test('Architecture reads systems that group subsystems, each subsystem in one system', async () =>
{
    const root = await MakeFolders({
        layers: [],
        subsystems: { repo: { folders: ['src/repo'] }, server: { folders: ['src/server'] }, page: { folders: ['public'] } },
        systems: {
            Reading: { summary: '  Reads.  ', subsystems: ['repo'] },
            Serving: { summary: 'Serves.', subsystems: ['server', 'repo', 'ghost'] },
        },
        files: {},
    })
    try
    {
        const result = await Architecture.ReadAsync(root, folderFiles)
        assert.deepEqual(result.systems.Reading, { summary: 'Reads.', subsystems: ['repo'] })
        // "repo" is already in Reading, so Serving keeps only server; "ghost" is not a subsystem.
        assert.deepEqual(result.systems.Serving, { summary: 'Serves.', subsystems: ['server'] })
        const text = result.warnings.join('\n')
        assert.match(text, /The system "Serving" groups "ghost", which is not a declared subsystem/)
        assert.match(text, /The subsystem "repo" is claimed by the system "Reading" and by "Serving"/)
        assert.match(text, /No system groups the subsystem: page/)
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync declares, edits, and removes systems, and refuses a subsystem in two', async () =>
{
    const root = await MakeFolders({ layers: [], subsystems: { repo: { folders: ['src/repo'] }, server: { folders: ['src/server'] } }, files: {} })
    try
    {
        const updated = await Architecture.UpdateAsync(root, folderFiles, { systems: { Reading: { summary: 'Reads.', subsystems: ['repo'] } } })
        assert.deepEqual(updated.architecture.systems, { Reading: { summary: 'Reads.', subsystems: ['repo'] } })

        // The systems section is written to the file, right after the subsystems.
        const text = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
        assert.match(text, /\n  "systems": \{/)
        assert.deepEqual(JSON.parse(text).systems.Reading.subsystems, ['repo'])

        const widened = await Architecture.UpdateAsync(root, folderFiles, { systems: { Reading: { summary: null, subsystems: ['repo', 'server'] } } })
        assert.deepEqual(widened.architecture.systems.Reading, { subsystems: ['repo', 'server'] })

        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { systems: { Serving: { subsystems: ['repo'] } } }), /"repo" is in both "Reading" and "Serving"/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { systems: { Empty: { subsystems: [] } } }), /"Empty" holds no subsystems/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { systems: { Bad: { subsystems: ['ghost'] } } }), /"Bad" groups "ghost", which is not a declared subsystem/)

        await Architecture.UpdateAsync(root, folderFiles, { systems: { Reading: null } })
        assert.deepEqual(Object.keys((await Architecture.ReadAsync(root, folderFiles)).systems), [])
    }
    finally { await removeTemp(root) }
})

test('UpdateAsync refuses the retired keys: concepts, a file system, an operation group', async () =>
{
    const root = await MakeFolders({ layers: ['base'], files: {} })
    try
    {
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { concepts: { operations: {} } } as never), /"concepts" is not a key of a change/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { files: { 'docs/e.md': { system: 'meta' } } } as never), /"system" is not a field of a file entry/)
        await assert.rejects(Architecture.UpdateAsync(root, folderFiles, { operations: { Run: { group: 'Live' } } } as never), /"group" is not a field of an operation/)
    }
    finally { await removeTemp(root) }
})

test('An older file still reads without failing, warns, and drops its retired keys on the next write', async () =>
{
    const root = await MakeFolders({
        layers: ['base'],
        files: { 'public/d.ts': { system: 'browser', layer: 'base', summary: 'D.' } },
        concepts: { data: {}, operations: { Run: { steps: [{ text: 'Go.', files: ['public/d.ts'] }] } } },
    })
    try
    {
        const readResult = await Architecture.ReadAsync(root, folderFiles)
        assert.deepEqual(readResult.subsystems, {})
        assert.deepEqual(readResult.operations, {})
        assert.deepEqual(readResult.files['public/d.ts'], { layer: 'base', summary: 'D.' })
        assert.match(readResult.warnings.join(' '), /still has "concepts", which is no longer read/)

        await Architecture.UpdateAsync(root, folderFiles, { files: { 'docs/e.md': { summary: 'E.' } } })
        const text = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
        assert.doesNotMatch(text, /"concepts"|"system"/)
        assert.deepEqual(JSON.parse(text).files['public/d.ts'], { layer: 'base', summary: 'D.' })
    }
    finally { await removeTemp(root) }
})

test('The server vocabulary and the browser colours are one ordered set', () =>
{
    assert.deepEqual(Object.keys(TAG_COLORS), [...TAG_VOCABULARY])
    assert.ok(TAG_VOCABULARY.length > 0)
})

test('Operations and data are top-level keys, are merged by name, and an operation has no group', async () =>
{
    const root = await MakeArchRepo(JSON.stringify({
        layers: ['base'],
        files: {},
        data: { Store: { summary: 'The store.', layer: 'base', files: ['src/b.ts'] } },
        operations: { Run: { summary: 'Runs.', reads: ['Store'], steps: [{ text: 'Go.', files: ['src/a.ts'] }], group: 'Old' } },
    }))
    try
    {
        const known = ['src/a.ts', 'src/b.ts']
        let readResult = await Architecture.ReadAsync(root, known)
        assert.deepEqual(Object.keys(readResult.data), ['Store'])
        assert.deepEqual(readResult.operations.Run?.files, ['src/a.ts'])
        assert.equal('group' in readResult.operations.Run!, false)

        await Architecture.UpdateAsync(root, known, { operations: { Run: { writes: ['Store'] }, Idle: { summary: 'Waits.' } }, data: { Log: { summary: 'The log.' } } })
        readResult = await Architecture.ReadAsync(root, known)
        assert.deepEqual(readResult.operations.Run?.reads, ['Store'])
        assert.deepEqual(readResult.operations.Run?.writes, ['Store'])
        assert.deepEqual(Object.keys(readResult.operations), ['Run', 'Idle'])
        assert.deepEqual(Object.keys(readResult.data), ['Store', 'Log'])

        const text = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
        assert.doesNotMatch(text, /"concepts"|"group"/)
        assert.match(text, /\n  "operations": \{/)
        assert.match(text, /\n  "data": \{/)

        await Architecture.UpdateAsync(root, known, { operations: { Idle: null } })
        assert.deepEqual(Object.keys((await Architecture.ReadAsync(root, known)).operations), ['Run'])
    }
    finally { await removeTemp(root) }
})
