
interface IBreakExample
{
    from: string
    to: string
}

export interface IBreakGroup
{
    from: string
    to: string
    count: number
    ordinary: number
    examples: IBreakExample[]
}

interface IOversized
{
    path: string
    lines: number
}

export interface ISecretFinding
{
    path: string
    line: number
    key: string
    hint: string
}

export interface IHealthReport
{
    files: number
    codeFiles: number
    lines: number
    imports: number
    described: number
    undescribed: number
    undescribedPaths: string[]
    layerBreaks: number
    breakGroups: IBreakGroup[]
    oversized: IOversized[]
    issues: string[]
    notes: string[]
}

export interface IHealthAnswer extends IHealthReport
{
    secrets: ISecretFinding[]
    scanned: number
}
