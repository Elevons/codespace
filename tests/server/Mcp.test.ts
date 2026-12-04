import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CallToolAsync, FetchToolsAsync, ForwardCall, McpTools } from '../../src/mcp/Bridge.ts'
import { MapTools } from '../../src/server/Tools.ts'
import { makeRepo, makeTemp, removeTemp, send, startServer } from '../support.ts'

const tool = (name: string) => MapTools.find((one) => one.name === name)!

test('Every map tool is offered with its name, description, input schema, and whether it only reads', () =>
{
    const offered = McpTools(MapTools)
    assert.equal(offered.length, MapTools.length)
    for (const [index, one] of offered.entries())
    {
        assert.equal(one.name, MapTools[index]!.name)
        assert.equal(one.description, MapTools[index]!.description)
        assert.equal(one.inputSchema, MapTools[index]!.parameters)
        assert.equal(one.inputSchema.type, 'object')
        assert.equal(one.annotations.readOnlyHint, !MapTools[index]!.writes)
    }
    assert.ok(offered.some((one) => one.name === 'narrate'))
})

test('A GET sends its arguments as query values and a POST sends the body with its fixed fields; the repository always goes on', () =>
{
    const get = ForwardCall('http://h:1', tool('activity'), { agent: 'chat' }, '/my repo')
    assert.deepEqual([get.method, get.body], ['GET', undefined])
    assert.equal(get.url, 'http://h:1/api/activity?agent=chat&repo=%2Fmy+repo')
    const post = ForwardCall('http://h:1', tool('narrate'), { text: 'Hi.', paths: ['a.ts'] }, '/r')
    assert.equal(post.method, 'POST')
    assert.equal(post.url, 'http://h:1/api/activity?repo=%2Fr')
    assert.deepEqual(JSON.parse(post.body!), { text: 'Hi.', paths: ['a.ts'], kind: 'narrate' })
    assert.equal(ForwardCall('http://h:1', tool('graph'), {}, '/r').url, 'http://h:1/api/graph?repo=%2Fr')
})

test('A call is forwarded to the real server and its answer comes back as text', async () =>
{
    const root = await makeRepo({ 'src/a.ts': 'export const a = 1\n' }, 'codespace-mcp-repo-')
    const publicRoot = await makeTemp('codespace-mcp-public-')
    await writeFile(join(publicRoot, 'index.html'), '<!doctype html>')
    const { port, stop } = await startServer(root, publicRoot)
    const server = `http://127.0.0.1:${port}`
    try
    {
        const list = await FetchToolsAsync(server, root)
        assert.equal(list.tools.length, MapTools.length)
        const narrate = list.tools.find((one) => one.name === 'narrate')!
        const said = await CallToolAsync(server, narrate, { text: 'Reading a.', paths: ['src/a.ts'], agent: 'bridge' }, root)
        assert.equal(said.isError, false)
        assert.deepEqual(JSON.parse(said.text), { ok: true, paths: 1, unknown: [] })
        const activity = await CallToolAsync(server, list.tools.find((one) => one.name === 'activity')!, { agent: 'bridge' }, root)
        const answer = JSON.parse(activity.text)
        assert.equal(answer.trail[0].text, 'Reading a.')
        assert.equal((await send(port, '/api/activity?agent=bridge')).body.trail.length, 1)
        const refused = await CallToolAsync(server, list.tools.find((one) => one.name === 'source')!, { path: 'nope.ts' }, root)
        assert.equal(refused.isError, true)
    }
    finally { await stop(); await removeTemp(root, publicRoot) }
})

test('With no server the bridge says how to start one', async () =>
{
    await assert.rejects(FetchToolsAsync('http://127.0.0.1:1', '/some/repo'), /npm start -- --repo \/some\/repo/)
    const result = await CallToolAsync('http://127.0.0.1:1', tool('activity'), {}, '/some/repo')
    assert.equal(result.isError, true)
    assert.match(result.text, /npm start -- --repo \/some\/repo/)
})
