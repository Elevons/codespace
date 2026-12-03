import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimBoxes, stableClaimer, type ICandidate } from '../../public/core/declutter.ts'

const at = (key: string, x: number, extra: Partial<ICandidate> = {}): ICandidate =>
    ({ key, box: { left: x, right: x + 10, top: 0, bottom: 10 }, tier: 3, shown: false, depth: 0.5, ...extra })

test('claimBoxes keeps the better tier when two boxes overlap', () =>
{
    const kept = claimBoxes([at('far', 0, { depth: 0.1 }), at('step', 5, { tier: 1, depth: 0.9 })], [])
    assert.deepEqual([...kept], ['step'])
})

test('claimBoxes prefers a label shown last frame, then the nearer one', () =>
{
    assert.deepEqual([...claimBoxes([at('near', 0, { depth: 0.1 }), at('was', 5, { shown: true })], [])], ['was'])
    assert.deepEqual([...claimBoxes([at('far', 0, { depth: 0.9 }), at('near', 5, { depth: 0.1 })], [])], ['near'])
})

test('claimBoxes leaves out a box that overlaps one already taken, and keeps clear ones', () =>
{
    const kept = claimBoxes([at('a', 0), at('b', 50)], [{ left: 8, right: 20, top: 0, bottom: 10 }])
    assert.deepEqual([...kept], ['b'])
})

test('stableClaimer reuses its answer while boxes stay put and recomputes when they move', () =>
{
    const claim = stableClaimer()
    const box = (left: number) => ({ left, right: left + 10, top: 0, bottom: 10 })
    const first = claim([at('a', 0, { box: box(0) }), at('b', 1, { box: box(5) })], [])
    assert.deepEqual([...first], ['a'])
    assert.equal(claim([at('a', 0, { box: box(0.4) }), at('b', 1, { box: box(5) })], []), first)
    const moved = claim([at('a', 0, { box: box(0) }), at('b', 1, { box: box(50) })], [])
    assert.notEqual(moved, first)
    assert.deepEqual([...moved].sort(), ['a', 'b'])
})
