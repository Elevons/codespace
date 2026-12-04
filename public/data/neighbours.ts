
export const MaxNeighbourDepth = 2

export const DefaultNeighbourDepth = 1

export const MaxNeighbourhood = 200

export interface INeighbour
{
    path: string
    depth: number
}

export function ClampNeighbourDepth(asked: unknown): number
{
    const depth = Math.floor(Number(asked))
    return Number.isFinite(depth) ? Math.max(1, Math.min(MaxNeighbourDepth, depth)) : DefaultNeighbourDepth
}
