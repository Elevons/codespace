# Spatial Architecture Studio — Specification

The direction Codespace is growing in. This is a plan, not a description of what exists:
`docs/architecture.md` and `AGENTS.md` say what the map does today. "Built so far" at the end
tracks which parts are real.

## 1. Vision & Core Principles

### The Core Shift
Traditional editors treat raw source text as the primary workspace and force the developer to reconstruct system architecture in their head. In an assistant-driven workflow, reading walls of generated code is slow, noisy, and overwhelming.

This system flips the workspace around: **the three-dimensional architectural model is the primary steering surface**, while source files act like compiled output underneath. You act as a **director and sculptor** — prompting high-level ideas, watching the system grow, reviewing live data flows like a movie, and nudging boundaries without opening individual files.

### Unifying Two Halves
- **Intent & authoring** from the two-dimensional architecture designer (Vibe Architect: hierarchical grouping, strict shared edit rules with refusals, custom domain palettes, and structured build-brief compilation).
- **Living reality** from the three-dimensional code map (Codespace: vertical dependency layers, bounded glass zones, live repository watching, import graphs, open block stacks, health checks, and commit history).

### Four Non-Negotiable Rules
1. **Zero busywork:** Every visual gesture must be faster or clearer than typing a paragraph. Prompting is the default way to create structure; spatial controls exist to *understand*, *focus scope*, and *nudge architecture*, never to hand-draft boilerplate boxes or tidy coordinates.
2. **Reconcile territory and behavior without compromising either:** Organization (*where files live and who owns what*) stays fixed in space so you build lasting spatial muscle memory; behavior (*how data moves and transforms over time*) plays as an overlay lens or temporary unfold across that same geography.
3. **Calm at every scale:** A 15-file prototype and a 1,500-file production codebase must read with equal clarity. Pulling back changes *what* is drawn rather than shrinking hundreds of tiny boxes into noise.
4. **Intent never erodes silently:** Architectural boundaries represent human design intent. When generated code crosses a boundary unexpectedly, the system exposes structural stress visually and offers targeted repairs — it never silently alters or merges your architecture behind your back.

### Explicit Non-Goals
- **Not a visual programming language.** Nodes never represent individual loops, conditionals, or syntax statements; they represent architectural roles and contracts.
- **Not a replacement text editor.** Code remains accessible through a quick read-only peek for audits, never as the primary editing surface.
- **Not manual diagramming.** Positions auto-pack deterministically; users steer structure and boundaries, not pixel coordinates.

## 2. Spatial Grammar: The Glass Campus

The world is a **campus of translucent glass buildings sharing a horizontal floor grid**.

### 2.1 Concept Zones (3D Bounded Containers)
A **Concept Zone** is a space-restricted glass volume containing one cohesive idea or domain capability.
- **Outer walls define scope and ownership.** Anything entering or leaving a zone must cross its outer envelope.
- **Variable height matches reality:** cross-cutting features rise as **multi-story towers** from Data through Logic to Interface; foundational capabilities sit as **low pavilions** on the lower shelves.
- **Recursive nesting:** a zone can subdivide into nested sub-zones as you drill deeper.
- **Deterministic auto-packing:** each zone's footprint is sized from its busiest floor and shelved onto the campus with no overlapping footprints.
- **Lifecycle states:** *Solid* (backed by code on disk) or *Ghost* (a proposed blueprint, not yet on disk).

### 2.2 Layers (Dependency Gravity Shelves)
**Global Layers** are horizontal planes shared across the campus, bottom to top.
- **One global law:** dependencies point downward or sideways. An import pointing up is a **gravity violation**, drawn as a crimson arc.
- **Local sub-layers:** a complex zone may declare dashed sub-floors inside its own walls without imposing them on the rest of the campus.
- **Layer management:** shelves can be added, renamed, reordered, or split; reordering updates gravity across the campus live.

### 2.3 Wall Ports (Declared Public Contracts)
Cross-zone communication flows through explicit **Wall Ports** on a zone's walls.
- **Bundled bridges:** connections between two buildings bundle into one bridge, port to port.
- **Contract metadata:** each port has a plain name, a direction (in, out, or both), a purpose, and the boundary modules behind it.

### 2.4 Wall Piercing & Structural Stress (No Auto-Merge)
Code that crosses a zone boundary without a declared port is **visible structural stress**, never a silent merge.

| Stress Pattern | Visual Signal | Meaning | One-Tap Remedies |
| :--- | :--- | :--- | :--- |
| **Isolated leak** | Crimson wire puncturing glass with a fracture starburst | Code reached straight into another zone's internals | **Reroute through port** |
| **Undeclared contract** | Clean one-way puncture between appropriate tiers | A legitimate dependency not yet declared | **Promote to port** |
| **Misplaced module** | One module in Zone A talks mostly to Zone B | Wrong home zone, not wrong boundary | **Move piece** |
| **Heavy two-way coupling** | Facing walls of two zones warp and crack inward | Two zones are tightly entangled | **Extract shared foundation** or **Merge zones** (human choice only) |

- **Wall policy (per zone):** *Soft* (default): crossings are allowed and light up as stress. *Locked* (Boundary Shield): an amber perimeter; prompts receive the walls as hard constraints and violations are flagged as blocked.

### 2.5 Role Silhouettes (Architectural Map Symbols)
| Role | Form | Meaning |
| :--- | :--- | :--- |
| **Entry** | Wedge / portal | External entry point (UI, route, command, hook) |
| **Gate / Router** | Diamond | Validates, authorizes, checks rules, or branches |
| **Engine / Transform** | Hexagon | Pure computation, planning, scoring, parsing, simulation |
| **Coordinator** | Stacked column | Drives a multi-step lifecycle, loop, tick, or workflow |
| **Store / Vault** | Cylinder | Holds persistent or in-memory state |
| **Bridge** | Twin pylons | Crosses out to an external system (model, network, OS, hardware) |
| **Composite** | Neutral prism | Honest catch-all for mixed or irregular logic |

Projects may attach custom domain palettes that extend the set.

### 2.6 Shared Modules
Modules relied on by several zones wear a count badge (`3×`). Moving one previews the ripple across every zone that depends on it before committing.

## 3. Three Altitudes & Semantic Zoom

### Altitude 0 — Strategic Campus (`Space`)
- Files disappear. The repository is **5–20 zone hulls** with roof names and counts, and port-to-port bridges.
- Four signals stand out: upward-layer arcs, stressed walls, locked shields, and active assistant work.
- Actions: box-select zones for a prompt, add and wire ghost zones, switch lenses, step into a zone.

### Altitude 1 — Concept Local View (`/`)
- Stepping into a zone hides the rest of the campus and frames only its **5–15 modules or sub-zones** on their real layer shelves.
- External connections appear as labelled **port stubs** on the zone's walls.
- After an assistant finishes a prompt, untouched zones flatten and only changed modules, ghosts, and broken wires lift into view.
- Plumbing (type-only files, constants, logging, generic helpers) is hidden by default.

### Altitude 2 — Module Edit Mode (`Tab`)
- Surrounding modules ghost into X-ray glass (`Alt+Z` anywhere); the chosen module opens into its **block stack**.
- **Separate (`P`)** peels a slab into a new module on a chosen shelf; **Join** folds a small module into another.
- A docked **Contract Sheet** shows purpose, inputs and outputs, rules, and a read-only **Peek Code** drawer. Dense text never floats in 3D.

## 4. Swappable Lenses on One Fixed Geography
1. **Concept Zones (default):** glass buildings with internal shelves, ports, and bridges.
2. **Territory / Folders:** a smooth morph between zones and on-disk folder plates. A concept stretched over four folders shows as drift.
3. **Wall Stress & Health:** healthy glass dims so punctures, warped walls, upward breaks, hotspots, and shields stand out.
4. **Flow Movie:** unrelated zones turn to dark shells and one behavioral story lights up.

## 5. The Flow Movie
- **Causal flow, never raw imports:** plumbing is stripped.
- **Hierarchical:** flows open at 4–8 station hops; sub-steps open on demand.
- **Text budget:** each station shows its silhouette, name, a 2–4 word verb, and payload chips (`+user identity`, `status: paid`).
- **Happy-path spine** by default; failure branches as stubs at gates, expanded on demand.
- **Playback:** an animated packet, a transport bar (play, pause, step, scrub), an optional follow-cam, and an optional ~400 ms unfold into a left-to-right pipeline that snaps back on `Esc`.
- **Ground truth:** ghost blueprints play synthetic dry-run pulses; built code plays real test and runtime traces when available, green through passing paths and red where a test fails.

## 6. Two-Way Workflows
### 6.1 Greenfield (Progressive Subdivision)
1. **Blockout:** a concept prompt makes a ghost zone spanning its shelves; wire ports to neighbours.
2. **Plan:** the assistant fills the ghost with floors, role silhouettes, ports, and a dry-run pulse. Step in, nudge, lock walls, refine.
3. **Build:** mechanical edits apply at once; semantic changes go as a compact ordered brief to builders. Ghosts solidify and tests drive the movie.

### 6.2 Existing Repository (Reverse Subdivision)
1. **Ingest upward:** read files, folders, and imports; refine layers; strip plumbing; cluster into 5–20 zones; deduce ports; flag stress; distil flows.
2. **Calm landing** at Altitude 0.
3. **Incremental evolution** works like greenfield: a ghost zone beside real ones.
4. **Live upkeep:** edits flash their module, recompute imports and stress, and mark only touched summaries stale.

## 7. Interaction
- **Point-and-prompt:** clicking a zone, floor, port, puncture, module, or slab pins scope chips into the prompt bar.
- **Axis-locked moves:** vertical (layer) or horizontal (zone or folder) only, with live green and red wire previews; one-tap moves on the layer gauge.
- **Roof-peeling:** a shelf on the layer gauge hides everything above it.
- **Radial pie menus** on zones, punctures, warped walls, and modules.
- **Touch parity:** no hover-only actions; side sheets fold into one bottom drawer.

## 8. Data Model & Architecture
### 8.1 Ledger (`.codespace/`)
| Entity | Responsibility |
| :--- | :--- |
| **Global Layers** | Ordered list defining dependency gravity. |
| **Concept Zones** | Identity, summary, optional parent, layer span, optional local sub-layers, wall policy, solid or ghost, optional palette. |
| **Wall Ports** | Named contracts: direction, summary, boundary modules, bridges to peer ports. |
| **Wall Stress** | Computed live from imports against zones and ports; never hand-edited. |
| **Modules & Block Notes** | Home zone, layer, role, purpose, declaration notes. |
| **Flows & Data** | Ordered stations (target, verb, payload chips, failure stub), data read and written, optional trace bindings. |
| **Staged Blueprint** | Queued ghost additions, moves, extractions, merges, port changes, and locks, kept apart from disk until built. |

### 8.2 One Edit Core
Every structural change passes through one pure operation engine shared by gestures, the CLI, and assistant tools, with all-or-nothing refusals (nesting cycles, invalid spans, unknown shelves, duplicate or dangling ports) and one graph revision that keeps every view in step.

### 8.3 Diff Compiler
| Change | Path |
| :--- | :--- |
| Move modules between folders | Instant: move files, rewrite imports, rekey the ledger. |
| Rename, or a non-breaking layer or zone change | Instant. |
| Create an empty zone, folder, shelf, or promote a port | Instant, no model call. |
| Fix an upward break, reroute a puncture, invert a dependency | Assistant brief, verified by typecheck and tests. |
| Peel a slab into a module, or join modules | Assistant brief. |
| Build a ghost zone | Assistant brief respecting locked walls, ports, and gravity. |

### 8.4 Verification
File watching flashes changed modules and recomputes imports, gravity, and stress within a second. Test hooks record pass and fail per zone and, optionally, step traces for the movie.

## 9. Phases
### Phase 1 — Calm Glass Campus, Ports & Strategic View
Concept zones with nesting, local sub-floors, ports, and bundled bridges; live wall stress without auto-merge; locked shields; Altitude 0, Altitude 1 with port stubs, roof-peeling, and the zones/folders morph; ingestion that lands large repositories at Altitude 0 with plumbing hidden.
*Done when* a 500-file repository opens at Altitude 0 in under 2 seconds with at most 20 zones, stepping into a zone shows at most 15 modules, and every cross-zone breach is classified.

### Phase 2 — Edit Core, Ghost Blueprints & Diff Builds
The shared edit core; ghost zones, silhouettes, ports, and dry-run pulses; point-and-prompt chips; axis-locked moves and pie menus; the diff compiler; automatic review after each prompt.
*Done when* a user can prompt a feature, see its ghost zone, lower a misplaced module with one tap, fix a puncture, build, and review without opening a file.

### Phase 3 — Flow Movie, Test Traces & Edit Mode
The flow movie with its transport, follow-cam, and unfold; live test traces; Edit Mode slab separation and joining; editable contract sheets; palette imports.
*Done when* running tests plays a real movie across lit zones, a failing station is obvious, and a bloated module's slab can be peeled onto a lower layer.

## 10. Decisions (settled 2026-12-01)
1. **Home:** grow Codespace itself, on the `concept-zones` branch, sharing a pure edit core rather than starting a new repository.
2. **Commit rhythm:** zero-risk mechanical moves apply at once; semantic and assistant work queues as a blueprint until Build.
3. **Wall policy:** soft walls with bright stress by default; lock walls per zone.
4. **Language:** TypeScript and JavaScript first.

## 11. Where It Maps Today
- Zones, bridges, and stepping into a zone = `public/zones.ts`, with the pure layout and bridge rules in `public/rules.ts` (`zoneLayout`, `zoneBridges`).
- The layered city, folder plates, and boxes = `public/city.ts`, `public/meshes.ts`, `public/edges.ts`.
- Role tags (the seed of silhouettes) = `public/tags.ts`.
- Operations and data (`Space` today) = `public/concepts.ts`, `src/repo/Concepts.ts`.
- Block stacks (Altitude 2) = `public/floors.ts`.
- Isolation and neighbourhoods = `public/filter.ts`, `public/neighbours.ts`, `src/server/View.ts`.
- The ledger = `.codespace/architecture.json`, `src/repo/Architecture.ts`, `docs/architecture.md`.
- Upward imports and health (the base for wall stress) = `src/repo/Refine.ts`, `src/repo/Health.ts`.
- Flows, history, chat = `src/repo/Flows.ts`, `src/repo/History.ts`, `src/agent/`.
- Vibe Architect's edit core, refusals, palettes, and brief compiler = its `src/core.ts`, `src/lib/operations.ts`, `src/lib/plugins.ts`, `src/lib/prompt.ts`.

Planned ledger additions: `zones` (extending `systems` with parent, layer span, local layers, wall policy, status, palette) and step fields for the movie (explicit verb overrides, failure branch). `IWallPort` (direction, summary, files, connections) and `.codespace/blueprint.json` are already wired.

## Built so far
- **Zones from systems,** the default view when a repository declares systems; the Zones button switches back to folders, remembered per browser.
- **Altitude 0 (campus):** files hidden; each zone a glass block with its name, file count, and stress (`↑n` upward imports, files leaning away). Bridges between zones: cyan one way, amber both ways, red with an upward import. At rest only upward and the busiest bridges show; pointing at a zone shows all of its bridges with counts.
- **Altitude 1 (inside a zone):** a tap, or choosing a file from the Outliner or search, steps in: only its files, on their floors, with a stub toward each neighbour and a name on each file that leans toward another zone (the "misplaced module" stress). The details panel shows the zone's summary, floors, neighbours, and files. `Esc` steps out; taps and `Esc` stand in for `/`, which opens search.
- **Deduced ports:** inside a zone, a thread runs from each file that connects to a neighbour out to that neighbour's stub, and the details panel lists them ("through …"). Ports are not declared yet; these are read from the imports.
- **Roof-peeling:** picking a floor on the layer gauge (double-click) cuts every zone down to that floor, laying flat the zones that start above it; inside a zone the files above it are taken away.
- **Declared ports, directional contracts, and locked walls:** a system may name `ports` and set `locked: true` in the architecture file, through `apply` like any other entry. Each port entry can be either a file path string or a named directional contract (`direction`: `in`, `out`, or `both`, plus `summary`, `files`, and `connectsTo`). Once a zone names ports or is locked, an import into one of its non-port files — or an incoming import into an `out`-only port's files — is a breach: counted on its roof, turning its bridge red, named on the file inside the zone ("⚠ entered from …"), and listed in the Walls section of the details panel. Locked zones wear an amber shield. Inside zones and neighbour stubs show directional badges (`←`, `→`, `↔`), and Walls lists contract cards with summaries and allowed connections.
- **Role silhouettes and plumbing filter (inside zones):** files render as distinct 3D shapes by architectural role (entry, handler, reader, writer, store, planner, utility, default box) with matching top accent bands, explained by a silhouette legend in the zone panel. Pure plumbing (`rules`, `types`, `batch`, `endpoint`, `tags`) is hidden inside zones by default — while always keeping selected, traced, port, breached, and plumbing-only views visible — and can be toggled from the controls bar or zone details.
- **Nesting by folder:** inside a zone, its files group into one outlined sub-zone per folder, packed around the zone's centre, so where files live on disk reads inside the concept. In a busy zone the doorway threads fade and only ports and breaches stay bright.
- **Drilling into big zones:** a zone or folder with more than 40 drawn files across several folders shows one solid block per folder instead of its files; a tap drills in, `Esc` steps up. On a 1,961-file repository the campus holds 11 zones, and its 550-file zone opens as two folder blocks.
- **Ghost blueprints (Phase 2 start):** `.codespace/blueprint.json`, written by an agent with the `plan` tool (`POST /api/blueprint`), plans zones and files before any code: each planned file has a layer and a purpose, each zone what it will use. The campus draws a planned zone as a faint ghost after the real zones with ghost bridges to what it will use; a real zone shows "+n planned". Inside, planned files are wire boxes on their floors and planned uses are ghost stubs. A planned file that exists on disk counts as built. Plans are checked against the declared layers and systems, all or nothing.
- **One-tap remedies, scope tray, and radial pie menus (point-and-prompt):** in a zone's details panel, a breach offers "Make it a port" (written straight to the architecture file, or copied as a request where the page is read only) and "Copy reroute request"; a leaning file offers "Copy move request". `Alt`-clicking zones/files or tapping `+ Prompt scope` in details collects scope chips in an in-map prompt bar (`Ask chat` or `Copy` with context assembled from zones, files, ports, and floors). Right-clicking without dragging (or long-pressing 500ms on touch) over a zone, breached file, or ordinary/leaning file opens a 4-slice radial pie menu with contextual Move, Port/Reroute, Trace, Focus, and Scope actions.
- **One-tap layer and zone moves:** a chosen file's panel lists every layer and zone as chips. Each layer chip previews the upward imports the file would have there (green for fewer than now, red for more); a tap re-files it in the architecture file at once (a metadata move, so it applies straight away), or copies the request where the page is read only. This stands in for the axis-locked drag.
- **Flow Movie lens (over the glass campus):** launched from the `Movie` button on the top bar or from any real operation in Concept zoom, Flow Movie dims non-participating campus zones into dark wireframe shells, highlights active zones, places 3D role silhouettes at each station's layer plane, links stations with a glowing spine and traveling packet sphere, and floats concise verb badges with `← reads` / `+ writes` chips on the active step. Playback controls provide operation switching, `|<` Prev, `Play`/`Pause`, `>|` Step, scrubber, `Follow` camera, `Unfold` (`U`) to smoothly lay stations out into a left-to-right story strip, and `Close` (`Esc`).
