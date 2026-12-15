import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MapTools, type IMapTool } from '../../src/server/Tools.ts'
import { makePublicRoot, makeRepo, makeTemp, removeTemp, request, send, startServer } from '../support.ts'

function BuildToolsRepo(): Promise<string>
{
    return makeRepo({
        'src/a.ts': "import { b } from './b.ts'\nexport const a = b\n",
        'src/b.ts': 'export const b = 1\n',
        'package-lock.json': '{}\n',
        '.codespace/architecture.json': JSON.stringify({
            layers: ['base', 'top'],
            subsystems: { core: { folders: ['src'] } },
            files: {},
            data: { 'The value': { summary: 'The number a and b share.', layer: 'base', files: ['src/b.ts'] } },
            operations: {
                'Share the value': {
                    summary: 'Reads b and hands it to a.',
                    files: ['src/a.ts'],
                    reads: ['The value'], writes: [],
                    steps: [{ text: 'Read b.', files: ['src/b.ts'] }],
                    rules: [],
                },
            },
        }),
    }, 'codespace-tools-repo-')
}

function ArgumentsFor(tool: IMapTool, other: string): Record<string, unknown>
{
    switch (tool.name)
    {
        case 'switch_repo': return { path: other }
        case 'source': return { path: 'src/a.ts' }
        case 'diff': return { path: 'src/a.ts' }
        case 'blocks': return { path: 'src/a.ts' }
        case 'block_outline': return { path: 'src/a.ts' }
        case 'graph': return { folder: 'src' }
        case 'show': return { trace: true, title: 'A route', files: [{ path: 'src/a.ts', note: 'First.' }, { path: 'src/b.ts', note: 'Second.' }] }
        case 'explain': return { title: 'The value', note: 'How b reaches a.', marks: [{ id: 'a', shape: 'sphere', means: 'The shared value.', at: { file: 'src/b.ts' } }] }
        case 'neighbours': return { path: 'src/a.ts', depth: 1 }
        case 'file_context': return { path: 'src/a.ts' }
        case 'tour': return { draft: true }
        case 'save_flow': return { flow: { name: 'Tool test', title: 'A flow', trace: true, files: [{ path: 'src/a.ts', note: 'First.' }, { path: 'src/b.ts', note: 'Second.' }] } }
        case 'show_flow': case 'delete_flow': return { name: 'Tool test' }
        case 'isolate': return { files: ['src/a.ts'] }
        case 'select': return { files: ['src/a.ts', 'src/b.ts'] }
        case 'focus': return { path: 'src' }
        case 'open': return { kind: 'operation', name: 'Share the value' }
        case 'narrate': return { text: 'Reading the value.', paths: ['src/b.ts', 'src/nowhere.ts'] }
        case 'report_activity': return { kind: 'read', paths: ['src/b.ts', 'src/nowhere.ts'], text: 'Reading the value.', agent: 'claude-code' }
        case 'lens': return { lens: 'churn' }
        case 'filter': return { subsystems: ['core'], layers: ['base'] }
        case 'save_operation': return { name: 'Serves the file', summary: 'Answers with the value.', files: ['src/a.ts'], reads: ['The value'], steps: [{ text: 'Read the value.', files: ['src/b.ts'] }] }
        case 'save_data': return { name: 'The answer', summary: 'What the server answers with.', layer: 'top', files: ['src/a.ts'] }
        case 'save_subsystem': return { name: 'metadata', summary: 'The map\u2019s own records.', folders: ['.codespace'] }
        case 'save_system': return { name: 'Map', summary: 'The map and its parts.', subsystems: ['core'] }
        case 'next': case 'refine': return { size: 2 }
        case 'apply': return { files: { 'src/b.ts': { summary: 'The value.', layer: 'base', tags: ['core'] } } }
        default: return {}
    }
}

function CallTool(port: number, tool: IMapTool, args: Record<string, unknown>): ReturnType<typeof send>
{
    if (tool.method === 'GET')
    {
        const query = new URLSearchParams(Object.entries(args).map(([name, value]) => [name, String(value)])).toString()
        return send(port, query === '' ? tool.path : `${tool.path}?${query}`)
    }

    return request(port, 'POST', tool.path, { ...args, ...tool.fixed })
}

test('Every tool has a unique name, a description, and arguments that fit its schema', () =>
{
    const names = MapTools.map((tool) => tool.name)
    assert.equal(new Set(names).size, names.length, 'no two tools share a name')

    for (const tool of MapTools)
    {
        assert.match(tool.name, /^[a-z]+(_[a-z]+)*$/)
        assert.ok(tool.description.length > 10, `${tool.name} says what it is for`)
        assert.equal(tool.parameters.type, 'object')
        assert.equal(tool.writes, tool.method === 'POST', `${tool.name} writes exactly when it is a POST`)

        for (const name of tool.parameters.required ?? [])
        {
            assert.ok(name in tool.parameters.properties, `${tool.name} requires a property it declares`)
        }

        for (const name of Object.keys(ArgumentsFor(tool, '')))
        {
            assert.ok(name in tool.parameters.properties, `${tool.name} takes ${name}`)
        }
    }
})

test('The map serves its tool list, and every tool answers through the real server', async () =>
{
    const root = await BuildToolsRepo()
    const other = await makeRepo({ 'other.ts': 'export {}\n' }, 'codespace-tools-other-')
    const publicRoot = await makePublicRoot('codespace-tools-public-')
    const { port, stop } = await startServer(root, publicRoot)
    try
    {
        const listed = await send(port, '/api/tools')
        assert.equal(listed.status, 200)
        assert.equal(listed.body.version, 1)
        assert.equal(listed.body.repoQuery.name, 'repo')
        assert.deepEqual(listed.body.tools, JSON.parse(JSON.stringify(MapTools)))

        // Switching repositories is last, so every other tool reads the test repository.
        const ordered = [...MapTools.filter((tool) => tool.name !== 'switch_repo'), ...MapTools.filter((tool) => tool.name === 'switch_repo')]
        for (const tool of ordered)
        {
            const answer = await CallTool(port, tool, ArgumentsFor(tool, other))
            assert.equal(answer.status, 200, `${tool.name} answers: ${answer.text.slice(0, 200)}`)
        }

        // What the design tools wrote is saved in the repository, so the map draws it afterwards.
        const saved = JSON.parse(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'))
        assert.equal(saved.operations['Serves the file'].steps[0].text, 'Read the value.', 'a saved operation is kept')
        assert.deepEqual(saved.operations['Serves the file'].reads, ['The value'])
        assert.equal(saved.data['The answer'].layer, 'top', 'a saved data entry is kept')
        assert.deepEqual(saved.subsystems.metadata.folders, ['.codespace'], 'a saved subsystem is kept')
        assert.deepEqual(saved.systems.Map.subsystems, ['core'], 'a saved system is kept')
    }
    finally { await stop(); await removeTemp(root, other, publicRoot) }
})

test('Next over HTTP settles generated files and hands out the rest, and apply takes them off the list', async () =>
{
    const root = await BuildToolsRepo()
    const publicRoot = await makeTemp('codespace-tools-public-')
    const { port, stop } = await startServer(root, publicRoot)
    try
    {
        const next = await request(port, 'POST', '/api/ingest/next', { size: 40 })
        assert.equal(next.status, 200)
        assert.match(next.body.guide, /Describe this repository/, 'next carries the guide while work remains')
        assert.deepEqual(next.body.files.map((file: { path: string }) => file.path).sort(), ['src/a.ts', 'src/b.ts'])
        const written = JSON.parse(await readFile(join(root, '.codespace', 'architecture.json'), 'utf8'))
        assert.ok(written.files['package-lock.json'].summary, 'the lockfile is settled with a summary')

        const entry = { layer: 'base', tags: ['core'] }
        const applied = await request(port, 'POST', '/api/architecture', { files: { 'src/a.ts': { ...entry, summary: 'Uses b.' }, 'src/b.ts': { ...entry, summary: 'The value.' } } })
        assert.equal(applied.status, 200)
        const after = await request(port, 'POST', '/api/ingest/next', {})
        assert.deepEqual(after.body.files, [])
        assert.equal(after.body.guide !== undefined, after.body.remaining > 0, 'the guide rides along exactly while work remains')

        // A next from another machine is a write, so it is refused.
        assert.equal((await request(port, 'POST', '/api/ingest/next', {}, { Host: 'example.com' })).status, 403)
    }
    finally { await stop(); await removeTemp(root, publicRoot) }
})
