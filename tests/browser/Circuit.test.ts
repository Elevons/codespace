import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RouteCircuit, UsingFiles } from '../../public/codespace/circuit.ts'

const Straight = (line: { x: number; z: number }[]): boolean =>
    line.every((point, index) => index === 0 || Math.abs(point.x - line[index - 1].x) < 1e-6 || Math.abs(point.z - line[index - 1].z) < 1e-6)

const Holds = (line: { x: number; z: number }[], point: { x: number; z: number }): boolean =>
    line.some((end, index) =>
    {
        if (index === 0)
        {
            return false
        }
        const start = line[index - 1]
        const epsilon = 1e-6
        return point.x >= Math.min(end.x, start.x) - epsilon && point.x <= Math.max(end.x, start.x) + epsilon
            && point.z >= Math.min(end.z, start.z) - epsilon && point.z <= Math.max(end.z, start.z) + epsilon
            && Math.abs((end.x - start.x) * (point.z - start.z) - (end.z - start.z) * (point.x - start.x)) < epsilon
    })

const OnLine = (lines: { x: number; z: number }[][], point: { x: number; z: number }): boolean =>
    lines.some((line) => Holds(line, point))

test('no targets draws nothing', () =>
{
    assert.deepEqual(RouteCircuit({ port: { x: 0, z: 0 }, targets: [] }), { lines: [], pads: [] })
})

test('every target is reached and branches are axis aligned', () =>
{
    const targets = [{ x: -3, z: 2 }, { x: 4, z: 2 }, { x: 1, z: 5 }, { x: 0, z: 8 }]
    const circuit = RouteCircuit({ port: { x: 1, z: 0 }, targets })
    for (const target of targets)
    {
        assert.ok(OnLine(circuit.lines, target), 'reaches ' + JSON.stringify(target))
    }
    for (const line of circuit.lines.slice(1))
    {
        assert.ok(Straight(line))
    }
    assert.ok(circuit.pads.some((pad) => pad.x === 1 && pad.z === 0))
    for (const target of targets)
    {
        assert.ok(circuit.pads.some((pad) => Math.abs(pad.x - target.x) < 1e-6 && Math.abs(pad.z - target.z) < 1e-6))
    }
})

test('a single far target takes a 45 degree corner on the trunk', () =>
{
    const circuit = RouteCircuit({ port: { x: 0, z: 0 }, targets: [{ x: 5, z: 6 }] })
    assert.equal(circuit.lines.length, 1)
    assert.ok(OnLine(circuit.lines, { x: 5, z: 6 }))
    const [first, second] = [circuit.lines[0][1], circuit.lines[0][2]]
    assert.ok(Math.abs(Math.abs(second.x - first.x) - Math.abs(second.z - first.z)) < 1e-6)
})

test('lanes offset the trunk', () =>
{
    const one = RouteCircuit({ port: { x: 0, z: 0 }, targets: [{ x: 0, z: 3 }], lane: 0 })
    const two = RouteCircuit({ port: { x: 0, z: 0 }, targets: [{ x: 0, z: 3 }], lane: 2 })
    assert.notEqual(one.lines[0][1].x, two.lines[0][1].x)
})

test('usingFiles keeps data files and their importers within the candidates', () =>
{
    const edges: [string, string][] = [['b.ts', 'a.ts'], ['c.ts', 'z.ts']]
    assert.deepEqual(UsingFiles(['a.ts'], ['a.ts', 'b.ts', 'c.ts', 'd.ts'], edges), ['a.ts', 'b.ts'])
})
