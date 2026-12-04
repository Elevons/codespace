import { test } from 'node:test'
import assert from 'node:assert/strict'
import { edgePoint, groupPointers, layoutCallouts, pointerTitle, resolveAnchor, type IDrawn } from '../../public/core/pointers.ts'

const drawn = (over: Partial<IDrawn> = {}): IDrawn => ({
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

const naming = (path: string) => path === 'src/a.ts'
    ? [{ name: 'Read', subsystem: 'repo', shown: true }, { name: 'Serve', subsystem: 'server', shown: true }]
    : []

test('On the folder city a pointer lands on the file box, and on nothing when no box is drawn', () =>
{
    assert.deepEqual(resolveAnchor('src/a.ts', drawn({ campus: false, fileBox: () => true })), { kind: 'file', name: 'src/a.ts', key: 'file:src/a.ts' })
    assert.equal(resolveAnchor('src/a.ts', drawn({ campus: false })), null)
})

test('On the campus root a pointer lands on the first operation naming the file, else the tray owning it, else nothing', () =>
{
    assert.equal(resolveAnchor('src/a.ts', drawn({ operationsNaming: naming }))?.key, 'building:Read')
    const trayed = drawn({ subsystemOf: () => 'server', hasTray: (name) => name === 'server' })
    assert.equal(resolveAnchor('src/b.ts', trayed)?.key, 'tray:server')
    assert.equal(resolveAnchor('src/b.ts', drawn({ subsystemOf: () => 'server' })), null, 'no tray drawn')
    assert.equal(resolveAnchor('src/b.ts', drawn()), null)
    assert.equal(resolveAnchor('src/b.ts', drawn({ ...trayed, shown: () => false })), null, 'a file the filters hide has no tray to point at')
})

test('With a subsystem open its own operations come first; a ghosted operation points at nothing', () =>
{
    assert.equal(resolveAnchor('src/a.ts', drawn({ operationsNaming: naming, subsystem: 'server' }))?.key, 'building:Serve')
    const ghosted = (path: string) => naming(path).map((one) => ({ ...one, shown: false }))
    assert.equal(resolveAnchor('src/a.ts', drawn({ operationsNaming: ghosted, subsystemOf: () => 'repo', hasTray: () => true })), null)
    const one = (path: string) => naming(path).map((op) => ({ ...op, shown: op.name === 'Serve' }))
    assert.equal(resolveAnchor('src/a.ts', drawn({ operationsNaming: one }))?.key, 'building:Serve')
})

test('With an operation open the file box wins, then the folded folder header, then a building', () =>
{
    const open = { operation: 'Read', operationsNaming: naming }
    assert.equal(resolveAnchor('src/a.ts', drawn({ ...open, fileBox: () => true, headerOf: () => 'src' }))?.key, 'file:src/a.ts')
    assert.deepEqual(resolveAnchor('src/a.ts', drawn({ ...open, headerOf: () => 'src' })), { kind: 'header', name: 'src', key: 'header:src' })
    // Its own building has sunk into the projection, so the next operation naming the file is the one pointed at.
    assert.equal(resolveAnchor('src/a.ts', drawn(open))?.key, 'building:Serve')
    assert.equal(resolveAnchor('src/z.ts', drawn({ ...open, subsystemOf: () => 'repo', hasTray: () => true }))?.key, 'tray:repo')
})

test('Pointers are the cursor and the two latest other places, and files on one anchor share a pointer', () =>
{
    const anchorOf = (path: string) => path === 'x' ? null : { kind: 'building' as const, name: path[0], key: 'building:' + path[0] }
    const recent = [
        { path: 'a1', weight: 1, kind: 'read' },
        { path: 'x', weight: 0.9, kind: 'read' },
        { path: 'b1', weight: 0.8, kind: 'edit' },
        { path: 'a2', weight: 0.7, kind: 'read' },
        { path: 'c1', weight: 0.6, kind: 'read' },
        { path: 'd1', weight: 0.5, kind: 'read' },
        { path: 'e1', weight: 0, kind: 'read' },
    ]
    const groups = groupPointers(recent, 'a1', anchorOf)
    assert.deepEqual(groups.map((group) => group.anchor.name), ['a', 'b', 'c'])
    assert.deepEqual(groups[0]!.files, ['a1', 'a2'])
    assert.equal(groups[0]!.cursor, true)
    assert.equal(groups[0]!.weight, 1)
    assert.equal(groups[1]!.weight, 0.8)
    assert.equal(groups[1]!.cursor, false)
    assert.equal(groupPointers([], null, anchorOf).length, 0)
})

test('A pointer says who, what it is doing to which file, and the building or tray it stands on', () =>
{
    const group = { anchor: { kind: 'building' as const, name: 'Read a repository', key: 'k' }, files: ['src/repo/read/Repo.ts'], kind: 'read', weight: 1, cursor: true }
    assert.deepEqual(pointerTitle('claude-code', group, 'reading'), { who: 'claude-code', what: 'reading Repo.ts', where: 'Read a repository' })
    assert.deepEqual(pointerTitle('chat', { ...group, files: ['a.ts', 'b.ts'], kind: 'edit', anchor: { kind: 'file', name: 'a.ts', key: 'f' } }, 'editing'), { who: 'chat', what: 'editing 2 files', where: '' })
})

const safe = { left: 0, top: 50, right: 1000, bottom: 600 }

test('A callout is seated beside its anchor, kept inside the safe area, and clear of the callouts before it', () =>
{
    const [near, same, corner] = layoutCallouts([
        { id: 'a', x: 500, y: 300, behind: false, w: 200, h: 40 },
        { id: 'b', x: 500, y: 300, behind: false, w: 200, h: 40 },
        { id: 'c', x: 990, y: 590, behind: false, w: 200, h: 40 },
    ], safe)
    assert.equal(near!.onScreen, true)
    assert.equal(near!.edge, null)
    const box = (place: { x: number; y: number }) => ({ left: place.x, top: place.y, right: place.x + 200, bottom: place.y + 40 })
    const a = box(near!), b = box(same!)
    assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, 'the two do not overlap')
    const c = box(corner!)
    assert.ok(c.left >= safe.left && c.right <= safe.right && c.top >= safe.top && c.bottom <= safe.bottom, 'clamped on screen')
})

test('An anchor off the screen, or behind the camera, gets an arrow at the edge towards it and no leader', () =>
{
    const [right, behind] = layoutCallouts([
        { id: 'r', x: 2000, y: 325, behind: false, w: 100, h: 30 },
        { id: 'b', x: 500, y: 100, behind: true, w: 100, h: 30 },
    ], safe)
    assert.equal(right!.onScreen, false)
    assert.ok(Math.abs(right!.edge!.x - safe.right) < 0.01)
    assert.ok(Math.abs(right!.edge!.angle) < 1, 'points right')
    assert.ok(right!.x + 100 <= safe.right)
    assert.equal(behind!.onScreen, false)
    assert.ok(behind!.edge!.y > 325, 'a point behind and above the middle is towards the bottom')
    const edge = edgePoint(-500, 325, false, safe)
    assert.ok(Math.abs(edge.x - safe.left) < 0.01 && Math.abs(Math.abs(edge.angle) - 180) < 1)
})

test('A folder points at its tile on the city, its header on an open projection, else the tray of the subsystem owning it', () =>
{
    assert.deepEqual(resolveAnchor('src/server/', drawn({ campus: false, folderBox: (folder) => folder === 'src/server' })), { kind: 'folder', name: 'src/server', key: 'folder:src/server' })
    assert.equal(resolveAnchor('src/server/', drawn({ campus: false })), null)
    const open = { operation: 'Read', headerOfFolder: (folder: string) => folder === 'src/server' ? 'src/server' : null }
    assert.deepEqual(resolveAnchor('src/server/', drawn(open)), { kind: 'header', name: 'src/server', key: 'header:src/server' })
    const trayed = { subsystemOf: (path: string) => path.startsWith('src/server') ? 'server' : null, hasTray: () => true }
    assert.equal(resolveAnchor('src/server/', drawn({ ...open, ...trayed, headerOfFolder: () => null }))?.key, 'tray:server', 'no header drawn for it')
    assert.equal(resolveAnchor('src/server/', drawn(trayed))?.key, 'tray:server')
    assert.equal(resolveAnchor('src/', drawn(trayed)), null, 'a folder above the subsystems owns no tray')
    assert.equal(resolveAnchor('src/server/', drawn({ subsystemOf: () => 'server' })), null, 'no tray drawn')
})

test('A folder pointer says the folder, not its last segment alone', () =>
{
    const group = { anchor: { kind: 'tray' as const, name: 'server', key: 'tray:server' }, files: ['src/server/'], kind: 'search', weight: 1, cursor: true }
    assert.deepEqual(pointerTitle('chat', group, 'searching'), { who: 'chat', what: 'searching src/server/', where: 'server' })
})
