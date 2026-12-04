import { FindServer, ReadServers, type IServerEntry } from '../server/Registry.ts'
import { ReadOption } from './Options.ts'

export const DefaultServer = 'http://localhost:5190'

export function ServerAddress(args: readonly string[], env: NodeJS.ProcessEnv, root: string, entries: () => readonly IServerEntry[] = () => ReadServers(env)): string
{
    const named = ReadOption(args, '--server') ?? env.CODESPACE_SERVER
    if (named !== undefined && named !== '') return named.replace(/\/+$/, '')
    let found: IServerEntry | undefined
    try { found = FindServer(root, entries()) }
    catch { found = undefined }
    return (found?.url ?? DefaultServer).replace(/\/+$/, '')
}

export function RepoRoot(args: readonly string[], env: NodeJS.ProcessEnv, cwd: string): string
{
    return ReadOption(args, '--repo') ?? env.CODESPACE_REPO ?? cwd
}
