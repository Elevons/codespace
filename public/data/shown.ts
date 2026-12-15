import type { IConcepts, ILink, IMark } from './marks.js'

export interface IShownFile
{
    path: string
    note: string
    block?: string
}

export interface IShown
{
    files: IShownFile[]
    trace: boolean
    title: string
    note: string
    marks?: IMark[]
    links?: ILink[]
    concepts?: IConcepts
}
