import { test } from 'node:test'
import assert from 'node:assert/strict'
import { folderColor, mixHex } from '../../public/core/rules.ts'
import { QuietHex, TAG_COLORS, UnassignedHex } from '../../public/core/tags.ts'

// state.ts names BABYLON in its type annotations and touches document/window only inside copyText,
// so it loads fine under Node. It cannot be imported statically here: a static import would pull the
// file into the Node tsconfig program, where the BABYLON namespace and the DOM lib do not exist.
// A computed specifier keeps it out of that program while still loading the source at run time.
const stateSpecifier = '../../public/core/state.ts'
const state = await import(stateSpecifier)

const {
    S, isCode, linesOf, changeWeight, layerRank, matchesTagFilter, sliceValue, passesSlice,
    matchesFilters, hasFilters, filterCount, fileColor, colorFor, colorForSubsystem, subsystemLabel,
    isFileVisible, revealFiles, inScene, pathIndex, filePath, fileIndex, nodeMatchesFilters, inSpotLayer,
    isLitRecord, historyMark,
} = state

// A folder block as the map builds it: an id, its file names, and no children this file needs.
const node = (id: string, files: string[]): unknown => ({ id, layer: '', rank: 0, files, children: [] })

// The mutable world is shared across tests, so each test starts from the same empty map.
function fresh(): void
{
    S.NODES = []
    S.FILE_LINES.clear()
    S.FILE_TAGS.clear()
    S.FILE_SUBSYSTEMS.clear()
    S.FILE_LAYERS.clear()
    S.FILE_CHANGES.clear()
    S.SUBSYSTEMS = []
    S.shownLayers = []
    S.hiddenFolders.clear()
    S.outliner.subsystems.clear()
    S.outliner.layers.clear()
    S.outliner.hiddenFiles.clear()
    S.outliner.shownFiles.clear()
    S.outliner.shownExtraFolders.clear()
    S.extrasShown = false
    S.tagFilter = null
    S.isolatedFiles = null
    S.spotLayer = null
    S.colorBy = 'layer'
    S.trace = null
    S.focusSet = null
    S.history = null
    S.historyAt = 0
}

test('mixHex blends two colours and takes either the hash or the bare value', () =>
{
    assert.equal(mixHex('#000000', '#ffffff', 0), '#000000')
    assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff')
    assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080')
    assert.equal(mixHex('ff0000', '0000ff', 1), '#0000ff')
})

test('isCode names a code file and nothing else', () =>
{
    assert.equal(isCode('src/a.ts'), true)
    assert.equal(isCode('README.md'), true)
    assert.equal(isCode('style.css'), true)
    assert.equal(isCode('logo.png'), false)
})

test('linesOf reads a code file line count and is zero when unread', () =>
{
    fresh()
    S.FILE_LINES.set('src/a.ts', 120)
    assert.equal(linesOf('src/a.ts'), 120)
    assert.equal(linesOf('src/never.ts'), 0)
})

test('changeWeight ramps to one at sixty changed lines and flatlines after', () =>
{
    fresh()
    S.FILE_CHANGES.set('none.ts', 0)
    S.FILE_CHANGES.set('some.ts', 15)
    S.FILE_CHANGES.set('full.ts', 60)
    S.FILE_CHANGES.set('over.ts', 240)
    assert.equal(changeWeight('none.ts'), 0)
    assert.equal(changeWeight('some.ts'), 0.5)
    assert.equal(changeWeight('full.ts'), 1)
    assert.equal(changeWeight('over.ts'), 1)
    assert.equal(changeWeight('absent.ts'), 0)
})

test('layerRank is a layer place among the drawn layers, or -1', () =>
{
    fresh()
    S.shownLayers = ['config', 'repo', 'api']
    assert.equal(layerRank('repo'), 1)
    assert.equal(layerRank('config'), 0)
    assert.equal(layerRank('gone'), -1)
})

test('matchesTagFilter passes everything until a tag is picked', () =>
{
    fresh()
    S.FILE_TAGS.set('src/a.ts', ['core', 'data'])
    assert.equal(matchesTagFilter('src/a.ts'), true)
    S.tagFilter = 'core'
    assert.equal(matchesTagFilter('src/a.ts'), true)
    S.tagFilter = 'ui'
    assert.equal(matchesTagFilter('src/a.ts'), false)
    assert.equal(matchesTagFilter('src/none.ts'), false)
})

test('sliceValue reads a file value on the subsystem, layer, and folder axes', () =>
{
    fresh()
    S.FILE_SUBSYSTEMS.set('src/deep/a.ts', 'core')
    S.FILE_LAYERS.set('src/deep/a.ts', 'repo')
    assert.equal(sliceValue('src/deep/a.ts', 'subsystem'), 'core')
    assert.equal(sliceValue('src/deep/a.ts', 'layer'), 'repo')
    assert.equal(sliceValue('src/deep/a.ts', 'folder'), 'src/deep')
    assert.equal(sliceValue('src/none.ts', 'subsystem'), '')
})

test('passesSlice needs a selected subsystem and layer, and skip leaves one axis out', () =>
{
    fresh()
    S.FILE_SUBSYSTEMS.set('src/a.ts', 'core')
    S.FILE_LAYERS.set('src/a.ts', 'repo')
    assert.equal(passesSlice('src/a.ts'), true, 'nothing selected passes')
    S.outliner.subsystems.add('core')
    assert.equal(passesSlice('src/a.ts'), true)
    assert.equal(passesSlice('src/other.ts'), false, 'another subsystem fails')
    assert.equal(passesSlice('src/other.ts', 'subsystem'), true, 'the subsystem axis is skipped')
    S.outliner.layers.add('api')
    assert.equal(passesSlice('src/a.ts'), false, 'the layer must match too')
    assert.equal(passesSlice('src/a.ts', 'layer'), true, 'the layer axis is skipped')
})

test('matchesFilters chains the isolation, the tag filter, and the slice', () =>
{
    fresh()
    S.FILE_SUBSYSTEMS.set('src/a.ts', 'core')
    S.FILE_TAGS.set('src/a.ts', ['core'])
    assert.equal(matchesFilters('src/a.ts'), true)
    S.tagFilter = 'ui'
    assert.equal(matchesFilters('src/a.ts'), false)
    S.tagFilter = null
    S.isolatedFiles = new Set(['src/b.ts'])
    assert.equal(matchesFilters('src/a.ts'), false)
    assert.equal(matchesFilters('src/b.ts'), true)
})

test('hasFilters and filterCount report what is in force', () =>
{
    fresh()
    assert.equal(hasFilters(), false)
    assert.equal(filterCount(), 0)
    S.outliner.subsystems.add('core')
    S.outliner.layers.add('api')
    S.tagFilter = 'data'
    S.isolatedFiles = new Set<string>()
    assert.equal(hasFilters(), true)
    assert.equal(filterCount(), 4)
})

test('colorFor is steady for one layer; colorForSubsystem maps empty, known, and unknown', () =>
{
    fresh()
    assert.match(colorFor('repo'), /^#[0-9a-f]{6}$/)
    assert.equal(colorFor('repo'), colorFor('repo'))
    assert.equal(colorForSubsystem(''), QuietHex)
    S.SUBSYSTEMS = ['core']
    assert.match(colorForSubsystem('core'), /^#[0-9a-f]{6}$/)
    assert.equal(colorForSubsystem('nowhere'), UnassignedHex)
    assert.equal(subsystemLabel(''), 'unassigned')
    assert.equal(subsystemLabel('core'), 'core')
})

test('fileColor follows the chosen colouring', () =>
{
    fresh()
    S.FILE_LAYERS.set('src/a.ts', 'repo')
    S.FILE_SUBSYSTEMS.set('src/a.ts', 'core')
    S.FILE_TAGS.set('src/a.ts', ['data'])
    S.SUBSYSTEMS = ['core']

    S.colorBy = 'layer'
    assert.equal(fileColor('src/a.ts'), colorFor('repo'))

    S.colorBy = 'subsystem'
    assert.equal(fileColor('src/a.ts'), colorForSubsystem('core'))

    S.colorBy = 'folder'
    assert.equal(fileColor('src/a.ts'), folderColor('src/a.ts'))

    S.colorBy = 'size'
    assert.match(fileColor('src/a.ts'), /^#[0-9a-f]{6}$/)

    S.colorBy = 'changes'
    assert.equal(fileColor('src/a.ts'), '#2b3440', 'an unchanged file is neutral grey')
    S.FILE_CHANGES.set('src/a.ts', 60)
    assert.match(fileColor('src/a.ts'), /^#[0-9a-f]{6}$/)

    S.colorBy = 'tag'
    assert.equal(fileColor('src/a.ts'), TAG_COLORS.data)
})

test('isFileVisible follows a file eye, then its folders, then the extras toggle', () =>
{
    fresh()
    S.NODES = [node('src/deep', ['a.ts', 'hidden.ts']), node('tests', ['x.test.ts']), node('', ['README.md'])]
    assert.equal(isFileVisible('src/deep/a.ts'), true)

    S.hiddenFolders.add('src/deep')
    assert.equal(isFileVisible('src/deep/a.ts'), false)

    S.outliner.hiddenFiles.add('src/deep/a.ts')
    S.outliner.shownFiles.add('src/deep/a.ts')
    assert.equal(isFileVisible('src/deep/a.ts'), true, 'the file eye wins over its folder')

    assert.equal(isFileVisible('tests/x.test.ts'), false, 'an extras folder is hidden while Extras is off')
    S.outliner.shownExtraFolders.add('tests')
    assert.equal(isFileVisible('tests/x.test.ts'), true, 'its eye brings it back')

    assert.equal(isFileVisible('README.md'), false, 'a loose file is an extra too')
    S.extrasShown = true
    assert.equal(isFileVisible('README.md'), true)
})

test('revealFiles clears a hidden file and reports whether it changed', () =>
{
    fresh()
    S.outliner.hiddenFiles.add('src/a.ts')
    assert.equal(isFileVisible('src/a.ts'), false)
    assert.equal(revealFiles(['src/a.ts']), true)
    assert.equal(isFileVisible('src/a.ts'), true)
    assert.equal(S.outliner.shownFiles.has('src/a.ts'), true)
    assert.equal(revealFiles(['src/a.ts']), false, 'nothing left to reveal')
})

test('inScene combines visibility with the filters', () =>
{
    fresh()
    S.NODES = [node('src', ['a.ts'])]
    assert.equal(inScene('src/a.ts'), true)
    S.isolatedFiles = new Set(['src/other.ts'])
    assert.equal(inScene('src/a.ts'), false, 'filtered out')
    S.isolatedFiles = null
    S.hiddenFolders.add('src')
    assert.equal(inScene('src/a.ts'), false, 'hidden away')
})

test('pathIndex, filePath, and fileIndex name files the same way', () =>
{
    fresh()
    S.NODES = [node('src/deep', ['a.ts']), node('', ['README.md'])]
    assert.equal(filePath(0, 0), 'src/deep/a.ts')
    assert.equal(filePath(1, 0), 'README.md', 'a root file has no folder prefix')
    assert.deepEqual(fileIndex('src/deep/a.ts'), [0, 0])
    assert.deepEqual(fileIndex('src/nope.ts'), [-1, -1])
    assert.equal(pathIndex().files.has('src/deep/a.ts'), true)
})

test('nodeMatchesFilters is true when any file in the folder passes', () =>
{
    fresh()
    S.NODES = [node('src', ['a.ts', 'b.ts']), node('other', ['c.ts'])]
    assert.equal(nodeMatchesFilters(0), true, 'no filter keeps every folder')
    S.isolatedFiles = new Set(['src/b.ts'])
    assert.equal(nodeMatchesFilters(0), true)
    assert.equal(nodeMatchesFilters(1), false)
})

test('inSpotLayer keeps a file when no layer is picked, else matches the picked layer', () =>
{
    fresh()
    S.FILE_LAYERS.set('src/a.ts', 'repo')
    assert.equal(inSpotLayer('src/a.ts'), true)
    S.spotLayer = 'api'
    assert.equal(inSpotLayer('src/a.ts'), false)
    S.spotLayer = 'repo'
    assert.equal(inSpotLayer('src/a.ts'), true)
})

test('isLitRecord keeps a record lit under the trace or the focus set', () =>
{
    fresh()
    S.NODES = [node('src', ['a.ts'])]
    const record = { path: 'src/a.ts', node: 0 }
    assert.equal(isLitRecord(record), true)
    S.trace = { set: new Set(['src/other.ts']) }
    assert.equal(isLitRecord(record), false, 'the trace holds another file')
    S.trace = null
    S.focusSet = new Set([3])
    assert.equal(isLitRecord(record), false, 'the focus set holds another node')
    S.focusSet = new Set([0])
    assert.equal(isLitRecord(record), true)
})

test('historyMark is zero without a timeline', () =>
{
    fresh()
    assert.equal(historyMark('src/a.ts'), 0)
})
