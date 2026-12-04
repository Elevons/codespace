import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ErrorCode, ListToolsRequestSchema, McpError } from '@modelcontextprotocol/sdk/types.js'
import { RepoRoot, ServerAddress } from '../cli/Address.ts'
import type { IMapTool } from '../server/Tools.ts'
import { CallToolAsync, FetchToolsAsync, McpTools } from './Bridge.ts'

export async function RunMcpAsync(args: readonly string[], env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): Promise<number>
{
    const root = RepoRoot(args, env, cwd)
    const mcp = new Server({ name: 'codespace', version: '0.0.0' }, { capabilities: { tools: {} } })

    // Resolved on every request, so a server started or restarted after the client connected is found.
    const tools = async (): Promise<{ server: string, list: IMapTool[] }> =>
    {
        const server = ServerAddress(args, env, root)
        try { return { server, list: (await FetchToolsAsync(server, root)).tools } }
        catch (error) { throw new McpError(ErrorCode.InternalError, (error as Error).message) }
    }

    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: McpTools((await tools()).list) }))

    mcp.setRequestHandler(CallToolRequestSchema, async (request) =>
    {
        const { server, list } = await tools()
        const tool = list.find((one) => one.name === request.params.name)
        if (tool === undefined) throw new McpError(ErrorCode.InvalidParams, `Unknown tool "${request.params.name}".`)
        const result = await CallToolAsync(server, tool, request.params.arguments ?? {}, root)
        return { content: [{ type: 'text', text: result.text }], isError: result.isError }
    })

    const closed = new Promise<void>((done) => { mcp.onclose = done })
    process.stdin.on('end', () => { void mcp.close() })
    await mcp.connect(new StdioServerTransport())
    await closed
    return 0
}
