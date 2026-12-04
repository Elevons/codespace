
export type GroupAxis = "subsystem" | "layer" | "folder";

export function passesSliceValues(fileSubsystem: string | undefined, fileLayer: string | undefined, subsystems: ReadonlySet<string>, layers: ReadonlySet<string>, skip: GroupAxis | null = null): boolean
{
    if (skip !== 'subsystem' && subsystems.size > 0 && !subsystems.has(fileSubsystem ?? '')) return false;
    if (skip !== 'layer' && layers.size > 0 && !layers.has(fileLayer ?? '')) return false;
    return true;
}

export function queryTerms(query: string): string[]
{
    return query.trim().toLowerCase().split(/\s+/).filter((term) => term !== '');
}

export function matchesQueryTerms(path: string, symbols: readonly string[], terms: readonly string[]): boolean
{
    if (terms.length === 0) return true;
    const lower = path.toLowerCase();
    return terms.every((term) => lower.includes(term) || symbols.some((name) => name.toLowerCase().includes(term)));
}

export function ancestorFolders(path: string): string[]
{
    const folders: string[] = [];
    for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) folders.push(path.slice(0, cut));
    return folders;
}

export function foldersToKeepOpen(hiddenFiles: Iterable<string>, hiddenFolders: Iterable<string>): Set<string>
{
    const open = new Set<string>();
    for (const path of hiddenFiles) for (const folder of ancestorFolders(path)) open.add(folder);
    for (const path of hiddenFolders) for (const folder of ancestorFolders(path)) open.add(folder);
    return open;
}
