import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Ledger } from '../../src/repo/describe/Ledger.ts'
import { Repo } from '../../src/repo/read/Repo.ts'
import { MaxFileNote, MaxNote, MaxShown, MaxTitle } from '../../src/repo/ShowLimits.ts'
import { makeRepo, removeTemp, request, send, startApi, waitFor, watchStream } from '../support.ts'

function BuildRepoAsync(): Promise<string>
{
    return makeRepo({
        'src/a.ts': "import { b } from './b.ts'\nexport const a = b\n",
        'src/b.ts': 'export const b = 1\n',
        '.codespace/architecture.json': JSON.stringify({
            layers: ['base', 'ui'],
            files: { 'src/a.ts': { layer: 'base' }, 'src/b.ts': { layer: 'ui' } },
            folders: { src: { summary: 'The source.' } },
        }),
    })
}

test('The API reads the architecture and the import graph', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        const architecture = await send(port, '/api/architecture')
        assert.deepEqual(architecture.body.layers, ['base', 'ui'])
        assert.equal(architecture.body.files['src/b.ts'].layer, 'ui')
        assert.equal(architecture.body.folders.src, 'The source.')

        const graph = await send(port, '/api/graph')
        assert.deepEqual(graph.body.edges, [['src/a.ts', 'src/b.ts']])
        assert.deepEqual((await send(port, '/api/graph?folder=docs')).body.edges, [])
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('A design view is replayed to a page that connects late, and a flow keeps and restores it', async () =>
{
    const root = await makeRepo({
        'src/a.ts': 'export const a = 1\n',
        '.codespace/architecture.json': JSON.stringify({
            layers: ['base'],
            subsystems: { reader: { folders: ['src'] } },
            files: { 'src/a.ts': { layer: 'base', tags: ['core'], summary: 'Keeps the record.' } },
        }),
    })
    const { port, workspace, stop } = await startApi(root)
    try
    {
        assert.equal((await request(port, 'POST', '/api/view', { action: 'lens', lens: 'design' })).status, 200)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'open', kind: 'subsystem', name: 'reader' })).status, 200)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'filter', subsystems: ['reader'], layers: [] })).status, 200)

        // A page that connects now is told the design view, so a reload keeps what the map is opening.
        const messages: string[] = []
        const stream = watchStream(port, '/api/view/events', messages)
        stream.end()
        await waitFor(() => /"type":"open","kind":"subsystem","name":"reader"/.test(messages.join('')) &&
            /"type":"lens","lens":"design"/.test(messages.join('')) && /"type":"filter"/.test(messages.join('')))
        stream.destroy()

        // A flow saved with no files keeps the design view the map is opening now.
        const saved = await request(port, 'POST', '/api/flows', { action: 'save', flow: { name: 'Reader campus' } })
        assert.equal(saved.status, 200, saved.text)
        assert.deepEqual(saved.body.flows[0].files, [])
        assert.deepEqual(saved.body.flows[0].view, { lens: 'design', open: { kind: 'subsystem', name: 'reader' }, filter: { subsystems: ['reader'], layers: [] } })

        // Another view replaces it, and showing the flow brings the saved one back.
        await request(port, 'POST', '/api/view', { action: 'lens', lens: 'folders' })
        await request(port, 'POST', '/api/view', { action: 'open', kind: 'root' })
        assert.equal((await request(port, 'POST', '/api/flows', { action: 'show', name: 'Reader campus' })).status, 200)
        assert.deepEqual(workspace.view.Design(), { lens: 'design', open: { kind: 'subsystem', name: 'reader' }, filter: { subsystems: ['reader'], layers: [] } })
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('Changes are refused from another host, another site, or without JSON', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        const change = { files: { 'src/a.ts': { layer: 'ui' } } }
        assert.equal((await request(port, 'POST', '/api/architecture', change, { Host: 'my-laptop.example:8443' })).status, 403)
        assert.equal((await request(port, 'POST', '/api/architecture', change, { Origin: 'https://evil.example' })).status, 403)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'clear' }, { 'Content-Type': 'text/plain' })).status, 403)

        // The same change from this machine, as a local host name, goes through.
        assert.equal((await request(port, 'POST', '/api/architecture', change, { Host: `localhost:${port}` })).status, 200)
        assert.match(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'), /"src\/a.ts": \{\n\s+"layer": "ui"/)

        // The change is stamped in the ledger, so a later edit is seen as a change rather than a new file.
        const ledger = JSON.parse(await readFile(join(root, '.codespace', 'ingested.json'), 'utf8'))
        assert.ok(ledger.files['src/a.ts'], 'the applied file is recorded')
        await writeFile(join(root, 'src', 'a.ts'), "import { b } from './b.ts'\nexport const a = b + 1\n")
        const openedRepo = await Repo.OpenAsync(root)
        assert.deepEqual(await Ledger.ChangedAsync(openedRepo, await Ledger.ReadAsync(openedRepo.Root), ['src/a.ts']), ['src/a.ts'])
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('A bad architecture change is a 400 with the reasons, and writes nothing', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    const before = await readFile(join(root, '.codespace', 'architecture.json'), 'utf8')
    try
    {
        const result = await request(port, 'POST', '/api/architecture', { files: { 'src/a.ts': { layer: 'missing' }, 'nope.ts': { summary: 'x' } } })
        assert.equal(result.status, 400)
        assert.match(result.body.error, /layer "missing" is not in layers/)
        assert.match(result.body.error, /"nope\.ts" is not a file/)
        assert.equal(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'), before)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('The view shows files, replays to a late page, and rejects unknown paths', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        assert.equal((await request(port, 'POST', '/api/view', { action: 'show', files: ['nowhere.ts'] })).status, 400)
        const shown = await request(port, 'POST', '/api/view', {
            action: 'show', trace: true, title: 'A to B', note: 'a uses b',
            files: [{ path: 'src/a.ts', note: 'starts' }, 'src/b.ts', { path: 'src/ghost.ts' }],
        })
        assert.deepEqual(shown.body, { ok: true, shown: 2, unknown: ['src/ghost.ts'] })
        assert.equal((await send(port, '/api/view')).body.shown.trace, true)

        // A page that connects now is told what is already shown, then hears later changes.
        const messages: string[] = []
        const stream = watchStream(port, '/api/view/events', messages)
        stream.end()
        await waitFor(() => /"type":"show".*"title":"A to B"/.test(messages.join('')))
        await request(port, 'POST', '/api/view', { action: 'focus', path: 'src' })
        await request(port, 'POST', '/api/view', { action: 'clear' })
        await waitFor(() => /"type":"focus","path":"src"/.test(messages.join('')) && /"type":"clear"/.test(messages.join('')))
        stream.destroy()

        assert.equal((await request(port, 'POST', '/api/view', { action: 'focus', path: 'src/ghost' })).status, 400)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'jump' })).status, 400)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('The view isolates an ad-hoc set of files, replays it, and clears it', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        assert.equal((await request(port, 'POST', '/api/view', { action: 'isolate', files: ['nowhere.ts'] })).status, 400)
        const isolated = await request(port, 'POST', '/api/view', { action: 'isolate', files: ['src/a.ts', 'src/ghost.ts', 'src/a.ts'] })
        assert.deepEqual(isolated.body, { ok: true, isolated: 1, unknown: ['src/ghost.ts'] })
        assert.deepEqual((await send(port, '/api/view')).body.isolated, ['src/a.ts'])

        // A page that connects now is told what is isolated.
        const messages: string[] = []
        const stream = watchStream(port, '/api/view/events', messages)
        stream.end()
        await waitFor(() => /"type":"isolate","files":\["src\/a.ts"\]/.test(messages.join('')))
        stream.destroy()

        // An empty list removes the isolation.
        assert.deepEqual((await request(port, 'POST', '/api/view', { action: 'isolate', files: [] })).body, { ok: true, isolated: 0, unknown: [] })
        assert.equal((await send(port, '/api/view')).body.isolated, null)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('A show request is capped, and its title, note, and file notes are cut to their limits', async () =>
{
    const files: Record<string, string> = {}
    for (let index = 0; index < MaxShown + 1; index++)
    {
        files[`src/f${index}.ts`] = `export const f${index} = ${index}\n`
    }
    const root = await makeRepo(files)
    const { port, stop } = await startApi(root)
    try
    {
        const paths = Object.keys(files)
        const listed = paths.map((path, index) => index === 0 ? { path, note: 'x'.repeat(MaxFileNote + 100) } : path)
        const shown = await request(port, 'POST', '/api/view', { action: 'show', files: listed, title: 't'.repeat(MaxTitle + 50), note: 'n'.repeat(MaxNote + 100) })
        assert.deepEqual(shown.body, { ok: true, shown: MaxShown, unknown: [] })

        const view = (await send(port, '/api/view')).body.shown
        assert.equal(view.files.length, MaxShown)
        assert.equal(view.files[0].note.length, MaxFileNote)
        assert.equal(view.title.length, 120)
        assert.equal(view.note.length, MaxNote)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('Changing the architecture tells watching pages to read it again', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        const messages: string[] = []
        const stream = watchStream(port, '/api/view/events', messages)
        stream.end()
        // Wait for the stream's first chunk, so the page is subscribed before the change is written.
        await waitFor(() => messages.join('').includes(': connected'))
        await request(port, 'POST', '/api/architecture', { files: { 'src/a.ts': { summary: 'Does a.' } } })
        await waitFor(() => /"type":"architecture"/.test(messages.join('')))
        stream.destroy()
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('Deleting the architecture removes the folder, and is refused from another host', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        const json = { 'Content-Type': 'application/json' }
        assert.equal((await request(port, 'DELETE', '/api/architecture', undefined, { ...json, Host: 'my-laptop.example:8443' })).status, 403)

        const result = await request(port, 'DELETE', '/api/architecture', undefined, { ...json, Host: `localhost:${port}` })
        assert.equal(result.status, 200)
        assert.deepEqual(result.body.layers, [])
        await assert.rejects(readFile(join(root, '.codespace', 'architecture.json'), 'utf8'), /ENOENT/)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('The agent prompt names the CLI, the repository, the commands, and the four required fields', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        const status = (await send(port, '/api/ingest/status')).body as Record<string, unknown>
        const prompt = status.prompt as string
        assert.ok(prompt.includes('src/cli/Cli.ts'), 'the prompt names the CLI')
        assert.ok(prompt.includes(root), 'the prompt names this repository')
        for (const command of ['status', 'next', 'apply', 'install', 'refine', 'design'])
        {
            assert.ok(prompt.includes(command), `the prompt names the ${command} command`)
        }
        // The design pass rides along with the ingest, so the copied prompt carries its guide too.
        assert.match(prompt, /An operation is one thing the software does/)
        assert.deepEqual(status.design, { started: false, operations: 0, data: 0, unplaced: 0, changedOperations: 0, changedData: 0 })
        for (const field of ['"summary"', '"subsystems"', '"layer"', '"tags"'])
        {
            assert.ok(prompt.includes(field), `the prompt names the ${field} field`)
        }

        // The rules that keep a description honest, not just the command words.
        assert.match(prompt, /a folder belongs to one subsystem only/)
        assert.match(prompt, /Layers are shared by every subsystem/)
        assert.match(prompt, /Every file entry needs all three: a one-sentence summary, tags from .+, and a layer\./)
        assert.match(prompt, /a "tests"\s+layer goes above everything it imports,\s+at the top of the ladder/)
        assert.match(prompt, /Generated and vendored files are\s+already settled for you/)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('POST /api/design preserves omitted fields on an existing operation and datum', async () =>
{
    const root = await BuildRepoAsync()
    const { port, stop } = await startApi(root)
    try
    {
        await request(port, 'POST', '/api/design', {
            kind: 'data', name: 'Source', summary: 'Files.', layer: 'ui', files: ['src/a.ts'], rules: ['Kept on disk.'],
        })
        await request(port, 'POST', '/api/design', {
            kind: 'operation', name: 'Run', summary: 'Old.', reads: ['Source'], writes: [],
            steps: [{ text: 'Read it.', files: ['src/a.ts'] }], rules: ['Never leaves root.'],
        })

        const datumUpdate = await request(port, 'POST', '/api/design', { kind: 'data', name: 'Source', summary: 'Updated files.' })
        assert.equal(datumUpdate.status, 200)
        assert.deepEqual(datumUpdate.body.entry.rules, ['Kept on disk.'])

        const opUpdate = await request(port, 'POST', '/api/design', { kind: 'operation', name: 'Run', summary: 'New.' })
        assert.equal(opUpdate.status, 200)
        assert.deepEqual(opUpdate.body.entry.reads, ['Source'])
        assert.deepEqual(opUpdate.body.entry.rules, ['Never leaves root.'])
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('The view reports a bad block or anchor and echoes the marks it keeps', async () =>
{
    const root = await makeRepo({
        'src/a.ts': 'export function Start(): void\n{\n}\n',
        'src/b.ts': 'export const b = 1\n',
        '.codespace/architecture.json': JSON.stringify({
            layers: ['base'],
            files: { 'src/a.ts': { layer: 'base' }, 'src/b.ts': { layer: 'base' } },
            data: { ledger: { summary: 'The records.' } },
        }),
    })
    const { port, stop } = await startApi(root)
    try
    {
        const shown = await request(port, 'POST', '/api/view', {
            action: 'show', trace: true,
            files: [{ path: 'src/ghost.ts' }, { path: 'src/a.ts', note: 'Begins.', block: 'Start' }, { path: 'src/b.ts', block: 'Missing' }],
            marks: [
                { id: 'gate', shape: 'cone', means: 'The gate.', at: { step: 1 } },
                { id: 'lost', shape: 'box', means: 'On the ghost.', at: { step: 0 } },
                { id: 'far', shape: 'box', means: 'Beyond the list.', at: { step: 9 } },
                { id: 'book', shape: 'sphere', means: 'The records.', at: { datum: 'ledger' } },
                { id: 'void', shape: 'sphere', means: 'No such data.', at: { datum: 'nothing' } },
            ],
            links: [{ from: 'gate', to: 'book', means: 'fills' }, { from: 'gate', to: 'void', means: 'lost' }],
        })
        assert.equal(shown.status, 200, shown.text)
        assert.deepEqual(shown.body.unknown, ['src/ghost.ts', 'src/b.ts#Missing', 'step:0', 'step:9', 'datum:nothing'])

        const echoed = (await send(port, '/api/view')).body.shown
        assert.deepEqual(echoed.files, [{ path: 'src/a.ts', note: 'Begins.', block: 'Start' }, { path: 'src/b.ts', note: '' }])
        assert.deepEqual(echoed.marks.map((mark: { id: string, at: unknown }) => [mark.id, mark.at]), [['gate', { step: 0 }], ['book', { datum: 'ledger' }]])
        assert.deepEqual(echoed.links, [{ from: 'gate', to: 'book', means: 'fills' }])

        const bad = await request(port, 'POST', '/api/view', { action: 'show', files: ['src/a.ts'], marks: [{ id: 'a', shape: 'blob', means: 'x', at: { step: 0 } }] })
        assert.equal(bad.status, 400)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})

test('An explain request draws marks and links on files and data entries without any files', async () =>
{
    const root = await makeRepo({
        'src/a.ts': 'export function Start(): void\n{\n}\n',
        'src/b.ts': 'export const b = 1\n',
        '.codespace/architecture.json': JSON.stringify({
            layers: ['base'],
            files: { 'src/a.ts': { layer: 'base' }, 'src/b.ts': { layer: 'base' } },
            data: { ledger: { summary: 'The records.' } },
        }),
    })
    const { port, stop } = await startApi(root)
    try
    {
        const explained = await request(port, 'POST', '/api/view', {
            action: 'explain', title: 'How the ledger fills', note: 'One idea.',
            marks: [
                { id: 'book', shape: 'sphere', means: 'The records.', at: { datum: 'ledger' } },
                { id: 'gate', shape: 'cone', means: 'The gate.', at: { file: 'src/a.ts' } },
                { id: 'lost', shape: 'box', means: 'Nowhere.', at: { file: 'src/ghost.ts' } },
            ],
            links: [{ from: 'gate', to: 'book', means: 'fills' }, { from: 'gate', to: 'lost', means: 'fades' }],
            concepts: { sphere: 'stored data', cone: 'an entry point', box: 'a dropped idea' },
        })
        assert.equal(explained.status, 200, explained.text)
        assert.deepEqual(explained.body, { ok: true, marks: 2, links: 1, unknown: ['file:src/ghost.ts'] })

        const shown = (await send(port, '/api/view')).body.shown
        assert.deepEqual(shown.files, [])
        assert.equal(shown.trace, false)
        assert.equal(shown.title, 'How the ledger fills')
        assert.deepEqual(shown.marks.map((mark: { id: string }) => mark.id), ['book', 'gate'])
        assert.deepEqual(shown.links, [{ from: 'gate', to: 'book', means: 'fills' }])
        // The concept of the shape no kept mark wears is left out.
        assert.deepEqual(shown.concepts, { sphere: 'stored data', cone: 'an entry point' })

        // Nothing to put on the map, a shape the map cannot draw, or a concept for an unknown shape is refused.
        assert.equal((await request(port, 'POST', '/api/view', { action: 'explain', marks: [] })).status, 400)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'explain', marks: [{ id: 'x', shape: 'box', means: 'x', at: { file: 'src/ghost.ts' } }] })).status, 400)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'explain', marks: [{ id: 'x', shape: 'blob', means: 'x', at: { file: 'src/a.ts' } }] })).status, 400)
        assert.equal((await request(port, 'POST', '/api/view', { action: 'explain', marks: [{ id: 'x', shape: 'box', means: 'x', at: { file: 'src/a.ts' } }], concepts: { star: 'wish' } })).status, 400)

        // Clearing the explanation removes what the map shows.
        assert.equal((await request(port, 'POST', '/api/view', { action: 'clear' })).status, 200)
        assert.equal((await send(port, '/api/view')).body.shown, null)
    }
    finally
    {
        await stop()
        await removeTemp(root)
    }
})
