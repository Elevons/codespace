import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HookCommand, HookMatcher, InstallHook, MergeHook } from '../../src/cli/InstallHook.ts'
import { makeTemp, removeTemp } from '../support.ts'

const Cli = '/opt/codespace/src/cli/Cli.ts'

test('The hook entry is merged beside every other key and hook', async () =>
{
    const claude = await makeTemp('codespace-install-hook-')
    try
    {
        const file = join(claude, 'settings.json')
        const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo audit' }] }
        await writeFile(file, JSON.stringify({ theme: 'dark', permissions: { allow: ['Read'] }, hooks: { PreToolUse: [other], Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] } }))
        const result = InstallHook([], { CLAUDE_CONFIG_DIR: claude }, '/anywhere', Cli)
        assert.equal(result.action, 'added')
        assert.equal(result.file, file)
        const saved = JSON.parse(await readFile(file, 'utf8'))
        assert.equal(saved.theme, 'dark')
        assert.deepEqual(saved.permissions, { allow: ['Read'] })
        assert.deepEqual(saved.hooks.Stop, [{ hooks: [{ type: 'command', command: 'echo done' }] }])
        assert.deepEqual(saved.hooks.PreToolUse, [other, { matcher: HookMatcher, hooks: [{ type: 'command', command: `node --experimental-transform-types ${Cli} hook || exit 0`, timeout: 5 }] }])
    }
    finally { await removeTemp(claude) }
})

test('Running it again changes nothing, and an older entry of ours is replaced, not duplicated', async () =>
{
    const claude = await makeTemp('codespace-install-hook-again-')
    try
    {
        const file = join(claude, 'settings.json')
        assert.equal(InstallHook([], { CLAUDE_CONFIG_DIR: claude }, '/x', Cli).action, 'added', 'a missing file is created')
        const first = await readFile(file, 'utf8')
        assert.equal(InstallHook([], { CLAUDE_CONFIG_DIR: claude }, '/x', Cli).action, 'unchanged')
        assert.equal(await readFile(file, 'utf8'), first)

        const moved = InstallHook([], { CLAUDE_CONFIG_DIR: claude }, '/x', '/new/place/src/cli/Cli.ts')
        assert.equal(moved.action, 'replaced')
        const saved = JSON.parse(await readFile(file, 'utf8'))
        assert.equal(saved.hooks.PreToolUse.length, 1)
        assert.match(saved.hooks.PreToolUse[0].hooks[0].command, /\/new\/place\/src\/cli\/Cli\.ts hook/)

        const mixed = MergeHook({ hooks: { PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'node old/Cli.ts hook' }, { type: 'command', command: 'echo keep' }] }] } }, HookCommand(Cli))
        const groups = (mixed.settings.hooks as { PreToolUse: { hooks: { command: string }[] }[] }).PreToolUse
        assert.equal(groups.flatMap((group) => group.hooks).filter((hook) => hook.command.includes('Cli.ts hook')).length, 1)
        assert.ok(groups.flatMap((group) => group.hooks).some((hook) => hook.command === 'echo keep'))
    }
    finally { await removeTemp(claude) }
})

test('A settings file that is not valid JSON is refused and left as it was', async () =>
{
    const claude = await makeTemp('codespace-install-hook-bad-')
    try
    {
        const file = join(claude, 'settings.json')
        await writeFile(file, '{ "theme": ')
        assert.throws(() => InstallHook([], { CLAUDE_CONFIG_DIR: claude }, '/x', Cli), /not valid JSON/)
        assert.equal(await readFile(file, 'utf8'), '{ "theme": ')
        await writeFile(file, JSON.stringify({ hooks: { PreToolUse: 'nope' } }))
        assert.throws(() => InstallHook([], { CLAUDE_CONFIG_DIR: claude }, '/x', Cli), /not a list/)
        assert.throws(() => InstallHook(['--scope', 'galaxy'], { CLAUDE_CONFIG_DIR: claude }, '/x', Cli), /--scope/)
    }
    finally { await removeTemp(claude) }
})

test('The project scope writes inside the repository, and the user scope follows the home it is given', async () =>
{
    const repo = await makeTemp('codespace-install-hook-project-')
    const home = await makeTemp('codespace-install-hook-home-')
    try
    {
        await mkdir(join(repo, '.claude'))
        const project = InstallHook(['--scope', 'project', '--repo', repo], {}, '/elsewhere', Cli, home)
        assert.equal(project.file, join(repo, '.claude', 'settings.json'))
        const user = InstallHook([], {}, '/elsewhere', Cli, home)
        assert.equal(user.file, join(home, '.claude', 'settings.json'))
        assert.equal(JSON.parse(await readFile(user.file, 'utf8')).hooks.PreToolUse.length, 1)
    }
    finally { await removeTemp(repo, home) }
})
