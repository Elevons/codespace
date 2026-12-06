import { createHash } from 'node:crypto'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { IsInside } from '../JsonStore.ts'
import { IsExcludedFolder } from '../../../public/data/folders.ts'

const VcsSegments = new Set(['.git', '.hg', '.svn'])

const MachineLocalPaths = new Set(['.codespace/ingested.json'])

const TextExtensions = new Set([
    '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs',
    '.json', '.jsonc', '.md', '.mdx', '.css', '.scss', '.sass', '.less',
    '.html', '.htm', '.yml', '.yaml', '.toml', '.xml', '.txt',
    '.sh', '.bash', '.zsh', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts',
    '.swift', '.cs', '.c', '.h', '.cc', '.cpp', '.hpp', '.php', '.sql', '.vue',
    '.svelte', '.graphql', '.gql', '.proto', '.ex', '.exs', '.erl', '.clj', '.lua',
    '.r', '.jl', '.dart', '.scala', '.tf', '.hcl', '.ini',
])

interface IIgnoreRule
{
    base: string
    // The folders between this rule's .gitignore and the opened root, so an ancestor's rule matches the path as it sees it.
    above: string
    pattern: RegExp
    byPath: boolean
    negated: boolean
}

function GlobToRegExp(glob: string): RegExp
{
    let out = '^'
    for (let index = 0; index < glob.length; index++)
    {
        const ch = glob[index]!
        if (ch === '*')
        {
            if (glob[index + 1] === '*')
            {
                // A double star spans folders. "**/" matches zero or more of them, as git
                // rules do, so a bare child like "dev/node_modules" still matches the
                // pattern "dev/**/node_modules" and its whole subtree is skipped.
                if (glob[index + 2] === '/')
                {
                    out += '(?:.*/)?'
                    index += 2
                }
                else
                {
                    out += '.*'
                    index++
                }
            }
            else
            {
                out += '[^/]*'
            }
        }
        else if (ch === '?')
        {
            out += '[^/]'
        }
        else
        {
            out += ch.replace(/[.^$+{}()|[\]\\]/g, '\\$&')
        }
    }
    return new RegExp(out + '$')
}

function ParseGitignore(text: string, base = '', above = ''): IIgnoreRule[]
{
    const rules: IIgnoreRule[] = []
    for (const raw of text.split('\n'))
    {
        let line = raw.trim()
        if (line === '' || line.startsWith('#'))
        {
            continue
        }
        let negated = false
        if (line.startsWith('!'))
        {
            negated = true
            line = line.slice(1)
        }
        const anchored = line.startsWith('/')
        if (anchored)
        {
            line = line.slice(1)
        }
        if (line.endsWith('/'))
        {
            line = line.slice(0, -1)
        }
        if (line === '')
        {
            continue
        }
        rules.push({ base, above, pattern: GlobToRegExp(line), byPath: line.includes('/') || anchored, negated })
    }
    return rules
}

function RuleMatches(rule: IIgnoreRule, relativePath: string): boolean
{
    let sub = rule.above + relativePath
    if (rule.base !== '')
    {
        if (!relativePath.startsWith(rule.base + '/'))
        {
            return false
        }
        sub = relativePath.slice(rule.base.length + 1)
    }
    if (rule.byPath)
    {
        return rule.pattern.test(sub)
    }
    const cut = sub.lastIndexOf('/')
    return rule.pattern.test(cut === -1 ? sub : sub.slice(cut + 1))
}

export class Repo
{
    public readonly Root: string

    public readonly Name: string

    private readonly ignoreRules: readonly IIgnoreRule[]

    private constructor(root: string, ignoreRules: readonly IIgnoreRule[])
    {
        this.Root = root
        this.Name = root.split(sep).filter(Boolean).pop() ?? root
        this.ignoreRules = ignoreRules
    }

    public static async OpenAsync(root: string): Promise<Repo>
    {
        // First we resolve the folder's real path, so a symlink cannot escape it later.
        const real = await realpath(resolve(root))

        // Then we check that it is a folder.
        const info = await stat(real)
        if (!info.isDirectory())
        {
            throw new Error(`${root} is not a folder`)
        }

        // Then we read the repository's own ignore list, so the map shows what git keeps.
        let ignoreRules: IIgnoreRule[] = await Repo.AncestorRulesAsync(real)
        try { ignoreRules = [...ignoreRules, ...ParseGitignore(await readFile(join(real, '.gitignore'), 'utf8'))] }
        catch { /* no .gitignore of its own: an ancestor's rules or the built-in defaults stand in */ }

        return new Repo(real, ignoreRules)
    }

    // A folder opened inside a git repository also obeys the .gitignore files above it, up to the git root.
    private static async AncestorRulesAsync(real: string): Promise<IIgnoreRule[]>
    {
        const chain: string[] = []
        let folder = real
        let root: string | null = null
        for (;;)
        {
            const parent = resolve(folder, '..')
            if (parent === folder)
            {
                break
            }
            chain.unshift(basename(folder))
            folder = parent
            try
            {
                await stat(join(folder, '.git'))
                root = folder
                break
            }
            catch
            {
                /* not the git root yet */
            }
        }
        if (root === null)
        {
            return []
        }
        // chain now lists the folders from just under the git root down to the opened folder.
        const rules: IIgnoreRule[] = []
        let at = root
        for (let index = 0; index < chain.length; index++)
        {
            const above = chain.slice(index).join('/') + '/'
            try { rules.push(...ParseGitignore(await readFile(join(at, '.gitignore'), 'utf8'), '', above)) }
            catch
            {
                /* no .gitignore in this ancestor */
            }
            at = join(at, chain[index]!)
        }
        return rules
    }

    public async ListFilesAsync(): Promise<string[]>
    {
        const files: string[] = []
        await this.CollectAsync(this.Root, '', files)
        files.sort()
        return files
    }

    public async StampAsync(): Promise<{ files: string[], fingerprint: string, stamps: Record<string, string> }>
    {
        const files = await this.ListFilesAsync()
        // Each file's own stamp is kept as well as the combined one, so a page can tell which
        // files moved when the repository changes and flash the boxes that were edited.
        const stamps: Record<string, string> = {}
        const lines = await Promise.all(files.map(async (file) =>
        {
            try
            {
                const info = await stat(join(this.Root, file))
                stamps[file] = `${info.size}:${info.mtimeMs}`
            }
            catch
            {
                // A file that vanished mid-walk changes the list on the next poll.
                stamps[file] = 'gone'
            }
            return `${file}:${stamps[file]}`
        }))
        return { files, stamps, fingerprint: createHash('sha1').update(lines.join('\n')).digest('hex') }
    }

    public async ReadFileAsync(relativePath: string): Promise<string>
    {
        // First we reject a path that would leave the repository or name an excluded subtree.
        if (!this.IsAllowed(relativePath))
        {
            throw new Error('Forbidden')
        }

        const normalized = relative(this.Root, resolve(this.Root, relativePath)).split(sep).join('/')
        const nestedRules = await this.NestedIgnoreRulesAsync(normalized)
        if (nestedRules.length > 0 && this.IsIgnored(normalized, [...this.ignoreRules, ...nestedRules]))
        {
            throw new Error('Forbidden')
        }

        // Then we resolve the file's real path, so a symlink inside the tree cannot point out of it.
        const real = await realpath(join(this.Root, relativePath))
        if (!IsInside(this.Root, real))
        {
            throw new Error('Forbidden')
        }

        // Finally we read the file as text.
        return readFile(real, 'utf8')
    }

    public IsAllowed(relativePath: string): boolean
    {
        if (relativePath === '' || relativePath.includes('\0'))
        {
            return false
        }

        const resolved = resolve(this.Root, relativePath)
        const inside = IsInside(this.Root, resolved)
        if (!inside)
        {
            return false
        }

        const path = relative(this.Root, resolved).split(sep).join('/')
        if (this.IsIgnored(path))
        {
            return false
        }

        return TextExtensions.has(extname(resolved).toLowerCase())
    }

    private async NestedIgnoreRulesAsync(relativePath: string): Promise<IIgnoreRule[]>
    {
        const parts = relativePath.split('/')
        const extra: IIgnoreRule[] = []
        let folder = ''
        for (let index = 0; index < parts.length - 1; index++)
        {
            folder = folder === '' ? parts[index]! : folder + '/' + parts[index]!
            try
            {
                const text = await readFile(join(this.Root, folder, '.gitignore'), 'utf8')
                extra.push(...ParseGitignore(text, folder))
            }
            catch
            {
                /* no nested .gitignore in this ancestor folder */
            }
        }
        return extra
    }

    private IsIgnored(relativePath: string, rules: readonly IIgnoreRule[] = this.ignoreRules): boolean
    {
        const parts = relativePath.split('/')
        if (parts.some((part) => VcsSegments.has(part)))
        {
            return true
        }
        if (MachineLocalPaths.has(relativePath))
        {
            return true
        }

        // With no root .gitignore of its own, the repository falls back to the built-in list.
        if (this.ignoreRules.length === 0 && parts.some((part) => IsExcludedFolder(part)))
        {
            return true
        }
        if (rules.length === 0)
        {
            return false
        }

        // Check every ancestor prefix top-down, last matching rule per prefix winning.
        let prefix = ''
        for (const part of parts)
        {
            prefix = prefix === '' ? part : prefix + '/' + part
            let ignored = false
            for (const rule of rules)
            {
                if (RuleMatches(rule, prefix))
                {
                    ignored = !rule.negated
                }
            }
            if (ignored)
            {
                return true
            }
        }
        return false
    }

    private async CollectAsync(absoluteDir: string, relativeDir: string, files: string[], rules: readonly IIgnoreRule[] = this.ignoreRules): Promise<void>
    {
        // First we read the folder's entries.
        const entries = await readdir(absoluteDir, { withFileTypes: true })

        let activeRules = rules
        if (relativeDir !== '' && entries.some((entry) => entry.isFile() && entry.name === '.gitignore'))
        {
            try
            {
                const nested = ParseGitignore(await readFile(join(absoluteDir, '.gitignore'), 'utf8'), relativeDir)
                if (nested.length > 0)
                {
                    activeRules = [...rules, ...nested]
                }
            }
            catch
            {
                /* unreadable nested .gitignore */
            }
        }

        // Then we walk each one.
        for (const entry of entries)
        {
            const path = relativeDir === '' ? entry.name : relativeDir + '/' + entry.name
            if (this.IsIgnored(path, activeRules))
            {
                continue
            }

            // A folder is walked; a readable file is kept.
            if (entry.isDirectory())
            {
                await this.CollectAsync(join(absoluteDir, entry.name), path, files, activeRules)
                continue
            }

            if (entry.isFile() && TextExtensions.has(extname(entry.name).toLowerCase()))
            {
                files.push(path)
            }
        }
    }
}
