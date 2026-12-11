interface ISubsystemFolders
{
    folders: readonly string[];
}

interface ISystemSubsystems
{
    subsystems: readonly string[];
}

// Which system holds each subsystem: the one that names it first, matching the reader, which keeps a
// subsystem in the first system that claims it. A subsystem no system names is absent from the map.
export function SystemOfSubsystems(systems: Readonly<Record<string, ISystemSubsystems>>): Record<string, string>
{
    const owner: Record<string, string> = {};
    for (const [name, entry] of Object.entries(systems))
    {
        for (const subsystem of entry.subsystems)
        {
            if (owner[subsystem] === undefined)
            {
                owner[subsystem] = name;
            }
        }
    }
    return owner;
}

function InsideFolder(path: string, folder: string): boolean
{
    return path === folder || path.startsWith(`${folder}/`);
}

export function SubsystemOfPath(subsystems: Readonly<Record<string, ISubsystemFolders>>, path: string): string | undefined
{
    let owner: string | undefined;
    let longest = -1;
    for (const [name, entry] of Object.entries(subsystems))
    {
        for (const folder of entry.folders)
        {
            if (folder.length > longest && InsideFolder(path, folder))
            {
                owner = name;
                longest = folder.length;
            }
        }
    }
    return owner;
}

export interface ISubsystemSpread
{
    principal: string | undefined;
    others: string[];
}

export function SpreadOfFiles(subsystems: Readonly<Record<string, ISubsystemFolders>>, files: readonly string[]): ISubsystemSpread
{
    const counts = new Map<string, number>();
    for (const path of new Set(files))
    {
        const owner = SubsystemOfPath(subsystems, path);
        if (owner !== undefined)
        {
            counts.set(owner, (counts.get(owner) ?? 0) + 1);
        }
    }
    const ranked = [...counts.entries()].sort(([firstName, firstCount], [secondName, secondCount]) => secondCount - firstCount || (firstName < secondName ? -1 : 1));
    const principal = ranked[0]?.[0];
    return { principal, others: ranked.slice(1).map(([name]) => name).sort() };
}
