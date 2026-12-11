import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CodespaceLayout, DataCells, DATA_SPACING } from '../../public/codespace/codespace.ts'

const operations = [
    { name: 'a', subsystem: 'one', files: 2 },
    { name: 'b', subsystem: 'one', files: 40 },
    { name: 'c', subsystem: 'one', files: 5 },
    { name: 'd', subsystem: 'two', files: 1 },
    { name: 'e', subsystem: null, files: 3 },
    { name: 'f', subsystem: null, files: 3 }
]

interface IBox
{
    x: number
    z: number
    width: number
    depth: number
}

const Overlaps = (first: IBox, second: IBox): boolean =>
    Math.abs(first.x - second.x) < (first.width + second.width) / 2 - 1e-9
    && Math.abs(first.z - second.z) < (first.depth + second.depth) / 2 - 1e-9

function Check(open: { name: string; width: number; depth: number } | null)
{
    const layout = CodespaceLayout({ operations, open })
    const list = [...layout.buildings.values()]
    assert.equal(list.length, operations.length)

    for (let index = 0; index < list.length; index++)
    {
        for (let other = index + 1; other < list.length; other++)
        {
            assert.ok(!Overlaps(list[index], list[other]))
        }
    }

    for (let index = 0; index < layout.trays.length; index++)
    {
        for (let other = index + 1; other < layout.trays.length; other++)
        {
            assert.ok(!Overlaps(layout.trays[index], layout.trays[other]))
        }
    }

    const owner = new Map(operations.map((operation) => [operation.name, operation.subsystem]))
    for (const [name, building] of layout.buildings)
    {
        const Holds = (tray: IBox): boolean =>
            building.x - building.width / 2 >= tray.x - tray.width / 2 - 1e-9 && building.x + building.width / 2 <= tray.x + tray.width / 2 + 1e-9
            && building.z - building.depth / 2 >= tray.z - tray.depth / 2 - 1e-9 && building.z + building.depth / 2 <= tray.z + tray.depth / 2 + 1e-9
        const holdingTray = layout.trays.find((tray) => tray.subsystem === owner.get(name) && Holds(tray))
        assert.ok(holdingTray !== undefined)
        assert.ok(building.x - building.width / 2 >= holdingTray.x - holdingTray.width / 2 - 1e-9 && building.x + building.width / 2 <= holdingTray.x + holdingTray.width / 2 + 1e-9)
        assert.ok(building.z - building.depth / 2 >= holdingTray.z - holdingTray.depth / 2 - 1e-9 && building.z + building.depth / 2 <= holdingTray.z + holdingTray.depth / 2 + 1e-9)
    }

    return layout
}

test('Buildings and trays never overlap, and every building is inside its tray', () =>
{
    Check(null)
    Check({ name: 'b', width: 7, depth: 5 })
})

test('An operation in no subsystem stands alone on its own tray, in first-appearance order', () =>
{
    const layout = Check(null)
    assert.deepEqual(layout.trays.map((tray) => tray.subsystem), ['one', 'two', null, null])
})

test('Heights are clamped and the open operation takes its footprint', () =>
{
    const layout = Check({ name: 'b', width: 7, depth: 5 })
    assert.equal(layout.buildings.get('b')?.height, 3.2)
    assert.equal(layout.buildings.get('d')?.height, 1.6 + 0.08)
    assert.equal(layout.buildings.get('b')?.width, 7)
    assert.equal(layout.buildings.get('a')?.width, 2.6)
})

test('Trays are clustered by their system, and each system reports a plate that holds them', () =>
{
    const layout = CodespaceLayout({ operations, systemOf: { one: 'First', two: 'First' } })
    const plate = layout.systems.find((system) => system.name === 'First')
    assert.ok(plate !== undefined)
    const Inside = (box: IBox): boolean =>
        box.x - box.width / 2 >= plate.x - plate.width / 2 - 1e-9 && box.x + box.width / 2 <= plate.x + plate.width / 2 + 1e-9
        && box.z - box.depth / 2 >= plate.z - plate.depth / 2 - 1e-9 && box.z + box.depth / 2 <= plate.z + plate.depth / 2 + 1e-9
    for (const tray of layout.trays.filter((one) => one.subsystem === 'one' || one.subsystem === 'two'))
    {
        assert.ok(Inside(tray), 'a grouped tray stands within its system plate')
    }
    for (const tray of layout.trays.filter((one) => one.subsystem === null))
    {
        assert.ok(!Inside(tray), 'an ungrouped tray stands outside every system')
    }
    // Every building still sits inside a tray of its own subsystem, and the layout is deterministic.
    const owner = new Map(operations.map((operation) => [operation.name, operation.subsystem]))
    for (const [name, building] of layout.buildings)
    {
        const holds = layout.trays.some((tray) => tray.subsystem === owner.get(name)
            && building.x - building.width / 2 >= tray.x - tray.width / 2 - 1e-9 && building.x + building.width / 2 <= tray.x + tray.width / 2 + 1e-9
            && building.z - building.depth / 2 >= tray.z - tray.depth / 2 - 1e-9 && building.z + building.depth / 2 <= tray.z + tray.depth / 2 + 1e-9)
        assert.ok(holds, `${name} stands inside a tray of its subsystem`)
    }
    assert.deepEqual(layout, CodespaceLayout({ operations, systemOf: { one: 'First', two: 'First' } }))
    // With no systems declared, there are no plates and the layout is the plain tray grid.
    assert.deepEqual(CodespaceLayout({ operations }).systems, [])
})

test('The layout is deterministic and empty input gives an empty codespace', () =>
{
    assert.deepEqual(CodespaceLayout({ operations }), CodespaceLayout({ operations }))
    const empty = CodespaceLayout({ operations: [] })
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
    const { cells, bounds: grown } = DataCells(bounds, entries)
    assert.equal(cells.length, entries.length)
    for (const cell of cells)
    {
        assert.ok(cell.z < bounds.minZ)
    }
    for (let index = 0; index < cells.length; index++)
    {
        for (let other = index + 1; other < cells.length; other++)
        {
            assert.ok(Math.hypot(cells[index].x - cells[other].x, cells[index].z - cells[other].z) >= DATA_SPACING - 1e-9)
        }
    }
    assert.ok(grown.minZ < Math.min(...cells.map((cell) => cell.z)))
    assert.equal(grown.maxZ, bounds.maxZ)
    const rowZ = [...new Set(cells.map((cell) => cell.z.toFixed(6)))]
    assert.equal(rowZ.length, 2)
    const centre = cells.reduce((sum, cell) => sum + cell.x, 0) / cells.length
    assert.ok(Math.abs(centre) < 1e-9)
})

test('Data sit left to right by their users, entries with none last, and the result is deterministic', () =>
{
    const { cells } = DataCells(bounds, entries)
    const At = (name: string): { name: string; x: number; z: number } => cells.find((cell) => cell.name === name)!
    assert.ok(At('left').x < At('mid').x && At('mid').x < At('right').x)
    assert.ok(At('left').x < At('e').x)
    assert.ok(At('none').x >= At('right').x - 1e-9)
    assert.deepEqual(DataCells(bounds, entries), DataCells(bounds, entries))
    assert.deepEqual(DataCells(bounds, []).cells, [])
})
