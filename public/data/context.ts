import type { IShown, IShownFile } from './shown.js'

export const MaxContextPaths = 64

export interface IFileContext
{
    path: string
    summary?: string
    layer?: string
    tags?: string[]
    imports: string[]
    exports: string[]
}

export interface IViewAnswer
{
    shown: IShown | null
    isolated: string[] | null
    selected: string[] | null
    visible: string[]
    context: string
}

export const ViewContextNote = 'visible names every file the map shows, isolates, or selects. Call file_context with one of those paths to read its imports and exports.'

// Every file the view names now, in the order the map holds them: the shown steps first, then the
// isolated files, then the selected ones, each file kept once.
export function VisibleFiles(shown: IShown | null, isolated: readonly string[] | null, selected: readonly string[] | null): string[]
{
    const files: string[] = []
    const add = (filePath: string): void =>
    {
        if (!files.includes(filePath))
        {
            files.push(filePath)
        }
    }
    for (const file of (shown?.files ?? []) as readonly IShownFile[])
    {
        add(file.path)
    }
    for (const filePath of isolated ?? [])
    {
        add(filePath)
    }
    for (const filePath of selected ?? [])
    {
        add(filePath)
    }
    return files
}
