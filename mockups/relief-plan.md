# Relief ground for the concept city: implementation plan

## Goal

Draw the concept city as the relief maps in
`/home/jordan/.gemini/antigravity-cli/brain/a4176cc2-8bf3-4d50-92b8-84a425b1c54e/ie-relief-*.png`
show it, as an option you can switch on and off. Look at those four images before starting. When it's done:

- **The ground is solid.** It's a dark matte terrain whose hills come from the concepts. A concept with many lines
  of code makes a bigger hill, and related concepts sit near each other so they merge into one hill.
- **The explanation floats.** Each concept is a hollow ring floating above its hill on a thin stem down to the
  ground, instead of a solid cube.
- **Contour lines show height.** They run cool slate-cyan low down and warm amber near the peaks. There's no
  wireframe grid.
- **Systems are named regions.** Each system's name is written large on the ground at its hill.
- **A lens bar changes the colour, not the shape.** The terrain shape stays put; the bar picks what colours the
  contours and the glow:
  - **Density:** lines of code (the default).
  - **Churn:** recent change, from `changeWeight`.
  - **Mismatch:** concepts whose files changed since they were written (the drift `/api/verify` already reports).

Everything that exists today keeps working: opening a concept into its drawer, double-click, file import wires,
verify overlays, and the phone layout. With relief off, the map looks exactly as it does now.

## Where things are

- `public/conceptcity.ts` places and draws the concept cubes in the City view:
  - `layoutGrid` / `grid` decide where each cube stands.
  - `placeConceptCity` / `repaintConceptCity` build the meshes and repaint them.
  - `pickConceptCube` / `hoverConcept` handle picking and hover.
  - `conceptVerifyState` works out drift.
  - `cubeHeight` and `topOf` give where a cube's top is.
- `public/labels.ts` places the HTML labels each frame, with collision culling (`updateLabels`).
- `public/state.ts` holds shared state:
  - `S`, with `S.CONCEPTS`, `S.colorBy`, and `S.FILE_LINES`
  - `linesOf(path)` and `changeWeight(path)`
- `public/controls.ts` holds the View menu and the `localStorage`-saved settings. Copy how an existing toggle is
  kept.
- `public/rules.ts`, `public/filter.ts`, and `public/symbols.ts` are pure modules without Babylon. They are tested
  from `tests/Rules.test.ts`, `tests/Filter.test.ts`, and `tests/Symbols.test.ts`. Follow that pattern for the
  new pure module.
- `public/babylon.d.ts` lists the Babylon calls that are available. Use only those: `MeshBuilder.CreateRibbon`,
  `CreateLineSystem`, `CreateTorus` or a ring line, and so on.

## Steps

### 1. A pure module: `public/relief.ts`

No Babylon or DOM imports. It contains:

- **`ReliefLayout(concepts, links, seed)`** — a deterministic force layout on the plane, in a fixed number of
  iterations with no randomness:
  - It starts from `seed`, the current grid spots, so the first picture resembles today's.
  - Attraction comes from shared files and from data links (one concept writes what another reads).
  - Repulsion keeps cubes from overlapping.
  - A weak pull keeps each system's concepts together.
  - It returns `{x, z}` per concept.
- **`ReliefField(points, bounds, cells)`** — a height grid summed from Gaussians. Each point is `{x, z, weight}`,
  where the weight is the square root of the concept's total lines. The result is normalised to 0..1.
- **`ReliefContours(field, levels)`** — marching squares that returns line segments per level.
- Tests in **`tests/Relief.test.ts`**:
  - the layout is deterministic, and related concepts end up closer than unrelated ones
  - the field peaks at a point
  - the contours of a single bump are closed rings

### 2. Drawing the ground in `public/conceptcity.ts`

Or put it in a new `public/terrain.ts` if `conceptcity.ts` would grow too much.

- **When relief is on:**
  - Place the concepts from `ReliefLayout`.
  - Build one ribbon mesh for the terrain: dark matte, around `#121923`, unlit-looking, not glossy.
  - Build one line system for the contours, coloured by level from cyan to amber.
  - Stand each concept as a hollow ring on a stem at the height of the terrain under it, plus a little.
  - Keep an invisible pick box at each ring, so `pickConceptCube`, hover, and double-click work unchanged.
  - Point `topOf` and `conceptCubeCenter` at the ring, so labels, arcs, and wires attach to it.
- **Lenses:**
  - Density colours the contours by height.
  - Churn adds a warm glow, as a separate tinted field or the vertex colours of the terrain, where `changeWeight` is
    high.
  - Mismatch lights the hills of concepts that `conceptVerifyState` reports as drifted in red-amber and calms the
    rest.
  - The terrain shape never changes between lenses.
- **Opening a concept** works as now: its drawer is pulled out in front, and the other rings fade.
- **Keep it cheap:** a grid of about 64×64, and rebuild only when the concepts or the layout change, not every
  frame.

### 3. Labels

- Each concept name is a small caps label just above its ring. Use the existing label pipeline.
- System names are large, quiet labels on the ground at each system's centre. They have a low priority, so they
  give way to concept names.
- On a phone (`body.phone`), check that the names don't vanish more than they do today. If they do, prefer
  shortening over hiding.

### 4. The setting and the lens bar

- In the View menu, add a **Relief ground** switch, saved in `localStorage` the same way the other settings are.
  It's off by default.
- While relief is on, show a small lens bar at the bottom centre of the map: **Density · Churn · Mismatch**. On a
  phone it sits above the tab bar and stays compact.

### 5. Keep the descriptions true

This follows `AGENTS.md`:

- Add `.codespace/architecture.json` entries for every new file (summary, system, layer, tags) and update the
  entries of the files you changed. Use `node --experimental-transform-types src/cli/Cli.ts apply --file … --repo .`.
- Update `docs/architecture.md`, and `AGENTS.md` where it describes the concept city, with a few sentences on the
  relief option.
- No JSDoc or step comments in the code. Put explanations in notes, and keep code comments to a short *why*.

### 6. Check it

- Run `npm run build`, `npm run typecheck`, and `npm test`; all must pass.
- Start a server on a spare port so the one on 5190 is left alone:
  `node --experimental-transform-types src/server/Server.ts --repo . --port 5199`, or the `npm start` equivalent.
- Take headless Chrome screenshots at a desktop size (1600×1000) and a phone size (412×915, with the page's phone
  mode) with relief on in each lens, and once with relief off to confirm nothing changed. Save them as
  `mockups/relief-*.png`.
- Stop the spare server when done.

## Out of scope for this pass

- Ad hoc sketches drawn by the agent.
- A separate Disk view.
- Tap-to-select links.
- The step rail for open concepts.
- Replacing the file city.

Do not commit; leave the changes in the working tree.
