import { ClampNeighbourDepth, DefaultNeighbourDepth, MaxNeighbourhood, type INeighbour } from '../../../public/data/neighbours.ts'

export function Neighbours(edges: ReadonlyArray<readonly [string, string]>, path: string, depth = DefaultNeighbourDepth): INeighbour[]
{
    const stepCount = ClampNeighbourDepth(depth)
    const neighboursByPath = new Map<string, Set<string>>()
    const link = (fromPath: string, toPath: string): void =>
    {
        if (fromPath === toPath)
        {
            return
        }

        const neighbours = neighboursByPath.get(fromPath) ?? new Set<string>()
        neighbours.add(toPath)
        neighboursByPath.set(fromPath, neighbours)
    }

    for (const [fromPath, toPath] of edges)
    {
        link(fromPath, toPath)
        link(toPath, fromPath)
    }

    const found: INeighbour[] = [{ path, depth: 0 }]
    const seenPaths = new Set([path])
    let frontierPaths = [path]
    for (let distance = 1; distance <= stepCount && frontierPaths.length > 0; distance++)
    {
        const nextFrontier = new Set<string>()
        for (const currentPath of frontierPaths)
        {
            for (const neighbourPath of neighboursByPath.get(currentPath) ?? [])
            {
                if (seenPaths.has(neighbourPath))
                {
                    continue
                }

                seenPaths.add(neighbourPath)
                found.push({ path: neighbourPath, depth: distance })
                nextFrontier.add(neighbourPath)
            }
        }

        frontierPaths = [...nextFrontier].sort()
    }

    // The list is ordered by distance, then by name, so two calls agree.
    return found
        .sort((first, second) => first.depth - second.depth || (first.path < second.path ? -1 : 1))
        .slice(0, MaxNeighbourhood)
}
