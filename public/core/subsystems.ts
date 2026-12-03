/** What a subsystem needs for a file to be placed in it: the folders it owns. */
export interface ISubsystemFolders
{
    folders: readonly string[];
}

/** Whether a path is a folder or inside it, by whole path segments rather than characters. */
export function insideFolder(path: string, folder: string): boolean
{
    return path === folder || path.startsWith(`${folder}/`);
}

/**
 * The subsystem a path belongs to: the one whose folder is the longest prefix of the path.
 * @param subsystems the declared subsystems, by name
 * @param path a repository-relative file or folder path
 * @returns the subsystem's name, or undefined when no subsystem owns the path
 */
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

/** Where an operation stands: the subsystem that owns most of its files, and the others it touches. */
export interface ISubsystemSpread
{
    /** The subsystem owning the most of the files; ties go to the name first in the alphabet. Undefined when none owns a file. */
    principal: string | undefined;
    /** The other subsystems owning at least one file, in alphabetical order. */
    others: string[];
    /** How many files each touched subsystem owns. */
    counts: Map<string, number>;
}

/**
 * Works out which subsystems an operation's files fall in.
 * @param subsystems the declared subsystems, by name
 * @param files the repository-relative paths the operation's steps name
 */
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
