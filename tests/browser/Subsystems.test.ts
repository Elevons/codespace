import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SpreadOfFiles, SubsystemOfPath, SystemOfSubsystems } from '../../public/core/subsystems.ts'

const subsystems = {
    repo: { folders: ['src/repo'] },
    describe: { folders: ['src/repo/describe'] },
    page: { folders: ['public'] },
    server: { folders: ['src/server', 'src/serverless'] },
}

test('A path belongs to the subsystem whose folder is its longest prefix', () =>
{
    assert.equal(SubsystemOfPath(subsystems, 'src/repo/Repo.ts'), 'repo')
    assert.equal(SubsystemOfPath(subsystems, 'src/repo/describe/Ingest.ts'), 'describe')
    assert.equal(SubsystemOfPath(subsystems, 'public/main.ts'), 'page')
})

test('A folder matches by whole path segments, not by characters', () =>
{
    assert.equal(SubsystemOfPath(subsystems, 'src/repository/x.ts'), undefined)
    assert.equal(SubsystemOfPath(subsystems, 'src/serverless/x.ts'), 'server')
    assert.equal(SubsystemOfPath(subsystems, 'src/servers/x.ts'), undefined)
    assert.equal(SubsystemOfPath(subsystems, 'README.md'), undefined)
})

test('An operation stands on the subsystem owning most of its files, ties to the first name', () =>
{
    const many = SpreadOfFiles(subsystems, ['src/repo/a.ts', 'src/repo/b.ts', 'public/main.ts', 'src/server/Api.ts', 'README.md'])
    assert.equal(many.principal, 'repo')
    assert.deepEqual(many.others, ['page', 'server'])
    const tie = SpreadOfFiles(subsystems, ['public/main.ts', 'src/server/Api.ts'])
    assert.equal(tie.principal, 'page')
    assert.deepEqual(tie.others, ['server'])
    const none = SpreadOfFiles(subsystems, ['README.md'])
    assert.equal(none.principal, undefined)
    assert.deepEqual(none.others, [])
})

test('A subsystem belongs to the first system that names it, and one in no system is absent', () =>
{
    const owner = SystemOfSubsystems({
        Map: { subsystems: ['page', 'map-core'] },
        Backend: { subsystems: ['server', 'page'] },
    })
    assert.deepEqual(owner, { page: 'Map', 'map-core': 'Map', server: 'Backend' })
    assert.deepEqual(SystemOfSubsystems({}), {})
})
