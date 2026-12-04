import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TrailSteps, TouchesFiles, type IActivity } from '../../public/data/activity.ts'

const act = (kind: IActivity['kind'], paths: string[] = [], text = ''): IActivity => ({ agent: 'chat', kind, paths, text, at: 0 })

test('A trail becomes steps: each touched file once in a row, noted by the caption said before it, else by what was done', () =>
{
    const steps = TrailSteps([
        act('say', [], 'Looking at how the server starts.'),
        act('read', ['src/a.ts']),
        act('read', ['src/a.ts']),
        act('search', ['src/b.ts', 'src/c.ts']),
        act('narrate', ['src/c.ts'], 'About to change c.'),
        act('edit', ['src/c.ts']),
        act('run', []),
        act('end'),
    ])
    assert.deepEqual(steps, [
        { path: 'src/a.ts', note: 'Looking at how the server starts.' },
        { path: 'src/b.ts', note: 'Searched' },
        { path: 'src/c.ts', note: 'Searched' },
        { path: 'src/c.ts', note: 'About to change c.' },
    ])
})

test('A trail is cut to the limit, keeping the earliest steps, and a turn with no files has none', () =>
{
    const many = Array.from({ length: 30 }, (_, index) => act('read', [`src/f${index}.ts`]))
    assert.equal(TrailSteps(many, 10).length, 10)
    assert.equal(TrailSteps(many, 10)[9]!.path, 'src/f9.ts')
    assert.deepEqual(TrailSteps([act('say', [], 'Hello.'), act('end')]), [])
    assert.equal(TouchesFiles('say'), false)
    assert.equal(TouchesFiles('edit'), true)
})
