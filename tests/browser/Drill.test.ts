import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DefaultOpen, DrillCrumbs, DrillLayout, FolderTree, TrayOperations, FILE_BLOCK, FILE_SPACING } from '../../public/codespace/drill.ts'
import { FolderOf } from '../../public/core/rules.ts'

const base = { layerY: (path: string): number => (path.startsWith('src/') ? 1 : 3), folderOf: FolderOf, center: { x: 10, z: 20 } }

test('drillLayout with no steps puts every file in one other slot', () =>
{
    const empty = DrillLayout({ ...base, steps: [], files: [] })
    assert.deepEqual(empty.slots, [])
    assert.equal(empty.home.size, 0)
    const loose = DrillLayout({ ...base, steps: [], files: ['src/a.ts', 'src/b.ts'] })
    assert.equal(loose.slots.length, 1)
    assert.equal(loose.slots[0].label, '·')
    assert.equal(loose.home.size, 2)
})

test('A file in two steps sits at its first slot and returns at the later one', () =>
{
    const layout = DrillLayout({ ...base, steps: [{ text: 'a', files: ['src/a.ts'] }, { text: 'b', files: ['src/b.ts', 'src/a.ts'] }], files: ['src/a.ts', 'src/b.ts'] })
    assert.deepEqual(layout.slots.map((slot) => slot.label), ['1', '2'])
    assert.equal(layout.home.get('src/a.ts')?.x, layout.slots[0].x)
    assert.deepEqual(layout.returns, [{ path: 'src/a.ts', slot: 1 }])
    assert.deepEqual(layout.slots[1].files, ['src/b.ts'])
})

const Strips = (layout: ReturnType<typeof DrillLayout>) => layout.rows.filter((row) => row.kind === 'strip')
const Bands = (layout: ReturnType<typeof DrillLayout>) => layout.rows.filter((row) => row.kind === 'band')

test('Top-level folders are open bands with a strip each, and files sit at their layer height', () =>
{
    const layout = DrillLayout({ ...base, steps: [{ text: 'a', files: ['src/a.ts', 'public/p.ts'] }], files: ['src/a.ts', 'public/p.ts'] })
    assert.deepEqual(Bands(layout).map((band) => band.folder), ['public', 'src'])
    assert.deepEqual(Strips(layout).map((strip) => strip.folder), ['public', 'src'])
    assert.equal(layout.home.get('src/a.ts')?.z, Strips(layout)[1].z)
    assert.equal(layout.home.get('public/p.ts')?.z, Strips(layout)[0].z)
    assert.ok(Bands(layout)[1].z < Bands(layout)[0].z)
    assert.ok(Strips(layout)[0].z < Bands(layout)[0].z)
    assert.ok(Bands(layout)[1].z < Strips(layout)[0].z)
    assert.equal(layout.home.get('src/a.ts')?.y, 1)
    assert.equal(layout.home.get('public/p.ts')?.y, 3)
})

test('A folder holding only one subfolder merges with it, and labels are relative', () =>
{
    const files = ['m/p/q/a.ts', 'm/p/q/r/b.ts', 'm/p/q/s/c.ts']
    const tree = FolderTree(files, FolderOf)
    assert.equal(tree.length, 1)
    assert.equal(tree[0].path, 'm/p/q')
    assert.equal(tree[0].label, 'm/p/q/')
    assert.deepEqual(tree[0].children.map((child) => child.label), ['r/', 's/'])
    assert.equal(tree[0].count, 3)
})

test('Every folder is open by default, so an opened operation shows all of its files', () =>
{
    const files = ['src/a.ts', 'src/deep/b.ts', 'src/deep/c.ts', 'src/other/d.ts']
    const layout = DrillLayout({ ...base, steps: [{ text: 'a', files }], files })
    for (const band of Bands(layout))
    {
        assert.equal(band.open, true)
    }
    assert.equal(layout.hidden.size, 0)
    for (const path of files)
    {
        assert.ok(layout.home.has(path))
    }
    // A folded folder still hides its files and gives them an anchor, when the reader folds it.
    const folded = DrillLayout({ ...base, steps: [{ text: 'a', files }], files, open: new Set(['src', 'src/other']) })
    const deep = Bands(folded).find((band) => band.folder === 'src/deep')!
    assert.equal(deep.open, false)
    assert.equal(deep.count, 2)
    assert.equal(deep.level, 1)
    assert.ok(folded.home.has('src/a.ts'))
    assert.ok(!folded.home.has('src/deep/b.ts'))
    assert.equal(folded.hidden.get('src/deep/b.ts')?.band, 'src/deep')
    assert.equal(folded.hidden.get('src/deep/b.ts')?.z, deep.z)
})

test('An open set reveals a folder, and a chosen step forces its folders and ancestors open', () =>
{
    const files = ['src/a.ts', 'src/deep/b.ts', 'src/deep/x/c.ts', 'src/other/d.ts']
    const steps = [{ text: 'a', files: ['src/a.ts', 'src/other/d.ts'] }, { text: 'b', files: ['src/deep/x/c.ts'] }]
    const user = DrillLayout({ ...base, steps, files, open: new Set(['src', 'src/deep']) })
    assert.ok(user.home.has('src/deep/b.ts'))
    assert.ok(!user.home.has('src/deep/x/c.ts'))
    assert.equal(user.hidden.get('src/deep/x/c.ts')?.band, 'src/deep/x')
    const forced = DrillLayout({ ...base, steps, files, open: new Set(['src']), step: 1 })
    assert.ok(forced.home.has('src/deep/x/c.ts'))
    assert.ok(!forced.home.has('src/other/d.ts'))
    const unchosen = DrillLayout({ ...base, steps, files, open: new Set(['src']), step: null })
    assert.ok(!unchosen.home.has('src/deep/x/c.ts'))
})

test('defaultOpen is every folder in the tree, at every level', () =>
{
    assert.deepEqual([...DefaultOpen(['src/a/b.ts', 'src/c/d.ts', 'x.ts'], FolderOf)].sort(), ['', 'src', 'src/a', 'src/c'])
})

test('Many files in one cell wrap into rows and never touch', () =>
{
    const files = Array.from({ length: 9 }, (_, index) => `src/f${index}.ts`)
    const layout = DrillLayout({ ...base, steps: [{ text: 'a', files }], files })
    assert.ok(Strips(layout)[0].depth > 1.6, 'the strip deepens to hold the rows')
    const clearance = Math.max(0.5, FILE_BLOCK)
    const points = files.map((path) => layout.home.get(path)!)
    for (let index = 0; index < points.length; index++)
    {
        for (let other = index + 1; other < points.length; other++)
        {
            assert.ok(Math.hypot(points[index].x - points[other].x, points[index].z - points[other].z) >= clearance - 1e-9, 'crowded files keep clear')
        }
    }
    // The block is smaller than the shelf pitch, so a full row still leaves a gap between neighbours.
    assert.ok(FILE_BLOCK < FILE_SPACING)
})

test('Bounds cover every home', () =>
{
    const files = Array.from({ length: 8 }, (_, index) => `${index % 2 ? 'src' : 'public'}/f${index}.ts`)
    const layout = DrillLayout({ ...base, steps: [{ text: 'a', files: files.slice(0, 5) }, { text: 'b', files: files.slice(5) }], files })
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
    const trays = TrayOperations(Object.keys(owner), (name) => owner[name]!)
    assert.deepEqual(trays, [
        { subsystem: 'Live', names: ['A', 'C'] },
        { subsystem: null, names: ['B'] },
        { subsystem: 'Tools', names: ['D'] },
        { subsystem: null, names: ['E'] },
    ])
})

test('drillCrumbs names each level and the level a click pops to', () =>
{
    const Owner = (name: string): string | null => (name === 'Show' ? 'Live map' : null)
    assert.deepEqual(DrillCrumbs({ subsystem: null, operation: null, file: null }, Owner), [{ label: 'Codespace', pop: 'codespace' }])
    assert.deepEqual(DrillCrumbs({ subsystem: 'Live map', operation: null, file: null }, Owner, 'Repo').map((crumb) => crumb.pop), ['codespace', 'subsystem'])
    assert.deepEqual(DrillCrumbs({ subsystem: null, operation: 'Show', file: 'src/a.ts' }, Owner), [
        { label: 'Codespace', pop: 'codespace' }, { label: 'Live map', pop: 'subsystem' }, { label: 'Show', pop: 'operation' }, { label: 'a.ts', pop: 'operation' },
    ])
    assert.deepEqual(DrillCrumbs({ subsystem: null, operation: 'Solo', file: null }, Owner).map((crumb) => crumb.label), ['Codespace', 'Solo'])
})

test('drillCrumbs adds a system level above the subsystem when a system owns it', () =>
{
    const Owner = (name: string): string | null => (name === 'Show' ? 'Live map' : null)
    const System = (subsystem: string | null): string | null => (subsystem === 'Live map' ? 'Delivery' : null)
    assert.deepEqual(DrillCrumbs({ subsystem: null, operation: 'Show', file: null }, Owner, 'Codespace', System), [
        { label: 'Codespace', pop: 'codespace' }, { label: 'Delivery', pop: 'system' }, { label: 'Live map', pop: 'subsystem' }, { label: 'Show', pop: 'operation' },
    ])
    assert.deepEqual(DrillCrumbs({ system: 'Delivery', subsystem: null, operation: null, file: null }, Owner, 'Codespace', System).map((crumb) => crumb.pop), ['codespace', 'system'])
})
