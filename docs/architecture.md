# The architecture file — telling the map what the code is for

The folder tree says *where* code lives. The architecture file says *what it is* and *how
it is layered*, in one place, so the map can show role and layer instead of only nesting.
It lives in the repository being mapped, at `.codespace/architecture.json`, and the code
itself carries no marker comments: changing the architecture means editing this file, not
the code.

```json
{
  "layers": ["model", "repo", "api", "render", "panels", "shell", "entry"],
  "subsystems": {
    "page": { "summary": "The page: the 3D map and everything drawn and driven in the browser.", "folders": ["public"] },
    "server": { "summary": "The server side: reading repositories and serving the map.", "folders": ["src/server", "src/repo"] }
  },
  "systems": {
    "Codespace": { "summary": "The whole tool: the page and the server side together.", "subsystems": ["page", "server"] }
  },
  "files": {
    "public/main.ts": {
      "layer": "entry",
      "tags": ["entry"],
      "summary": "Boots the page: pointer interaction, the render loop, and the first load."
    },
    "src/server/Server.ts": {
      "layer": "entry",
      "tags": ["entry", "io"],
      "summary": "Serves the page, its assets, Babylon, and the API over HTTP."
    },
    "src/repo/read/Repo.ts": {
      "layer": "repo",
      "tags": ["core", "io"],
      "summary": "Reads a folder as a repository: lists its files and reads source safely."
    }
  },
  "folders": {
    "src/repo": { "summary": "Reads and checks a repository: its files, imports, and architecture." }
  },
  "operations": {
    "Read a repository": {
      "summary": "Lists a folder's files and imports.",
      "reads": ["Source files"], "writes": ["Snapshot"],
      "steps": [{ "text": "List every readable text file, skipping ignored ones.", "files": ["src/repo/read/Repo.ts"] }],
      "rules": ["A symlink never leads outside the folder."]
    }
  },
  "data": {
    "Source files": { "summary": "The repository's own text files.", "layer": "repo", "files": ["src/repo/read/Repo.ts"] },
    "Snapshot": { "summary": "Every file and its imports, read once and reused.", "layer": "repo", "files": ["src/repo/read/Snapshot.ts"] }
  }
}
```

`entry` is used by both subsystems' files here; `repo` by one. A layer is shared: any subsystem's files may sit on it.
A subsystem is only a list of folders, so a file never names its subsystem: it belongs to the declared subsystem whose
folder is the longest prefix of its path (whole path segments), and a subsystem's layers are just the layers its
files' entries name.

The map reads it live: the server watches the file, so saving it redraws every open page at
once, without a reload; a change made while the page is closed is there when it loads. A
repository without one still draws, with layers coloured by folder. The Repo
panel can delete this folder whole, so a repository can be described again from nothing.

## Fields

| Field | Means |
| --- | --- |
| `layers` | The layer names, bottom plane first. Each is drawn as a plane. Layers are shared. |
| `subsystems` | An object keyed by subsystem name, each with a `summary` and the `folders` it owns. A folder belongs to one subsystem, and a subsystem owns at least one. A file's subsystem is derived from its path, never stored. A folder that exists but belongs to no subsystem is a warning. Optional. |
| `systems` | An object keyed by system name, each with a `summary` and the `subsystems` it groups. A system names only declared subsystems, holds at least one, and a subsystem belongs to one system. A subsystem in no system is a warning. Optional. |
| `files` | An object keyed by repository-relative path, with forward slashes. |
| `folders` | An object keyed by folder path, each with a `summary`. The repository root is not one. Optional. |
| `operations` | An object keyed by a plain name such as "Read a repository", each with a `summary`, the `files` it lives in, the data it `reads` and `writes`, ordered `steps` of `{text, files}` in plain words, and `rules`. One operation is one thing the software does, from one entry point to one outcome, and never a whole subsystem: its count scales with the code, and an operation that swallows the codebase is split into several. An operation has no tray of its own to name: it stands on its principal subsystem's. Optional. |
| `data` | An object keyed by name: what is kept or passed. Each has a `summary`, the `layer` it is held on, the few `files` that define or hold it (drawn in a cluster under its hexagon), and `rules`. Optional. |
| `layer` | The file's level or role in the stack — its job, not its subsystem or folder. Its box rises to that layer's plane. |
| `tags` | The file's roles, primary first. The first tag sets its colour. |
| `summary` | One plain sentence on what the file is *for*: what it does and why it exists, not how. At most 2000 characters. |
| `notes` | What the file's declarations are for, by name: `Name`, `Class.member`, and a function's steps as `Name:1`, `Name:2`. The block rail shows them. Explanations live here rather than as comments in the code; `lift-notes` moves existing JSDoc and `//>` comments here. Each note is at most 2000 characters. |
| `folders` entry | A `summary` saying what the folder's contents are for, written once its files and folders are described. |

Every field is optional to the reader: a file with no entry is read as one with no layer or tags. The map shows only described files by default; the *Described only* toggle in the Outliner's
grouping menu draws the rest, and those files then sit on the ground, uncoloured by role.
The describe loop is stricter — it hands back any ordinary file that lacks a summary, a layer, or tags (`Architecture.Lacks`). Generated and vendored files are the one exemption:
`Ingest.SkippedSummary` settles each with a summary alone (for example `package-lock.json` and
`.codespace/architecture.json` here), so they carry no layer or tags. The architecture file
also covers only readable text files: tracked root files with no extension, such as `.gitignore` and
`.ignore`, are outside it and need no entry.

## The design: operations and data

When a repository declares operations the page is the map: each operation is a solid building on the tray of its principal subsystem (the one owning most of the files its steps name, ties to the name first in the alphabet), its name on the roof; an operation whose files sit in no subsystem stands alone on its own tray. The trays are gathered onto a larger plate for each system the file declares, in the colour of that system's first subsystem, the system's name lying along the plate's left edge; a tray whose subsystem belongs to no system stands outside every plate. Hovering or opening an operation draws a dashed cyan link from its building to the tray of every other subsystem its files touch. Each data entry is a hexagon in a compact honeycomb just in front of the trays (each sits nearest the operations that use it, on a fixed world side so it does not move with the camera), wired to an operation only while it is hovered or open — dashed into its `READS` port, solid out of its `WRITES` port; while the operation is open, circuit-board traces run on from that port across the projection floor to each of its files that uses the data (a file of the entry or one that imports it), dashed for reads and solid for writes (a file in a folded folder ends at that folder's header, one pad with a ×N count when several do). Clicking an operation sinks its box and opens its projection, whose floor is the operation's folder tree: a folder holding only one subfolder merges with it, every folder starts open so all of the operation's files are on the floor, a folded folder's header shows its file count and hides its files, a click or tap on a folder's strip (its name lies flat on the strip and turns with the camera) toggles it, and the chosen step's folders are held open while it is chosen. Its numbered steps stand on the front edge, dotted lines divide the floor into one column per step, and the chosen step's files are lifted as slabs joined to the sheet by cyan leader lines; the sheet lists In, Steps, Out, Rules. Choosing a data entry traces it: its writers and readers stay lit, its links draw bright, and its sheet lists "Comes from" and "Goes to" with the steps that touch its files. Choosing an operation or data entry also brings back any of its files an eye hid, so the sheet and the map agree. The Outliner's subsystem and layer filters narrow the design too: an operation with no drawn file and data no remaining operation touches fade to ghosts (they keep their places, so the layout does not jump) and drop out of the folded index, which says "showing 4 of 17 operations". Files nothing names gather under "Not in an operation". Clicking a tray opens its subsystem, an operation then opens its projection, and the breadcrumb (`CODESPACE / LIVE MAP / SHOW ON THE MAP`) is the drill path that Escape and each crumb walk back (file, operation, subsystem, Codespace). On desktop the Design index and process sheet dock into the right panel beside the Outliner (a `Design | Outliner` toggle); on a phone the sheet stays a folded bar above the bottom tabs. A lens bar at the bottom of the map swaps the same map: `Design` (the default), `Folders` (the old city: one zone per top-two-level folder with each operation as a bar across its zones, amber when scattered over more than three, and a zone opens a projection of its operations and subfolders), and `Churn`.

`apply` edits the sections with the same all-or-nothing validation (merged by name, `null` removes one, a list replaces the old list), and the `design` command hands out what is left to write, like `next`: first an overview of every described file, paged with `--page N`, so the agent decides what the operations and data are; then the operations and data still incomplete (data needs files too); then every described file no operation or data entry names, until all are placed; then the operations and data whose files changed since they were written (`reason: "changed"`, with the changed paths and the current entry; `apply` records each file an entry names in `.codespace/ingested.json`, and an entry written before that has no stamps and counts as current); then a review. The review blocks on data no operation reads or writes and on a subsystem with no file in any operation or data entry, and flags an operation whose files span more than one subsystem (naming the others), data holding more than 15 files, data named like a folder or a file path, near-duplicate operations, a step whose text names a file, files listed on an operation but tied to no step, unplaced files, and a missing summary. No file count limits an operation: the prompt asks for one operation per entry point and outcome, never a whole subsystem.

There is no `concepts` key, no per-file `system`, and no `group` on an operation: an older file that still has them opens with a warning, its old keys are ignored, and the next write drops them, so describe such a repository again. `systems` is now a real key: it groups subsystems into larger parts, so it is written, not dropped.

## The tag vocabulary (fixed for colour; unknown tags are kept but drawn grey)

The vocabulary and its colours are defined once in `public/core/tags.ts`; the server imports it too, so
the two trees cannot drift.

| Tag | Means |
| --- | --- |
| `entry` | a process, request, or command starts here |
| `orchestrate` | coordinates others; holds little logic itself |
| `core` | the substantive logic |
| `data` | types, schemas, records, fixtures |
| `io` | touches the world: disk, network, clock, process |
| `ui` | presentation |
| `config` | settings and constants |
| `test` | tests and fixtures |

## Rules for generated code

1. When you add a file, add its entry to `.codespace/architecture.json` in the same change, or
   run `node --experimental-transform-types src/cli/Cli.ts apply`, which validates the change and redraws the map.
2. When you move or rename a file, move its entry's key to the new path. An entry for a
   path that no longer exists is ignored, and the info panel warns about it.
3. Draw tags from the vocabulary above; a tag outside it is accepted and stored, but drawn grey.
   Layers must come from `layers`, and a subsystem lists folders that exist, each in one subsystem only.
4. Keep summaries to one sentence.
5. A repository keeps its own entries true: `Cli.ts install` leaves a marked note in its `AGENTS.md`
   (or `CLAUDE.md`) and the full rules in `.codespace/README.md`, so whoever changes the code updates
   the entry in the same change. `Cli.ts refine` is the second pass over a described repository: it
   lists imports that point up the layers, files that would sit in fewer breaks on another layer, folders no subsystem owns, and layers or subsystems that look wrong as a whole.
   The ingest is incremental: `Cli.ts apply` records each file it names in `.codespace/ingested.json`
   (a hash, size, and time, git-ignored), so `next` can hand back files that changed since their entry
   was written, and `Cli.ts sync` carries an entry along with a file that was moved (same text) and drops
   entries for files that are gone.
6. Entries can be written by an agent in batches: `node --experimental-transform-types src/cli/Cli.ts next` hands back the
   files and folders still missing a summary, a layer, or tags, and `apply` writes
   them back. Declare the layers first, and the subsystems with the folder summaries; a layer not listed is refused.
   Generated and vendored files are summarized for it, so it does not spend effort on lockfiles
   or built output.

## What the map does with it

- Boxes are coloured by their first tag by default; the Colour menu can colour them by subsystem,
  layer, folder, size, or recent changes.
- Each layer is a translucent plane with a coloured outline; files rise to their layer, and a
  vertical line ties each lifted file to its folder. Because layers are shared, one plane can
  hold files from several subsystems.
- The Outliner is a filter strip over one tree. The strip lists every subsystem and layer with a
  live count; clicking a chip hides or shows that value (double-click or double-tap shows only it,
  and again brings every value back), and the selected subsystems
  and layers together decide which files the scene draws. Switching a subsystem on also switches on
  the layers its files need when the selected layers would leave it empty, and the same for a layer
  and its subsystems, so one strip never locks the other out; such a chip is dotted until clicked. A
  chip with no file that passes the tag filter is dimmed and cannot be switched on, though a selected
  one can always be switched off; a chip whose files an eye hid can be switched on, and doing so
  brings them back. Non-matching files, then the folders and
  layer planes left empty, are not drawn. The tree lists each folder once, or flattens files under
  subsystem or layer groups with the *List by* switch. A group's caret folds it (Alt folds everything
  inside); clicking a folder row chooses that folder, and clicking it again folds it. A folder's eye
  hides or shows every file beneath it, whatever hid them, and shows a half state when only some are
  drawn; a file's own eye hides or restores that one file, even inside a hidden folder. Folding every
  group keeps open any folder above an eye-hidden file or folder, so a hidden row can always be found
  again. The search
  takes several words, each of which must match a file's path or one of its symbols. Every file row
  carries a tag badge and a layer dot in the strip's colours. The tree can be driven
  from the keyboard: arrows move and fold, Enter chooses, Shift+Enter opens the source, Space flips
  the eye. The chevron at the right of the header puts the whole outliner away, leaving a narrow tab
  at the screen edge to bring it back; the choice is remembered, and `/` brings it back to focus the
  search. Until a repository declares subsystems, the Subsystem chips and grouping stay hidden.
- On a phone (a screen 720px wide or less) the map fills the screen and a tab bar along the bottom
  opens one sheet at a time: Files (the search and the tree, where tapping a folder folds it),
  Filters (every subsystem and layer as a large tile, the tag filter, and the view options), Details
  (what is chosen), and View (the map's controls as big buttons). `public/panels/mobile.ts` moves the same
  panels into the sheet rather than copying them, and puts them back on a wider screen. Choosing a
  file closes the sheet so the map can glide to it, and a strip above the tabs names the choice;
  dragging the sheet's handle down closes it.
- Shift-clicking a file, in the Outliner or on the map, adds it to the selection; shift-clicking it
  again takes it out. The first file chosen stays open as its block stack, the others are listed
  under it, and the map draws the import traces of every selected file. A tool can choose a set the
  same way with `{"action": "select", "files": [...]}`.
- A shown route draws the imports between its own files as thin blue wires under the green steps, so
  the route is also a line graph; opening a step adds that file's own wires beside it. Choosing a
  file frames its box and block stack together, and choosing one of its blocks frames that floor,
  so a small box, a tall stack, or a thin block is close enough to read.
- An import that points up the layers (a lower layer using a higher one) is a thin red line
  on the folder plates, from the importing file's tether foot to the imported file's.
- A tool can ask the map to show files with an explanation of each, which appears in the
  Showing panel and brings back any of those files an eye hid, and can isolate an ad-hoc set of files
  so only they and their folders are drawn; the Outliner names the isolation in a chip whose cross
  removes it. A shown file or flow step may name one `block` (a declaration, keyed as the notes are), and a show, explain, or flow may carry `marks` (a box, sphere, cylinder, cone, torus or capsule, anchored to a file, a step, or a data entry, with a `means` sentence drawn beside it), `links` (arrows between marks), and `concepts` (what each shape stands for, one concept per shape, which the map shows as a key of the shapes the marks wear; every mark of that shape then wears the same color). The `explain` and `explain_clear` tools draw and remove marks on their own, without a route of files (`POST /api/view` with `action: "explain"`). An unknown block or anchor is listed in `unknown` and left out of a show or explain, and refused when a flow is saved. See `AGENTS.md` for describing a repository with the CLI.
- Live notices a file edited on disk and flashes its box at full brightness, fading over about a
  second and a half, so a save is visible without hunting for the file. The flash uses each file's
  own size and modified time, sent with the graph, so it works outside git too.
- The map shows what an agent is doing as it works. An agent's tool calls (read, edit and write, grep, find and
  ls, bash) and its sentences become activities (`public/data/activity.ts`): a host such as Bartleby posts them, and a coding agent reports its own with the `report_activity` tool: `POST /api/activity`, which any agent may also call to pin a one-sentence `narrate` on the files it is about to work on, or to report a raw tool event (`{tool, args, result?, cwd?}` or the ACP form `{tool, paths, text, cwd?}`) that `MapToolCall` maps to a kind, files, and text, so a host forwards its events and keeps no mapping of its own; a running `say` text keeps only its latest finished sentence. A search's or listing's result
  is read too, so the files it found light up (for a run tool, when its command starts with grep, rg, find, ls, fd, or git grep). A folder an agent searched or listed is kept in `paths` with a trailing slash (`src/server/`) and drawn as a pointer on its folder tile, its projection header, or its subsystem's tray, never lit or replayed as a file. The server keeps the current turn (`GET /api/activity`), drops noise first, and streams each activity to pages on this machine: a read, search, edit, or run with no file and no words, and
  an exact repeat (same agent, kind, and files, the text equal or one a tail of the other) within two seconds, or a say whose sentence equals that agent's last kept say since its last end; a leading
  `cd <dir> &&` is taken off a command's text, and a file named by only its basename or a tail of its path matches the
  one known file ending in it. The files touched light like a live edit (cyan for reads, amber for edits, dimmer for
  searches) and fade over twenty seconds, and the newest is the cursor. The light comes down at once when the agent's turn
  ends (its `end` activity), so the map is not left dimmed on the last file it touched. A shown set on the campus also lights what
  stands for it: the building that names each shown file, its subsystem's tray, or its folder header, in the route's own colour, so a
  highlight a tool drew for the city's file boxes reads on the Design and Churn lenses too. Because the default lenses draw no file boxes
  at the campus level, the agent is shown by **pointers** (`public/render/pointers.ts`): a callout (`<agent> ·
  <verb> <file>`, plus the pinned or latest sentence on the cursor's) joined by a cyan or amber leader line to the most
  specific thing drawn for the file, found every frame by `ResolveAnchor` (`public/core/pointers.ts`). That is the file
  box on the Folders city; on an open operation's projection the file's slab, or the folder header when it sits in a
  folded folder; otherwise the operation building that names it (the open subsystem's first), else the tray of the
  subsystem that owns it. A ghosted or filtered-out anchor has no pointer. Up to three are drawn, the cursor's at full
  strength and the two previous places fading over twenty seconds; files on one anchor share a pointer ("2 files");
  the anchor glows in the agent's colour; a callout keeps inside the free screen, clear of the top line, the lens bar,
  and the phone's tabs, and an anchor off the screen shows an arrow at the edge. The line at the top of the map, under the top bar, reads
  `claude-code · reading agent.ts in Show an agent's work on the map`. **Follow agent** (the Follow box in the View tab's Agent row; on by
  default) drills this page, and only this page, to where the agent works with the map's own open functions: after two
  file touches in a row in one operation, or one edit, that operation's projection opens (its subsystem when the file is
  in no operation), and a move to another operation needs the same dwell (`FollowStep` in `public/core/follow.ts`).
  Any pointer, wheel, or key press on the map, and any click in the Outliner, pauses it for twenty seconds ("Follow
  paused · resume" in the top line); it never leaves a file the person has open, and stays where it is when the turn
  ends. The Folders city is not drilled. The View tab's "Show on map" box turns the agent's own drawing off — its pointers and the files it touched — while a set a tool asked the map to show keeps its highlight. The Insights panel's **Agents** tab lists every
  agent seen, one row each (live dot, latest verb and file, latest sentence; live means no `end` and activity within twenty seconds, here and in `GET /api/activity`; the server keeps one trail per agent, and
  `GET /api/activity?agent=` returns one). Clicking a row focuses its cursor file on this page,
  and Replay and Save as flow act on that agent's trail.
- The info panel shows the chosen file's summary, or each file's when a folder is chosen, and
  lists problems found in the architecture file: invalid JSON, entries for files that are gone,
  and layers a file names that the file does not declare, subsystem folders that are gone, and folders no subsystem owns.
- Choosing a file opens its **file box** into a **block stack**, read from the file itself when it
  is opened: one **floor** per block, in the block's kind colour, in reading order, standing on the
  box's own footprint and reaching 1.5× its height. The cube shrinks to the lowest block and becomes
  it, then the rest of the blocks grow upward from its top. A block is
  an import run, a run of constants or types, or a function or class. The block rail in the info panel lists the same
  blocks with their line ranges and a summary: the block's note in the architecture file first, then its own
  comment (an open block also lists its members' and steps' notes); a block with neither
  starts with a plain description of its shape; an agent replaces that by writing a note with `apply`. The server calls no model. Choosing a rail
  row or a floor opens that block's lines; the import wires its text names stay bright and start
  at that floor, while the rest fade back. An import into an open file lands on the block that
  declares the name the importing file takes, so an amber wire meets the exported block itself. Only the notes about blocks are stored in the architecture file,
  and no pass reads a whole repository for them. The words are defined in `docs/GLOSSARY.md`.
- `.codespace/` is part of the repository, so it is on the map like anything else, as an
  extra: hidden until you turn Extras on, along with `docs` and `tests`.
