import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EdgePoint, GroupPointers, LayoutCallouts, PointerTitle, ResolveAnchor, type IAnchor, type IDrawn } from '../../public/core/pointers.ts'

interface INaming { name: string; subsystem: string; shown: boolean }

const MakeDrawn = (over: Partial<IDrawn> = {}): IDrawn => ({
    campus: true,
    operation: null,
    subsystem: null,
    fileBox: () => false,
    headerOf: () => null,
    folderBox: () => false,
    headerOfFolder: () => null,
    operationsNaming: () => [],
    hasTray: () => false,
    subsystemOf: () => null,
    shown: () => true,
    ...over,
})

const NamingOperations = (path: string): INaming[] => path === 'src/a.ts'
    ? [{ name: 'Read', subsystem: 'repo', shown: true }, { name: 'Serve', subsystem: 'server', shown: true }]
    : []

test('On the folder city a pointer lands on the file box, and on nothing when no box is drawn', () =>
{
    assert.deepEqual(ResolveAnchor('src/a.ts', MakeDrawn({ campus: false, fileBox: () => true })), { kind: 'file', name: 'src/a.ts', key: 'file:src/a.ts' })
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn({ campus: false })), null)
})

test('On the campus root a pointer lands on the first operation naming the file, else the tray owning it, else nothing', () =>
{
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn({ operationsNaming: NamingOperations }))?.key, 'building:Read')
    const trayed = MakeDrawn({ subsystemOf: () => 'server', hasTray: (name) => name === 'server' })
    assert.equal(ResolveAnchor('src/b.ts', trayed)?.key, 'tray:server')
    assert.equal(ResolveAnchor('src/b.ts', MakeDrawn({ subsystemOf: () => 'server' })), null, 'no tray drawn')
    assert.equal(ResolveAnchor('src/b.ts', MakeDrawn()), null)
    assert.equal(ResolveAnchor('src/b.ts', MakeDrawn({ ...trayed, shown: () => false })), null, 'a file the filters hide has no tray to point at')
})

test('With a subsystem open its own operations come first; a ghosted operation points at nothing', () =>
{
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn({ operationsNaming: NamingOperations, subsystem: 'server' }))?.key, 'building:Serve')
    const ghosted = (path: string): INaming[] => NamingOperations(path).map((operation) => ({ ...operation, shown: false }))
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn({ operationsNaming: ghosted, subsystemOf: () => 'repo', hasTray: () => true })), null)
    const serveOnly = (path: string): INaming[] => NamingOperations(path).map((operation) => ({ ...operation, shown: operation.name === 'Serve' }))
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn({ operationsNaming: serveOnly }))?.key, 'building:Serve')
})

test('With an operation open the file box wins, then the folded folder header, then a building', () =>
{
    const openOperation = { operation: 'Read', operationsNaming: NamingOperations }
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn({ ...openOperation, fileBox: () => true, headerOf: () => 'src' }))?.key, 'file:src/a.ts')
    assert.deepEqual(ResolveAnchor('src/a.ts', MakeDrawn({ ...openOperation, headerOf: () => 'src' })), { kind: 'header', name: 'src', key: 'header:src' })
    // Its own building has sunk into the projection, so the next operation naming the file is the one pointed at.
    assert.equal(ResolveAnchor('src/a.ts', MakeDrawn(openOperation))?.key, 'building:Serve')
    assert.equal(ResolveAnchor('src/z.ts', MakeDrawn({ ...openOperation, subsystemOf: () => 'repo', hasTray: () => true }))?.key, 'tray:repo')
})

test('Pointers are the cursor and the two latest other places, and files on one anchor share a pointer', () =>
{
    const AnchorOf = (path: string): IAnchor | null => path === 'x' ? null : { kind: 'building' as const, name: path[0], key: 'building:' + path[0] }
    const recent = [
        { path: 'a1', weight: 1, kind: 'read' },
        { path: 'x', weight: 0.9, kind: 'read' },
        { path: 'b1', weight: 0.8, kind: 'edit' },
        { path: 'a2', weight: 0.7, kind: 'read' },
        { path: 'c1', weight: 0.6, kind: 'read' },
        { path: 'd1', weight: 0.5, kind: 'read' },
        { path: 'e1', weight: 0, kind: 'read' },
    ]
    const groups = GroupPointers(recent, 'a1', AnchorOf)
    assert.deepEqual(groups.map((group) => group.anchor.name), ['a', 'b', 'c'])
    assert.deepEqual(groups[0]!.files, ['a1', 'a2'])
    assert.equal(groups[0]!.cursor, true)
    assert.equal(groups[0]!.weight, 1)
    assert.equal(groups[1]!.weight, 0.8)
    assert.equal(groups[1]!.cursor, false)
    assert.equal(GroupPointers([], null, AnchorOf).length, 0)
})

test('A pointer says who, what it is doing to which file, and the building or tray it stands on', () =>
{
    const group = { anchor: { kind: 'building' as const, name: 'Read a repository', key: 'k' }, files: ['src/repo/read/Repo.ts'], kind: 'read', weight: 1, cursor: true }
    assert.deepEqual(PointerTitle('claude-code', group, 'reading'), { who: 'claude-code', what: 'reading Repo.ts', where: 'Read a repository' })
    assert.deepEqual(PointerTitle('codex', { ...group, files: ['a.ts', 'b.ts'], kind: 'edit', anchor: { kind: 'file', name: 'a.ts', key: 'f' } }, 'editing'), { who: 'codex', what: 'editing 2 files', where: '' })
})

const safeArea = { left: 0, top: 50, right: 1000, bottom: 600 }

test('A callout is seated beside its anchor, kept inside the safe area, and clear of the callouts before it', () =>
{
    const [nearPlace, samePlace, cornerPlace] = LayoutCallouts([
        { id: 'a', x: 500, y: 300, behind: false, w: 200, h: 40 },
        { id: 'b', x: 500, y: 300, behind: false, w: 200, h: 40 },
        { id: 'c', x: 990, y: 590, behind: false, w: 200, h: 40 },
    ], safeArea)
    assert.equal(nearPlace!.onScreen, true)
    assert.equal(nearPlace!.edge, null)
    const BoxOf = (place: { x: number; y: number }): { left: number; top: number; right: number; bottom: number } => ({ left: place.x, top: place.y, right: place.x + 200, bottom: place.y + 40 })
    const nearBox = BoxOf(nearPlace!)
    const sameBox = BoxOf(samePlace!)
    assert.ok(nearBox.right <= sameBox.left || sameBox.right <= nearBox.left || nearBox.bottom <= sameBox.top || sameBox.bottom <= nearBox.top, 'the two do not overlap')
    const cornerBox = BoxOf(cornerPlace!)
    assert.ok(cornerBox.left >= safeArea.left && cornerBox.right <= safeArea.right && cornerBox.top >= safeArea.top && cornerBox.bottom <= safeArea.bottom, 'clamped on screen')
})

test('An anchor off the screen, or behind the camera, gets an arrow at the edge towards it and no leader', () =>
{
    const [rightPlace, behindPlace] = LayoutCallouts([
        { id: 'r', x: 2000, y: 325, behind: false, w: 100, h: 30 },
        { id: 'b', x: 500, y: 100, behind: true, w: 100, h: 30 },
    ], safeArea)
    assert.equal(rightPlace!.onScreen, false)
    assert.ok(Math.abs(rightPlace!.edge!.x - safeArea.right) < 0.01)
    assert.ok(Math.abs(rightPlace!.edge!.angle) < 1, 'points right')
    assert.ok(rightPlace!.x + 100 <= safeArea.right)
    assert.equal(behindPlace!.onScreen, false)
    assert.ok(behindPlace!.edge!.y > 325, 'a point behind and above the middle is towards the bottom')
    const edgeResult = EdgePoint(-500, 325, false, safeArea)
    assert.ok(Math.abs(edgeResult.x - safeArea.left) < 0.01 && Math.abs(Math.abs(edgeResult.angle) - 180) < 1)
})

test('A folder points at its tile on the city, its header on an open projection, else the tray of the subsystem owning it', () =>
{
    assert.deepEqual(ResolveAnchor('src/server/', MakeDrawn({ campus: false, folderBox: (folder) => folder === 'src/server' })), { kind: 'folder', name: 'src/server', key: 'folder:src/server' })
    assert.equal(ResolveAnchor('src/server/', MakeDrawn({ campus: false })), null)
    const openOperation = { operation: 'Read', headerOfFolder: (folder: string) => folder === 'src/server' ? 'src/server' : null }
    assert.deepEqual(ResolveAnchor('src/server/', MakeDrawn(openOperation)), { kind: 'header', name: 'src/server', key: 'header:src/server' })
    const trayed = { subsystemOf: (path: string) => path.startsWith('src/server') ? 'server' : null, hasTray: () => true }
    assert.equal(ResolveAnchor('src/server/', MakeDrawn({ ...openOperation, ...trayed, headerOfFolder: () => null }))?.key, 'tray:server', 'no header drawn for it')
    assert.equal(ResolveAnchor('src/server/', MakeDrawn(trayed))?.key, 'tray:server')
    assert.equal(ResolveAnchor('src/', MakeDrawn(trayed)), null, 'a folder above the subsystems owns no tray')
    assert.equal(ResolveAnchor('src/server/', MakeDrawn({ subsystemOf: () => 'server' })), null, 'no tray drawn')
})

test('A folder pointer says the folder, not its last segment alone', () =>
{
    const group = { anchor: { kind: 'tray' as const, name: 'server', key: 'tray:server' }, files: ['src/server/'], kind: 'search', weight: 1, cursor: true }
    assert.deepEqual(PointerTitle('codex', group, 'searching'), { who: 'codex', what: 'searching src/server/', where: 'server' })
})
