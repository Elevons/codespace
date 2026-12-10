import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { Bridge } from './Bridge.ts'
import { Host } from './Host.ts'

function ReadOption(args: string[], name: string): string | undefined
{
    const index = args.indexOf(name)
    return index >= 0 ? args[index + 1] : undefined
}

function ResolveCodespace(args: string[]): string
{
    const given = ReadOption(args, '--codespace') ?? process.env.CODESPACE_HOME
    if (given !== undefined && given !== '')
    {
        return resolve(given)
    }

    // A dev checkout has desktop/mcp two levels below the root; a bundle has resources/desktop/mcp beside resources/codespace.
    const checkout = resolve(import.meta.dirname, '..', '..')
    if (existsSync(join(checkout, 'src', 'server', 'Server.ts')))
    {
        return checkout
    }
    return resolve(import.meta.dirname, '..', '..', 'codespace')
}

async function MainAsync(): Promise<void>
{
    const args = process.argv.slice(2)
    const repoOption = ReadOption(args, '--repo')
    const repo = repoOption === undefined || repoOption === '' ? undefined : resolve(repoOption)
    const host = await Host.StartAsync({ repo, codespace: ResolveCodespace(args), attach: !args.includes('--no-attach') })
    const bridge = await Bridge.LoadAsync({ baseUrl: host.baseUrl, repoQuery: host.repoQuery, viewerUrl: host.viewerUrl })

    const server = new Server({ name: 'codespace', version: '0.1.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: bridge.ListTools() }))
    server.setRequestHandler(CallToolRequestSchema, (request) => bridge.CallAsync(request.params.name, request.params.arguments))
    await server.connect(new StdioServerTransport())
    process.stderr.write(`Codespace map: ${host.viewerUrl}\n`)
}

MainAsync().catch((error: unknown) =>
{
    process.stderr.write(`${(error as Error).message}\n`)
    process.exit(1)
})
