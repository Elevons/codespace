import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const Run = promisify(execFile)

interface IStageOptions
{
    target: string | null
    nodeVersion: string | null
    skipNode: boolean
    skipInstall: boolean
}

interface INodeRelease
{
    version: string
}

interface ITargetArchive
{
    platform: string
    extension: string
    executable: string
    exe: string
}

const DesktopRoot = resolve(import.meta.dirname, '..')

const CodespaceRoot = resolve(DesktopRoot, '..')

const ResourcesRoot = join(DesktopRoot, 'src-tauri', 'resources')

const BinariesRoot = join(DesktopRoot, 'src-tauri', 'binaries')

const Archives: Readonly<Record<string, ITargetArchive>> = {
    'x86_64-unknown-linux-gnu': { platform: 'linux-x64', extension: 'tar.xz', executable: 'bin/node', exe: '' },
    'aarch64-apple-darwin': { platform: 'darwin-arm64', extension: 'tar.gz', executable: 'bin/node', exe: '' },
    'x86_64-apple-darwin': { platform: 'darwin-x64', extension: 'tar.gz', executable: 'bin/node', exe: '' },
    'x86_64-pc-windows-msvc': { platform: 'win-x64', extension: 'zip', executable: 'node.exe', exe: '.exe' },
}

export class Stage
{
    private readonly options: IStageOptions

    public constructor(options: IStageOptions)
    {
        this.options = options
    }

    public static ParseOptions(args: string[]): IStageOptions
    {
        const read = (name: string): string | null =>
        {
            const index = args.indexOf(name)
            return index >= 0 ? args[index + 1] ?? null : null
        }
        return { target: read('--target'), nodeVersion: read('--node-version'), skipNode: args.includes('--skip-node'), skipInstall: args.includes('--skip-install') }
    }

    public static ParseMinimum(range: string): number[]
    {
        const match = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(range.trim())
        if (match === null)
        {
            throw new Error(`The root engines.node "${range}" is not a ">=X.Y.Z" range.`)
        }
        return [Number(match[1]), Number(match[2]), Number(match[3])]
    }

    public static PickRelease(releases: readonly INodeRelease[], minimum: readonly number[]): string
    {
        const parse = (version: string): number[] => version.replace(/^v/, '').split('.').map(Number)
        const candidates = releases
            .map((release) => parse(release.version))
            .filter((parts) => parts[0] === minimum[0] && Stage.Compare(parts, minimum) >= 0)
            .sort((left, right) => Stage.Compare(right, left))
        if (candidates.length === 0)
        {
            throw new Error(`No Node ${minimum[0]} release satisfies >=${minimum.join('.')}.`)
        }
        return `v${candidates[0]!.join('.')}`
    }

    private static Compare(left: readonly number[], right: readonly number[]): number
    {
        for (let index = 0; index < 3; index += 1)
        {
            const difference = (left[index] ?? 0) - (right[index] ?? 0)
            if (difference !== 0)
            {
                return difference
            }
        }
        return 0
    }

    public async RunAsync(): Promise<void>
    {
        await rm(ResourcesRoot, { recursive: true, force: true })
        await this.StageCodespaceAsync()
        await this.StageDesktopAsync()
        if (!this.options.skipNode)
        {
            await this.StageNodeAsync()
        }
        console.log(`Staged into ${relative(process.cwd(), ResourcesRoot) || ResourcesRoot}`)
    }

    private async StageCodespaceAsync(): Promise<void>
    {
        const built = await Stage.ListBuiltAsync(join(CodespaceRoot, 'public'))
        if (!built.some((path) => path.endsWith('.js')))
        {
            throw new Error('public/ has no compiled .js files. Run "npm run build" in the repository root first.')
        }

        const { stdout } = await Run('git', ['-C', CodespaceRoot, 'ls-files', '-z', 'src', 'public', 'package.json', 'package-lock.json'], { maxBuffer: 64 * 1024 * 1024 })
        const tracked = stdout.split('\0').filter((path) => path !== '')
        const target = join(ResourcesRoot, 'codespace')
        const wanted = new Set([...tracked, ...built.map((path) => relative(CodespaceRoot, path).split('\\').join('/'))])
        for (const path of wanted)
        {
            await Stage.CopyAsync(join(CodespaceRoot, path), join(target, path))
        }
        await this.InstallAsync(target)
    }

    private async StageDesktopAsync(): Promise<void>
    {
        const target = join(ResourcesRoot, 'desktop')
        const files = await Stage.ListFilesAsync(join(DesktopRoot, 'mcp'))
        for (const path of files)
        {
            await Stage.CopyAsync(path, join(target, relative(DesktopRoot, path)))
        }
        await Stage.CopyAsync(join(DesktopRoot, 'package.json'), join(target, 'package.json'))
        await Stage.CopyAsync(join(DesktopRoot, 'package-lock.json'), join(target, 'package-lock.json'))
        await this.InstallAsync(target)
    }

    private async InstallAsync(folder: string): Promise<void>
    {
        if (this.options.skipInstall)
        {
            return
        }
        const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
        await Run(npm, ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: folder, shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 })
    }

    private async StageNodeAsync(): Promise<void>
    {
        const triple = this.options.target ?? await Stage.HostTripleAsync()
        const archive = Archives[triple]
        if (archive === undefined)
        {
            throw new Error(`No Node archive is known for target ${triple}.`)
        }

        const rootPackage = JSON.parse(await readFile(join(CodespaceRoot, 'package.json'), 'utf8')) as { engines: { node: string } }
        const version = this.options.nodeVersion ?? await Stage.NewestNodeAsync(Stage.ParseMinimum(rootPackage.engines.node))
        const name = `node-${version}-${archive.platform}`
        const file = `${name}.${archive.extension}`

        // The download gets its own empty folder, and the archive is checked against the published checksums.
        const work = await mkdtemp(join(tmpdir(), 'codespace-node-'))
        try
        {
            const bytes = await Stage.DownloadAsync(`https://nodejs.org/dist/${version}/${file}`)
            const sums = Buffer.from(await Stage.DownloadAsync(`https://nodejs.org/dist/${version}/SHASUMS256.txt`)).toString('utf8')
            const expected = sums.split('\n').find((line) => line.endsWith(` ${file}`))?.split(/\s+/)[0]
            const actual = createHash('sha256').update(bytes).digest('hex')
            if (expected !== actual)
            {
                throw new Error(`The checksum of ${file} does not match nodejs.org (${String(expected)} expected, ${actual} found).`)
            }

            const archivePath = join(work, file)
            const extracted = join(work, 'out')
            await mkdir(extracted)
            await writeFile(archivePath, bytes)
            await Run('tar', ['-xf', archivePath, '-C', extracted])

            const destination = join(BinariesRoot, `node-${triple}${archive.exe}`)
            await mkdir(BinariesRoot, { recursive: true })
            await copyFile(join(extracted, name, archive.executable), destination)
            await chmod(destination, 0o755)
            console.log(`Node ${version} for ${triple} -> ${relative(process.cwd(), destination)}`)
        }
        finally
        {
            await rm(work, { recursive: true, force: true })
        }
    }

    private static async HostTripleAsync(): Promise<string>
    {
        const { stdout } = await Run('rustc', ['-vV'])
        const host = /^host:\s*(\S+)/m.exec(stdout)
        if (host === null)
        {
            throw new Error('rustc -vV did not say its host. Pass --target <triple>.')
        }
        return host[1]!
    }

    private static async NewestNodeAsync(minimum: readonly number[]): Promise<string>
    {
        const response = await fetch('https://nodejs.org/dist/index.json')
        if (!response.ok)
        {
            throw new Error(`nodejs.org answered ${response.status} for the release index.`)
        }
        return Stage.PickRelease(await response.json() as INodeRelease[], minimum)
    }

    private static async DownloadAsync(url: string): Promise<Buffer>
    {
        const response = await fetch(url)
        if (!response.ok)
        {
            throw new Error(`${url} answered ${response.status}.`)
        }
        return Buffer.from(await response.arrayBuffer())
    }

    private static async CopyAsync(from: string, to: string): Promise<void>
    {
        await mkdir(dirname(to), { recursive: true })
        await copyFile(from, to)
    }

    private static async ListFilesAsync(folder: string): Promise<string[]>
    {
        const found: string[] = []
        for (const entry of await readdir(folder, { withFileTypes: true }))
        {
            const path = join(folder, entry.name)
            if (entry.isDirectory())
            {
                found.push(...await Stage.ListFilesAsync(path))
            }
            else
            {
                found.push(path)
            }
        }
        return found
    }

    private static async ListBuiltAsync(folder: string): Promise<string[]>
    {
        if (!existsSync(folder))
        {
            return []
        }
        return (await Stage.ListFilesAsync(folder)).filter((path) => path.endsWith('.js'))
    }
}

const started = process.argv[1] !== undefined && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href
if (started)
{
    new Stage(Stage.ParseOptions(process.argv.slice(2))).RunAsync().catch((error: unknown) =>
    {
        console.error((error as Error).message)
        process.exit(1)
    })
}
