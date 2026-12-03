import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeCircuit, usingFiles } from '../../public/codespace/circuit.ts'

const straight = (line: { x: number; z: number }[]) => line.every((p, i) => i === 0 || Math.abs(p.x - line[i - 1].x) < 1e-6 || Math.abs(p.z - line[i - 1].z) < 1e-6)
const onLine = (lines: { x: number; z: number }[][], point: { x: number; z: number }) =>
    lines.some((line) => line.some((p, i) =>
    {
        if (i === 0) return false
        const q = line[i - 1], e = 1e-6
        return point.x >= Math.min(p.x, q.x) - e && point.x <= Math.max(p.x, q.x) + e && point.z >= Math.min(p.z, q.z) - e && point.z <= Math.max(p.z, q.z) + e
            && Math.abs((p.x - q.x) * (point.z - q.z) - (p.z - q.z) * (point.x - q.x)) < e
    }))

test('no targets draws nothing', () =>
{
    assert.deepEqual(routeCircuit({ port: { x: 0, z: 0 }, targets: [] }), { lines: [], pads: [] })
})

test('every target is reached and branches are axis aligned', () =>
{
    const targets = [{ x: -3, z: 2 }, { x: 4, z: 2 }, { x: 1, z: 5 }, { x: 0, z: 8 }]
    const circuit = routeCircuit({ port: { x: 1, z: 0 }, targets })
    for (const target of targets) assert.ok(onLine(circuit.lines, target), 'reaches ' + JSON.stringify(target))
    for (const line of circuit.lines.slice(1)) assert.ok(straight(line))
    assert.ok(circuit.pads.some((p) => p.x === 1 && p.z === 0))
    for (const target of targets) assert.ok(circuit.pads.some((p) => Math.abs(p.x - target.x) < 1e-6 && Math.abs(p.z - target.z) < 1e-6))
})

test('a single far target takes a 45 degree corner on the trunk', () =>
{
    const circuit = routeCircuit({ port: { x: 0, z: 0 }, targets: [{ x: 5, z: 6 }] })
    assert.equal(circuit.lines.length, 1)
    assert.ok(onLine(circuit.lines, { x: 5, z: 6 }))
    const [a, b] = [circuit.lines[0][1], circuit.lines[0][2]]
    assert.ok(Math.abs(Math.abs(b.x - a.x) - Math.abs(b.z - a.z)) < 1e-6)
})

test('lanes offset the trunk', () =>
{
    const one = routeCircuit({ port: { x: 0, z: 0 }, targets: [{ x: 0, z: 3 }], lane: 0 })
    const two = routeCircuit({ port: { x: 0, z: 0 }, targets: [{ x: 0, z: 3 }], lane: 2 })
    assert.notEqual(one.lines[0][1].x, two.lines[0][1].x)
})

test('usingFiles keeps data files and their importers within the candidates', () =>
{
    const edges: [string, string][] = [['b.ts', 'a.ts'], ['c.ts', 'z.ts']]
    assert.deepEqual(usingFiles(['a.ts'], ['a.ts', 'b.ts', 'c.ts', 'd.ts'], edges), ['a.ts', 'b.ts'])
})
