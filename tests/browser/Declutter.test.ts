import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ClaimBoxes, StableClaimer, type ICandidate, type IScreenBox } from '../../public/core/declutter.ts'

const At = (key: string, x: number, extra: Partial<ICandidate> = {}): ICandidate =>
    ({ key, box: { left: x, right: x + 10, top: 0, bottom: 10 }, tier: 3, shown: false, depth: 0.5, ...extra })

test('claimBoxes keeps the better tier when two boxes overlap', () =>
{
    const kept = ClaimBoxes([At('far', 0, { depth: 0.1 }), At('step', 5, { tier: 1, depth: 0.9 })], [])
    assert.deepEqual([...kept], ['step'])
})

test('claimBoxes prefers a label shown last frame, then the nearer one', () =>
{
    assert.deepEqual([...ClaimBoxes([At('near', 0, { depth: 0.1 }), At('was', 5, { shown: true })], [])], ['was'])
    assert.deepEqual([...ClaimBoxes([At('far', 0, { depth: 0.9 }), At('near', 5, { depth: 0.1 })], [])], ['near'])
})

test('claimBoxes leaves out a box that overlaps one already taken, and keeps clear ones', () =>
{
    const kept = ClaimBoxes([At('a', 0), At('b', 50)], [{ left: 8, right: 20, top: 0, bottom: 10 }])
    assert.deepEqual([...kept], ['b'])
})

test('stableClaimer reuses its answer while boxes stay put and recomputes when they move', () =>
{
    const Claim = StableClaimer()
    const Box = (left: number): IScreenBox => ({ left, right: left + 10, top: 0, bottom: 10 })
    const first = Claim([At('a', 0, { box: Box(0) }), At('b', 1, { box: Box(5) })], [])
    assert.deepEqual([...first], ['a'])
    assert.equal(Claim([At('a', 0, { box: Box(0.4) }), At('b', 1, { box: Box(5) })], []), first)
    const moved = Claim([At('a', 0, { box: Box(0) }), At('b', 1, { box: Box(50) })], [])
    assert.notEqual(moved, first)
    assert.deepEqual([...moved].sort(), ['a', 'b'])
})
