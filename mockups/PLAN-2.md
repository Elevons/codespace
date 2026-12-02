# Holographic projection, phase 2: slabs, drill path, hubs, Folders lens

Builds on `mockups/PLAN.md`, whose work is in the tree uncommitted on `ide-3`. Do not commit; the lead reviews.
Mockup: `mockups/holographic-concepts-folders.png`.

## Already done (phase 1, verify only)

- 25% skirt: `wallsMesh` in `public/projection.ts` (vertex alpha 1 → 0 at `FadeShare = 0.25`, no roof).
- Step track, folder strips, dashed layer frames, return strands: `buildProjection` + `drillLayout` (`public/drill.ts`).
- Open in place, Escape walks back (`openOperation`, `stepBack` in `public/concepts.ts`).
- Operation `group` in the schema and `groupOperations` / `keepGroups` trays at rest.

## Gaps against the brief

1. **No groups are declared.** `.codespace/architecture.json` has 11 operations and none has a `group`, so no
   INGESTION / LIVE MAP / ASSISTANT trays appear on this repository.
2. **Rim colour.** The skirt is tinted with the operation's colour; the brief says cyan for every projection.
3. **Slabs only after a click.** Lifted files are plain boxes; their blocks appear only when one file is chosen
   (`floors.ts` builds a stack for `S.selectedFile` alone). The brief wants every lifted file pre-split into slabs.
4. **No drill path.** Nothing shows `CODESPACE / LIVE MAP / SHOW ON THE MAP`, and a tray cannot be opened.
5. **Hubs and the Folders lens** were out of scope in phase 1 and have no data or code.

## Problem to settle before step 5 (hubs)

"Folder used by many operations" cannot be the hub rule: `src/server/` is in 10 of 11 operations and
`src/repo/` in 9, so a folder rule makes nearly the whole repo a hub. Decide hubs **per file**, and let a data
entry mark its holder:

- Derived default: a file named in ≥ 50% of operations' steps (and ≥ 3 operations) is a hub file.
- Override: a data entry may set `hub: true`; its `files` become one hub. That's the "sensor manager" case,
  and it needs a schema field (same path as `group`: read, validate, apply, serialize, test).

Recommend shipping the derived rule first and adding `hub` only if the derived set looks wrong on this repo.

## Steps

### 1. Declare the groups (data only)
Apply via `src/cli/Cli.ts apply`:
- Ingestion: Read a repository, Describe files, Refine layers, Describe concepts
- Live map: Show on the map, Draw the map, Open a repository, Keep flows, Explain a file
- Assistant: Chat, Report on the codebase

Check the names against the mockup with the lead before applying; this is a judgement call, not a derived fact.

### 2. Cyan skirt
`public/projection.ts`: `buildProjection` takes a `rim` colour separate from the operation colour; walls and
the base edge use rim cyan (`#3fe0ff`-ish, emissive, alpha 1 at y=0). Discs and strands keep the operation
colour. Add a bright base outline (line system at y=0.01) so the "emitter band" reads at a distance.

### 3. Slab previews on lifted files
- **Server**: add `GET /api/blocks/outline?paths=a,b,c` → `{path: [{kind, start, end}]}` (no summaries, no model
  call), built on `src/repo/Blocks.ts`. Cap at 64 paths. Add it to `MapTools` in `src/server/Tools.ts` in the
  same change; `tests/Tools.test.ts` exercises it.
- **Pure rule**: `previewSlabs(blocks, height, maxSlabs = 6)` in `public/blocks.ts`, reusing `stackLayout`, merging
  the smallest neighbours down to `maxSlabs`, with a fixed gap so the slabs read as separated. Tests in
  `tests/Blocks.test.ts` (or the existing blocks test): merge count, gaps, order kept.
- **Render**: new `public/slabs.ts` draws thin instanced slabs for every file in `drill.home` (one thin instance
  buffer per projection, coloured by `blockColor`), and hides each file's own box. Disposed with the projection.
  When a file is chosen, `floors.ts` takes over that file as now and its preview hides.
- Fetch once per opened operation; fall back to the plain box if the request fails.

### 4. One drill gesture, one path
- State in `concepts.ts`: `path: { group: string | null; operation: string | null }`, replacing the bare `opened`.
  Levels: campus → group → operation → file (the file level is the existing `S.selectedFile`).
- **Open a tray**: clicking a tray's name or rim frames the camera on that group's columns and dims the others;
  clicking one of its operations opens the projection as now. An ungrouped operation skips the group level.
- **Breadcrumb**: `#concept-crumbs` strip at the top of the canvas, `CODESPACE / <GROUP> / <OPERATION> / <file>`,
  each crumb steps back to its level. Reuse the `.crumbs` styles from `panels.ts`.
- `stepBack` walks the same path one level at a time; Escape and empty click both call it.
- Pure helper in `drill.ts`: `drillCrumbs(path, ops)` → labels and the level each pops to. Tests in `tests/Drill.test.ts`.

### 5. Shared hubs
- Pure: `hubFiles(ops, threshold)` in `drill.ts` → files and the operations that use each. Tests.
- At rest: hub files leave the operation columns and sit as one low foundation block beside the data spine
  (`conceptSpineLayout` in `public/rules.ts` takes a `hubs` input; columns no longer repeat them). Each column
  gets a thin wire down to the hub.
- Opened: inside a projection a hub file still lifts at its step, with a small hub badge.
- Clicking the hub opens the same projection with `drillLayout`, slots = the operations that use it (not steps),
  strips = its folders, and lights those operations' columns.
- Watch the layout: with the derived rule, check on this repo how many files become hubs; if columns go
  nearly empty, raise the threshold.

### 6. Folders lens
- **Lens bar**: a bottom bar with `Concepts | Folders` (phone: a segmented control in the sheet head). It replaces
  nothing yet; the City stays on the existing Concepts button.
- Pure: `folderLensLayout(ops, files, folderOf)` in `drill.ts`: one zone per top two folder levels, each zone
  listing the operations that touch it; flags operations spread across more than N zones (N = 3) as "scattered".
- Render: the floor zones become the primary layout; each operation is drawn as a thin bar spanning the
  zones it touches (scattered ones in warning amber). Clicking a zone opens the projection with
  `drillLayout`, where slots = the operations in it and strips = its subfolders.
- Choosing an operation from this lens opens the same step projection, so both lenses end in one view.

### 7. Docs and architecture file
- New files (`public/slabs.ts`, any new tests) and changed summaries go through `Cli.ts apply`, notes by name, no JSDoc.
- `AGENTS.md` concepts paragraph and `docs/architecture.md`: one sentence each for trays, the drill path,
  hubs, and the lens bar. `src/agent/Instructions.ts` only if the chat should mention the lens.
- `docs/GLOSSARY.md`: projection, slab preview, hub, lens.

## Work split

- **A (data, pure, server)**: steps 1, 3-server, the pure parts of 3/4/5/6 in `drill.ts`/`blocks.ts`/`rules.ts`,
  `Tools.ts`, tests, docs.
- **B (render)**: steps 2, 3-render, and the render parts of 4/5/6 in `concepts.ts`, `projection.ts`,
  `slabs.ts`, `style.css`, `index.html`. B codes against A's signatures, written first in this file:

```ts
export function previewSlabs(blocks: readonly BlockInfo[], height: number, maxSlabs?: number): { y: number; h: number; kind: BlockKind }[];
export function drillCrumbs(path: { group: string | null; operation: string | null; file: string | null }, ops: Record<string, { group?: string }>): { label: string; pop: "campus" | "group" | "operation" }[];
export function hubFiles(ops: Record<string, { steps?: readonly { files: readonly string[] }[] }>, share?: number, min?: number): Map<string, string[]>;
export function folderLensLayout(ops: Record<string, { steps?: readonly { files: readonly string[] }[] }>, folderOf: (path: string) => string, scatter?: number): { zones: { folder: string; operations: string[] }[]; scattered: string[] };
```

Order: 1–3 first (small, visible). 4 next. 5 and 6 are separate passes. Ship each pass only when `npm run typecheck`
and `npm test` pass.

## Done when

- This repo opens on three named trays; the breadcrumb reads `CODESPACE / LIVE MAP / SHOW ON THE MAP` after two clicks.
- The opened projection has a cyan skirt fading out by 25% height, and every lifted file shows separated slabs.
- Escape walks file → operation → group → campus.
- Hub files sit once at the foundation; clicking one lights every operation that uses it.
- The Folders lens shows `src/repo/`, `src/server/`, `public/` zones and flags scattered operations; a zone opens the projection.
- `npm run typecheck` and `npm test` pass; the page loads without console errors.
