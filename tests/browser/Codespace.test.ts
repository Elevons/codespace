import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codespaceLayout, dataCells, DATA_SPACING } from '../../public/codespace/codespace.ts'

const operations = [
    { name: 'a', subsystem: 'one', files: 2 },
    { name: 'b', subsystem: 'one', files: 40 },
    { name: 'c', subsystem: 'one', files: 5 },
    { name: 'd', subsystem: 'two', files: 1 },
    { name: 'e', subsystem: null, files: 3 },
    { name: 'f', subsystem: null, files: 3 }
]

type Box = { x: number; z: number; width: number; depth: number }
const overlap = (a: Box, b: Box) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 1e-9 && Math.abs(a.z - b.z) < (a.depth + b.depth) / 2 - 1e-9

function check(open: { name: string; width: number; depth: number } | null)
{
    const layout = codespaceLayout({ operations, open })
    const list = [...layout.buildings.values()]
    assert.equal(list.length, operations.length)
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) assert.ok(!overlap(list[i], list[j]))
    for (let i = 0; i < layout.trays.length; i++) for (let j = i + 1; j < layout.trays.length; j++) assert.ok(!overlap(layout.trays[i], layout.trays[j]))
    const owner = new Map(operations.map((op) => [op.name, op.subsystem]))
    for (const [name, b] of layout.buildings)
    {
        const inside = (t: Box) => b.x - b.width / 2 >= t.x - t.width / 2 - 1e-9 && b.x + b.width / 2 <= t.x + t.width / 2 + 1e-9 && b.z - b.depth / 2 >= t.z - t.depth / 2 - 1e-9 && b.z + b.depth / 2 <= t.z + t.depth / 2 + 1e-9
        const tray = layout.trays.find((t) => t.subsystem === owner.get(name) && inside(t))
        assert.ok(tray !== undefined)
        assert.ok(b.x - b.width / 2 >= tray.x - tray.width / 2 - 1e-9 && b.x + b.width / 2 <= tray.x + tray.width / 2 + 1e-9)
        assert.ok(b.z - b.depth / 2 >= tray.z - tray.depth / 2 - 1e-9 && b.z + b.depth / 2 <= tray.z + tray.depth / 2 + 1e-9)
    }
    return layout
}

test('Buildings and trays never overlap, and every building is inside its tray', () =>
{
    check(null)
    check({ name: 'b', width: 7, depth: 5 })
})

test('An operation in no subsystem stands alone on its own tray, in first-appearance order', () =>
{
    const layout = check(null)
    assert.deepEqual(layout.trays.map((t) => t.subsystem), ['one', 'two', null, null])
})

test('Heights are clamped and the open operation takes its footprint', () =>
{
    const layout = check({ name: 'b', width: 7, depth: 5 })
    assert.equal(layout.buildings.get('b')?.height, 3.2)
    assert.equal(layout.buildings.get('d')?.height, 1.6 + 0.08)
    assert.equal(layout.buildings.get('b')?.width, 7)
    assert.equal(layout.buildings.get('a')?.width, 2.6)
})

test('The layout is deterministic and empty input gives an empty codespace', () =>
{
    assert.deepEqual(codespaceLayout({ operations }), codespaceLayout({ operations }))
    const empty = codespaceLayout({ operations: [] })
    assert.equal(empty.trays.length, 0)
    assert.equal(empty.buildings.size, 0)
})

const entries = [
    { name: 'right', users: [{ x: 9, z: 0 }] },
    { name: 'none', users: [] },
    { name: 'left', users: [{ x: -9, z: 0 }, { x: -7, z: 1 }] },
    { name: 'mid', users: [{ x: 0, z: 0 }] },
    { name: 'e', users: [{ x: 3, z: 0 }] }
]
const bounds = { minX: -10, maxX: 10, minZ: -5, maxZ: 5 }

test('Data cells form an offset grid in front of the codespace, no closer than the spacing', () =>
{
    const { cells, bounds: grown } = dataCells(bounds, entries)
    assert.equal(cells.length, entries.length)
    for (const cell of cells) assert.ok(cell.z < bounds.minZ)
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++)
        assert.ok(Math.hypot(cells[i].x - cells[j].x, cells[i].z - cells[j].z) >= DATA_SPACING - 1e-9)
    assert.ok(grown.minZ < Math.min(...cells.map((c) => c.z)))
    assert.equal(grown.maxZ, bounds.maxZ)
    const rowZ = [...new Set(cells.map((c) => c.z.toFixed(6)))]
    assert.equal(rowZ.length, 2)
    const centre = cells.reduce((sum, c) => sum + c.x, 0) / cells.length
    assert.ok(Math.abs(centre) < 1e-9)
})

test('Data sit left to right by their users, entries with none last, and the result is deterministic', () =>
{
    const { cells } = dataCells(bounds, entries)
    const at = (name: string) => cells.find((c) => c.name === name)!
    assert.ok(at('left').x < at('mid').x && at('mid').x < at('right').x)
    assert.ok(at('left').x < at('e').x)
    assert.ok(at('none').x >= at('right').x - 1e-9)
    assert.deepEqual(dataCells(bounds, entries), dataCells(bounds, entries))
    assert.deepEqual(dataCells(bounds, []).cells, [])
})
