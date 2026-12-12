import { Architecture } from '../describe/Architecture.ts'
import { Blocks } from '../read/Blocks.ts'
import { Graph } from '../read/Graph.ts'
import { Snapshot } from '../read/Snapshot.ts'
import type { Repo } from '../read/Repo.ts'
import type { IFileContext } from '../../../public/data/context.ts'

export interface IContextAnswer
{
    files: IFileContext[]
    unknown: string[]
}

// The names a file offers other files: every declaration its `export` marks, and the names inside a
// group of exported constants or types. A re-export line names its source, not its own name, so it is
// left to the imports side.
function ExportedNames(path: string, text: string): string[]
{
    const names: string[] = []
    for (const block of Blocks.Read(path, text).blocks)
    {
        if (block.exported !== true || block.kind === 'import')
        {
            continue
        }
        if (block.members !== undefined)
        {
            names.push(...block.members)
        }
        else
        {
            names.push(block.name)
        }
    }
    return names
}

// What each asked file is and what it connects to: its summary, layer, and tags from the architecture
// file, and its imports and exports from the code. A path that is not a file is listed in unknown.
export class Context
{
    public static async ReadAsync(repo: Repo, paths: readonly string[]): Promise<IContextAnswer>
    {
        const snapshot = await Snapshot.ReadAsync(repo)
        const known = new Set(snapshot.files)
        const importsOf = Graph.Index(snapshot.edges).imports
        const architecture = await Architecture.ReadAsync(repo.Root, snapshot.files)
        const files: IFileContext[] = []
        const unknown: string[] = []
        for (const path of paths)
        {
            if (!known.has(path))
            {
                unknown.push(path)
                continue
            }
            const entry = architecture.files[path]
            const file: IFileContext = { path, imports: [...(importsOf.get(path) ?? [])], exports: [] }
            if (entry?.summary !== undefined)
            {
                file.summary = entry.summary
            }
            if (entry?.layer !== undefined)
            {
                file.layer = entry.layer
            }
            if (entry?.tags !== undefined)
            {
                file.tags = [...entry.tags]
            }
            try
            {
                file.exports = ExportedNames(path, await repo.ReadFileAsync(path))
            }
            catch
            {
                file.exports = []
            }
            files.push(file)
        }
        return { files, unknown }
    }
}
