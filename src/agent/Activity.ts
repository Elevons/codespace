import { isAbsolute, relative, resolve, sep } from 'node:path'
import { ActivityKinds, FILE_ACTIVITY_KINDS, MaxActivityPaths, MaxActivityText, type ActivityKind, type IActivity } from '../../public/data/activity.ts'

const MaxToolText = 120

const MaxBuffer = 4000

const ToolKinds: Record<string, ActivityKind> = {
    read: 'read',
    edit: 'edit', write: 'edit', delete: 'edit', move: 'edit',
    grep: 'search', find: 'search', ls: 'search', search: 'search',
    bash: 'run', run_command: 'run', execute: 'run',
}

const ResultFileTools: ReadonlySet<string> = new Set(['grep', 'find', 'ls', 'search'])

// A run tool whose command lists or searches files has files in its output too.
const SearchCommand = /^\s*(?:\w+=\S+\s+)*(?:grep|egrep|fgrep|rg|find|ls|fd|fdfind|git\s+(?:-C\s+\S+\s+)?grep)(?:\s|$)/

function IsSearchCommand(command: string): boolean
{
    return SearchCommand.test(StripCd(command))
}

// A raw payload may be large; only this much of a command or result is scanned.
const MaxScan = 200_000
const MaxCommandScan = 4000

export function RelativePath(root: string, value: unknown, from: string = root): string | null
{
    if (typeof value !== 'string')
    {
        return null
    }
    const text = value.trim().replace(/\\/g, '/')
    if (text === '')
    {
        return null
    }
    const base = resolve(root)
    const found = relative(base, isAbsolute(text) ? resolve(text) : resolve(from, text)).split(sep).join('/')
    return found === '' || found === '..' || found.startsWith('../') || isAbsolute(found) ? null : found
}

const LeadingCd = /^\s*cd\s+("[^"]*"|'[^']*'|[^\s&;|]+)\s*&&\s*/

function SplitCd(command: string): { dir: string | null, rest: string }
{
    const match = LeadingCd.exec(command)
    if (match === null)
    {
        return { dir: null, rest: command }
    }
    return { dir: match[1]!.replace(/^["']|["']$/g, ''), rest: command.slice(match[0].length) }
}

export function StripCd(command: string): string
{
    let text = command
    for (let times = 0; times < 3; times++)
    {
        const split = SplitCd(text)
        if (split.dir === null)
        {
            break
        }
        text = split.rest
    }
    return text
}

export function MatchKnown(path: string, known: ReadonlySet<string>): string | null
{
    if (known.has(path))
    {
        return path
    }
    if (path === '' || !/[./]/.test(path) || path.startsWith('/') || path.split('/').includes('..'))
    {
        return null
    }
    const tail = `/${path.replace(/^\.\//, '')}`
    let found: string | null = null
    for (const candidate of known)
    {
        if (!candidate.endsWith(tail))
        {
            continue
        }
        if (found !== null)
        {
            return null
        }
        found = candidate
    }
    return found
}

const FolderSets = new WeakMap<ReadonlySet<string>, Set<string>>()

// The folders the known files sit in, every level, without a trailing slash.
function KnownFolders(known: ReadonlySet<string>): Set<string>
{
    let folders = FolderSets.get(known)
    if (folders === undefined)
    {
        folders = new Set<string>()
        for (const file of known)
        {
            for (let slash = file.indexOf('/'); slash > 0; slash = file.indexOf('/', slash + 1))
            {
                folders.add(file.slice(0, slash))
            }
        }
        FolderSets.set(known, folders)
    }
    return folders
}

// A known file, else a known folder as `folder/`, else null.
function MatchKnownPath(path: string, known: ReadonlySet<string>): string | null
{
    return MatchKnown(path, known) ?? (KnownFolders(known).has(path.replace(/\/$/, '')) ? path.replace(/\/$/, '') + '/' : null)
}

function CommandDir(command: string, cwd: string): { from: string, rest: string }
{
    let from = cwd
    let rest = command
    for (let times = 0; times < 3; times++)
    {
        const split = SplitCd(rest)
        if (split.dir === null)
        {
            break
        }
        from = isAbsolute(split.dir) ? split.dir : resolve(from, split.dir)
        rest = split.rest
    }
    return { from, rest }
}

export function PathsInCommand(command: string, root: string, known: ReadonlySet<string> | null, cwd: string = root): string[]
{
    const found = new Set<string>()
    const { from, rest } = CommandDir(command, cwd)
    for (const word of rest.split(/[\s'"`=;|&<>()]+/))
    {
        if (word === '' || word.startsWith('-'))
        {
            continue
        }
        const bare = word.replace(/:\d+(:\d+)?$/, '')
        const path = RelativePath(root, bare, from)
        if (path === null)
        {
            continue
        }
        if (known === null)
        {
            if (/[./]/.test(bare))
            {
                found.add(path)
            }
        }
        else
        {
            const matched = MatchKnownPath(path, known)
            if (matched !== null)
            {
                found.add(matched)
            }
        }
        if (found.size >= MaxActivityPaths)
        {
            break
        }
    }
    return [...found]
}

export function SearchResultPaths(text: string, root: string, known: ReadonlySet<string>, from: string = root): string[]
{
    const found = new Set<string>()
    for (const line of text.split('\n'))
    {
        const head = line.replace(/^\s+/, '')
        const whole = RelativePath(root, head.trimEnd(), from)
        const before = RelativePath(root, head.replace(/:.*$/, ''), from)
        let path: string | null = null
        if (whole !== null && known.has(whole))
        {
            path = whole
        }
        else if (before !== null && known.has(before))
        {
            path = before
        }
        else
        {
            path = MatchKnown(before ?? '', known)
        }
        if (path !== null)
        {
            found.add(path)
        }
        if (found.size >= MaxActivityPaths)
        {
            break
        }
    }
    return [...found]
}

interface IToolCall
{
    tool: unknown
    args?: unknown
    result?: unknown
    paths?: unknown
    text?: unknown
    cwd?: string
}

interface IMappedTool
{
    kind: ActivityKind
    paths: string[]
    text: string
    unknown: string[]
}

interface IParsedActivity
{
    activity: IActivity
    unknown: string[]
    skip?: true
}

function AddPath(root: string, value: unknown, from: string, known: ReadonlySet<string> | null, paths: string[], unknown: string[]): void
{
    const resolved = RelativePath(root, value, from)
    // The repository root is where everything is, so it points at nothing and is not an unknown path either.
    if (resolved === null && typeof value === 'string' && value.trim() !== '' && resolve(from, value.trim()) === resolve(root))
    {
        return
    }
    let path: string | null = null
    if (resolved !== null)
    {
        path = known === null ? resolved : MatchKnownPath(resolved, known)
    }
    if (path !== null)
    {
        if (!paths.includes(path) && paths.length < MaxActivityPaths)
        {
            paths.push(path)
        }
    }
    else if (typeof value === 'string' && value.trim() !== '' && !unknown.includes(value))
    {
        unknown.push(value)
    }
}

// The one mapping from a tool call to an activity: raw args, an agent's own reported paths and text
// (ACP form), and a search's result. Null for a tool the map does not draw.
export function MapToolCall(call: IToolCall, root: string, known: ReadonlySet<string> | null, cwd: string = call.cwd ?? root): IMappedTool | null
{
    const kind = typeof call.tool === 'string' ? ToolKinds[call.tool] : undefined
    if (kind === undefined)
    {
        return null
    }
    const given = (typeof call.args === 'object' && call.args !== null && !Array.isArray(call.args) ? call.args : {}) as Record<string, unknown>
    const paths: string[] = []
    const unknown: string[] = []
    const reported = Array.isArray(call.paths) ? call.paths : []
    for (const value of reported.slice(0, MaxActivityPaths * 2))
    {
        AddPath(root, value, cwd, known, paths, unknown)
    }
    let command: string | undefined = undefined
    if (typeof given.command === 'string')
    {
        command = given.command
    }
    else if (typeof call.text === 'string' && kind === 'run')
    {
        command = call.text
    }
    if (kind === 'run')
    {
        if (paths.length === 0 && command !== undefined)
        {
            paths.push(...PathsInCommand(command.slice(0, MaxCommandScan), root, known, cwd))
        }
    }
    else
    {
        if (given.path !== undefined)
        {
            AddPath(root, given.path, cwd, known, paths, unknown)
        }
    }
    const reads = IsSearchWithResult(call.tool) || (kind === 'run' && command !== undefined && IsSearchCommand(command.slice(0, MaxCommandScan)))
    if (reads && known !== null && call.result !== undefined)
    {
        let from = cwd
        if (kind === 'run' && command !== undefined)
        {
            from = CommandDir(command.slice(0, MaxCommandScan), cwd).from
        }
        else if (given.path !== undefined && typeof call.tool === 'string' && call.tool === 'ls')
        {
            from = resolve(cwd, String(given.path))
        }
        for (const path of SearchResultPaths(ResultText(call.result).slice(0, MaxScan), root, known, from))
        {
            if (!paths.includes(path) && paths.length < MaxActivityPaths)
            {
                paths.push(path)
            }
        }
    }
    let said: string | undefined = undefined
    if (kind === 'run')
    {
        said = command
    }
    else if (kind === 'search' && typeof given.pattern === 'string')
    {
        said = given.pattern
    }
    else if (typeof call.text === 'string')
    {
        said = call.text
    }
    const limit = typeof given.command === 'string' || typeof given.pattern === 'string' ? MaxToolText : MaxActivityText
    let text = ''
    if (said !== undefined)
    {
        text = Clip(kind === 'run' ? StripCd(said) : said, limit)
    }
    return { kind, paths: paths.slice(0, MaxActivityPaths), text, unknown }
}

function IsSearchWithResult(tool: unknown): boolean
{
    return typeof tool === 'string' && ResultFileTools.has(tool)
}

export function ResultText(result: unknown): string
{
    if (typeof result === 'string')
    {
        return result
    }
    const content = (result as { content?: unknown } | null)?.content
    if (!Array.isArray(content))
    {
        return ''
    }
    return content.map((part) => (part as { type?: string, text?: unknown })?.type === 'text' ? String((part as { text: unknown }).text) : '').join('\n')
}

export function LatestSentence(text: string): string
{
    const parts = text.split(/(?<=[.!?])\s+|\n+/)
    if (!/[.!?]\s*$/.test(text) && !/\n\s*$/.test(text))
    {
        parts.pop()
    }
    for (let index = parts.length - 1; index >= 0; index--)
    {
        const sentence = parts[index]!.replace(/\s+/g, ' ').trim()
        if (sentence !== '')
        {
            return Clip(sentence, MaxActivityText)
        }
    }
    return ''
}

export function Clip(text: string, length: number): string
{
    const flat = text.replace(/\s+/g, ' ').trim()
    return flat.length > length ? flat.slice(0, length - 1) + '…' : flat
}

export function ParseActivity(body: Record<string, unknown>, root: string, known: ReadonlySet<string>, now: number): IParsedActivity
{
    if (body.agent !== undefined && typeof body.agent !== 'string')
    {
        throw new Error('agent must be a string.')
    }
    if (body.text !== undefined && typeof body.text !== 'string')
    {
        throw new Error('text must be a string.')
    }
    if (body.paths !== undefined && !Array.isArray(body.paths))
    {
        throw new Error('paths must be a list of file paths.')
    }
    if (body.cwd !== undefined && typeof body.cwd !== 'string')
    {
        throw new Error('cwd must be a string.')
    }
    const agent = Clip(String(body.agent ?? '').replace(/[\x00-\x1f]/g, ' '), 40) || 'agent'
    if (body.tool !== undefined)
    {
        // A tool wins over a kind: the kind is what the tool maps to.
        const mapped = MapToolCall(body as unknown as IToolCall, root, known, resolve(root, body.cwd ?? '.'))
        if (mapped === null)
        {
            return { activity: { agent, kind: 'run', paths: [], text: '', at: now }, unknown: [], skip: true }
        }
        return { activity: { agent, kind: mapped.kind, paths: mapped.paths, text: mapped.text, at: now }, unknown: mapped.unknown }
    }
    const kind = body.kind
    if (typeof kind !== 'string' || !(ActivityKinds as readonly string[]).includes(kind))
    {
        throw new Error(`kind must be one of ${ActivityKinds.join(', ')}.`)
    }
    const paths: string[] = []
    const unknown: string[] = []
    for (const item of (body.paths ?? []) as unknown[])
    {
        AddPath(root, item, root, known, paths, unknown)
    }
    const said = String(body.text ?? '')
    let text: string
    if (kind === 'say')
    {
        text = LatestSentence(said)
    }
    else
    {
        text = Clip(kind === 'run' ? StripCd(said) : said, MaxActivityText)
    }
    // An unfinished tail of a running message says nothing yet.
    return { activity: { agent, kind: kind as ActivityKind, paths, text, at: now }, unknown, ...(kind === 'say' && text === '' ? { skip: true as const } : {}) }
}

export const DuplicateWindow = 2000

export function IsEmptyActivity(activity: IActivity): boolean
{
    return ((FILE_ACTIVITY_KINDS as readonly ActivityKind[]).includes(activity.kind) && activity.paths.length === 0 && activity.text === '')
}

export function IsDuplicate(previous: IActivity, next: IActivity): boolean
{
    if (!(FILE_ACTIVITY_KINDS as readonly ActivityKind[]).includes(next.kind) || previous.agent !== next.agent || previous.kind !== next.kind)
    {
        return false
    }
    if (next.at - previous.at > DuplicateWindow || previous.paths.length !== next.paths.length)
    {
        return false
    }
    if (previous.paths.some((path, index) => path !== next.paths[index]))
    {
        return false
    }
    const previousText = StripCd(previous.text), nextText = StripCd(next.text)
    return previousText === nextText || previousText.endsWith(nextText) || nextText.endsWith(previousText)
}

interface IRelayEvent
{
    type: string
    [key: string]: unknown
}

export class ActivityRelay
{
    private readonly root: () => string
    private readonly files: () => Promise<ReadonlySet<string>>
    private readonly emit: (activity: IActivity) => void
    private readonly agent: string
    private readonly now: () => number

    private buffer = ''

    private said = ''

    private queue: Promise<void> = Promise.resolve()

    public constructor(root: () => string, files: () => Promise<ReadonlySet<string>>, emit: (activity: IActivity) => void, agent = 'chat', now: () => number = Date.now)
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

    public Handle(event: IRelayEvent): void
    {
        if (event.type === 'message_update')
        {
            const inner = event.assistantMessageEvent as { type?: string, delta?: string } | undefined
            if (inner?.type === 'text_delta' && typeof inner.delta === 'string')
            {
                this.RecordTextDelta(inner.delta)
            }
        }
        else if (event.type === 'tool_execution_start')
        {
            this.EmitLatestSentence(true)
            const tool = String(event.toolName)
            const root = this.root()
            this.Enqueue(async () =>
            {
                const mapped = MapToolCall({ tool, args: event.args }, root, await this.files())
                return mapped === null ? [] : [this.BuildActivity(mapped.kind, mapped.paths, mapped.text)]
            })
        }
        else if (event.type === 'tool_execution_end' && IsSearchWithResult(event.toolName) && event.isError !== true)
        {
            const text = ResultText(event.result)
            const root = this.root()
            this.Enqueue(async () =>
            {
                const paths = SearchResultPaths(text, root, await this.files())
                return paths.length === 0 ? [] : [this.BuildActivity('search', paths, '')]
            })
        }
    }

    public End(): void
    {
        this.EmitLatestSentence(true)
        this.buffer = ''
        this.said = ''
        this.Enqueue(async () => [this.BuildActivity('end', [], '')])
    }

    private RecordTextDelta(delta: string): void
    {
        this.buffer = (this.buffer + delta).slice(-MaxBuffer)
        this.EmitLatestSentence(false)
    }

    private EmitLatestSentence(clear: boolean): void
    {
        const sentence = LatestSentence(this.buffer)
        if (clear)
        {
            this.buffer = ''
        }
        if (sentence === '' || sentence === this.said)
        {
            return
        }
        this.said = sentence
        const at = this.now()
        this.Enqueue(async () => [{ agent: this.agent, kind: 'say', paths: [], text: sentence, at }])
    }

    private BuildActivity(kind: ActivityKind, paths: string[], text: string): IActivity
    {
        return { agent: this.agent, kind, paths, text, at: this.now() }
    }

    private Enqueue(work: () => Promise<IActivity[]>): void
    {
        this.queue = this.queue.then(async () =>
        {
            for (const activity of await work())
            {
                this.emit(activity)
            }
        }).catch(() => undefined)
    }
}
