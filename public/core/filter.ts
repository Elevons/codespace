
export type GroupAxis = "subsystem" | "layer" | "folder";

export function PassesSliceValues(fileSubsystem: string | undefined, fileLayer: string | undefined, subsystems: ReadonlySet<string>, layers: ReadonlySet<string>, skip: GroupAxis | null = null): boolean
{
    if (skip !== 'subsystem' && subsystems.size > 0 && !subsystems.has(fileSubsystem ?? ''))
    {
        return false;
    }
    if (skip !== 'layer' && layers.size > 0 && !layers.has(fileLayer ?? ''))
    {
        return false;
    }
    return true;
}

export function QueryTerms(query: string): string[]
{
    return query.trim().toLowerCase().split(/\s+/).filter((term) => term !== '');
}

export function MatchesQueryTerms(path: string, symbols: readonly string[], terms: readonly string[]): boolean
{
    if (terms.length === 0)
    {
        return true;
    }
    const lowerPath = path.toLowerCase();
    return terms.every((term) => lowerPath.includes(term) || symbols.some((name) => name.toLowerCase().includes(term)));
}

export function AncestorFolders(path: string): string[]
{
    const folders: string[] = [];
    for (let slashIndex = path.lastIndexOf('/'); slashIndex > 0; slashIndex = path.lastIndexOf('/', slashIndex - 1))
    {
        folders.push(path.slice(0, slashIndex));
    }
    return folders;
}

export function FoldersToKeepOpen(hiddenFiles: Iterable<string>, hiddenFolders: Iterable<string>): Set<string>
{
    const openFolders = new Set<string>();
    for (const path of hiddenFiles)
    {
        for (const folder of AncestorFolders(path))
        {
            openFolders.add(folder);
        }
    }
    for (const path of hiddenFolders)
    {
        for (const folder of AncestorFolders(path))
        {
            openFolders.add(folder);
        }
    }
    return openFolders;
}
