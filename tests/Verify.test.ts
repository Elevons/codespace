import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { actualChangedSet, compareClaim, diffEdges, emptyVerifyDiff, hasVerifyDiff } from '../public/verify.ts'
import { makeRepo, makeTemp, removeTemp, send, startServer } from './support.ts'

const Run = promisify(execFile)
const GitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }

async function git(root: string, ...args: string[]): Promise<void>
{
    await Run(
        'git',
        ['-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${join(root, '.git', 'no-hooks')}`, '-c', 'user.email=test@example.com', '-c', 'user.name=Test', '-C', root, ...args],
        { env: GitEnv },
    )
}

async function hasGit(): Promise<boolean>
{
    try { await Run('git', ['--version'], { env: GitEnv }); return true }
    catch { return false }
}

test('diffEdges classifies added, removed, new upward layer breaks, and fixed breaks', () =>
{
    const layers = ['base', 'mid', 'top']
    const fileLayers = new Map<string, string>([
        ['src/base.ts', 'base'],
        ['src/mid.ts', 'mid'],
        ['src/top.ts', 'top'],
    ])
    const headEdges: [string, string][] = [
        ['src/mid.ts', 'src/base.ts'],
        ['src/base.ts', 'src/mid.ts'], // existing break in HEAD
        ['src/top.ts', 'src/mid.ts'],
    ]
    const currentEdges: [string, string][] = [
        ['src/mid.ts', 'src/base.ts'],
        ['src/top.ts', 'src/base.ts'],  // added valid edge (top -> base)
        ['src/base.ts', 'src/top.ts'],  // added upward break (base -> top)
    ]

    const result = diffEdges(headEdges, currentEdges, fileLayers, layers)
    assert.deepEqual(result.edgesAdded, [['src/base.ts', 'src/top.ts'], ['src/top.ts', 'src/base.ts']])
    assert.deepEqual(result.edgesRemoved, [['src/base.ts', 'src/mid.ts'], ['src/top.ts', 'src/mid.ts']])
    assert.deepEqual(result.newBreaks, [['src/base.ts', 'src/top.ts']])
    assert.deepEqual(result.fixedBreaks, [['src/base.ts', 'src/mid.ts']])
})

test('compareClaim and actualChangedSet separate confirmed, context, and unmentioned edits', () =>
{
    const verify = emptyVerifyDiff()
    verify.added = ['src/new.ts']
    verify.modified = ['src/a.ts', 'src/b.ts']
    verify.deleted = ['src/old.ts']
    assert.equal(hasVerifyDiff(verify), true)

    const actual = actualChangedSet(verify, new Map([['src/a.ts', 5]]))
    const claim = compareClaim(['src/a.ts', 'src/context.ts'], actual)
    assert.deepEqual(claim.confirmed, ['src/a.ts'])
    assert.deepEqual(claim.untouched, ['src/context.ts'])
    assert.deepEqual(claim.unmentioned, ['src/b.ts', 'src/new.ts', 'src/old.ts'])
})

test('Verify endpoint and bootstrap detect structural diffs, breaks, orphans, unplaced edits, and non-git repos', async (t) =>
{
    if (!(await hasGit())) { t.skip('git is not available'); return }

    const arch = {
        layers: ['base', 'top'],
        systems: { core: { summary: 'Core system.' } },
        files: {
            'src/base.ts': { system: 'core', layer: 'base', tags: ['core'], summary: 'Base helper.' },
            'src/helper.ts': { system: 'core', layer: 'base', tags: ['core'], summary: 'Extra base helper.' },
            'src/top.ts': { system: 'core', layer: 'top', tags: ['entry'], summary: 'Top entry.' },
            'src/unplaced.ts': { system: 'core', layer: 'base', tags: ['core'], summary: 'Outside concepts.' },
        },
        concepts: {
            data: {},
            operations: {
                'Main flow': {
                    summary: 'Runs the top flow.',
                    layer: 'top',
                    files: ['src/top.ts', 'src/base.ts', 'src/helper.ts'],
                    reads: [],
                    writes: [],
                    steps: [{ text: 'Call base.', files: ['src/top.ts', 'src/base.ts', 'src/helper.ts'] }],
                    rules: [],
                },
            },
        },
    }

    const repoRoot = await makeRepo({
        'src/base.ts': 'export const base = 1\n',
        'src/helper.ts': 'export const helper = 2\n',
        'src/top.ts': "import { helper } from './helper.ts'\nexport const top = helper\n",
        'src/unplaced.ts': 'export const unplaced = 1\n',
        'src/removed.ts': 'export const gone = 1\n',
        '.codespace/architecture.json': JSON.stringify(arch, null, 2) + '\n',
    }, 'codespace-verify-')
    const publicRoot = await makeTemp('codespace-verify-public-')
    try
    {
        await git(repoRoot, 'init', '-q')
        await mkdir(join(repoRoot, '.git', 'no-hooks'), { recursive: true })
        await git(repoRoot, 'add', '.')
        await git(repoRoot, 'commit', '-q', '-m', 'initial')

        const { port, stop } = await startServer(repoRoot, publicRoot)
        try
        {
            const clean = await send(port, '/api/verify')
            assert.equal(clean.status, 200)
            assert.equal(clean.body.ok, true)
            assert.equal(clean.body.inGit, true)
            assert.deepEqual(clean.body.added, [])
            assert.deepEqual(clean.body.modified, [])
            assert.deepEqual(clean.body.deleted, [])
            assert.deepEqual(clean.body.edgesAdded, [])
            assert.deepEqual(clean.body.edgesRemoved, [])
            assert.deepEqual(clean.body.newBreaks, [])
            assert.deepEqual(clean.body.orphans, [])
            assert.deepEqual(clean.body.unplacedChanged, [])

            // Modify src/top.ts (drop helper, import base -> valid new edge),
            // modify src/base.ts (import top -> upward layer break base -> top),
            // edit src/unplaced.ts (unplacedChanged), delete src/removed.ts,
            // and create src/orphan.ts (added + orphan + unplacedChanged).
            await writeFile(join(repoRoot, 'src/top.ts'), "import { base } from './base.ts'\nexport const top = base\n")
            await writeFile(join(repoRoot, 'src/base.ts'), "import { top } from './top.ts'\nexport const base = 1 + (top ? 0 : 0)\n")
            await writeFile(join(repoRoot, 'src/unplaced.ts'), 'export const unplaced = 2\n')
            await writeFile(join(repoRoot, 'src/orphan.ts'), 'export const orphan = 1\n')
            await unlink(join(repoRoot, 'src/removed.ts'))

            const dirty = await send(port, '/api/verify')
            assert.equal(dirty.status, 200)
            assert.equal(dirty.body.inGit, true)
            assert.deepEqual(dirty.body.added, ['src/orphan.ts'])
            assert.deepEqual(dirty.body.modified, ['src/base.ts', 'src/top.ts', 'src/unplaced.ts'])
            assert.deepEqual(dirty.body.deleted, ['src/removed.ts'])
            assert.deepEqual(dirty.body.edgesAdded, [['src/base.ts', 'src/top.ts'], ['src/top.ts', 'src/base.ts']])
            assert.deepEqual(dirty.body.edgesRemoved, [['src/top.ts', 'src/helper.ts']])
            assert.deepEqual(dirty.body.newBreaks, [['src/base.ts', 'src/top.ts']])
            assert.deepEqual(dirty.body.orphans, ['src/orphan.ts'])
            assert.deepEqual(dirty.body.unplacedChanged, ['src/orphan.ts', 'src/unplaced.ts'])

            const boot = await send(port, '/api/bootstrap')
            assert.equal(boot.status, 200)
            assert.deepEqual(boot.body.verify.newBreaks, [['src/base.ts', 'src/top.ts']])
            assert.deepEqual(boot.body.verify.orphans, ['src/orphan.ts'])
        }
        finally { await stop() }
    }
    finally { await removeTemp(repoRoot, publicRoot) }

    const plain = await makeRepo({ 'a.ts': 'export const a = 1\n' }, 'codespace-verify-plain-')
    const plainPublic = await makeTemp('codespace-verify-plain-pub-')
    try
    {
        const { port, stop } = await startServer(plain, plainPublic)
        try
        {
            const res = await send(port, '/api/verify')
            assert.equal(res.status, 200)
            assert.equal(res.body.inGit, false)
            assert.deepEqual(res.body.added, [])
            assert.deepEqual(res.body.edgesAdded, [])
        }
        finally { await stop() }
    }
    finally { await removeTemp(plain, plainPublic) }
})
