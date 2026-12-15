import type { IConcepts, ILink, IMark } from './marks.js'

export const MaxFlows = 50

export const MaxFlowName = 40

// The one name for each map the design view draws, and each thing it can open. Every surface that
// validates, types, or documents a lens or an open kind derives from these two tuples, so they cannot drift.
export const MapLenses = ['design', 'folders', 'churn'] as const

export type MapLens = (typeof MapLenses)[number]

export const OpenKinds = ['operation', 'subsystem', 'datum', 'root'] as const

export type OpenKind = (typeof OpenKinds)[number]

export interface IFlowStep
{
    path: string
    note: string
    block?: string
}

interface IFlowOpen
{
    kind: OpenKind
    name: string
}

interface IFlowFilter
{
    subsystems: string[]
    layers: string[]
}

export interface IFlowView
{
    lens?: MapLens
    open?: IFlowOpen
    filter?: IFlowFilter
}

export interface IFlow
{
    name: string
    title: string
    note: string
    trace: boolean
    files: IFlowStep[]
    marks?: IMark[]
    links?: ILink[]
    concepts?: IConcepts
    view?: IFlowView
}
