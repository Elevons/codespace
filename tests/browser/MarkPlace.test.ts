import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ArcPoints, Ellipsis, LinkSlots, PlaceMarks, StackGap } from '../../public/core/markplace.ts'
import type { IMark } from '../../public/data/marks.ts'

const Mark = (id: string, at: IMark['at']): IMark => ({ id, shape: 'box', means: id, at })

const NoFiles = new Map<string, { x: number, y: number, z: number }>()

test('marks on one step stack upward and never share a place', () =>
{
    const placed = PlaceMarks([Mark('a', { step: 0 }), Mark('b', { step: 0 }), Mark('c', { step: 1 })],
        [{ x: 0, y: 1, z: 0 }, { x: 5, y: 1, z: 0 }], NoFiles, new Map(), { x: 0, y: 0, z: 9 })
    assert.ok(Math.abs(placed.get('b')!.y - placed.get('a')!.y - StackGap) < 1e-9)
    assert.equal(placed.get('c')!.x, 5)
    assert.equal(placed.get('a')!.x, 0)
})

test('unmapped datum marks form a centred row in first-appearance order', () =>
{
    const marks = [Mark('a', { datum: 'Y' }), Mark('b', { datum: 'X' }), Mark('c', { datum: 'Y' })]
    const placed = PlaceMarks(marks, [], NoFiles, new Map(), { x: 10, y: 0, z: 4 })
    assert.ok(placed.get('a')!.x < placed.get('b')!.x)
    assert.equal(placed.get('a')!.x, placed.get('c')!.x)
    assert.equal((placed.get('a')!.x + placed.get('b')!.x) / 2, 10)
    assert.ok(placed.get('c')!.y > placed.get('a')!.y)
})

test('a datum the map draws gets its mark on top of it', () =>
{
    const placed = PlaceMarks([Mark('a', { datum: 'X' })], [], NoFiles, new Map([['X', { x: 2, y: 0.4, z: 3 }]]), { x: 0, y: 0, z: 0 })
    assert.equal(placed.get('a')!.x, 2)
    assert.equal(placed.get('a')!.z, 3)
})

test('a mark on a file sits on the file, and two there stack', () =>
{
    const placed = PlaceMarks([Mark('a', { file: 'src/a.ts' }), Mark('b', { file: 'src/a.ts' }), Mark('c', { file: 'src/b.ts' })],
        [], new Map([['src/a.ts', { x: 3, y: 2, z: 4 }], ['src/b.ts', { x: 8, y: 2, z: 4 }]]), new Map(), { x: 0, y: 0, z: 0 })
    assert.equal(placed.get('a')!.x, 3)
    assert.equal(placed.get('a')!.z, 4)
    assert.ok(placed.get('b')!.y > placed.get('a')!.y)
    assert.equal(placed.get('c')!.x, 8)
})

test('a step with no spot falls back to the row', () =>
{
    const placed = PlaceMarks([Mark('a', { step: 4 })], [], NoFiles, new Map(), { x: 1, y: 0, z: 2 })
    assert.equal(placed.get('a')!.x, 1)
    assert.equal(placed.get('a')!.z, 2)
})

test('links between the same pair take different sides, in either direction', () =>
{
    const slots = LinkSlots([{ from: 'a', to: 'b', means: '' }, { from: 'b', to: 'a', means: '' }, { from: 'a', to: 'b', means: '' }])
    const A = { x: 0, y: 0, z: 0 }, B = { x: 4, y: 0, z: 0 }
    const middles = [ArcPoints(A, B, slots[0], 1, 8), ArcPoints(B, A, slots[1], 1, 8), ArcPoints(A, B, slots[2], 1, 8)].map((arc) => arc[4].z)
    assert.equal(new Set(middles.map((z) => z.toFixed(6))).size, 3)
    const one = ArcPoints(A, B, slots[0], 1, 8)
    assert.equal(one[0].x, 0)
    assert.equal(one[8].x, 4)
    assert.ok(one[4].y > 1)
})

test('ellipsis cuts long text and leaves short text', () =>
{
    assert.equal(Ellipsis('short'), 'short')
    const cut = Ellipsis('x'.repeat(100))
    assert.equal(cut.length, 60)
    assert.ok(cut.endsWith('…'))
})
