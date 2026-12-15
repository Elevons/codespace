import type { IncomingMessage, ServerResponse } from 'node:http'
import { Architecture, type IArchitecture } from '../repo/describe/Architecture.ts'
import { CleanPath, type IArchitecturePatch } from '../repo/describe/ArchitectureWrite.ts'
import { DesignGuide } from '../repo/describe/DesignGuide.ts'
import { DesignDriftAsync, DesignLeft, DesignNextAsync, ReadPage, RecordAppliedAsync } from '../repo/describe/Design.ts'
import { DefaultDesignSize } from '../repo/describe/DesignReview.ts'
import { DescribeGuide } from '../repo/describe/DescribeGuide.ts'
import { DraftTour, NormaliseFlow, ReadFlowsAsync, WriteFlowsAsync } from '../repo/report/Flows.ts'
import { Graph } from '../repo/read/Graph.ts'
import { ScanSecretsAsync, Survey } from '../repo/report/Health.ts'
import { JsonStore } from '../repo/JsonStore.ts'
import { Neighbours } from '../repo/report/Neighbours.ts'
import { Context } from '../repo/report/Context.ts'
import { MaxContextPaths, ViewContextNote, VisibleFiles, type IViewAnswer } from '../../public/data/context.ts'
import { ClampSize, DefaultBatch, StatusAsync } from '../repo/describe/Ingest.ts'
import { TakeNextAsync } from '../repo/describe/Next.ts'
import { DefaultRefineSize, Refine } from '../repo/describe/Refine.ts'
import { RefineGuide } from '../repo/describe/RefineGuide.ts'
import { MaxShown } from '../repo/ShowLimits.ts'
import { Snapshot } from '../repo/read/Snapshot.ts'
import { ReadJsonAsync, RefuseOutside, RefuseWrite, SendJson } from './Guard.ts'
import { MapTools, RepoQueryDescription, type IToolList } from './Tools.ts'
import { Endpoints, type IEndpointList } from './Endpoints.ts'
import { ParseExplainAsync, ParseShownAsync, ReadFlowChecksAsync } from './Shown.ts'
import type { IShown, IShownFile } from '../../public/data/shown.ts'
import type { View } from './View.ts'
import type { Workspace } from './Workspace.ts'
import { MapLenses, MaxFlows, OpenKinds, type IFlowView, type MapLens, type OpenKind } from '../../public/data/flows.ts'
import type { IHealthAnswer } from '../../public/data/health.ts'
import { ParseActivity } from '../agent/Activity.ts'
import { IsFolderPath } from '../../public/data/activity.ts'
import { ClampNeighbourDepth } from '../../public/data/neighbours.ts'
import type { IIngestStatus } from '../../public/data/ingest.ts'

export class Api
{
    private readonly allowWrites: boolean

    private readonly cli: string

    public constructor(allowWrites = false, cli = 'src/cli/Cli.ts')
    {
        this.allowWrites = allowWrites
        this.cli = cli
    }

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
        else if (path === '/api/endpoints' && reading)
        {
            const body: IEndpointList = { version: 1, endpoints: [...Endpoints] }
            SendJson(response, 200, body, request)
        }
        else if (path === '/api/architecture' && reading)
        {
            const repo = workspace.repo
            SendJson(response, 200, await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync()), request)
        }
        else if (path === '/api/architecture/summary' && reading)
        {
            const repo = workspace.repo
            const architecture = await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync())
            SendJson(response, 200, Api.ArchitectureSummary(architecture), request)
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
            if (!snapshot.files.includes(file))
            {
                SendJson(response, 400, { error: `"${file}" is not a file in the repository.` })
                return true
            }
            const depth = ClampNeighbourDepth(url.searchParams.get('depth'))
            const neighbours = Neighbours(snapshot.edges, file, depth)
            SendJson(response, 200, { ok: true, path: file, depth, paths: neighbours.map((item) => item.path), neighbours })
        }
        else if (path === '/api/context' && reading)
        {
            const requested = [...new Set(url.searchParams.getAll('path').map((each) => each.trim()).filter((each) => each !== ''))].slice(0, MaxContextPaths)
            SendJson(response, 200, { ok: true, ...await Context.ReadAsync(workspace.repo, requested) }, request)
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
            catch (error)
            {
                SendJson(response, 400, { error: (error as Error).message })
            }
        }
        else if (path === '/api/view' && reading)
        {
            const body: IViewAnswer = {
                shown: view.Shown, isolated: view.Isolated, selected: view.Selected,
                visible: VisibleFiles(view.Shown, view.Isolated, view.Selected),
                context: ViewContextNote,
            }
            SendJson(response, 200, body)
        }
        else if (path === '/api/activity' && reading)
        {
            // What the agent says and reads can be private, so it is kept to this machine.
            const refusal = RefuseOutside(request, this.allowWrites)
            if (refusal !== null)
            {
                SendJson(response, 403, { error: refusal })
                return true
            }
            SendJson(response, 200, view.Trail(Date.now(), url.searchParams.get('agent')))
        }
        else if (path === '/api/view/events' && reading) view.Subscribe(response, RefuseOutside(request, this.allowWrites) === null)
        else if ((path === '/api/architecture' || path === '/api/view' || path === '/api/flows' || path === '/api/ingest/next' || path === '/api/design' || path === '/api/activity') && request.method === 'POST')
        {
            const refusal = RefuseWrite(request, this.allowWrites)
            if (refusal !== null)
            {
                SendJson(response, 403, { error: refusal })
                return true
            }
            let body: Record<string, unknown>
            try { body = await ReadJsonAsync(request) }
            catch (error)
            {
                SendJson(response, 400, { error: (error as Error).message })
                return true
            }
            try
            {
                if (path === '/api/architecture') await this.UpdateArchitectureAsync(response, body, workspace)
                else if (path === '/api/flows') await this.ChangeFlowsAsync(response, body, workspace)
                else if (path === '/api/ingest/next') await this.SendNextAsync(response, body, workspace)
                else if (path === '/api/design') await this.ChangeDesignAsync(response, body, workspace)
                else if (path === '/api/activity') await this.AddActivityAsync(response, body, workspace)
                else await this.ChangeViewAsync(response, body, workspace)
            }
            catch (error)
            {
                SendJson(response, 400, { error: (error as Error).message })
            }
        }
        else if (path === '/api/architecture' && request.method === 'DELETE')
        {
            const refusal = RefuseOutside(request, this.allowWrites)
            if (refusal !== null)
            {
                SendJson(response, 403, { error: refusal })
                return true
            }
            try
            {
                await Architecture.DeleteAsync(workspace.repo.Root)
                view.ArchitectureChanged()
                const repo = workspace.repo
                SendJson(response, 200, await Architecture.ReadAsync(repo.Root, await repo.ListFilesAsync()))
            }
            catch (error)
            {
                SendJson(response, 400, { error: (error as Error).message })
            }
        }
        else return false
        return true
    }

    private async UpdateArchitectureAsync(response: ServerResponse, requestBody: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const updated = await Architecture.UpdateAsync(repo.Root, await repo.ListFilesAsync(), requestBody as IArchitecturePatch)
        await RecordAppliedAsync(repo, requestBody as IArchitecturePatch, updated.architecture)
        workspace.view.ArchitectureChanged()
        SendJson(response, 200, updated)
    }

    private async SendNextAsync(response: ServerResponse, requestBody: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const batch = await TakeNextAsync(repo, ClampSize(requestBody.size, DefaultBatch))
        workspace.view.ArchitectureChanged()
        // The guide rides along with the batch, as the CLI's next does, so an agent working through the tools
        // learns the three passes and the design pass that writes operations, instead of stopping when files run out.
        const guide = batch.remaining > 0 ? { guide: DescribeGuide(this.cli, repo.Root) } : {}
        SendJson(response, 200, { name: repo.Name, root: repo.Root, ...batch, ...guide })
    }

    private async AddActivityAsync(response: ServerResponse, requestBody: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const { activity, unknown, skip } = ParseActivity(requestBody, repo.Root, await workspace.KnownFiles(), Date.now())
        const kept = skip === undefined && workspace.view.Activity(activity)
        SendJson(response, 200, { ok: true, kind: skip === undefined ? activity.kind : null, paths: activity.paths.length, folders: activity.paths.filter(IsFolderPath).length, unknown, ...(kept ? {} : { dropped: true }) })
    }

    private async ChangeFlowsAsync(response: ServerResponse, requestBody: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const name = typeof requestBody.name === 'string' ? requestBody.name.trim() : ''
        if (requestBody.action === 'save')
        {
            const asked = Api.WithDesign(requestBody.flow, workspace.view.Design(), workspace.view.Shown)
            const knownFiles = new Set(await repo.ListFilesAsync())
            const flow = NormaliseFlow(asked, knownFiles, await ReadFlowChecksAsync(asked, workspace, knownFiles))
            const flows = await JsonStore.RunAsync(repo.Root, async () =>
            {
                const currentFlows = await ReadFlowsAsync(repo.Root)
                const updatedFlows = [...currentFlows.filter((item) => item.name.toLowerCase() !== flow.name.toLowerCase()), flow]
                if (updatedFlows.length > MaxFlows) throw new Error(`A repository keeps at most ${MaxFlows} flows; delete one first.`)
                await WriteFlowsAsync(repo.Root, updatedFlows)
                return updatedFlows
            })
            SendJson(response, 200, { ok: true, saved: flow.name, flows })
        }
        else if (requestBody.action === 'delete')
        {
            if (name === '') throw new Error('Give the flow to delete as "name".')
            const result = await JsonStore.RunAsync(repo.Root, async () =>
            {
                const currentFlows = await ReadFlowsAsync(repo.Root)
                const updatedFlows = currentFlows.filter((item) => item.name.toLowerCase() !== name.toLowerCase())
                const removed = updatedFlows.length !== currentFlows.length
                if (removed) await WriteFlowsAsync(repo.Root, updatedFlows)
                return { flows: updatedFlows, removed }
            })
            SendJson(response, 200, { ok: true, deleted: result.removed, flows: result.flows })
        }
        else if (requestBody.action === 'show')
        {
            if (name === '') throw new Error('Give the flow to show as "name".')
            const flows = await ReadFlowsAsync(repo.Root)
            const flow = flows.find((item) => item.name.toLowerCase() === name.toLowerCase())
            if (flow === undefined) throw new Error(`There is no flow named "${name}".`)
            const knownFiles = await repo.ListFilesAsync()
            const checked = NormaliseFlow(flow, new Set(knownFiles))
            await Api.ApplyDesign(workspace, checked.view, repo.Root, knownFiles)
            let unknown: string[] = []
            if (checked.files.length > 0)
            {
                const answer = await ParseShownAsync(checked as unknown as Record<string, unknown>, new Set(knownFiles), workspace)
                workspace.view.Show(answer.shown)
                unknown = answer.unknown
            }
            SendJson(response, 200, { ok: true, shown: checked.files.length, unknown })
        }
        else throw new Error('action must be "save", "delete", or "show".')
    }

    // A flow saved from the map keeps the design view it is opening, and the marks and links on the files it names when it gives none of its own.
    private static WithDesign(flow: unknown, design: IFlowView | null, shown: IShown | null): unknown
    {
        if (typeof flow !== 'object' || flow === null) return flow
        const raw = flow as Record<string, unknown>
        const next: Record<string, unknown> = { ...raw }
        if (design !== null && raw.view === undefined) next.view = design
        if (shown?.marks !== undefined && raw.marks === undefined && raw.links === undefined && raw.concepts === undefined && Api.NamesFiles(raw.files, shown.files))
        {
            next.marks = shown.marks
            next.links = shown.links
            if (shown.concepts !== undefined) next.concepts = shown.concepts
        }
        return next
    }

    private static NamesFiles(asked: unknown, shown: readonly IShownFile[]): boolean
    {
        if (!Array.isArray(asked) || asked.length !== shown.length) return false
        return asked.every((item, index) => (typeof item === 'string' ? item : (item as { path?: unknown } | null)?.path) === shown[index]!.path)
    }

    // The design view a shown flow reopens.
    private static async ApplyDesign(workspace: Workspace, design: IFlowView | undefined, root: string, knownFiles: readonly string[]): Promise<void>
    {
        if (design === undefined) return
        // Check the named open first, so a stale flow cannot change the lens on every page and then fail.
        if (design.open !== undefined) await Api.CheckOpenAsync(root, knownFiles, design.open.kind, design.open.name)
        if (design.lens !== undefined) workspace.view.Lens(design.lens)
        if (design.open !== undefined) workspace.view.Open(design.open.kind, design.open.name)
        if (design.filter !== undefined) workspace.view.Filter(design.filter.subsystems, design.filter.layers)
    }

    // A named open is checked against the architecture, whether it comes from a shown flow or a page's
    // open action, so a name the architecture no longer declares is refused, not pushed to every page.
    private static async OpenCheckedAsync(view: View, root: string, knownFiles: readonly string[], kind: OpenKind, name: string): Promise<void>
    {
        await Api.CheckOpenAsync(root, knownFiles, kind, name)
        view.Open(kind, name)
    }

    private static async CheckOpenAsync(root: string, knownFiles: readonly string[], kind: OpenKind, name: string): Promise<void>
    {
        if (kind !== 'root')
        {
            const architecture = await Architecture.ReadAsync(root, [...knownFiles])
            let names: string[]
            if (kind === 'operation') names = Object.keys(architecture.operations)
            else if (kind === 'datum') names = Object.keys(architecture.data)
            else names = Object.keys(architecture.subsystems)
            if (!names.includes(name)) throw new Error(`The architecture file declares no ${kind} called "${name}".`)
        }
    }

    private static KnownRequests(requestValue: unknown, knownFiles: ReadonlySet<string>): { files: string[], unknown: string[] }
    {
        const listed = Array.isArray(requestValue) ? requestValue.slice(0, MaxShown) : []
        const requested = listed.map((item) => typeof item === 'string' ? item : (item as { path?: unknown })?.path).filter((requestedPath): requestedPath is string => typeof requestedPath === 'string')
        const files: string[] = []
        const unknown: string[] = []
        for (const filePath of requested)
        {
            if (knownFiles.has(filePath))
            {
                if (!files.includes(filePath))
                {
                    files.push(filePath)
                }
            }
            else
            {
                unknown.push(filePath)
            }
        }
        return { files, unknown }
    }

    private async ChangeViewAsync(response: ServerResponse, requestBody: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const view = workspace.view
        const knownFiles = new Set(await workspace.repo.ListFilesAsync())

        if (requestBody.action === 'clear')
        {
            view.Clear()
            SendJson(response, 200, { ok: true })
        }
        else if (requestBody.action === 'isolate')
        {
            const { files, unknown } = Api.KnownRequests(requestBody.files, knownFiles)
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
        else if (requestBody.action === 'select')
        {
            const { files, unknown } = Api.KnownRequests(requestBody.files, knownFiles)
            if (files.length === 0) throw new Error('None of those paths are files in the repository.')
            // The selection draws its own import wires, so a route the map was showing steps aside.
            view.Clear()
            view.Select(files)
            SendJson(response, 200, { ok: true, selected: files.length, unknown })
        }
        else if (requestBody.action === 'focus')
        {
            const filePath = typeof requestBody.path === 'string' ? CleanPath(requestBody.path) : ''
            const isFolder = filePath === '' || [...knownFiles].some((file) => file.startsWith(filePath + '/'))
            if (!knownFiles.has(filePath) && !isFolder) throw new Error(`"${filePath}" is not a file or folder in the repository.`)
            view.Focus(filePath)
            SendJson(response, 200, { ok: true })
        }
        else if (requestBody.action === 'show')
        {
            const { shown, unknown } = await ParseShownAsync(requestBody, knownFiles, workspace)
            view.Show(shown)
            SendJson(response, 200, { ok: true, shown: shown.files.length, unknown })
        }
        else if (requestBody.action === 'explain')
        {
            const { shown, unknown } = await ParseExplainAsync(requestBody, knownFiles, workspace)
            view.Show(shown)
            SendJson(response, 200, { ok: true, marks: shown.marks?.length ?? 0, links: shown.links?.length ?? 0, unknown })
        }
        else if (requestBody.action === 'open')
        {
            const kind = requestBody.kind
            const name = typeof requestBody.name === 'string' ? requestBody.name.trim() : ''
            if (typeof kind !== 'string' || !(OpenKinds as readonly string[]).includes(kind)) throw new Error('kind must be "operation", "subsystem", "datum", or "root".')
            if (kind === 'root')
            {
                view.Open('root', '')
                SendJson(response, 200, { ok: true, open: { kind, name: '' } })
                return
            }
            if (name === '') throw new Error(`Opening a ${kind} needs its name.`)
            await Api.OpenCheckedAsync(view, workspace.repo.Root, [...knownFiles], kind as OpenKind, name)
            SendJson(response, 200, { ok: true, open: { kind, name } })
        }
        else if (requestBody.action === 'lens')
        {
            const lens = requestBody.lens
            if (typeof lens !== 'string' || !(MapLenses as readonly string[]).includes(lens)) throw new Error('lens must be "design", "folders", or "churn".')
            view.Lens(lens as MapLens)
            SendJson(response, 200, { ok: true, lens })
        }
        else if (requestBody.action === 'filter')
        {
            const architecture = await Architecture.ReadAsync(workspace.repo.Root, [...knownFiles])
            const subsystems = Api.PickNames(requestBody.subsystems, Object.keys(architecture.subsystems))
            const layers = Api.PickNames(requestBody.layers, architecture.layers)
            view.Filter(subsystems.keep, layers.keep)
            SendJson(response, 200, { ok: true, subsystems: subsystems.keep, layers: layers.keep, unknown: [...subsystems.unknown, ...layers.unknown] })
        }
        else throw new Error('action must be "show", "explain", "isolate", "select", "focus", "open", "lens", "filter", or "clear".')
    }

    private static PickNames(requestValue: unknown, allowedNames: string[]): { keep: string[], unknown: string[] }
    {
        const keep: string[] = []
        const unknown: string[] = []
        for (const item of Array.isArray(requestValue) ? requestValue : [])
        {
            if (typeof item !== 'string' || item === '') continue
            if (!allowedNames.includes(item))
            {
                unknown.push(item)
                continue
            }
            if (!keep.includes(item)) keep.push(item)
        }
        return { keep, unknown }
    }

    private async ChangeDesignAsync(response: ServerResponse, requestBody: Record<string, unknown>, workspace: Workspace): Promise<void>
    {
        const repo = workspace.repo
        const files = await repo.ListFilesAsync()
        const kind = requestBody.kind
        if (kind !== 'operation' && kind !== 'data' && kind !== 'subsystem' && kind !== 'system') throw new Error('kind must be "operation", "data", "subsystem", or "system".')
        const name = typeof requestBody.name === 'string' ? requestBody.name.trim() : ''
        if (name === '') throw new Error('A name is needed.')

        let patch: IArchitecturePatch
        if (requestBody.remove === true)
        {
            if (kind === 'operation') patch = { operations: { [name]: null } }
            else if (kind === 'data') patch = { data: { [name]: null } }
            else if (kind === 'system') patch = { systems: { [name]: null } }
            else patch = { subsystems: { [name]: null } }
        }
        else
        {
            const architecture = await Architecture.ReadAsync(repo.Root, files)
            if (kind === 'operation') patch = { operations: { [name]: Api.OperationEntry(requestBody, architecture, files) } }
            else if (kind === 'data') patch = { data: { [name]: Api.DataEntry(requestBody, architecture, files) } }
            else if (kind === 'system') patch = { systems: { [name]: Api.SystemEntry(requestBody, architecture) } }
            else patch = { subsystems: { [name]: Api.SubsystemEntry(requestBody, architecture, files) } }
        }

        const updated = await Architecture.UpdateAsync(repo.Root, files, patch)
        await RecordAppliedAsync(repo, patch, updated.architecture)
        workspace.view.ArchitectureChanged()
        let entry: unknown
        if (kind === 'operation') entry = updated.architecture.operations[name]
        else if (kind === 'data') entry = updated.architecture.data[name]
        else if (kind === 'system') entry = updated.architecture.systems[name]
        else entry = updated.architecture.subsystems[name]
        SendJson(response, 200, { ok: true, kind, name, removed: requestBody.remove === true || undefined, entry: entry ?? null, notes: updated.notes })
    }

    private static EntryList(requestValue: unknown, fieldLabel: string): string[]
    {
        if (requestValue === undefined || requestValue === null) return []
        if (!Array.isArray(requestValue)) throw new Error(`${fieldLabel} must be a list.`)
        return requestValue.map((item) =>
        {
            if (typeof item !== 'string' || item.trim() === '') throw new Error(`${fieldLabel} must be non-empty strings.`)
            return item.trim()
        })
    }

    private static EntryPaths(requestValue: unknown, fieldLabel: string, files: string[]): string[]
    {
        const known = new Set(files)
        const named = Api.EntryList(requestValue, fieldLabel)
        for (const filePath of named) if (!known.has(filePath)) throw new Error(`"${filePath}" is not a file in the repository, so ${fieldLabel} cannot name it.`)
        return named
    }

    private static EntryText(requestValue: unknown, fieldLabel: string): string | undefined
    {
        if (requestValue === undefined || requestValue === null) return undefined
        if (typeof requestValue !== 'string') throw new Error(`${fieldLabel} must be a sentence.`)
        return requestValue.trim()
    }

    // The table of contents: subsystems, operations, and data with their summaries, and no per-file entries.
    private static ArchitectureSummary(architecture: IArchitecture): object
    {
        const subsystems = Object.fromEntries(Object.entries(architecture.subsystems).map(([name, entry]) => [name, { summary: entry.summary, folders: entry.folders }]))
        const systems = Object.fromEntries(Object.entries(architecture.systems).map(([name, entry]) => [name, { summary: entry.summary, subsystems: entry.subsystems }]))
        const operations = Object.fromEntries(Object.entries(architecture.operations).map(([name, entry]) => [name, { summary: entry.summary, reads: entry.reads, writes: entry.writes, files: entry.files.length }]))
        const data = Object.fromEntries(Object.entries(architecture.data).map(([name, entry]) => [name, { summary: entry.summary, layer: entry.layer, files: entry.files?.length ?? 0 }]))
        return { layers: architecture.layers, subsystems, systems, operations, data }
    }

    private static OperationEntry(requestBody: Record<string, unknown>, architecture: IArchitecture, files: string[]): object
    {
        const reads = requestBody.reads === undefined ? undefined : Api.EntryList(requestBody.reads, 'reads')
        const writes = requestBody.writes === undefined ? undefined : Api.EntryList(requestBody.writes, 'writes')
        for (const datumName of [...(reads ?? []), ...(writes ?? [])]) if (architecture.data[datumName] === undefined) throw new Error(`"${datumName}" is not a data entry the architecture file declares.`)
        const steps = requestBody.steps === undefined ? undefined : Api.EntryListRaw(requestBody.steps).map((step) =>
        {
            const stepEntry = step as { text?: unknown, files?: unknown }
            const words = Api.EntryText(stepEntry.text, 'a step')
            if (words === undefined || words === '') throw new Error('Every step needs its text.')
            return { text: words, files: Api.EntryPaths(stepEntry.files, 'a step', files) }
        })
        return {
            summary: Api.EntryText(requestBody.summary, 'summary'),
            files: requestBody.files === undefined ? undefined : Api.EntryPaths(requestBody.files, 'files', files),
            reads, writes, steps,
            rules: requestBody.rules === undefined ? undefined : Api.EntryList(requestBody.rules, 'rules'),
        }
    }

    private static DataEntry(requestBody: Record<string, unknown>, architecture: IArchitecture, files: string[]): object
    {
        const layer = Api.EntryText(requestBody.layer, 'layer')
        if (layer !== undefined && layer !== '' && !architecture.layers.includes(layer)) throw new Error(`"${layer}" is not a layer the architecture file declares.`)
        return {
            summary: Api.EntryText(requestBody.summary, 'summary'), layer,
            files: requestBody.files === undefined ? undefined : Api.EntryPaths(requestBody.files, 'files', files),
            rules: requestBody.rules === undefined ? undefined : Api.EntryList(requestBody.rules, 'rules'),
        }
    }

    private static SubsystemEntry(requestBody: Record<string, unknown>, architecture: IArchitecture, files: string[]): object
    {
        const name = typeof requestBody.name === 'string' ? requestBody.name.trim() : ''
        const folders = requestBody.folders === undefined ? undefined : Api.EntryList(requestBody.folders, 'folders').map(CleanPath)
        for (const folder of folders ?? [])
        {
            if (folder === '' || !files.some((file) => file.startsWith(folder + '/'))) throw new Error(`"${folder}" holds no file, so it is not a folder in the repository.`)
            for (const [other, entry] of Object.entries(architecture.subsystems))
            {
                if (other !== name && (entry.folders ?? []).includes(folder)) throw new Error(`"${folder}" already belongs to the subsystem "${other}": a folder belongs to one subsystem only.`)
            }
        }
        return { summary: Api.EntryText(requestBody.summary, 'summary'), folders }
    }

    private static SystemEntry(requestBody: Record<string, unknown>, architecture: IArchitecture): object
    {
        const subsystems = requestBody.subsystems === undefined ? undefined : Api.EntryList(requestBody.subsystems, 'subsystems')
        for (const name of subsystems ?? []) if (architecture.subsystems[name] === undefined) throw new Error(`"${name}" is not a subsystem the architecture file declares.`)
        return { summary: Api.EntryText(requestBody.summary, 'summary'), subsystems }
    }

    private static EntryListRaw(requestValue: unknown): unknown[]
    {
        if (!Array.isArray(requestValue)) throw new Error('steps must be a list.')
        return requestValue
    }
}
