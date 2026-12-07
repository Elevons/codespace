import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PickOperation, FollowPauseMs, FollowStep, IsPaused, NewFollow, type FollowEvent, type IFollowGoal, type IFollowState } from '../../public/core/follow.ts'

const OperationGoal = (name: string): IFollowGoal => ({ kind: 'operation', name })
const SubsystemGoal = (name: string): IFollowGoal => ({ kind: 'subsystem', name })
const MakeTouch = (goal: IFollowGoal | null, now: number, edit = false): FollowEvent => ({ type: 'touch', goal, edit, now })

function RunFollow(events: FollowEvent[], held: boolean | ((index: number) => boolean) = false, startState: IFollowState = NewFollow()): { state: IFollowState; opened: (IFollowGoal | null)[] }
{
    let state = startState
    const opened: (IFollowGoal | null)[] = []
    for (const [index, event] of events.entries())
    {
        const result = FollowStep(state, event, { held: typeof held === 'function' ? held(index) : held })
        state = result.state
        opened.push(result.open)
    }
    return { state, opened }
}

test('An operation opens when the agent has been in it for two file touches in a row, and not again while it stays', () =>
{
    const { opened } = RunFollow([MakeTouch(OperationGoal('A'), 0), MakeTouch(OperationGoal('A'), 1), MakeTouch(OperationGoal('A'), 2)])
    assert.deepEqual(opened, [null, OperationGoal('A'), null])
})

test('One edit is enough', () =>
{
    assert.deepEqual(RunFollow([MakeTouch(OperationGoal('A'), 0, true)]).opened, [OperationGoal('A')])
})

test('Moving to another operation needs the same dwell, and a touch in between starts the count again', () =>
{
    const { opened } = RunFollow([MakeTouch(OperationGoal('A'), 0), MakeTouch(OperationGoal('A'), 1), MakeTouch(OperationGoal('B'), 2), MakeTouch(OperationGoal('A'), 3), MakeTouch(OperationGoal('B'), 4), MakeTouch(OperationGoal('B'), 5)])
    assert.deepEqual(opened, [null, OperationGoal('A'), null, null, null, OperationGoal('B')])
})

test('A file in no operation opens its subsystem, and a file in neither changes nothing', () =>
{
    const { opened } = RunFollow([MakeTouch(SubsystemGoal('server'), 0), MakeTouch(null, 1), MakeTouch(SubsystemGoal('server'), 2)])
    assert.deepEqual(opened, [null, null, SubsystemGoal('server')])
})

test('Any input pauses follow for twenty seconds, and then it catches up to where the agent is', () =>
{
    const first = RunFollow([MakeTouch(OperationGoal('A'), 0), MakeTouch(OperationGoal('A'), 1), { type: 'input', now: 100 }])
    assert.equal(IsPaused(first.state, 100), true)
    assert.equal(IsPaused(first.state, 100 + FollowPauseMs), false)
    const during = RunFollow([MakeTouch(OperationGoal('B'), 200), MakeTouch(OperationGoal('B'), 300), { type: 'tick', now: 400 }], false, first.state)
    assert.deepEqual(during.opened, [null, null, null], 'nothing opens while paused')
    const after = RunFollow([{ type: 'tick', now: 100 + FollowPauseMs }], false, during.state)
    assert.deepEqual(after.opened, [OperationGoal('B')])
})

test('Resuming opens where the agent is at once', () =>
{
    const paused = RunFollow([MakeTouch(OperationGoal('A'), 0), MakeTouch(OperationGoal('A'), 1), { type: 'input', now: 5 }, MakeTouch(OperationGoal('A'), 6)])
    assert.deepEqual(paused.opened, [null, OperationGoal('A'), null, null])
    assert.deepEqual(RunFollow([{ type: 'resume', now: 7 }], false, paused.state).opened, [OperationGoal('A')])
})

test('A file the user has open is never left from under them, and the move comes when they leave it', () =>
{
    const { opened, state } = RunFollow([MakeTouch(OperationGoal('A'), 0), MakeTouch(OperationGoal('A'), 1), { type: 'tick', now: 2 }, { type: 'tick', now: 3 }], (index) => index < 3)
    assert.deepEqual(opened, [null, null, null, OperationGoal('A')])
    assert.equal(state.opened, 'operation:A')
})

test('When the turn ends the view stays, and the next turn may open the same place again', () =>
{
    const first = RunFollow([MakeTouch(OperationGoal('A'), 0), MakeTouch(OperationGoal('A'), 1), { type: 'end' }, { type: 'tick', now: 3 }])
    assert.deepEqual(first.opened, [null, OperationGoal('A'), null, null])
    const next = RunFollow([MakeTouch(OperationGoal('A'), 10), MakeTouch(OperationGoal('A'), 11)], false, first.state)
    assert.deepEqual(next.opened, [null, OperationGoal('A')])
})

const Naming = (table: Record<string, string[]>, hidden: string[] = []) => (path: string) => (table[path] ?? []).map((name) => ({ name, shown: !hidden.includes(name) }))

test('the operation naming most paths wins', () =>
{
    const naming = Naming({ a: ['x', 'y'], b: ['y'], c: ['y', 'x'] })
    assert.equal(PickOperation(['a', 'b', 'c'], naming, null), 'y')
})

test('a tie prefers the open operation, else the first', () =>
{
    const naming = Naming({ a: ['x', 'y'] })
    assert.equal(PickOperation(['a'], naming, 'y'), 'y')
    assert.equal(PickOperation(['a'], naming, null), 'x')
})

test('filtered-out operations and unnamed paths are ignored', () =>
{
    const naming = Naming({ a: ['x'], b: ['y'] }, ['x'])
    assert.equal(PickOperation(['a', 'b', 'z'], naming, null), 'y')
    assert.equal(PickOperation(['z'], naming, null), null)
})
