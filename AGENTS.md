# Working in this repository

Codespace is a small 3D map of a codebase: a Node server reads one repository and
serves a Babylon page, plus a small CLI that agents use to describe a repository and
write its architecture file. The page has a chat built in: a pi agent that uses the same
CLI and map API. A host such as Bartleby starts the server itself, registers the tools `GET /api/tools` lists, and posts its agent's activity to `POST /api/activity`.

## Commands

```sh
npm install
npm run build        # compile public/*.ts to .js beside them (git-ignored)
npm start -- --repo /path/to/repo   # build, then serve http://localhost:5190
npm run typecheck    # both tsconfigs, no emit
npm test             # node --test over tests/*.test.ts
```

Node 22.19 or newer is required. Local edits are read live; `npm run build` is only
needed after touching `public/*.ts`.

## The one rule that matters

`.codespace/architecture.json` describes this repository to the map. **When you add,
move, rename, or repurpose a file, update its entry in the same change**, by editing the
file or with `src/cli/Cli.ts apply` (all or nothing; it validates and reports problems).
The file has:

- `layers` — bottom plane first (`config`, `docs`, `model`, `repo`, `api`, `render`, `panels`, `shell`, `entry`,
  `tests` here). Layers are shared, so one layer can hold files from several subsystems.
- `subsystems` — keyed by name, each with an optional `summary` and the `folders` it owns (`src/repo`, `public/render`
  and so on). A subsystem is a named bundle of folders, declared once; a folder belongs to at most one, and a
  subsystem owns at least one. **A file has no subsystem field:** it belongs to the declared subsystem whose
  folder is the longest prefix of its path, by whole path segments (`SubsystemOf` in `Architecture.ts`,
  `subsystemOfPath` in `public/core/subsystems.ts`). A folder that exists but belongs to no subsystem is a
  warning. The map groups and filters by subsystem and layer in its Outliner, and the filter strip narrows the 3D
  scene to the selected values; until a repository declares subsystems, those controls stay hidden.
- A layer is a file's level or role in the stack — its job — not its subsystem and not its folder.
  One subsystem's files normally land on several layers. If every file in a subsystem lands on one
  layer, or a layer's name repeats a subsystem's name, the layering is wrong.
- `files` — keyed by repository-relative path: optional `layer`, `tags`, `summary`, and `notes`:
  what the file's declarations are for, by name (`Name`, `Class.member`, and a function's steps as `Name:1`,
  `Name:2`). Notes are where explanations of the code live, **not comments in the code**: do not add JSDoc
  summaries or step-by-step comments to source files; keep code comments to a short *why*. `apply` merges
  notes by name (null removes one; `replaceNotes: true` replaces them all). Every summary and note is at most
  2000 characters.
- `folders` — keyed by folder path: optional `summary`.
- `operations` and `data` (optional, top-level keys) — what the software does, above the files. `data` is what is
  kept or passed, keyed by name: each entry has a `summary`, the `layer` it is held on, the few `files` that define
  or hold it (drawn in a cluster under its hexagon), and `rules`. `operations` is what changes the data, keyed by a
  plain name such as "Read a repository": each has a `summary`, the `files` it lives in, the data it `reads` and
  `writes`, ordered plain-word `steps` `{text, files}`, and `rules`. An operation is one thing the software does,
  from one entry point to one outcome, and never a whole subsystem: its count scales with the code, and one
  that swallows the codebase is split into several. An operation names no subsystem: the subsystems it runs
  through are the ones owning the files its steps name, and it stands on the tray of the one owning most of
  them (ties to the name first in the alphabet); an operation naming no file in any subsystem stands alone on
  its own tray. When a repository declares operations the page is the map: each operation is a solid building on the tray of its principal subsystem (the one owning most of the files its steps name, ties to the name first in the alphabet), its name on the roof; an operation whose files sit in no subsystem stands alone on its own tray. Hovering or opening an operation draws a dashed cyan link from its building to the tray of every other subsystem its files touch. Each data entry is a hexagon in a compact honeycomb just in front of the trays (each sits nearest the operations that use it, on a fixed world side so it does not move with the camera), wired to an operation only while it is hovered or open — dashed into its `READS` port, solid out of its `WRITES` port; while the operation is open, circuit-board traces run on from that port across the projection floor to each of its files that uses the data (a file of the entry or one that imports it), dashed for reads and solid for writes (a file in a folded folder ends at that folder's header, one pad with a ×N count when several do). Clicking an operation sinks its box and opens its projection, whose floor is the operation's folder tree: a folder holding only one subfolder merges with it, every folder starts open so all of the operation's files are on the floor, a folded folder's header shows its file count and hides its files, a click or tap on a folder's strip (its name lies flat on the strip and turns with the camera) toggles it, and the chosen step's folders are held open while it is chosen. Its numbered steps stand on the front edge, dotted lines divide the floor into one column per step, and the chosen step's files are lifted as slabs joined to the sheet by cyan leader lines; the sheet lists In, Steps, Out, Rules. Choosing a data entry traces it: its writers and readers stay lit, its links draw bright, and its sheet lists "Comes from" and "Goes to" with the steps that touch its files. Choosing an operation or data entry also brings back any of its files an eye hid, so the sheet and the map agree. The Outliner's subsystem and layer filters narrow the design too: an operation with no drawn file and data no remaining operation touches fade to ghosts (they keep their places, so the layout does not jump) and drop out of the folded index, which says "showing 4 of 17 operations". Files nothing names gather under "Not in an operation". Clicking a tray opens its subsystem, an operation then opens its projection, and the breadcrumb (`CODESPACE / LIVE MAP / SHOW ON THE MAP`) is the drill path that Escape and each crumb walk back (file, operation, subsystem, Codespace). On desktop the Design index and process sheet dock into the right panel beside the Outliner (a `Design | Outliner` toggle); on a phone the sheet stays a folded bar above the bottom tabs. A lens bar at the bottom of the map swaps the same map: `Design` (the default), `Folders` (the old city: one zone per top-two-level folder with each operation as a bar across its zones, amber when scattered over more than three, and a zone opens a projection of its operations and subfolders), and `Churn`.
  `apply` edits the sections with the same all-or-nothing validation (merged by name, `null` removes one, a list replaces the old list), and the `design` command hands out what is left to write, like `next`: first an overview of every described file, paged with `--page N`, so the agent decides what the operations and data are; then the operations and data still incomplete (data needs files too); then every described file no operation or data entry names, until all are placed; then the operations and data whose files changed since they were written (`reason: "changed"`, with the changed paths and the current entry; `apply` records each file an entry names in `.codespace/ingested.json`, and an entry written before that has no stamps and counts as current); then a review. The review blocks on data no operation reads or writes and on a subsystem with no file in any operation or data entry, and flags an operation whose files span more than one subsystem (naming the others), data holding more than 15 files, data named like a folder or a file path, near-duplicate operations, a step whose text names a file, files listed on an operation but tied to no step, unplaced files, and a missing summary. No file count limits an operation: the prompt asks for one operation per entry point and outcome, never a whole subsystem. There is no separate button for it: Ingest Codebase (and Update Map) writes the files, refines the layers, then runs this pass, and the Repo panel's status counts what is left of the design. The old `systems`, `concepts`, per-file `system`, and operation `group` keys are gone: a file that still has them opens with a warning, its old keys are ignored, and `apply` refuses them.

Tags come only from: `entry`, `orchestrate`, `core`, `data`, `io`, `ui`, `config`,
`test`. Other tags are accepted and stored, but drawn grey. Summaries are one plain sentence
about what a thing is *for*, not how it works.
Write folder summaries once the files and folders inside them are described. Keep it
in sync with `docs/architecture.md`, which is the full explanation.

## Describing a repository

`src/cli/Cli.ts` reads a repository and writes its architecture file; it needs no server and
no other service. Every command takes `--repo <folder>`, which defaults to `CODESPACE_REPO` or the
current folder.

```sh
node --experimental-transform-types src/cli/Cli.ts repo --repo .
node --experimental-transform-types src/cli/Cli.ts status --repo .
node --experimental-transform-types src/cli/Cli.ts next --repo . --size 12
node --experimental-transform-types src/cli/Cli.ts apply --file batch.json --repo .
node --experimental-transform-types src/cli/Cli.ts design --repo . --size 8   # the design pass
```

`next` prints the files (or folders) that still need describing, with their source, imports,
and importers, and says what each one's entry still lacks in `missing`. Write each entry to a
JSON file shaped like
`{"files": {"src/a.ts": {"summary": "...", "tags": ["core"], "layer": "repo"}}, "folders": {"src": {"summary": "..."}}, "subsystems": {"server": {"summary": "...", "folders": ["src"]}}}`
and pass it to `apply`. **Every ordinary file entry needs a summary, tags, and a layer.**
Generated and vendored files are the exception: `Ingest.SkippedSummary` settles them with a summary
alone (`package-lock.json` and `.codespace/architecture.json` here), so they never need the other three. The
architecture file covers the repository's readable text files; tracked root files with no extension,
such as `.gitignore` and `.env.example`, are outside it and need no entry. A layer
must already be declared, so if the file has none yet, declare them in the first
apply — for example `{"layers": ["model", "render", "entry"]}` — before entries can name them. Layers are
shared by every subsystem, so a layer may span subsystems. Declare the `subsystems` with the folder summaries,
once the files are described; each lists folders that exist, and no folder is listed twice.
`next` also hands back files that have a summary but no layer or tags, so fill those in too.
Repeat until `next` reports `"remaining": 0`; folders come last.
Generated and vendored files are settled for you and never handed back. `--size` is at most
40. Each `apply` writes immediately, so a stopped run picks up where it left off.

The same loop updates a repository that was described before, so run it on demand whenever the code has
changed: `next` only hands back what needs work. Each file in a batch has a `reason`: `new`, `changed` (its
text is not what its entry was written from, with the entry as `current`), or `incomplete`. For a changed
file, read it again and apply its entry once more, rewritten if it no longer fits, so it is not offered
again. Before it reads anything `next` runs `sync`: an entry follows a file that was moved (same text, new
path) and an entry for a deleted file is dropped. `apply` records each file it names in
`.codespace/ingested.json` (git-ignored, per machine), which is how a change is noticed.

`lift-notes` moves explanations already written as comments into notes: every JSDoc comment (`/** … */`) and
every step comment (`//>`) in a repository's TypeScript and JavaScript files becomes a note in its entry and is
taken out of the code; other comments stay. `--dry-run` only counts them. Run it once on a repository written
with comment-heavy rules, then remove those rules from its instructions.

Three more commands finish the job:

```sh
node --experimental-transform-types src/cli/Cli.ts sync --repo .      # entries follow moved files; drop deleted ones
node --experimental-transform-types src/cli/Cli.ts install --repo .   # once, before the first batch
node --experimental-transform-types src/cli/Cli.ts refine --repo .    # the second pass, after "remaining": 0
node --experimental-transform-types src/cli/Cli.ts lift-notes --repo . # move JSDoc and //> comments into notes
```

`install` leaves the upkeep rules in the repository being mapped: a short marked block in its `AGENTS.md`
(or `CLAUDE.md`, if that is the one it has), and the full rules in its `.codespace/README.md`, so any agent
that later works there keeps `architecture.json` true in the same change. It is safe to run again.
`refine` is the second pass: it checks the layers and subsystems against the imports and prints the imports
that point up the layers (the map's red lines, grouped by pair of layers), files that would sit in fewer
breaks on another layer, folders no subsystem owns, and layering problems with the layers and subsystems. It
decides nothing; read the files it names, then `apply` the layer, subsystem, and file changes it calls for, and
run it again. A `tests` layer belongs at the top, since tests import what they test.

The page's Repo panel shows the current repository and its absolute path, and copies these
commands with the path filled in. It can switch repositories at runtime. The server accepts
writes from this machine and localhost, or from anywhere with `--allow-writes`.

## Showing files on the map

When the user asks you to show, trace, or walk through code on the map ("put it on the board",
"trace how X happens"), drive the running server's HTTP API at `http://localhost:5190`. Every open
page updates at once. Paths are repository-relative, as `GET /api/files` lists them. Check which
repository the server is reading first (`GET /api/repo`); switch it if it is the wrong one.

```sh
curl -s -X POST localhost:5190/api/view -H 'Content-Type: application/json' -d @board.json
```

`POST /api/view` takes one of eight actions:

- **`show`** — light up files, with a note on each, and optionally draw them as a route:
  ```json
  {"action": "show", "trace": true, "title": "How a request is served",
   "note": "One or two sentences on the whole process.",
   "files": [{"path": "src/server/Server.ts", "note": "What happens here, at this step."},
             {"path": "src/server/Api.ts", "note": "..."}]}
  ```
  With `"trace": true` the files are numbered steps in the order given: the map lifts them into a
  row along the front of the city, joins each step to the next with a strand, and lists the steps
  in a numbered rail beside them and in the Showing panel. A file may appear in more than one
  step, each with its own note, when a process comes back to it. Without `trace` the files are
  simply highlighted as a set. A plain path string works in place of `{"path", "note"}`. Each
  step is one file, so name the function or method in its note (`Table.UpdateNeeds drains ...`).
  Limits: 1000 files, 2000 characters per file note, 120 for the title, 2000 for the overall note.
  While a route is shown, the imports between its files are drawn too, as thin blue wires, so the
  route reads as a line graph and not only a chain; opening a step shows its own wires beside it, only to
  the route's other files, and the Showing panel lists, under each step, its layer, subsystem, and tags and which
  other steps it uses and is used by.
  The reply is `{"ok": true, "shown": n, "unknown": [...]}`; any path in `unknown` was not drawn,
  so fix it and send again.
- **`focus`** — `{"action": "focus", "path": "src/repo"}` selects a file or folder and moves the
  camera to it; an empty path is the repository root.
- **`isolate`** — `{"action": "isolate", "files": ["src/a.ts", "src/b.ts"]}` draws only those
  files and hides every other file and the folders left empty, as an ad-hoc filter; the Outliner
  lists only them. It is how "highlight only the changed files" becomes "isolate them": call
  `show` with the same paths first if they should also be lit. An empty `files` list removes the
  isolation. A new `isolate` replaces the last one. The reply is
  `{"ok": true, "isolated": n, "unknown": [...]}`; fix any path in `unknown` and send again.
- **`select`** — `{"action": "select", "files": ["src/a.ts", "src/b.ts"]}` chooses several files at
  once, as shift-clicking them does: the first opens its block stack, the rest join the selection,
  and the map draws the import traces of every selected file. It clears whatever was shown first,
  so the traces are visible. A new `select` replaces the selection. The reply is
  `{"ok": true, "selected": n, "unknown": [...]}`; fix any path in `unknown` and send again.
- **`clear`** — `{"action": "clear"}` takes down whatever is shown.
- **`open`** — `{"action": "open", "kind": "operation", "name": "Read a repository"}` opens one thing
  on the design view: an `operation`, a `subsystem`, or a `datum` (a data entry), each named as the
  architecture file names it, and the camera moves to it. `{"action": "open", "kind": "root"}` goes
  back to the whole campus. Opening an operation draws its steps, its folders, and its lifted files.
  A name the architecture file does not declare is refused.
- **`lens`** — `{"action": "lens", "lens": "churn"}` chooses which map the design view draws:
  `design` (the campus of operations), `folders` (the city of folders and files), or `churn` (the
  campus tinted by the commits that touched each operation's files).
- **`filter`** — `{"action": "filter", "subsystems": ["server"], "layers": []}` narrows the map to
  those subsystems and layers, as the filter strip does; empty lists show everything, and a name the
  architecture file does not declare comes back in `unknown`. A new `filter` replaces the last one.

A new `show` replaces the last one, a new `isolate` replaces the last isolation, and a new `select`
replaces the selection; `clear` does not remove an isolation or a selection. `GET /api/view` returns
`{"shown": <what is shown>, "isolated": <paths or null>, "selected": <paths or null>}`.

**The design view follows too.** `open`, `lens`, and `filter` reach every open page the same way `show`
does, so an agent can walk a person through the design: open an operation and its steps are drawn, switch
the lens to Churn and the campus tints by recent work, narrow to one subsystem and the rest steps back.
The map keeps the open, the lens, and the filter, and tells a page that connects late, so reloading a page
keeps the view it was showing. Opening an operation does not need the subsystem's gate — the map's own press flow does — since a tool
asks for the thing itself.

### Creating an operation, a data entry, or a subsystem

An agent can invent the design, not only describe it. `POST /api/design` saves one entry in the
architecture file, so it is a real thing the map draws and the person can ask for it again:

```sh
curl -s -X POST localhost:5190/api/design -H 'Content-Type: application/json' \
  -d '{"kind": "operation", "name": "Serve a request", "summary": "Answers one HTTP call.",
       "files": ["src/server/Server.ts"], "reads": ["Live map state"], "writes": ["Live map state"],
       "steps": [{"text": "Find the route.", "files": ["src/server/Api.ts"]}]}'
```

- `kind` is `operation`, `data`, or `subsystem`, with `name`, and `remove: true` deletes that entry.
- An **operation** takes `summary`, `files`, `reads`, `writes`, `steps` (`{text, files}` in order, three
  to eight of them), and `rules`. Every file must be a file in the repository, and every name in `reads`
  and `writes` must be a data entry the architecture file already declares.
- A **data entry** takes `summary`, `layer` (a layer the architecture file declares), `files`, and `rules`.
- A **subsystem** takes `summary` and `folders`: each folder must hold a file, and a folder belongs to one
  subsystem only, so a folder another subsystem owns is refused.
- A field left out keeps the value it has; a list replaces the old list. The reply is the saved entry and
  any notes, and the pages read the architecture again. It is the same writer as `apply`, so the same
  validation and the same ledger stamp apply.
- The CLI equivalent is `apply` with an `operations`, `data`, or `subsystems` section.

On the page, shift-click a file row in the Outliner, or a file box on the map, to add it to the
selection or take it out. The file chosen first stays the one whose block stack is open; the rest
are listed under it, with a cross to remove each one.

### The agent on the map

The map shows what an agent is doing as it works. Every tool call the built-in chat makes becomes an **activity**
(`{agent, kind, paths, text, at}`, shape in `public/data/activity.ts`), and so does each sentence it says. `kind` is
`read`, `search`, `edit`, `run`, `say` (the agent's latest finished sentence), `narrate` (a sentence the agent pinned on
purpose), or `end` (its turn is over). Paths are repository-relative; the server drops any that are not files, except a **folder** of the repository an agent searched or listed (`grep`, `find`, `ls`, `rg`, a `path` argument or a word of a command), which is kept in `paths` with a trailing slash (`src/server/`). The repository root is no path (not even `unknown`), a folder is matched by whole segments only (no tail matching), and it takes a slot of the same 50-path cap.

- The view stream carries them as `activity` events, to pages on this machine only (the same rule as the chat).
- `GET /api/activity` returns `{trail, live, agents}`: the current activities (at most 200, oldest first; an agent whose
  turn is finished keeps its part until that agent's next activity begins a new one), whether any agent is still working (no `end` and activity within twenty seconds, the same rule as the
  Agents tab's live dot), and one row per agent seen since the server started (`{agent, at, ended, kind, path, caption}`: its latest file touch and
  latest sentence), newest first. `?agent=name` limits `trail` and `live` to that agent; `agents` always lists them all.
- `POST /api/activity` takes `{agent?, kind, paths?, text?}` (text at most 300 characters, at most 50 paths), or a raw tool event that Codespace maps itself (`MapToolCall` in `src/agent/Activity.ts`): `{agent?, tool, args?, result?, cwd?}` (kind, paths, and text come from `args`; a search's or listing's `result` adds the files it found, for `grep`, `find`, `ls`, `search`, and for a run tool whose command starts with `grep`, `rg`, `find`, `ls`, `fd`, or `git grep`, read as `path:line:` or one path per line from the command's folder) or the ACP form `{agent?, tool, paths?, text?, cwd?}`. Tool names are exactly `read`; `edit`, `write`, `delete`, `move`; `grep`, `find`, `ls`, `search`; `bash`, `run_command`, `execute` (pi's and Bartleby's tools, and an ACP agent's tool kinds), and the path field is `path`; a tool wins over a `kind`, and an unknown tool is dropped (`dropped: true`). `{kind: "say", text}` may carry a running message: only its latest finished sentence is kept, and an unfinished tail is dropped. It answers `{ok, kind, paths, folders, unknown}` (`folders` counts the folders among `paths`) and
  `{ok, paths, unknown}` (plus `dropped: true` when it was noise). It is a write, so it goes through the write guard like `POST /api/view`, and it respects `?repo=`.
  A host that runs its own agent, such as Bartleby, posts its agent's tool calls and sentences here (`{kind: "end"}` when
  the turn is over); it is also how the `narrate` tool pins one sentence on the files an agent is about to work on. The
  built-in chat's own tool calls are drawn without it.
- The server drops noise before it tells any page (`View.Activity`, answered as `dropped: true` by `POST /api/activity`): a
  read, search, edit, or run with no file and no words; and a repeat of an activity (same agent, kind, and files, the text
  equal or one a tail of the other) within two seconds, and a `say` whose sentence equals that agent's last kept `say` since its last `end` (a host that posts its running text gets each finished sentence once). A leading `cd <dir> &&` is taken off a run's text, and its relative
  paths are read from that folder. A path that is only a basename or a tail of a path matches the one known file ending in
  it (`MatchKnown`); an ambiguous one is `unknown`. A raw tool event's relative words are read from its `cwd`.
- On the page, the files the agent touched light the way a live edit does and fade over twenty seconds (cyan for reads,
  amber for edits, dimmer for searches); the newest is the cursor and stays brightest, and the other files step back
  while any is lit. When the agent's turn ends the whole light comes down at once, so the map is never left dimmed on
  the last thing it touched. The default lenses draw no file boxes at the campus level, so the agent is also shown by **pointers**
  (`public/render/pointers.ts`, anchors chosen by `resolveAnchor` in `public/core/pointers.ts`, found again every frame
  so they follow the camera): a callout `<agent> · <verb> <file>` (and the pinned sentence, else the latest one, on the
  cursor's) joined by a leader line to the most specific thing drawn for the file. On the Folders city that is its file
  box. A folder (`<agent> · searching src/server/`) points at its folder tile on the Folders city, at its header in the open
  projection, else at the tray of the subsystem owning it (`subsystemOfPath`); a folder above the subsystems or the repository
  root has no pointer, and a folder never lights files, never joins a Replay on map or a saved flow, and Follow opens only its subsystem. On the campus with an operation open it is the file's slab, or the folder header when it sits in a folded folder,
  and otherwise (an operation or subsystem open, or neither) the operation building naming it (the open subsystem's first;
  the open operation's own building has sunk), else the tray of the subsystem owning it. A ghosted or filtered anchor has
  no pointer. At most three are drawn (the cursor's at full strength, the two previous places fading over twenty seconds);
  files on one anchor share one ("2 files"); the building, tray, or folder header glows in the agent's colour. A callout
  keeps inside the free screen, clear of the top line, the lens bar, and the phone's tabs, and an anchor off the screen
  gets an arrow at the edge. The line at the top of the map, under the top bar, says `chat · reading Repo.ts in Read a repository`; a pinned
  sentence wins for six seconds, and the line hides after twenty idle seconds or a few seconds after the turn ends.
- **Follow agent** (the Follow box in the View tab's Agent row; on by default, kept in localStorage; greyed while Show on map is off) drills this page, and only this page (it
  never posts `/api/view`), to where the agent works, through `designOpen`, the function the `open` action uses. When the
  cursor file's operation has stayed the same for two file activities in a row, or at one edit, that operation's projection
  opens (the file's subsystem when it is in no operation); a move to another operation needs the same dwell. The rules are
  the reducer `followStep` in `public/core/follow.ts`. A pointer press, wheel, or key on the map, or a click in the
  Outliner, pauses it for twenty seconds ("Follow paused · resume" in the top line; a click resumes), it never leaves a
  file the person has open, it stays where it is when the turn ends, and it does not act on the Folders city.
- The View tab's **Agent** row (in the bottom controls bar on desktop, the View sheet on a phone, so it works with `--no-chat`) has **Show on map** and **Follow**, the only place they are set (kept in localStorage; Show on map off draws none of the above).
- The **Agents** tab of the Insights panel (on a phone, the Insights sheet) is the feed, and it works with `--no-chat`, where
  the chat panel is hidden: one row per agent seen (`chat`, others by name) with a live dot while it works (no
  `end` and activity within twenty seconds), its latest verb and file name, and its latest sentence. Clicking a row focuses
  that agent's cursor file on this page only, and the buttons below act on that agent's trail (`GET /api/activity?agent=`):
  Replay on map (a `show` with `trace: true`, one step per file touched, noted by the sentence said before it) and Save as flow (named `agent-<name>-YYYY-MM-DD-HHMM`; a read-only page says it cannot). They live only here.

### Insights: recent work, flows, history, and a health check

The left sidebar's **Insights** button opens one panel with five tabs (Changes, Flows — with Start here, which draws
the tour — History, Health, and Agents); on a phone the panel has its own Insights tab in the tab bar. The Changes and
History tabs light the map while they are open; the light button in the panel head switches that off, and the light
never outlives the tab that casts it — closing the panel, or moving the phone's sheet to another tab, puts it out.
Each answer is also an endpoint:

- **Recent** lists `/api/changes` — each file changed since `HEAD`, with its line count — and
  can show or isolate them. Nothing new is read for it. While its tab is open it lights the files it
  lists by how much each one changed, and the rest of the map steps back, the same light a live edit
  and the history scrubber give.
- **Flows** are saved views: a name, a title, a note, and files in order with a note each, kept
  at `.codespace/flows.json` in the repository they describe, so a flow travels with the repo and
  is drawn the same way on every page. `GET /api/flows` lists them; `POST /api/flows` with
  `{"action":"save","flow"}`, `{"action":"show","name"}`, or `{"action":"delete","name"}` keeps,
  draws, or removes one. A flow may also keep a **design view** instead of files, with
  `"view": {"lens": …, "open": {"kind": …, "name": …}, "filter": {"subsystems": [], "layers": []}}`,
  so a saved view of the campus comes back as it was left; a flow saved with no view of its own
  keeps the design view the map is opening now. `GET /api/flows?draft=1` drafts a **start-here tour** from the
  descriptions: the files tagged `entry` first, then their imports, one step per file, with each
  step's note taken from that file's summary. Save it as `start-here` to keep it. A flow's paths
  are checked against the repository whenever it is saved or shown, so it never lies about a file
  that has gone.
- **History** is `GET /api/history`: the last 400 commits of `git log`, oldest first, each with its hash,
  date, subject, and the files it touched, named as they are today (a renamed file is credited to its
  current path, and deleted files are left out). The History tab scrubs through them and highlights
  the map while it is open (the Colour menu's History opens it): every file keeps the colour its mode
  gives it, a file the commit touched is lit the way a live edit lights one — brightest on that
  commit and fading over ten commits, with every file it did not touch stepped back and greyed — a
  green ring rises on its folder's floor as the scrubber lands, and a play button steps through.
  Outside git the list is empty.
- **Health** is `GET /api/health`: the size of the codebase, the files still undescribed, the
  imports that go up the layers (the same rule as `refine`), the largest files, and values that
  look like keys in files a browser can read. The secret scan is a pattern, not proof: a key that
  is public on purpose is reported too. It decides nothing; each item is a place to look.

A **neighbourhood** is `GET /api/neighbours?path=…&depth=1|2`: the file, what it imports, and
what imports it, ordered by distance. The file panel's Neighbourhood button isolates that set —
the honest answer to "what does this part of the app touch" without guessing at frameworks. With
several files selected, the file panel's **Only these** isolates the selection and **Show as set**
lights it up.

The page's own buttons change the view through `public/net/viewcall.ts`: a `POST /api/view`, so every
open page follows, or, when a host serves the map read only and refuses that write (Bartleby's
framed board does), the same change made in that page alone. Saving or deleting a flow needs a
write, so a read-only page says so instead.

Reading, for finding the right files and steps before you show them:

| Endpoint | Returns |
| --- | --- |
| `GET /api/repo` | the repository being read (`name`, `root`) and recent ones |
| `POST /api/repo` | `{"path": "/abs/folder"}` switches the map to another repository |
| `GET /api/files` | every repository-relative file path the map knows |
| `GET /api/architecture` | the architecture file: layers, subsystems, each file's summary, tags, and layer, and the operations and data |
| `GET /api/graph?folder=src` | the import edges, optionally only those under a folder |
| `GET /api/neighbours?path=src/a.ts&depth=1` | one file and the files around it, by one or two steps |
| `GET /api/source?path=src/a.ts` | one file's text |
| `GET /api/blocks?path=src/a.ts` | one file's blocks: its declarations and groups, each with a summary, a kind, a line range, and the blocks it refers to |
| `GET /api/changes` | each file changed since `HEAD`, with how many lines changed |
| `GET /api/diff?path=src/a.ts` | `{files: [{path, diff, truncated}], unknown}`: each file's change since `HEAD` as git diff text (`path` may repeat, or `paths=a,b`; up to 64 files, 200 KB each) |
| `GET /api/history` | the repository's last 400 commits, oldest first, with the files each touched |
| `GET /api/health` | the codebase's size, largest files, layer breaks, undescribed files, and key-shaped values |
| `GET /api/flows` | the saved flows; `?draft=1` drafts a start-here tour instead |
| `POST /api/flows` | `{"action":"save","flow"}`, `{"action":"show","name"}`, or `{"action":"delete","name"}` |
| `GET /api/ingest/status` | how much is left to describe and to refine |
| `POST /api/ingest/next` | `{"size": n}`: the CLI's `next` over HTTP (it can settle generated files, so it is a write) |
| `GET /api/ingest/refine?size=n` | the CLI's `refine` over HTTP |
| `GET /api/activity` | the agents' current activity: `{trail, live, agents}`, `?agent=` for one agent (this machine only) |
| `POST /api/activity` | `{"agent"?, "kind", "paths"?, "text"?}` or a raw tool event `{"agent"?, "tool", "args"?, "result"?, "paths"?, "text"?, "cwd"?}`: draw what an agent is doing, or pin a sentence with kind `narrate` |
| `POST /api/view` | `{"action": …}` — `show`, `isolate`, `select`, `focus`, `clear`, `open`, `lens`, or `filter`: what every open page draws |
| `GET /api/design` | what the design pass still needs: the CLI's `design` over HTTP |
| `POST /api/design` | one entry to save: `{"kind": "operation"|"data"|"subsystem", "name": …, …}` |
| `GET /api/endpoints` | every route, labelled with what a framing host may show a viewer (see The route list) |
| `GET /api/tools` | every endpoint above as a tool: name, description, method, path, fixed body fields, and a JSON Schema for its arguments |

Read one file as its blocks when you need to explain how the file itself is put together. Choosing a file
opens its **file box** into its **block stack**: one **floor** per block, on the box's own footprint and
1.5× its height, and the **block rail** in the info panel lists the same blocks with their summaries and line
ranges. Choosing a rail row or a floor frames that block's floor and opens its lines, keeps the import wires its own text
names bright and starting from that floor, and dims the rest. An import into an open file ends at
the block that declares the name the importing file takes, so its wire meets that block rather
than the middle of the file. The blocks are read on demand, when the
file is opened, and never stored: a summary is the block's note in the architecture file, else its own comment,
and an open block's rail row also lists its members' and steps' notes. A block with neither
shows a plain description of its shape first, then `POST /api/blocks/summaries` (a page call, not a tool)
asks the configured model for one sentence, kept in memory for the session; a server with no model leaves
the plain description. The file's own comments are never replaced. Every function and class stays one
block, however long it is. See `src/repo/read/Blocks.ts`, and `docs/GLOSSARY.md` for these words.

`POST /api/architecture` is the CLI's `apply` over HTTP: same validation, same ledger stamp.
`POST /api/design` saves one operation, data entry, or subsystem on its own, through the same writer and
the same validation; see "Creating an operation, a data entry, or a subsystem" above.

### More than one repository: `?repo=`

Any `/api/` call, and the page itself (`http://localhost:5190/?repo=/abs/folder`), may name a repository with
`?repo=<absolute path>`. That repository is opened beside the server's own, with its own view and event stream,
so pages on different repositories do not move each other's map. A pinned page cannot switch repository, and the
chat stays with the server's own. Opening a new one is accepted only from this machine (as for writes);
one already open is read like the server's own. Up to 16 are held open, the least recently used let go first.
The page reaches the server by relative addresses (`public/net/endpoint.ts`), so a proxy may serve it under a path.

Start the server with `--no-chat` (or `CODESPACE_CHAT=0`) when a host runs its own agent; the page then hides
the chat and its Ingest buttons. Set `HOST=127.0.0.1` to keep it off the network.

### The tool list

`src/server/Tools.ts` (`MapTools`) is the one list of what an agent can do with the map. `GET /api/tools`
serves it as `{"version": 1, "repoQuery": {...}, "tools": [...]}` so a host such as Bartleby can register each as a tool of its
own that forwards the call (a GET sends the arguments as query values, a POST sends them as the JSON body with
`fixed` merged in), and the built-in chat's endpoint list is generated from it. **When you add or change an
endpoint an agent should use, add or change its entry in `MapTools` in the same change**; `tests/server/Tools.test.ts`
calls every listed tool through the real server.

### The route list

`src/server/Endpoints.ts` (`Endpoints`) lists every route the server answers, with a label for what a host that
frames the map may show a viewer: `read` (no file text), `file` (only the text of the files its `fileParams`
name), `agent` (file text the server picks itself, for a describing agent), `write`, or `local`. `GET /api/endpoints`
serves it as `{"version": 1, "endpoints": [...]}`. Bartleby reads it after every start and forwards only `read` and
`file` routes to its framed map, checking each named file against its own rules first, so **a new route works
inside Bartleby only once it is listed here, and a wrong label can show a file Bartleby would hide.** Add the
route here in the same change. `tests/server/Endpoints.test.ts` fails when the server answers a route the list
does not name, and when a `read` route, or a `file` route through an undeclared parameter, returns a file's text.

Writes (`POST /api/view`, `POST /api/repo`, `POST /api/flows`, `POST /api/ingest/next`, `POST`/`DELETE /api/architecture`) are accepted from
this machine through `localhost` only, unless the server was started with `--allow-writes`; a
refused write answers 403 with the reason.

## The built-in chat

`src/agent/` runs a [pi](https://github.com/earendil-works/pi) agent (`@earendil-works/pi-coding-agent`)
in the repository being mapped, with pi's basic tools, against any OpenAI-compatible endpoint. Its model
comes from `.env` beside `package.json` (git-ignored; see `.env.example`): `CODESPACE_MODEL_BASE_URL`,
`CODESPACE_MODEL`, and a key, given as `CODESPACE_MODEL_API_KEY` or read by name from another env file with
`CODESPACE_MODEL_KEY_FILE` and `CODESPACE_MODEL_KEY_NAME`. What the agent is told lives in
`src/agent/Instructions.ts`; its endpoint list is made from `MapTools`, so a new tool reaches it on its own.
**When the CLI or how the chat should use the map changes, change it there too**, as well as in the sections above. `/api/chat` takes `GET` for the chat and `POST` with `{"action": "send", "text"}`, `"stop"`,
`"new"`, `"describe"` (Ingest Codebase, which describes the files, refines the layers, then writes the
design), `"refine"` (Refine layers alone), or `{"action": "open", "id"}`; its progress reaches pages on this
machine as `chat` events on the view stream. Chats and pi's settings live in `~/.codespace/agent`.

## Layout worth knowing

- `src/cli/` — the commands an agent runs to describe a repository, `Options.ts` for reading their flags.
- `src/repo/` — the repository side: three subfolders, plus `JsonStore.ts` (repository-scoped JSON
  access) and `ShowLimits.ts` (the show limits). No HTTP in here.
  - `read/` — reading a repository and its parts: `Repo.ts` lists and reads files, `Graph.ts` the import
    edges, `Blocks.ts` a file's blocks on demand, `Snapshot.ts` the cached picture, and `LiftNotes.ts`
    (which moves JSDoc and step comments out of scripts into notes).
  - `describe/` — writing what the code is for: `Architecture.ts` the file itself; `Ingest.ts` and `Next.ts`
    the describe loop (`Next.ts` is the one `next`, shared by the CLI and the API); `Design.ts` the design
    pass; `Sync.ts`, `Install.ts`, and `Ledger.ts`; `Refine.ts` with `RefineGuide.ts`; and `DescribeGuide.ts`
    with `DesignGuide.ts`, the design instructions.
  - `report/` — answers about a repository: `Flows.ts` saved views and the tour, `Health.ts` the health report
    and the secret scan, `History.ts` the commit log, and `Neighbours.ts` the files around one file.
- `src/server/` — the HTTP server, the endpoints, the tool list (`Tools.ts`), the view stream,
  the write guard, the switchable workspace.
- `src/agent/` — the built-in chat: its pi agent, what that agent is told, and which model it uses; `Activity.ts` turns its tool calls and sentences (and a host's agent's, posted to `/api/activity`) into the activities the map draws.
- `public/` — the browser side: seven subfolders, plus the entry and its assets.
  - `core/` — the rules and state the server imports too: `state.ts`, `types.ts`, `symbols.ts`, `tags.ts` (the
    one tag vocabulary), `blocks.ts` (block kinds, colours, and the stacking rule), `filter.ts`, `rules.ts`, `declutter.ts`, `pointers.ts` (where an agent's pointer lands and how callouts lay out), `follow.ts` (the Follow reducer).
  - `render/` — the 3D city: `agent.ts` draws what an agent is doing (the lit trail, cursor, and caption), `city.ts` lays it out, with `boxes.ts`, `meshes.ts`, `edges.ts` (the wires),
    `floors.ts` and `slabs.ts` (the blocks), `labels.ts`, `route.ts`, `pads.ts`, `batch.ts`, `highlight.ts`. `pointers.ts` draws the agent's callouts and leader lines.
  - `codespace/` — the design view: `design.ts`, with `codespace.ts` (the layout), `codespacestyle.ts`, `projection.ts`, `circuit.ts`, `drill.ts`.
  - `panels/` — the screens: `panels.ts` (the Outliner and details), `diff.ts` (a file's change in the code panel), `insight.ts` (recent work, flows, history,
    health), `controls.ts`, `view.ts`, `mobile.ts` (the phone sheet), `topbar.ts`, `repo-switch.ts`.
  - `data/` — loading and holding answers: `repo.ts`, `ingest.ts`, and the shapes and limits the page and the
    server share (`activity.ts`, `flows.ts`, `health.ts`, `history.ts`, `neighbours.ts`, `neighbourhood.ts`, `shown.ts`).
  - `net/` — `endpoint.ts` builds every API address, and `viewcall.ts` makes the page's own view changes.
  - `chat/` — `chat.ts` the chat panel, and `chatwire.ts` its shape.
  - `main.ts` boots the page; `index.html` and `style.css` are the shell; `babylon.d.ts` types the Babylon global.
- `tests/` — one test file per piece, under `server/`, `repo/`, and `browser/`, with `support.ts` shared
  and the dependency-free browser helpers; run `npm test`.
- `docs/` — architecture file details, the review rubric, and deferred ideas.

<!-- codespace:start -->
## Codespace map

`.codespace/architecture.json` says what each file in this repository is for, and which layer
it sits on, and which subsystems bundle its folders; the Codespace map is drawn from it. Keep it true as you work: when you add, move, rename,
delete, or change what a file is for, update its entry in the same change. Explanations of what the code's
classes, functions, and steps are for go in that entry's `notes`, not in comments in the code. The format and
the rules are in `.codespace/README.md`.
<!-- codespace:end -->
