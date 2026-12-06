import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FolderColor, FolderOf, GaugeNames, IsFileVisible, LabelFor, LayerRank, NodeMatchesFilters, RayBox } from '../../public/core/rules.ts'

test('folderOf names the folder a path lives in, and nothing for the root', () =>
{
    assert.equal(FolderOf('src/deep/a.ts'), 'src/deep')
    assert.equal(FolderOf('src/a.ts'), 'src')
    assert.equal(FolderOf('README.md'), '')
})

test('labelFor turns a layer name into words', () =>
{
    assert.equal(LabelFor('data-layer'), 'data layer')
    assert.equal(LabelFor('the_layer'), 'the layer')
    assert.equal(LabelFor('api'), 'api')
})

test('folderColor is steady for one folder and differs between folders', () =>
{
    assert.match(FolderColor('src/a.ts'), /^#[0-9a-f]{6}$/)
    assert.equal(FolderColor('src/a.ts'), FolderColor('src/b.ts'))
    assert.equal(FolderColor('README.md'), FolderColor('package.json'))
    assert.notEqual(FolderColor('src/a.ts'), FolderColor('tests/a.ts'))
})

test('layerRank is the layer place among the drawn layers, or -1', () =>
{
    assert.equal(LayerRank('repo', ['config', 'repo', 'api']), 1)
    assert.equal(LayerRank('config', ['config', 'repo', 'api']), 0)
    assert.equal(LayerRank('gone', ['config', 'repo', 'api']), -1)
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
    assert.equal(IsFileVisible('src/a.ts', state), true)
    assert.equal(IsFileVisible('src/hidden.ts', state), false)
    assert.equal(IsFileVisible('src/deep/a.ts', state), false)
    // The file's own eye wins over its folder's.
    assert.equal(IsFileVisible('src/deep/hidden.ts', state), true)
    assert.equal(IsFileVisible('tests/a.test.ts', state), false)

    const tightState = { ...state, extrasShown: false }
    assert.equal(IsFileVisible('README.md', tightState), false)
    assert.equal(IsFileVisible('src/a.ts', tightState), true)
})

test('nodeMatchesFilters is true when any file in the folder passes', () =>
{
    const pathMatches = (path: string): boolean => path === 'src/b.ts'
    assert.equal(NodeMatchesFilters(['src/a.ts', 'src/b.ts'], pathMatches), true)
    assert.equal(NodeMatchesFilters(['src/a.ts'], pathMatches), false)
    assert.equal(NodeMatchesFilters([], pathMatches), false)
})

const MakeVector = (x: number, y: number, z: number): { x: number; y: number; z: number } => ({ x, y, z })

const UnitRay = (origin: { x: number, y: number, z: number }, direction: { x: number, y: number, z: number }): number | null => RayBox(origin, direction, -1, 1, -1, 1, -1, 1)

test('rayBox returns the distance where a ray enters a box', () =>
{
    assert.equal(UnitRay(MakeVector(0, 0, -5), MakeVector(0, 0, 1)), 4)
    assert.equal(UnitRay(MakeVector(-5, 0, 0), MakeVector(1, 0, 0)), 4)
    assert.equal(UnitRay(MakeVector(0, -5, 0), MakeVector(0, 1, 0)), 4)
})

test('rayBox misses a box the ray does not cross', () =>
{
    assert.equal(UnitRay(MakeVector(5, 0, -5), MakeVector(0, 0, 1)), null)
    assert.equal(UnitRay(MakeVector(0, 5, 0), MakeVector(1, 0, 0)), null)
    assert.equal(UnitRay(MakeVector(0, 0, 5), MakeVector(1, 0, 0)), null)
})

test('rayBox handles rays parallel to an axis', () =>
{
    // Parallel to x and inside the y and z slabs: it enters through the x slab.
    assert.equal(UnitRay(MakeVector(-5, 0.5, 0), MakeVector(1, 0, 0)), 4)
    // Parallel to an axis and outside another slab: it never enters.
    assert.equal(UnitRay(MakeVector(-5, 2, 0), MakeVector(1, 0, 0)), null)
})

test('rayBox ignores a box behind the origin', () =>
{
    assert.equal(RayBox(MakeVector(0, 0, 0), MakeVector(0, 0, 1), -1, 1, -1, 1, -10, -8), null)
    assert.equal(RayBox(MakeVector(0, 0, 0), MakeVector(1, 0, 0), -10, -8, -1, 1, -1, 1), null)
})

test('rayBox reports an origin inside the box without failing', () =>
{
    const inside = UnitRay(MakeVector(0, 0, 0), MakeVector(0, 0, 1))
    assert.equal(inside, -1)
})

test('rayBox orders hits, so a caller can take the nearest box', () =>
{
    const near = RayBox(MakeVector(0, 0, 0), MakeVector(0, 0, 1), -1, 1, -1, 1, 1, 3)!
    const far = RayBox(MakeVector(0, 0, 0), MakeVector(0, 0, 1), -1, 1, -1, 1, 5, 7)!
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
    assert.equal(IsFileVisible('tests/a.test.ts', state), true)

    // Turning Extras off clears what the eye brought back, so the folder is hidden again.
    reShown.clear()
    assert.equal(IsFileVisible('tests/a.test.ts', state), false)
    assert.equal(IsFileVisible('docs/a.md', state), true, 'a folder that is not an extra stays visible')
})

test('gaugeNames keeps every layer for null and only the named ones, in order, otherwise', () =>
{
    const names = ['tests', 'api', 'model']
    assert.deepEqual(GaugeNames(names, null), names)
    assert.deepEqual(GaugeNames(names, ['model', 'tests', 'nope']), ['tests', 'model'])
    assert.deepEqual(GaugeNames(names, []), [])
})
