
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

export interface IActivityAnswer
{
    trail: IActivity[]
    live: boolean
}

export interface ITrailStep
{
    path: string
    note: string
}

export const ActivityVerb: Record<ActivityKind, string> = {
    read: 'Read', search: 'Searched', edit: 'Edited', run: 'Ran a command on', say: '', narrate: '', end: '',
}

export function TouchesFiles(kind: ActivityKind): boolean
{
    return kind === 'read' || kind === 'search' || kind === 'edit' || kind === 'run'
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
            if (activity.text !== '') caption = activity.text
            continue
        }
        if (!TouchesFiles(activity.kind)) continue
        for (const path of activity.paths)
        {
            if (previous !== null && previous.path === path && previous.kind === activity.kind) continue
            if (steps.length >= limit) return steps
            const verb = ActivityVerb[activity.kind]
            steps.push({ path, note: caption !== '' ? caption : verb })
            caption = ''
            previous = { path, kind: activity.kind }
        }
    }
    return steps
}
