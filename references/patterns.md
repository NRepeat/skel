# Patterns: when a skeleton may use one

How skel uses this:
- Skeleton agent reads this file when a structure choice comes up (variants, events, wrapping an
  external API, history, trees, costly objects). `functions.md` is read always and comes first.
- skel-check applies the `[check]` lines at the end (severity overridable in `.skel/policy.json`
  `checks`); whether "use when" really holds is judged by the skeleton gate.
- Distilled from the refactoring.guru catalog (GoF); links point to the full description.

## The rule

1. Default: plain functions and data types. Every pattern adds types and indirection.
2. Use a pattern only when its "use when" holds in THIS change, not for growth nobody asked for.
3. Name it on the contract line of its main type or function: `pattern: strategy`.
4. Lightest form first: a function param before a strategy type, a callback list before an
   observer hierarchy, a closed union + switch before subtypes.
5. One implementation, one call site, or a small/medium codebase with no stated growth → no pattern.

Format per pattern: `use:` when it pays, `don't:` the YAGNI side, `light:` the plain-function
form when one exists.

## Creating objects

### builder — many optional parts, step by step
use: construction has many optional parts or steps, or must assemble a tree, and the result must
  not be visible half-built.
don't: under ~5 fields → one factory taking an options record (functions.md F-params, F-factory).
light: `create(opts: Options)` with defaults in the contract.
https://refactoring.guru/design-patterns/builder

### factory-method — the subtype is decided in one place
use: callers must not know which concrete type they get; or a library lets users plug in their own
  type for one it builds internally.
don't: one concrete type → constructor or a named factory function (F-factory).
light: a function `makeX(kind): X` over a closed kind type.
https://refactoring.guru/design-patterns/factory-method

### abstract-factory — whole families that must match
use: several related objects must come from the same family (theme, backend, region) and mixing
  families is a bug.
don't: one product per family, or one family today → factory-method or a plain function.
https://refactoring.guru/design-patterns/abstract-factory

## Choosing behaviour at runtime

### strategy — interchangeable algorithms
use: ≥ 3 variants of one algorithm that change independently, picked per call or per config.
don't: 2 variants, or they change together → one function with a switch over a closed type.
  Caller must know the variants to pick one; say who picks in the contract.
light: pass the algorithm as a function param.
https://refactoring.guru/design-patterns/strategy

### state — behaviour follows a lifecycle
use: an object's behaviour depends on its current state, there are many states, transitions have
  rules, and state-specific logic keeps changing.
don't: few states, stable rules → a state enum + a transition table/function with Ensures per
  transition.
light: `next(state, event): State` as a pure function.
https://refactoring.guru/design-patterns/state

### template-method — fixed steps, one step varies
use: subtypes already exist and repeat the same sequence of steps with small differences.
don't: no hierarchy → one function taking the varying step as a function param
  (functions.md F-same-steps). Many overridable steps get hard to follow.
https://refactoring.guru/design-patterns/template-method

## Reacting to events and passing requests

### observer — notify an unknown, changing set of listeners
use: a change in one object must reach listeners that come and go at runtime or live in other
  modules that must not be imported.
don't: listeners known and fixed → call them directly. Order of notification is not guaranteed;
  if order matters, say so and use a list.
light: `subscribe(fn): unsubscribe`.
https://refactoring.guru/design-patterns/observer

### chain-of-responsibility — a request passes through ordered handlers
use: several handlers may each handle, transform or stop a request, in a set order that is
  configured (middleware, validation pipelines).
don't: fixed sequence of 2–3 steps → call them in order. Contract must say what happens when no
  handler takes the request.
light: an array of functions run in order, each returning "handled" or "pass".
https://refactoring.guru/design-patterns/chain-of-responsibility

### mediator — many components talking to each other
use: components (form fields, dialog widgets, services) are coupled to many others and must be
  reusable alone; their interplay goes into one coordinator.
don't: two or three components → direct calls. A mediator tends to grow into a god object: keep
  its Ensures short or split it.
https://refactoring.guru/design-patterns/mediator

## Wrapping and adapting other code

### adapter — an API that does not fit
use: a third-party/legacy API has the wrong shape for our code → one module translating it into
  our types; the rest of the code never sees the foreign types.
don't: the API is ours and can be changed → change it. One call site → translate inline.
https://refactoring.guru/design-patterns/adapter

### facade — a simple door to a complex subsystem
use: callers need a few common operations of a big library/subsystem, or layers must talk only
  through one entry point each.
don't: it starts exposing everything → it is a god object; split by caller need.
https://refactoring.guru/design-patterns/facade

### proxy — same interface, controlled access
use: a stand-in with the same interface adds lazy creation, caching, access checks, logging or a
  remote call, and callers must not notice.
don't: only one caller needs the extra behaviour → do it at that call site. Adds latency per call.
https://refactoring.guru/design-patterns/proxy

### decorator — stackable additions at runtime
use: extra behaviours (retry, metrics, auth, compression) combine in different orders per use and
  must wrap an object without changing it.
don't: one fixed addition → put it in the function or a proxy. Behaviour must not depend on stack
  order unless the contract states the order.
light: higher-order function `withRetry(fn)`.
https://refactoring.guru/design-patterns/decorator

### bridge — two independent dimensions of variation
use: a type varies along two axes (shape × renderer, report × storage backend) and subtyping both
  would multiply the types.
don't: one axis varies → strategy or nothing. Applied to a cohesive type it only adds layers.
https://refactoring.guru/design-patterns/bridge

## Undo, history, queues

### command — an operation as a value
use: operations must be queued, scheduled, sent, logged, retried or undone.
don't: an operation is just called → call it. Adds a layer between caller and receiver.
light: a serialisable record `{ kind, args }` plus one `run(cmd)` function.
https://refactoring.guru/design-patterns/command

### memento — snapshot and restore
use: undo or rollback needs past state, and that state must stay private to its owner.
don't: state is a plain immutable value → keep old values, no extra type. Snapshots cost memory:
  the contract says how many are kept and who drops them.
https://refactoring.guru/design-patterns/memento

## Trees and traversal

### composite — a tree treated uniformly
use: data is a tree (menus, documents, org charts, bundles) and callers treat a leaf and a group the
  same way.
don't: flat list, or leaves and groups need very different operations → separate types; forcing
  one interface on them blurs it.
light: a recursive union type `Node = Leaf | Group(children: Node[])`.
https://refactoring.guru/design-patterns/composite

### iterator — walk a structure without knowing it
use: the structure is complex (tree, paged API, lazy stream) and callers just need "next".
don't: an array or map → the language's own iteration.
light: a generator / the language's iterable protocol.
https://refactoring.guru/design-patterns/iterator

### visitor — many operations over a fixed set of node types
use: a stable set of node types (AST, document model) gets many unrelated operations, kept out of
  the node types.
don't: node types change often → every visitor must change too. Few operations → a function with
  an exhaustive switch over the union.
https://refactoring.guru/design-patterns/visitor

## Expensive objects

### flyweight — share heavy repeated state
use: a measured memory problem from a huge number of near-identical objects whose shared part can
  be split off.
don't: no measurement → never. Trades memory for CPU and makes the model harder to read.
https://refactoring.guru/design-patterns/flyweight

Lazy creation and caching of one expensive object → proxy (above), or a memoised factory function.

## [check] — skel-check (`workspace/skel-lib/rules.cjs`)

| id | detect | how | threshold | severity |
|---|---|---|---|---|
| P-named | pattern-shaped name without a tag | signature parse: type/function name ends in Factory, Builder, Strategy, State, Observer, Visitor, Adapter, Facade, Proxy, Decorator, Command, Handler, Mediator; contract line lacks `pattern:`; error classes skipped | ≥ 1 | error |
| P-known | unknown pattern tag | contract text: `pattern: <x>` where x is not one of this file's headings | ≥ 1 | error |
| P-variants | strategy/state with too few variants | `pattern: strategy` or `state` on a type with fewer implementations in `spec/` | < 3 strategy, < 3 state | warn |

The same rules as the prompts carry them, with an example each (format: functions.md):

P-named [check] — a name shaped like a pattern (`*Factory`, `*Adapter`, …) without a tag → name the
  pattern on the contract line, or rename.
<example rule="P-named">
<bad lang="ts">export declare class PriceAdapter { price(order: Order): Money }</bad>
<good lang="ts">/** pattern: adapter */
export declare class PriceAdapter { price(order: Order): Money }</good>
<rationale>A tag makes the choice visible, so the gate can ask whether its "use when" holds.</rationale>
</example>
P-known [check] — `pattern: <x>` where x is not a pattern of patterns.md → one of its headings,
  or no tag.
<example rule="P-known">
<bad lang="ts">/** pattern: registry */
export declare class Rates { rateOf(carrier: Carrier): Money }</bad>
<good lang="ts">/** pattern: facade */
export declare class Rates { rateOf(carrier: Carrier): Money }</good>
<rationale>A name nobody defined cannot be checked against its "use when".</rationale>
</example>
P-variants [check] — `pattern: strategy` or `state` with fewer than 3 implementations → a function, or a
  switch over a closed type.
<example rule="P-variants">
<bad lang="ts">/** pattern: strategy */
export interface Discount { off(order: Order): Money }
export declare class Seasonal implements Discount { off(order: Order): Money }
export declare class Loyal implements Discount { off(order: Order): Money }</bad>
<good lang="ts">export function discount(kind: DiscountKind, order: Order): Money</good>
<rationale>For two variants a switch is shorter and shows both at once.</rationale>
</example>

## Not used for skeletons

- singleton — global instance hides a dependency and breaks test isolation; create one instance at
  the composition root and pass it in.
- prototype — copying is the language's job (spread, `clone`, `structuredClone`, `Clone` derive);
  a skeleton declares a `copy`/`with` function if needed, not a pattern.

Coverage: 22 patterns — 20 above, 2 skipped here.
