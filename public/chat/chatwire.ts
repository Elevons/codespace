
export interface IChatLine
{
    role: 'user' | 'assistant' | 'tool' | 'error'
    text: string
    tool?: string
}

export interface IChatSummary
{
    id: string
    title: string
    updated: string
}

export type ChatEvent =
    | { kind: 'start' }
    | { kind: 'text', delta: string }
    | { kind: 'tool', name: string, detail: string }
    | { kind: 'tool-end', name: string, error: boolean }
    | { kind: 'end', error?: string }
    | { kind: 'changed' }

export interface IChatState
{
    model: string
    problem: string
    busy: boolean
    current: string
    lines: IChatLine[]
    chats: IChatSummary[]
}
