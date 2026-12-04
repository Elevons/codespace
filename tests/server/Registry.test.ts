import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { RunActivityAsync } from '../../src/cli/Activity.ts'
import { ServerAddress } from '../../src/cli/Address.ts'
import { FindServer, ForgetServer, ReadServers, RecordServer, RegistryPath, type IServerEntry } from '../../src/server/Registry.ts'
import { makeTemp, removeTemp } from '../support.ts'

const DeadPid = 2 ** 22 + 12345

const entry = (url: string, root: string, started: string, extra: Partial<IServerEntry> = {}): IServerEntry => ({ url, pid: process.pid, root, repos: [root], started, ...extra })

test('A server records itself, updates its entry in place, and removes it', async () =>
{
    const home = await makeTemp('codespace-registry-')
    const env = { CODESPACE_HOME: home }
    try
    {
        assert.deepEqual(ReadServers(env), [])
        RecordServer(entry('http://localhost:5190', '/a', '2026-01-01T00:00:00Z'), env)
        RecordServer(entry('http://localhost:5190', '/a', '2026-01-01T00:00:00Z', { repos: ['/a', '/b'] }), env)
        const listed = ReadServers(env)
        assert.equal(listed.length, 1, 'one entry per process')
        assert.deepEqual(listed[0]!.repos, ['/a', '/b'])
        assert.equal(RegistryPath(env), join(home, 'servers.json'))
        ForgetServer(process.pid, env)
        assert.deepEqual(ReadServers(env), [])
        assert.deepEqual(JSON.parse(await readFile(RegistryPath(env), 'utf8')), [])
    }
    finally { await removeTemp(home) }
})

test('Readers prune dead processes and a damaged file reads as empty', async () =>
{
    const home = await makeTemp('codespace-registry-prune-')
    const env = { CODESPACE_HOME: home }
    try
    {
        await writeFile(RegistryPath(env), JSON.stringify([entry('http://localhost:1', '/dead', 'x', { pid: DeadPid }), entry('http://localhost:2', '/live', 'y')]))
        assert.deepEqual(ReadServers(env).map((one) => one.root), ['/live'])
        assert.deepEqual(JSON.parse(await readFile(RegistryPath(env), 'utf8')).map((one: IServerEntry) => one.root), ['/live'], 'the file was cleaned')
        await writeFile(RegistryPath(env), '{ not json')
        assert.deepEqual(ReadServers(env), [])
        RecordServer(entry('http://localhost:3', '/c', 'z'), env)
        assert.equal(ReadServers(env).length, 1, 'writing replaces a damaged file')
    }
    finally { await removeTemp(home) }
})

test('The registry lock keeps entries from separate processes', async () =>
{
    const home = await makeTemp('codespace-registry-procs-')
    try
    {
        const script = join(home, 'child.ts')
        await writeFile(script, `import { RecordServer } from ${JSON.stringify(join(import.meta.dirname, '..', '..', 'src', 'server', 'Registry.ts'))}
process.on('message', () => {})
RecordServer({ url: 'http://localhost:' + process.argv[2], pid: process.pid, root: '/r' + process.argv[2], repos: [], started: process.argv[2] }, process.env)
setTimeout(() => process.exit(0), 1500)
`)
        const { spawn } = await import('node:child_process')
        const kids = [1, 2, 3, 4, 5].map((n) => spawn(process.execPath, ['--experimental-transform-types', script, String(n)], { env: { ...process.env, CODESPACE_HOME: home }, stdio: 'ignore' }))
        await new Promise((done) => setTimeout(done, 1000))
        assert.equal(ReadServers({ CODESPACE_HOME: home }).length, 5)
        await Promise.all(kids.map((kid) => new Promise((done) => kid.on('exit', done))))
        assert.equal(ReadServers({ CODESPACE_HOME: home }).length, 0, 'they are gone once their processes are')
    }
    finally { await removeTemp(home) }
})

test('FindServer prefers the newest live server that has the root open, then any live server', () =>
{
    const alive = (pid: number): boolean => pid !== DeadPid
    const entries = [
        entry('http://localhost:1', '/a', '2026-01-01'),
        entry('http://localhost:2', '/b', '2026-03-01', { repos: ['/b', '/a'] }),
        entry('http://localhost:3', '/a', '2026-05-01', { pid: DeadPid }),
        entry('http://localhost:4', '/c', '2026-02-01'),
    ]
    assert.equal(FindServer('/a', entries, alive)?.url, 'http://localhost:2', 'newest live one with /a open, the dead one skipped')
    assert.equal(FindServer('/c', entries, alive)?.url, 'http://localhost:4')
    assert.equal(FindServer('/nowhere', entries, alive)?.url, 'http://localhost:2', 'otherwise the newest live server')
    assert.equal(FindServer('/a', [entries[2]!], alive), undefined)
    assert.equal(FindServer('/a', [], alive), undefined)
})

test('The address is --server, then CODESPACE_SERVER, then the registry, then port 5190', () =>
{
    const entries = () => [entry('http://localhost:7001/', '/r', '2026-01-01')]
    assert.equal(ServerAddress(['--server', 'http://x:1/'], { CODESPACE_SERVER: 'http://y:2' }, '/r', entries), 'http://x:1')
    assert.equal(ServerAddress([], { CODESPACE_SERVER: 'http://y:2/' }, '/r', entries), 'http://y:2')
    assert.equal(ServerAddress([], {}, '/r', entries), 'http://localhost:7001')
    assert.equal(ServerAddress([], {}, '/r', () => []), 'http://localhost:5190')
    assert.equal(ServerAddress([], {}, '/r', () => { throw new Error('unreadable') }), 'http://localhost:5190')
})

test('The activity command posts to the server the registry names, and fails when none answers', async () =>
{
    const home = await makeTemp('codespace-activity-cli-')
    const seen: { url: string, body: unknown }[] = []
    const http = createServer((request, response) =>
    {
        const chunks: Buffer[] = []
        request.on('data', (chunk) => chunks.push(chunk as Buffer))
        request.on('end', () =>
        {
            seen.push({ url: request.url ?? '', body: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
            response.writeHead(200, { 'Content-Type': 'application/json' })
            response.end('{"ok":true,"paths":1,"unknown":[]}')
        })
    })
    await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
    const port = (http.address() as AddressInfo).port
    const logs: string[] = []
    const log = console.log
    console.log = (text: string) => { logs.push(text) }
    try
    {
        const env = { CODESPACE_HOME: home }
        assert.equal(await RunActivityAsync(['--text', 'hi', '--paths', 'a.ts, b.ts', '--agent', 'me', '--repo', '/r', '--server', `http://127.0.0.1:${port}`], env), 0)
        RecordServer(entry(`http://127.0.0.1:${port}`, '/r', '2026-01-01'), env)
        assert.equal(await RunActivityAsync(['--kind', 'narrate', '--text', 'again', '--repo', '/r'], env), 0, 'found through the registry')
        assert.deepEqual(seen[0], { url: '/api/activity?repo=%2Fr', body: { kind: 'narrate', agent: 'me', text: 'hi', paths: ['a.ts', 'b.ts'] } })
        assert.equal(seen.length, 2)
        assert.equal(logs[0], '{"ok":true,"paths":1,"unknown":[]}')
        assert.equal(await RunActivityAsync(['--kind', 'dance'], env), 1)
        await new Promise((done) => http.close(done))
        const error = console.error
        console.error = () => undefined
        try { assert.equal(await RunActivityAsync(['--text', 'x', '--repo', '/r', '--server', `http://127.0.0.1:${port}`], env), 1) }
        finally { console.error = error }
    }
    finally { console.log = log; http.closeAllConnections(); http.close(); await removeTemp(home) }
})
