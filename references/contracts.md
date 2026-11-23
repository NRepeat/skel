# Contracts: what a skeleton is

The skeleton is code under `spec/` in the repo, versioned, diffed and reviewed like code. A later
task changes its skeleton first; `spec/` stays as the record of design decisions. The model describes
as little as it can and writes the rest as code: **the predicate is the truth**, the prose is one line.

## Stubs

- Only what the change adds or changes: modules, data types and shapes, signatures, constants.
- Mirror the source path: `spec/src/features/x/api.d.ts` for `src/features/x/api.ts`.
- The smallest structure that solves the task: no class where a function does, no layer for one call
  site, no speculative options.
- Expose intermediate values in the signatures, so every component is testable on its own. One big
  function hiding its steps is a weak skeleton (Thm 2.2).

| Language | Stub | Executable contract | Empty body |
|---|---|---|---|
| TypeScript/JS | `spec/<path>.d.ts` | `spec/<path>.contract.ts` | `throw new Error('skeleton')` |
| Python | `spec/<path>_contract.py` (the stubs, decorated) | same file | `raise NotImplementedError` |
| Go | `spec/<pkg>/<file>.go` | `spec/<pkg>/contracts.go` | `panic("skeleton")` |
| Rust | `spec/<path>.rs` | `spec/<path>_contract.rs` | `todo!("skeleton")` |

Examples: `~/.claude/skel/templates/` (`skeleton.d.ts` + `skeleton.contract.ts` + `skeleton.impl.ts`,
`skeleton_contract.py`, `skeleton.go` + `contracts.go`, `skeleton.rs` + `skeleton_contract.rs`).

## The contract of a function

```
one line: what + why
@param  <name> — a few words
@returns — a few words
@throws <NamedError> — EVERY error it can raise, each a named, declared type
Ensures:
  WHEN <situation> THEN <observable result>
```

- **Terse, always.** One line of prose, fragments. Detailed prose contracts lower the implementer's
  accuracy, most for small models (Skeleton Coding, Fig. 2, 9). skel-check fails a second prose line.
- **Complex functions first.** Ensures go to the functions with real logic; a trivial one may have none.

## Executable contracts (after strands-labs/ai-functions `post_conditions`)

Every exported function has an entry; every Ensures line has a predicate with that line as its label,
word for word, and every predicate an Ensures line; every @throws has a throws entry and a declared type.

```ts
// spec/src/discount.contract.ts
import type * as Spec from './discount'
import { contract } from '../_skel.ts'          // `skel-check helper ts > spec/_skel.ts`, never edited
export const parse = contract<typeof Spec.parse>({
  examples: [[''], ['a=1'], ['oops']],             // inputs: cover every Ensures and @throws
  requires: [['text is a string', (t) => typeof t === 'string']],
  ensures: [['WHEN text empty THEN items []', (r, text) => text !== '' || r.items.length === 0]],
  throws: [['ParseError', (text) => …]],           // thrown exactly when this holds
  // arbitraries: (fc) => [fc.string()],            // property-based, when the repo has fast-check
})
```

```python
# spec/disc/codes_contract.py (`skel-check helper py > spec/_skel.py`)
@examples(("SALE-10",), ("bad",))
@requires("code is a string", lambda code: isinstance(code, str))
@ensures("WHEN code is SALE-10 THEN 10", lambda r, code: code != "SALE-10" or r == 10)
@raises(InvalidCode, when=lambda code: "-" not in code)        # @strategies(...) for hypothesis
def parse_code(code: str) -> int: ...
```

Go: `SkelContracts` map in `contracts.go` (`skel-check helper go` gives the head), entries
`{Fn, Examples, Ensures: {label, func(out, in []any) bool}, Throws: {name, err, when}}`.
Rust: pub fns `examples_<fn>`, `ensures_<fn>__<what>` (its `///` line is the label), `raises_<fn>__<Variant>`,
`requires_<fn>__<what>`, optional `strategy_<fn>` for proptest.

## The implementation files: regions

The skeleton also writes each source file, empty: the types, constants and error types, and one region
per function holding the signature and the empty body.

```ts
// @skel:begin parse
export function parse(text: string): Parsed {
  throw new Error('skeleton')
}
// @skel:end parse
```

Python: `# @skel:begin parse`. No logic outside the regions; an existing file may only gain an import or
a `mod x;` line. The coder writes only inside the regions, plus imports.

## spec/INVARIANTS.md

Rules that two or more modules must agree on. Format in `~/.claude/skel/templates/INVARIANTS.md`:

```
## I<n> — <short title>
<the rule>. <what breaks if it is violated>.
Must agree: <the functions, classes or modules involved>
```

## Planned tests

summary.md has `## Planned tests`, one line each, quoting the Ensures line or naming the error it proves.
The tester writes the real ones (`tester.md`).

## What skel-check verifies (`orch.check`)

- **skeleton**: only spec/ and region files changed; regions hold only the empty body; stubs have no
  bodies; the helper is the shipped one; tsc / cargo / go over spec/; every function has a contract entry
  with examples, labels and errors in step with the stub, all errors declared; one prose line, lines ≤ 100
  characters, Ensures as WHEN/THEN; INVARIANTS.md format; every Ensures and error in the planned tests;
  in human mode, 1:1 with the user's description; the signature rules (`functions.md`, `patterns.md`
  `[check]` tables, F-dup against the existing code); with an architecture map, every stub's
  `@skel:module` header and A1–A8 on the stubs' and region files' imports (`architecture.md`).
- **code**: regions intact and all filled; nothing outside them changed but imports; spec/ frozen except
  new `*.check.ts`; no file outside the skeleton but tests; tsc over `*.check.ts` (Go, Python and Rust
  signatures checked by skel-check itself); every predicate run on the implementation (examples, plus
  fast-check / hypothesis / proptest samples when the repo has them), the first counterexample per rule;
  the project's tests; the mutation command if `projects.check.<workspace>.mutation` is set; with an
  architecture map, A1–A8 on the change's source files, plus an import linter the repo configured.

## Human mode

`agents.skeleton.mode: "human"` (or the task's `skeletonMode`): the user describes the functions
(`templates/skeleton.pseudo.md`) as pseudocode with `@requires/@ensures/@raises`, a typed signature with a
docstring, or prose, in any language. The skeleton agent only formalizes it, keeping names, parameters,
types and errors; where a guarantee or an error name is missing it proposes the exact line and asks; only
accepted lines go in. skel-check compares spec/ with the accepted description: names, arity, types where
given, the number of @requires and @ensures, the error names.

## What makes a skeleton good (Thm 2.4)

Short, narrow interfaces, composable contracts: if every part meets its contract, the whole is
correct. The skeleton gate scores exactly that (`gates.md`).
