import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ActivityRelay, LatestSentence, ParseActivity, PathsInCommand, RelativePath, ResultText, SearchResultPaths, ToolActivity } from '../../src/agent/Activity.ts'
import { Chat } from '../../src/agent/Chat.ts'
import { HookActivity, HookRoot, RunHookAsync } from '../../src/cli/Hook.ts'
import { MaxActivityText, type IActivity } from '../../public/data/activity.ts'
import { ChatSettings, makeRepo, makeTemp, removeTemp, request, send, startServer, waitFor, watchStream } from '../support.ts'

const Root = '/repo'
const Known = new Set(['src/a.ts', 'src/b.ts', 'docs/x.md'])

test('A path is made relative to the repository, whether it came absolute or relative, and dropped when outside it', () =>
{
    assert.equal(RelativePath(Root, '/repo/src/a.ts'), 'src/a.ts')
    assert.equal(RelativePath(Root, 'src/a.ts'), 'src/a.ts')
    assert.equal(RelativePath(Root, './src/../src/a.ts'), 'src/a.ts')
    assert.equal(RelativePath(Root, '/etc/passwd'), null)
    assert.equal(RelativePath(Root, '../other/a.ts'), null)
    assert.equal(RelativePath(Root, '/repo'), null)
    assert.equal(RelativePath(Root, ''), null)
    assert.equal(RelativePath(Root, 42), null)
})

test('A tool call maps to a kind and the files it names, kept only when they are real files', () =>
{
    assert.deepEqual(ToolActivity('read', { path: '/repo/src/a.ts' }, Root, Known), { kind: 'read', paths: ['src/a.ts'], text: '' })
    assert.deepEqual(ToolActivity('Edit', { file_path: 'src/b.ts' }, Root, Known), { kind: 'edit', paths: ['src/b.ts'], text: '' })
    assert.deepEqual(ToolActivity('write', { path: 'src/new.ts' }, Root, Known), { kind: 'edit', paths: [], text: '' })
    assert.deepEqual(ToolActivity('grep', { pattern: 'Foo', path: 'src' }, Root, Known), { kind: 'search', paths: [], text: 'Foo' })
    assert.deepEqual(ToolActivity('ls', { path: '/elsewhere' }, Root, Known), { kind: 'search', paths: [], text: '' })
    assert.equal(ToolActivity('read', { path: '/etc/passwd' }, Root, Known)!.paths.length, 0)
    assert.deepEqual(ToolActivity('bash', { command: 'cat src/a.ts docs/x.md | wc -l' }, Root, Known), { kind: 'run', paths: ['src/a.ts', 'docs/x.md'], text: 'cat src/a.ts docs/x.md | wc -l' })
    assert.equal(ToolActivity('web_search', {}, Root, Known), null)
    assert.deepEqual(ToolActivity('Read', { file_path: '/repo/src/nope.ts' }, Root, null)!.paths, ['src/nope.ts'], 'unchecked paths are kept for the server to check')
})

test('Paths in a command are the words that are files; without a file list, the words that look like paths', () =>
{
    assert.deepEqual(PathsInCommand('git diff --stat src/a.ts "src/b.ts" nothing', Root, Known), ['src/a.ts', 'src/b.ts'])
    assert.deepEqual(PathsInCommand('node --check=src/a.ts', Root, Known), ['src/a.ts'])
    assert.deepEqual(PathsInCommand('npm run build /etc/hosts', Root, null), [])
    assert.deepEqual(PathsInCommand('sed -n 1,5p src/a.ts', Root, null), ['src/a.ts'])
})

test('A search result names files as path:line, as bare paths, or with content after the line', () =>
{
    const text = ['src/a.ts:12:  const x = 1', 'src/b.ts:3', '  docs/x.md', 'src/zzz.ts:1:gone', 'plain words', 'src/a.ts:40:again'].join('\n')
    assert.deepEqual(SearchResultPaths(text, Root, Known), ['src/a.ts', 'src/b.ts', 'docs/x.md'])
    const many = new Set(Array.from({ length: 80 }, (_, index) => `f${index}.ts`))
    assert.equal(SearchResultPaths([...many].join('\n'), Root, many).length, 50, 'capped at fifty')
    assert.equal(ResultText({ content: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }] }), 'a\n\nb')
    assert.equal(ResultText('plain'), 'plain')
    assert.equal(ResultText(undefined), '')
})

test('The latest sentence is the last one finished, and a sentence still being written is left out', () =>
{
    assert.equal(LatestSentence('I will read the file. Then I will'), 'I will read the file.')
    assert.equal(LatestSentence('First. Second sentence here.'), 'Second sentence here.')
    assert.equal(LatestSentence('No end yet'), '')
    assert.equal(LatestSentence('A line without a stop\nand more'), 'A line without a stop')
    assert.equal(LatestSentence('See src/a.ts for it. '), 'See src/a.ts for it.')
    assert.ok(LatestSentence('x'.repeat(500) + '.').length <= MaxActivityText)
})

function relayWith(files = [...Known])
{
    const sent: IActivity[] = []
    const clock = { now: 1000 }
    const relay = new ActivityRelay(() => Root, async () => files, (activity) => sent.push(activity), 'chat', () => clock.now)
    return { relay, sent, clock }
}

const delta = (text: string) => ({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: text } })

test('Tool calls become activities in order, and a search adds a second one with the files it found', async () =>
{
    const { relay, sent } = relayWith()
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/a.ts' } })
    relay.Handle({ type: 'tool_execution_start', toolName: 'grep', args: { pattern: 'x' } })
    relay.Handle({ type: 'tool_execution_end', toolName: 'grep', isError: false, result: { content: [{ type: 'text', text: 'src/b.ts:1:x\ndocs/x.md:2:x' }] } })
    relay.Handle({ type: 'tool_execution_end', toolName: 'read', isError: false, result: { content: [] } })
    await relay.Idle()
    assert.deepEqual(sent.map((a) => [a.kind, a.paths, a.text]), [['read', ['src/a.ts'], ''], ['search', [], 'x'], ['search', ['src/b.ts', 'docs/x.md'], '']])
    assert.ok(sent.every((a) => a.agent === 'chat'))
})

test('What the agent says is sent as its latest finished sentence, at most once in 700 ms, and flushed at a tool call and at the end', async () =>
{
    const { relay, sent, clock } = relayWith()
    relay.Handle(delta('Let me look. '))
    relay.Handle(delta('Then I will '))
    clock.now += 100
    relay.Handle(delta('read it. '))
    clock.now += 800
    relay.Handle(delta('Now reading.'))
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/a.ts' } })
    relay.Handle(delta('All done.'))
    relay.End()
    await relay.Idle()
    assert.deepEqual(sent.map((a) => `${a.kind}:${a.text}`), ['say:Let me look.', 'say:Now reading.', 'read:', 'say:All done.', 'end:'])
})

test('A repeated sentence is not sent twice, and a failed file list drops only that event', async () =>
{
    let fail = true
    const sent: IActivity[] = []
    const relay = new ActivityRelay(() => Root, async () => { if (fail) { fail = false; throw new Error('down') } return [...Known] }, (a) => sent.push(a))
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/a.ts' } })
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/b.ts' } })
    await relay.Idle()
    assert.deepEqual(sent.map((a) => a.paths), [['src/b.ts']])
})

test('An outside agent\'s activity is validated: kind, text length, and paths checked against the files', () =>
{
    const parsed = ParseActivity({ agent: 'claude-code', kind: 'narrate', text: 'x'.repeat(900), paths: ['src/a.ts', '/repo/src/b.ts', 'nope.ts', '/etc/passwd', 'src/a.ts'] }, Root, Known, 5)
    assert.equal(parsed.activity.kind, 'narrate')
    assert.equal(parsed.activity.agent, 'claude-code')
    assert.equal(parsed.activity.text.length, MaxActivityText)
    assert.equal(parsed.activity.at, 5)
    assert.deepEqual(parsed.activity.paths, ['src/a.ts', 'src/b.ts'])
    assert.deepEqual(parsed.unknown, ['nope.ts', '/etc/passwd'])
    assert.equal(ParseActivity({ kind: 'end' }, Root, Known, 1).activity.agent, 'agent')
    assert.throws(() => ParseActivity({ kind: 'dance' }, Root, Known, 1), /kind must be/)
    assert.throws(() => ParseActivity({ kind: 'say', text: 5 }, Root, Known, 1), /text must be/)
    assert.throws(() => ParseActivity({ kind: 'read', paths: 'src/a.ts' }, Root, Known, 1), /paths must be/)
})

test('A Claude Code hook payload maps like a tool call, and the repository comes from the options, then the payload', () =>
{
    const payload = { tool_name: 'Edit', tool_input: { file_path: '/work/app/src/a.ts' }, cwd: '/work/app' }
    assert.deepEqual(HookActivity(payload, '/work/app'), { kind: 'edit', paths: ['src/a.ts'], text: '' })
    assert.deepEqual(HookActivity({ tool_name: 'Grep', tool_input: { pattern: 'Foo', path: '/work/app/src' } }, '/work/app'), { kind: 'search', paths: ['src'], text: 'Foo' })
    assert.deepEqual(HookActivity({ tool_name: 'Bash', tool_input: { command: 'npm test src/a.ts' } }, '/work/app')!.paths, ['src/a.ts'])
    assert.equal(HookActivity({ tool_name: 'TodoWrite', tool_input: {} }, '/work/app'), null)
    assert.equal(HookActivity('nonsense', '/work/app'), null)
    assert.equal(HookRoot(payload, ['--repo', '/given'], {}, '/cwd'), '/given')
    assert.equal(HookRoot(payload, [], { CLAUDE_PROJECT_DIR: '/project' }, '/cwd'), '/project')
    assert.equal(HookRoot(payload, [], {}, '/cwd'), '/work/app')
    assert.equal(HookRoot({}, [], {}, '/cwd'), '/cwd')
})

test('The hook never fails: bad input and a server that is not there both exit 0', async () =>
{
    assert.equal(await RunHookAsync([], 'not json'), 0)
    assert.equal(await RunHookAsync(['--server', 'http://127.0.0.1:1'], JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '/x/a.ts' } })), 0)
})

test('POST /api/activity draws on the map, GET /api/activity returns the turn, and a new turn starts a new trail', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'export const b = 1\n' }, 'codespace-activity-')
    const publicRoot = await makeTemp('codespace-activity-public-')
    await writeFile(join(publicRoot, 'index.html'), '<!doctype html>')
    const { port, stop } = await startServer(root, publicRoot)
    const messages: string[] = []
    const stream = watchStream(port, '/api/view/events', messages)
    stream.end()
    try
    {
        await waitFor(() => messages.length > 0)
        const empty = await send(port, '/api/activity')
        assert.deepEqual(empty.body, { trail: [], live: false })

        const posted = await request(port, 'POST', '/api/activity', { agent: 'claude-code', kind: 'read', paths: ['src/a.ts', 'src/missing.ts'], text: 'Reading a' })
        assert.equal(posted.status, 200)
        assert.deepEqual(posted.body, { ok: true, paths: 1, unknown: ['src/missing.ts'] })
        await waitFor(() => messages.some((message) => message.includes('"type":"activity"') && message.includes('claude-code')))

        const now = await send(port, '/api/activity')
        assert.equal(now.body.live, true)
        assert.equal(now.body.trail.length, 1)
        assert.deepEqual(now.body.trail[0].paths, ['src/a.ts'])

        await request(port, 'POST', '/api/activity', { kind: 'end' })
        const done = await send(port, '/api/activity')
        assert.equal(done.body.live, false)
        assert.equal(done.body.trail.length, 2, 'a finished turn is kept until the next one starts')

        await request(port, 'POST', '/api/activity', { kind: 'narrate', text: 'Next turn.', paths: ['src/b.ts'] })
        const next = await send(port, '/api/activity')
        assert.deepEqual(next.body.trail.map((a: IActivity) => a.kind), ['narrate'])

        assert.equal((await request(port, 'POST', '/api/activity', { kind: 'dance' })).status, 400)
        assert.equal((await request(port, 'POST', '/api/activity', { kind: 'read' }, { Host: 'example.com' })).status, 403)
        assert.equal((await send(port, '/api/activity', { Host: 'example.com' })).status, 403)
    }
    finally { stream.destroy(); await stop(); await removeTemp(root, publicRoot) }
})

test('The chat sends an end activity when its reply finishes', async () =>
{
    const agentDir = await makeTemp('codespace-chat-activity-')
    const sent: IActivity[] = []
    const session = { sessionId: 's', messages: [], prompt: async () => undefined, abort: async () => undefined, dispose: () => undefined, subscribe: () => undefined, agent: { state: { errorMessage: undefined } } }
    const chat = new Chat(() => Root, { mapUrl: 'http://localhost:5199', cli: '/cs/Cli.ts' }, () => undefined, () => ChatSettings, {
        agentDir, openSession: async () => session as never, activity: (activity) => sent.push(activity), files: async () => [...Known],
    })
    try
    {
        await chat.SendAsync('hello')
        await waitFor(() => sent.some((activity) => activity.kind === 'end'))
        assert.equal(sent[sent.length - 1]!.agent, 'chat')
    }
    finally { await removeTemp(agentDir) }
})
