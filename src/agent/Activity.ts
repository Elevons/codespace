import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ActivityKinds, MaxActivityPaths, MaxActivityText, type ActivityKind, type IActivity } from '../../public/data/activity.ts'

const MaxToolText = 120

const SayInterval = 700

const MaxBuffer = 4000

const KnownTtl = 2000

export interface IToolActivity
{
    kind: ActivityKind
    paths: string[]
    text: string
}

const ToolKinds: Record<string, ActivityKind> = {
    read: 'read',
    edit: 'edit', write: 'edit', multiedit: 'edit', notebookedit: 'edit',
    grep: 'search', find: 'search', ls: 'search', glob: 'search',
    bash: 'run',
}

export function RelativePath(root: string, value: unknown): string | null
{
    if (typeof value !== 'string') return null
    const text = value.trim().replace(/\\/g, '/')
    if (text === '') return null
    const base = resolve(root)
    const found = relative(base, isAbsolute(text) ? resolve(text) : resolve(base, text)).split(sep).join('/')
    return found === '' || found === '..' || found.startsWith('../') || isAbsolute(found) ? null : found
}

export function PathsInCommand(command: string, root: string, known: ReadonlySet<string> | null): string[]
{
    const found = new Set<string>()
    for (const word of command.split(/[\s'"`=;|&<>()]+/))
    {
        if (word === '' || word.startsWith('-')) continue
        const path = RelativePath(root, word.replace(/:\d+(:\d+)?$/, ''))
        if (path === null) continue
        if (known === null ? /[./]/.test(path) : known.has(path)) found.add(path)
        if (found.size >= MaxActivityPaths) break
    }
    return [...found]
}

export function SearchResultPaths(text: string, root: string, known: ReadonlySet<string>): string[]
{
    const found = new Set<string>()
    for (const line of text.split('\n'))
    {
        const head = line.replace(/^\s+/, '')
        const whole = RelativePath(root, head.trimEnd())
        const before = RelativePath(root, head.replace(/:.*$/, ''))
        const path = whole !== null && known.has(whole) ? whole : before !== null && known.has(before) ? before : null
        if (path !== null) found.add(path)
        if (found.size >= MaxActivityPaths) break
    }
    return [...found]
}

export function ToolActivity(tool: string, args: unknown, root: string, known: ReadonlySet<string> | null): IToolActivity | null
{
    const kind = ToolKinds[tool.toLowerCase()]
    if (kind === undefined) return null
    const given = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>
    const paths: string[] = []
    if (kind === 'run')
    {
        if (typeof given.command === 'string') paths.push(...PathsInCommand(given.command, root, known))
    }
    else
    {
        for (const value of [given.file_path, given.path, given.notebook_path])
        {
            const path = RelativePath(root, value)
            if (path !== null && (known === null || known.has(path)) && !paths.includes(path)) paths.push(path)
        }
    }
    const said = kind === 'run' ? given.command : kind === 'search' ? given.pattern : undefined
    return { kind, paths: paths.slice(0, MaxActivityPaths), text: typeof said === 'string' ? Clip(said, MaxToolText) : '' }
}

export function ResultText(result: unknown): string
{
    if (typeof result === 'string') return result
    const content = (result as { content?: unknown } | null)?.content
    if (!Array.isArray(content)) return ''
    return content.map((part) => (part as { type?: string, text?: unknown })?.type === 'text' ? String((part as { text: unknown }).text) : '').join('\n')
}

export function LatestSentence(text: string): string
{
    const parts = text.split(/(?<=[.!?])\s+|\n+/)
    if (!/[.!?]\s*$/.test(text) && !/\n\s*$/.test(text)) parts.pop()
    for (let index = parts.length - 1; index >= 0; index--)
    {
        const sentence = parts[index]!.replace(/\s+/g, ' ').trim()
        if (sentence !== '') return Clip(sentence, MaxActivityText)
    }
    return ''
}

function Clip(text: string, length: number): string
{
    const flat = text.replace(/\s+/g, ' ').trim()
    return flat.length > length ? flat.slice(0, length - 1) + '…' : flat
}

export function ParseActivity(body: Record<string, unknown>, root: string, known: ReadonlySet<string>, now: number): { activity: IActivity, unknown: string[] }
{
    const kind = body.kind
    if (typeof kind !== 'string' || !(ActivityKinds as readonly string[]).includes(kind)) throw new Error(`kind must be one of ${ActivityKinds.join(', ')}.`)
    if (body.agent !== undefined && typeof body.agent !== 'string') throw new Error('agent must be a string.')
    if (body.text !== undefined && typeof body.text !== 'string') throw new Error('text must be a string.')
    if (body.paths !== undefined && !Array.isArray(body.paths)) throw new Error('paths must be a list of file paths.')
    const paths: string[] = []
    const unknown: string[] = []
    for (const item of (body.paths ?? []) as unknown[])
    {
        const path = RelativePath(root, item)
        if (path !== null && known.has(path)) { if (!paths.includes(path) && paths.length < MaxActivityPaths) paths.push(path) }
        else if (typeof item === 'string') unknown.push(item)
    }
    const agent = Clip(String(body.agent ?? '').replace(/[\x00-\x1f]/g, ' '), 40) || 'agent'
    return { activity: { agent, kind: kind as ActivityKind, paths, text: Clip(String(body.text ?? ''), MaxActivityText), at: now }, unknown }
}

export class ActivityRelay
{
    private readonly root: () => string
    private readonly files: () => Promise<readonly string[]>
    private readonly emit: (activity: IActivity) => void
    private readonly agent: string
    private readonly now: () => number

    private buffer = ''

    private said = ''
    private saidAt = -Infinity

    private known: { set: Set<string>, at: number, root: string } | null = null

    private queue: Promise<void> = Promise.resolve()

    public constructor(root: () => string, files: () => Promise<readonly string[]>, emit: (activity: IActivity) => void, agent = 'chat', now: () => number = Date.now)
    {
        this.root = root
        this.files = files
        this.emit = emit
        this.agent = agent
        this.now = now
    }

    public Idle(): Promise<void>
    {
        return this.queue
    }

    public Handle(event: { type: string, [key: string]: unknown }): void
    {
        if (event.type === 'message_update')
        {
            const inner = event.assistantMessageEvent as { type?: string, delta?: string } | undefined
            if (inner?.type === 'text_delta' && typeof inner.delta === 'string') this.Text(inner.delta)
        }
        else if (event.type === 'tool_execution_start')
        {
            this.Say(true)
            const tool = String(event.toolName)
            const root = this.root()
            this.Enqueue(async () =>
            {
                const mapped = ToolActivity(tool, event.args, root, await this.Known())
                return mapped === null ? [] : [this.Make(mapped.kind, mapped.paths, mapped.text)]
            })
        }
        else if (event.type === 'tool_execution_end' && ToolKinds[String(event.toolName).toLowerCase()] === 'search' && event.isError !== true)
        {
            const text = ResultText(event.result)
            const root = this.root()
            this.Enqueue(async () =>
            {
                const paths = SearchResultPaths(text, root, await this.Known())
                return paths.length === 0 ? [] : [this.Make('search', paths, '')]
            })
        }
    }

    public End(): void
    {
        this.Say(true)
        this.buffer = ''
        this.said = ''
        this.Enqueue(async () => [this.Make('end', [], '')])
    }

    private Text(delta: string): void
    {
        this.buffer = (this.buffer + delta).slice(-MaxBuffer)
        this.Say(false)
    }

    private Say(force: boolean): void
    {
        const at = this.now()
        if (!force && at - this.saidAt < SayInterval) return
        const sentence = LatestSentence(this.buffer)
        if (force) this.buffer = ''
        if (sentence === '' || sentence === this.said) return
        this.said = sentence
        this.saidAt = at
        this.Enqueue(async () => [{ agent: this.agent, kind: 'say', paths: [], text: sentence, at }])
    }

    private Make(kind: ActivityKind, paths: string[], text: string): IActivity
    {
        return { agent: this.agent, kind, paths, text, at: this.now() }
    }

    private async Known(): Promise<Set<string>>
    {
        const root = this.root()
        if (this.known === null || this.known.root !== root || this.now() - this.known.at > KnownTtl)
            this.known = { set: new Set(await this.files()), at: this.now(), root }
        return this.known.set
    }

    private Enqueue(work: () => Promise<IActivity[]>): void
    {
        this.queue = this.queue.then(async () => { for (const activity of await work()) this.emit(activity) }).catch(() => undefined)
    }
}
