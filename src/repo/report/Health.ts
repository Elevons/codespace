import { SkippedSummary } from '../../../public/data/folders.ts'
import { Refine } from '../describe/Refine.ts'
import type { IHealthReport, ISecretFinding } from '../../../public/data/health.ts'
import type { IArchitecture } from '../describe/Architecture.ts'

export const OversizedLines = 600

const MaxFindings = 12

const MaxScannedFiles = 400
const MaxScannedChars = 200_000
const MaxScannedLine = 500

const ScanLimit = 8

const ShippedFolder = /(^|\/)(public|static|assets|client|web|frontend|www|app|pages|components|screens)\//i

const ShippedFile = /\.(?:js|mjs|cjs|ts|tsx|jsx|vue|svelte|html?)$/i

const Placeholder = /^(?:process\.|import\.meta|undefined|null|true|false|changeme|change_me|change-me|your[-_]|my[-_]|example|placeholder|todo|xxx+|\*+|<|\$\{|\{\{|%|@)/i

const SecretShape = /\b((?:[A-Za-z_$][\w$]*)?(?:api[_-]?key|secret|token|password|passwd|private[_-]?key|access[_-]?key)[\w$]*)\s*[:=]\s*(["'`])([^"'`\n]{8,})["'`]/gi

const EndedKey = /\b([A-Za-z_$][\w$]*Key)\s*[:=]\s*(["'`])([^"'`\n]{8,})["'`]/gi

const StructuralKey = /(?:keyCode|sortKey|rowKey|cacheKey|groupKey|primaryKey|foreignKey|mapKey|objectKey|uniqueKey|accessibilityKey)$/i

const HasVariety = /[0-9\W]/

export function ShippedPath(path: string): boolean
{
    return ShippedFile.test(path) && (ShippedFolder.test(path) || /\.html?$/i.test(path))
}

export function SecretsIn(path: string, text: string): ISecretFinding[]
{
    const found: ISecretFinding[] = []
    const lines = text.split('\n')
    for (const [index, line] of lines.entries())
    {
        if (line.length > MaxScannedLine)
        {
            continue
        }
        const seen = new Set<string>()
        const take = (key: string, value: string): void =>
        {
            if (Placeholder.test(value) || seen.has(key))
            {
                return
            }
            seen.add(key)
            const hint = value.length <= 4 ? '…' : value.slice(0, 4) + '… (' + value.length + ' characters)'
            found.push({ path, line: index + 1, key, hint })
        }
        for (const shape of [SecretShape, EndedKey])
        {
            shape.lastIndex = 0
            let match: RegExpExecArray | null
            while ((match = shape.exec(line)) !== null)
            {
                const [, key, , value] = match
                if (value === undefined)
                {
                    continue
                }
                // A name that ends in "key" must also hold something that is not only a word.
                if (shape === EndedKey && (StructuralKey.test(key!) || !HasVariety.test(value)))
                {
                    continue
                }
                take(key!, value)
            }
        }
    }
    return found
}

function CompareFindings(first: ISecretFinding, second: ISecretFinding): number
{
    if (first.path !== second.path)
    {
        return first.path < second.path ? -1 : 1
    }
    return first.line - second.line
}

export async function ScanSecretsAsync(files: readonly string[], readFileAsync: (path: string) => Promise<string>): Promise<{ findings: ISecretFinding[], scanned: number }>
{
    const candidates = files.filter(ShippedPath).slice(0, MaxScannedFiles)
    const findings: ISecretFinding[] = []
    let next = 0
    let scanned = 0
    const workers = Array.from({ length: Math.min(ScanLimit, candidates.length) }, async () =>
    {
        while (next < candidates.length)
        {
            const path = candidates[next++]!
            let text: string
            try { text = await readFileAsync(path) }
            catch
            {
                continue
            }
            scanned++
            if (findings.length >= MaxFindings)
            {
                continue
            }
            for (const finding of SecretsIn(path, text.slice(0, MaxScannedChars)))
            {
                if (findings.length >= MaxFindings)
                {
                    break
                }
                findings.push(finding)
            }
        }
    })
    await Promise.all(workers)
    findings.sort(CompareFindings)
    return { findings: findings.slice(0, MaxFindings), scanned }
}

export function Survey(architecture: IArchitecture, edges: ReadonlyArray<readonly [string, string]>, lines: Readonly<Record<string, number>>, files: readonly string[]): IHealthReport
{
    const refine = Refine(architecture, edges, MaxFindings)
    // Generated and vendored files are settled by `next`, not described, so they are not gaps.
    const readable = files.filter((path) => SkippedSummary(path) === null)
    const described = readable.filter((path) => architecture.files[path]?.summary !== undefined).length
    const undescribedPaths = readable.filter((path) => architecture.files[path]?.summary === undefined).sort()
    const oversized = Object.entries(lines)
        .filter(([path, count]) => count >= OversizedLines && SkippedSummary(path) === null)
        .map(([path, count]) => ({ path, lines: count }))
        .sort((first, second) => second.lines - first.lines || (first.path < second.path ? -1 : 1))
        .slice(0, MaxFindings)
    const total = Object.values(lines).reduce((sum, count) => sum + count, 0)

    return {
        files: files.length,
        codeFiles: Object.keys(lines).length,
        lines: total,
        imports: edges.length,
        described,
        undescribed: readable.length - described,
        undescribedPaths: undescribedPaths.slice(0, MaxFindings),
        layerBreaks: refine.breakCount,
        breakGroups: refine.breaks.map((group) => ({
            from: group.from, to: group.to, count: group.count, ordinary: group.ordinary,
            examples: group.examples.map((example) => ({ from: example.from.path, to: example.to.path })),
        })),
        oversized,
        issues: refine.issues,
        notes: [
            'Layer breaks count imports from a lower layer into a higher one, which the layer order says should not happen.',
            'A secret-shaped value is found by its name and its quotes, not proved: a key meant to be public is reported too.',
            'Size is a line count, not a judgement; a long table or list is often right.',
        ],
    }
}
