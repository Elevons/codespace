# Concepts as the primary view, drilled into in place

Mockups: `mockups/unified-concepts-campus.png`, `mockups/holographic-concepts-folders.png`.
Branch: `ide-3` (work in the current tree; do not commit — the lead reviews and commits).

## Goal

Concepts stop being a mode you zoom out to. When a repository has operations, the page opens on the
Concepts view. Choosing an operation **opens it in place** instead of leaving for the city
(today `openOperation` in `public/concepts.ts:1304` calls `setZoom(false)` and shows a plain set):

1. **Holographic projection.** The opened operation's footprint becomes a transparent box. Its side
   walls carry a vertical gradient: 100% opacity at the floor, fading to 0% a quarter of the way up.
   No roof, no top edge. The layer frames inside it are dashed outlines only.
2. **Step track.** The operation's steps run left to right (1, 2, 3, …) along the front of the box,
   each with a numbered disc on the floor. Each step's files lift out of the column to their layer
   height above that step's slot.
3. **Folder zones.** The projection floor is split along the depth axis into one strip per folder the
   operation's files live in, tinted with `folderColor` (`public/rules.ts:27`), labelled with the folder
   path. A file sits at (its step's x, its folder strip's z, its layer's y). A file in several steps
   sits at its first step; later steps draw a thin strand back to it.
4. **Block slabs.** Choosing a lifted file opens its block stack with the existing floors code
   (`public/floors.ts`, via `selectFile`), without leaving the opened operation.
5. **Groups.** Operations may declare an optional `group` (plain name, e.g. "Live map"). At rest, operations
   in one group sit together on a shared low tray with the group's name; ungrouped operations behave as now.
6. Back out: Escape, or clicking empty space, closes the opened operation and returns to the Concepts
   view. The City stays reachable from the existing Concepts button (it toggles off the view).

Not in scope: shared "manager" hubs, a Folders lens, the lens bar, the data bus restyle.

## Work split (two agents, disjoint files)

### Agent A — data, pure layout, tests, docs

Owns: `src/repo/Architecture.ts`, `src/repo/ConceptsGuide.ts`, `public/types.ts`, new `public/drill.ts`,
`public/rules.ts` (only if needed), `tests/Architecture.test.ts`, new `tests/Drill.test.ts`, `docs/architecture.md`,
`AGENTS.md`, `src/agent/Instructions.ts` (only if it describes the concepts schema).

1. Operation `group`: optional string, trimmed, at most 120 characters. Read it in `ReadConcepts`
   (beside `summary`), accept and validate it in `ConceptShapeProblems`/`ApplyConcepts` (merge like `summary`;
   `null` removes it), keep it in `Serialize`. Add it to the `operations` type in `public/types.ts:184`
   as `group?: string`. Mention it in `ConceptsGuide.ts` and the concepts paragraph of `AGENTS.md` and
   `docs/architecture.md` in one sentence each. Tests in `tests/Architecture.test.ts`: read, apply, remove, too long.
2. New pure module `public/drill.ts` (no Babylon, no DOM, importable by `node --test` like `rules.ts`).
   Export exactly:

   ```ts
   export interface IDrillInput {
     steps: readonly { text: string; files: readonly string[] }[];
     files: readonly string[];            // the operation's files; files in no step go in a final "other" slot
     layerY: (path: string) => number;    // resting height for a file
     folderOf: (path: string) => string;  // from rules.ts
     center: { x: number; z: number };
     slotWidth?: number;                  // default 2.2
     stripDepth?: number;                 // default 1.6
   }
   export interface IDrillLayout {
     slots: { index: number; label: string; x: number; files: string[] }[];   // label "1","2",…, or "·" for other
     strips: { folder: string; z: number; depth: number }[];                   // ordered by first appearance
     home: Map<string, { x: number; y: number; z: number }>;                  // each file once, at its first slot
     returns: { path: string; slot: number }[];                               // later steps that revisit a file
     bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
   }
   export function drillLayout(input: IDrillInput): IDrillLayout;
   export function groupOperations(ops: Record<string, { group?: string }>): { group: string | null; names: string[] }[];
   ```

   Files sharing one (slot, strip) cell stack side by side along x within the slot, never overlapping
   (spacing ≥ 0.5). `groupOperations` keeps declaration order; ungrouped operations each form their own
   `group: null` entry. Tests in `tests/Drill.test.ts`: empty steps, a file in two steps, two folders,
   crowded cell, bounds cover every home, grouping order.
3. Add `public/drill.ts` and `tests/Drill.test.ts` to `.codespace/architecture.json` with
   `node --experimental-transform-types src/cli/Cli.ts apply --file <batch.json> --repo .` (system `browser`,
   layer `rules`-equivalent: use whatever layer `public/rules.ts` has; tests on `tests`). Name the new
   declarations in `notes`, no JSDoc in the code.
4. Run `npm run typecheck` and `npm test`; report real results.

### Agent B — rendering and interaction

Owns: `public/concepts.ts`, new `public/projection.ts`, `public/style.css`, `public/index.html`,
`public/main.ts` (only for default-view startup). Imports `drillLayout`/`groupOperations` from
`./drill.js`, which Agent A is writing at the same time with the signatures above; if it is not there
yet, code against those signatures and re-run the typecheck at the end.

1. **Default view**: once the architecture has loaded and has at least one operation, turn the concept
   view on (call the existing `setZoom(true)` path once per page load and per repository switch; never
   force it back on after the user turns it off in that session).
2. **`public/projection.ts`**: `buildProjection(scene, box: {minX,maxX,minZ,maxZ,height}, color)` returns
   a disposable handle. Walls: four open quads (no top), with a `DynamicTexture` or vertex-colour alpha
   gradient, alpha 1 at y=0 → 0 at 25% of `height`, emissive in the operation's colour, excluded from glow,
   not pickable, `backFaceCulling = false`. Floor: a faint ground plus one tinted strip per folder
   (`strips`) and a numbered disc per slot. Dashed layer frames at each layer's height using the existing
   `dashPolyline`-style line systems (move the helper into `projection.ts` if needed). Folder and slot
   labels as HTML in the existing `#concept-labels` overlay.
3. **Open in place**: replace `openOperation` so it keeps the concept view on and sets an `opened` state.
   While opened, `conceptTargets` sends that operation's files to `drillLayout(...).home` (with full-size
   boxes, not dots — restore `sizes.get(rec).rest`), keeps every other operation's dots where they are but
   dims them, frames the camera on the projection bounds, and draws `returns` as thin strands. The
   process sheet (`renderOperation`) stays open; its step rows highlight the matching slot on hover.
4. Choosing a lifted file calls `selectFile` so `floors.ts` opens its block stack; it must not close the
   opened operation (check `conceptTap` and `setZoom` paths).
5. Escape / empty click: first closes an open file, then the opened operation, then the active choice.
6. **Groups at rest**: use `groupOperations` to keep a group's columns adjacent (pass the order into
   `conceptSpineLayout` input or re-sort `plan.operations`) and draw one low rounded tray with the group's
   name under them. With no groups declared, the view must look exactly as it does today.
7. Add `public/projection.ts` to `.codespace/architecture.json` with the CLI `apply` (system `browser`,
   layer the same as `public/floors.ts`), notes by name, no JSDoc. Update `public/concepts.ts`'s entry if
   its summary no longer fits.
8. Run `npm run build`, `npm run typecheck`, `npm test`; report real results. If you can, start the server
   (`npm start -- --repo .`) and confirm the page loads without console errors.

## Done when

- `npm run typecheck` and `npm test` pass.
- On this repository the page opens on Concepts; clicking "Show on the map" opens a gradient projection with
  numbered steps, folder strips for `src/repo/`, `src/server/`, `public/`, and lifted files; clicking a file
  shows its block slabs; Escape walks back out.
