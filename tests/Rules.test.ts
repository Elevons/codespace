import { test } from 'node:test'
import assert from 'node:assert/strict'
import { folderColor, folderOf, isFileVisible, labelFor, layerRank, nodeMatchesFilters, rayBox, zoneLayout, zoneBridges, calmBridges, zoneMisplaced, zoneBreaches, folderGroups, layerBreaksAt, roleShape, isPlumbingFile, stepVerb, movieStations, ZONE_CELL, ZONE_PAD } from '../public/rules.ts'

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

test('zoneLayout gives each system its own footprint, and no two zones overlap', () =>
{
    const files = [
        ...Array.from({ length: 9 }, (_, i) => ({ path: `a/${i}.ts`, system: 'alpha', rank: i < 6 ? 0 : 2 })),
        ...Array.from({ length: 4 }, (_, i) => ({ path: `b/${i}.ts`, system: 'beta', rank: 1 })),
        { path: 'c.ts', system: '', rank: 3 },
    ]
    const zones = zoneLayout(files, ['beta', 'alpha'])
    assert.deepEqual(zones.map((zone) => zone.name), ['beta', 'alpha', ''])
    const alpha = zones.find((zone) => zone.name === 'alpha')!
    assert.deepEqual(alpha.ranks, [0, 2])
    assert.equal(alpha.files.size, 9)
    // Sized by its busiest floor (6 files): 3 columns by 2 rows.
    assert.equal(alpha.w, 3 * ZONE_CELL + ZONE_PAD * 2)
    assert.equal(alpha.d, 2 * ZONE_CELL + ZONE_PAD * 2)
    for (const zone of zones)
    {
        for (const spot of zone.files.values())
        {
            assert.ok(spot.x > zone.x && spot.x < zone.x + zone.w)
            assert.ok(spot.z > zone.z && spot.z < zone.z + zone.d)
        }
        for (const other of zones)
        {
            if (other === zone) continue
            const apart = zone.x + zone.w <= other.x || other.x + other.w <= zone.x || zone.z + zone.d <= other.z || other.z + other.d <= zone.z
            assert.ok(apart, `${zone.name} overlaps ${other.name}`)
        }
    }
})

test('zoneBridges bundles imports between zones and counts the ones that point up', () =>
{
    const zoneOf = new Map([['a1', 'A'], ['a2', 'A'], ['b1', 'B'], ['c1', 'C']])
    const rankOf = new Map([['a1', 2], ['a2', 0], ['b1', 1], ['c1', 0]])
    const bridges = zoneBridges([['a1', 'b1'], ['a2', 'b1'], ['b1', 'a1'], ['a1', 'a2'], ['c1', 'b1']], zoneOf, rankOf)
    const ab = bridges.find((bridge) => bridge.from === 'A' && bridge.to === 'B')!
    assert.equal(ab.forward, 2)
    assert.equal(ab.backward, 1)
    // a2 (floor 0) importing b1 (floor 1) and b1 (floor 1) importing a1 (floor 2) both point up.
    assert.equal(ab.upward, 2)
    const bc = bridges.find((bridge) => bridge.from === 'B' && bridge.to === 'C')!
    assert.deepEqual([bc.forward, bc.backward, bc.upward], [0, 1, 1])
    assert.equal(bridges.length, 2)
})

test('calmBridges keeps every upward bridge, then the busiest others up to the limit', () =>
{
    const bridge = (from: string, to: string, forward: number, upward = 0) => ({ from, to, forward, backward: 0, upward })
    const all = [bridge('A', 'B', 1, 1), bridge('A', 'C', 9), bridge('B', 'C', 4), bridge('C', 'D', 2), bridge('A', 'D', 1, 1)]
    const kept = calmBridges(all, 3)
    assert.deepEqual([...kept].map((b) => b.from + b.to).sort(), ['AB', 'AC', 'AD'])
    assert.equal(calmBridges(all, 0).size, 2)
})

test('zoneMisplaced names a file that talks more to another zone than to its own', () =>
{
    const zoneOf = new Map([['a1', 'A'], ['a2', 'A'], ['a3', 'A'], ['b1', 'B'], ['b2', 'B']])
    const misplaced = zoneMisplaced([['a3', 'b1'], ['b2', 'a3'], ['a3', 'b2'], ['a1', 'a2'], ['a1', 'b1'], ['a2', 'a1']], zoneOf)
    // a3 links three times to B and never to A.
    assert.equal(misplaced.get('a3'), 'B')
    // a1 links twice to its own zone and once to B; b1 links twice to A, under the bar of three.
    assert.equal(misplaced.has('a1'), false)
    assert.equal(misplaced.has('b1'), false)
    assert.equal(misplaced.size, 1)
})

test('zoneBreaches finds imports into a zone that miss its ports, only where walls are declared', () =>
{
    const zoneOf = new Map([['a1', 'A'], ['b1', 'B'], ['b2', 'B'], ['c1', 'C'], ['c2', 'C'], ['d1', 'D'], ['e1', 'E']])
    const edges: [string, string][] = [['a1', 'b1'], ['a1', 'b2'], ['a1', 'c1'], ['a1', 'd1'], ['a1', 'e1'], ['c2', 'c1']]
    // B names b1 as its port; C is locked with none; D says nothing about its walls; E declared only an out port (so inbound set is empty, not absent).
    const breaches = zoneBreaches(edges, zoneOf, new Map([['B', new Set(['b1'])], ['E', new Set()]]), new Set(['C']))
    assert.deepEqual(breaches.map((breach) => breach.imported).sort(), ['b2', 'c1', 'e1'])
    assert.equal(breaches.find((breach) => breach.imported === 'c1')!.from, 'A')
})

test('folderGroups groups files one folder below the folder they all share', () =>
{
    const groups = folderGroups(['src/a/x.ts', 'src/a/deep/y.ts', 'src/b/z.ts', 'src/top.ts'])
    assert.equal(groups.get('src/a/x.ts'), 'src/a')
    assert.equal(groups.get('src/a/deep/y.ts'), 'src/a')
    assert.equal(groups.get('src/b/z.ts'), 'src/b')
    assert.equal(groups.get('src/top.ts'), 'src')
    // Files that all share one deep folder group by the next step below it.
    assert.equal(folderGroups(['a/b/c/1.ts', 'a/b/c/d/2.ts']).get('a/b/c/d/2.ts'), 'a/b/c/d')
    assert.equal(folderGroups(['README.md', 'src/a.ts']).get('README.md'), '')
})

test('layerBreaksAt counts the upward imports a file would have on each rank', () =>
{
    const rankOf = new Map([['low', 0], ['mid', 1], ['high', 2]])
    const edges: [string, string][] = [['mid', 'low'], ['high', 'mid'], ['mid', 'high']]
    // On its own rank, mid importing high points up.
    assert.equal(layerBreaksAt('mid', 1, edges, rankOf), 1)
    // Lifted to the top it imports nothing higher, but high now imports it from below.
    assert.equal(layerBreaksAt('mid', 3, edges, rankOf), 1)
    // Dropped to the floor, it imports low and high from below them.
    assert.equal(layerBreaksAt('mid', 0, edges, rankOf), 1)
    assert.equal(layerBreaksAt('mid', 2, edges, rankOf), 0)
})

test('roleShape maps primary role tags to architectural silhouettes', () =>
{
    assert.equal(roleShape(['entry']), 'wedge')
    assert.equal(roleShape(['ui', 'core']), 'wedge')
    assert.equal(roleShape(['core']), 'hex')
    assert.equal(roleShape(['orchestrate', 'core']), 'column')
    assert.equal(roleShape(['data']), 'cylinder')
    assert.equal(roleShape(['io', 'core']), 'pylons')
    assert.equal(roleShape(['test']), 'diamond')
    assert.equal(roleShape(['config']), 'box')
    assert.equal(roleShape(undefined), 'box')
})

test('isPlumbingFile identifies pure stubs, config modules, and wire/type definitions without touching docs or logic', () =>
{
    assert.equal(isPlumbingFile('public/babylon.d.ts', ['data']), true)
    assert.equal(isPlumbingFile('src/config/Settings.ts', ['config']), true)
    assert.equal(isPlumbingFile('public/types.ts', ['data']), true)
    assert.equal(isPlumbingFile('public/chatwire.ts', ['data']), true)
    assert.equal(isPlumbingFile('src/repo/ShowLimits.ts', ['config']), true)
    assert.equal(isPlumbingFile('src/repo/Repo.ts', ['core', 'io']), false)
    assert.equal(isPlumbingFile('src/repo/History.ts', ['data', 'core']), false)
    assert.equal(isPlumbingFile('package.json', ['config']), false)
    assert.equal(isPlumbingFile('docs/SPATIAL-STUDIO.md', ['config']), false)
})

test('stepVerb extracts concise action phrases and movieStations binds data chips to stations', () =>
{
    assert.equal(stepVerb('The agent reads the architecture file, leaving the rest unchanged.'), 'Reads architecture file')
    assert.equal(stepVerb('List the readable text files from disk.'), 'List readable text files')
    const op = {
        files: ['src/entry.ts', 'src/core.ts'],
        reads: ['Config'],
        writes: ['Snapshot'],
        steps: [
            { text: 'Read configuration from the folder.', files: ['src/entry.ts'] },
            { text: 'Build the snapshot for callers.', files: ['src/core.ts'] },
        ],
    }
    const data = { Config: { files: [] }, Snapshot: { files: ['src/core.ts'] } }
    const stations = movieStations(
        op,
        data,
        new Map([['src/entry.ts', 'server'], ['src/core.ts', 'server']]),
        new Map([['src/entry.ts', 'entry'], ['src/core.ts', 'core']]),
        new Map([['src/entry.ts', ['entry']], ['src/core.ts', ['core']]]),
    )
    assert.equal(stations.length, 2)
    assert.equal(stations[0]!.role, 'wedge')
    assert.deepEqual(stations[0]!.reads, ['Config'])
    assert.equal(stations[1]!.role, 'hex')
    assert.deepEqual(stations[1]!.writes, ['Snapshot'])
})
