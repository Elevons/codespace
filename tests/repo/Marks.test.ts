import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MaxLinks, MaxMarkId, MaxMarks } from '../../public/data/marks.ts'
import { BlockNames } from '../../src/repo/read/BlockNames.ts'
import { NormaliseMarks } from '../../src/repo/report/Marks.ts'

const Data = new Set(['ledger'])

const Mark = (id: string, at: unknown = { step: 0 }): Record<string, unknown> => ({ id, shape: 'box', means: ` ${id} means. `, at })

test('Marks and links are trimmed and kept', () =>
{
    const drawn = NormaliseMarks([Mark('a'), { ...Mark('b', { datum: 'ledger' }), shape: 'torus', color: '#FF8800' }], [{ from: 'a', to: 'b', means: ' sends ' }], 2, Data)
    assert.deepEqual(drawn.marks[0], { id: 'a', shape: 'box', means: 'a means.', at: { step: 0 } })
    assert.equal(drawn.marks[1]!.color, '#ff8800')
    assert.deepEqual(drawn.links, [{ from: 'a', to: 'b', means: 'sends' }])
    assert.deepEqual(NormaliseMarks(undefined, undefined, 0, Data), { marks: [], links: [], unknown: [] })
})

test('A malformed mark or link is refused', () =>
{
    const check = (marks: unknown, links: unknown, pattern: RegExp): void => assert.throws(() => NormaliseMarks(marks, links, 3, Data), pattern)
    check([{ ...Mark('a'), shape: 'star' }], [], /shape/)
    check([Mark('a'), Mark('a')], [], /twice/)
    check([Mark('bad id')], [], /id of 1 to/)
    check([Mark('x'.repeat(MaxMarkId + 1))], [], /id of 1 to/)
    check([{ ...Mark('a'), means: '  ' }], [], /means/)
    check([{ ...Mark('a'), color: 'red' }], [], /#rrggbb/)
    check([Mark('a', { step: 0, datum: 'ledger' })], [], /exactly one/)
    check([Mark('a', {})], [], /exactly one/)
    check([Mark('a', { step: 1.5 })], [], /whole number/)
    check('nope', [], /list/)
    check([Mark('a')], [{ from: 'a', to: 'ghost', means: 'x' }], /ghost/)
    check([Mark('a')], [{ from: 'a', to: 'a', means: 'x' }], /itself/)
    check([Mark('a'), Mark('b')], [{ from: 'a', to: 'b', means: '' }], /means/)
    check(Array.from({ length: MaxMarks + 1 }, (_, index) => Mark(`m${index}`)), [], /At most/)
    check([Mark('a'), Mark('b')], Array.from({ length: MaxLinks + 1 }, () => ({ from: 'a', to: 'b', means: 'x' })), /At most/)
})

test('An anchor that points nowhere is dropped with its links', () =>
{
    const drawn = NormaliseMarks(
        [Mark('a', { step: 0 }), Mark('b', { step: 7 }), Mark('c', { datum: 'foo' }), Mark('d', { datum: 'ledger' })],
        [{ from: 'a', to: 'b', means: 'x' }, { from: 'a', to: 'd', means: 'y' }, { from: 'c', to: 'd', means: 'z' }],
        2, Data,
    )
    assert.deepEqual(drawn.marks.map((mark) => mark.id), ['a', 'd'])
    assert.deepEqual(drawn.links.map((link) => link.means), ['y'])
    assert.deepEqual(drawn.unknown, ['step:7', 'datum:foo'])
    assert.deepEqual(NormaliseMarks([Mark('a', { step: 1 })], [], 2, null, new Set([0])).unknown, ['step:1'])
    assert.equal(NormaliseMarks([Mark('a', { datum: 'anything' })], [], 0, null).marks.length, 1)
})

test('Block names cover declarations, grouped constants, and members', () =>
{
    const source = 'export const Limit = 1\nexport class Reader\n{\n    public Open(): void\n    {\n    }\n}\n'
    const names = BlockNames.Of('src/reader.ts', source, { 'Reader:1': 'A step.' })
    for (const name of ['Limit', 'Reader', 'Reader.Open', 'Reader:1'])
    {
        assert.equal(names.Has(name), true, name)
    }
    for (const name of ['Missing', 'Reader.Close', 'Other.Open'])
    {
        assert.equal(names.Has(name), false, name)
    }
})
