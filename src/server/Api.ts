import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Chat } from '../agent/Chat.ts'
import { Architecture, type IArchitecture, type IArchitecturePatch } from '../repo/describe/Architecture.ts'
import { DesignGuide } from '../repo/describe/DesignGuide.ts'
import { DesignDriftAsync, DesignLeft, DesignNextAsync, DefaultDesignSize, ReadPage, RecordAppliedAsync } from '../repo/describe/Design.ts'
import { DescribeGuide } from '../repo/describe/DescribeGuide.ts'
import { DraftTour, NormaliseFlow, ReadFlowsAsync, WriteFlowsAsync } from '../repo/report/Flows.ts'
import { Graph } from '../repo/read/Graph.ts'
import { ScanSecretsAsync, Survey } from '../repo/report/Health.ts'
import { JsonStore } from '../repo/JsonStore.ts'
import { Neighbours } from '../repo/report/Neighbours.ts'
import { ClampSize, DefaultBatch, StatusAsync } from '../repo/describe/Ingest.ts'
import { TakeNextAsync } from '../repo/describe/Next.ts'
import { DefaultRefineSize, Refine } from '../repo/describe/Refine.ts'
import { RefineGuide } from '../repo/describe/RefineGuide.ts'
import { MaxFileNote, MaxNote, MaxShown, MaxTitle } from '../repo/ShowLimits.ts'
import { Snapshot } from '../repo/read/Snapshot.ts'
import { ReadJsonAsync, RefuseOutside, RefuseWrite, SendJson } from './Guard.ts'
import { MapTools, RepoQueryDescription, type IToolList } from './Tools.ts'
import type { IShownFile } from '../../public/data/shown.ts'
import type { Workspace } from './Workspace.ts'
import { MaxFlows, type IFlowView } from '../../public/data/flows.ts'
import type { IHealthAnswer } from '../../public/data/health.ts'
import { ParseActivity } from '../agent/Activity.ts'
import { IsFolderPath } from '../../public/data/activity.ts'
import { ClampNeighbourDepth } from '../../public/data/neighbours.ts'
import type { IIngestStatus } from '../../public/data/ingest.ts'

/** The endpoints tools and the page use to read the architecture and change what the map shows. */
export class Api
{
    /** Whether changes are accepted from any machine, as started with --allow-writes. */
    private readonly allowWrites: boolean

    /** Where the ingest CLI lives, so the page can copy commands that work. */
    private readonly cli: string

    /** The chat built into the map, or null when this server has none. */
    private readonly chat: Chat | null

    /**
     * Prepares the endpoints.
     * @param allowWrites whether changes are accepted from any machine, as started with --allow-writes
     * @param cli the absolute path of the ingest CLI
     * @param chat the chat built into the map, if any
     */
    public constructor(allowWrites = false, cli = 'src/cli/Cli.ts', chat: Chat | null = null)
    {
        this.chat = chat
        this.allowWrites = allowWrites
        this.cli = cli
    }

    /** Whether this server runs the built-in chat. */
    public get HasChat(): boolean
    {
        return this.chat !== null
    }

    /**
     * Answers one request if it is for these endpoints.
     * @param request the incoming request
     * @param response the response to write
     * @param url the request's URL
     * @param workspace the repository the request reads, its own ?repo= or the server's
     * @returns whether the request was one of these endpoints, and so has been answered
     */
    public async HandleAsync(request: IncomingMessage, response: ServerResponse, url: URL, workspace: Workspace): Promise<boolean>
    {
        const path = url.pathname
        const view = workspace.view
        const reading = request.method === 'GET' || request.method === 'HEAD'

        if (path === '/api/tools' && reading)
        {
            const body: IToolList = { version: 1, repoQuery: { name: 'repo', description: RepoQueryDescription }, tools: [...MapTools] }
            SendJson(response, 200, body, request)
        }
        else if (path === '/api/architecture' && reading)
        {
            const repo = workspace.repo
            SendJson(response, 200, await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync()), request)
        }
        else if (path === '/api/graph' && reading)
        {
            const snapshot = await Snapshot.ReadAsync(workspace.repo)
            SendJson(response, 200, { edges: Graph.EdgesUnder(snapshot.edges, url.searchParams.get('folder') ?? '') }, request)
        }
        else if (path === '/api/ingest/status' && reading)
        {
            const repo = workspace.repo
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            const status = await StatusAsync(repo, architecture)
            // The second pass only has something to say once the first is done.
            const refine = status.remaining === 0 ? Refine(architecture, (await Snapshot.ReadAsync(repo)).edges, 1) : null
            const body: IIngestStatus = {
                ...status,
                described: Object.values(architecture.files).filter((entry) => entry.summary !== undefined).length,
                refine: refine === null ? { remaining: 0, breaks: 0 } : { remaining: refine.remaining, breaks: refine.breakCount },
                design: DesignLeft(architecture, await DesignDriftAsync(repo, architecture)),
                prompt: `${DescribeGuide(this.cli, repo.Root)}\n\n${RefineGuide(this.cli, repo.Root)}\n\n${DesignGuide(this.cli, repo.Root)}`,
            }
            SendJson(response, 200, body)
        }
        else if (path === '/api/ingest/refine' && reading)
        {
            const repo = workspace.repo
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            const size = ClampSize(url.searchParams.get('size'), DefaultRefineSize)
            SendJson(response, 200, { name: repo.Name, root: repo.Root, ...Refine(architecture, (await Snapshot.ReadAsync(repo)).edges, size) })
        }
        else if (path === '/api/design' && reading)
        {
            const repo = workspace.repo
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            const size = ClampSize(url.searchParams.get('size'), DefaultDesignSize)
            const page = ReadPage(url.searchParams.get('page'))
            SendJson(response, 200, { name: repo.Name, root: repo.Root, ...await DesignNextAsync(repo, architecture, await Graph.BuildAsync(repo), size, this.cli, page) })
        }
        else if (path === '/api/health' && reading)
        {
            const repo = workspace.repo
            const snapshot = await Snapshot.ReadAsync(repo)
            const architecture = await Architecture.ReadAsync(repo.Root, snapshot.files)
            const report = Survey(architecture, snapshot.edges, snapshot.lines, snapshot.files)
            const scan = await ScanSecretsAsync(snapshot.files, (file) => repo.ReadFileAsync(file))
            const answer: IHealthAnswer = { ...report, secrets: scan.findings, scanned: scan.scanned }
            SendJson(response, 200, { ok: true, ...answer })
        }
        else if (path === '/api/neighbours' && reading)
        {
            const snapshot = await Snapshot.ReadAsync(workspace.repo)
            const file = url.searchParams.get('path') ?? ''
            if (!snapshot.files.includes(file)) { SendJson(response, 400, { error: `"${file}" is not a file in the repository.` }); return true }
            const depth = ClampNeighbourDepth(url.searchParams.get('depth'))
            const neighbours = Neighbours(snapshot.edges, file, depth)
            SendJson(response, 200, { ok: true, path: file, depth, paths: neighbours.map((item) => item.path), neighbours })
        }
        else if (path === '/api/flows' && reading)
        {
            try
            {
                const repo = workspace.repo
                const draft = url.searchParams.get('draft')
                if (draft !== null && draft !== '0' && draft !== 'false')
                {
                    const snapshot = await Snapshot.ReadAsync(repo)
                    const architecture = await Architecture.ReadAsync(repo.Root, snapshot.files)
                    SendJson(response, 200, { ok: true, flow: DraftTour(architecture, snapshot.edges, repo.Name) })
                }
                else SendJson(response, 200, { ok: true, flows: await ReadFlowsAsync(repo.Root) })
            }
            catch (error) { SendJson(response, 400, { error: (error as Error).message }) }
        }
        else if (path === '/api/view' && reading) SendJson(response, 200, { shown: view.Shown, isolated: view.Isolated, selected: view.Selected })
        else if (path === '/api/activity' && reading)
        {
            // What the agent says and reads can be private, so like the chat it is kept to this machine.
            const refusal = RefuseOutside(request, this.allowWrites)
            if (refusal !== null) { SendJson(response, 403, { error: refusal }); return true }
            SendJson(response, 200, view.Trail(Date.now(), url.searchParams.get('agent')))
        }
        else if (path === '/api/view/events' && reading) view.Subscribe(response, RefuseOutside(request, this.allowWrites) === null)
        else if (path === '/api/chat' && (this.chat === null || workspace.pinned)) SendJson(response, 404, { error: this.chat === null ? 'This server was started without the chat.' : "The chat reads only the server's own repository, not one opened with ?repo=." })
        else if (path === '/api/chat')
        {
            const chat = this.chat!
            // The chat runs commands in the repository, so even reading it is kept to this machine.
            const refusal = reading ? RefuseOutside(request, this.allowWrites) : RefuseWrite(request, this.allowWrites)
            if (refusal !== null) { SendJson(response, 403, { error: refusal }); return true }
            if (reading) { SendJson(response, 200, await chat.StateAsync()); return true }
            if (request.method !== 'POST') { SendJson(response, 405, { error: 'The chat takes GET or POST.' }); return true }
            try { await this.ChangeChatAsync(chat, await ReadJsonAsync(request)); SendJson(response, 200, { ok: true }) }
            catch (error) { SendJson(response, 400, { error: (error as Error).message }) }
        }
        else if ((path === '/api/architecture' || path === '/api/view' || path === '/api/flows' || path === '/api/ingest/next' || path === '/api/design' || path === '/api/activity') && request.method === 'POST')
        {
            const refusal = RefuseWrite(request, this.allowWrites)
            if (refusal !== null) { SendJson(response, 403, { error: refusal }); return true }
            let body: Record<string, unknown>
            try { body = await ReadJsonAsync(request) }
            catch (error) { SendJson(response, 400, { error: (error as Error).message }); return true }
            try
            {
                if (path === '/api/architecture') await this.UpdateArchitectureAsync(response, body, workspace)
                else if (path === '/api/flows') await this.ChangeFlowsAsync(response, body, workspace)
                else if (path === '/api/ingest/next') await this.SendNextAsync(response, body, workspace)
                else if (path === '/api/design') await this.ChangeDesignAsync(response, body, workspace)
                else if (path === '/api/activity') await this.AddActivityAsync(response, body, workspace)
                else await this.ChangeViewAsync(response, body, workspace)
            }
            catch (error) { SendJson(response, 400, { error: (error as Error).message }) }
        }
        else if (path === '/api/architecture' && request.method === 'DELETE')
        {
            const refusal = RefuseOutside(request, this.allowWrites)
            if (refusal !== null) { SendJson(response, 403, { error: refusal }); return true }
            try
            {
                await Architecture.DeleteAsync(workspace.repo.Root)
                view.ArchitectureChanged()
                const repo = workspace.repo
                SendJson(response, 200, await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync()))
            }
            catch (error) { SendJson(response, 400, { error: (error as Error).message }) }
        }
        else return false
        return true
    }

    /**
     * Changes the architecture file, and tells the pages to read it again.
     * @param response the response to write
     * @param body the change, as sent
     * @param workspace the repository it changes
     */
    private async UpdateArchitectureAsync(response: ServerResponse, body: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const updated = await Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), body as IArchitecturePatch)
        await RecordAppliedAsync(repo, body as IArchitecturePatch, updated.architecture)
        workspace.view.ArchitectureChanged()
        SendJson(response, 200, updated)
    }

    /**
     * Hands out the next files or folders to describe, as the CLI's next does. It is a POST because it
     * can write: moved entries follow their files and generated files are settled.
     * @param response the response to write
     * @param body the request, as sent, with an optional size
     * @param workspace the repository to describe
     */
    private async SendNextAsync(response: ServerResponse, body: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const batch = await TakeNextAsync(repo, ClampSize(body.size, DefaultBatch))
        workspace.view.ArchitectureChanged()
        SendJson(response, 200, { name: repo.Name, root: repo.Root, ...batch })
    }

    private async AddActivityAsync(response: ServerResponse, body: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const { activity, unknown, skip } = ParseActivity(body, repo.Root, await workspace.KnownFiles(), Date.now())
        const kept = skip === undefined && workspace.view.Activity(activity)
        SendJson(response, 200, { ok: true, kind: skip === undefined ? activity.kind : null, paths: activity.paths.length, folders: activity.paths.filter(IsFolderPath).length, unknown, ...(kept ? {} : { dropped: true }) })
    }

    /**
     * Saves, deletes, or shows one saved flow. Showing a flow lights its files the way a tool's show
     * does, so every open page follows it.
     * @param response the response to write
     * @param body the request, as sent
     * @param workspace the repository whose flows it changes
     */
    private async ChangeFlowsAsync(response: ServerResponse, body: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (body.action === 'save')
        {
            const flow = NormaliseFlow(Api.WithDesign(body.flow, workspace.view.Design()), new Set(await repo.ListFilesAsync()))
            const flows = await JsonStore.RunAsync(repo.Root, async () =>
            {
                const current = await ReadFlowsAsync(repo.Root)
                const next = [...current.filter((item) => item.name.toLowerCase() !== flow.name.toLowerCase()), flow]
                if (next.length > MaxFlows) throw new Error(`A repository keeps at most ${MaxFlows} flows; delete one first.`)
                await WriteFlowsAsync(repo.Root, next)
                return next
            })
            SendJson(response, 200, { ok: true, saved: flow.name, flows })
        }
        else if (body.action === 'delete')
        {
            if (name === '') throw new Error('Give the flow to delete as "name".')
            const result = await JsonStore.RunAsync(repo.Root, async () =>
            {
                const current = await ReadFlowsAsync(repo.Root)
                const next = current.filter((item) => item.name.toLowerCase() !== name.toLowerCase())
                const removed = next.length !== current.length
                if (removed) await WriteFlowsAsync(repo.Root, next)
                return { flows: next, removed }
            })
            SendJson(response, 200, { ok: true, deleted: result.removed, flows: result.flows })
        }
        else if (body.action === 'show')
        {
            if (name === '') throw new Error('Give the flow to show as "name".')
            const flows = await ReadFlowsAsync(repo.Root)
            const flow = flows.find((item) => item.name.toLowerCase() === name.toLowerCase())
            if (flow === undefined) throw new Error(`There is no flow named "${name}".`)
            const checked = NormaliseFlow(flow, new Set(await repo.ListFilesAsync()))
            if (checked.files.length > 0) workspace.view.Show({ files: checked.files, trace: checked.trace, title: checked.title, note: checked.note })
            Api.ApplyDesign(workspace, checked.view)
            SendJson(response, 200, { ok: true, shown: checked.files.length, unknown: [] })
        }
        else throw new Error('action must be "save", "delete", or "show".')
    }

    /** The flow as sent, with the map's own design view added when the flow gives none. */
    private static WithDesign(flow: unknown, design: IFlowView | null): unknown
    {
        if (design === null || typeof flow !== 'object' || flow === null) return flow
        return (flow as { view?: unknown }).view === undefined ? { ...(flow as Record<string, unknown>), view: design } : flow
    }

    /** Opens a flow's design view, so a saved view of the campus comes back the way it was left. */
    private static ApplyDesign(workspace: Workspace, design: IFlowView | undefined): void
    {
        if (design === undefined) return
        if (design.lens !== undefined) workspace.view.Lens(design.lens)
        if (design.open !== undefined) workspace.view.Open(design.open.kind, design.open.name)
        if (design.filter !== undefined) workspace.view.Filter(design.filter.subsystems, design.filter.layers)
    }

    /**
     * Sends a message to the chat, stops its reply, starts a new chat (plain, or one that describes or
     * refines the repository), or reopens a past one.
     * @param chat the chat
     * @param body the request, as sent
     */
    private async ChangeChatAsync(chat: Chat, body: Record<string, unknown>): Promise<void>
    {
        if (body.action === 'send') await chat.SendAsync(typeof body.text === 'string' ? body.text : '')
        else if (body.action === 'stop') await chat.StopAsync()
        else if (body.action === 'new') await chat.NewAsync()
        else if (body.action === 'describe') await chat.DescribeAsync()
        else if (body.action === 'refine') await chat.RefineAsync()
        else if (body.action === 'open' && typeof body.id === 'string') await chat.ResumeAsync(body.id)
        else throw new Error('action must be "send", "stop", "new", "describe", "refine", or "open".')
    }

    /** The paths a view request names, capped, and kept apart into the repository's files and the rest. */
    private static KnownRequests(value: unknown, known: ReadonlySet<string>): { files: string[], unknown: string[] }
    {
        const listed = Array.isArray(value) ? value.slice(0, MaxShown) : []
        const requested = listed.map((item) => typeof item === 'string' ? item : (item as { path?: unknown })?.path).filter((path): path is string => typeof path === 'string')
        const files: string[] = []
        const unknown: string[] = []
        for (const path of requested) if (known.has(path)) { if (!files.includes(path)) files.push(path) } else unknown.push(path)
        return { files, unknown }
    }

    /**
     * Shows files, isolates files, focuses one, or clears what is shown.
     * @param response the response to write
     * @param body the request, as sent
     * @param workspace the repository whose map it changes
     */
    private async ChangeViewAsync(response: ServerResponse, body: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const view = workspace.view
        const known = new Set(await workspace.repo.ListFilesAsync())

        if (body.action === 'clear')
        {
            view.Clear()
            SendJson(response, 200, { ok: true })
        }
        else if (body.action === 'isolate')
        {
            const { files, unknown } = Api.KnownRequests(body.files, known)
            if (files.length === 0 && unknown.length === 0)
            {
                view.Isolate(null)
                SendJson(response, 200, { ok: true, isolated: 0, unknown: [] })
                return
            }
            if (files.length === 0) throw new Error('None of those paths are files in the repository.')
            view.Isolate(files)
            SendJson(response, 200, { ok: true, isolated: files.length, unknown })
        }
        else if (body.action === 'select')
        {
            const { files, unknown } = Api.KnownRequests(body.files, known)
            if (files.length === 0) throw new Error('None of those paths are files in the repository.')
            // The selection draws its own import wires, so a route the map was showing steps aside.
            view.Clear()
            view.Select(files)
            SendJson(response, 200, { ok: true, selected: files.length, unknown })
        }
        else if (body.action === 'focus')
        {
            const path = typeof body.path === 'string' ? body.path.replace(/^\.?\/+|\/+$/g, '') : ''
            const isFolder = path === '' || [...known].some((file) => file.startsWith(path + '/'))
            if (!known.has(path) && !isFolder) throw new Error(`"${path}" is not a file or folder in the repository.`)
            view.Focus(path)
            SendJson(response, 200, { ok: true })
        }
        else if (body.action === 'show')
        {
            const files: IShownFile[] = []
            const unknown: string[] = []
            for (const item of Array.isArray(body.files) ? body.files.slice(0, MaxShown) : [])
            {
                const path = typeof item === 'string' ? item : (item as { path?: unknown })?.path
                const note = typeof item === 'object' && item !== null && typeof (item as { note?: unknown }).note === 'string' ? (item as { note: string }).note : ''
                if (typeof path !== 'string') continue
                if (known.has(path)) files.push({ path, note: note.slice(0, MaxFileNote) })
                else unknown.push(path)
            }
            if (files.length === 0) throw new Error('None of those paths are files in the repository.')
            view.Show({
                files, trace: body.trace === true,
                title: typeof body.title === 'string' ? body.title.slice(0, MaxTitle) : '',
                note: typeof body.note === 'string' ? body.note.slice(0, MaxNote) : '',
            })
            SendJson(response, 200, { ok: true, shown: files.length, unknown })
        }
        else if (body.action === 'open')
        {
            const kind = body.kind
            const name = typeof body.name === 'string' ? body.name.trim() : ''
            if (kind !== 'operation' && kind !== 'subsystem' && kind !== 'datum' && kind !== 'root') throw new Error('kind must be "operation", "subsystem", "datum", or "root".')
            if (kind === 'root')
            {
                view.Open('root', '')
                SendJson(response, 200, { ok: true, open: { kind, name: '' } })
                return
            }
            if (name === '') throw new Error(`Opening a ${kind} needs its name.`)
            const architecture = await Architecture.ReadAsync(workspace.repo.Root, [...known])
            const names = kind === 'operation' ? Object.keys(architecture.operations) : kind === 'datum' ? Object.keys(architecture.data) : Object.keys(architecture.subsystems)
            if (!names.includes(name)) throw new Error(`The architecture file declares no ${kind} called "${name}".`)
            view.Open(kind, name)
            SendJson(response, 200, { ok: true, open: { kind, name } })
        }
        else if (body.action === 'lens')
        {
            const lens = body.lens
            if (lens !== 'design' && lens !== 'folders' && lens !== 'churn') throw new Error('lens must be "design", "folders", or "churn".')
            view.Lens(lens)
            SendJson(response, 200, { ok: true, lens })
        }
        else if (body.action === 'filter')
        {
            const architecture = await Architecture.ReadAsync(workspace.repo.Root, [...known])
            const subsystems = Api.PickNames(body.subsystems, Object.keys(architecture.subsystems))
            const layers = Api.PickNames(body.layers, architecture.layers)
            view.Filter(subsystems.keep, layers.keep)
            SendJson(response, 200, { ok: true, subsystems: subsystems.keep, layers: layers.keep, unknown: [...subsystems.unknown, ...layers.unknown] })
        }
        else throw new Error('action must be "show", "isolate", "select", "focus", "open", "lens", "filter", or "clear".')
    }

    /**
     * Keeps the names a change asks for that the architecture declares, and lists the rest.
     * @param value what the change asked for, as sent
     * @param allowed the names the architecture declares
     * @returns the names to keep, and the ones it does not declare
     */
    private static PickNames(value: unknown, allowed: string[]): { keep: string[], unknown: string[] }
    {
        const keep: string[] = []
        const unknown: string[] = []
        for (const item of Array.isArray(value) ? value : [])
        {
            if (typeof item !== 'string' || item === '') continue
            if (!allowed.includes(item)) { unknown.push(item); continue }
            if (!keep.includes(item)) keep.push(item)
        }
        return { keep, unknown }
    }

    /**
     * Creates or changes one operation, data entry, or subsystem and saves it in the architecture file,
     * so what an agent invents is a real thing the map draws and the person can ask for again.
     * @param response the response to write
     * @param body the entry, as sent: its kind, its name, and the fields to set
     * @param workspace the repository to change
     */
    private async ChangeDesignAsync(response: ServerResponse, body: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const files = await repo.ListFilesAsync()
        const kind = body.kind
        if (kind !== 'operation' && kind !== 'data' && kind !== 'subsystem') throw new Error('kind must be "operation", "data", or "subsystem".')
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        if (name === '') throw new Error('A name is needed.')

        let patch: IArchitecturePatch
        if (body.remove === true)
        {
            patch = kind === 'operation' ? { operations: { [name]: null } } : kind === 'data' ? { data: { [name]: null } } : { subsystems: { [name]: null } }
        }
        else
        {
            const architecture = await Architecture.ReadAsync(repo.Root, files)
            if (kind === 'operation') patch = { operations: { [name]: Api.OperationEntry(body, architecture, files) } }
            else if (kind === 'data') patch = { data: { [name]: Api.DataEntry(body, architecture, files) } }
            else patch = { subsystems: { [name]: Api.SubsystemEntry(body, architecture, files) } }
        }

        const updated = await Architecture.UpdateAsync(repo.Root, files, patch)
        await RecordAppliedAsync(repo, patch, updated.architecture)
        workspace.view.ArchitectureChanged()
        const entry = kind === 'operation' ? updated.architecture.operations[name] : kind === 'data' ? updated.architecture.data[name] : updated.architecture.subsystems[name]
        SendJson(response, 200, { ok: true, kind, name, removed: body.remove === true || undefined, entry: entry ?? null, notes: updated.notes })
    }

    /** The strings a saved entry names, refusing anything that is not a non-empty string. */
    private static EntryList(value: unknown, what: string): string[]
    {
        if (value === undefined || value === null) return []
        if (!Array.isArray(value)) throw new Error(`${what} must be a list.`)
        return value.map((item) =>
        {
            if (typeof item !== 'string' || item.trim() === '') throw new Error(`${what} must be non-empty strings.`)
            return item.trim()
        })
    }

    /** The file paths a saved entry names, refusing any the repository does not hold. */
    private static EntryPaths(value: unknown, what: string, files: string[]): string[]
    {
        const known = new Set(files)
        const named = Api.EntryList(value, what)
        for (const path of named) if (!known.has(path)) throw new Error(`"${path}" is not a file in the repository, so ${what} cannot name it.`)
        return named
    }

    /** One sentence a saved entry gives, or undefined when it gives none. */
    private static EntryText(value: unknown, what: string): string | undefined
    {
        if (value === undefined || value === null) return undefined
        if (typeof value !== 'string') throw new Error(`${what} must be a sentence.`)
        return value.trim()
    }

    /**
     * The fields of one operation to save, checked against the architecture and the repository.
     * @param body the entry, as sent
     * @param architecture the architecture as it reads now
     * @param files every file the repository holds
     * @returns the fields to write
     */
    private static OperationEntry(body: Record<string, unknown>, architecture: IArchitecture, files: string[]): object
    {
        const reads = Api.EntryList(body.reads, 'reads')
        const writes = Api.EntryList(body.writes, 'writes')
        for (const datum of [...reads, ...writes]) if (architecture.data[datum] === undefined) throw new Error(`"${datum}" is not a data entry the architecture file declares.`)
        const steps = body.steps === undefined ? undefined : Api.EntryListRaw(body.steps).map((step) =>
        {
            const one = step as { text?: unknown, files?: unknown }
            const words = Api.EntryText(one.text, 'a step')
            if (words === undefined || words === '') throw new Error('Every step needs its text.')
            return { text: words, files: Api.EntryPaths(one.files, 'a step', files) }
        })
        return {
            summary: Api.EntryText(body.summary, 'summary'),
            files: body.files === undefined ? undefined : Api.EntryPaths(body.files, 'files', files),
            reads, writes, steps, rules: Api.EntryList(body.rules, 'rules'),
        }
    }

    /**
     * The fields of one data entry to save, checked against the architecture and the repository.
     * @param body the entry, as sent
     * @param architecture the architecture as it reads now
     * @param files every file the repository holds
     * @returns the fields to write
     */
    private static DataEntry(body: Record<string, unknown>, architecture: IArchitecture, files: string[]): object
    {
        const layer = Api.EntryText(body.layer, 'layer')
        if (layer !== undefined && layer !== '' && !architecture.layers.includes(layer)) throw new Error(`"${layer}" is not a layer the architecture file declares.`)
        return {
            summary: Api.EntryText(body.summary, 'summary'), layer,
            files: body.files === undefined ? undefined : Api.EntryPaths(body.files, 'files', files),
            rules: Api.EntryList(body.rules, 'rules'),
        }
    }

    /**
     * The fields of one subsystem to save: its folders must exist and belong to no other subsystem.
     * @param body the entry, as sent
     * @param architecture the architecture as it reads now
     * @param files every file the repository holds
     * @returns the fields to write
     */
    private static SubsystemEntry(body: Record<string, unknown>, architecture: IArchitecture, files: string[]): object
    {
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        const folders = body.folders === undefined ? undefined : Api.EntryList(body.folders, 'folders')
        for (const folder of folders ?? [])
        {
            if (folder !== '' && !files.some((file) => file.startsWith(folder + '/'))) throw new Error(`"${folder}" holds no file, so it is not a folder in the repository.`)
            for (const [other, entry] of Object.entries(architecture.subsystems))
            {
                if (other !== name && (entry.folders ?? []).includes(folder)) throw new Error(`"${folder}" already belongs to the subsystem "${other}": a folder belongs to one subsystem only.`)
            }
        }
        return { summary: Api.EntryText(body.summary, 'summary'), folders }
    }

    /** A list as sent, refusing anything that is not a list, with its items left as they came. */
    private static EntryListRaw(value: unknown): unknown[]
    {
        if (!Array.isArray(value)) throw new Error('steps must be a list.')
        return value
    }
}
