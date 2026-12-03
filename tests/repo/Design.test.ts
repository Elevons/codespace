import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RunAsync } from '../../src/cli/Cli.ts'
import { Architecture } from '../../src/repo/describe/Architecture.ts'
import { DesignDriftAsync, DesignLeft, DesignNextAsync, RecordAppliedAsync, ReviewDesign } from '../../src/repo/describe/Design.ts'
import { Ledger } from '../../src/repo/describe/Ledger.ts'
import { designFileOwners, designSpineLayout, designDataClaims, designTrace, designFilterView, designFraming, designStems } from '../../public/core/rules.ts'
import { Graph } from '../../src/repo/read/Graph.ts'
import { Repo } from '../../src/repo/read/Repo.ts'
import { makeRepo, removeTemp } from '../support.ts'

const Known = ['src/a.ts', 'src/b.ts', 'src/Cli.ts']

async function readDesign(root: string, known: readonly string[])
{
    const architecture = await Architecture.ReadAsync(root, [...known])
    return { data: architecture.data, operations: architecture.operations }
}

function repo(design?: unknown): Promise<string>
{
    return makeRepo({
        'src/a.ts': "import { b } from './b.ts'\nexport const a = b\n",
        'src/b.ts': 'export const b = 1\n',
        'src/Cli.ts': "if (command === 'run') console.log(1)\nif (path === '/api/data') {}\n",
        '.codespace/architecture.json': JSON.stringify({ layers: ['data', 'top'], subsystems: { core: { folders: ['src'] } }, files: { 'src/Cli.ts': { tags: ['entry'], summary: 'Runs.' } }, ...(design === undefined ? {} : design as object) }),
    }, 'codespace-design-')
}

test('Design reads layers, rules, and steps, and drop what does not exist', async () =>
{
    const root = await repo({
        data: { Data: { summary: 'The data.', layer: 'data', rules: ['Never empty.', 3] }, Lost: { layer: 'nowhere' } },
        operations: {
            Run: {
                reads: ['Data', 'Ghost'], writes: ['Data'], rules: ['Runs once.'],
                steps: [{ text: 'Do it.', files: ['src/a.ts', 'src/missing.ts'] }, { text: '' }, { text: 'Then more.' }],
            },
        },
    })
    try
    {
        const { data, operations, warnings } = await Architecture.ReadAsync(root, Known)
        const design = { data, operations }
        assert.deepEqual(design.data.Data, { summary: 'The data.', layer: 'data', rules: ['Never empty.'] })
        assert.deepEqual(design.data.Lost, {})
        assert.deepEqual(design.operations.Run, {
            files: ['src/a.ts'], reads: ['Data'], writes: ['Data'], rules: ['Runs once.'],
            steps: [{ text: 'Do it.', files: ['src/a.ts'] }, { text: 'Then more.', files: [] }],
        })
        assert.ok(warnings.some((warning) => /nowhere/.test(warning)), 'an unknown layer is reported')
        assert.ok(warnings.some((warning) => /Ghost/.test(warning)), 'an undeclared datum is reported')
        assert.ok(warnings.some((warning) => /missing\.ts/.test(warning)), 'a missing file is reported')
    }
    finally { await removeTemp(root) }
})

test('A design patch merges by name, removes with null, and keeps the file stable', async () =>
{
    const root = await repo()
    try
    {
        await Architecture.UpdateAsync(root, Known, {
            data: { Data: { summary: 'The data.', layer: 'data', rules: ['Never empty.'] }, Report: { summary: 'A report.', layer: 'top' } },
            operations: { Run: { summary: 'Runs.', reads: ['Data'], writes: ['Report'], steps: [{ text: 'Read it.', files: ['src/a.ts'] }, { text: 'Write it.', files: ['src/b.ts'] }], rules: ['Once.'] } },
        })
        let read = (await readDesign(root, Known))
        assert.deepEqual(read.operations.Run?.files, ['src/a.ts', 'src/b.ts'])
        assert.equal(read.operations.Run?.steps.length, 2)

        // Only the named fields change; null removes a field; a list replaces the old one.
        await Architecture.UpdateAsync(root, Known, { data: { Data: { layer: null, rules: ['Always one.'] } }, operations: { Run: { rules: null, writes: [] } } })
        read = (await readDesign(root, Known))
        assert.deepEqual(read.data.Data, { summary: 'The data.', rules: ['Always one.'] })
        assert.deepEqual(read.operations.Run?.rules, [])
        assert.deepEqual(read.operations.Run?.writes, [])
        assert.equal(read.operations.Run?.summary, 'Runs.')

        const once = await readFile(join(root, '.codespace/architecture.json'), 'utf8')
        await Architecture.UpdateAsync(root, Known, { data: { Data: {} } })
        assert.equal(await readFile(join(root, '.codespace/architecture.json'), 'utf8'), once, 'writing again changes nothing')
        assert.ok(once.includes('"files": {'), 'the files section is kept')
        assert.deepEqual(JSON.parse(once).layers, ['data', 'top'])

        await Architecture.UpdateAsync(root, Known, { operations: { Run: null }, data: { Report: null } })
        read = (await readDesign(root, Known))
        assert.deepEqual(Object.keys(read.operations), [])
        assert.deepEqual(Object.keys(read.data), ['Data'])
    }
    finally { await removeTemp(root) }
})

test('A design patch is all or nothing and says what is wrong', async () =>
{
    const root = await repo({ data: { Data: { layer: 'data' } }, operations: { Run: { reads: ['Data'], writes: [] } } })
    try
    {
        const before = await readFile(join(root, '.codespace/architecture.json'), 'utf8')
        await assert.rejects(Architecture.UpdateAsync(root, Known, { data: { Data: null } }), /Cannot remove the data "Data": the operation "Run" still reads it/)
        await assert.rejects(Architecture.UpdateAsync(root, Known, { data: { Fresh: { layer: 'nowhere' } },
            operations: { New: { reads: ['Undeclared'], steps: [{ text: 'Do.', files: ['src/gone.ts'] }] } }, files: { 'src/a.ts': { summary: 'Fine.' } } }), (error: Error) =>
            /layer "nowhere"/.test(error.message) && /Undeclared/.test(error.message) && /src\/gone\.ts/.test(error.message))
        await assert.rejects(Architecture.UpdateAsync(root, Known, { data: { Data: { rules: 'no' as unknown as string[] } } }), /rules must be a list/)
        assert.equal(await readFile(join(root, '.codespace/architecture.json'), 'utf8'), before, 'nothing was written')

        // Taking the use away in the same change lets the data go.
        await Architecture.UpdateAsync(root, Known, { data: { Data: null }, operations: { Run: { reads: null } } })
        assert.deepEqual((await readDesign(root, Known)).data, {})
    }
    finally { await removeTemp(root) }
})

test('A moved file is followed in the operations that name it', async () =>
{
    const root = await repo({ data: {}, operations: { Run: { files: ['src/a.ts'], steps: [{ text: 'Do.', files: ['src/a.ts'] }] } } })
    try
    {
        await Architecture.UpdateAsync(root, Known, { files: { 'src/a.ts': { summary: 'A.' } } })
        const moved = [...Known, 'src/c.ts']
        await Architecture.UpdateAsync(root, moved, { renames: [{ from: 'src/a.ts', to: 'src/c.ts' }] })
        const run = (await readDesign(root, moved)).operations.Run
        assert.deepEqual(run?.files, ['src/c.ts'])
        assert.deepEqual(run?.steps[0]?.files, ['src/c.ts'])
    }
    finally { await removeTemp(root) }
})

test('The pass hands out the whole overview first, then what each operation still lacks', async () =>
{
    const root = await repo()
    try
    {
        const opened = await Repo.OpenAsync(root)
        const first = await DesignNextAsync(opened, await Architecture.ReadAsync(root, Known), await Graph.BuildAsync(opened), 6, 'cli.ts')
        assert.equal(first.mode, 'overview')
        assert.equal(first.remaining, 1)
        assert.deepEqual(first.overview?.files.map((file) => file.path), ['src/Cli.ts', 'src/a.ts', 'src/b.ts'])
        assert.equal(first.overview?.files[0]?.summary, 'Runs.')
        assert.match(first.guide, /plain words/)

        await Architecture.UpdateAsync(root, Known, {
            data: { Data: { summary: 'Data.' } },
            operations: { Run: { files: ['src/a.ts'] }, Done: { reads: ['Data'], steps: [{ text: 'Do.', files: ['src/b.ts'] }] } },
        })
        const second = await DesignNextAsync(opened, await Architecture.ReadAsync(root, Known), await Graph.BuildAsync(opened), 6, 'cli.ts')
        assert.equal(second.mode, 'operations')
        assert.deepEqual(second.operations.map((operation) => [operation.name, operation.missing]), [['Run', ['steps', 'reads or writes']]])
        assert.deepEqual(second.operations[0]?.files.map((file) => [file.path, file.imports]), [['src/a.ts', ['src/b.ts']]])
        assert.deepEqual(second.operations[0]?.nearby.map((file) => [file.path, file.relation]), [['src/b.ts', 'imports']])
        assert.equal(second.remaining, 3, 'the operation, the data without a layer or files, and the unplaced src/Cli.ts')

        await Architecture.UpdateAsync(root, Known, { operations: { Run: { reads: ['Data'], steps: [{ text: 'Go.', files: ['src/a.ts'] }] } } })
        const data = await DesignNextAsync(opened, await Architecture.ReadAsync(root, Known), await Graph.BuildAsync(opened), 6, 'cli.ts')
        assert.equal(data.mode, 'data')
        assert.deepEqual(data.data.map((datum) => [datum.name, datum.missing]), [['Data', ['layer', 'files']]])
        await Architecture.UpdateAsync(root, Known, { data: { Data: { layer: 'data', files: ['src/b.ts'] } } })

        const place = await DesignNextAsync(opened, await Architecture.ReadAsync(root, Known), await Graph.BuildAsync(opened), 6, 'cli.ts')
        assert.equal(place.mode, 'place', 'a described file no operation or data entry names is handed back')
        assert.deepEqual(place.unplaced.map((file) => [file.path, file.summary]), [['src/Cli.ts', 'Runs.']])
        assert.equal(place.remaining, 1)
        await Architecture.UpdateAsync(root, Known, { operations: { Run: { steps: [{ text: 'Start.', files: ['src/Cli.ts'] }, { text: 'Go.', files: ['src/a.ts'] }] } } })
        const done = await DesignNextAsync(opened, await Architecture.ReadAsync(root, Known), await Graph.BuildAsync(opened), 6, 'cli.ts')
        assert.equal(done.mode, 'done')
        assert.equal(done.remaining, 0)
    }
    finally { await removeTemp(root) }
})

test('The design command prints the pass, and apply takes a design patch', async () =>
{
    const root = await repo()
    const out: string[] = []
    const log = console.log
    console.log = (...parts: unknown[]) => { out.push(parts.join(' ')) }
    try
    {
        assert.equal(await RunAsync(['design', '--repo', root]), 0)
        assert.equal(JSON.parse(out.pop()!).mode, 'overview')
        const { writeFile } = await import('node:fs/promises')
        await writeFile(join(root, 'patch.json'), JSON.stringify({ data: { Data: { layer: 'data' } } }))
        assert.equal(await RunAsync(['apply', '--file', join(root, 'patch.json'), '--repo', root]), 0)
        assert.deepEqual((await readDesign(root, Known)).data, { Data: { layer: 'data' } })
    }
    finally
    {
        console.log = log
        await removeTemp(root)
    }
})

test('DesignLeft counts what the design still needs, without reading a file', async () =>
{
    const root = await repo({
        data: { Data: { layer: 'data' }, Loose: { summary: 'Kept somewhere.' } },
        operations: {
            Good: { summary: 'Runs.', reads: ['Data'], writes: [], steps: [{ text: 'Do it.', files: ['src/a.ts'] }] },
            Bare: { summary: 'Not written yet.' },
            Ungrounded: { summary: 'No file evidence.', reads: ['Data'], steps: [{ text: 'Magic.', files: [] }] },
        },
    })
    try
    {
        const architecture = await Architecture.ReadAsync(root, Known)
        assert.deepEqual(DesignLeft(architecture), { started: true, operations: 2, data: 2, unplaced: 1, changedOperations: 0, changedData: 0 }, 'both data lack files; src/Cli.ts is described and unplaced')
    }
    finally { await removeTemp(root) }

    const empty = await repo()
    try
    {
        const architecture = await Architecture.ReadAsync(empty, Known)
        assert.deepEqual(DesignLeft(architecture), { started: false, operations: 0, data: 0, unplaced: 0, changedOperations: 0, changedData: 0 })
    }
    finally { await removeTemp(empty) }
})

test('The overview lists every described file, tests, docs, and data tables alike, with nothing picked out', async () =>
{
    const root = await makeRepo({
        'src/Model/WorldState.cs': 'namespace Sim.Model;\npublic class WorldState { public int TickCount; }\n',
        'src/Sim/SimulationRunner.cs': 'using Sim.Model;\nnamespace Sim.Core;\npublic class SimulationRunner { public void Tick() {} }\n',
        'data/places.json': '{"places": []}\n',
        'tests/SimTests.cs': 'using Sim.Core;\nnamespace Sim.Tests;\npublic class SimTests { public void Run() {} }\n',
        'README.md': '# Sim\n',
        'package-lock.json': '{}\n',
        '.codespace/architecture.json': JSON.stringify({
            layers: ['docs', 'data', 'model', 'entry', 'tests'],
            subsystems: { sim: { summary: 'Runs the world simulation.', folders: ['src', 'data'] }, meta: { summary: 'Tests.', folders: ['tests'] } },
            folders: { 'src/Model': { summary: 'Simulation state.' } },
            files: {
                'src/Model/WorldState.cs': { layer: 'model', tags: ['data'], summary: 'Holds the live world state.' },
                'src/Sim/SimulationRunner.cs': { layer: 'entry', tags: ['orchestrate'], summary: 'Advances the simulation one tick at a time.' },
                'data/places.json': { layer: 'data', tags: ['data'], summary: 'The authored places.' },
                'tests/SimTests.cs': { layer: 'tests', tags: ['test'], summary: 'Tests the simulation.' },
                'README.md': { layer: 'docs', tags: ['config'], summary: 'Readme.' },
                'package-lock.json': { summary: 'Lockfile.' },
            },
        }),
    }, 'codespace-overview-')
    try
    {
        const opened = await Repo.OpenAsync(root)
        const known = await opened.ListFilesAsync()
        const batch = await DesignNextAsync(opened, await Architecture.ReadAsync(root, known), await Graph.BuildAsync(opened), 6, 'cli.ts')
        assert.equal(batch.mode, 'overview')
        assert.deepEqual(batch.overview?.files.map((f) => f.path), [
            'README.md', 'data/places.json', 'src/Model/WorldState.cs', 'src/Sim/SimulationRunner.cs', 'tests/SimTests.cs',
        ], 'only generated files are left out')
        assert.equal(batch.overview?.subsystems.sim?.files, 3)
        assert.deepEqual(batch.overview?.folders.find((f) => f.path === 'src/Model'), { path: 'src/Model', summary: 'Simulation state.', files: 1 })
        assert.ok(!('candidates' in batch) && !('dataCandidates' in batch) && !('entryFiles' in batch), 'no preset guesses')
    }
    finally { await removeTemp(root) }
})

test('A data entry names the files that hold it, they count as placed, follow a move, and stand under its hexagon on the map', async () =>
{
    const root = await repo({
        data: { Data: { summary: 'The data.', layer: 'data', files: ['src/b.ts', 'src/gone.ts'] } },
        operations: { Run: { writes: ['Data'], steps: [{ text: 'Do.', files: ['src/a.ts'] }] } },
    })
    try
    {
        const architecture = await Architecture.ReadAsync(root, Known)
        assert.deepEqual(architecture.data.Data?.files, ['src/b.ts'])
        assert.ok(architecture.warnings.some((w) => /src\/gone\.ts/.test(w)))
        await assert.rejects(Architecture.UpdateAsync(root, Known, { data: { Data: { files: ['src/nope.ts'] } } }), /"src\/nope\.ts" is not a file/)

        const opened = await Repo.OpenAsync(root)
        const review = ReviewDesign(architecture, await Graph.BuildAsync(opened), Known)
        assert.deepEqual(review.coverage.unplaced, ['src/Cli.ts'])

        const layout = designSpineLayout({
            center: { x: 0, z: 0 },
            files: Known.map((path) => ({ path, y: 0 })),
            data: architecture.data,
            operations: architecture.operations,
            unmappedName: 'Not in an operation',
        })
        assert.deepEqual(layout.operations.find((op) => op.name === 'Run')?.files, ['src/a.ts'])
        const hex = layout.data.find((datum) => datum.name === 'Data')!
        assert.deepEqual(hex.files, ['src/b.ts'], 'a file only the data names stands under its hexagon')
        const at = layout.home.get('src/b.ts')!
        assert.ok(Math.hypot(at.x - hex.x, at.z - hex.z) < 1, 'and sits at the hexagon, not in a column')

        const moved = [...Known, 'src/c.ts']
        await Architecture.UpdateAsync(root, Known, { files: { 'src/b.ts': { summary: 'B.' } } })
        await Architecture.UpdateAsync(root, moved, { renames: [{ from: 'src/b.ts', to: 'src/c.ts' }] })
        assert.deepEqual((await readDesign(root, moved)).data.Data?.files, ['src/c.ts'])
    }
    finally { await removeTemp(root) }
})

test('ReviewDesign blocks on uncovered subsystems and orphan data, and flags reflexion issues', async () =>
{
    const files: Record<string, string> = {
        'alpha/a1.ts': "import './a2.ts'\nimport './a3.ts'\nexport const a1 = 1\n",
        'alpha/a2.ts': "import './a4.ts'\nexport const a2 = 2\n",
        'alpha/a3.ts': 'export const a3 = 3\n',
        'alpha/a4.ts': 'export const a4 = 4\n',
        'beta/b1.ts': "import './b2.ts'\nexport const b1 = 1\n",
        'beta/b2.ts': "import './b3.ts'\nexport const b2 = 2\n",
        'beta/b3.ts': 'export const b3 = 3\n',
        'beta/b4.ts': 'export const b4 = 4\n',
    }
    const archFiles = Object.fromEntries(Object.keys(files).map((path) => [
        path,
        { layer: 'core', tags: ['core'], summary: `File ${path}.` },
    ]))
    const root = await makeRepo({
        ...files,
        '.codespace/architecture.json': JSON.stringify({
            layers: ['data', 'core'],
            subsystems: { alpha: { summary: 'Alpha.', folders: ['alpha'] }, beta: { summary: 'Beta.', folders: ['beta'] } },
            files: archFiles,
            data: {
                    Input: { summary: 'External input.', layer: 'data', files: ['alpha/a1.ts'] },
                    Orphan: { layer: 'data', files: ['alpha/a1.ts'] },
                    alpha: { summary: 'Named after a subsystem.', layer: 'data', files: ['alpha/a2.ts'] },
                },
                operations: {
                    DoAlpha: {
                        reads: ['Input'],
                        writes: ['alpha'],
                        files: ['alpha/a1.ts', 'alpha/a2.ts', 'alpha/a3.ts'],
                        steps: [{ text: 'Run alpha/a1.ts on the input.', files: ['alpha/a1.ts', 'alpha/a2.ts'] }],
                    },
                    DoAlphaCopy: {
                        summary: 'Duplicate.',
                        reads: ['Input'],
                        writes: ['alpha'],
                        steps: [{ text: 'Do alpha again.', files: ['alpha/a1.ts', 'alpha/a2.ts'] }],
                    },
                },
        }),
    }, 'codespace-review-')
    try
    {
        const opened = await Repo.OpenAsync(root)
        const known = await opened.ListFilesAsync()
        const architecture = await Architecture.ReadAsync(root, known)
        const graph = await Graph.BuildAsync(opened)

        const review = ReviewDesign(architecture, graph, known, 8)
        assert.equal(review.coverage.files, 8)
        assert.equal(review.coverage.placedFiles, 3)
        assert.deepEqual(review.coverage.unplaced, ['alpha/a4.ts', 'beta/b1.ts', 'beta/b2.ts', 'beta/b3.ts', 'beta/b4.ts'])
        assert.deepEqual(review.orphanData, ['Orphan'])
        assert.deepEqual(review.externalInputs, ['Input'])
        assert.deepEqual(review.finalOutputs, ['alpha'])
        assert.deepEqual(review.coverage.uncoveredSubsystems.map((s) => s.name), ['beta'])
        assert.equal(review.overlaps.length, 1, 'detects near-duplicate operations')
        assert.ok(review.divergences.some((d) => d.operation === 'DoAlpha' && d.unplacedImports.some((u) => u.path === 'alpha/a4.ts')), 'detects uncovered import divergence')
        assert.ok(review.issues.some((i) => /names a file in its text/.test(i)), 'flags file path leaked into step text')
        assert.ok(review.issues.some((i) => /not tied to any step/.test(i)), 'flags unplaced operation file alpha/a3.ts')
        assert.ok(review.issues.some((i) => /looks like a subsystem/.test(i)), 'flags module-shaped datum name')
        assert.equal(review.blocking.length, 2, 'blocks on the orphan datum and the uncovered subsystem')

        const batch = await DesignNextAsync(opened, architecture, graph, 8, 'cli.ts')
        assert.equal(batch.mode, 'place')
        assert.deepEqual(batch.unplaced.map((file) => file.path), ['alpha/a4.ts', 'beta/b1.ts', 'beta/b2.ts', 'beta/b3.ts', 'beta/b4.ts'])
        assert.ok(batch.unplaced[0]?.near.includes('operation: DoAlpha'), 'a4 is imported by a file DoAlpha names')
        assert.equal(batch.remaining, 7, 'two blocking gaps and five unplaced files')

        // Resolving the blocking gaps transitions cleanly to done.
        await Architecture.UpdateAsync(root, known, {
            data: { Orphan: null },
            operations: {
                DoAlphaCopy: null,
                DoBeta: {
                    summary: 'Handles beta.',
                    reads: ['Input'],
                    writes: ['alpha'],
                    steps: [
                        { text: 'Start beta processing.', files: ['beta/b1.ts', 'beta/b2.ts'] },
                        { text: 'Finish beta processing.', files: ['beta/b3.ts', 'beta/b4.ts', 'alpha/a4.ts'] },
                    ],
                },
            },
        })
        const after = await DesignNextAsync(opened, await Architecture.ReadAsync(root, known), graph, 8, 'cli.ts')
        assert.equal(after.mode, 'done')
        assert.equal(after.remaining, 0)
        const spans = ReviewDesign(await Architecture.ReadAsync(root, known), graph, known, 8).issues.filter((issue) => /spans/.test(issue))
        assert.equal(spans.length, 1)
        assert.match(spans[0]!, /"DoBeta" spans 2 subsystems: it stands on "beta" and also touches "alpha"/)
    }
    finally { await removeTemp(root) }
})

test('DesignNextAsync pages the overview under 40 KB without leaving a file out', async () =>
{
    const files: Record<string, string> = {}
    const archFiles: Record<string, { layer: string, tags: string[], summary: string }> = {}
    const body = `${'export const line = "payload padding for large source files"\n'.repeat(120)}`
    for (let i = 0; i < 300; i++)
    {
        const path = `src/mod${String(i % 35).padStart(2, '0')}/File${i}Store.ts`
        files[path] = body
        archFiles[path] = { layer: 'data', tags: ['data'], summary: `Handles workflow and stored records for module ${i}. ${'A long summary. '.repeat(10)}` }
    }
    const root = await makeRepo({
        ...files,
        '.codespace/architecture.json': JSON.stringify({ layers: ['data', 'entry'], subsystems: { core: { summary: 'Core part.', folders: ['src'] } }, files: archFiles }),
    }, 'codespace-budget-')
    try
    {
        const opened = await Repo.OpenAsync(root)
        const known = await opened.ListFilesAsync()
        const graph = await Graph.BuildAsync(opened)
        const architecture = await Architecture.ReadAsync(root, known)

        const first = await DesignNextAsync(opened, architecture, graph, 8, 'cli.ts')
        const pages = first.overview!.pages
        assert.ok(pages > 1)
        const seen: string[] = []
        for (let page = 1; page <= pages; page++)
        {
            const batch = await DesignNextAsync(opened, architecture, graph, 8, 'cli.ts', page)
            const json = JSON.stringify(batch)
            assert.ok(json.length < 40_000, `page ${page} is ${json.length} characters`)
            assert.ok(json.indexOf('"overview"') < json.indexOf('"data"'), 'overview serializes near the top')
            seen.push(...batch.overview!.files.map((f) => f.path))
        }
        assert.deepEqual(seen, Object.keys(files).sort(), 'every file, once, in order')

        const allPaths = Object.keys(files)
        await Architecture.UpdateAsync(root, known, {
            operations: Object.fromEntries([0, 1, 2, 3, 4].map((n) => [`Op${n}`, { files: allPaths.slice(n * 10, n * 10 + 10) }])),
        })
        const operations = await DesignNextAsync(opened, await Architecture.ReadAsync(root, known), graph, 8, 'cli.ts')
        assert.equal(operations.mode, 'operations')
        assert.equal(operations.overview, undefined)
        assert.equal(operations.operations.length, 3, 'caps operations per batch')
        assert.ok(JSON.stringify(operations).length < 40_000)
        const paged = await DesignNextAsync(opened, await Architecture.ReadAsync(root, known), graph, 8, 'cli.ts', 2)
        assert.equal(paged.mode, 'operations')
        assert.equal(paged.overview?.page, 2, 'a page is returned at any stage')
    }
    finally { await removeTemp(root) }
})

test('Every operation that names a file draws at least one in its own column', () =>
{
    const owners = designFileOwners([
        { name: 'Big', files: ['a', 'b', 'c'], steps: [{ files: ['a', 'b', 'c'] }] },
        { name: 'Shared', files: ['a', 'b'], steps: [{ files: ['a'] }, { files: ['a'] }] },
        { name: 'Subset', files: ['c'], steps: [{ files: ['c'] }] },
    ])
    assert.equal(owners.get('a'), 'Shared', 'the operation whose steps cite a file most keeps it')
    assert.equal(owners.get('c'), 'Subset', 'the smaller operation wins a tie')
    const counts = new Map<string, number>()
    for (const name of owners.values()) counts.set(name, (counts.get(name) ?? 0) + 1)
    for (const name of ['Big', 'Shared', 'Subset']) assert.ok((counts.get(name) ?? 0) > 0, `${name} has a file`)
})

test('A file an operation needs to keep a column stays there, the rest of a datum\'s files go under its hexagon', () =>
{
  const known = new Set(['a', 'b', 'c'])
  const ops = [{ name: 'Load', files: ['a'], steps: [{ files: ['a'] }] }, { name: 'Run', files: ['b', 'c'], steps: [{ files: ['b', 'c'] }] }]
  const claims = designDataClaims({ Tables: { files: ['a', 'b', 'c', 'gone'] } }, ops, known)
  assert.deepEqual([...claims.entries()], [['b', 'Tables']], 'Load keeps its only file, Run keeps one of its two, unknown files are ignored')
})

test('The review flags data that holds more than 15 files', async () =>
{
    const files: Record<string, string> = {}
    for (let i = 0; i < 17; i++) files[`src/f${i}.ts`] = `export const f${i} = ${i}\n`
    const known = Object.keys(files)
    const root = await makeRepo({
        ...files,
        '.codespace/architecture.json': JSON.stringify({
            layers: ['data'], files: Object.fromEntries(known.map((path) => [path, { summary: 'F.' }])),
            data: { Bucket: { summary: 'Everything.', layer: 'data', files: known } }, operations: { Use: { reads: ['Bucket'], steps: [{ text: 'Use it.', files: ['src/f0.ts'] }] } },
        }),
    }, 'codespace-oversized-')
    try
    {
        const opened = await Repo.OpenAsync(root)
        const review = ReviewDesign(await Architecture.ReadAsync(root, known), await Graph.BuildAsync(opened), known)
        assert.ok(review.issues.some((issue) => /"Bucket" holds 17 files/.test(issue)))
    }
    finally { await removeTemp(root) }
})

const Finished = {
    data: { Data: { summary: 'The data.', layer: 'data', files: ['src/b.ts'] } },
    operations: { Run: { summary: 'Runs.', reads: ['Data'], writes: ['Data'], steps: [{ text: 'Start.', files: ['src/Cli.ts'] }, { text: 'Go.', files: ['src/a.ts'] }] } },
}

async function nextAsync(root: string)
{
    const opened = await Repo.OpenAsync(root)
    return DesignNextAsync(opened, await Architecture.ReadAsync(root, Known), await Graph.BuildAsync(opened), 6, 'cli.ts')
}

test('Applying design stamps their files, a changed file flags them, and applying again clears it', async () =>
{
    const root = await repo()
    try
    {
        const opened = await Repo.OpenAsync(root)
        const patch = Finished
        const updated = await Architecture.UpdateAsync(root, Known, patch)
        await RecordAppliedAsync(opened, patch, updated.architecture)
        const stamps = await Ledger.ReadDesignAsync(root)
        assert.deepEqual(Object.keys(stamps.operations.Run ?? {}).sort(), ['src/Cli.ts', 'src/a.ts'], 'an operation is stamped by its steps\' files')
        assert.deepEqual(Object.keys(stamps.data.Data ?? {}), ['src/b.ts'])
        assert.equal((await nextAsync(root)).mode, 'done')

        const { writeFile } = await import('node:fs/promises')
        await writeFile(join(root, 'src/a.ts'), "import { b } from './b.ts'\nexport const a = b + 1\n")
        await writeFile(join(root, 'src/b.ts'), 'export const b = 2\n')
        const changed = await nextAsync(root)
        assert.equal(changed.mode, 'changed')
        assert.equal(changed.remaining, 2)
        assert.deepEqual(changed.changed.map((item) => [item.kind, item.name, item.reason, item.changedFiles]), [['operation', 'Run', 'changed', ['src/a.ts']], ['data', 'Data', 'changed', ['src/b.ts']]])
        assert.equal((changed.changed[0]!.current as { summary?: string }).summary, 'Runs.')
        const left = DesignLeft(await Architecture.ReadAsync(root, Known), await DesignDriftAsync(opened, await Architecture.ReadAsync(root, Known)))
        assert.deepEqual([left.changedOperations, left.changedData], [1, 1])

        const again = { operations: { Run: { summary: 'Runs, rewritten.' } } }
        const rewritten = await Architecture.UpdateAsync(root, Known, again)
        await RecordAppliedAsync(opened, again, rewritten.architecture)
        const after = await nextAsync(root)
        assert.equal(after.mode, 'changed', 'the data entry is still flagged until it is applied too')
        assert.deepEqual(after.changed.map((item) => item.name), ['Data'])
        const dataAgain = { data: { Data: { summary: 'Rewritten.' } } }
        await RecordAppliedAsync(opened, dataAgain, (await Architecture.UpdateAsync(root, Known, dataAgain)).architecture)
        assert.equal((await nextAsync(root)).mode, 'done')

        const removal = { operations: { Run: null } }
        await RecordAppliedAsync(opened, removal as never, (await Architecture.UpdateAsync(root, Known, removal as never)).architecture)
        assert.equal((await Ledger.ReadDesignAsync(root)).operations.Run, undefined, 'a removed operation loses its stamp')
    }
    finally { await removeTemp(root) }
})

test('Entries written before stamps existed are current, and are stamped on their next apply', async () =>
{
    const root = await repo(Finished)
    try
    {
        const { writeFile } = await import('node:fs/promises')
        await writeFile(join(root, 'src/a.ts'), 'export const a = 1\n')
        const batch = await nextAsync(root)
        assert.notEqual(batch.mode, 'changed')
        assert.deepEqual(batch.changed, [])
        assert.deepEqual(await Ledger.ReadDesignAsync(root), { operations: {}, data: {} })
    }
    finally { await removeTemp(root) }
})

test('The apply command stamps design, and the ledger keeps file stamps beside them', async () =>
{
    const root = await repo()
    const log = console.log
    console.log = () => {}
    try
    {
        const { writeFile } = await import('node:fs/promises')
        await writeFile(join(root, 'patch.json'), JSON.stringify({ files: { 'src/a.ts': { summary: 'A.', tags: ['core'], layer: 'data' } }, ...Finished }))
        assert.equal(await RunAsync(['apply', '--file', join(root, 'patch.json'), '--repo', root]), 0)
        const opened = await Repo.OpenAsync(root)
        assert.ok((await Ledger.ReadAsync(root))['src/a.ts'], 'the file stamp is kept')
        assert.deepEqual(Object.keys((await Ledger.ReadDesignAsync(root)).operations), ['Run'])
        await Ledger.ForgetAsync(root, [{ from: 'src/a.ts', to: 'src/z.ts' }], [])
        assert.ok((await Ledger.ReadDesignAsync(root)).operations.Run?.['src/z.ts'], 'a moved file carries its design stamp')
        assert.equal((await DesignDriftAsync(opened, await Architecture.ReadAsync(root, Known))).operations.length, 0)
    }
    finally
    {
        console.log = log
        await removeTemp(root)
    }
})

const traceOps = {
    Load: { files: ['a.ts'], reads: [], writes: ['Store'], steps: [{ text: 'Read it.', files: ['a.ts'] }, { text: 'Save it.', files: ['s.ts'] }] },
    Show: { files: ['v.ts'], reads: ['Store'], writes: [], steps: [{ text: 'Draw it.', files: ['v.ts'] }] },
    Count: { files: ['c.ts', 's.ts'], reads: ['Store'], writes: ['Total'], steps: [{ text: 'Tally.', files: ['s.ts'] }] },
}
const traceData = { Store: { files: ['s.ts'] }, Total: { files: ['t.ts'] }, Loose: {} }

test('A data entry traces to the operations that write and read it, with the steps that touch its files', () =>
{
    const trace = designTrace(traceData, traceOps, 'Store')
    assert.deepEqual(trace.comesFrom, [{ op: 'Load', steps: ['Save it.'] }])
    assert.deepEqual(trace.goesTo, [{ op: 'Show', steps: [] }, { op: 'Count', steps: ['Tally.'] }], 'an operation with no matching step is listed alone')
    assert.deepEqual(designTrace(traceData, traceOps, 'Loose'), { comesFrom: [], goesTo: [] })
})

test('The filters leave the operations with a drawn file, and the data they touch', () =>
{
    const all = designFilterView(traceData, traceOps, false, () => false)
    assert.deepEqual([all.operations.size, all.data.size, all.totalOperations, all.totalData], [3, 3, 3, 3], 'no filter keeps everything')
    const view = designFilterView(traceData, traceOps, true, (path) => path === 'v.ts')
    assert.deepEqual([...view.operations], ['Show'])
    assert.deepEqual([...view.data], ['Store'], 'Total is touched only by an operation that is gone, and Loose by none')
    assert.deepEqual([view.totalOperations, view.totalData], [3, 3])
    const step = designFilterView(traceData, traceOps, true, (path) => path === 's.ts')
    assert.deepEqual([...step.operations].sort(), ['Count', 'Load'], 'a file named only in a step counts')
})

test('Framing holds every point and never zooms in', () =>
{
    assert.equal(designFraming([], 1, 1, 10), null)
    const near = designFraming([{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }], 0.8, 1, 10)!
    assert.deepEqual(near.center, { x: 1, y: 0, z: 0 })
    assert.equal(near.radius, 10, 'the camera keeps its distance when the points already fit')
    const far = designFraming([{ x: 0, y: 0, z: 0 }, { x: 60, y: 0, z: 0 }], 0.8, 0.5, 10)!
    assert.ok(far.radius > 60, 'a narrow screen needs more distance')
})

test('designStems reduces operations to one word and disambiguates shared leading verbs', () =>
{
    const stems = designStems([
        'Load the world content',
        'Plan a goal',
        'Chat',
        'Test the world data',
        'Test the world loader',
        'Test the viewer',
        'Describe files',
        'Describe design',
        'Serve the HTTP API',
        'Serve the page',
    ])
    assert.equal(stems.get('Load the world content'), 'Load')
    assert.equal(stems.get('Plan a goal'), 'Plan')
    assert.equal(stems.get('Chat'), 'Chat')
    assert.equal(stems.get('Test the world data'), 'Test data')
    assert.equal(stems.get('Test the world loader'), 'Test loader')
    assert.equal(stems.get('Test the viewer'), 'Test viewer')
    assert.equal(stems.get('Describe files'), 'Describe files')
    assert.equal(stems.get('Describe design'), 'Describe design')
    assert.equal(stems.get('Serve the HTTP API'), 'Serve HTTP')
    assert.equal(stems.get('Serve the page'), 'Serve page')
})

test('designSpineLayout stands hub files once beside the spine, outside every column', () =>
{
    const files = ['src/a.ts', 'src/b.ts', 'src/hub.ts'].map((path) => ({ path, y: 0 }))
    const operations = {
        One: { files: ['src/a.ts', 'src/hub.ts'], reads: [], writes: [], steps: [{ files: ['src/a.ts', 'src/hub.ts'] }] },
        Two: { files: ['src/b.ts', 'src/hub.ts'], reads: [], writes: [], steps: [{ files: ['src/b.ts', 'src/hub.ts'] }] },
    }
    const base = { center: { x: 0, z: 0 }, files, data: {}, operations, unmappedName: 'Loose' }
    const plain = designSpineLayout(base)
    assert.equal(plain.hub, null)
    const layout = designSpineLayout({ ...base, hubs: ['src/hub.ts'] })
    assert.deepEqual(layout.hub?.files, ['src/hub.ts'])
    assert.ok(layout.operations.every((op) => !op.files.includes('src/hub.ts')))
    assert.equal(layout.operations.some((op) => op.unmapped), false, 'a hub is not left in the unmapped tray')
    const at = layout.home.get('src/hub.ts')!
    for (const op of layout.operations) assert.ok(at.x > op.x, 'the hub sits beyond the columns')
})

test('designSpineLayout keeps a subsystem\'s operations side by side, and leaves the others as they were', () =>
{
    const names = ['A', 'B', 'C', 'D']
    const files = names.map((name) => ({ path: `src/${name}.ts`, y: 0 }))
    const op = (name: string, subsystem?: string) => ({ files: [`src/${name}.ts`], reads: [], writes: [], steps: [{ files: [`src/${name}.ts`] }], ...(subsystem ? { subsystem } : {}) })
    const base = { center: { x: 0, z: 0 }, files, data: {}, unmappedName: 'Loose' }
    const plain = designSpineLayout({ ...base, operations: { A: op('A'), B: op('B'), C: op('C'), D: op('D') } })
    const sharing = designSpineLayout({ ...base, operations: { A: op('A', 'G'), B: op('B'), C: op('C'), D: op('D', 'G') } })
    const row = (layout: typeof plain, bank: string) => layout.operations.filter((spot) => spot.bank === bank).sort((a, b) => a.x - b.x).map((spot) => spot.name)
    for (const bank of ['top', 'bottom'])
    {
        const names = row(sharing, bank)
        const a = names.indexOf('A'), d = names.indexOf('D')
        if (a >= 0 && d >= 0) assert.equal(Math.abs(a - d), 1, `A and D stand together on the ${bank} row`)
    }
    const banks = new Map(sharing.operations.map((spot) => [spot.name, spot.bank]))
    assert.equal(banks.get('A'), banks.get('D'), 'a subsystem stays on one row')
    assert.deepEqual(row(plain, 'top').concat(row(plain, 'bottom')).sort(), names, 'every operation still stands')
})
