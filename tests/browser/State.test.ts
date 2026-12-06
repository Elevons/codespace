import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FolderColor, MixHex } from '../../public/core/rules.ts'
import { QuietHex, TAG_COLORS, UnassignedHex } from '../../public/core/tags.ts'

// state.ts names BABYLON in its type annotations and touches document/window only inside copyText,
// so it loads fine under Node. It cannot be imported statically here: a static import would pull the
// file into the Node tsconfig program, where the BABYLON namespace and the DOM lib do not exist.
// A computed specifier keeps it out of that program while still loading the source at run time.
const stateSpecifier = '../../public/core/state.ts'
const stateModule = await import(stateSpecifier)

const {
    S, IsCode, LinesOf, ChangeWeight, LayerRank, MatchesTagFilter, SliceValue, PassesSlice,
    MatchesFilters, HasFilters, FilterCount, FileColor, ColorFor, ColorForSubsystem, SubsystemLabel,
    IsFileVisible, RevealFiles, InScene, PathIndex, FilePath, FileIndex, NodeMatchesFilters, InSpotLayer,
    IsLitRecord, HistoryMark, AddExtraFile, TakeExtraFile, Chosen,
} = stateModule

// A folder block as the map builds it: an id, its file names, and no children this file needs.
const MakeNode = (id: string, files: string[]): unknown => ({ id, layer: '', rank: 0, files, children: [] })

// The mutable world is shared across tests, so each test starts from the same empty map.
function Fresh(): void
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
    assert.equal(MixHex('#000000', '#ffffff', 0), '#000000')
    assert.equal(MixHex('#000000', '#ffffff', 1), '#ffffff')
    assert.equal(MixHex('#000000', '#ffffff', 0.5), '#808080')
    assert.equal(MixHex('ff0000', '0000ff', 1), '#0000ff')
})

test('isCode names a code file and nothing else', () =>
{
    assert.equal(IsCode('src/a.ts'), true)
    assert.equal(IsCode('README.md'), true)
    assert.equal(IsCode('style.css'), true)
    assert.equal(IsCode('logo.png'), false)
})

test('linesOf reads a code file line count and is zero when unread', () =>
{
    Fresh()
    S.FILE_LINES.set('src/a.ts', 120)
    assert.equal(LinesOf('src/a.ts'), 120)
    assert.equal(LinesOf('src/never.ts'), 0)
})

test('changeWeight ramps to one at sixty changed lines and flatlines after', () =>
{
    Fresh()
    S.FILE_CHANGES.set('none.ts', 0)
    S.FILE_CHANGES.set('some.ts', 15)
    S.FILE_CHANGES.set('full.ts', 60)
    S.FILE_CHANGES.set('over.ts', 240)
    assert.equal(ChangeWeight('none.ts'), 0)
    assert.equal(ChangeWeight('some.ts'), 0.5)
    assert.equal(ChangeWeight('full.ts'), 1)
    assert.equal(ChangeWeight('over.ts'), 1)
    assert.equal(ChangeWeight('absent.ts'), 0)
})

test('layerRank is a layer place among the drawn layers, or -1', () =>
{
    Fresh()
    S.shownLayers = ['config', 'repo', 'api']
    assert.equal(LayerRank('repo'), 1)
    assert.equal(LayerRank('config'), 0)
    assert.equal(LayerRank('gone'), -1)
})

test('matchesTagFilter passes everything until a tag is picked', () =>
{
    Fresh()
    S.FILE_TAGS.set('src/a.ts', ['core', 'data'])
    assert.equal(MatchesTagFilter('src/a.ts'), true)
    S.tagFilter = 'core'
    assert.equal(MatchesTagFilter('src/a.ts'), true)
    S.tagFilter = 'ui'
    assert.equal(MatchesTagFilter('src/a.ts'), false)
    assert.equal(MatchesTagFilter('src/none.ts'), false)
})

test('sliceValue reads a file value on the subsystem, layer, and folder axes', () =>
{
    Fresh()
    S.FILE_SUBSYSTEMS.set('src/deep/a.ts', 'core')
    S.FILE_LAYERS.set('src/deep/a.ts', 'repo')
    assert.equal(SliceValue('src/deep/a.ts', 'subsystem'), 'core')
    assert.equal(SliceValue('src/deep/a.ts', 'layer'), 'repo')
    assert.equal(SliceValue('src/deep/a.ts', 'folder'), 'src/deep')
    assert.equal(SliceValue('src/none.ts', 'subsystem'), '')
})

test('passesSlice needs a selected subsystem and layer, and skip leaves one axis out', () =>
{
    Fresh()
    S.FILE_SUBSYSTEMS.set('src/a.ts', 'core')
    S.FILE_LAYERS.set('src/a.ts', 'repo')
    assert.equal(PassesSlice('src/a.ts'), true, 'nothing selected passes')
    S.outliner.subsystems.add('core')
    assert.equal(PassesSlice('src/a.ts'), true)
    assert.equal(PassesSlice('src/other.ts'), false, 'another subsystem fails')
    assert.equal(PassesSlice('src/other.ts', 'subsystem'), true, 'the subsystem axis is skipped')
    S.outliner.layers.add('api')
    assert.equal(PassesSlice('src/a.ts'), false, 'the layer must match too')
    assert.equal(PassesSlice('src/a.ts', 'layer'), true, 'the layer axis is skipped')
})

test('matchesFilters chains the isolation, the tag filter, and the slice', () =>
{
    Fresh()
    S.FILE_SUBSYSTEMS.set('src/a.ts', 'core')
    S.FILE_TAGS.set('src/a.ts', ['core'])
    assert.equal(MatchesFilters('src/a.ts'), true)
    S.tagFilter = 'ui'
    assert.equal(MatchesFilters('src/a.ts'), false)
    S.tagFilter = null
    S.isolatedFiles = new Set(['src/b.ts'])
    assert.equal(MatchesFilters('src/a.ts'), false)
    assert.equal(MatchesFilters('src/b.ts'), true)
})

test('hasFilters and filterCount report what is in force', () =>
{
    Fresh()
    assert.equal(HasFilters(), false)
    assert.equal(FilterCount(), 0)
    S.outliner.subsystems.add('core')
    S.outliner.layers.add('api')
    S.tagFilter = 'data'
    S.isolatedFiles = new Set<string>()
    assert.equal(HasFilters(), true)
    assert.equal(FilterCount(), 4)
})

test('colorFor is steady for one layer; colorForSubsystem maps empty, known, and unknown', () =>
{
    Fresh()
    assert.match(ColorFor('repo'), /^#[0-9a-f]{6}$/)
    assert.equal(ColorFor('repo'), ColorFor('repo'))
    assert.equal(ColorForSubsystem(''), QuietHex)
    S.SUBSYSTEMS = ['core']
    assert.match(ColorForSubsystem('core'), /^#[0-9a-f]{6}$/)
    assert.equal(ColorForSubsystem('nowhere'), UnassignedHex)
    assert.equal(SubsystemLabel(''), 'unassigned')
    assert.equal(SubsystemLabel('core'), 'core')
})

test('fileColor follows the chosen colouring', () =>
{
    Fresh()
    S.FILE_LAYERS.set('src/a.ts', 'repo')
    S.FILE_SUBSYSTEMS.set('src/a.ts', 'core')
    S.FILE_TAGS.set('src/a.ts', ['data'])
    S.SUBSYSTEMS = ['core']

    S.colorBy = 'layer'
    assert.equal(FileColor('src/a.ts'), ColorFor('repo'))

    S.colorBy = 'subsystem'
    assert.equal(FileColor('src/a.ts'), ColorForSubsystem('core'))

    S.colorBy = 'folder'
    assert.equal(FileColor('src/a.ts'), FolderColor('src/a.ts'))

    S.colorBy = 'size'
    assert.match(FileColor('src/a.ts'), /^#[0-9a-f]{6}$/)

    S.colorBy = 'changes'
    assert.equal(FileColor('src/a.ts'), '#2b3440', 'an unchanged file is neutral grey')
    S.FILE_CHANGES.set('src/a.ts', 60)
    assert.match(FileColor('src/a.ts'), /^#[0-9a-f]{6}$/)

    S.colorBy = 'tag'
    assert.equal(FileColor('src/a.ts'), TAG_COLORS.data)
})

test('isFileVisible follows a file eye, then its folders, then the extras toggle', () =>
{
    Fresh()
    S.NODES = [MakeNode('src/deep', ['a.ts', 'hidden.ts']), MakeNode('tests', ['x.test.ts']), MakeNode('', ['README.md'])]
    assert.equal(IsFileVisible('src/deep/a.ts'), true)

    S.hiddenFolders.add('src/deep')
    assert.equal(IsFileVisible('src/deep/a.ts'), false)

    S.outliner.hiddenFiles.add('src/deep/a.ts')
    S.outliner.shownFiles.add('src/deep/a.ts')
    assert.equal(IsFileVisible('src/deep/a.ts'), true, 'the file eye wins over its folder')

    assert.equal(IsFileVisible('tests/x.test.ts'), false, 'an extras folder is hidden while Extras is off')
    S.outliner.shownExtraFolders.add('tests')
    assert.equal(IsFileVisible('tests/x.test.ts'), true, 'its eye brings it back')

    assert.equal(IsFileVisible('README.md'), false, 'a loose file is an extra too')
    S.extrasShown = true
    assert.equal(IsFileVisible('README.md'), true)
})

test('revealFiles clears a hidden file and reports whether it changed', () =>
{
    Fresh()
    S.outliner.hiddenFiles.add('src/a.ts')
    assert.equal(IsFileVisible('src/a.ts'), false)
    assert.equal(RevealFiles(['src/a.ts']), true)
    assert.equal(IsFileVisible('src/a.ts'), true)
    assert.equal(S.outliner.shownFiles.has('src/a.ts'), true)
    assert.equal(RevealFiles(['src/a.ts']), false, 'nothing left to reveal')
})

test('inScene combines visibility with the filters', () =>
{
    Fresh()
    S.NODES = [MakeNode('src', ['a.ts'])]
    assert.equal(InScene('src/a.ts'), true)
    S.isolatedFiles = new Set(['src/other.ts'])
    assert.equal(InScene('src/a.ts'), false, 'filtered out')
    S.isolatedFiles = null
    S.hiddenFolders.add('src')
    assert.equal(InScene('src/a.ts'), false, 'hidden away')
})

test('pathIndex, filePath, and fileIndex name files the same way', () =>
{
    Fresh()
    S.NODES = [MakeNode('src/deep', ['a.ts']), MakeNode('', ['README.md'])]
    assert.equal(FilePath(0, 0), 'src/deep/a.ts')
    assert.equal(FilePath(1, 0), 'README.md', 'a root file has no folder prefix')
    assert.deepEqual(FileIndex('src/deep/a.ts'), [0, 0])
    assert.deepEqual(FileIndex('src/nope.ts'), [-1, -1])
    assert.equal(PathIndex().files.has('src/deep/a.ts'), true)
})

test('nodeMatchesFilters is true when any file in the folder passes', () =>
{
    Fresh()
    S.NODES = [MakeNode('src', ['a.ts', 'b.ts']), MakeNode('other', ['c.ts'])]
    assert.equal(NodeMatchesFilters(0), true, 'no filter keeps every folder')
    S.isolatedFiles = new Set(['src/b.ts'])
    assert.equal(NodeMatchesFilters(0), true)
    assert.equal(NodeMatchesFilters(1), false)
})

test('inSpotLayer keeps a file when no layer is picked, else matches the picked layer', () =>
{
    Fresh()
    S.FILE_LAYERS.set('src/a.ts', 'repo')
    assert.equal(InSpotLayer('src/a.ts'), true)
    S.spotLayer = 'api'
    assert.equal(InSpotLayer('src/a.ts'), false)
    S.spotLayer = 'repo'
    assert.equal(InSpotLayer('src/a.ts'), true)
})

test('isLitRecord keeps a record lit under the trace or the focus set', () =>
{
    Fresh()
    S.NODES = [MakeNode('src', ['a.ts'])]
    const record = { path: 'src/a.ts', node: 0 }
    assert.equal(IsLitRecord(record), true)
    S.trace = { set: new Set(['src/other.ts']) }
    assert.equal(IsLitRecord(record), false, 'the trace holds another file')
    S.trace = null
    S.focusSet = new Set([3])
    assert.equal(IsLitRecord(record), false, 'the focus set holds another node')
    S.focusSet = new Set([0])
    assert.equal(IsLitRecord(record), true)
})

test('historyMark is zero without a timeline', () =>
{
    Fresh()
    assert.equal(HistoryMark('src/a.ts'), 0)
})

test('the multi-selection keeps a file once and takes it back', () =>
{
    Fresh()
    AddExtraFile('src/a.ts')
    AddExtraFile('src/a.ts')
    assert.deepEqual([...Chosen.extras], ['src/a.ts'], 'a file named twice is held once')
    assert.equal(TakeExtraFile('src/a.ts'), true, 'taking a held file reports it was there')
    assert.equal(TakeExtraFile('src/a.ts'), false, 'taking it again reports it was not')
    assert.deepEqual([...Chosen.extras], [])
})
