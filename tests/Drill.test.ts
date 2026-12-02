import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drillCrumbs, drillLayout, folderLensLayout, groupOperations, hubFiles } from '../public/drill.ts'
import { folderOf } from '../public/rules.ts'

const base = { layerY: (path: string) => (path.startsWith('src/') ? 1 : 3), folderOf, center: { x: 10, z: 20 } }

test('drillLayout with no steps puts every file in one other slot', () =>
{
    const empty = drillLayout({ ...base, steps: [], files: [] })
    assert.deepEqual(empty.slots, [])
    assert.equal(empty.home.size, 0)
    const loose = drillLayout({ ...base, steps: [], files: ['src/a.ts', 'src/b.ts'] })
    assert.equal(loose.slots.length, 1)
    assert.equal(loose.slots[0].label, '·')
    assert.equal(loose.home.size, 2)
})

test('A file in two steps sits at its first slot and returns at the later one', () =>
{
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files: ['src/a.ts'] }, { text: 'b', files: ['src/b.ts', 'src/a.ts'] }], files: ['src/a.ts', 'src/b.ts'] })
    assert.deepEqual(layout.slots.map((slot) => slot.label), ['1', '2'])
    assert.equal(layout.home.get('src/a.ts')?.x, layout.slots[0].x)
    assert.deepEqual(layout.returns, [{ path: 'src/a.ts', slot: 1 }])
    assert.deepEqual(layout.slots[1].files, ['src/b.ts'])
})

test('Folders become strips in order of first appearance, and files sit at their layer height', () =>
{
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files: ['src/a.ts', 'public/p.ts'] }], files: ['src/a.ts', 'public/p.ts'] })
    assert.deepEqual(layout.strips.map((strip) => strip.folder), ['src', 'public'])
    assert.equal(layout.home.get('src/a.ts')?.z, layout.strips[0].z)
    assert.equal(layout.home.get('public/p.ts')?.z, layout.strips[1].z)
    assert.equal(layout.home.get('src/a.ts')?.y, 1)
    assert.equal(layout.home.get('public/p.ts')?.y, 3)
})

test('Files crowded into one cell never overlap', () =>
{
    const files = Array.from({ length: 6 }, (_, i) => `src/f${i}.ts`)
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files }], files })
    const xs = files.map((path) => layout.home.get(path)!.x).sort((a, b) => a - b)
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 0.5 - 1e-9)
})

test('Bounds cover every home', () =>
{
    const files = Array.from({ length: 8 }, (_, i) => `${i % 2 ? 'src' : 'public'}/f${i}.ts`)
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files: files.slice(0, 5) }, { text: 'b', files: files.slice(5) }], files })
    for (const point of layout.home.values())
    {
        assert.ok(point.x >= layout.bounds.minX && point.x <= layout.bounds.maxX)
        assert.ok(point.z >= layout.bounds.minZ && point.z <= layout.bounds.maxZ)
        assert.ok(point.y <= layout.bounds.maxY)
    }
})

test('groupOperations keeps declaration order and gives each ungrouped operation its own entry', () =>
{
    const groups = groupOperations({ A: { group: 'Live' }, B: {}, C: { group: 'Live' }, D: { group: 'Tools' }, E: {} })
    assert.deepEqual(groups, [
        { group: 'Live', names: ['A', 'C'] },
        { group: null, names: ['B'] },
        { group: 'Tools', names: ['D'] },
        { group: null, names: ['E'] },
    ])
})

test('drillCrumbs names each level and the level a click pops to', () =>
{
    const ops = { Show: { group: 'Live map' }, Solo: {} }
    assert.deepEqual(drillCrumbs({ group: null, operation: null, file: null }, ops), [{ label: 'Codespace', pop: 'campus' }])
    assert.deepEqual(drillCrumbs({ group: 'Live map', operation: null, file: null }, ops, 'Repo').map((c) => c.pop), ['campus', 'group'])
    assert.deepEqual(drillCrumbs({ group: null, operation: 'Show', file: 'src/a.ts' }, ops), [
        { label: 'Codespace', pop: 'campus' }, { label: 'Live map', pop: 'group' }, { label: 'Show', pop: 'operation' }, { label: 'a.ts', pop: 'operation' },
    ])
    assert.deepEqual(drillCrumbs({ group: null, operation: 'Solo', file: null }, ops).map((c) => c.label), ['Codespace', 'Solo'])
})

test('hubFiles keeps files used by half the operations and at least three', () =>
{
    const step = (...files: string[]) => ({ steps: [{ files }] })
    const ops = { A: step('x.ts', 'a.ts'), B: step('x.ts'), C: step('x.ts', 'a.ts'), D: step('d.ts') }
    assert.deepEqual([...hubFiles(ops)], [['x.ts', ['A', 'B', 'C']]])
    assert.equal(hubFiles(ops, 0.5, 4).size, 0)
    assert.deepEqual([...hubFiles({ A: step('x.ts'), B: step('x.ts') })], [])
    assert.equal(hubFiles({}).size, 0)
})

test('folderLensLayout zones by two folder levels and flags scattered operations', () =>
{
    const step = (...files: string[]) => ({ steps: [{ files }] })
    const ops = { Wide: step('src/a/x.ts', 'src/b/y.ts', 'public/p.ts', 'tests/t.ts'), Narrow: step('src/a/deep/z.ts', 'src/a/w.ts'), Empty: {} }
    const lens = folderLensLayout(ops, folderOf)
    assert.deepEqual(lens.zones[0], { folder: 'src/a', operations: ['Wide', 'Narrow'] })
    assert.deepEqual(lens.zones.map((zone) => zone.folder).sort(), ['public', 'src/a', 'src/b', 'tests'])
    assert.deepEqual(lens.scattered, ['Wide'])
    assert.deepEqual(folderLensLayout(ops, folderOf, 5).scattered, [])
})
