import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FollowPauseMs, followStep, isPaused, newFollow, type FollowEvent, type IFollowGoal, type IFollowState } from '../../public/core/follow.ts'

const op = (name: string): IFollowGoal => ({ kind: 'operation', name })
const sub = (name: string): IFollowGoal => ({ kind: 'subsystem', name })

function run(events: FollowEvent[], held: boolean | ((index: number) => boolean) = false, from: IFollowState = newFollow())
{
    let state = from
    const opened: (IFollowGoal | null)[] = []
    events.forEach((event, index) =>
    {
        const result = followStep(state, event, { held: typeof held === 'function' ? held(index) : held })
        state = result.state
        opened.push(result.open)
    })
    return { state, opened }
}

const touch = (goal: IFollowGoal | null, now: number, edit = false): FollowEvent => ({ type: 'touch', goal, edit, now })

test('An operation opens when the agent has been in it for two file touches in a row, and not again while it stays', () =>
{
    const { opened } = run([touch(op('A'), 0), touch(op('A'), 1), touch(op('A'), 2)])
    assert.deepEqual(opened, [null, op('A'), null])
})

test('One edit is enough', () =>
{
    assert.deepEqual(run([touch(op('A'), 0, true)]).opened, [op('A')])
})

test('Moving to another operation needs the same dwell, and a touch in between starts the count again', () =>
{
    const { opened } = run([touch(op('A'), 0), touch(op('A'), 1), touch(op('B'), 2), touch(op('A'), 3), touch(op('B'), 4), touch(op('B'), 5)])
    assert.deepEqual(opened, [null, op('A'), null, null, null, op('B')])
})

test('A file in no operation opens its subsystem, and a file in neither changes nothing', () =>
{
    const { opened } = run([touch(sub('server'), 0), touch(null, 1), touch(sub('server'), 2)])
    assert.deepEqual(opened, [null, null, sub('server')])
})

test('Any input pauses follow for twenty seconds, and then it catches up to where the agent is', () =>
{
    const first = run([touch(op('A'), 0), touch(op('A'), 1), { type: 'input', now: 100 }])
    assert.equal(isPaused(first.state, 100), true)
    assert.equal(isPaused(first.state, 100 + FollowPauseMs), false)
    const during = run([touch(op('B'), 200), touch(op('B'), 300), { type: 'tick', now: 400 }], false, first.state)
    assert.deepEqual(during.opened, [null, null, null], 'nothing opens while paused')
    const after = run([{ type: 'tick', now: 100 + FollowPauseMs }], false, during.state)
    assert.deepEqual(after.opened, [op('B')])
})

test('Resuming opens where the agent is at once', () =>
{
    const paused = run([touch(op('A'), 0), touch(op('A'), 1), { type: 'input', now: 5 }, touch(op('A'), 6)])
    assert.deepEqual(paused.opened, [null, op('A'), null, null])
    assert.deepEqual(run([{ type: 'resume', now: 7 }], false, paused.state).opened, [op('A')])
})

test('A file the user has open is never left from under them, and the move comes when they leave it', () =>
{
    const { opened, state } = run([touch(op('A'), 0), touch(op('A'), 1), { type: 'tick', now: 2 }, { type: 'tick', now: 3 }], (index) => index < 3)
    assert.deepEqual(opened, [null, null, null, op('A')])
    assert.equal(state.opened, 'operation:A')
})

test('When the turn ends the view stays, and the next turn may open the same place again', () =>
{
    const first = run([touch(op('A'), 0), touch(op('A'), 1), { type: 'end' }, { type: 'tick', now: 3 }])
    assert.deepEqual(first.opened, [null, op('A'), null, null])
    const next = run([touch(op('A'), 10), touch(op('A'), 11)], false, first.state)
    assert.deepEqual(next.opened, [null, op('A')])
})
