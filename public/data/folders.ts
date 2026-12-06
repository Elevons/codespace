
// Which folders Codespace treats as generated, vendored, or otherwise not the person's own code.
// Each folder name is written here once, with every policy it takes part in, so one name serves
// the browser and the server together rather than drifting into three lists that disagree.

// A policy a folder name can take part in:
//   list   - Repo leaves it out of the file list when a repository has no .gitignore of its own
//   settle - Ingest settles its files with a summary alone, so no read is spent on them
//   extras - the browser's Extras toggle hides the folder from the map
export type FolderPolicy = 'list' | 'settle' | 'extras'

export interface IFolderRule
{
    name: string
    policies: FolderPolicy[]
    // The Extras toggle hides `docs`, `scripts`, and `.codespace` only at the repository root;
    // every other name is hidden wherever it is found.
    rootOnly?: boolean
}

// Every folder name Codespace treats as not the person's own code, each written once with the
// policies it takes part in. A name added here reaches the browser and the server together.
export const GeneratedFolders: readonly IFolderRule[] = [
    { name: 'node_modules', policies: ['list', 'extras'] },
    { name: 'bower_components', policies: ['extras'] },
    { name: 'jspm_packages', policies: ['extras'] },
    { name: 'vendor', policies: ['list', 'settle', 'extras'] },
    { name: 'third_party', policies: ['settle', 'extras'] },
    { name: 'third-party', policies: ['extras'] },
    { name: 'site-packages', policies: ['extras'] },
    { name: '__pycache__', policies: ['list', 'extras'] },
    { name: '.venv', policies: ['list', 'extras'] },
    { name: 'venv', policies: ['extras'] },
    { name: 'Pods', policies: ['extras'] },
    { name: 'Carthage', policies: ['extras'] },
    { name: '.codespace', policies: ['settle', 'extras'], rootOnly: true },
    { name: 'dist', policies: ['list', 'settle'] },
    { name: 'build', policies: ['list', 'settle'] },
    { name: 'out', policies: ['list', 'settle'] },
    { name: 'coverage', policies: ['list'] },
    { name: 'logs', policies: ['list'] },
    { name: '.next', policies: ['list'] },
    { name: '.nuxt', policies: ['list'] },
    { name: 'target', policies: ['list'] },
    { name: '.cache', policies: ['list'] },
    { name: '.idea', policies: ['list'] },
    { name: '.vscode', policies: ['list'] },
    { name: '.trail', policies: ['list'] },
    { name: '.claude', policies: ['list'] },
    { name: '.turbo', policies: ['list'] },
    { name: '.parcel-cache', policies: ['list'] },
    { name: '.pytest_cache', policies: ['list'] },
    { name: 'tmp', policies: ['list'] },
    { name: 'tests', policies: ['extras'] },
    { name: 'docs', policies: ['extras'], rootOnly: true },
    { name: 'scripts', policies: ['extras'], rootOnly: true },
]

const policiesByName = new Map<string, IFolderRule>()
for (const rule of GeneratedFolders) policiesByName.set(rule.name, rule)

function hasPolicy(name: string, policy: FolderPolicy): boolean
{
    return policiesByName.get(name)?.policies.includes(policy) ?? false
}

// Whether Repo leaves this folder name out of the file list. Matched against a single path segment.
export function IsExcludedFolder(name: string): boolean
{
    return hasPolicy(name, 'list')
}

// Whether Ingest settles this folder's files with a summary alone. Matched against a single path segment.
export function IsSettledFolder(name: string): boolean
{
    return hasPolicy(name, 'settle')
}

// Whether the browser's Extras toggle hides this folder. Matched against the whole folder path: a
// name at any depth is hidden, but `docs`, `scripts`, and `.codespace` only at the repository root.
export function IsExtraFolder(id: string): boolean
{
    const cut = id.lastIndexOf('/')
    const name = cut === -1 ? id : id.slice(cut + 1)
    const rule = policiesByName.get(name)
    if (rule === undefined || !rule.policies.includes('extras')) return false
    return rule.rootOnly !== true || id === name
}
