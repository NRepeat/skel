# Functions: rules for the signatures and types a skeleton declares

How skel uses this:
- Skeleton agent reads this file on every skeleton, before writing stubs.
- skel-check (skeleton stage) applies the `[check]` rules mechanically (table at the end); the skeleton
  gate judges the rest. Severity per rule: `error` fails the check, `warn` is reported to the gate;
  `.skel/policy.json` `checks: { "<id>": "error" | "warn" | "off" }` overrides it.
- A rule is a default, not a law: break it only with a reason on the contract line
  (`why: <rule id> <reason>`, e.g. `why: F-flag the wire format has the bit`); skel-check then skips that
  rule for that function or type.
- Reuse before declaring (F-dup): search the existing code first (codegraph when available, else grep).
- Distilled from the refactoring.guru catalog; links point to the full technique.

Format: `smell → do`. Sketch only where the rule is not obvious.

## Parameters

F-params [check] — more than 4 params → group the ones that travel together into one record type.
  `quote(from, to, adults, kids, currency)` → `quote(trip: TripQuery)`
  https://refactoring.guru/introduce-parameter-object
F-whole — caller unpacks 2+ fields of one object to pass them → take the object.
  Exception: the function must accept data from several sources → keep the fields.
  https://refactoring.guru/preserve-whole-object
F-flag [check] — boolean (or 2-value enum) param that picks a code path → one function per path.
  `send(msg, urgent: bool)` → `send(msg)` + `sendUrgent(msg)`
  Exempt: a setter of a boolean property (`setVisible(v)`).
  https://refactoring.guru/replace-parameter-with-explicit-methods
F-merge — 2+ functions identical except for one constant → one function, that value as a param.
  Stop when the param starts switching behaviour: that is F-flag again.
  https://refactoring.guru/parameterize-method
F-derive — param the callee can get itself (from another param or its own state) → drop it.
  Unused param → drop it. Add a param only when the data is reachable no other way.
  https://refactoring.guru/replace-parameter-with-method-call
  https://refactoring.guru/remove-parameter
  https://refactoring.guru/add-parameter
F-mutate [check] — result delivered by changing an argument → return it. Params are read-only.
  `fill(list)` → `build(): List`
  https://refactoring.guru/remove-assignments-to-parameters

## One function, one job

F-split [check] — Ensures fall into 2+ clusters about unrelated inputs/outputs, or the name holds
  "And"/"Or" → one function per cluster. One Ensures cluster per function.
  https://refactoring.guru/extract-method
F-steps — long algorithm hidden behind one signature → declare its steps as their own functions
  with typed intermediate values, so each is tested alone (contracts.md: expose intermediates).
  Steps that share many locals (>3) → one small stateful object whose methods are the steps.
  https://refactoring.guru/extract-method
  https://refactoring.guru/replace-temp-with-query
  https://refactoring.guru/extract-variable
  https://refactoring.guru/replace-method-with-method-object
F-cqs [check] — function returns a value AND changes state → split into a query and a command.
  Exception: atomic read-and-change (pop, claim, delete-returning-count) → keep, write `atomic:`
  on the contract line.
  https://refactoring.guru/separate-query-from-modifier
F-name [check] — name says how or nothing (`handle`, `process`, `doWork`, `data`, `manager`,
  `helper`, `util`) or disagrees with Ensures → name the result or the effect.
  https://refactoring.guru/rename-method
F-inline — function whose body is as clear as its name, one caller, no own Ensures → no stub;
  the caller's contract covers it.
  https://refactoring.guru/inline-method
F-export — export only what another module calls. Helpers stay unexported (or absent from spec).
  https://refactoring.guru/hide-method
F-dup [check] — a function that already exists (same name, or the same typed signature) declared again
  → reuse it and write `reuses: <path#symbol>` on the caller's contract line, no new stub; if it does not
  fit, `new: <why>`. Search first: codegraph (`codegraph query <name>`, its MCP tools), else grep.

## Creation

F-factory — construction validates, derives fields or picks a variant → named factory function
  returning the type (and @throws for invalid input). Plain field assignment → plain constructor.
  `Money.parse(text): Money  @throws InvalidAmount`
  https://refactoring.guru/replace-constructor-with-factory-method
F-immutable — field fixed after creation (id, createdAt) → readonly, set in factory, no setter.
  https://refactoring.guru/remove-setting-method

## Errors and absent values

F-sentinel [check] — failure signalled by a special value (`-1`, `null`, `false`, `""`) → a named
  error in @throws, or an explicit result type (`Result<T, E>`, `(T, error)`).
  https://refactoring.guru/replace-error-code-with-exception
F-test-first — failure the caller can foresee cheaply (empty, missing key) → expose a predicate or
  return an option; reserve @throws for what the caller cannot check beforehand.
  https://refactoring.guru/replace-exception-with-test
F-absent — "may be missing" → option type in the signature (`T | undefined`, `Option<T>`) with the
  WHEN in Ensures. 3+ callers all doing the same default on absence → return a null object that
  carries that default instead.
  https://refactoring.guru/introduce-null-object
F-requires — function assumes something about its input → state it as a `Requires:` line.
  Bug if violated → assertion. Caused by user/system input → named error in @throws.
  https://refactoring.guru/introduce-assertion

## Conditions inside contracts

F-guards — edge cases first: Ensures list the special WHENs (empty, missing, limit) before the
  main path, each ending the function. No nested WHEN inside WHEN.
  https://refactoring.guru/replace-nested-conditional-with-guard-clauses
F-predicate — compound condition with a business meaning → a named predicate function with its own
  contract (`isEligible(order)`), referenced by name in the caller's Ensures.
  https://refactoring.guru/decompose-conditional
F-same-result — several WHENs with the same THEN → one WHEN joining them (or one predicate).
  The same effect in every branch → one unconditional Ensures line, not repeated per WHEN.
  https://refactoring.guru/consolidate-conditional-expression
  https://refactoring.guru/consolidate-duplicate-conditional-fragments

## Kinds and variants

F-kind-label — a kind field that only labels data, no behaviour depends on it → a closed type
  (string-literal union / enum), never a bare string or int.
  https://refactoring.guru/replace-type-code-with-class
F-kind-behaviour — behaviour depends on kind:
  - < 3 variants, or variants change together → one function, exhaustive switch over the closed type;
  - ≥ 3 variants that change independently (own rules, own owner, added over time) → one
    implementation per variant behind a shared signature (pattern: strategy, see patterns.md);
  - kind changes during the object's life → pattern: state.
  https://refactoring.guru/replace-conditional-with-polymorphism
  https://refactoring.guru/replace-type-code-with-subclasses
  https://refactoring.guru/replace-type-code-with-state-strategy
F-iface1 [check] — interface/abstract type with fewer than 2 implementations in this change → drop
  it, use the concrete type. Exempt: a port to an external system that tests replace with a fake
  (write `port: <system>` on the contract line).
  https://refactoring.guru/extract-interface
  https://refactoring.guru/collapse-hierarchy
F-variants-as-data — variants differ only in constant values → one type with fields, no subtypes.
  https://refactoring.guru/replace-subclass-with-fields

## Data types

F-magic [check] — number with a meaning (limits, timeouts, rates, sizes) in a signature default or
  contract → a declared named constant, referenced by name. 0, 1, -1 as plain counters are fine.
  https://refactoring.guru/replace-magic-number-with-symbolic-constant
F-primitive [check] — a domain concept with format or rules (money, email, currency, id of a
  specific entity, date range) passed as a raw string/number → small value type with its own
  factory (F-factory). Most valuable when the concept appears in many signatures.
  https://refactoring.guru/replace-data-value-with-object
F-tuple [check] — array/tuple whose positions mean different things → record with named fields.
  Exempt: the language's own result idiom (Go `(T, error)`).
  https://refactoring.guru/replace-array-with-object
F-value-ref — small, immutable, compared by content (Money, Range) → value type, copy freely.
  Has identity and is changed in place, shared by many (Customer) → one entity, referenced by id.
  https://refactoring.guru/change-reference-to-value
  https://refactoring.guru/change-value-to-reference
F-collection [check] — type exposes its internal collection mutably → return a read-only view,
  declare add/remove operations with their own Ensures.
  https://refactoring.guru/encapsulate-collection
F-field [check] — public mutable field on an exported type → readonly field, or a method with a
  contract if writes have rules.
  https://refactoring.guru/encapsulate-field
F-assoc — links between types one-way by default. Two-way only when both sides navigate it, and
  then an INVARIANTS.md entry says who keeps the two sides in sync.
  https://refactoring.guru/change-bidirectional-association-to-unidirectional
  https://refactoring.guru/change-unidirectional-association-to-bidirectional
F-view-state — domain data never lives in UI/view types; the view reads a domain type.
  https://refactoring.guru/duplicate-observed-data

## Modules and placement

F-module-split — one module/type holds two groups of fields+functions that never touch each other
  → two modules.
  https://refactoring.guru/extract-class
F-module-fold — module/type with almost nothing in it and no planned growth → fold into its user.
  https://refactoring.guru/inline-class
F-home — a function lives next to the data it reads most; a field lives with the functions that
  use it.
  https://refactoring.guru/move-method
  https://refactoring.guru/move-field
F-chain — callers must walk `a.b().c()` to get work done → give `a` the function they need.
  A type that only forwards calls → remove it, callers use the target.
  https://refactoring.guru/hide-delegate
  https://refactoring.guru/remove-middle-man
F-foreign — need a function a third-party type lacks → own function taking that type, or own wrapper
  module if there are several; never patch the library type.
  https://refactoring.guru/introduce-foreign-method
  https://refactoring.guru/introduce-local-extension

## Inheritance (most skeletons need none)

F-compose — prefer holding a value over extending a type. Subtype that uses only part of its parent
  → hold the parent as a field. Inherit only when the child is a full substitute (every parent
  Ensures holds for it) and would otherwise forward every call.
  https://refactoring.guru/replace-inheritance-with-delegation
  https://refactoring.guru/replace-delegation-with-inheritance
F-shared — 2+ types repeat the same fields/functions → shared type or plain shared function;
  members used by only some subtypes → move them down to those; subtype no different from its parent
  → merge.
  https://refactoring.guru/extract-superclass
  https://refactoring.guru/pull-up-field
  https://refactoring.guru/pull-up-method
  https://refactoring.guru/push-down-field
  https://refactoring.guru/push-down-method
  https://refactoring.guru/extract-subclass
F-same-steps — 2+ functions run the same steps in the same order, one step differs → one function
  taking the differing step as a function param (pattern: template method only if subtypes already
  exist).
  https://refactoring.guru/form-template-method

## [check] rules — skel-check (`workspace/skel-lib/rules.cjs`)

TypeScript is parsed in full; Python, Go and Rust for every rule their signatures carry (F-field is
TypeScript only, F-iface1 also covers Python Protocol/ABC, Rust traits and Go interfaces by method set).

| id | detect | how | threshold | severity |
|---|---|---|---|---|
| F-params | params per function | signature parse (self/receiver not counted) | > 4 | error |
| F-flag | boolean-typed param | signature parse; skip `set<X>(v: bool)` | ≥ 1 | error |
| F-mutate | output through an argument | contract text: `<verb> <param>` (sets, fills, appends, updates, mutates, …) or `@param x — … in place`; or Go non-receiver pointer, Rust `&mut`, with no return value | ≥ 1 | error |
| F-split | unrelated Ensures clusters | contract text: group Ensures by the params they name; count disjoint groups. Also `And`/`Or` in the name | > 1 group | warn |
| F-cqs | query that writes | value-returning function (or name prefix get/is/has/find/list/count) whose Ensures contain a write verb (saves, writes, sets, deletes, sends, increments); skip `atomic:` | ≥ 1 | error |
| F-name | vague name | name token in deny-list: handle, process, manage, do, data, info, util, helper, manager, stuff | ≥ 1 | warn |
| F-sentinel | failure as special value | @returns text: `-1`, `null`/`nil`/`undefined`/`false`/empty "if"/"when"/"on" failure; `THEN -1`; nullable return type with no Ensures WHEN for it | ≥ 1 | error |
| F-iface1 | interface with one implementation | signature parse: interfaces/abstract types vs. implementers in `spec/`; skip `port:` | < 2 impls | warn |
| F-magic | unnamed numeric literal | contract text + param defaults: number other than 0, 1, -1 not equal to a declared constant's value; quoted text, ranges and a THEN echoing its WHEN skipped | ≥ 1 | error |
| F-primitive | domain concept as raw primitive | signature parse: param/field name matching id/email/url/amount/price/currency/date/phone typed string/number | same concept in ≥ 3 signatures | warn |
| F-tuple | positional mixed tuple | signature parse: tuple type with ≥ 2 differing element types; skip Go `(T, error)` | ≥ 1 | error |
| F-collection | mutable collection exposed | signature parse: method/getter on exported type returning `T[]`/`Map`/`Set`/slice/`Vec` without readonly | ≥ 1 | error |
| F-field | public mutable field | signature parse: exported class field without `readonly` (TS); other languages by judgment | ≥ 1 | error |
| F-dup | function already exists | name (case and `_` aside) or typed signature equal to an exported function in the base (a scan), plus codegraph's index of the worktree by name; skip `reuses:` / `new:`; the file a stub mirrors is not a duplicate of itself | ≥ 1 | warn |

## Not used for skeletons

Body-level: invisible in a signature, the implementer's call.
- inline-temp — local variable detail.
- split-temporary-variable — local variable detail.
- remove-control-flag — loop control inside a body (F-guards covers the contract side).
- substitute-algorithm — swapping a body; the contract stays the same by definition.
- self-encapsulate-field — how a type reads its own private fields.
- pull-up-constructor-body — constructor code reuse between subtypes.

Coverage: 66 techniques — 60 merged into rules above, 6 skipped here.
