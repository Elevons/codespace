import { lstat, readFile, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { TAG_VOCABULARY } from '../../../public/core/tags.ts'
import { GitignorePath, GuidePath, JsonStore } from '../JsonStore.ts'

const BlockStart = '<!-- codespace:start -->'
const BlockEnd = '<!-- codespace:end -->'

const InstructionFiles = ['AGENTS.md', 'CLAUDE.md']

const Block = `${BlockStart}
## Codespace map

\`.codespace/architecture.json\` says what each file in this repository is for, and which layer
it sits on, and which subsystems bundle its folders and which systems group those subsystems; the Codespace map is drawn from it. Keep it true as you work: when you add, move, rename,
delete, or change what a file is for, update its entry in the same change. Explanations of what the code's
classes, functions, and steps are for go in that entry's \`notes\`, not in comments in the code. The format and
the rules are in \`.codespace/README.md\`.
${BlockEnd}
`

const Guide = `# Keeping the Codespace map true

\`architecture.json\` in this folder describes the repository to the Codespace map: what each file is for,
and where it sits. It was written when the repository was first mapped, and it only stays useful if every
change to the code carries its entry along. **Whoever changes a file updates its entry in the same change.**

## What to do when

- **A file is added:** add its entry (below). Until it has one, the map leaves it out while only described files are shown.
- **A file is moved or renamed:** move its entry to the new path, key and all. An entry for a path that no
  longer exists is reported as stale.
- **A file is deleted:** delete its entry.
- **A file's job changes:** rewrite its summary, and change its layer or tags if they no longer fit.
- **A folder is added or its purpose changes:** add or update its entry under \`folders\`, and list it under the \`subsystems\` entry that owns it.
- **A subsystem is added or its role changes:** add or update it under \`subsystems\`, and list it under the \`systems\` entry that groups it.

## The file

\`\`\`json
{
  "layers": ["config", "data", "api", "ui", "entry", "tests"],
  "subsystems": { "server": { "summary": "What this part of the app is for.", "folders": ["src/api"] } },
  "systems": { "Backend": { "summary": "The parts behind the page.", "subsystems": ["server"] } },
  "files": {
    "src/api/orders.ts": {
      "layer": "api",
      "tags": ["orchestrate", "io"],
      "summary": "Serves the order endpoints and checks each request before it reaches the store.",
      "notes": {
        "OrderRoutes": "The order endpoints, each checked before it reaches the store.",
        "OrderRoutes.Create": "Takes a new order, checks it, and stores it.",
        "OrderRoutes.Create:1": "First we check the order has a customer and at least one line.",
        "OrderRoutes.Create:2": "Then we store it and answer with its number."
      }
    }
  },
  "folders": { "src/api": { "summary": "The HTTP endpoints." } }
}
\`\`\`

- **summary:** one plain sentence on what the file is *for*, not how it works.
- **subsystems:** a named bundle of folders, each with a summary. A file has no subsystem field: it belongs to
  the subsystem whose folder is the longest prefix of its path, and a folder is listed under one subsystem only.
- **systems** (optional): a group of subsystems, each with a summary. It names subsystems that already exist,
  holds at least one, and a subsystem belongs to one system; a subsystem in no system is reported.
- **layer:** the file's level in the stack, from \`layers\` (listed bottom first). It is the file's job, not its
  subsystem and not its folder.
- **tags:** its roles, primary first, from ${TAG_VOCABULARY.map((tag) => `\`${tag}\``).join(', ')}. Other tags are stored and shown grey.
- **notes** (optional): what the file's declarations are for, by name: a class or function as \`Name\`, a member
  as \`Class.member\`, and a function's steps in order as \`Name:1\`, \`Name:2\`. The map shows them with the file's
  blocks. Each note is at most 2000 characters.
- Use a layer that already exists. Add a new one only when nothing fits, and declare it first.

Every ordinary file entry needs a summary, a layer, and tags. A generated or vendored file is the
exception: its entry may be a summary alone.

## Explanations live here, not in the code

Write what a class, function, field, or step is for as a note in this file, not as a comment in the code. Do
not add JSDoc (\`/** … */\`) summaries or step-by-step comments to the source; keep code comments to a short line
saying *why* something unusual is done. When a declaration is renamed, moved, or deleted, rename, move, or
delete its notes too, and rewrite a note whose code no longer does what it says. Codespace's
\`lift-notes\` command moves comments already in the code into notes here.

## Keep the layers honest

Imports point down the stack: a file may import files on its own layer or a lower one, and never a higher one.
The map draws each import that points up as a red line, so a change that adds one has put the file on the wrong
layer, or the layers in the wrong order. Choose the layer from what the file imports and what imports it. Tests
import the code they test, so a tests layer sits above it.

## How to edit

Edit \`architecture.json\` directly and keep it valid JSON; the map picks the change up on its own. If you can
reach Codespace's command line (\`src/cli/Cli.ts\`), \`apply --file change.json\` writes the same shape all at once
and reports anything wrong, and \`refine\` lists imports that point up the layers.
`

interface IInstalled
{
    instructions: string
    note: 'created' | 'added' | 'updated' | 'unchanged'
    guide: string
}

export async function InstallAsync(root: string): Promise<IInstalled>
{
    // The file to put the note in: the first that exists, else a new AGENTS.md.
    let name = 'AGENTS.md'
    for (const candidate of InstructionFiles)
    {
        if (await ExistsAsync(join(root, candidate)))
        {
            name = candidate
            break
        }
    }
    const path = join(root, name)

    let note: IInstalled['note'] = 'created'
    if (await ExistsAsync(path))
    {
        // A link that leads out of the repository is never written through.
        const real = await realpath(path)
        if (!real.startsWith(root + sep)) throw new Error(`${name} points outside the repository, so Codespace will not write to it.`)
        const text = await readFile(real, 'utf8')
        const start = text.indexOf(BlockStart), end = text.indexOf(BlockEnd)
        let next: string
        if (start >= 0 && end > start)
        {
            next = text.slice(0, start) + Block.trimEnd() + text.slice(end + BlockEnd.length)
            note = next === text ? 'unchanged' : 'updated'
        }
        else
        {
            next = text.replace(/\s*$/, '') + '\n\n' + Block
            note = 'added'
        }
        if (note !== 'unchanged') await JsonStore.WriteTextAsync(root, name, next)
    }
    else await JsonStore.WriteTextAsync(root, name, `# Working in this repository\n\n${Block}`)

    await JsonStore.RunAsync(root, async () =>
    {
        await JsonStore.WriteAsync(root, GuidePath, Guide)
        // The record of what each description was based on holds file times, which differ on every machine.
        await JsonStore.WriteAsync(root, GitignorePath, 'ingested.json\n')
    })
    return { instructions: name, note, guide: GuidePath }
}

async function ExistsAsync(path: string): Promise<boolean>
{
    try { await lstat(path); return true }
    catch
    {
        return false
    }
}
