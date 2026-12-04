import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { RepoRoot } from './Address.ts'
import { ReadOption } from './Options.ts'

export const HookMatcher = 'Read|Edit|Write|MultiEdit|Grep|Glob|Bash'

const HookTimeout = 5

const IsOurs = /Cli\.ts["']?\s+hook\b/

export interface IInstallHookResult
{
    file: string
    action: 'added' | 'replaced' | 'unchanged'
    command: string
}

export function HookCommand(cli: string): string
{
    const path = /\s/.test(cli) ? `"${cli}"` : cli
    return `node --experimental-transform-types ${path} hook || exit 0`
}

export function SettingsPath(scope: string, env: NodeJS.ProcessEnv, repo: string, home: string = homedir()): string
{
    if (scope === 'project') return join(repo, '.claude', 'settings.json')
    if (scope !== 'user') throw new Error('--scope must be user or project.')
    return join(env.CLAUDE_CONFIG_DIR ?? join(home, '.claude'), 'settings.json')
}

export function MergeHook(settings: Record<string, unknown>, command: string): { settings: Record<string, unknown>, action: 'added' | 'replaced' | 'unchanged' }
{
    const hooks = settings.hooks === undefined ? {} : settings.hooks
    if (typeof hooks !== 'object' || hooks === null || Array.isArray(hooks)) throw new Error('"hooks" in the settings file is not an object, so nothing was changed.')
    const before = (hooks as Record<string, unknown>).PreToolUse ?? []
    if (!Array.isArray(before)) throw new Error('"hooks.PreToolUse" in the settings file is not a list, so nothing was changed.')
    const entry = { type: 'command', command, timeout: HookTimeout }
    const group = { matcher: HookMatcher, hooks: [entry] }
    const next: unknown[] = []
    let at = -1
    for (const one of before as Record<string, unknown>[])
    {
        const inner = typeof one === 'object' && one !== null && Array.isArray(one.hooks) ? one.hooks as Record<string, unknown>[] : null
        const ours = inner === null ? [] : inner.filter((hook) => typeof hook?.command === 'string' && IsOurs.test(hook.command))
        if (inner === null || ours.length === 0) { next.push(one); continue }
        if (at < 0) at = next.length
        const rest = inner.filter((hook) => !ours.includes(hook))
        if (rest.length > 0) next.push({ ...one, hooks: rest })
    }
    if (at < 0) next.push(group)
    else next.splice(at, 0, group)
    const same = JSON.stringify(next) === JSON.stringify(before)
    return {
        settings: { ...settings, hooks: { ...hooks, PreToolUse: next } },
        action: same ? 'unchanged' : at < 0 ? 'added' : 'replaced',
    }
}

export function InstallHook(args: readonly string[], env: NodeJS.ProcessEnv, cwd: string, cli: string, home: string = homedir()): IInstallHookResult
{
    const repo = resolve(RepoRoot(args, env, cwd))
    const file = SettingsPath(ReadOption(args, '--scope') ?? 'user', env, repo, home)
    let settings: Record<string, unknown> = {}
    let text: string | null = null
    try { text = readFileSync(file, 'utf8') }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    if (text !== null && text.trim() !== '')
    {
        let parsed: unknown
        try { parsed = JSON.parse(text) }
        catch (error) { throw new Error(`${file} is not valid JSON (${(error as Error).message}), so nothing was changed. Fix it and run install-hook again.`) }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object, so nothing was changed.`)
        settings = parsed as Record<string, unknown>
    }
    const command = HookCommand(cli)
    const merged = MergeHook(settings, command)
    if (merged.action !== 'unchanged' || text === null)
    {
        mkdirSync(dirname(file), { recursive: true })
        const temp = `${file}.${process.pid}.tmp`
        writeFileSync(temp, JSON.stringify(merged.settings, null, 2) + '\n')
        renameSync(temp, file)
    }
    return { file, action: merged.action, command }
}
