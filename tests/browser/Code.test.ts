import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EscapeHtml, RenderCode } from '../../public/panels/code.ts'

test('EscapeHtml escapes the characters that would break a panel HTML', () =>
{
    assert.equal(EscapeHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;')
})

test('EscapeHtml escapes a single quote as an entity', () =>
{
    assert.equal(EscapeHtml("it's"), 'it&#39;s')
})

test('RenderCode numbers lines from the line the fragment starts on', () =>
{
    const html = RenderCode('let a = 1;\nlet b = 2;', 'x.ts', 5)
    assert.match(html, /<span>5<\/span>/)
    assert.match(html, /<span>6<\/span>/)
})

test('RenderCode colours a keyword and a number', () =>
{
    const html = RenderCode('const x = 42;', 'x.ts')
    assert.match(html, /<span class="k">const<\/span>/)
    assert.match(html, /<span class="n">42<\/span>/)
})

test('RenderCode treats a hash as a comment only in a hash-comment language', () =>
{
    assert.match(RenderCode('# note', 'x.py'), /<span class="c"># note<\/span>/)
    assert.doesNotMatch(RenderCode('a # b', 'x.ts'), /class="c"/)
})

test('RenderCode colours a type and a string', () =>
{
    const html = RenderCode('Widget x = "hi"', 'x.ts')
    assert.match(html, /<span class="t">Widget<\/span>/)
    assert.match(html, /<span class="s">&quot;hi&quot;<\/span>/)
})

test('RenderCode wraps the lines with a numbered gutter', () =>
{
    const html = RenderCode('a\n', 'x.ts', 7)
    assert.match(html, /class="code-wrap"/)
    assert.match(html, /class="code-gutter"/)
    assert.match(html, /<span>7<\/span>/)
})
