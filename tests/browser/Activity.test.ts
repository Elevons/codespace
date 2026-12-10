import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TrailSteps, TouchesFiles, type IActivity } from '../../public/data/activity.ts'

const Act = (kind: IActivity['kind'], paths: string[] = [], text = ''): IActivity => ({ agent: 'codex', kind, paths, text, at: 0 })

test('A trail becomes steps: each touched file once in a row, noted by the caption said before it, else by what was done', () =>
{
    const steps = TrailSteps([
        Act('say', [], 'Looking at how the server starts.'),
        Act('read', ['src/a.ts']),
        Act('read', ['src/a.ts']),
        Act('search', ['src/b.ts', 'src/c.ts']),
        Act('narrate', ['src/c.ts'], 'About to change c.'),
        Act('edit', ['src/c.ts']),
        Act('run', []),
        Act('end'),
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
    const many = Array.from({ length: 30 }, (_, index) => Act('read', [`src/f${index}.ts`]))
    assert.equal(TrailSteps(many, 10).length, 10)
    assert.equal(TrailSteps(many, 10)[9]!.path, 'src/f9.ts')
    assert.deepEqual(TrailSteps([Act('say', [], 'Hello.'), Act('end')]), [])
    assert.equal(TouchesFiles('say'), false)
    assert.equal(TouchesFiles('edit'), true)
})
