import { TAG_VOCABULARY } from '../../../public/core/tags.ts'

/**
 * The first pass of describing a repository, as instructions for an agent: the commands, the batch
 * shape, and the rules for folders, subsystems, and layers. Shared by the prompt a person copies to an
 * outside agent and by what the built-in chat is told, so the two cannot drift apart.
 * @param cli the CLI script's absolute path
 * @param root the repository's absolute path
 */
export function DescribeGuide(cli: string, root: string): string
{
    const tags = TAG_VOCABULARY.join('/')
    return `Describe this repository for the Codespace map. Its CLI needs no server or MCP; run it from a shell:
  node --experimental-transform-types ${cli} status --repo ${root}
  node --experimental-transform-types ${cli} next --repo ${root}
First, once, run this so that whoever changes the repository later keeps the map true. It adds a short marked
note to the repository's AGENTS.md (creating one if there is none) and writes the rules to .codespace/README.md:
  node --experimental-transform-types ${cli} install --repo ${root}
Then write each batch to a JSON file and save it with:
  node --experimental-transform-types ${cli} apply --file batch.json --repo ${root}

A batch is one JSON object shaped like this:
{
  "layers": ["meta", "data", "api", "ui", "entry"],
  "files": {
    "public/main.ts": { "summary": "...", "layer": "entry", "tags": ["entry"] },
    "public/panels/panels.ts": { "summary": "...", "layer": "ui", "tags": ["ui"] },
    "public/data/repo.ts": { "summary": "...", "layer": "data", "tags": ["core", "io"] },
    "src/server/Api.ts": { "summary": "...", "layer": "api", "tags": ["orchestrate", "io"] }
  },
  "folders": { "public": { "summary": "The browser side of the map." } },
  "subsystems": {
    "page": { "summary": "The page: the map and everything drawn and driven in the browser.", "folders": ["public"] },
    "server": { "summary": "The server side: reading repositories and serving the map.", "folders": ["src/server", "src/repo"] }
  }
}

Three ideas, each answering a different question. Keep them apart:
- Folders are where files sit on disk, and a file is a part. A folder gets a summary.
- Subsystems are the app's parts: a bundle of folders declared once under "subsystems", each with a summary and the "folders" it owns (a browser, a server, a game loop, a build tool, a billing flow). A file has no subsystem field: it belongs to the subsystem whose folder is the longest prefix of its path, so a folder belongs to one subsystem only and every folder should have an owner. A subsystem performs many operations, and one operation often runs across two or three subsystems. When one subsystem owns most of the code and falls into distinct areas, split it into a few, each owning the folders of one part. Declare them in the same pass as the folder summaries, once the files are described. The map groups and filters the 3D scene by subsystem and layer; until a repository declares subsystems, those controls stay hidden.
- Layers are how high a file sits in the dependency stack: what may use what.
  A layer is a file's level or role in the stack — its job — not its subsystem and not its folder.
  Imports point down the ladder: a file imports files on its own layer or lower, and a lower
  layer never imports a higher one. The map draws every import that points up as a red line,
  so each one you create is a mistake on the map.

Choosing the ladder:
- Declare it once, bottom plane first, ordered by what may use what. A sound starting point is
  ["meta","config","data","domain","service","api","ui","entry","tests"]: prose and constants at
  the bottom, then types and pure logic, then I/O and coordination, then transport and screens,
  then boot files, with tests above everything they test. Rename or split a level to fit this
  repository's real jobs; the names above are a guide, not a fixed list.
- Keep it short and legible. About a dozen layers is usually plenty. A layer earns its place when
  several files share its job and sit at the same level. A layer holding one or two files that much
  of the code imports is a warning: those files usually belong low, and the layer should fold into
  the one below. A layer named for a subsystem, or for a folder rather than a job, is wrong.

Placing files on layers:
- A file's layer is its job, bounded by its imports. Check it against the "imports" and "usedBy"
  lists that "next" prints, not against the folder it sits in: a file must sit at or above every
  file in its "imports", and at or below every file in its "usedBy". Within those bounds, pick the
  layer whose job it does; a panel that imports only types is still "ui". Files
  nothing uses (boot scripts, mains, CLIs) sit at the top; files that import nothing in the
  repository (types, constants, pure helpers) sit near the bottom.
- One subsystem's files normally land on several layers: a browser's boot file is "entry", its
  panels are "ui", its API clients are "data", its pure helpers lower still. If every file in
  a subsystem lands on one layer, or a layer's name repeats a subsystem's name, the layering is
  wrong — pick the level from the file's role and imports, not from the folder it sits in.
- Layers are shared by every subsystem: declare each once in "layers" and let it hold files from
  many subsystems. Do not declare the same layer once per subsystem.
- When two layers import each other, no order fixes it: that is a real dependency cycle. Decide
  whether one file is mislabeled (a type, interface, or pure helper such as a value object belongs
  low) or whether the code needs changing. Do not reshuffle the whole ladder to hide a cycle.
- Docs and config go on low layers of their own (e.g. "meta", "config"), since they import
  nothing. Tests import the code they test, so a "tests" layer goes above everything it imports,
  at the top of the ladder; put it lower and every test file is a red line on the map.

The import graph reads TypeScript/JavaScript and C# only. Files in other languages (Kotlin, Rust,
Swift, Python, and so on) show no "imports" or "usedBy" and cannot be checked by "refine", so place
them by their job and say in your report that their layering was not checked.

Rules:
- Every file entry needs all three: a one-sentence summary, tags from ${tags}, and a layer.
- Declare a layer before a file uses it. A layer not listed is refused.
- If the architecture file declares no layers yet, declare them in the first apply, as in the example above. Declare "subsystems" with the folder summaries, as in the example above; each lists existing folders, and no folder is listed twice.
- "next" gives back the next batch plus the declared "layers" and "subsystems" (each with its folders). Files come before folders, and each file's "missing" list says which of summary, layer, or tags it still needs. "next" also returns files that already have a summary but still lack a layer or tags.
- The same loop updates a repository that was described before, so run it whenever the repository has changed; it only hands back what needs work. Each file has a "reason": "new", "changed" (its text is not what its entry was written from, and "current" shows that entry), or "incomplete". For a changed file, read it again: if its entry is still true, apply the same summary again to confirm it, otherwise rewrite what no longer fits. Before it reads anything, "next" moves the entry of a file that was moved (same text, new path) to its new path and drops the entries of files that were deleted.
- Describe every file a batch names, including tests and docs; generated and vendored files are already settled for you, so do not read them.
- Until the repository is fully described, the map draws only the files that already have an entry; describing a file makes it appear.
- Repeat until "next" reports "remaining": 0.
- If these commands fail, stop and say so rather than editing .codespace/architecture.json by hand.`
}
