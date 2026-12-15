export const MarkShapes = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'capsule'] as const

export type MarkShape = (typeof MarkShapes)[number]

export const MaxMarks = 24

export const MaxLinks = 32

export const MaxMarkId = 40

export const MaxMeans = 2000

export const MaxConcept = 80

// What each shape stands for in one explanation, named once per shape so the shape keeps its meaning
// through every mark that wears it.
export type IConcepts = Partial<Record<MarkShape, string>>

export const MarkGlyphs: Record<MarkShape, string> = { box: '\u25a0', sphere: '\u25cf', cylinder: '\u25ae', cone: '\u25b2', torus: '\u25cb', capsule: '\u2b2d' }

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
