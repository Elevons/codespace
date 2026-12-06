import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AncestorFolders, FoldersToKeepOpen, MatchesQueryTerms, PassesSliceValues, QueryTerms } from '../../public/core/filter.ts'

test('passesSliceValues treats an empty set as every value and can skip one axis', () =>
{
    const none = new Set<string>()
    const base = new Set(['server'])

    assert.equal(PassesSliceValues('browser', 'ui', none, none), true)
    assert.equal(PassesSliceValues('browser', 'ui', base, none), false)
    assert.equal(PassesSliceValues('browser', 'ui', base, none, 'subsystem'), true)
    assert.equal(PassesSliceValues('server', 'ui', base, new Set(['base'])), false)
    assert.equal(PassesSliceValues('server', 'ui', base, new Set(['base']), 'layer'), true)
    assert.equal(PassesSliceValues(undefined, undefined, base, none), false)
})

test('queryTerms lowercases and splits a search into words', () =>
{
    assert.deepEqual(QueryTerms('  Foo   BAR '), ['foo', 'bar'])
    assert.deepEqual(QueryTerms('   '), [])
})

test('matchesQueryTerms needs every word in the path or the symbols', () =>
{
    const symbols = ['loadGraph', 'symbolsOf']
    assert.equal(MatchesQueryTerms('public/repo.ts', symbols, []), true)
    assert.equal(MatchesQueryTerms('public/repo.ts', symbols, ['repo']), true)
    assert.equal(MatchesQueryTerms('public/repo.ts', symbols, ['rep', 'graph']), true)
    assert.equal(MatchesQueryTerms('public/repo.ts', symbols, ['rep', 'missing']), false)
})

test('ancestorFolders lists every folder above a path, nearest first', () =>
{
    assert.deepEqual(AncestorFolders('src/deep/c.ts'), ['src/deep', 'src'])
    assert.deepEqual(AncestorFolders('src/deep'), ['src'])
    assert.deepEqual(AncestorFolders('README.md'), [])
})

test('foldersToKeepOpen opens the chain above each hidden file or folder, not the hidden folder itself', () =>
{
    const open = FoldersToKeepOpen(['src/deep/c.ts', 'tests/a.test.ts'], ['src/deep'])
    assert.deepEqual([...open].sort(), ['src', 'src/deep', 'tests'])
})
