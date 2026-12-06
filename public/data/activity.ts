
export const MaxActivityText = 300

export const MaxActivityPaths = 50

export const MaxTrail = 200

export const ActivityFade = 20

export type ActivityKind = 'read' | 'search' | 'edit' | 'run' | 'say' | 'narrate' | 'end'

export const ActivityKinds: readonly ActivityKind[] = ['read', 'search', 'edit', 'run', 'say', 'narrate', 'end']

export interface IActivity
{
    agent: string
    kind: ActivityKind
    paths: string[]
    text: string
    at: number
}

export interface IAgentRow
{
    agent: string
    at: number
    ended: boolean
    kind: ActivityKind | null
    path: string | null
    caption: string
}

export interface IActivityAnswer
{
    trail: IActivity[]
    live: boolean
    agents: IAgentRow[]
}

export interface ITrailStep
{
    path: string
    note: string
}

export const FILE_ACTIVITY_KINDS = ['read', 'search', 'edit', 'run'] as const

type FileActivityKind = typeof FILE_ACTIVITY_KINDS[number]

// The one verb table: `now` while the agent works, `past` once it is done.
export const ActivityVerbs: Record<FileActivityKind, { now: string, past: string }> = {
    read: { now: 'reading', past: 'Read' },
    search: { now: 'searching', past: 'Searched' },
    edit: { now: 'editing', past: 'Edited' },
    run: { now: 'running a command on', past: 'Ran a command on' },
}

export function NowVerb(kind: string): string
{
    return kind in ActivityVerbs ? ActivityVerbs[kind as FileActivityKind].now : 'touching'
}

export function IsFolderPath(path: string): boolean
{
    return path.endsWith('/')
}

export function TouchesFiles(kind: ActivityKind): kind is FileActivityKind
{
    return (FILE_ACTIVITY_KINDS as readonly ActivityKind[]).includes(kind)
}

export function TrailSteps(activities: readonly IActivity[], limit = MaxTrail): ITrailStep[]
{
    const steps: ITrailStep[] = []
    let caption = ''
    let previous: { path: string, kind: ActivityKind } | null = null
    for (const activity of activities)
    {
        if (activity.kind === 'say' || activity.kind === 'narrate')
        {
            if (activity.text !== '')
            {
                caption = activity.text
            }
            continue
        }
        if (!TouchesFiles(activity.kind))
        {
            continue
        }
        for (const path of activity.paths)
        {
            if (IsFolderPath(path))
            {
                continue
            }
            if (previous !== null && previous.path === path && previous.kind === activity.kind)
            {
                continue
            }
            if (steps.length >= limit)
            {
                return steps
            }
            const verb = ActivityVerbs[activity.kind].past
            steps.push({ path, note: caption !== '' ? caption : verb })
            caption = ''
            previous = { path, kind: activity.kind }
        }
    }
    return steps
}

export function NoteAgentRow(rows: Map<string, IAgentRow>, activity: IActivity): void
{
    const row = rows.get(activity.agent) ?? { agent: activity.agent, at: activity.at, ended: false, kind: null, path: null, caption: '' }
    row.at = activity.at
    row.ended = activity.kind === 'end'
    if (TouchesFiles(activity.kind) && activity.paths.length > 0)
    {
        row.kind = activity.kind
        row.path = activity.paths[activity.paths.length - 1]!
    }
    else if (activity.kind === 'say' || activity.kind === 'narrate')
    {
        if (activity.text !== '')
        {
            row.caption = activity.text
        }
        if (activity.paths.length > 0)
        {
            row.path = activity.paths[activity.paths.length - 1]!
        }
    }
    rows.set(activity.agent, row)
}

export function AgentIsLive(row: IAgentRow, now: number): boolean
{
    return !row.ended && now - row.at < ActivityFade * 1000
}

export function SortedAgentRows(rows: Iterable<IAgentRow>): IAgentRow[]
{
    return [...rows].sort((left, right) => right.at - left.at || left.agent.localeCompare(right.agent))
}
