import type { ServerResponse } from 'node:http'
import type { ChatEvent } from '../agent/Chat.ts'
import type { IShown } from '../../public/data/shown.ts'
import type { IFlowView } from '../../public/data/flows.ts'
import { DuplicateWindow, IsDuplicate, IsEmptyActivity } from '../agent/Activity.ts'
import { AgentIsLive, MaxTrail, NoteAgentRow, SortedAgentRows, type IActivity, type IActivityAnswer, type IAgentRow } from '../../public/data/activity.ts'

/** How often an idle event stream is nudged, so a proxy does not close it, in milliseconds. */
const KeepAliveInterval = 25_000

/** Which map the design view draws. */
type MapLens = 'design' | 'folders' | 'churn'

/** What a design-view open names. */
type OpenKind = 'operation' | 'subsystem' | 'datum' | 'root'

/** One event sent to every page that is watching. */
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

/** What the map is currently being asked to show, and the pages watching it. */
export class View
{
    /** What is shown now, or null. A page that connects later is told it first. */
    private shown: IShown | null = null

    /** The files an ad-hoc filter isolates, or null when the map draws every file. */
    private isolated: string[] | null = null

    /** The files a tool selected together, or null when the map selects one file itself. */
    private selected: string[] | null = null

    /** What a design-view open last named, or null when no tool has opened anything. */
    private open: { kind: OpenKind, name: string } | null = null

    /** The map the design view was last asked to draw, or null when nothing chose one. */
    private lens: MapLens | null = null

    /** The subsystems and layers the map was last narrowed to, or null when it draws everything. */
    private filter: { subsystems: string[], layers: string[] } | null = null

    private trail: IActivity[] = []

    private readonly agents = new Map<string, IAgentRow>()

    private readonly lastSay = new Map<string, string>()

    /** The pages watching, each with whether it is on this machine and so may follow the chat. */
    private readonly clients = new Map<ServerResponse, boolean>()

    /** What the map is showing now. */
    public get Shown(): IShown | null
    {
        return this.shown
    }

    /** The files the map isolates now, or null when it draws every file. */
    public get Isolated(): string[] | null
    {
        return this.isolated
    }

    /** The files a tool selected, or null when the page chooses its own. */
    public get Selected(): string[] | null
    {
        return this.selected
    }

    /** The design view a saved flow keeps: what is open, the lens, and the filter, or null when none is set. */
    public Design(): IFlowView | null
    {
        const view: IFlowView = {}
        if (this.lens !== null) view.lens = this.lens
        if (this.open !== null) view.open = { kind: this.open.kind, name: this.open.name }
        if (this.filter !== null) view.filter = { subsystems: [...this.filter.subsystems], layers: [...this.filter.layers] }
        return Object.keys(view).length > 0 ? view : null
    }

    /** Forgets the design view, for a map that now reads another repository. */
    public ResetDesign(): void
    {
        this.open = null
        this.lens = null
        this.filter = null
    }

    /**
     * Asks the map to show files.
     * @param shown what to show
     */
    public Show(shown: IShown): void
    {
        this.shown = shown
        this.Broadcast({ type: 'show', shown })
    }

    /** Asks the map to stop showing files. */
    public Clear(): void
    {
        this.shown = null
        this.Broadcast({ type: 'clear' })
    }

    /**
     * Asks the map to draw only these files, or every file again.
     * @param files the repository-relative paths to isolate, or null to remove the isolation
     */
    public Isolate(files: string[] | null): void
    {
        this.isolated = files === null || files.length === 0 ? null : [...files]
        this.Broadcast({ type: 'isolate', files: this.isolated })
    }

    /**
     * Asks the map to select several files at once, as shift-clicking them would.
     * @param files the repository-relative paths, the first one opening; null clears the selection
     */
    public Select(files: string[] | null): void
    {
        this.selected = files === null || files.length === 0 ? null : [...files]
        this.Broadcast({ type: 'select', files: this.selected })
    }

    /**
     * Asks the map to select a file or folder and bring it into view.
     * @param path the repository-relative path; empty is the repository root
     */
    public Focus(path: string): void
    {
        this.Broadcast({ type: 'focus', path })
    }

    /** Tells the pages the map now reads another repository, so they start again. */
    public RepoChanged(): void
    {
        this.trail = []
        this.agents.clear()
        this.lastSay.clear()
        this.Broadcast({ type: 'repo' })
    }

    /**
     * Asks the map to open an operation, a subsystem, or a data entry, or to go back to the whole campus.
     * @param kind what to open; root goes back to the campus
     * @param name the operation, subsystem, or data entry, empty for root
     */
    public Open(kind: OpenKind, name: string): void
    {
        this.open = { kind, name }
        this.Broadcast({ type: 'open', kind, name })
    }

    /**
     * Asks the map to draw one of its views.
     * @param lens the design campus, the city of folders, or the churn tinting
     */
    public Lens(lens: MapLens): void
    {
        this.lens = lens
        this.Broadcast({ type: 'lens', lens })
    }

    /**
     * Asks the map to narrow itself to some subsystems and layers, as the filter strip does.
     * @param subsystems the subsystems to keep, or empty for all
     * @param layers the layers to keep, or empty for all
     */
    public Filter(subsystems: string[], layers: string[]): void
    {
        this.filter = { subsystems: [...subsystems], layers: [...layers] }
        this.Broadcast({ type: 'filter', subsystems: [...subsystems], layers: [...layers] })
    }

    /**
     * Tells the pages on this machine how the chat's reply is going.
     * @param chat what happened
     */
    public Chat(chat: ChatEvent): void
    {
        this.Broadcast({ type: 'chat', chat }, true)
    }

    public Activity(activity: IActivity): boolean
    {
        if (IsEmptyActivity(activity)) return false
        if (activity.kind === 'say')
        {
            if (this.lastSay.get(activity.agent) === activity.text) return false
            this.lastSay.set(activity.agent, activity.text)
        }
        else if (activity.kind === 'end') this.lastSay.delete(activity.agent)
        for (let index = this.trail.length - 1; index >= 0 && activity.at - this.trail[index]!.at <= DuplicateWindow; index--)
            if (IsDuplicate(this.trail[index]!, activity)) return false
        if (this.agents.get(activity.agent)?.ended === true && activity.kind !== 'end') this.trail = this.trail.filter((one) => one.agent !== activity.agent)
        NoteAgentRow(this.agents, activity)
        this.trail.push(activity)
        if (this.trail.length > MaxTrail) this.trail.splice(0, this.trail.length - MaxTrail)
        this.Broadcast({ type: 'activity', activity }, true)
        return true
    }

    public Trail(now = Date.now(), agent: string | null = null): IActivityAnswer
    {
        const rows = SortedAgentRows(this.agents.values()).map((row) => ({ ...row }))
        const mine = rows.filter((row) => agent === null || row.agent === agent)
        return {
            trail: this.trail.filter((one) => agent === null || one.agent === agent),
            live: mine.some((row) => AgentIsLive(row, now)),
            agents: rows,
        }
    }

    /** Tells the pages the architecture file changed, so they read it again. */
    public ArchitectureChanged(): void
    {
        this.Broadcast({ type: 'architecture' })
    }

    /**
     * Starts an event stream to one page.
     * @param response the page's response, held open
     * @param local whether the page is on this machine, and so is sent the chat
     */
    public Subscribe(response: ServerResponse, local = false): void
    {
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
        this.clients.set(response, local)
        const timer = setInterval(() => response.write(': keepalive\n\n'), KeepAliveInterval)
        response.on('close', () => { clearInterval(timer); this.clients.delete(response) })
        if (this.shown !== null) response.write(`data: ${JSON.stringify({ type: 'show', shown: this.shown } satisfies ViewEvent)}\n\n`)
        if (this.isolated !== null) response.write(`data: ${JSON.stringify({ type: 'isolate', files: this.isolated } satisfies ViewEvent)}\n\n`)
        if (this.selected !== null) response.write(`data: ${JSON.stringify({ type: 'select', files: this.selected } satisfies ViewEvent)}\n\n`)
        // A page that connects late is told the design view too, so a reload keeps what the map is opening.
        if (this.open !== null) response.write(`data: ${JSON.stringify({ type: 'open', kind: this.open.kind, name: this.open.name } satisfies ViewEvent)}\n\n`)
        if (this.lens !== null) response.write(`data: ${JSON.stringify({ type: 'lens', lens: this.lens } satisfies ViewEvent)}\n\n`)
        if (this.filter !== null) response.write(`data: ${JSON.stringify({ type: 'filter', subsystems: this.filter.subsystems, layers: this.filter.layers } satisfies ViewEvent)}\n\n`)
        if (this.shown === null && this.isolated === null && this.selected === null && this.open === null && this.lens === null && this.filter === null) response.write(': connected\n\n')
    }

    /**
     * Sends an event to every page.
     * @param event what to send
     * @param localOnly whether only the pages on this machine are sent it
     */
    private Broadcast(event: ViewEvent, localOnly = false): void
    {
        const line = `data: ${JSON.stringify(event)}\n\n`
        for (const [client, local] of this.clients) if (local || !localOnly) client.write(line)
    }
}
