# Codespace code-health review rubric

The standing, executable review rubric for a change set in this repo. Findings
come first; a fix phase follows only when requested.

Binding sources:

1. `AGENTS.md` — commands, working rules, and co-change checklists.
2. `docs/architecture.md` — architecture file schema, design view rules, and UI behavior.
3. `.codespace/architecture.json` — live layers, subsystems, files, data, and operations.

Target: the **current working-tree state**, including any uncommitted change set.
Read-only by default: a review does not edit source and does not restart the
server unless the task says to fix.

**Solo-development note (binding).** This repo has one developer and one user. A
breaking change is expected and preferred over a compatibility shim. When a change
alters a stored shape, a route, or a rule, migrate the existing data in one pass
and delete the superseded code. Do **not** raise a finding that asks for backwards
compatibility, a legacy fallback, or a deprecation window. Grade "dead legacy
code" as a defect, not as safety.

---

## 0. Baseline automated checks (evidence)

Run each check on the tree under review and record its result. A failure here is
a finding, not a test to edit.

| Check | Command |
| --- | --- |
| Build browser JS | `npm run build` |
| Typecheck | `npm run typecheck` |
| Full tests | `npm test` |
| Describe status | `node --experimental-transform-types src/cli/Cli.ts status --repo .` |
| Layer/subsystem refine | `node --experimental-transform-types src/cli/Cli.ts refine --repo .` |
| Design coverage | `node --experimental-transform-types src/cli/Cli.ts design --repo .` |
| Oversized code files | List every `.ts`/`.css` code file `>= 600` lines (`OversizedLines` in `src/repo/report/Health.ts`); flag any non-table mixed-concern module (under-separation) |

---

## 1. Ground rules

1. **Read-only by default.** Do not edit unless the task says to fix.
2. **Evidence, not vibes.** Every finding cites `file:line` and shows the exact
   code, test, or probe output that proves it. Mark confidence.
3. **Verify before reporting.** Try to refute your own finding (grep for
   consumers, check tests). If an area is clean, say so.
4. **Follow house rules.** Cite the rule in `AGENTS.md` that a finding violates.
5. **Rank by impact on codebase health**, not ease of fix. Few high-signal
   findings over a wall of nits.
6. **Use the standard output schema** (section 4). No prose padding.

## 2. Separation of concerns (core of the review)

The goal is **one concern, one owner, with the least indirection that achieves it**.
Both tiny fragments and bloated mega-files break cohesion.

The two failure modes are named after the condition, never the remedy.
**Over-separation** is one concern split across modules; the remedy is **compaction**.
**Under-separation** is unrelated concerns in one module; the remedy is **decomposition**.

**Over-separation signals (compaction):**

- **Module earns its keep.** A file that is one constant, one type alias, or a
  one-line function has not earned a module — unless it is dependency-free and
  imported by 2+ layers (then it belongs in a shared contracts/constants module).
- **Rule of two.** A helper with one consumer lives beside that consumer. Extract
  only when a second real consumer appears.
- **One-method service.** A class with one method and one caller is a wrapper;
  inline it or fold it into the owner of its state.
- **Pass-through facade.** A method that forwards 1:1 and adds no validation,
  eventing, or naming value is indirection.
- **Misnamed "shared" layer.** `utils/`, `shared/`, `common/` where most files
  have one consumer.
- **Clone families.** N sibling classes differing only by constants -> one
  data-driven table/factory.
- **Dead weight.** Unused exports/types/functions/fields/branches/params;
  write-only fields; producers with no consumer; unreachable branches.

**Under-separation / mega-file signals (decomposition):**

- **Oversized multi-concern file (`>= 600` lines).** Any code module at or above
  `OversizedLines` (`600` lines) that mixes 2+ responsibilities (e.g. 3D mesh
  building + DOM sheets + camera math + state).
- **Hidden module-global bag.** A module holding `> 15` top-level mutable
  variables, or a god-state object mutated directly across many files.
- **Scattered mode-flag branching.** A global flag (such as `S.designZoom`)
  checked across 5+ files instead of sitting behind one view interface.
- **Implicit side-effect wiring.** Untyped `window` CustomEvents, synthetic
  `.click()`/`change` dispatches, runtime-injected `<style>` tags overriding
  stylesheets, or side-effect-only imports hiding boot order.
- **Import-time browser globals.** Pure logic/state mixed with top-level DOM or
  Babylon engine initialization, blocking unit tests under Node.

- **Split that still tangles.** A decomposition whose new files import each
  other in both directions (A imports B and B imports A, directly or through a
  short loop), or whose lower-layer files import higher-layer ones. Such a split
  only moved the mess; it is not done until dependencies point one way.

**Calibration guardrail.** Do **not** split a flat data table, endpoint/tool
manifest, stylesheet, or cohesive single-purpose class purely to hit a line
count.

**Relabel is not a fix.** A layer move in `.codespace/architecture.json` that
silences a `refine` break while misnaming the file's job (e.g. a 3D drawing file
put on `panels`) is a finding. Fix the import in code (move a type down, invert
the call through a hook or typed event) or leave the break and say why.

## 3. Review dimensions (audit every one per area)

- **A. Over-separation & under-separation (separation of concerns)** — name the
  condition, then the fix: over-separation (name the exact merge, the compaction)
  or under-separation / mixed concerns in one file `>= 600` lines (name the exact
  split, the decomposition).
- **B. Dead code** — unused exports/types/functions/fields/branches/params.
- **C. Duplication** — the same decision/logic/constant/CSS in 2+ places.
- **D. Ownership & SSOT** — who owns each field? Every copy derived and read-only?
- **E. Correctness & invariants** — ordering, races, error handling, boundaries,
  serialization round-trips.
- **F. Organization** — file placement, folder boundaries, stale naming,
  cross-runtime sharing, layer/subsystem alignment in `.codespace/architecture.json`.
- **G. Style & House Rules** — the house style is **TypeScript written in
  C#-inspired conventions** (`AGENTS.md` §1 rule 4; the full guide is
  `docs/generic_TS_Style_Guide.md`), and the rubric checks it:
  `I`-prefixed interfaces (`IArchitecture`), `Async`-suffixed asynchronous
  functions and methods (`ReadAsync`), PascalCase members, and Allman braces (an
  opening brace on its own line). `AGENTS.md` adds: no JSDoc (`/** … */`) or `//>`
  step comments in source files (explanations live in `architecture.json`
  `notes`), and relative `api(...)` calls in `public/**/*.ts`. There is no C#
  source in this repo and no second document: the C# house style *is* this
  convention set, applied to the TypeScript. The import graph and every layer
  check read TypeScript, JavaScript, and C# only, so a file in any other language
  is placed by its job and its layering is reported as unchecked.
- **H. Terminology & parity** — `docs/GLOSSARY.md` terms across UI and code.
- **I. Tests** — isolation (no real writes), determinism, coverage of risky and
  high-churn paths, duplicated test doubles.
- **J. Docs & Context Hygiene** — `AGENTS.md` stays concise (`< 15 KB`) so
  harnesses do not truncate binding rules; zero contradictions across
  `docs/architecture.md`, `docs/GLOSSARY.md`, and `README.md`; `.codespace/architecture.json`
  entries and `notes` match real files and symbols.
- **K. Tooling & Architecture compliance** — `build`, `typecheck`, `test`,
  `status`, `refine`, and `design` all green.

## 4. Output schema (use exactly)

```
## <Area>
### <FINDING-ID> <P0|P1|P2|P3> <OverSeparation|UnderSeparation|DeadCode|Duplication|Correctness|Organization|Style|Tests|Docs|Tooling> — <one-line title>
- Location: path:line
- Evidence: <code excerpt or probe output>
- Why it matters: <impact on cleanliness/correctness>
- Fix: <concrete, minimal recommendation>
- Confidence: high|medium|low
- Agreement: 3 of 3 | 2 of 3 | 1 of 3 (section 5)
```

Then a **Structural proposals** table:

```
| Action (merge|split|inline|delete|deexport|extract|move) | Files | Target/Outcome | Effect |
```

Then an **Area scorecard**: give every dimension a **letter grade A–F** (A is
clean, F is a real hazard), then one **overall letter grade** for the area. Never
leave a dimension ungraded, and never grade on a curve — a single proven P2 holds
a dimension below A.

```
Over-separation = <A–F>  Under-separation = <A–F>  Dead code = <A–F>
Duplication = <A–F>      Ownership = <A–F>          Correctness = <A–F>
Organization = <A–F>     Style = <A–F>              Tests = <A–F>
Docs = <A–F>             Tooling = <A–F>            Overall = <A–F>
```

**Severity definitions:**

- **P0** — data loss, broken invariant, corruption in normal use.
- **P1** — systemic architecture flaw, silent corruption, a second path around a
  chokepoint, broken feature surface, or an untested high-churn mega-file
  (`>= 1000` lines) creating cascading bugs.
- **P2** — maintainability hazard: over-separation, oversized multi-concern file
  (`>= 600` lines, under-separation), god-state, dual ownership, dead branch,
  duplication, flaky/missing tests.
- **P3** — naming, doc drift, minor style.

## 5. Multi-pass triangulation

Run **three fresh agents over each** fixed area partition covering the whole repository. The three run
independently: an agent does not see another's findings, and none sees this
section's result. Each returns its own set in the section 4 schema. Reconcile the
three per area:

- **Unanimous** (3 of 3) — high confidence.
- **Majority** (2 of 3) — high confidence; note the third as a miss.
- **Singleton** (1 of 3) — a candidate, never dropped. Verify it against the code
  (rule 1.3) and keep it with single-pass confidence if it holds. Catching what the
  other two missed is the reason for three readers.
- **Contradiction** — two agents differ on the same `file:line`; read the code and
  record which reading the tree supports.
- **Clean** — a dimension all three call clean is a real result.

Deduplicate the reconciled set by primary `file:line` + category, and record the
agreement count on each finding. Each reader grades every dimension and the
overall grade. The reconciled scorecard grades each dimension from the verified
findings, so a kept singleton lowers a grade like any other. All three readers run
on every area.

Area partitions (three independent agents each):

| Pass | Area | Scope |
| --- | --- | --- |
| A | Repository, CLI & Describe | `src/repo/**`, `src/cli/**` |
| B | Server & Agent | `src/server/**`, `src/agent/**`, `public/chat/**` |
| C | Browser Core, Data & Net | `public/core/**`, `public/data/**`, `public/net/**` |
| D | 3D City & Design Campus | `public/render/**`, `public/codespace/**` |
| E | Browser Panels & Shell | `public/panels/**`, `public/main.ts`, `public/index.html`, `public/style.css` |
| F | Tests | `tests/**` |
| G | Cross-cutting | separation (over- and under-), dead code, duplication, oversized files (`>= 600` lines), docs/`AGENTS.md`/architecture drift |

## 6. Fix-phase addendum (only when instructed to fix)

1. **Work in batches by risk**, lowest first: (a) dead code and de-export,
   (b) micro-file merges, (c) shared-helper extraction, (d) factory/table
   consolidation, (e) handler/layer merges, (f) file deletions, (g) mega-file
   decomposition.
2. **One concept per commit-sized batch.** Keep the tree green after each:
   `npm run build`, `npm run typecheck`, and only the test files for the area
   touched (`node --test --experimental-transform-types tests/<area>/<file>.test.ts`);
   run the full `npm test` once at the end, never from parallel workers at once
   (it is heavy). After adding, moving,
   or deleting files update `.codespace/architecture.json` and run `Cli.ts status`,
   `Cli.ts refine`, and `Cli.ts design`.
3. **Prefer a breaking change over a shim** (solo-development note). Do not leave
   a legacy fallback, a dual-read path, or a deprecation branch.
4. **Report** each batch: files merged/split/deleted, lines changed, checks run,
   and any finding deliberately declined because it crossed a boundary.
5. **End with a plain-English TLDR** — no file names, no type names, no jargon,
   short sentences: what was wrong, what changed, what is still open.
