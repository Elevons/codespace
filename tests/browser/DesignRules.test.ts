import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DesignTrace, DesignFilterView, DesignFraming } from '../../public/core/rules.ts'

const traceOps = {
    Load: { files: ['a.ts'], reads: [], writes: ['Store'], steps: [{ text: 'Read it.', files: ['a.ts'] }, { text: 'Save it.', files: ['s.ts'] }] },
    Show: { files: ['v.ts'], reads: ['Store'], writes: [], steps: [{ text: 'Draw it.', files: ['v.ts'] }] },
    Count: { files: ['c.ts', 's.ts'], reads: ['Store'], writes: ['Total'], steps: [{ text: 'Tally.', files: ['s.ts'] }] },
}
const traceData = { Store: { files: ['s.ts'] }, Total: { files: ['t.ts'] }, Loose: {} }

test('A data entry traces to the operations that write and read it, with the steps that touch its files', () =>
{
    const trace = DesignTrace(traceData, traceOps, 'Store')
    assert.deepEqual(trace.comesFrom, [{ op: 'Load', steps: ['Save it.'] }])
    assert.deepEqual(trace.goesTo, [{ op: 'Show', steps: [] }, { op: 'Count', steps: ['Tally.'] }], 'an operation with no matching step is listed alone')
    assert.deepEqual(DesignTrace(traceData, traceOps, 'Loose'), { comesFrom: [], goesTo: [] })
})

test('The filters leave the operations with a drawn file, and the data they touch', () =>
{
    const all = DesignFilterView(traceData, traceOps, false, () => false)
    assert.deepEqual([all.operations.size, all.data.size, all.totalOperations, all.totalData], [3, 3, 3, 3], 'no filter keeps everything')
    const view = DesignFilterView(traceData, traceOps, true, (path) => path === 'v.ts')
    assert.deepEqual([...view.operations], ['Show'])
    assert.deepEqual([...view.data], ['Store'], 'Total is touched only by an operation that is gone, and Loose by none')
    assert.deepEqual([view.totalOperations, view.totalData], [3, 3])
    const step = DesignFilterView(traceData, traceOps, true, (path) => path === 's.ts')
    assert.deepEqual([...step.operations].sort(), ['Count', 'Load'], 'a file named only in a step counts')
})

test('Framing holds every point and never zooms in', () =>
{
    assert.equal(DesignFraming([], 1, 1, 10), null)
    const near = DesignFraming([{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }], 0.8, 1, 10)!
    assert.deepEqual(near.center, { x: 1, y: 0, z: 0 })
    assert.equal(near.radius, 10, 'the camera keeps its distance when the points already fit')
    const far = DesignFraming([{ x: 0, y: 0, z: 0 }, { x: 60, y: 0, z: 0 }], 0.8, 0.5, 10)!
    assert.ok(far.radius > 60, 'a narrow screen needs more distance')
})
