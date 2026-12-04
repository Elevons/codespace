import { ActivityKinds } from '../../public/data/activity.ts'
import { RepoRoot, ServerAddress } from './Address.ts'
import { ReadOption } from './Options.ts'

const ActivityTimeout = 5000

export async function RunActivityAsync(args: readonly string[], env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): Promise<number>
{
    const kind = ReadOption(args, '--kind') ?? 'narrate'
    if (!(ActivityKinds as readonly string[]).includes(kind))
    {
        console.error(`--kind must be one of ${ActivityKinds.join(', ')}.`)
        return 1
    }
    const root = RepoRoot(args, env, cwd)
    const server = ServerAddress(args, env, root)
    const body: Record<string, unknown> = { kind }
    const agent = ReadOption(args, '--agent')
    const text = ReadOption(args, '--text')
    const paths = ReadOption(args, '--paths')
    if (agent !== undefined) body.agent = agent
    if (text !== undefined) body.text = text
    if (paths !== undefined) body.paths = paths.split(',').map((path) => path.trim()).filter((path) => path !== '')
    try
    {
        const response = await fetch(`${server}/api/activity?repo=${encodeURIComponent(root)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(ActivityTimeout),
        })
        const answer = await response.text()
        if (!response.ok)
        {
            console.error(`${server} refused it (${response.status}): ${answer}`)
            return 1
        }
        console.log(answer)
        return 0
    }
    catch (error)
    {
        console.error(`No Codespace server answered at ${server} (${(error as Error).message}). Start one with: npm start -- --repo ${root}`)
        return 1
    }
}
