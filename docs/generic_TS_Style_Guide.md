# TypeScript Code Style Guide

All TypeScript in this project follows C#-inspired conventions for readability.
Follow these rules when writing or modifying code.

---

## Naming

- **PascalCase for all methods and functions:** `BuildIndex()`,
  `ResolveReferences()`, `ProcessItemForUser()`, `OnStart()`. This is the rule
  that ripples — renaming an exported function means updating every caller, so do
  it deliberately and all at once.
- **Fields, properties, and getters stay camelCase.** They're treated as variables
  (`entity.name`, `service.items`, a `Widget.value` getter). Only things you
  call with `()` are PascalCase.
- **camelCase for variables and parameters, but fully descriptive** — never single
  letters or vague abbreviations:
  - `userData` not `data`
  - `requestNode` not `node`
  - `builtConfig` not `built`
  - `reference` not `ref`
  - `httpClient` not `client` / `htp`
- **Expand common JS shorthand:** `response` not `res`, `error` not `err`,
  `element` not `el`.
- **Loop variables are not exempt:** `index` not `i`, unless it is a trivial
  numeric counter with no semantic meaning.
- **Prefix interfaces with `I`:** `IUserService`, `IWidget`, `IRepository<T>`.
  This is the single most recognizable C# convention — apply it consistently so
  a reader can tell "this is a contract" on sight, without checking the
  declaration keyword.
- **`Async` suffix on Promise-returning methods:** `LoadAsync()`,
  `FetchUserAsync()`, `SaveChangesAsync()`. Synchronous methods get no suffix.
  This makes "you must `await` this" visible at every call site, matching the
  C#/.NET convention (`Task`-returning methods end in `Async`).
- **`PascalCase` filenames matching the class they contain:** one exported class
  per file, filename identical to the class name (`LevelLoader.ts`,
  `IUserService.ts`). Directory structure then mirrors "namespace" structure the
  way C# projects mirror folders to namespaces.
- **Constants in a dedicated block or module,** named `PascalCase` or
  `SCREAMING_CASE` (pick one and enforce it project-wide) — never inline magic
  numbers or strings. Prefer a `static readonly` block on a relevant class, or a
  single `Constants.ts` module, over scattering literals through the codebase.

### Exception: framework/tooling-required identifiers stay lowercase

Some identifiers are **cross-tool contracts**, not ordinary code — for example, a
decorator or tag that an external tool (a build step, a codegen script, a linter
plugin) scans source files for by literal string match, such as `@exposed` or
`@inputMap("…")`. Renaming these to match PascalCase conventions would silently
break whatever external process depends on the literal token. Treat any such
identifier as a deliberate, documented violation of the PascalCase-function rule,
and note in a comment why it's exempt and what depends on it.

---

## Braces and spacing

- **Allman style:** opening braces on their own line for functions, methods,
  classes, `if`/`else`, `for`/`while`, and `switch`.
- **Always use braces** for control-flow blocks, even single-line `if`s — never
  omit them.
- **Inline arrow callbacks are the exception:** short lambdas passed as callbacks
  (`observable.add(() => { … })`, `.map(value => …)`) keep the brace on the arrow
  line. Allman on a one-line lambda reads worse.
- One blank line between logical sections within a function.

---

## Classes, access modifiers, and immutability

- **Explicit access modifier on every member, always.** Write `public`,
  `private`, or `protected` on every field and method — never rely on
  TypeScript's implicit-`public` default. A reader should never have to check
  whether an omitted modifier was intentional.
- **Prefer classes over free-floating module functions** for anything stateful
  or for a cohesive group of operations. Use `static` methods on a class the way
  C# uses a static class, reserving bare exported functions for genuinely pure,
  stateless utilities.
- **Mark fields `readonly` whenever they're only ever set at construction.**
  Immutability should be visible in the declaration, not just in convention —
  this is one of the biggest readability wins C# has over idiomatic JS. Prefer
  `ReadonlyArray<T>` / `readonly T[]` for collections that shouldn't be mutated
  after construction.
- **One class per file.** Multiple small free functions can share a file, but a
  class gets its own — see the filename rule above. This is not a license to
  split further: a lone constant, type, or single-consumer helper does not get
  its own file (see "File and module organization").
- **Prefer `interface` for describing shapes** (parameters, return values,
  data contracts) and reserve `type` for unions, tuples, and aliases of
  non-object types. This mirrors the interface/class-shape distinction C#
  developers expect, and keeps `type` from becoming a catch-all.

---

## File and module organization

"One class per file" gives a *cohesive class* its own home; it is not a goal to
fragment the code. Prefer the fewest files that leave each concept with a single
owner, and let a file hold its own private helpers.

- **A module must earn its existence.** Do not create a file for one constant,
  one type alias, or one tiny function. A lone constant belongs in a
  `static readonly` block or a shared `Constants.ts`; a single-purpose helper
  belongs beside its only caller. Extract to its own file only when a second
  consumer appears, or when the concept is genuinely shared across layers.
- **Colocate a single-consumer helper.** A helper used by exactly one module
  lives in that module as a private method or a file-local function. A whole
  class for a one-call helper is a smell.
- **A one-method class with one caller is a wrapper, not a service.** Inline it
  into the owner of its state — unless it is a deliberate facade that adds
  validation, authorization, eventing, or a business name.
- **Don't create per-subsystem clone files.** When the same shape recurs as
  `*Limits` / `*Defaults` / `*Format` / `*Types` files, make one shared module
  plus typed constants rather than one file per subsystem.
- **N sibling classes that differ only by constants want one data-driven table
  or factory**, not N files.
- **Never merge across a deliberate boundary.** None of the above justifies
  collapsing a security chokepoint, a cycle-breaking seam, or a
  dependency-direction boundary. A small single-purpose file that exists to be
  the *only* place a risky operation lives is earning its keep — leave it.

## Duplication and single ownership

Every decision, constant, wire shape, format string, and idiom has exactly one
owner. Every other consumer imports it. The anti-patterns below each shipped
here more than once; they are called out by name so a reviewer can point at the
rule instead of re-arguing it.

- **Wire shapes cross layers as imported types, never re-declared.**
  `import type` is erased at build, so sharing costs nothing at runtime. A
  client-side re-declaration of a server type, or a Kotlin/TypeScript literal
  kept in step by hand, drifts silently — put the shape in a dependency-free
  domain module and import it on both sides, or pin the pair with a contract
  test.
- **Never hand-match a format in a second place.** A prefix one module writes
  and another strips, a regex that must match another module's output, a
  field-name list that mirrors a schema: derive both sides from one exported
  constant. If derivation is impossible, pin the pair with a contract test —
  never leave a mirror to be noticed when it breaks.
- **No validation mirrors.** When one side must predict what the other side
  renders or accepts (a server check that mirrors a client renderer, a guard
  that restates a schema), share the one function through a domain module.
  Mirrored logic always drifts, and the drift ships as an acceptance gap.
- **The second consumer triggers extraction now, not at the third.** Two
  providers with the same HTTP plumbing get one client. Two widgets with the
  same mount skeleton get one base class. Two callers with the same error
  mapping get one helper beside the parser. A clone family of two is already
  overdue.
- **Error contracts are typed, never textual.** A handler maps a result's
  `kind` or flag to a status, never a string-prefix of a domain error message —
  rewording the message must not change the status code.
- **Before writing a utility, check the existing owners.** `src/platform/`
  (`time/`, `files/`, `async/`, `text/`, `net/`) already holds the calendar,
  rolling-window, slug, JSON, promise-cache, and error helpers. A second
  hand-rolled copy of an existing utility is a defect, not initiative.
- **Delete the superseded copy in the same change.** Dead code, dead CSS, and
  dead exports leave with the change that replaces them. "Leave it for now" is
  how a facade outlives its purpose.
- **A consolidation updates its docs in the same change.** Rename or delete
  every reference to the old owner — guides, capability maps, architecture
  docs — or the next reader is sent to the wrong place.

---

## Functions and methods

- **Extract any block longer than ~40 lines into its own named private method.**
  For example, an orchestrating `Load()` method should delegate to focused helpers
  like `FetchAndValidateInput`, `ProcessItem`, `ApplyDefaults`, rather than doing
  everything inline; a large `ResolveTargets` method should split into
  `ResolvePrimaryTargets` / `ResolveSecondaryTargets` / `ResolveFallbackTargets`.
- **Always declare an explicit return type**, not just `void` on methods that
  return nothing — every public method's signature should state its return type
  rather than rely on inference. Inference is convenient to write but hides the
  contract from the reader; a C#-style codebase makes signatures self-documenting.
- **Name a function for what it accomplishes, not what it touches:**
  `ProcessItemForUser()` not `HandleItem()`.
- **Guard clauses over nested conditionals:** validate/reject invalid input at
  the top of a method with early `return`s, rather than wrapping the main logic
  in a deep `if` pyramid. Keep the "happy path" at the lowest indentation level.

---

## Comments

- Put what a class, function, field, or step is **for** in the Codespace map
  (`.codespace/architecture.json`, `notes`), not in a JSDoc block. Do not add
  JSDoc or step-by-step comments to new code. See `.codespace/README.md`.
- Inline comments explain **why**, not **what** — remove any comment that merely
  restates the code in English.
- Use a single descriptive comment above a logical block rather than line-by-line
  narration.

---

## Types and null handling

- **Prefer explicit null/undefined checks over truthiness:** `if (value !== null)`
  / `if (value === undefined)`, not `if (value)`. (Negating a real boolean,
  `if (!hasPermission)`, is fine — the rule targets null/undefined ambiguity.)
- **Exception: third-party APIs with inconsistent nullability.** Some library
  functions or getters are typed `T | null` but can return `undefined` at
  runtime (or vice versa), and `strict` mode may forbid comparing a `T | null`
  to `undefined` directly. In those specific cases, use a truthiness check
  (`if (!thirdPartyValue)`) with a comment explaining why the strict check isn't
  used.
- **In your own APIs, pick one absence convention and don't mix it:** use
  `value: Foo | null` for "intentionally, explicitly absent" (the C#
  `Nullable<T>` equivalent), and reserve `value?: Foo` for properties that are
  genuinely optional to provide. Don't let a single value be sometimes `null`
  and sometimes `undefined` in code you control — that's what forces the
  truthiness-check exception above onto third-party code in the first place.
- **Avoid `any`;** use `unknown` and narrow it explicitly with a type guard.
- **Spell out multi-type union annotations on their own lines** when they exceed
  one type (in type aliases and interface members). Short two-type parameter unions
  (`FooWidget | BarWidget`) stay inline — breaking those across lines reads
  worse.
- **Prefer `enum` over string-literal unions for closed, semantically-enumerated
  sets**, with explicit values: `enum ColliderType { Box = "BOX", Sphere =
  "SPHERE" }`. Reserve string-literal unions for open-ended discriminators (e.g.
  a union that's expected to grow ad hoc, or one shared across a serialization
  boundary where an `enum`'s compiled form would be awkward).

---

## General

- **No chained ternaries** (a single ternary is fine).
- **No implicit returns in multi-line arrow functions** — use an explicit `return`.
- **Prefer `for...of` over `.forEach()` callbacks.** Keep `.map` / `.filter` /
  `.find` / `.some` — those are transformations, not iteration.
- **Group related `const` declarations** at the top of a scope rather than
  scattering them inline.

---

## Terminology

If your domain has two related-but-distinct concepts that are easy to conflate
(for example, "authored configuration data" vs. "the runtime object that data
produces"), name them with two clearly distinct terms and use each term
consistently and only for that meaning. Document the distinction once, near the
code that most depends on it, and note which subsystem is considered the single
source of truth / single write path for keeping any derived or convenience data
in sync with it — never mutate a convenience/derived structure directly.
