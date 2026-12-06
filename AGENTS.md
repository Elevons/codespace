# Working in this repository

Codespace maps a codebase in 3D: a Node server reads one repository, serves a Babylon page, and runs a built-in pi chat agent, while a CLI lets agents describe and design repositories in `.codespace/architecture.json`.

## Commands

```sh
npm install
npm run build                        # compile public/**/*.ts to .js beside them (git-ignored)
npm start -- --repo /path/to/repo    # build, then serve http://localhost:5190
npm run typecheck                    # both tsconfigs (tsconfig.json + tsconfig.web.json), no emit
npm test                             # node --test --experimental-transform-types tests/*/*.test.ts
```

Node 22.19 or newer is required. Run `npm run build` after touching any `public/**/*.ts`.

## Binding rules & co-change checklists

1. **Keep `.codespace/architecture.json` true in the same change.** When you add, move, rename, delete, or repurpose a file, update `.codespace/architecture.json` (by editing it or via `src/cli/Cli.ts apply` — all-or-nothing validation).
   - **Layers** (bottom plane first): `docs`, `config`, `model`, `data`, `repo`, `api`, `render`, `panels`, `shell`, `entry`, `tests`. Layers are shared across subsystems.
   - **Subsystems**: named bundles of folders (`summary`, `folders`). A file has no `subsystem` field; it belongs to the longest-prefix folder (`SubsystemOf` in `src/repo/describe/Architecture.ts`, `subsystemOfPath` in `public/core/subsystems.ts`).
   - **Tags**: `entry`, `orchestrate`, `core`, `data`, `io`, `ui`, `config`, `test` (canonical colors in `public/core/tags.ts`). Unknown tags draw grey.
   - **Notes, not source comments**: put declaration and step explanations in `files[path].notes` (`Name`, `Class.member`, `Name:1`). Do **not** add JSDoc (`/** … */`) or `//>` step comments to source files; keep code comments to a short *why*. Max 2000 chars per summary or note.
   - **Operations & data**: keep every described non-skipped file placed in an operation step or data entry, keep `files` on each operation matching its `steps[].files`, and use plain words (no filenames) in `step.text`. See `docs/architecture.md` for full schema and UI rules.
2. **Route & tool sync (security-critical).**
   - When adding or changing a route in `src/server/Server.ts` or `src/server/Api.ts`, update `src/server/Endpoints.ts` (`Endpoints`) in the same change. Framing hosts (Bartleby) forward only `read` and `file` routes and enforce file policy using `fileParams`—a wrong label can leak hidden files. `tests/server/Endpoints.test.ts` fails on any mismatch or leak.
   - When exposing or changing an agent endpoint, update `src/server/Tools.ts` (`MapTools`) in the same change (`tests/server/Tools.test.ts` runs every tool live).
   - When changing CLI commands or chat map usage, update `src/agent/Instructions.ts` as well.
3. **Browser & cross-runtime rules.**
   - Twelve pure files under `public/{core,data,chat}/` are imported by `src/` and compiled by both tsconfigs; run `npm run build`, `npm run typecheck`, and `npm test` after editing any of them.
   - Never hardcode `"/api/"` in `public/**/*.ts`; use `api(...)` from `public/net/endpoint.ts` so `?repo=` and reverse-proxy subpaths work (`tests/server/Server.test.ts` enforces this).
   - Keep code modules focused and below `600` lines (`OversizedLines` in `src/repo/report/Health.ts`; see `docs/review-rubric.md`).
4. **House style — TypeScript written in C#-inspired conventions.**
   - Interfaces take an `I` prefix (`IArchitecture`, `IFileEntry`); an asynchronous function or method takes an `Async` suffix (`ReadAsync`, `UpdateAsync`).
   - Methods, properties, and named members are PascalCase; an opening brace sits on its own line (Allman).
   - There is no C# source in this repository: this convention set *is* the C# house style, applied to the TypeScript. The full guide is `docs/generic_TS_Style_Guide.md`, the same generic guide the host app carries.

## Describing a repository (CLI)

Every command runs without a server and takes `--repo <folder>` (defaults to `CODESPACE_REPO` or cwd):

```sh
node --experimental-transform-types src/cli/Cli.ts repo --repo .
node --experimental-transform-types src/cli/Cli.ts status --repo .
node --experimental-transform-types src/cli/Cli.ts next --repo . --size 12
node --experimental-transform-types src/cli/Cli.ts apply --file batch.json --repo .
node --experimental-transform-types src/cli/Cli.ts sync --repo .
node --experimental-transform-types src/cli/Cli.ts install --repo .
node --experimental-transform-types src/cli/Cli.ts confirm --repo . [--paths a,b]
node --experimental-transform-types src/cli/Cli.ts refine --repo .
node --experimental-transform-types src/cli/Cli.ts design --repo . --size 8
node --experimental-transform-types src/cli/Cli.ts lift-notes --repo .
```

- `next` runs `sync` (follows moved files, drops deleted ones), auto-settles generated/vendored files (`Ingest.SkippedSummary`), and returns remaining files (`new`, `changed`, `incomplete`) up to `--size 40`, then folders deepest-first.
- `apply` validates all-or-nothing, merges `subsystems`/`data`/`operations`/`notes` (`null` deletes), and stamps content hashes in `.codespace/ingested.json`.
- `confirm` restamps `changed` files (and operations/data) whose descriptions are still true, without rewriting them.
- `refine` checks imports against layers and flags unowned folders and structural issues (`tests` belongs at top).
- `design` stages through `overview` (`--page N`), `operations`, `data`, `place`, `changed`, `review`, and `done`.
- `lift-notes` moves existing JSDoc and `//>` comments into `architecture.json` `notes` (`--dry-run` counts only).

## Server API & built-in chat

- `GET /api/endpoints` and `GET /api/tools` publish the full route and tool manifests from `src/server/Endpoints.ts` and `src/server/Tools.ts`.
- `POST /api/view` updates every open page with actions `show` (`trace`, `title`, `note`, `files`; max 1000 files, 2000 chars/note, 120 title), `focus`, `isolate`, `select`, `clear`, `open` (`operation` | `subsystem` | `datum` | `root`), `lens` (`design` | `folders` | `churn`), and `filter` (`subsystems`, `layers`). Unknown paths return in `unknown`.
- `POST /api/design` creates, updates, or removes (`remove: true`) one `operation`, `data`, or `subsystem` through the same writer as `apply`.
- `POST /api/activity` accepts `{agent?, kind, paths?, text?}` (`read` | `search` | `edit` | `run` | `say` | `narrate` | `end`) or raw tool events (`MapToolCall`), keeps up to 50 paths (`folder/` kept for searches) and 200 trail entries, drops noise/2s duplicates, and returns `{ok, kind, paths, folders, unknown, dropped?}`. `GET /api/activity` returns `{trail, live, agents}` (loopback only).
- `?repo=<abs-path>` opens a separate workspace side-by-side (up to 16 LRU; pinned pages disable switching and chat). `--no-chat` / `CODESPACE_CHAT=0` hides chat and ingest triggers.
- Write routes (`POST /api/view`, `/api/repo`, `/api/flows`, `/api/ingest/next`, `POST`/`DELETE /api/architecture`, `POST /api/design`, `/api/activity`, `/api/chat`, `/api/blocks/summaries`) allow localhost only unless started with `--allow-writes`.
- Built-in pi chat (`src/agent/Chat.ts`) reads `CODESPACE_MODEL_BASE_URL`, `CODESPACE_MODEL`, and `CODESPACE_MODEL_API_KEY` (or `CODESPACE_MODEL_KEY_FILE` + `CODESPACE_MODEL_KEY_NAME`) from `.env`, stores chats in `~/.codespace/agent`, and streams `chat` events over `/api/view/events` to loopback pages.

## Layout worth knowing

- `src/cli/` — `Cli.ts`, `Options.ts`.
- `src/repo/` — `JsonStore.ts`, `ShowLimits.ts`, `read/` (`Repo.ts`, `Graph.ts`, `Blocks.ts`, `Snapshot.ts`, `LiftNotes.ts`), `describe/` (`Architecture.ts`, `Ingest.ts`, `Next.ts`, `Sync.ts`, `Install.ts`, `Ledger.ts`, `Refine.ts`, `Design.ts`, `ArchitectureWrite.ts`, `DesignReview.ts`, `*Guide.ts`), `report/` (`Flows.ts`, `Health.ts`, `History.ts`, `Neighbours.ts`).
- `src/server/` — `Server.ts`, `Api.ts`, `Endpoints.ts`, `Tools.ts`, `Guard.ts`, `View.ts`, `Workspace.ts`.
- `src/agent/` — `Chat.ts`, `Activity.ts`, `BlockSummaries.ts`, `Instructions.ts`, `ModelSettings.ts`.
- `public/` — `main.ts`, `index.html`, `style.css`, `babylon.d.ts`, plus `core/`, `data/`, `net/`, `render/`, `codespace/`, `panels/`, `chat/`.
- `tests/` — `support.ts`, `browser/*.test.ts`, `repo/*.test.ts`, `server/*.test.ts`.
- `docs/` — `architecture.md`, `GLOSSARY.md`, `review-rubric.md`, `FUTURE.md`.

<!-- codespace:start -->
## Codespace map

`.codespace/architecture.json` says what each file in this repository is for, and which layer
it sits on, and which subsystems bundle its folders; the Codespace map is drawn from it. Keep it true as you work: when you add, move, rename,
delete, or change what a file is for, update its entry in the same change. Explanations of what the code's
classes, functions, and steps are for go in that entry's `notes`, not in comments in the code. The format and
the rules are in `.codespace/README.md`.
<!-- codespace:end -->
