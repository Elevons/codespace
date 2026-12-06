import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Endpoints, type IEndpoint } from '../../src/server/Endpoints.ts'
import { MapTools } from '../../src/server/Tools.ts'
import { makePublicRoot, makeRepo, removeTemp, send, startServer, waitFor, watchStream } from '../support.ts'

const Marker = 'leak-marker-wq7z'

function RouteKey(endpoint: Pick<IEndpoint, 'method' | 'path'>): string
{
    return `${endpoint.method} ${endpoint.path}`
}

test('Endpoints names every route the server answers, once', async () =>
{
    const keys = Endpoints.map(RouteKey)
    assert.equal(new Set(keys).size, keys.length, 'no route is listed twice')

    const source = (await readFile(join(import.meta.dirname, '..', '..', 'src', 'server', 'Server.ts'), 'utf8'))
        + (await readFile(join(import.meta.dirname, '..', '..', 'src', 'server', 'Api.ts'), 'utf8'))
    const answered = new Set([...source.matchAll(/["'`](\/api\/[A-Za-z0-9/:_-]+)["'`]/g)].map((match) => match[1]!))
    const listed = new Set(Endpoints.map((endpoint) => endpoint.path))

    for (const path of answered)
    {
        assert.ok(listed.has(path), `${path} is answered but not in Endpoints`)
    }

    for (const path of listed)
    {
        assert.ok(answered.has(path), `${path} is in Endpoints but not answered`)
    }

    for (const endpoint of Endpoints)
    {
        if (endpoint.access === 'file')
        {
            assert.ok((endpoint.fileParams ?? []).length > 0, `${RouteKey(endpoint)} names the parameters that hold files`)
        }
        else
        {
            assert.equal(endpoint.fileParams, undefined, `${RouteKey(endpoint)} reads no file a host names`)
        }
    }
})

test('Endpoints agrees with the tool list', () =>
{
    const byKey = new Map(Endpoints.map((endpoint) => [RouteKey(endpoint), endpoint]))

    for (const tool of MapTools)
    {
        const endpoint = byKey.get(RouteKey(tool))
        assert.ok(endpoint !== undefined, `the ${tool.name} tool's route is in Endpoints`)
        if (!tool.writes)
        {
            assert.notEqual(endpoint.access, 'write', `the ${tool.name} tool reads, so its route is not a write`)
        }
    }
})

test('the server lists its endpoints', async () =>
{
    const repoRoot = await makeRepo({ 'src/a.ts': 'export const a = 1\n' }, 'codespace-endpoints-list-')
    const publicRoot = await makePublicRoot('codespace-endpoints-list-public-')
    try
    {
        const { port, stop } = await startServer(repoRoot, publicRoot)
        try
        {
            const listed = await send(port, '/api/endpoints')
            assert.equal(listed.status, 200)
            assert.equal(listed.body.version, 1)
            assert.deepEqual(listed.body.endpoints, JSON.parse(JSON.stringify(Endpoints)))

            // The manifest is not merely echoed: a route it names answers through this same server.
            assert.equal((await send(port, '/api/files')).status, 200, 'a route the manifest names answers')
        }
        finally { await stop() }
    }
    finally { await removeTemp(repoRoot, publicRoot) }
})

test('a route the server does not answer is a 404', async () =>
{
    const repoRoot = await makeRepo({ 'src/a.ts': 'export const a = 1\n' }, 'codespace-endpoints-404-')
    const publicRoot = await makePublicRoot('codespace-endpoints-404-public-')
    try
    {
        const { port, stop } = await startServer(repoRoot, publicRoot)
        try
        {
            const answer = await send(port, '/api/nope')
            assert.equal(answer.status, 404)
        }
        finally { await stop() }
    }
    finally { await removeTemp(repoRoot, publicRoot) }
})

// A host passes a 'read' route on with no file check, and checks only the declared parameters of a
// 'file' route. So a read route must never answer with file text, and a file route must answer only
// with the text of the files its declared parameters name.
test('a read route returns no file text, and a file route only the files it declares', async () =>
{
    const repoRoot = await makeRepo({
        'src/secret.ts': `// ${Marker}\nexport const hidden = '${Marker}'\n`,
        'src/clean.ts': "import { hidden } from './secret.ts'\nexport const shown = hidden\n",
    }, 'codespace-endpoints-leak-')
    const publicRoot = await makePublicRoot('codespace-endpoints-leak-public-')
    try
    {
        const { port, stop } = await startServer(repoRoot, publicRoot)
        try
        {
            for (const endpoint of Endpoints.filter((each) => each.method === 'GET' && (each.access === 'read' || each.access === 'file')))
            {
                const declared = new Set(endpoint.fileParams ?? [])
                const query = new URLSearchParams({ folder: 'src', draft: '1', depth: '2' })
                for (const name of ['path', 'paths', 'file', 'files'])
                {
                    query.set(name, declared.has(name) ? 'src/clean.ts' : 'src/secret.ts')
                }

                const url = `${endpoint.path}?${query}`
                let text: string
                if (endpoint.stream === true)
                {
                    const chunks: string[] = []
                    const watch = watchStream(port, url, chunks)
                    watch.end()
                    await waitFor(() => chunks.length > 0)
                    watch.destroy()
                    text = chunks.join('')
                }
                else
                {
                    const answer = await send(port, url)
                    assert.equal(answer.status, 200, `${RouteKey(endpoint)} answers 200, so the leak check below is real`)
                    text = answer.text
                }

                assert.ok(!text.includes(Marker), `${RouteKey(endpoint)} returned the text of a file it does not declare`)
            }
        }
        finally { await stop() }
    }
    finally { await removeTemp(repoRoot, publicRoot) }
})
