export const MarkShapes = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule'] as const

export type MarkShape = (typeof MarkShapes)[number]

export const MaxMarks = 24

export const MaxLinks = 32

export const MaxMarkId = 40

export const MaxMeans = 2000

export type IMarkAnchor = { step: number } | { file: string } | { datum: string }

export interface IMark
{
    id: string
    shape: MarkShape
    means: string
    at: IMarkAnchor
    color?: string
}

export interface ILink
{
    from: string
    to: string
    means: string
}
