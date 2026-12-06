import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ActivityRelay, IsDuplicate, IsEmptyActivity, LatestSentence, MapToolCall, MatchKnown, ParseActivity, PathsInCommand, RelativePath, ResultText, SearchResultPaths, StripCd } from '../../src/agent/Activity.ts'
import { View } from '../../src/server/View.ts'
import { Chat } from '../../src/agent/Chat.ts'
import { MaxActivityText, type IActivity } from '../../public/data/activity.ts'
import { ChatSettings, FakeSession, makePublicRoot, makeRepo, makeTemp, removeTemp, request, send, startServer, waitFor, watchStream } from '../support.ts'

const Root = '/repo'
const Known = new Set(['src/a.ts', 'src/b.ts', 'docs/x.md'])

function ToolActivity(tool: string, args: unknown, root: string, known: ReadonlySet<string> | null, cwd: string = root)
{
    const mapped = MapToolCall({ tool, args }, root, known, cwd)
    return mapped === null ? null : { kind: mapped.kind, paths: mapped.paths, text: mapped.text }
}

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
    assert.deepEqual(ToolActivity('edit', { path: 'src/b.ts' }, Root, Known), { kind: 'edit', paths: ['src/b.ts'], text: '' })
    assert.deepEqual(ToolActivity('write', { path: 'src/new.ts' }, Root, Known), { kind: 'edit', paths: [], text: '' })
    assert.deepEqual(ToolActivity('grep', { pattern: 'Foo', path: 'src' }, Root, Known), { kind: 'search', paths: ['src/'], text: 'Foo' })
    assert.deepEqual(ToolActivity('ls', { path: '/elsewhere' }, Root, Known), { kind: 'search', paths: [], text: '' })
    assert.equal(ToolActivity('read', { path: '/etc/passwd' }, Root, Known)!.paths.length, 0)
    assert.deepEqual(ToolActivity('bash', { command: 'cat src/a.ts docs/x.md | wc -l' }, Root, Known), { kind: 'run', paths: ['src/a.ts', 'docs/x.md'], text: 'cat src/a.ts docs/x.md | wc -l' })
    assert.equal(ToolActivity('web_search', {}, Root, Known), null)
    assert.deepEqual(ToolActivity('read', { path: '/repo/src/nope.ts' }, Root, null)!.paths, ['src/nope.ts'], 'unchecked paths are kept for the server to check')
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

function RelayWith(files = [...Known])
{
    const sent: IActivity[] = []
    const clock = { now: 1000 }
    const relay = new ActivityRelay(() => Root, async () => new Set(files), (activity) => sent.push(activity), 'chat', () => clock.now)
    return { relay, sent, clock }
}

const TextDelta = (text: string) => ({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: text } })

test('Tool calls become activities in order, and a search adds a second one with the files it found', async () =>
{
    const { relay, sent } = RelayWith()
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/a.ts' } })
    relay.Handle({ type: 'tool_execution_start', toolName: 'grep', args: { pattern: 'x' } })
    relay.Handle({ type: 'tool_execution_end', toolName: 'grep', isError: false, result: { content: [{ type: 'text', text: 'src/b.ts:1:x\ndocs/x.md:2:x' }] } })
    relay.Handle({ type: 'tool_execution_end', toolName: 'read', isError: false, result: { content: [] } })
    await relay.Idle()
    assert.deepEqual(sent.map((activity) => [activity.kind, activity.paths, activity.text]), [['read', ['src/a.ts'], ''], ['search', [], 'x'], ['search', ['src/b.ts', 'docs/x.md'], '']])
    assert.ok(sent.every((activity) => activity.agent === 'chat'))
})

test('What the agent says is sent as its latest finished sentence, once per sentence, and flushed at a tool call and at the end', async () =>
{
    const { relay, sent, clock } = RelayWith()
    relay.Handle(TextDelta('Let me look. '))
    relay.Handle(TextDelta('Then I will '))
    clock.now += 100
    relay.Handle(TextDelta('read it. '))
    clock.now += 800
    relay.Handle(TextDelta('Now reading.'))
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/a.ts' } })
    relay.Handle(TextDelta('All done.'))
    relay.End()
    await relay.Idle()
    assert.deepEqual(sent.map((activity) => `${activity.kind}:${activity.text}`), ['say:Let me look.', 'say:Then I will read it.', 'say:Now reading.', 'read:', 'say:All done.', 'end:'])
})

test('A repeated sentence is not sent twice, and a failed file list drops only that event', async () =>
{
    let fail = true
    const sent: IActivity[] = []
    const relay = new ActivityRelay(
        () => Root,
        async () =>
        {
            if (fail)
            {
                fail = false
                throw new Error('down')
            }
            return Known
        },
        (activity) => sent.push(activity),
    )
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/a.ts' } })
    relay.Handle({ type: 'tool_execution_start', toolName: 'read', args: { path: 'src/b.ts' } })
    await relay.Idle()
    assert.deepEqual(sent.map((activity) => activity.paths), [['src/b.ts']])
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

test('POST /api/activity draws on the map, GET /api/activity returns the turn, and a new turn starts a new trail', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'export const b = 1\n' }, 'codespace-activity-')
    const publicRoot = await makePublicRoot('codespace-activity-public-', '<!doctype html>')
    const { port, stop } = await startServer(root, publicRoot)
    const messages: string[] = []
    const stream = watchStream(port, '/api/view/events', messages)
    stream.end()
    try
    {
        await waitFor(() => messages.length > 0)
        const empty = await send(port, '/api/activity')
        assert.deepEqual(empty.body, { trail: [], live: false, agents: [] })

        const posted = await request(port, 'POST', '/api/activity', { agent: 'claude-code', kind: 'read', paths: ['src/a.ts', 'src/missing.ts'], text: 'Reading a' })
        assert.equal(posted.status, 200)
        assert.deepEqual(posted.body, { ok: true, kind: 'read', paths: 1, folders: 0, unknown: ['src/missing.ts'] })
        await waitFor(() => messages.some((message) => message.includes('"type":"activity"') && message.includes('claude-code')))

        const now = await send(port, '/api/activity')
        assert.equal(now.body.live, true)
        assert.equal(now.body.trail.length, 1)
        assert.deepEqual(now.body.trail[0].paths, ['src/a.ts'])

        await request(port, 'POST', '/api/activity', { agent: 'claude-code', kind: 'end' })
        const done = await send(port, '/api/activity')
        assert.equal(done.body.live, false)
        assert.equal(done.body.trail.length, 2, 'a finished turn is kept until the next one starts')

        await request(port, 'POST', '/api/activity', { agent: 'claude-code', kind: 'narrate', text: 'Next turn.', paths: ['src/b.ts'] })
        const next = await send(port, '/api/activity')
        assert.deepEqual(next.body.trail.map((activity: IActivity) => activity.kind), ['narrate'])

        const raw = await request(port, 'POST', '/api/activity', { agent: 'host', tool: 'grep', args: { pattern: 'value' }, result: 'src/b.ts:3: value\nnope.ts:1: x' })
        assert.deepEqual(raw.body, { ok: true, kind: 'search', paths: 1, folders: 0, unknown: [] })
        const dropped = await request(port, 'POST', '/api/activity', { agent: 'host', tool: 'web_search', args: {} })
        assert.deepEqual(dropped.body, { ok: true, kind: null, paths: 0, folders: 0, unknown: [], dropped: true })
        const partial = await request(port, 'POST', '/api/activity', { agent: 'host', kind: 'say', text: 'Not finished yet' })
        assert.equal(partial.body.dropped, true)
        const said = await request(port, 'POST', '/api/activity', { agent: 'host', kind: 'say', text: 'First done. Second is still' })
        assert.equal(said.body.dropped, undefined)
        assert.equal((await send(port, '/api/activity?agent=host')).body.trail.at(-1).text, 'First done.')

        assert.equal((await request(port, 'POST', '/api/activity', { kind: 'dance' })).status, 400)
        assert.equal((await request(port, 'POST', '/api/activity', { kind: 'read' }, { Host: 'example.com' })).status, 403)
        assert.equal((await send(port, '/api/activity', { Host: 'example.com' })).status, 403)
    }
    finally
    {
        stream.destroy()
        await stop()
        await removeTemp(root, publicRoot)
    }
})

test('The chat sends an end activity when its reply finishes', async () =>
{
    const agentDir = await makeTemp('codespace-chat-activity-')
    const sent: IActivity[] = []
    const session = FakeSession(async () => undefined)
    const chat = new Chat(() => Root, { mapUrl: 'http://localhost:5199', cli: '/cs/Cli.ts' }, () => undefined, () => ChatSettings, {
        agentDir, openSession: async () => session as never, activity: (activity) => sent.push(activity), files: async () => Known,
    })
    try
    {
        await chat.SendAsync('hello')
        await waitFor(() => sent.some((activity) => activity.kind === 'end'))
        assert.equal(sent[sent.length - 1]!.agent, 'chat')
    }
    finally
    {
        await removeTemp(agentDir)
    }
})

const MakeActivity = (kind: IActivity['kind'], paths: string[], text: string, at: number, agent = 'claude-code'): IActivity => ({ agent, kind, paths, text, at })

test('A leading cd is taken off a command, and the command\'s relative paths follow it', () =>
{
    assert.equal(StripCd('cd /repo && sed -n 1,5p src/a.ts'), 'sed -n 1,5p src/a.ts')
    assert.equal(StripCd('cd "/my repo" && cd src && ls'), 'ls')
    assert.equal(StripCd('echo cd /repo && ls'), 'echo cd /repo && ls')
    assert.equal(ToolActivity('bash', { command: 'cd /repo && sed -n 1,5p src/a.ts' }, Root, Known)!.text, 'sed -n 1,5p src/a.ts')
    assert.equal(ParseActivity({ kind: 'run', text: 'cd /repo/src && cat a.ts' }, Root, Known, 1).activity.text, 'cat a.ts')
    assert.deepEqual(PathsInCommand('cd /repo/src && cat a.ts', Root, Known), ['src/a.ts'])
    assert.deepEqual(PathsInCommand('cd /repo/src && cat a.ts', Root, null), ['src/a.ts'])
    assert.deepEqual(PathsInCommand('cd /repo && sed -n 1,5p src/a.ts', Root, null), ['src/a.ts'], 'the repository itself is not a file')
})

test('A tool call resolves relative paths against its cwd, then makes them relative to the repository', () =>
{
    assert.deepEqual(ToolActivity('bash', { command: 'cat a.ts ../docs/x.md /etc/hosts' }, '/repo', null, '/repo/src')!.paths, ['src/a.ts', 'docs/x.md'])
    assert.deepEqual(ToolActivity('read', { path: 'a.ts' }, '/repo', null, '/repo/src')!.paths, ['src/a.ts'])
    assert.deepEqual(ToolActivity('read', { path: 'a.ts' }, '/repo', null)!.paths, ['a.ts'])
})

test('A path that is only a basename or a tail matches the one known file ending in it, and nothing when it is ambiguous', () =>
{
    const known = new Set(['src/server/Server.ts', 'src/cli/Cli.ts', 'tests/server/Server.test.ts', 'src/a/index.ts', 'src/b/index.ts'])
    assert.equal(MatchKnown('Server.ts', known), 'src/server/Server.ts')
    assert.equal(MatchKnown('server/Server.ts', known), 'src/server/Server.ts')
    assert.equal(MatchKnown('./Cli.ts', known), 'src/cli/Cli.ts')
    assert.equal(MatchKnown('src/cli/Cli.ts', known), 'src/cli/Cli.ts')
    assert.equal(MatchKnown('index.ts', known), null, 'two files end in it')
    assert.equal(MatchKnown('erver.ts', known), null, 'only whole segments')
    assert.equal(MatchKnown('src', known), null)
    assert.equal(MatchKnown('../Cli.ts', known), null)
    assert.deepEqual(ParseActivity({ kind: 'read', paths: ['Cli.ts', 'index.ts', '/repo/src/cli/Cli.ts'] }, Root, known, 1), { activity: { agent: 'agent', kind: 'read', paths: ['src/cli/Cli.ts'], text: '', at: 1 }, unknown: ['index.ts'] })
    assert.deepEqual(ToolActivity('read', { path: 'Server.ts' }, Root, known)!.paths, ['src/server/Server.ts'])
    assert.deepEqual(PathsInCommand('sed -n 1,5p Server.ts', Root, known), ['src/server/Server.ts'])
})

test('An activity with a file kind and no files and no words is noise, and so is the same one again within two seconds', () =>
{
    for (const kind of ['read', 'search', 'edit', 'run'] as const)
    {
        assert.equal(IsEmptyActivity(MakeActivity(kind, [], '', 0)), true)
    }
    assert.equal(IsEmptyActivity(MakeActivity('run', [], 'ls', 0)), false)
    assert.equal(IsEmptyActivity(MakeActivity('read', ['a'], '', 0)), false)
    assert.equal(IsEmptyActivity(MakeActivity('end', [], '', 0)), false)
    assert.equal(IsEmptyActivity(MakeActivity('say', [], '', 0)), false)

    const first = MakeActivity('run', ['src/a.ts'], 'sed -n 1,5p src/a.ts', 1000)
    assert.equal(IsDuplicate(first, MakeActivity('run', ['src/a.ts'], 'sed -n 1,5p src/a.ts', 1500)), true)
    assert.equal(IsDuplicate(first, MakeActivity('run', ['src/a.ts'], 'cd /repo && sed -n 1,5p src/a.ts', 1500)), true, 'one text ends the other')
    assert.equal(IsDuplicate(first, MakeActivity('run', ['src/a.ts'], 'sed -n 1,5p src/a.ts', 3500)), false, 'later than two seconds')
    assert.equal(IsDuplicate(first, MakeActivity('run', ['src/b.ts'], 'sed -n 1,5p src/a.ts', 1500)), false)
    assert.equal(IsDuplicate(first, MakeActivity('read', ['src/a.ts'], 'sed -n 1,5p src/a.ts', 1500)), false)
    assert.equal(IsDuplicate(first, MakeActivity('run', ['src/a.ts'], 'sed -n 1,5p src/a.ts', 1500, 'chat')), false)
    assert.equal(IsDuplicate(first, MakeActivity('run', ['src/a.ts'], 'cat src/a.ts', 1500)), false)
    assert.equal(IsDuplicate(MakeActivity('say', [], 'Hi.', 0), MakeActivity('say', [], 'Hi.', 100)), false, 'a sentence said twice is the relay\'s to judge')
})

test('The view drops the noise before it tells any page, and keeps the first of a duplicate', () =>
{
    const view = new View()
    assert.equal(view.Activity(MakeActivity('run', [], '', 1000)), false)
    assert.equal(view.Activity(MakeActivity('read', ['src/a.ts'], '', 1000)), true)
    assert.equal(view.Activity(MakeActivity('say', [], 'Looking.', 1100)), true)
    assert.equal(view.Activity(MakeActivity('read', ['src/a.ts'], '', 1900)), false, 'a say in between does not hide the duplicate')
    assert.equal(view.Activity(MakeActivity('read', ['src/a.ts'], '', 3500)), true)
    assert.deepEqual(view.Trail(3600).trail.map((activity) => activity.kind), ['read', 'say', 'read'])
})

test('POST /api/activity says when it dropped an activity', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n' }, 'codespace-activity-noise-')
    const publicRoot = await makePublicRoot('codespace-activity-noise-public-', '<!doctype html>')
    const { port, stop } = await startServer(root, publicRoot)
    try
    {
        const empty = await request(port, 'POST', '/api/activity', { kind: 'run', text: '  ' })
        assert.deepEqual(empty.body, { ok: true, kind: 'run', paths: 0, folders: 0, unknown: [], dropped: true })
        const first = await request(port, 'POST', '/api/activity', { kind: 'read', paths: ['a.ts'] })
        assert.deepEqual(first.body, { ok: true, kind: 'read', paths: 1, folders: 0, unknown: [] })
        const again = await request(port, 'POST', '/api/activity', { kind: 'read', paths: ['src/a.ts'] })
        assert.equal(again.body.dropped, true)
        assert.deepEqual((await send(port, '/api/activity')).body.trail.map((activity: IActivity) => activity.paths), [['src/a.ts']])
    }
    finally
    {
        await stop()
        await removeTemp(root, publicRoot)
    }
})

test('The view keeps one row per agent, and a finished agent starting again clears only its own trail', () =>
{
    const view = new View()
    view.Activity(MakeActivity('read', ['src/a.ts'], '', 1000, 'chat'))
    view.Activity(MakeActivity('say', [], 'Reading a.', 1100, 'chat'))
    view.Activity(MakeActivity('edit', ['src/b.ts'], '', 1200, 'claude-code'))
    view.Activity(MakeActivity('end', [], '', 1300, 'chat'))
    const answer = view.Trail(1400)
    assert.deepEqual(answer.agents.map((row) => [row.agent, row.ended, row.path, row.caption]), [['chat', true, 'src/a.ts', 'Reading a.'], ['claude-code', false, 'src/b.ts', '']])
    assert.equal(answer.live, true)
    assert.deepEqual(view.Trail(1400, 'chat').trail.map((activity) => activity.kind), ['read', 'say', 'end'])
    assert.equal(view.Trail(1400, 'chat').live, false)
    assert.equal(view.Trail(1400, 'claude-code').live, true)
    assert.equal(view.Trail(1400, 'nobody').trail.length, 0)
    view.Activity(MakeActivity('read', ['src/b.ts'], '', 5000, 'chat'))
    assert.deepEqual(view.Trail(5100, 'chat').trail.map((activity) => activity.paths[0]), ['src/b.ts'])
    assert.equal(view.Trail(5100, 'claude-code').trail.length, 1, 'the other agent keeps its trail')
})

test('GET /api/activity?agent= answers one agent\'s trail and still lists every agent', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n', 'src/b.ts': 'export const b = 1\n' }, 'codespace-activity-agent-')
    const publicRoot = await makePublicRoot('codespace-activity-agent-public-', '<!doctype html>')
    const { port, stop } = await startServer(root, publicRoot)
    try
    {
        await request(port, 'POST', '/api/activity', { agent: 'one', kind: 'read', paths: ['src/a.ts'] })
        await request(port, 'POST', '/api/activity', { agent: 'two', kind: 'narrate', text: 'Going to b.', paths: ['src/b.ts'] })
        const mine = await send(port, '/api/activity?agent=two')
        assert.deepEqual(mine.body.trail.map((activity: IActivity) => activity.agent), ['two'])
        assert.equal(mine.body.live, true)
        assert.deepEqual(mine.body.agents.map((row: { agent: string }) => row.agent).sort(), ['one', 'two'])
        const none = await send(port, '/api/activity?agent=ghost')
        assert.deepEqual([none.body.trail, none.body.live], [[], false])
    }
    finally
    {
        await stop()
        await removeTemp(root, publicRoot)
    }
})

test('Every tool name and path field the map knows maps to its kind and files', () =>
{
    assert.equal(MapToolCall({ tool: 'read', args: { path: 'src/a.ts' } }, Root, Known)!.kind, 'read')
    for (const tool of ['edit', 'write', 'delete', 'move'])
    {
        assert.equal(MapToolCall({ tool }, Root, Known)!.kind, 'edit', tool)
    }
    for (const tool of ['grep', 'find', 'ls', 'search'])
    {
        assert.equal(MapToolCall({ tool }, Root, Known)!.kind, 'search', tool)
    }
    for (const tool of ['bash', 'run_command', 'execute'])
    {
        assert.equal(MapToolCall({ tool, args: { command: 'cat src/a.ts' } }, Root, Known)!.paths[0], 'src/a.ts', tool)
    }
    assert.deepEqual(MapToolCall({ tool: 'edit', args: { path: '/repo/src/a.ts' } }, Root, Known)!.paths, ['src/a.ts'])
    for (const tool of ['READ', 'multiedit', 'glob', 'mcp__bartleby__read'])
    {
        assert.equal(MapToolCall({ tool }, Root, Known), null, tool)
    }
    assert.equal(MapToolCall({ tool: 'web_search' }, Root, Known), null)
    assert.equal(MapToolCall({ tool: 5 }, Root, Known), null)
})

test('An ACP-style call arrives with its own paths and text, resolved against the cwd and the known files', () =>
{
    const mapped = MapToolCall({ tool: 'edit', paths: ['a.ts', '/repo/src/b.ts', '/etc/x', 'src/ghost.ts'], text: 'Editing', cwd: '/repo/src' }, Root, Known)!
    assert.deepEqual(mapped, { kind: 'edit', paths: ['src/a.ts', 'src/b.ts'], text: 'Editing', unknown: ['/etc/x', 'src/ghost.ts'] })
    const run = MapToolCall({ tool: 'execute', paths: [], text: 'cd /repo && cat src/a.ts docs/x.md' }, Root, Known)!
    assert.deepEqual([run.kind, run.paths, run.text], ['run', ['src/a.ts', 'docs/x.md'], 'cat src/a.ts docs/x.md'])
})

test('A search result adds the files it found, and so does a listing', () =>
{
    const call = { tool: 'grep', args: { pattern: 'Foo' }, result: { content: [{ type: 'text', text: 'src/a.ts:4: Foo\n/repo/docs/x.md:2: Foo' }] } }
    assert.deepEqual(MapToolCall(call, Root, Known)!.paths, ['src/a.ts', 'docs/x.md'])
    assert.deepEqual(MapToolCall({ ...call, tool: 'ls' }, Root, Known)!.paths, ['src/a.ts', 'docs/x.md'])
    assert.deepEqual(SearchResultPaths('a.ts:1: x', Root, new Set(['src/a.ts'])), ['src/a.ts'], 'a unique tail is matched')
})

test('A raw tool body is parsed by ParseActivity: tool wins over kind, unknown tools are skipped, partial say text is trimmed', () =>
{
    const parsed = ParseActivity({ agent: 'h', kind: 'say', tool: 'read', args: { path: 'src/a.ts' } }, Root, Known, 3)
    assert.deepEqual([parsed.activity.kind, parsed.activity.paths, parsed.skip], ['read', ['src/a.ts'], undefined])
    assert.equal(ParseActivity({ tool: 'nope' }, Root, Known, 3).skip, true)
    assert.equal(ParseActivity({ kind: 'say', text: 'One. Two. Thr' }, Root, Known, 3).activity.text, 'Two.')
    assert.equal(ParseActivity({ kind: 'say', text: 'unfinished' }, Root, Known, 3).skip, true)
    assert.throws(() => ParseActivity({ tool: 'read', cwd: 4 }, Root, Known, 3), /cwd must be/)
})

test('A say whose sentence has not changed since the agent\'s last say is dropped, until its turn ends', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n' }, 'codespace-say-')
    const publicRoot = await makePublicRoot('codespace-say-public-', '<!doctype html>')
    const { port, stop } = await startServer(root, publicRoot)
    try
    {
        const post = (text: string, kind = 'say') => request(port, 'POST', '/api/activity', { agent: 'bartleby', kind, text })
        for (let times = 0; times < 3; times++)
        {
            await post('Looking at it. Now I will')
        }
        await post('Looking at it. Now I will read. Then')
        const kept = (await send(port, '/api/activity?agent=bartleby')).body.trail
        assert.deepEqual(kept.map((activity: IActivity) => activity.text), ['Looking at it.', 'Now I will read.'])
        await post('', 'end')
        await post('Now I will read.')
        assert.equal((await send(port, '/api/activity?agent=bartleby')).body.trail.at(-1).text, 'Now I will read.')
    }
    finally
    {
        await stop()
        await removeTemp(root, publicRoot)
    }
})

test('A folder of the repository is kept as `folder/`, after the same cwd resolution as a file; the root and a stranger are not', () =>
{
    const Deep = new Set(['src/server/Api.ts', 'src/server/View.ts', 'src/repo/Repo.ts', 'docs/x.md'])
    assert.deepEqual(MapToolCall({ tool: 'grep', args: { pattern: 'x', path: 'src/server' } }, Root, Deep)!.paths, ['src/server/'])
    assert.deepEqual(MapToolCall({ tool: 'ls', args: { path: '/repo/src' } }, Root, Deep)!.paths, ['src/'])
    assert.deepEqual(MapToolCall({ tool: 'find', paths: ['server'], cwd: '/repo/src' }, Root, Deep)!.paths, ['src/server/'], 'relative to the cwd')
    const rootCall = MapToolCall({ tool: 'grep', args: { pattern: 'x', path: '.' } }, Root, Deep)!
    assert.deepEqual([rootCall.paths, rootCall.unknown], [[], []], 'the root is no path and not unknown')
    assert.deepEqual(MapToolCall({ tool: 'grep', args: { pattern: 'x', path: 'nope/dir' } }, Root, Deep)!.unknown, ['nope/dir'])
    assert.deepEqual(MapToolCall({ tool: 'grep', args: { pattern: 'x', path: 'src/ser' } }, Root, Deep)!.paths, [], 'whole segments only')
    assert.deepEqual(PathsInCommand('cd src && grep -rn Foo server', Root, Deep), ['src/server/'])
    assert.deepEqual(MapToolCall({ tool: 'execute', text: 'rg Foo src/server docs/x.md' }, Root, Deep)!.paths, ['src/server/', 'docs/x.md'])
})

test('A folder is not an empty activity, takes a slot of the same cap, and POST /api/activity counts it', () =>
{
    assert.equal(IsEmptyActivity({ agent: 'a', kind: 'search', paths: ['src/'], text: '', at: 1 }), false)
    const parsed = ParseActivity({ kind: 'search', paths: ['src', 'src/a.ts', 'src/ghost'] }, Root, Known, 1)
    assert.deepEqual(parsed.activity.paths, ['src/', 'src/a.ts'])
    assert.deepEqual(parsed.unknown, ['src/ghost'])
})

test('A run of grep, rg, find, or ls reads the files from its output, from the folder it ran in', () =>
{
    const result = { content: [{ type: 'text', text: 'a.ts:3:Foo\nb.ts:1:Foo' }] }
    const mapped = MapToolCall({ tool: 'execute', text: 'cd src && grep -rn Foo .', result }, Root, Known)!
    assert.deepEqual(mapped.paths, ['src/', 'src/a.ts', 'src/b.ts'], 'the . it searched is the folder it cd-ed into')
    assert.deepEqual(MapToolCall({ tool: 'bash', args: { command: 'find src -name "*.ts"' }, result: 'src/a.ts\nsrc/b.ts\n' }, Root, Known)!.paths, ['src/', 'src/a.ts', 'src/b.ts'])
    assert.deepEqual(MapToolCall({ tool: 'bash', args: { command: 'cat docs/x.md' }, result: 'src/a.ts:1: x' }, Root, Known)!.paths, ['docs/x.md'], 'only a search command is read')
    assert.deepEqual(MapToolCall({ tool: 'search', paths: ['src'], result: 'src/b.ts:1: x' }, Root, Known)!.paths, ['src/', 'src/b.ts'], 'an ACP-form search reads its result')
})
