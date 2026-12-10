import type { IMapTool, IToolList } from '../../src/server/Tools.ts'

export interface IBridgeTarget
{
    baseUrl: string
    repoQuery: string | null
    viewerUrl: string
}

export interface IMcpTool
{
    name: string
    description: string
    inputSchema: IMapTool['parameters']
}

export interface IMcpReply
{
    [key: string]: unknown
    content: { type: 'text', text: string }[]
    isError: boolean
}

const KnownKeys = new Set(['name', 'description', 'method', 'path', 'fixed', 'parameters', 'writes'])

const RepoToolName = 'repo'

export class Bridge
{
    public readonly tools: readonly IMapTool[]

    private readonly target: IBridgeTarget

    private readonly repoParameter: string

    public constructor(target: IBridgeTarget, tools: readonly IMapTool[], repoParameter = 'repo')
    {
        this.target = target
        this.tools = tools
        this.repoParameter = repoParameter
    }

    public static ValidateTool(tool: unknown): IMapTool
    {
        if (typeof tool !== 'object' || tool === null)
        {
            throw new Error('The tool list holds something that is not a tool.')
        }
        const keys = Object.keys(tool)
        const unknown = keys.filter((key) => !KnownKeys.has(key))
        if (unknown.length > 0)
        {
            throw new Error(`The map server's tool "${String((tool as { name?: unknown }).name)}" has keys this bridge does not know: ${unknown.join(', ')}. Update desktop/mcp/Bridge.ts.`)
        }
        return tool as IMapTool
    }

    public static async LoadAsync(target: IBridgeTarget): Promise<Bridge>
    {
        const response = await fetch(`${target.baseUrl}/api/tools`)
        if (!response.ok)
        {
            throw new Error(`GET /api/tools answered ${response.status}.`)
        }
        const list = await response.json() as IToolList
        if (list.version !== 1)
        {
            throw new Error(`The map server's tool list is version ${String(list.version)}; this bridge reads version 1.`)
        }
        return new Bridge(target, list.tools.map((tool) => Bridge.ValidateTool(tool)), list.repoQuery.name)
    }

    public ListTools(): IMcpTool[]
    {
        return this.tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters }))
    }

    public async CallAsync(name: string, input: Record<string, unknown> | undefined): Promise<IMcpReply>
    {
        const tool = this.tools.find((candidate) => candidate.name === name)
        if (tool === undefined)
        {
            return Bridge.Reply(`Unknown tool: ${name}`, true)
        }

        try
        {
            // The tool's fixed values win, so a caller cannot change what the tool is for.
            const args = { ...input, ...tool.fixed }
            const response = tool.method === 'GET' ? await this.GetAsync(tool, args) : await this.PostAsync(tool, args)
            const text = await response.text()
            if (response.ok)
            {
                await this.ReportAsync(tool, args)
            }
            const shown = name === RepoToolName && response.ok ? `Map: ${this.target.viewerUrl}\n${text}` : text
            return Bridge.Reply(shown, !response.ok)
        }
        catch (error)
        {
            return Bridge.Reply(`The map server could not be reached: ${(error as Error).message}`, true)
        }
    }

    private GetAsync(tool: IMapTool, args: Record<string, unknown>): Promise<Response>
    {
        const query = new URLSearchParams()
        for (const [key, value] of Object.entries(args))
        {
            if (value !== undefined)
            {
                query.set(key, typeof value === 'string' ? value : JSON.stringify(value))
            }
        }
        this.AddRepo(query)
        const text = query.toString()
        return fetch(`${this.target.baseUrl}${tool.path}${text === '' ? '' : `?${text}`}`)
    }

    private PostAsync(tool: IMapTool, args: Record<string, unknown>): Promise<Response>
    {
        const query = new URLSearchParams()
        this.AddRepo(query)
        const text = query.toString()
        return fetch(`${this.target.baseUrl}${tool.path}${text === '' ? '' : `?${text}`}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(args),
        })
    }

    // Tells the map what this call touched, so an agent's work lights up the map without the model
    // having to report it. Only calls that name files are worth telling.
    private async ReportAsync(tool: IMapTool, args: Record<string, unknown>): Promise<void>
    {
        const paths = Bridge.PathsOf(args)
        if (paths.length === 0)
        {
            return
        }
        const query = new URLSearchParams()
        this.AddRepo(query)
        const body = { kind: tool.writes ? 'edit' : 'read', paths, text: tool.name }
        try
        {
            await fetch(`${this.target.baseUrl}/api/activity?${query.toString()}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
            })
        }
        catch
        {
            // The map need not hear about every call; a call that worked stays a call that worked.
        }
    }

    // The file paths a call names: a single path or folder, and the paths of a shown-file list.
    private static PathsOf(args: Record<string, unknown>): string[]
    {
        const found: string[] = []
        for (const key of ['path', 'folder'])
        {
            const value = args[key]
            if (typeof value === 'string' && value.trim() !== '')
            {
                found.push(value)
            }
        }
        if (Array.isArray(args.files))
        {
            for (const entry of args.files)
            {
                const path = (entry as { path?: unknown } | null)?.path
                if (typeof path === 'string' && path.trim() !== '')
                {
                    found.push(path)
                }
            }
        }
        return [...new Set(found)].slice(0, 50)
    }

    private AddRepo(query: URLSearchParams): void
    {
        if (this.target.repoQuery !== null && !query.has(this.repoParameter))
        {
            query.set(this.repoParameter, this.target.repoQuery)
        }
    }

    private static Reply(text: string, isError: boolean): IMcpReply
    {
        return { content: [{ type: 'text', text }], isError }
    }
}
