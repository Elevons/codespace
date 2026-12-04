
export const MaxFlows = 50

export const MaxFlowName = 40

export interface IFlowStep
{
    path: string
    note: string
}

export interface IFlowView
{
    lens?: "design" | "folders" | "churn"
    open?: { kind: "operation" | "subsystem" | "datum" | "root"; name: string }
    filter?: { subsystems: string[]; layers: string[] }
}

export interface IFlow
{
    name: string
    title: string
    note: string
    trace: boolean
    files: IFlowStep[]
    view?: IFlowView
}
