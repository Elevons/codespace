import { Blocks } from './Blocks.ts'

const Identifier = /[A-Za-z_$][\w$]*/g

const GroupName = /^\d+ (constants|types)$/

export class BlockNames
{
    private readonly names: Set<string>

    private readonly words: Map<string, Set<string>>

    private constructor(names: Set<string>, words: Map<string, Set<string>>)
    {
        this.names = names
        this.words = words
    }

    // The names a note key or a shown block may use for one file: each declaration, each name inside a group of
    // constants or types, and "Name.member" for a member the notes keep or the declaration's own text uses.
    public static Of(path: string, text: string, notes: Record<string, string> | undefined): BlockNames
    {
        const lines = text.split('\n')
        const names = new Set<string>()
        const words = new Map<string, Set<string>>()
        for (const block of Blocks.Read(path, text).blocks)
        {
            if (block.kind === 'import')
            {
                continue
            }
            const own = block.members !== undefined && GroupName.test(block.name) ? block.members : [block.name]
            const used = new Set(lines.slice(block.line - 1, block.endLine).join('\n').match(Identifier) ?? [])
            for (const name of own)
            {
                names.add(name)
                words.set(name, used)
            }
        }
        for (const key of Object.keys(notes ?? {}))
        {
            const cut = key.search(/[.:]/)
            if (cut > 0 && names.has(key.slice(0, cut)))
            {
                names.add(key)
            }
        }
        return new BlockNames(names, words)
    }

    public Has(name: string): boolean
    {
        if (this.names.has(name))
        {
            return true
        }
        const dot = name.indexOf('.')
        return dot > 0 && name.indexOf('.', dot + 1) < 0 && this.words.get(name.slice(0, dot))?.has(name.slice(dot + 1)) === true
    }
}
