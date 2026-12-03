import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultOpen, drillCrumbs, drillLayout, folderTree, folderLensLayout, hubFiles, trayOperations } from '../../public/codespace/drill.ts'
import { folderOf } from '../../public/core/rules.ts'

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

const strips = (layout: ReturnType<typeof drillLayout>) => layout.rows.filter((row) => row.kind === 'strip')
const bands = (layout: ReturnType<typeof drillLayout>) => layout.rows.filter((row) => row.kind === 'band')

test('Top-level folders are open bands with a strip each, and files sit at their layer height', () =>
{
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files: ['src/a.ts', 'public/p.ts'] }], files: ['src/a.ts', 'public/p.ts'] })
    assert.deepEqual(bands(layout).map((band) => band.folder), ['public', 'src'])
    assert.deepEqual(strips(layout).map((strip) => strip.folder), ['public', 'src'])
    assert.equal(layout.home.get('src/a.ts')?.z, strips(layout)[1].z)
    assert.equal(layout.home.get('public/p.ts')?.z, strips(layout)[0].z)
    assert.equal(layout.home.get('src/a.ts')?.y, 1)
    assert.equal(layout.home.get('public/p.ts')?.y, 3)
})

test('A folder holding only one subfolder merges with it, and labels are relative', () =>
{
    const files = ['m/p/q/a.ts', 'm/p/q/r/b.ts', 'm/p/q/s/c.ts']
    const tree = folderTree(files, folderOf)
    assert.equal(tree.length, 1)
    assert.equal(tree[0].path, 'm/p/q')
    assert.equal(tree[0].label, 'm/p/q/')
    assert.deepEqual(tree[0].children.map((kid) => kid.label), ['r/', 's/'])
    assert.equal(tree[0].count, 3)
})

test('Only top-level folders are open by default; folded bands hide their files and give anchors', () =>
{
    const files = ['src/a.ts', 'src/deep/b.ts', 'src/deep/c.ts', 'src/other/d.ts']
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files }], files })
    const deep = bands(layout).find((band) => band.folder === 'src/deep')!
    assert.equal(deep.open, false)
    assert.equal(deep.count, 2)
    assert.equal(deep.level, 1)
    assert.ok(layout.home.has('src/a.ts'))
    assert.ok(!layout.home.has('src/deep/b.ts'))
    assert.equal(layout.hidden.get('src/deep/b.ts')?.band, 'src/deep')
    assert.equal(layout.hidden.get('src/deep/b.ts')?.z, deep.z)
    assert.equal(layout.hidden.get('src/other/d.ts')?.band, 'src/other')
})

test('An open set reveals a folder, and a chosen step forces its folders and ancestors open', () =>
{
    const files = ['src/a.ts', 'src/deep/b.ts', 'src/deep/x/c.ts', 'src/other/d.ts']
    const steps = [{ text: 'a', files: ['src/a.ts', 'src/other/d.ts'] }, { text: 'b', files: ['src/deep/x/c.ts'] }]
    const user = drillLayout({ ...base, steps, files, open: new Set(['src', 'src/deep']) })
    assert.ok(user.home.has('src/deep/b.ts'))
    assert.ok(!user.home.has('src/deep/x/c.ts'))
    assert.equal(user.hidden.get('src/deep/x/c.ts')?.band, 'src/deep/x')
    const forced = drillLayout({ ...base, steps, files, open: new Set(['src']), step: 1 })
    assert.ok(forced.home.has('src/deep/x/c.ts'))
    assert.ok(!forced.home.has('src/other/d.ts'))
    const unchosen = drillLayout({ ...base, steps, files, open: new Set(['src']), step: null })
    assert.ok(!unchosen.home.has('src/deep/x/c.ts'))
})

test('defaultOpen is the top-level nodes', () =>
{
    assert.deepEqual([...defaultOpen(['src/a/b.ts', 'src/c/d.ts', 'x.ts'], folderOf)].sort(), ['', 'src'])
})

test('Many files in one cell wrap into rows and deepen the strip', () =>
{
    const files = Array.from({ length: 9 }, (_, i) => `src/f${i}.ts`)
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files }], files })
    assert.ok(strips(layout)[0].depth > 1.6)
    const points = files.map((path) => layout.home.get(path)!)
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++)
        assert.ok(Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z) >= 0.5 - 1e-9)
})

test('Files crowded into one cell never overlap', () =>
{
    const files = Array.from({ length: 6 }, (_, i) => `src/f${i}.ts`)
    const layout = drillLayout({ ...base, steps: [{ text: 'a', files }], files })
    const points = files.map((path) => layout.home.get(path)!)
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++)
        assert.ok(Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z) >= 0.5 - 1e-9)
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

test('trayOperations keeps declaration order and gives each operation outside any subsystem its own entry', () =>
{
    const owner: Record<string, string | null> = { A: 'Live', B: null, C: 'Live', D: 'Tools', E: null }
    const trays = trayOperations(Object.keys(owner), (name) => owner[name]!)
    assert.deepEqual(trays, [
        { subsystem: 'Live', names: ['A', 'C'] },
        { subsystem: null, names: ['B'] },
        { subsystem: 'Tools', names: ['D'] },
        { subsystem: null, names: ['E'] },
    ])
})

test('drillCrumbs names each level and the level a click pops to', () =>
{
    const owner = (name: string): string | null => (name === 'Show' ? 'Live map' : null)
    assert.deepEqual(drillCrumbs({ subsystem: null, operation: null, file: null }, owner), [{ label: 'Codespace', pop: 'codespace' }])
    assert.deepEqual(drillCrumbs({ subsystem: 'Live map', operation: null, file: null }, owner, 'Repo').map((c) => c.pop), ['codespace', 'subsystem'])
    assert.deepEqual(drillCrumbs({ subsystem: null, operation: 'Show', file: 'src/a.ts' }, owner), [
        { label: 'Codespace', pop: 'codespace' }, { label: 'Live map', pop: 'subsystem' }, { label: 'Show', pop: 'operation' }, { label: 'a.ts', pop: 'operation' },
    ])
    assert.deepEqual(drillCrumbs({ subsystem: null, operation: 'Solo', file: null }, owner).map((c) => c.label), ['Codespace', 'Solo'])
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
