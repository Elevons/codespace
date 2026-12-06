import { existsSync, watch, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { ArchitecturePath, CodespaceFolder } from '../repo/JsonStore.ts'
import { Repo } from '../repo/read/Repo.ts'
import { View } from './View.ts'

interface IRecentRepo
{
    name: string
    root: string
}

export interface IWorkspaceInfo extends IRecentRepo
{
    recent: IRecentRepo[]
    pinned: boolean
}

const MaxRecent = 8

const WatchQuiet = 150

const KnownFilesTtl = 2000

export class Workspace
{
    public repo: Repo

    public readonly view: View

    public readonly pinned: boolean

    private recent: IRecentRepo[]

    private watcher: FSWatcher | null = null

    // The file list, kept for a moment so a busy agent does not list the tree on every call.
    private known: { root: string, at: number, files: Promise<ReadonlySet<string>> } | null = null

    private watchTimer: NodeJS.Timeout | null = null

    private constructor(repo: Repo, pinned: boolean)
    {
        this.repo = repo
        this.pinned = pinned
        this.view = new View()
        this.recent = []
        this.Remember(repo)
        this.Watch()
    }

    public static async OpenAsync(path: string, pinned = false): Promise<Workspace>
    {
        return new Workspace(await Repo.OpenAsync(Workspace.ResolvePath(path)), pinned)
    }

    public KnownFiles(now: number = Date.now()): Promise<ReadonlySet<string>>
    {
        const root = this.repo.Root
        if (this.known === null || this.known.root !== root || now - this.known.at > KnownFilesTtl)
        {
            const files = this.repo.ListFilesAsync().then((list) => new Set(list) as ReadonlySet<string>)
            files.catch(() =>
            {
                if (this.known?.files === files)
                {
                    this.known = null
                }
            })
            this.known = { root, at: now, files }
        }
        return this.known.files
    }

    public get Info(): IWorkspaceInfo
    {
        return { name: this.repo.Name, root: this.repo.Root, recent: this.pinned ? [] : [...this.recent], pinned: this.pinned }
    }

    public async SwitchAsync(path: string): Promise<IWorkspaceInfo>
    {
        if (this.pinned)
        {
            throw new Error('This page reads the repository it was opened with (?repo=), so it cannot switch.')
        }

        const openedRepo = await Repo.OpenAsync(Workspace.ResolvePath(path))
        this.repo = openedRepo
        this.Watch()
        this.view.Clear()
        this.view.Isolate(null)
        this.view.Select(null)
        this.view.ResetDesign()
        this.Remember(openedRepo)
        this.view.RepoChanged()
        return this.Info
    }

    public Close(): void
    {
        if (this.watchTimer !== null)
        {
            clearTimeout(this.watchTimer)
            this.watchTimer = null
        }

        this.watcher?.close()
        this.watcher = null
    }

    private Watch(): void
    {
        this.watcher?.close()
        this.watcher = null
        try
        {
            this.watcher = watch(join(this.repo.Root, CodespaceFolder), { persistent: false }, (_event, name) =>
            {
                // A write or a rename into place names the file; a change below the folder leaves it unnamed.
                if (name !== null && String(name) !== basename(ArchitecturePath))
                {
                    return
                }

                this.Changed()
            })
            this.watcher.on('error', () =>
            {
                this.watcher?.close()
                this.watcher = null
            })
        }
        catch
        {
            this.WatchForFolder()
        }
    }

    // The repository has not been described yet, so .codespace does not exist and watching inside it
    // throws. Watch the root for the folder to appear, then watch inside it, so a first apply is picked
    // up on its own like any later hand-edit; without this the watcher stays empty for the whole session.
    private WatchForFolder(): void
    {
        this.watcher = null
        try
        {
            this.watcher = watch(this.repo.Root, { persistent: false }, () =>
            {
                if (existsSync(join(this.repo.Root, CodespaceFolder)))
                {
                    this.Watch()
                }
            })
            this.watcher.on('error', () =>
            {
                this.watcher?.close()
                this.watcher = null
            })
        }
        catch
        {
            this.watcher = null
        }
    }

    private Changed(): void
    {
        if (this.watchTimer !== null)
        {
            return
        }

        this.watchTimer = setTimeout(() =>
        {
            this.watchTimer = null
            this.view.ArchitectureChanged()
        }, WatchQuiet)
        this.watchTimer.unref()
    }

    public static ResolvePath(path: string): string
    {
        const trimmed = path.trim()
        if (trimmed === '~')
        {
            return homedir()
        }

        if (trimmed.startsWith('~/'))
        {
            return resolve(homedir(), trimmed.slice(2))
        }

        return resolve(trimmed)
    }

    private Remember(repo: Repo): void
    {
        this.recent = [{ name: repo.Name, root: repo.Root }, ...this.recent.filter((recent) => recent.root !== repo.Root)].slice(0, MaxRecent)
    }
}

const MaxPinned = 16

export class Workspaces
{
    public readonly main: Workspace

    private readonly pinned = new Map<string, Workspace>()

    public constructor(main: Workspace)
    {
        this.main = main
    }

    public IsOpen(root: string): boolean
    {
        const resolved = Workspace.ResolvePath(root)
        return resolved === this.main.repo.Root || this.pinned.has(resolved)
    }

    public Close(): void
    {
        this.main.Close()
        for (const workspace of this.pinned.values())
        {
            workspace.Close()
        }

        this.pinned.clear()
    }

    public async ForAsync(repo: string | null): Promise<Workspace>
    {
        if (repo === null || repo.trim() === '')
        {
            return this.main
        }

        const root = Workspace.ResolvePath(repo)
        if (root === this.main.repo.Root)
        {
            return this.main
        }

        const cachedWorkspace = this.pinned.get(root)
        if (cachedWorkspace !== undefined)
        {
            this.pinned.delete(root)
            this.pinned.set(root, cachedWorkspace)
            return cachedWorkspace
        }

        const openedWorkspace = await Workspace.OpenAsync(root, true)
        // A path that is a link to an open repository reads that one.
        const aliasWorkspace = this.pinned.get(openedWorkspace.repo.Root)
        if (aliasWorkspace !== undefined)
        {
            openedWorkspace.Close()
            return aliasWorkspace
        }

        this.pinned.set(openedWorkspace.repo.Root, openedWorkspace)
        while (this.pinned.size > MaxPinned)
        {
            const oldestRoot = this.pinned.keys().next().value!
            this.pinned.get(oldestRoot)?.Close()
            this.pinned.delete(oldestRoot)
        }

        return openedWorkspace
    }
}
