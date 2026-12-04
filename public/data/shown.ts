
export interface IShownFile
{
    path: string
    note: string
}

export interface IShown
{
    files: IShownFile[]
    trace: boolean
    title: string
    note: string
}
