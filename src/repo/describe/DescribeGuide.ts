import { TAG_VOCABULARY } from '../../../public/core/tags.ts'

export function DescribeGuide(cliPath: string, repoRoot: string): string
{
    const cli = cliPath
    const root = repoRoot
    const tags = TAG_VOCABULARY.join('/')
    return `Describe this repository for the Codespace map in three passes: describe, refine, design.
Every command runs from a shell without a server:
  node --experimental-transform-types ${cli} <command> --repo ${root}
Commands: install (once, first), status, next, apply --file batch.json, confirm [--paths a,b],
refine, design [--page N]. Each prints JSON and decides nothing; the judgement is yours.
If a command fails, stop and say so. Never edit .codespace/architecture.json by hand.

The model:
- Folder: where files sit on disk. Gets a summary.
- Subsystem: one part of the app (a feature, a browser, a server, a game loop, a build tool),
  declared as a list of folders. A file belongs to the subsystem whose folder is the longest
  prefix of its path, so a folder belongs to one subsystem only, and every folder needs one.
- System: a few subsystems that together form one larger part, declared as a list of subsystems.
  A subsystem belongs to one system only. A repository may be described without systems.
- Layer: a file's job in the dependency stack. Imports point down; the map draws every import
  that points up as a red line. Layers are shared by every subsystem, so one subsystem's files
  normally span several layers.
- Data: what is kept or passed between steps (a type crossing a boundary, a store, saved
  state, a message), held in the few files that define or store it.
- Operation: one thing the software does, from one entry point to one outcome, as 3-8 steps
  that read and write data.
Name data and operations in the person's words, sentence case ("Calendar event", "Connect an
account"), never a code identifier, even with its humps split.

Think each choice through rather than following a recipe. Ask:
- The ladder: what parts of the software build on top of each other? Find the bottom-most
  foundation and build upwards, naming each level for its job (e.g. meta, config, data,
  domain, service, api, ui, entry, tests). Does each layer hold several files doing one job?
  Does any name repeat a subsystem or a folder? Tests import what they test, so a "tests"
  layer goes above everything it imports,
  at the top of the ladder.
- A file's layer: it must sit at or above everything in its "imports" and at or below
  everything in its "usedBy". Within that range, which job does it do?
- Subsystems: if you explained this app in a few parts, what would they be? Is one swallowing
  most of the code?
- Systems: which of those subsystems belong together as one larger part (e.g. the map, the
  ingest pipeline, the server, the build tools)? When you declare systems, group every subsystem.
- Operations: where does work start, and what outcome does each start reach? Is this one
  really two flows, or the same flow as another? Is every file evidence in some step?

Pass 1, describe. Run install once, then loop next → read → apply until "remaining": 0.
Every file entry needs all three: a one-sentence summary, tags from ${tags}, and a layer.
Declare a layer before using it. "reason" says why a file came back: if a "changed" file's
entry is still true, confirm it instead of rewriting it. Generated and vendored files are
already settled for you; don't read them. Once files are done, declare subsystems along with
the folder summaries, then group the subsystems into systems.
  { "layers": [...], "files": { "path": { "summary", "layer", "tags" } },
    "folders": { "path": { "summary" } }, "subsystems": { "name": { "summary", "folders" } },
    "systems": { "name": { "summary", "subsystems" } } }

The import graph reads only TypeScript/JavaScript and C#. Place files in other languages by
their job, and say their layering was not checked.`
}
