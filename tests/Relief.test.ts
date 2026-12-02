import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ReliefBoundsOf, ReliefContourColor, ReliefContours, ReliefField, ReliefHeightAt, ReliefLayout, ReliefLensOf, ReliefLevels, ReliefShade } from '../public/relief.ts'

const concepts = [
    { name: 'a', system: 'one', files: ['x.ts', 'y.ts'] },
    { name: 'c', system: 'two', files: ['q.ts'] },
    { name: 'b', system: 'one', files: ['y.ts', 'z.ts'] },
]
const seed = new Map([['a', { x: 0, z: 0 }], ['c', { x: 7, z: 3 }], ['b', { x: 14, z: 0 }]])

test('ReliefLayout gives the same answer twice', () =>
{
    const first = ReliefLayout(concepts, [], seed)
    const second = ReliefLayout(concepts, [], seed)
    assert.deepEqual([...first], [...second])
})

test('ReliefLayout brings concepts that share files closer than unrelated ones', () =>
{
    const spots = ReliefLayout(concepts, [], seed)
    const dist = (p: string, q: string): number => Math.hypot(spots.get(p)!.x - spots.get(q)!.x, spots.get(p)!.z - spots.get(q)!.z)
    assert.ok(dist('a', 'b') < dist('a', 'c'), `${dist('a', 'b')} vs ${dist('a', 'c')}`)
})

test('ReliefLayout keeps every pair of concepts apart, linked or not', () =>
{
    const apart = [{ name: 'p', system: '', files: [] }, { name: 'q', system: '', files: [] }, { name: 'r', system: '', files: [] }]
    const line = new Map([['p', { x: -20, z: 0 }], ['q', { x: 0, z: 0 }], ['r', { x: 20, z: 0 }]])
    const spots = ReliefLayout(apart, [{ from: 'p', to: 'r' }], line)
    const dist = (a: string, b: string): number => Math.hypot(spots.get(a)!.x - spots.get(b)!.x, spots.get(a)!.z - spots.get(b)!.z)
    for (const [a, b] of [['p', 'q'], ['p', 'r'], ['q', 'r']]) assert.ok(dist(a, b) > 4, `${a}${b} ${dist(a, b)}`)
})

test('ReliefField peaks at a point and is normalised', () =>
{
    const bounds = ReliefBoundsOf([{ x: 0, z: 0 }], 20)
    const field = ReliefField([{ x: 0, z: 0, weight: 5 }], bounds, 40)
    assert.ok(Math.abs(ReliefHeightAt(field, 0, 0) - 1) < 1e-3)
    assert.ok(ReliefHeightAt(field, 0, 0) > ReliefHeightAt(field, 6, 0))
    assert.ok(ReliefHeightAt(field, 6, 0) > ReliefHeightAt(field, 14, 3))
    assert.ok(Math.max(...field.heights) <= 1)
})

test('a bigger weight makes a taller hill than a smaller one', () =>
{
    const bounds = ReliefBoundsOf([{ x: -15, z: 0 }, { x: 15, z: 0 }], 15)
    const field = ReliefField([{ x: -15, z: 0, weight: 9 }, { x: 15, z: 0, weight: 3 }], bounds, 60)
    assert.ok(ReliefHeightAt(field, -15, 0) > ReliefHeightAt(field, 15, 0) * 2)
})

test('the contours of a single bump are closed rings', () =>
{
    const bounds = ReliefBoundsOf([{ x: 0, z: 0 }], 20)
    const field = ReliefField([{ x: 0, z: 0, weight: 1 }], bounds, 48)
    for (const contour of ReliefContours(field, [0.2, 0.5, 0.8]))
    {
        assert.ok(contour.segments.length > 8)
        const ends = new Map<string, number>()
        for (const [a, b] of contour.segments)
        {
            for (const p of [a, b])
            {
                const key = p.x.toFixed(6) + ',' + p.z.toFixed(6)
                ends.set(key, (ends.get(key) ?? 0) + 1)
            }
        }
        for (const count of ends.values()) assert.equal(count, 2)
    }
})

test('the contour levels climb and stay inside 0..1', () =>
{
    const levels = ReliefLevels(12)
    assert.equal(levels.length, 12)
    assert.ok(levels.every((level, i) => level > 0 && level < 1 && (i === 0 || level > levels[i - 1])))
})

test('ReliefShade lights the slope that faces the light more than the one facing away', () =>
{
    const bounds = ReliefBoundsOf([{ x: 0, z: 0 }], 20)
    const field = ReliefField([{ x: 0, z: 0, weight: 1 }], bounds, 40)
    const shade = ReliefShade(field, 10)
    const size = field.cells + 1
    const row = Math.floor(size / 2)
    const lit = shade[row * size + Math.floor(size * 0.35)]
    const dark = shade[row * size + Math.floor(size * 0.65)]
    assert.ok(lit > dark)
})

test('the lenses colour the contours without changing shape: heat warms churn and mismatch', () =>
{
    assert.equal(ReliefLensOf('churn'), 'churn')
    assert.equal(ReliefLensOf('nonsense'), 'density')
    const cold = ReliefContourColor('churn', 0.5, 0), hot = ReliefContourColor('churn', 0.5, 1)
    assert.ok(hot[0] > cold[0] && hot[3] > cold[3])
    const calm = ReliefContourColor('mismatch', 0.5, 0), drift = ReliefContourColor('mismatch', 0.5, 1)
    assert.ok(drift[0] > calm[0] && drift[1] < 0.5)
    const low = ReliefContourColor('density', 0.1, 0), high = ReliefContourColor('density', 0.9, 0)
    assert.ok(high[0] > low[0] && high[2] < low[2])
})

test('two unrelated groups settle into separate hills with a valley between them', () =>
{
    const group = (prefix: string, system: string) => ['1', '2', '3'].map((n) => ({ name: prefix + n, system, files: [`${prefix}/shared.ts`, `${prefix}/${n}.ts`] }))
    const all = [...group('a', 'one'), ...group('b', 'two')]
    const grid = new Map(all.map((c, i) => [c.name, { x: (i % 3) * 7, z: Math.floor(i / 3) * 7 }]))
    const spots = ReliefLayout(all, [], grid)
    const points = all.map((c) => ({ x: spots.get(c.name)!.x, z: spots.get(c.name)!.z, weight: 6, sigma: 3 }))
    const field = ReliefField(points, ReliefBoundsOf(points, 12), 64)
    const centre = (prefix: string) =>
    {
        const mine = points.filter((_, i) => all[i].name.startsWith(prefix))
        return { x: mine.reduce((s, p) => s + p.x, 0) / mine.length, z: mine.reduce((s, p) => s + p.z, 0) / mine.length }
    }
    const a = centre('a'), b = centre('b')
    const middle = ReliefHeightAt(field, (a.x + b.x) / 2, (a.z + b.z) / 2)
    const peak = Math.min(...points.map((p) => ReliefHeightAt(field, p.x, p.z)))
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 20)
    assert.ok(middle < peak * 0.3, `${middle} vs ${peak}`)
})
