import { test } from 'node:test'
import assert from 'node:assert/strict'
import { campusLayout } from '../public/campus.ts'

const operations = [
    { name: 'a', group: 'one', files: 2 },
    { name: 'b', group: 'one', files: 40 },
    { name: 'c', group: 'one', files: 5 },
    { name: 'd', group: 'two', files: 1 },
    { name: 'e', group: null, files: 3 },
    { name: 'f', group: null, files: 3 }
]
const data = ['x', 'y', 'z']

type Box = { x: number; z: number; width: number; depth: number }
const overlap = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 1e-9 && Math.abs(a.z - b.z) < (a.depth + b.depth) / 2 - 1e-9

function check(open: { name: string; width: number; depth: number } | null)
{
    const layout = campusLayout({ operations, data, open })
    const list = [...layout.buildings.values()]
    assert.equal(list.length, operations.length)
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) assert.ok(!overlap(list[i], list[j]))
    for (let i = 0; i < layout.trays.length; i++) for (let j = i + 1; j < layout.trays.length; j++) assert.ok(!overlap(layout.trays[i], layout.trays[j]))
    const owner = new Map(operations.map((op) => [op.name, op.group]))
    for (const [name, b] of layout.buildings)
    {
        const tray = layout.trays.find((t) => t.group === owner.get(name))!
        assert.ok(b.x - b.width / 2 >= tray.x - tray.width / 2 - 1e-9 && b.x + b.width / 2 <= tray.x + tray.width / 2 + 1e-9)
        assert.ok(b.z - b.depth / 2 >= tray.z - tray.depth / 2 - 1e-9 && b.z + b.depth / 2 <= tray.z + tray.depth / 2 + 1e-9)
    }
    const front = Math.min(...layout.trays.map((t) => t.z - t.depth / 2))
    for (const point of layout.bus) assert.ok(point.z < front)
    assert.ok(layout.busLine.z < front)
    return layout
}

test('Buildings and trays never overlap, and every building is inside its tray', () =>
{
    check(null)
    check({ name: 'b', width: 7, depth: 5 })
})

test('Ungrouped operations share one null tray, in first-appearance order', () =>
{
    const layout = check(null)
    assert.deepEqual(layout.trays.map((t) => t.group), ['one', 'two', null])
})

test('Heights are clamped and the open operation takes its footprint', () =>
{
    const layout = check({ name: 'b', width: 7, depth: 5 })
    assert.equal(layout.buildings.get('b')?.height, 3.2)
    assert.equal(layout.buildings.get('d')?.height, 1.6 + 0.08)
    assert.equal(layout.buildings.get('b')?.width, 7)
    assert.equal(layout.buildings.get('a')?.width, 2.6)
})

test('The bus is spaced at least 2.4 apart and the output is deterministic', () =>
{
    const layout = campusLayout({ operations, data })
    for (let i = 1; i < layout.bus.length; i++) assert.ok(layout.bus[i].x - layout.bus[i - 1].x >= 2.4 - 1e-9)
    assert.deepEqual(campusLayout({ operations, data }), layout)
    const empty = campusLayout({ operations: [], data: [] })
    assert.equal(empty.trays.length, 0)
    assert.equal(empty.buildings.size, 0)
})
