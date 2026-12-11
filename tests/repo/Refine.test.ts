import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { IArchitecture } from '../../src/repo/describe/Architecture.ts'
import { Refine } from '../../src/repo/describe/Refine.ts'
import { RefineGuide } from '../../src/repo/describe/RefineGuide.ts'
import { Graph } from '../../src/repo/read/Graph.ts'
import { Repo } from '../../src/repo/read/Repo.ts'
import { makeRepo, removeTemp } from '../support.ts'

function MakeArchitecture(layers: string[], subsystems: Record<string, string[]>, files: Record<string, { layer: string, tags?: string[] }>): IArchitecture
{
    return {
        layers,
        subsystems: Object.fromEntries(Object.entries(subsystems).map(([name, folders]) => [name, { summary: `The ${name}.`, folders }])),
        files: Object.fromEntries(Object.entries(files).map(([path, entry]) => [path, { ...entry, summary: `Does ${path}.` }])),
        systems: {}, folders: {}, operations: {}, data: {}, warnings: [], error: '',
    }
}

test('A subsystem no system groups is reported, once the file declares systems', () =>
{
    const architecture = MakeArchitecture(['base'], { one: ['one'], two: ['two'] }, { 'one/a.ts': { layer: 'base' }, 'two/b.ts': { layer: 'base' } })
    assert.deepEqual(Refine(architecture, []).issues.filter((issue) => issue.includes('No system groups')), [], 'no systems declared means no system issue')

    architecture.systems = { Pair: { subsystems: ['one'] } }
    assert.match(Refine(architecture, []).issues.join('\n'), /No system groups the subsystem "two"/)
})

test('Imports that point up the layers are grouped by pair of layers, with the ordinary ones for scale', () =>
{
    const architecture = MakeArchitecture(['data', 'api', 'ui'], { app: ['app'] }, {
        'app/a.ts': { layer: 'data' }, 'app/b.ts': { layer: 'api' }, 'app/c.ts': { layer: 'ui' },
    })
    // a (data) uses b (api) is a break; c (ui) uses b (api) and c uses a are the right way round.
    const report = Refine(architecture, [['app/a.ts', 'app/b.ts'], ['app/c.ts', 'app/b.ts'], ['app/c.ts', 'app/a.ts']])

    assert.equal(report.breakCount, 1)
    assert.equal(report.breaks.length, 1)
    assert.deepEqual([report.breaks[0]!.from, report.breaks[0]!.to, report.breaks[0]!.count, report.breaks[0]!.ordinary], ['data', 'api', 1, 0])
    assert.equal(report.breaks[0]!.examples[0]!.from.summary, 'Does app/a.ts.')
})

test('A file that sits in fewer breaks on another layer is suggested there, biggest gain first', () =>
{
    const architecture = MakeArchitecture(['data', 'api', 'ui'], { app: ['app'] }, {
        'app/low.ts': { layer: 'data' }, 'app/mid.ts': { layer: 'api' }, 'app/top.ts': { layer: 'ui' },
    })
    // low.ts uses both files above it, so it is in two breaks; on ui it would be in none. Each of the
    // others is in one break and would be in none on data, so they follow with a smaller gain.
    const report = Refine(architecture, [['app/low.ts', 'app/mid.ts'], ['app/low.ts', 'app/top.ts']])

    assert.equal(report.breakCount, 2)
    assert.deepEqual(report.moves.map((move) => [move.file.path, move.suggestLayer, move.breaksNow, move.breaksIfMoved]), [
        ['app/low.ts', 'ui', 2, 0], ['app/mid.ts', 'data', 1, 0], ['app/top.ts', 'data', 1, 0],
    ])
    // A file in no break is never suggested a move.
    assert.deepEqual(Refine(architecture, [['app/top.ts', 'app/low.ts']]).moves, [])
})

test('A subsystem records how many of its imports go into each other subsystem', () =>
{
    const architecture = MakeArchitecture(['base', 'top'], { server: ['server'], browser: ['browser'] }, {
        'browser/odd.ts': { layer: 'top' }, 'server/s1.ts': { layer: 'base' }, 'server/s2.ts': { layer: 'base' }, 'browser/odd.test.ts': { layer: 'top', tags: ['test'] },
    })
    const edges: Array<[string, string]> = [['browser/odd.ts', 'server/s1.ts'], ['browser/odd.ts', 'server/s2.ts'], ['browser/odd.test.ts', 'server/s1.ts']]
    const report = Refine(architecture, edges)

    assert.deepEqual(report.subsystems.browser!.uses, { server: 3 })
    assert.deepEqual(report.subsystems.browser!.folders, ['browser'])
    assert.deepEqual(report.subsystems.browser!.layers, { top: 2 })
    assert.equal('misplaced' in report, false, 'a subsystem follows its folders, so no file is judged to sit in the wrong one')
})

test('Layers and subsystems that look wrong as a whole are reported', () =>
{
    const architecture = MakeArchitecture(['server', 'unused', 'lone', 'top'], { server: ['server'], empty: ['nothing'], flat: ['flat'], single: ['single'] }, {
        'flat/a.ts': { layer: 'top' }, 'flat/b.ts': { layer: 'top' }, 'flat/c.ts': { layer: 'top' },
        'server/d.ts': { layer: 'lone' }, 'single/e.ts': { layer: 'top' }, 'loose/f.ts': { layer: 'top' },
    })
    const text = Refine(architecture, [], 20).issues.join('\n')

    assert.match(text, /layer "server" has the same name as a subsystem/)
    assert.match(text, /layer "unused" holds no files/)
    assert.match(text, /layer "lone" holds one file/)
    assert.match(text, /subsystem "empty" owns no described files/)
    assert.match(text, /subsystem "single" has one file/)
    assert.match(text, /Every file of the subsystem "flat" is in the layer "top"/)
    assert.match(text, /No subsystem owns the folder "loose"/)
})

test('With no subsystem declared, refine asks for them', () =>
{
    const architecture = MakeArchitecture(['base'], {}, { 'a/x.ts': { layer: 'base' }, 'a/y.ts': { layer: 'base' } })
    assert.match(Refine(architecture, []).issues.join('\n'), /No subsystem is declared/)
})

test('A well layered repository has nothing left to refine, and the lists are cut to the size asked', () =>
{
    const tidy = MakeArchitecture(['base', 'top'], { lib: ['lib'], app: ['app'] }, {
        'lib/a.ts': { layer: 'base' }, 'app/b.ts': { layer: 'base' }, 'app/c.ts': { layer: 'top' }, 'lib/d.ts': { layer: 'top' },
    })
    assert.equal(Refine(tidy, [['app/c.ts', 'lib/a.ts'], ['lib/d.ts', 'app/b.ts']]).remaining, 0)

    const files = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`app/f${index}.ts`, { layer: 'base' }]))
    const many = MakeArchitecture(['base', 'top'], { app: ['app'] }, { ...files, 'app/x.ts': { layer: 'top' } })
    const report = Refine(many, Array.from({ length: 6 }, (_, index): [string, string] => [`app/f${index}.ts`, 'app/x.ts']), 2)
    assert.equal(report.breakCount, 6)
    assert.equal(report.moves.length, 2)
})

test('The guide names the command with the repository filled in', () =>
{
    assert.match(RefineGuide('/cs/Cli.ts', '/repo'), /\/cs\/Cli\.ts refine --repo \/repo/)
})

test('Horizontal docs and tests subsystems sitting in one layer are not flagged', () =>
{
    const architecture = MakeArchitecture(['docs', 'tests'], { documentation: ['docs'], 'test-suite': ['tests'] }, {
        'docs/a.md': { layer: 'docs' }, 'docs/b.md': { layer: 'docs' },
        'tests/a.test.ts': { layer: 'tests' }, 'tests/b.test.ts': { layer: 'tests' },
    })
    assert.equal(Refine(architecture, []).remaining, 0)
})

test('A type-only import is marked on its break example, and the guide says how to fix it', async () =>
{
    const root = await makeRepo({ 'lib/a.ts': 'export type A = 1\nexport const v = 1\n', 'app/t.ts': "import type { A } from '../lib/a.ts'\n", 'app/m.ts': "import { type A, v } from '../lib/a.ts'\n" }, 'codespace-refine-typeonly-')
    try
    {
        const graph = await Graph.BuildAsync(await Repo.OpenAsync(root))
        assert.equal(graph.IsTypeOnly('app/t.ts', 'lib/a.ts'), true)
        assert.equal(graph.IsTypeOnly('app/m.ts', 'lib/a.ts'), false)
        const architecture = MakeArchitecture(['base', 'top'], { app: ['app', 'lib'] }, { 'lib/a.ts': { layer: 'top' }, 'app/t.ts': { layer: 'base' }, 'app/m.ts': { layer: 'base' } })
        const typeOnly = new Set(graph.Edges().filter(([from, to]) => graph.IsTypeOnly(from, to)).map(([from, to]) => Graph.EdgeKey(from, to)))
        const examples = Refine(architecture, graph.Edges(), 12, typeOnly).breaks[0]!.examples
        assert.equal(examples.find((example) => example.from.path === 'app/t.ts')!.typeOnly, true)
        assert.equal(examples.find((example) => example.from.path === 'app/m.ts')!.typeOnly, undefined)
        assert.match(RefineGuide('/cs/Cli.ts', '/repo'), /type-only break is fixed by moving the type down/)
    }
    finally
    {
        await removeTemp(root)
    }
})
