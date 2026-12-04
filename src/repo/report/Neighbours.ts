import { ClampNeighbourDepth, MaxNeighbourhood, type INeighbour } from '../../../public/data/neighbours.ts'

export function Neighbours(edges: ReadonlyArray<readonly [string, string]>, path: string, depth = 1): INeighbour[]
{
    const steps = ClampNeighbourDepth(depth)
    const around = new Map<string, Set<string>>()
    const link = (a: string, b: string): void =>
    {
        if (a === b) return
        const set = around.get(a) ?? new Set<string>()
        set.add(b)
        around.set(a, set)
    }
    for (const [from, to] of edges) { link(from, to); link(to, from) }

    const found: INeighbour[] = [{ path, depth: 0 }]
    const seen = new Set([path])
    let frontier = [path]
    for (let step = 1; step <= steps && frontier.length > 0; step++)
    {
        const next = new Set<string>()
        for (const at of frontier)
        {
            for (const other of around.get(at) ?? [])
            {
                if (seen.has(other)) continue
                seen.add(other)
                found.push({ path: other, depth: step })
                next.add(other)
            }
        }
        frontier = [...next].sort()
    }

    // The list is ordered by distance, then by name, so two calls agree.
    return found
        .sort((a, b) => a.depth - b.depth || (a.path < b.path ? -1 : 1))
        .slice(0, MaxNeighbourhood)
}
