import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CODE_FILE, SymbolsOf } from '../../public/core/symbols.ts'

test('symbolsOf lists top-level declarations and class members with their source', () =>
{
    const found = SymbolsOf([
        'export function foo() {',
        '  return 1',
        '}',
        'export class Bar {',
        '  baz() { return 2; }',
        '  value = 1;',
        '}',
        'interface Shape { x: number }',
        'const n = 2',
    ].join('\n'))

    assert.deepEqual(found.functions.map((item) => item.name), ['foo', 'baz'])
    assert.deepEqual(found.classes.map((item) => item.name), ['Bar'])
    assert.deepEqual(found.interfaces.map((item) => item.name), ['Shape'])
    assert.deepEqual(found.variables.map((item) => item.name), ['value', 'n'])

    // A symbol's source runs from its line to the end of its block, so the code panel can show it.
    const foo = found.functions[0]!
    assert.equal(foo.line, 1)
    assert.match(foo.code, /return 1/)
    assert.doesNotMatch(foo.code, /class Bar/)
})

test('symbolsOf reads arrows, async and generic declarations, and default exports', () =>
{
    const found = SymbolsOf([
        'export async function fetchAll() {',
        '  return 1',
        '}',
        'export const add = (a: number): number => a + 1',
        'export function identity<T>(value: T): T {',
        '  return value',
        '}',
        'export const id = <T,>(value: T): T => value',
        'export default function run() {',
        '  return 2',
        '}',
        'export default class Widget {',
        '  size = 1',
        '}',
    ].join('\n'))

    assert.deepEqual(found.functions.map((item) => item.name), ['fetchAll', 'add', 'identity', 'id', 'run'])
    assert.deepEqual(found.classes.map((item) => item.name), ['Widget'])
})

test('symbolsOf treats an enum as a class, and an interface member as a function or a variable', () =>
{
    const found = SymbolsOf([
        'export enum Color {',
        '  Red,',
        '  Green',
        '}',
        'export interface Shape {',
        '  area(): number;',
        '  label: string;',
        '  readonly size: number;',
        '}',
    ].join('\n'))

    assert.deepEqual(found.classes.map((item) => item.name), ['Color'])
    assert.deepEqual(found.interfaces.map((item) => item.name), ['Shape'])
    assert.deepEqual(found.functions.filter((item) => item.name === 'area').map((item) => item.name), ['area'])
    assert.deepEqual(found.variables.filter((item) => ['label', 'size'].includes(item.name)).map((item) => item.name), ['label', 'size'])
})

test('symbolsOf reads a C# type and its members, which name themselves after their type', () =>
{
    const found = SymbolsOf([
        'using System;',
        'namespace App.Core;',
        '',
        'public sealed class Counter',
        '{',
        '    public int Count;',
        '    public string Name { get; set; }',
        '    public void Tick()',
        '    {',
        '        Count = Count + 1;',
        '    }',
        '}',
    ].join('\n'))

    assert.deepEqual(found.classes.map((item) => item.name), ['Counter'])
    assert.deepEqual(found.functions.map((item) => item.name), ['Tick'])
    assert.deepEqual(found.variables.map((item) => item.name), ['Count', 'Name'])
})

test('symbolsOf reads a generic C# method, whose name sits before its type parameters', () =>
{
    const found = SymbolsOf([
        'public class Box',
        '{',
        '    public T Get<T>(T item) => item;',
        '    public List<T> All<T>() { return null; }',
        '}',
    ].join('\n'))

    assert.deepEqual(found.classes.map((item) => item.name), ['Box'])
    assert.deepEqual(found.functions.map((item) => item.name), ['Get', 'All'])
})

test('symbolsOf drops C# attributes and never names a declaration after a modifier', () =>
{
    const found = SymbolsOf([
        'public class Sample',
        '{',
        '    [JsonIgnore]',
        '    public int N;',
        '    [Obsolete("Old")] public void Old() { }',
        '    public (int, int) Pair() => (1, 2);',
        '    static { }',
        '}',
    ].join('\n'))

    assert.deepEqual(found.classes.map((item) => item.name), ['Sample'])
    assert.deepEqual(found.functions.map((item) => item.name), ['Old', 'Pair'])
    assert.deepEqual(found.variables.map((item) => item.name), ['N'])
})

test('symbolsOf reads a C# block namespace, a delegate, and an Allman-style property', () =>
{
    const found = SymbolsOf([
        'namespace App',
        '{',
        '    public delegate void Changed(int by);',
        '',
        '    public class Holder',
        '    {',
        '        public string Name',
        '        {',
        '            get;',
        '            set;',
        '        }',
        '    }',
        '}',
    ].join('\n'))

    assert.deepEqual(found.classes.map((item) => item.name), ['Changed', 'Holder'])
    assert.deepEqual(found.variables.map((item) => item.name), ['Name'])
})

test('CODE_FILE accepts code files and rejects files that are not code', () =>
{
    for (const path of ['src/a.ts', 'a.tsx', 'a.mts', 'a.js', 'a.py', 'a.cs', 'Program.cpp', 'README.md', 'data.json'])
        assert.equal(CODE_FILE.test(path), true, `${path} is code`)
    for (const path of ['Makefile', 'LICENSE', 'image.png', 'notes.txt', '.gitignore'])
        assert.equal(CODE_FILE.test(path), false, `${path} is not code`)
})
