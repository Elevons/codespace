export interface ISubsystemFolders
{
    folders: readonly string[];
}

function insideFolder(path: string, folder: string): boolean
{
    return path === folder || path.startsWith(`${folder}/`);
}

export function subsystemOfPath(subsystems: Readonly<Record<string, ISubsystemFolders>>, path: string): string | undefined
{
    let owner: string | undefined;
    let longest = -1;
    for (const [name, entry] of Object.entries(subsystems))
    {
        for (const folder of entry.folders)
        {
            if (folder.length > longest && insideFolder(path, folder)) { owner = name; longest = folder.length; }
        }
    }
    return owner;
}

export interface ISubsystemSpread
{
    principal: string | undefined;
    others: string[];
    counts: Map<string, number>;
}

export function spreadOfFiles(subsystems: Readonly<Record<string, ISubsystemFolders>>, files: readonly string[]): ISubsystemSpread
{
    const counts = new Map<string, number>();
    for (const path of new Set(files))
    {
        const owner = subsystemOfPath(subsystems, path);
        if (owner !== undefined) counts.set(owner, (counts.get(owner) ?? 0) + 1);
    }
    const ranked = [...counts.entries()].sort(([a, countA], [b, countB]) => countB - countA || (a < b ? -1 : 1));
    const principal = ranked[0]?.[0];
    return { principal, others: ranked.slice(1).map(([name]) => name).sort(), counts };
}
