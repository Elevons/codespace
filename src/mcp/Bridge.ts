import type { IMapTool, IToolList } from '../server/Tools.ts'

export interface IMcpTool
{
    name: string
    description: string
    inputSchema: { type: 'object', properties?: Record<string, unknown>, required?: string[] }
    annotations: { readOnlyHint: boolean }
}

export interface IForwardedCall
{
    method: 'GET' | 'POST'
    url: string
    body?: string
}

const RequestTimeout = 30_000

export function McpTools(tools: readonly IMapTool[]): IMcpTool[]
{
    return tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters,
        annotations: { readOnlyHint: !tool.writes },
    }))
}

function QueryValue(value: unknown): string
{
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? JSON.stringify(value) : String(value)
}

export function ForwardCall(server: string, tool: IMapTool, args: Record<string, unknown>, repo: string): IForwardedCall
{
    const query = new URLSearchParams()
    if (tool.method === 'GET')
        for (const [name, value] of Object.entries(args)) if (value !== undefined && value !== null) query.set(name, QueryValue(value))
    query.set('repo', repo)
    const url = `${server}${tool.path}?${query.toString()}`
    if (tool.method === 'GET') return { method: 'GET', url }
    return { method: 'POST', url, body: JSON.stringify({ ...args, ...tool.fixed }) }
}

export function NoServerMessage(root: string, server: string, reason: string): string
{
    return `No Codespace server answered at ${server} (${reason}). Start one with: npm start -- --repo ${root}`
}

export async function FetchToolsAsync(server: string, repo: string): Promise<IToolList>
{
    let response: Response
    try { response = await fetch(`${server}/api/tools?repo=${encodeURIComponent(repo)}`, { signal: AbortSignal.timeout(RequestTimeout) }) }
    catch (error) { throw new Error(NoServerMessage(repo, server, (error as Error).message)) }
    if (!response.ok) throw new Error(`${server} answered /api/tools with ${response.status}.`)
    return await response.json() as IToolList
}

export async function CallToolAsync(server: string, tool: IMapTool, args: Record<string, unknown>, repo: string): Promise<{ text: string, isError: boolean }>
{
    const call = ForwardCall(server, tool, args, repo)
    let response: Response
    try
    {
        response = await fetch(call.url, {
            method: call.method,
            headers: call.body === undefined ? undefined : { 'Content-Type': 'application/json' },
            body: call.body,
            signal: AbortSignal.timeout(RequestTimeout),
        })
    }
    catch (error) { return { text: NoServerMessage(repo, server, (error as Error).message), isError: true } }
    return { text: await response.text(), isError: !response.ok }
}
