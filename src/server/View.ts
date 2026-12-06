import type { ServerResponse } from 'node:http'
import type { ChatEvent } from '../agent/Chat.ts'
import type { IShown } from '../../public/data/shown.ts'
import type { IFlowView, MapLens, OpenKind } from '../../public/data/flows.ts'
import { DuplicateWindow, IsDuplicate, IsEmptyActivity } from '../agent/Activity.ts'
import { AgentIsLive, MaxTrail, NoteAgentRow, SortedAgentRows, type IActivity, type IActivityAnswer, type IAgentRow } from '../../public/data/activity.ts'

const KeepAliveInterval = 25_000

type ViewEvent =
    | { type: 'show', shown: IShown }
    | { type: 'isolate', files: string[] | null }
    | { type: 'select', files: string[] | null }
    | { type: 'clear' }
    | { type: 'focus', path: string }
    | { type: 'open', kind: OpenKind, name: string }
    | { type: 'lens', lens: MapLens }
    | { type: 'filter', subsystems: string[], layers: string[] }
    | { type: 'architecture' }
    | { type: 'repo' }
    | { type: 'chat', chat: ChatEvent }
    | { type: 'activity', activity: IActivity }

export class View
{
    private shown: IShown | null = null

    private isolated: string[] | null = null

    private selected: string[] | null = null

    private open: { kind: OpenKind, name: string } | null = null

    private lens: MapLens | null = null

    private filter: { subsystems: string[], layers: string[] } | null = null

    private trail: IActivity[] = []

    private readonly agents = new Map<string, IAgentRow>()

    private readonly lastSay = new Map<string, string>()

    private readonly clients = new Map<ServerResponse, boolean>()

    public get Shown(): IShown | null
    {
        return this.shown
    }

    public get Isolated(): string[] | null
    {
        return this.isolated
    }

    public get Selected(): string[] | null
    {
        return this.selected
    }

    public Design(): IFlowView | null
    {
        const designView: IFlowView = {}
        if (this.lens !== null)
        {
            designView.lens = this.lens
        }

        if (this.open !== null)
        {
            designView.open = { kind: this.open.kind, name: this.open.name }
        }

        if (this.filter !== null)
        {
            designView.filter = { subsystems: [...this.filter.subsystems], layers: [...this.filter.layers] }
        }

        return Object.keys(designView).length > 0 ? designView : null
    }

    public ResetDesign(): void
    {
        this.open = null
        this.lens = null
        this.filter = null
    }

    public Show(shown: IShown): void
    {
        this.shown = shown
        this.Broadcast({ type: 'show', shown })
    }

    public Clear(): void
    {
        this.shown = null
        this.Broadcast({ type: 'clear' })
    }

    public Isolate(files: string[] | null): void
    {
        this.isolated = files === null || files.length === 0 ? null : [...files]
        this.Broadcast({ type: 'isolate', files: this.isolated })
    }

    public Select(files: string[] | null): void
    {
        this.selected = files === null || files.length === 0 ? null : [...files]
        this.Broadcast({ type: 'select', files: this.selected })
    }

    public Focus(path: string): void
    {
        this.Broadcast({ type: 'focus', path })
    }

    public RepoChanged(): void
    {
        this.trail = []
        this.agents.clear()
        this.lastSay.clear()
        this.Broadcast({ type: 'repo' })
    }

    public Open(kind: OpenKind, name: string): void
    {
        this.open = { kind, name }
        this.Broadcast({ type: 'open', kind, name })
    }

    public Lens(lens: MapLens): void
    {
        this.lens = lens
        this.Broadcast({ type: 'lens', lens })
    }

    public Filter(subsystems: string[], layers: string[]): void
    {
        this.filter = { subsystems: [...subsystems], layers: [...layers] }
        this.Broadcast({ type: 'filter', subsystems: [...subsystems], layers: [...layers] })
    }

    public Chat(chat: ChatEvent): void
    {
        this.Broadcast({ type: 'chat', chat }, true)
    }

    public Activity(activity: IActivity): boolean
    {
        if (IsEmptyActivity(activity))
        {
            return false
        }

        if (activity.kind === 'say')
        {
            if (this.lastSay.get(activity.agent) === activity.text)
            {
                return false
            }

            this.lastSay.set(activity.agent, activity.text)
        }
        else if (activity.kind === 'end')
        {
            this.lastSay.delete(activity.agent)
        }

        for (let index = this.trail.length - 1; index >= 0 && activity.at - this.trail[index]!.at <= DuplicateWindow; index--)
        {
            if (IsDuplicate(this.trail[index]!, activity))
            {
                return false
            }
        }

        if (this.agents.get(activity.agent)?.ended === true && activity.kind !== 'end')
        {
            this.trail = this.trail.filter((trailEntry) => trailEntry.agent !== activity.agent)
        }

        NoteAgentRow(this.agents, activity)
        this.trail.push(activity)
        if (this.trail.length > MaxTrail)
        {
            this.trail.splice(0, this.trail.length - MaxTrail)
        }

        this.Broadcast({ type: 'activity', activity }, true)
        return true
    }

    public Trail(now = Date.now(), agent: string | null = null): IActivityAnswer
    {
        const rows = SortedAgentRows(this.agents.values()).map((row) => ({ ...row }))
        const myRows = rows.filter((row) => agent === null || row.agent === agent)
        return {
            trail: this.trail.filter((trailEntry) => agent === null || trailEntry.agent === agent),
            live: myRows.some((row) => AgentIsLive(row, now)),
            agents: rows,
        }
    }

    public ArchitectureChanged(): void
    {
        this.Broadcast({ type: 'architecture' })
    }

    public Subscribe(response: ServerResponse, local = false): void
    {
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
        this.clients.set(response, local)
        const timer = setInterval(() => response.write(': keepalive\n\n'), KeepAliveInterval)
        response.on('close', () =>
        {
            clearInterval(timer)
            this.clients.delete(response)
        })
        if (this.shown !== null)
        {
            response.write(`data: ${JSON.stringify({ type: 'show', shown: this.shown } satisfies ViewEvent)}\n\n`)
        }

        if (this.isolated !== null)
        {
            response.write(`data: ${JSON.stringify({ type: 'isolate', files: this.isolated } satisfies ViewEvent)}\n\n`)
        }

        if (this.selected !== null)
        {
            response.write(`data: ${JSON.stringify({ type: 'select', files: this.selected } satisfies ViewEvent)}\n\n`)
        }

        // A page that connects late is told the design view too, so a reload keeps what the map is opening.
        if (this.open !== null)
        {
            response.write(`data: ${JSON.stringify({ type: 'open', kind: this.open.kind, name: this.open.name } satisfies ViewEvent)}\n\n`)
        }

        if (this.lens !== null)
        {
            response.write(`data: ${JSON.stringify({ type: 'lens', lens: this.lens } satisfies ViewEvent)}\n\n`)
        }

        if (this.filter !== null)
        {
            response.write(`data: ${JSON.stringify({ type: 'filter', subsystems: this.filter.subsystems, layers: this.filter.layers } satisfies ViewEvent)}\n\n`)
        }

        if (this.shown === null && this.isolated === null && this.selected === null && this.open === null && this.lens === null && this.filter === null)
        {
            response.write(': connected\n\n')
        }
    }

    private Broadcast(event: ViewEvent, localOnly = false): void
    {
        const eventLine = `data: ${JSON.stringify(event)}\n\n`
        for (const [client, local] of this.clients)
        {
            if (local || !localOnly)
            {
                client.write(eventLine)
            }
        }
    }
}
