import { ToolActivity, type IToolActivity } from '../agent/Activity.ts'
import { ReadOption } from './Options.ts'

const DefaultServer = 'http://localhost:5190'

const HookTimeout = 1500

export function HookActivity(payload: unknown, root: string): IToolActivity | null
{
    if (typeof payload !== 'object' || payload === null) return null
    const { tool_name: tool, tool_input: input } = payload as { tool_name?: unknown, tool_input?: unknown }
    if (typeof tool !== 'string') return null
    return ToolActivity(tool, input, root, null)
}

export function HookRoot(payload: unknown, args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): string
{
    const sent = typeof payload === 'object' && payload !== null ? (payload as { cwd?: unknown }).cwd : undefined
    return ReadOption(args, '--repo') ?? env.CODESPACE_REPO ?? env.CLAUDE_PROJECT_DIR ?? (typeof sent === 'string' && sent !== '' ? sent : cwd)
}

export async function RunHookAsync(args: readonly string[], input: string, env: NodeJS.ProcessEnv = process.env): Promise<number>
{
    try
    {
        const payload: unknown = JSON.parse(input)
        const root = HookRoot(payload, args, env, process.cwd())
        const activity = HookActivity(payload, root)
        if (activity === null) return 0
        const server = (ReadOption(args, '--server') ?? env.CODESPACE_SERVER ?? DefaultServer).replace(/\/+$/, '')
        await fetch(`${server}/api/activity?repo=${encodeURIComponent(root)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent: 'claude-code', ...activity }),
            signal: AbortSignal.timeout(HookTimeout),
        })
    }
    catch { /* a hook must never get in the agent's way */ }
    return 0
}
