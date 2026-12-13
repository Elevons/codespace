import { test } from 'node:test'
import assert from 'node:assert/strict'

// designconst.ts pulls in state.ts, which names BABYLON in its type annotations, so a static import
// would drag the file into the Node tsconfig program where that namespace does not exist. A computed
// specifier keeps it out of that program and still loads the source at run time, as State.test.ts does.
// S is loaded from the compiled state.js, the very module designconst.ts imports, so both share one world.
const stateSpecifier = '../../public/core/state.js'
const designConstSpecifier = '../../public/codespace/designconst.ts'

const { S } = await import(stateSpecifier)
const designconst = await import(designConstSpecifier)
const { Box, BuildingGap, GreyTint, HoverGrace, Lenses, TrayOrder, TrayTints, trail, HasOperations, IsChanged, OperationFiles, SpreadOf, SubsystemOf, SystemOf } = designconst

interface IOperation
{
    summary: string
    files: string[]
    reads: string[]
    writes: string[]
    rules: string[]
    steps: { text: string; files: string[] }[]
}

const Op = (files: string[], stepFiles: string[] = []): IOperation =>
    ({ summary: '', files, reads: [], writes: [], rules: [], steps: [{ text: '', files: stepFiles }] })

function SetDesign(operations: Record<string, IOperation>): void
{
    S.DESIGN = { data: {}, operations }
}

test('the campus constants hold their drawn values', () =>
{
    assert.equal(Box, 2.6)
    assert.equal(BuildingGap, 1.3)
    assert.equal(HoverGrace, 150)
    assert.equal(TrayOrder, 1)
    assert.equal(GreyTint, '#8b98a8')
    assert.deepEqual(TrayTints, ['#3fe0ff', '#4d8dff', '#a78bfa', '#8b98a8', '#3fcf9f', '#e08bd0'])
})

test('Lenses names the three map lenses in order', () =>
{
    assert.deepEqual(Lenses.map(([value]: [string, string]) => value), ['design', 'folders', 'churn'])
    assert.deepEqual(Lenses.map(([, text]: [string, string]) => text), ['Design', 'Folders', 'Churn'])
})

test('hasOperations is true only when the design declares one', () =>
{
    SetDesign({})
    assert.equal(HasOperations(), false)
    SetDesign({ build: Op([]) })
    assert.equal(HasOperations(), true)
})

test('operationFiles merges the operation files and its step files, without repeats', () =>
{
    SetDesign({ op: Op(['a.ts', 'b.ts'], ['b.ts', 'c.ts']) })
    assert.deepEqual(OperationFiles('op'), ['a.ts', 'b.ts', 'c.ts'])
    assert.deepEqual(OperationFiles('missing'), [])
})

test('spreadOf ranks the subsystems owning an operation files, subsystemOf takes the principal', () =>
{
    S.SUBSYSTEM_DEFS = { api: { folders: ['src/api'] }, web: { folders: ['src/web'] } }
    SetDesign({ op: Op(['src/api/a.ts', 'src/api/b.ts', 'src/web/c.ts']) })
    assert.deepEqual(SpreadOf('op'), { principal: 'api', others: ['web'] })
    assert.equal(SubsystemOf('op'), 'api')
})

test('subsystemOf is null when no subsystem owns any of the files', () =>
{
    S.SUBSYSTEM_DEFS = { api: { folders: ['src/api'] } }
    SetDesign({ op: Op(['README.md']) })
    assert.deepEqual(SpreadOf('op'), { principal: undefined, others: [] })
    assert.equal(SubsystemOf('op'), null)
})

test('isChanged follows the changed-line count of a path', () =>
{
    S.FILE_CHANGES = new Map([['a.ts', 3], ['b.ts', 0]])
    assert.equal(IsChanged('a.ts'), true)
    assert.equal(IsChanged('b.ts'), false)
    assert.equal(IsChanged('gone.ts'), false)
})

test('systemOf names the system holding a subsystem, and nothing when none does', () =>
{
    S.SYSTEM_DEFS = { Delivery: { subsystems: ['api', 'web'] } }
    assert.equal(SystemOf('api'), 'Delivery')
    assert.equal(SystemOf('web'), 'Delivery')
    assert.equal(SystemOf('other'), null)
    assert.equal(SystemOf(null), null)
})

test('trail is one shared place that names what is open', () =>
{
    trail.operation = 'build'
    trail.subsystem = 'api'
    trail.system = 'Delivery'
    assert.equal(trail.operation, 'build')
    assert.equal(trail.subsystem, 'api')
    assert.equal(trail.system, 'Delivery')
    trail.operation = null
    trail.subsystem = null
    trail.system = null
})
