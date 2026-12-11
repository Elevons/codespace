# Glossary

The words the map uses for one file and the parts inside it. Use these words in the
interface, in the code, and in a description of the map; they name one thing each.

## The file in the city

- **file box** — the standing box that stands for one file on the map. It is a cube, and it is
  the only thing a file is drawn as until it is chosen.
- **folder tile** — the flat, nested plate that holds a folder's file boxes and subfolders.
- **layer plane** — the translucent plane that gathers the files of one layer.

## The parts of a file

- **block** — one part of a file, in reading order: a run of imports, a run of constants, a run of
  types, one function, or one class. A block is what the server returns and what the rail lists.
- **section** — a block that would sit inside a bigger one, indented in the rail. Codespace keeps
  every function and class whole, so a file is not cut into sections today.
- **block kind** — what a block is, which sets its colour: `import`, `constant`, `type`,
  `function`, `class`, or `declaration`.
- **block summary** — one plain sentence about what a block is for. It has one of three sources:
  - **architecture note** — the declaration's note in `.codespace/architecture.json`, used first;
  - **comment summary** — the block's own leading comment, used as it is;
  - **shape summary** — the plain fallback, such as `Refine: a function of 125 lines`, shown in
    italics. An agent replaces it by writing a note for the block through `apply`.
- **block reference** — another block of the same file that a block's text mentions. The rail
  shows these as `uses …`. No line is drawn for them.
- **block wire** — an import wire the block's text names, such as a module whose symbol it uses.
  Choosing the block keeps its own wires bright and starting from its floor, and dims the rest.

## The chosen file

- **open file** — a chosen file whose box has become its blocks. Prefer "open" to "expanded",
  "drilled into", or "zoomed into".
- **floor** — the slab that draws one block of an open file. Its thickness is the block's share of
  the file's height, which grows with the square root of the block's line span.
- **projection** — the holographic box an operation or a folder zone opens into in the design
  view: cyan walls fading out by a quarter of their height, folder strips, numbered slots, dashed layer
  frames, and its files lifted to their places.
- **slab preview** — the few thin separated slabs a lifted file shows before it is chosen, its blocks
  merged down to a handful; choosing the file replaces them with its block stack.
- **lens** — which layout the design view uses: `Design` (the campus of operations on subsystem trays),
  `Folders` (one zone per top-two-level folder, each operation a bar across its zones), or `Churn`
  (the campus tinted by recent commit activity).
- **block stack** — every floor of an open file, standing on the file box's footprint and reaching
  1.5× its height, so small blocks stay readable. Opening shrinks the file box to the lowest block,
  which it becomes, then grows the rest of the blocks upward from its top. Closing returns the box.
- **block rail** — the info panel's list of an open file's blocks: one row per block, with its
  kind, name, line range, summary, and references.
- **file strip** — the line-accurate vertical map of the file beside the block rail, one mark per
  block, coloured by kind. It is a SeeSoft-style strip, not a minimap of the code.

## Actions

- **choose** — select a file or folder, which opens the info panel and, for a file, its block
  rail. A block is chosen the same way: by its rail row or its floor, which both open its lines.
- **selection** — the files chosen together. Shift-click a file row or a file box to add it or take
  it out; the file chosen first stays the one whose block rail is open, and the rest are listed
  under it. Every selected file's import traces are drawn.
- **open a block** — show one block's lines in the code panel, numbered as they are in the file.
- **view actions** — `show`, `isolate`, `select`, `focus`, `clear`, `open`, `lens`, and `filter`,
  which a tool or panel sends through `/api/view`.

## The groups the code is in

- **subsystem** — a named bundle of folders, each folder in one subsystem; a file belongs to the
  subsystem whose folder is the longest prefix of its path. It is drawn as a tray on the design campus.
- **system** — a named group of subsystems, each subsystem in one system. It gathers the subsystems
  into a larger part of the whole, and is drawn as a larger plate under their trays. Optional: a
  repository may declare subsystems without any systems.

## Looking from above

- **insights** — the panel beside the map with five tabs: Changes, Flows, History, Health, and Agents.
- **recent work** — the files that differ from the last commit, with how many lines changed.
- **flow** — a saved view of the map: a name, a title, a note, and files in order with a note each,
  kept at `.codespace/flows.json` in the repository it describes. Showing a flow is a `show` like
  any other, so every open page follows it, and a file may appear more than once.
- **start-here tour** — a flow drafted from the architecture file: the files tagged `entry` first,
  then their imports, one step per file, with each step's note taken from that file's summary.
- **health check** — a checklist about the shape of the codebase, not its behaviour: its size, the
  imports that go up the layers, the largest files, the files still undescribed, and values that
  look like keys. It points; it decides nothing.
- **neighbourhood** — one file with the files it imports and the files that import it, by one or
  two steps. It is what the file panel's Neighbourhood button isolates.

## Words to avoid

- "symbol" for a block: a symbol is one declared name, and blocks group several.
- "strand" or "wire" for a block reference: references are text in the rail and draw no line.
- "sub-block" or "chunk": use **block** for every part of a file; nothing is cut into smaller
  parts.
