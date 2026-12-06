export function DesignGuide(cliPath: string, repoRoot: string): string
{
    return `Design pass: write down what the software does, as operations and the data they move, for the person to confirm. Run:
  node --experimental-transform-types ${cliPath} design --repo ${repoRoot}
It prints JSON and decides nothing. It works in stages:
- "overview" (when no operations exist yet): every described file in the repository, in path order — code, data tables, scenes, config, tests, and docs alike — with its subsystem, layer, tags, summary, and how many files it imports and is imported by, plus the subsystems and folders. Nothing is picked out for you: decide from the descriptions and the files themselves what the data and operations are. It is paged: "overview.pages" says how many; read each with --page N before you write anything. --page N returns that page at any stage.
- "operations": operations still missing steps, file evidence on their steps, or inputs and outputs, with their files' source and "nearby" imported neighbours not yet in the operation.
- "data": data entries still missing a layer or their files, with the operations that read and write them and "suggestedLayers".
- "place": described files that no operation and no data entry names yet, each with its imports, importers, and "near" (where those neighbours already sit, a hint only). Put every one somewhere: in a step of the operation it does work in, or in the "files" of the data it holds. Nothing is finished while a file is unplaced.
- "changed": operations and data whose files changed since you wrote them. Each item has "reason": "changed", "changedFiles", and the "current" entry. Read the changed files, then, if the entry is still true, run "confirm" (optionally "--paths" the changed files) to restamp it; otherwise apply it again, rewritten (steps, reads, writes, files, rules), which restamps it. An entry written before stamps existed is treated as current.
- "review": blocking gaps — data that no operation reads or writes, or whole subsystems with no file in any operation or data entry.
- "done": every required field and blocking check is satisfied; read "review" anyway (operations spanning subsystems, overlapping operations, oversized data, and issues) and do one polish pass if anything real is flagged.
Every operation and every data entry must end up with files: an operation through its steps, data through "files".

Three ideas:
- Data is what is kept or passed between steps: a type that crosses a boundary, a store, a world or session state, a file written to disk, a message on a stream. It is not a module, class, subsystem, or folder. Name each entry as a noun the person would use ("Snapshot", "Architecture file"), written as words — sentence case, one space between words. Never the code's identifier: "Calendar event", not \`CalendarEvent\`; "Mail address", not \`MailAddress\`; "Board layout", not \`BoardLayout\`. A class, type, or field name kept as-is, or with its CamelCase humps merely relabelled, is the symbol's name and not the person's word for the thing. Give it a "summary", a "layer": where it is held, from the declared layers, and "files": the few files that define or hold it — its type or schema, its store, its authored tables or saved state — so the map draws them under it. Code that uses the data belongs in an operation's steps, not in its files; an entry with more than about 15 files is usually several entries, or code that belongs to an operation.
- An operation is one thing the software does: it starts at one entry point, command, endpoint, handler, or loop and ends in one outcome ("Read a repository", "Describe files", "Advance one simulation tick"), written as words — sentence case, one space between words. Never name it after the class or method that carries it out: "Connect an account", not \`ConnectAnAccount\`; "Draw the face", not \`RenderAScreenThumbnail\`; "Read a board's conversation", not \`ReadABoardsConversation\`. A method or function name kept as-is, or with its CamelCase humps merely relabelled, is a symbol from the code, not the work the person sees. It reads some data and writes other data.
- A subsystem is a bundle of folders, declared once under "subsystems". A subsystem performs many operations, and one operation often runs across two or three subsystems. You never name a subsystem on an operation: the map reads it from where the operation's files sit.

How big an operation is:
- An operation is never a whole subsystem. Cover every working subsystem, but break each into its parts rather than stopping at one operation per subsystem, or after one or two entry points.
- Let the count follow the code: a small repository takes a handful, a large one many. Split any operation that swallows a large share of the code, or whose steps run distinct flows behind one entry point. A building that covers most of the map is a subsystem, not an operation.
- Merge the other way only when two operations run the same flow from different entry points.
- Supporting work follows the same scale: while it is small, one operation per kind — all the tests in one, the docs in one, the build and dev tooling in one. Once a kind grows into distinct areas (unit and browser tests, fixtures; guides and reference), split it by area, a step per part.

How the map draws it, so the shape of an entry matters:
- One operation stands as one building, its height its file count. Each subsystem is a tray, and an operation stands on the tray of the subsystem that owns most of its files (ties go to the name first in the alphabet); a link joins it to every other subsystem its files touch. An operation whose files sit in no subsystem stands alone on its own tray.
- Open an operation and its steps rise inside it: a step's "files" become the slabs lifted over a floor zoned by their folders, with the step tiles along the front. Keep a step's files to the few that do that work, and let a step span the folders it really touches.
- Data stands in a compact honeycomb in front of the trays and joins an operation only while that operation is open: "reads" draws a dashed link, "writes" a solid one. Data nothing touches sits dimmed at the end.
- The Folders lens shows the same operations on disk, so an operation whose files scatter over many folders reads as scattered — a sign that it is really several operations, or that one step is doing too much.

How to write an operation, as a process sheet:
- "steps": 3 to 8, in order, in plain words, each saying what happens to which data ("Read every file and its imports into the snapshot"). No function, class, or file names in the text. Tie every step to the files that do it with "files" (they are the evidence, not the subject), and do not leave files in the operation untied to any step.
- "reads" and "writes": the data it takes in and puts out. Check each against the code: data is written only if the code stores, mutates, or sends it.
- "rules": only what the code enforces or clearly intends ("All or nothing: one problem refuses the whole change"). Leave it out when unsure; never invent a rule.
- "summary": one sentence on what it is for.
Read the whole overview, find where work starts (entry files, endpoints, commands, handlers, loops) and follow what each calls, and read the files before you describe them. Every described file must end up in an operation's steps or in a data entry's files, tests and docs included.

Save with apply, in one batch, with "operations" and "data" as top-level keys (merged by name; null removes one; a field set to null is removed; a list replaces the old list). Every file named must be a file in the repository:
{
  "data": {
    "Source files": { "summary": "The repository's own text files, as the person wrote them.", "layer": "repo", "files": ["src/repo/Repo.ts"] },
    "Snapshot": { "summary": "Every file and its imports, read once and reused.", "layer": "repo", "files": ["src/repo/Snapshot.ts"], "rules": ["Rebuilt when any file's stamp changes."] }
  },
  "operations": {
    "Read a repository": {
      "summary": "Lists a folder's files and imports.",
      "reads": ["Source files"], "writes": ["Snapshot"],
      "steps": [ { "text": "List every readable text file, skipping ignored ones.", "files": ["src/repo/Repo.ts"] },
                 { "text": "Work out which files import which.", "files": ["src/repo/Graph.ts"] } ],
      "rules": ["A symlink never leads outside the folder."]
    }
  }
}
Declare data before an operation reads or writes it, in the same batch or earlier. Data an operation still uses cannot be removed. Repeat until "remaining" is 0, then check "review" and fix any real gaps (oversized data, import divergences, near-duplicate operations, operations spanning subsystems, or missing summaries) in at most two review passes.`
}
