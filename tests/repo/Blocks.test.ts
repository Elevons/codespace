import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Blocks } from '../../src/repo/read/Blocks.ts'
import { PreviewSlabs, StackLayout, type IBlockInfo } from '../../public/core/blocks.ts'

const Source = [
    "import { Helper } from './Helper.ts'",
    '',
    '/** The most items to list. */',
    'export const Limit = 4',
    '',
    '/** One thing the report names. */',
    'interface IThing',
    '{',
    '    name: string',
    '}',
    '',
    '/**',
    ' * Looks at the things and returns what it found.',
    ' * @param things the things to look at',
    ' */',
    'export function Look(things: IThing[]): string[]',
    '{',
    '    const kept: string[] = []',
    '',
    '    // Keep the things that have a name.',
    '    for (const thing of things)',
    '    {',
    '        if (thing.name !== undefined) kept.push(Helper(thing.name))',
    '    }',
    '',
    '    // Sort what is left, so the answer reads.',
    '    kept.sort()',
    '    return kept',
    '}',
].join('\n')

test('Blocks groups declarations and keeps each function whole', () =>
{
    const report = Blocks.Read('src/Things.ts', Source, (specifier) => specifier === './Helper.ts' ? 'src/Helper.ts' : null)
    const blocks = report.blocks
    assert.equal(report.lines, 29)

    const [importsBlock, constantsBlock, typesBlock, lookBlock] = blocks
    assert.equal(importsBlock.kind, 'import')
    assert.equal(importsBlock.name, 'imports')
    assert.deepEqual(importsBlock.members, ['./Helper.ts'])
    assert.equal(constantsBlock.kind, 'constant')
    assert.equal(constantsBlock.name, 'Limit')
    assert.equal(constantsBlock.summary, 'The most items to list.')
    assert.equal(constantsBlock.fromComment, true)
    assert.equal(typesBlock.kind, 'type')
    assert.equal(typesBlock.name, 'IThing')
    assert.equal(lookBlock.kind, 'function')
    assert.equal(lookBlock.name, 'Look')
    assert.equal(lookBlock.line, 16)
    assert.equal(lookBlock.endLine, 29)
    assert.equal(lookBlock.summary, 'Looks at the things and returns what it found.')
    assert.equal(lookBlock.fromComment, true)
    // The function names the interface it takes, so its refs list it.
    assert.deepEqual(lookBlock.refs, ['IThing'])
    // The function's text uses Helper, so its own wire to Helper.ts is attributed to it;
    // the imports block owns every module the file names.
    assert.deepEqual(lookBlock.imports, ['src/Helper.ts'])
    assert.deepEqual(importsBlock.imports, ['src/Helper.ts'])
    assert.equal(constantsBlock.imports, undefined)
    // The function and the constant are exported; the interface is not.
    assert.equal(lookBlock.exported, true)
    assert.equal(constantsBlock.exported, true)
    assert.equal(typesBlock.exported, false)
})

test('A function of more than 40 lines stays one block, however many comments it holds', () =>
{
    const body = [
        '/** Long enough to open. */',
        'export function Long(): number',
        '{',
        '    let total = 0',
        '    total += 1',
        '    total += 2',
        '    total += 3',
        '    total += 4',
        '    total += 5',
        '    total += 6',
        '    total += 7',
        '    total += 8',
        '    total += 9',
        '    total += 10',
        '    total += 11',
        '    total += 12',
        '    total += 13',
        '    total += 14',
        '    total += 15',
        '    total += 16',
        '    total += 17',
        '    total += 18',
        '    total += 19',
        '    total += 20',
        '    total += 21',
        '',
        '    // Fold the total in half.',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '    total = total / 2',
        '',
        '    // Report it.',
        '    return total',
        '}',
    ].join('\n')
    const blocks = Blocks.Read('src/Long.ts', body).blocks
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].kind, 'function')
    assert.equal(blocks[0].line, 2)
    assert.equal(blocks[0].endLine, 50)
})

test('A class of more than 40 lines stays one block too', () =>
{
    const body = [
        '/** A long class. */',
        'export class Wide',
        '{',
        '    // The running count.',
        '    private count = 0',
        '',
        '    // Add one, many times.',
        '    add(): void',
        '    {',
        ...Array.from({ length: 40 }, () => '        this.count += 1'),
        '    }',
        '',
        '    // Read it.',
        '    read(): number',
        '    {',
        '        return this.count',
        '    }',
        '}',
    ].join('\n')
    const blocks = Blocks.Read('src/Wide.ts', body).blocks
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].kind, 'class')
    assert.equal(blocks[0].name, 'Wide')
    assert.equal(blocks[0].endLine, 57)
})

test('A block with no comment gets a plain description of its shape, and says so', () =>
{
    const blocks = Blocks.Read('src/Bare.ts', 'export function Bare()\n{\n    return 1\n}\n').blocks
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].summary, 'Bare: a function of 4 lines.')
    assert.equal(blocks[0].fromComment, false)
})

test('Blocks reads the top-level declarations of other languages, with their comments', () =>
{
    const python = [
        'import os',
        '',
        '# The most nodes to read.',
        'LIMIT = 10',
        '',
        '# Loads the graph from a folder.',
        'def load(path):',
        '    return path',
        '',
        'class Node:',
        '    pass',
        '',
    ].join('\n')
    const blocks = Blocks.Read('script.py', python).blocks
    assert.deepEqual(blocks.map((block) => [block.kind, block.name]), [['constant', 'LIMIT'], ['function', 'load'], ['type', 'Node']])
    assert.equal(blocks[1].summary, 'Loads the graph from a folder.')
    assert.equal(blocks[2].line, 10)
})

test('Blocks reads a C# file as one block per type, through a namespace and past its modifiers', () =>
{
    const csharp = [
        'using System;',
        '',
        'namespace App',
        '{',
        '    /// The running count.',
        '    public sealed class Counter',
        '    {',
        '        public int Count { get; set; }',
        '    }',
        '',
        '    public abstract partial class Fallback',
        '    {',
        '    }',
        '',
        '    public delegate void Changed(int by);',
        '',
        '    public record Reading(int Value);',
        '}',
    ].join('\n')
    const blocks = Blocks.Read('src/Counter.cs', csharp).blocks
    // The namespace opens no block, so the four types are all the file holds.
    assert.deepEqual(blocks.map((block) => [block.kind, block.name]), [['type', 'Counter'], ['type', 'Fallback'], ['type', 'Changed'], ['type', 'Reading']])
    assert.equal(blocks[0].summary, 'The running count.')
    assert.equal(blocks[0].line, 6)
    assert.equal(blocks[0].endLine, 10)
})

test('A text file with no declarations is one block of the whole file', () =>
{
    const blocks = Blocks.Read('notes.md', '# Notes\n\nJust prose.\n').blocks
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0].name, 'notes.md')
    assert.equal(blocks[0].line, 1)
    assert.equal(blocks[0].endLine, 4)
})

test('Stack layout gives every block a slab, in reading order', () =>
{
    const blocks: IBlockInfo[] = [
        { name: 'imports', kind: 'import', line: 1, endLine: 1, summary: '', fromComment: false, refs: [] },
        { name: 'Work', kind: 'function', line: 3, endLine: 60, summary: '', fromComment: false, refs: [] },
        { name: '¶1', kind: 'section', line: 4, endLine: 30, summary: '', fromComment: false, refs: [] },
        { name: '¶2', kind: 'section', line: 31, endLine: 60, summary: '', fromComment: false, refs: [] },
    ]
    const floors = StackLayout(blocks, 10)
    assert.equal(floors.length, 4)
    // Reading order runs top to bottom: the last block sits at the foot of the stack.
    assert.equal(floors[0].block.name, '¶2')
    assert.equal(floors[3].block.name, 'imports')
    assert.ok(Math.abs(floors.reduce((sum, floor) => sum + floor.thickness, 0) - 10) < 1e-9)
    assert.deepEqual(StackLayout([], 10), [])
})

function MakePreviewBlock(kind: IBlockInfo['kind'], line: number, endLine: number): IBlockInfo
{
    return { name: kind + line, kind, line, endLine, summary: '', fromComment: false, refs: [] }
}

test('previewSlabs merges the thinnest neighbours down to the limit, keeps order, and leaves gaps', () =>
{
    const blocks = [MakePreviewBlock('import', 1, 2), MakePreviewBlock('constant', 3, 4), MakePreviewBlock('type', 5, 30), MakePreviewBlock('function', 31, 60), MakePreviewBlock('function', 61, 61), MakePreviewBlock('class', 62, 100), MakePreviewBlock('function', 101, 140), MakePreviewBlock('function', 141, 142)]
    const slabs = PreviewSlabs(blocks, 3, 4)
    assert.equal(slabs.length, 4)
    assert.deepEqual(PreviewSlabs(blocks, 3, 20).length, blocks.length)
    for (let index = 1; index < slabs.length; index++) assert.ok(slabs[index].y > slabs[index - 1].y + slabs[index - 1].h, 'a gap separates each slab from the one below')
    assert.ok(slabs[slabs.length - 1].y + slabs[slabs.length - 1].h <= 3)
    const single = PreviewSlabs(blocks.slice(0, 1), 2)
    assert.equal(single.length, 1)
    assert.equal(single[0].kind, 'import')
    assert.deepEqual(PreviewSlabs([], 2), [])
})
