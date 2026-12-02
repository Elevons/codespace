import { test } from 'node:test'
import assert from 'node:assert/strict'
import { folderColor, folderOf, isFileVisible, labelFor, layerRank, nodeMatchesFilters, rayBox, tacticalConceptLayout } from '../public/rules.ts'

test('folderOf names the folder a path lives in, and nothing for the root', () =>
{
    assert.equal(folderOf('src/deep/a.ts'), 'src/deep')
    assert.equal(folderOf('src/a.ts'), 'src')
    assert.equal(folderOf('README.md'), '')
})

test('labelFor turns a layer name into words', () =>
{
    assert.equal(labelFor('data-layer'), 'data layer')
    assert.equal(labelFor('the_layer'), 'the layer')
    assert.equal(labelFor('api'), 'api')
})

test('folderColor is steady for one folder and differs between folders', () =>
{
    assert.match(folderColor('src/a.ts'), /^#[0-9a-f]{6}$/)
    assert.equal(folderColor('src/a.ts'), folderColor('src/b.ts'))
    assert.equal(folderColor('README.md'), folderColor('package.json'))
    assert.notEqual(folderColor('src/a.ts'), folderColor('tests/a.ts'))
})

test('layerRank is the layer place among the drawn layers, or -1', () =>
{
    assert.equal(layerRank('repo', ['config', 'repo', 'api']), 1)
    assert.equal(layerRank('config', ['config', 'repo', 'api']), 0)
    assert.equal(layerRank('gone', ['config', 'repo', 'api']), -1)
})

test('isFileVisible follows a file eye, then its folders, then the extras toggle', () =>
{
    const state = {
        shownFiles: new Set(['src/deep/hidden.ts']),
        hiddenFiles: new Set(['src/hidden.ts', 'src/deep/hidden.ts']),
        hiddenFolders: new Set(['src/deep']),
        extrasShown: true,
        hiddenByExtras: (folder: string) => folder === 'tests',
    }
    assert.equal(isFileVisible('src/a.ts', state), true)
    assert.equal(isFileVisible('src/hidden.ts', state), false)
    assert.equal(isFileVisible('src/deep/a.ts', state), false)
    // The file's own eye wins over its folder's.
    assert.equal(isFileVisible('src/deep/hidden.ts', state), true)
    assert.equal(isFileVisible('tests/a.test.ts', state), false)

    const tight = { ...state, extrasShown: false }
    assert.equal(isFileVisible('README.md', tight), false)
    assert.equal(isFileVisible('src/a.ts', tight), true)
})

test('nodeMatchesFilters is true when any file in the folder passes', () =>
{
    const matches = (path: string): boolean => path === 'src/b.ts'
    assert.equal(nodeMatchesFilters(['src/a.ts', 'src/b.ts'], matches), true)
    assert.equal(nodeMatchesFilters(['src/a.ts'], matches), false)
    assert.equal(nodeMatchesFilters([], matches), false)
})

/** A point or direction, as the ray rules read it. */
const v = (x: number, y: number, z: number) => ({ x, y, z })

/** A unit box centred on the origin. */
const unit = (o: { x: number, y: number, z: number }, d: { x: number, y: number, z: number }) => rayBox(o, d, -1, 1, -1, 1, -1, 1)

test('rayBox returns the distance where a ray enters a box', () =>
{
    assert.equal(unit(v(0, 0, -5), v(0, 0, 1)), 4)
    assert.equal(unit(v(-5, 0, 0), v(1, 0, 0)), 4)
    assert.equal(unit(v(0, -5, 0), v(0, 1, 0)), 4)
})

test('rayBox misses a box the ray does not cross', () =>
{
    assert.equal(unit(v(5, 0, -5), v(0, 0, 1)), null)
    assert.equal(unit(v(0, 5, 0), v(1, 0, 0)), null)
    assert.equal(unit(v(0, 0, 5), v(1, 0, 0)), null)
})

test('rayBox handles rays parallel to an axis', () =>
{
    // Parallel to x and inside the y and z slabs: it enters through the x slab.
    assert.equal(unit(v(-5, 0.5, 0), v(1, 0, 0)), 4)
    // Parallel to an axis and outside another slab: it never enters.
    assert.equal(unit(v(-5, 2, 0), v(1, 0, 0)), null)
})

test('rayBox ignores a box behind the origin', () =>
{
    assert.equal(rayBox(v(0, 0, 0), v(0, 0, 1), -1, 1, -1, 1, -10, -8), null)
    assert.equal(rayBox(v(0, 0, 0), v(1, 0, 0), -10, -8, -1, 1, -1, 1), null)
})

test('rayBox reports an origin inside the box without failing', () =>
{
    const inside = unit(v(0, 0, 0), v(0, 0, 1))
    assert.equal(inside, -1)
})

test('rayBox orders hits, so a caller can take the nearest box', () =>
{
    const near = rayBox(v(0, 0, 0), v(0, 0, 1), -1, 1, -1, 1, 1, 3)!
    const far = rayBox(v(0, 0, 0), v(0, 0, 1), -1, 1, -1, 1, 5, 7)!
    assert.equal(near, 1)
    assert.equal(far, 5)
    assert.equal(Math.min(near, far), near)
})

test('An extras folder re-shown by its eye is hidden again when Extras is turned off', () =>
{
    const extras = new Set(['tests'])
    const reShown = new Set<string>()
    const state = {
        shownFiles: new Set<string>(),
        hiddenFiles: new Set<string>(),
        hiddenFolders: new Set<string>(),
        extrasShown: false,
        hiddenByExtras: (folder: string) => !state.extrasShown && extras.has(folder) && !reShown.has(folder),
    }
    // The folder-eye path re-shows an extras folder by putting it in this set.
    reShown.add('tests')
    assert.equal(isFileVisible('tests/a.test.ts', state), true)

    // Turning Extras off clears what the eye brought back, so the folder is hidden again.
    reShown.clear()
    assert.equal(isFileVisible('tests/a.test.ts', state), false)
    assert.equal(isFileVisible('docs/a.md', state), true, 'a folder that is not an extra stays visible')
})

function assertNonOverlappingBoxes(boxes: { name: string, minX: number, maxX: number, minZ: number, maxZ: number }[]): void
{
    for (let i = 0; i < boxes.length; i++)
    {
        for (let j = i + 1; j < boxes.length; j++)
        {
            const a = boxes[i]!, b = boxes[j]!
            const sep = a.maxX <= b.minX || b.maxX <= a.minX || a.maxZ <= b.minZ || b.maxZ <= a.minZ
            assert.ok(sep, `${a.name} overlaps ${b.name}`)
        }
    }
}

test('tacticalConceptLayout handles zero systems and one system cleanly', () =>
{
    const none = tacticalConceptLayout({
        operations: [
            { name: 'Op A', system: '', layerRank: 0, minLayerRank: 0, maxLayerRank: 1, fileCount: 3, reads: ['D1'], writes: ['D2'] },
            { name: 'Op B', system: '', layerRank: 1, minLayerRank: 1, maxLayerRank: 2, fileCount: 2, reads: ['D2', 'Missing'], writes: [] },
        ],
        data: [{ name: 'D1', layerRank: 0 }, { name: 'D2', layerRank: 1 }],
        systemOrder: [],
    })
    assert.equal(none.districts.length, 1)
    assert.equal(none.operations.length, 2)
    assert.equal(none.data.length, 2)
    assert.deepEqual(none.links, [
        { op: 'Op A', data: 'D2', kind: 'write' },
        { op: 'Op A', data: 'D1', kind: 'read' },
        { op: 'Op B', data: 'D2', kind: 'read' },
    ])
    assert.ok(none.districts[0]!.z > 0, 'single district sits on back bank behind the data bus')

    const single = tacticalConceptLayout({
        operations: [
            { name: 'Solo', system: 'core', layerRank: 0, minLayerRank: 0, maxLayerRank: 0, fileCount: 1, reads: [], writes: ['Out'] },
        ],
        data: [{ name: 'Out', layerRank: 0 }],
        systemOrder: ['core'],
    })
    assert.equal(single.districts.length, 1)
    assert.equal(single.districts[0]!.system, 'core')
    assert.ok(single.frontEdgeZ <= single.data[0]!.z - 1.4)
})

test('tacticalConceptLayout packs multi-system operations without overlapping districts, ops, or data', () =>
{
    // Codespace-shaped 2-bank layout (server behind, browser in front, 8 data along central bus)
    const codespace = tacticalConceptLayout({
        operations: [
            { name: 'Read a repository', system: 'server', layerRank: 1, minLayerRank: 0, maxLayerRank: 1, fileCount: 4, reads: ['Your folder'], writes: ['Snapshot'] },
            { name: 'Describe files', system: 'server', layerRank: 1, minLayerRank: 1, maxLayerRank: 3, fileCount: 14, reads: ['Snapshot'], writes: ['Architecture'] },
            { name: 'Draw the map', system: 'browser', layerRank: 3, minLayerRank: 1, maxLayerRank: 4, fileCount: 17, reads: ['Snapshot', 'Architecture'], writes: ['Map'] },
            { name: 'Show on the map', system: 'browser', layerRank: 2, minLayerRank: 2, maxLayerRank: 4, fileCount: 10, reads: ['Architecture'], writes: ['View'] },
        ],
        data: ['Your folder', 'Snapshot', 'Architecture', 'View', 'Map'].map((name, i) => ({ name, layerRank: i % 3 })),
        systemOrder: ['server', 'browser', 'meta'],
    })
    assert.equal(codespace.districts.length, 2)
    const serverD = codespace.districts.find((d) => d.system === 'server')!
    const browserD = codespace.districts.find((d) => d.system === 'browser')!
    assert.ok(serverD.z > 0 && browserD.z < 0, 'lower-rank server behind bus, higher-rank browser in front')

    // Large Intelligence-Engine-shaped layout: 10 systems, 14 operations, 19 data entries (2 bus rows)
    const ieOps = Array.from({ length: 14 }, (_, i) => ({
        name: `Op ${i}`,
        system: `sys-${i % 10}`,
        layerRank: i % 5,
        minLayerRank: 0,
        maxLayerRank: (i % 5) + 1,
        fileCount: i + 3,
        reads: [`Data ${i % 19}`],
        writes: [`Data ${(i + 3) % 19}`],
    }))
    const ieData = Array.from({ length: 19 }, (_, i) => ({ name: `Data ${i}`, layerRank: i % 4 }))
    const ie = tacticalConceptLayout({
        operations: ieOps,
        data: ieData,
        systemOrder: Array.from({ length: 10 }, (_, i) => `sys-${i}`),
    })
    assert.equal(ie.districts.length, 10)
    assert.equal(ie.operations.length, 14)
    assert.equal(ie.data.length, 19)

    assertNonOverlappingBoxes(ie.districts.map((d) => ({
        name: d.system, minX: d.x - d.width / 2, maxX: d.x + d.width / 2, minZ: d.z - d.depth / 2, maxZ: d.z + d.depth / 2,
    })))
    assertNonOverlappingBoxes([
        ...ie.operations.map((o) => ({ name: o.name, minX: o.x - 1.95, maxX: o.x + 1.95, minZ: o.z - 1.95, maxZ: o.z + 1.95 })),
        ...ie.data.map((d) => ({ name: d.name, minX: d.x - 1.15, maxX: d.x + 1.15, minZ: d.z - 1.15, maxZ: d.z + 1.15 })),
    ])
    for (const op of ie.operations)
    {
        const dist = ie.districts.find((d) => d.system === op.system)!
        assert.ok(op.x - 1.92 >= dist.x - dist.width / 2 && op.x + 1.92 <= dist.x + dist.width / 2)
        assert.ok(op.z - 1.92 >= dist.z - dist.depth / 2 && op.z + 1.92 <= dist.z + dist.depth / 2)
    }
    for (const d of ie.districts) assert.ok(ie.frontEdgeZ <= d.z - d.depth / 2 + 1e-9)
    for (const d of ie.data) assert.ok(ie.frontEdgeZ <= d.z - 1.4 + 1e-9)
})
