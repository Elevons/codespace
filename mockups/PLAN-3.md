# Phase 3: one campus, drawn like the mockup

Target image: `mockups/holographic-concepts-folders.png`. Work on `ide-3` in the current tree. Do not commit; the
lead reviews and commits. Follow `AGENTS.md` (no JSDoc or step comments; notes go in `.codespace/architecture.json`
via `src/cli/Cli.ts apply`; update `MapTools` if an endpoint changes; keep `AGENTS.md`/`docs/architecture.md` true).

## Why phases 1–2 did not look like the image

They added behaviour after a click (projection, slabs, crumbs, hubs, Folders lens) but kept the old resting
scene: translucent cylinders, files as floating dots, full-width layer planes, a central data spine, a high
perspective camera, and a separate City mode behind a `City | Concepts` toggle. This phase replaces the resting
scene and removes the mode switch.

## The target, element by element

1. **One scene, no mode switch.** When the repository has operations, the page is the campus. The `City |
   Concepts` toggle (`#concept-zoom`) and the Space shortcut are gone. The old city (folder treemap, files on
   their terraces) is the **Folders** lens. A repository with no operations still shows the city, with a one-line
   hint that describing concepts turns it into a campus.
2. **Group trays.** Each `group` is a flat dark plate (`#0d1726`-ish, alpha ~0.85) with a thin bright edge, laid
   on a diamond-oriented grid, its name in spaced capitals along the tray's front-left edge (`INGESTION`,
   `LIVE MAP`, `ASSISTANT`, `UPKEEP`), tinted per group (cyan, blue, violet, grey). Ungrouped operations share
   one unnamed tray.
3. **Operations are solid buildings.** One opaque box per operation: dark slate faces (`#1b2533` sides,
   `#243142` roof), a bright thin outline on every edge (edges rendering or a line system), height from the
   operation's file count (clamped 1.6–3.2), footprint about 2.6 × 2.6. The name is drawn **on the roof** in
   capitals, two lines max, as an HTML label pinned to the roof centre. **Files are not drawn at rest.**
4. **No layer planes at rest.** The full-width layer planes and their stacked edge rims are hidden while the
   campus is shown. Layers appear only in the left gauge and, inside an open projection, as dashed frames with
   small coloured labels (`PANELS`, `RENDER`, `API`) at the projection's back-left corner.
5. **Data bus along the front.** The data entries are hexagons in one straight row along the front edge of the
   campus, joined by a thin dim gold line, each named below in small gold capitals. At rest they are dim
   (alpha ~0.35). Touched by the hovered or opened operation they light up with a glow.
6. **Read/write arcs only for the focus.** No permanent wiring. For the hovered or opened operation: a **dashed**
   gold arc from each data it reads up to a small gold `READS` port on that building or projection, and a
   **solid** gold arc from a `WRITES` port down to each data it writes. Arcs are tall quadratic curves.
7. **Opening an operation.** Its box sinks away and the projection takes its place, pushing its tray mates
   aside (the campus layout is recomputed with that operation's footprint enlarged to the projection size, and
   boxes glide). Inside: cyan floor, 25% skirt (already in `projection.ts`), folder strips labelled
   along the floor (`src/repo/`, `src/server/`, `public/`), numbered step tiles along the front edge (dark tiles,
   cyan when their step is chosen), files lifted to their layer height as stacked slabs (already in `slabs.ts`)
   with a mono name tag, a thin vertical drop line from each file to a small diamond on the floor. Other groups'
   buildings dim to ~40%.
8. **Changed files.** A file changed since `HEAD` (`/api/changes`) is drawn amber with a `CHANGED` tag. A
   building with changed files gets an amber edge and a small `n chg` badge on its front face.
9. **Camera.** A fixed isometric-like view: alpha `-π/4 - π/2` (looking from the front-right), beta ≈ 0.95 rad,
   fov ≈ 0.42 (long lens, so it reads near-orthographic). Spin is off on the campus. Orbiting still works; Reset
   (`R`) returns to this angle.
10. **Ground.** Dark navy floor with a faint square grid (lines ~6% alpha) under the whole campus.
11. **Top bar.** A 44 px bar across the top: a hamburger at the left that shows/hides the left dock, then the
    breadcrumb `CODESPACE / LIVE MAP / SHOW ON THE MAP` (spaced capitals; the group crumb cyan; each crumb pops
    back), and at the right `Insights`, `Chat`, and a green-dot `Live` button. The left dock starts hidden on the
    campus.
12. **Right panel, operation sheet.** Tabs `Concepts | Outliner` with an underline on the active tab. Then:
    a back arrow and the operation name in spaced capitals; a subline `LIVE MAP · 10 files · 3 folder zones`;
    `READS <data>` / `WRITES <data>` gold outlined chips; a `ZONES` box with one dot-chip per folder; one card
    per step: `N. text` on the left, its folder(s) in small mono on the right (`src/server/`, or `repo + server`
    when several); the chosen step's card is cyan-outlined and lists its files as pill buttons, each joined to its
    file on the map by a cyan leader line; a step with a changed file shows an amber dot. Footer, small grey:
    `Scroll slabs to inspect blocks` left, `Esc back to campus` right.
13. **Lens bar.** Bottom centre: `Concepts | Folders | Churn | Stress | Flow`. Concepts is the campus. Folders
    is the city. Churn tints each building by commits touching its files (`/api/history`, last 400). Stress tints
    each building by layer breaks among its files (`/api/health`). Flow draws every operation's read/write arcs
    at once, dim.

## Work split (three Sonnet agents, disjoint files, run together)

### Agent L: campus layout (pure)

Owns: new `public/campus.ts`, new `tests/Campus.test.ts`, their `architecture.json` entries.
No Babylon, no DOM. Export exactly:

```ts
export interface ICampusInput {
  operations: readonly { name: string; group: string | null; files: number }[];  // declaration order
  data: readonly string[];
  open?: { name: string; width: number; depth: number } | null;   // projection footprint replacing a box
  box?: number;      // default 2.6, building footprint side
  gap?: number;      // default 0.9, between buildings in a tray
  trayPad?: number;  // default 0.8
  trayGap?: number;  // default 2.4, between trays
}
export interface ICampusLayout {
  trays: { group: string | null; x: number; z: number; width: number; depth: number }[];
  buildings: Map<string, { x: number; z: number; width: number; depth: number; height: number }>;
  bus: { name: string; x: number; z: number }[];           // one row along the front (lowest z)
  busLine: { x0: number; x1: number; z: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}
export function campusLayout(input: ICampusInput): ICampusLayout;
```

Rules: each tray packs its buildings in a near-square grid (columns = ceil(sqrt(n))), the open operation's cell
takes its given width/depth and its row/column grow to fit (no overlaps). Trays pack in a near-square grid in
first-appearance order, centred on (0,0). Height = clamp(1.6 + files × 0.08, 1.6, 3.2). The bus sits
`trayGap` in front of the front-most tray, spaced evenly across the campus width (min spacing 2.4).
Tests: no overlaps between buildings or trays (with and without `open`), every building inside its tray, the bus
in front of everything, ungrouped operations share one `group: null` tray, deterministic output.

### Agent S: the scene and its wiring

Owns: `public/concepts.ts`, `public/projection.ts`, `public/slabs.ts`, `public/controls.ts`, `public/meshes.ts`,
`public/edges.ts`, `public/state.ts`, `public/main.ts`, `public/highlight.ts`. Imports `campusLayout` from
`./campus.js` (Agent L writes it now with the signature above; code against it, re-run the typecheck at the end).

Items 1–10 and 13 above, plus:
- Keep `S.conceptZoom` as the internal flag meaning "the campus is drawn" so its existing readers keep working;
  only the toggle UI goes. `setLens("folders")` turns it off (city), any other lens turns it on.
- Replace the spine/bank layout (`conceptSpineLayout` use, pills, spine deck, risers, dots) with `campusLayout`.
  Delete the code that no longer runs; do not leave both.
- File boxes at rest: hidden (not dots). Inside an open projection: shown at `drillLayout` homes as slabs.
- `?concept=<operation name>` on the page URL opens that operation once on load (for screenshots and links).
- The operation sheet renders the DOM below; Agent C styles it. Use exactly these classes:
  ```
  .op-sheet > .op-head (button.op-back, h2.op-title) , .op-sub , .op-io (span.io-chip.reads|.writes > b + text)
           , .op-zones (span.zones-label, span.zone-chip > i.dot[style=--c] + text)
           , ol.op-steps > li.op-step[.on][.changed] (span.n, span.text, span.where, div.step-files > button.file-pill)
           , .op-foot (span, span)
  ```
  Breadcrumbs render into `#crumbs` (Agent C adds it to the top bar) as `a.crumb`, `a.crumb.group`, `a.crumb.here`,
  `span.crumb-sep`; fall back to the current floating element if `#crumbs` is missing.
  The lens bar renders into `#lens-bar` as `button.lens-btn[aria-pressed]`.
- Remove the Space shortcut in `controls.ts`; `R` resets to the campus angle while the campus is shown.
- Update `AGENTS.md` (the concepts paragraph) and `docs/architecture.md` to describe the campus as the page, the
  lenses, and that the City toggle is gone. Update `architecture.json` notes for every function you add or remove.

### Agent C: page chrome

Owns: `public/index.html`, `public/style.css`, new `public/topbar.ts`, `public/panels.ts` only where it builds the
left dock buttons. Items 11, 12 (styling), and the lens bar's look.
- Remove `#concept-zoom` from `index.html`. Add the top bar with `#menu-btn`, `#crumbs`, and move the existing
  `#insight` opener, `#chat-btn`, and `#live` buttons into it (keep their ids so their handlers still bind).
  `topbar.ts` wires the hamburger to toggle `body.dock-left-open`; the left dock is hidden without it.
- Add `<div id="lens-bar"></div>` at bottom centre.
- Style the sheet classes above to match the image: dark panel `#0b1220`, 1px `#1f2a3a` borders, 10 px radius,
  spaced-capital headings, gold chips (`#e3b341`), cyan selected card (`#3fe0ff` outline, faint cyan fill), mono
  `where` text, pill buttons with a cyan dot.
- Page background `#070b14`. Keep the phone layout working: on a phone the top bar keeps the hamburger and the
  crumbs (truncated from the left), and the sheet stays the folded bar.
- Add `public/topbar.ts` to `architecture.json`.

## Checking the look (everyone, at the end)

```sh
npm run build && PORT=5199 HOST=127.0.0.1 npm start -- --repo . --no-chat &
google-chrome --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --window-size=1600,900 \
  --virtual-time-budget=15000 --screenshot=/tmp/rest.png http://localhost:5199/
google-chrome ... --screenshot=/tmp/open.png "http://localhost:5199/?concept=Show%20on%20the%20map"
```

Read both PNGs and compare with the mockup; fix what is far off before reporting. Stop the server after.
Run `npm run typecheck` and `npm test`; report the real results.
