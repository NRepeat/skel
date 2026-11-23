# Contracts: what a skeleton is

The skeleton is code under `spec/` in the repo, versioned, diffed and reviewed like code. A later
task changes its skeleton first; `spec/` stays as the record of design decisions.

## Stubs

- Only what the change adds or changes: modules, data types and shapes, signatures, constants.
- Mirror the source path: `spec/src/features/x/api.d.ts` for `src/features/x/api.ts`.
- TypeScript: `.d.ts` with `export declare function`, `export declare class`, `export type`,
  `export declare const`. Example: `~/.claude/skel/templates/skeleton.d.ts`.
- Go: a `.go` file under `spec/` with the signatures and `panic("skeleton")` bodies. Example:
  `~/.claude/skel/templates/skeleton.go`.
- Other languages: their own stub form.
- The smallest structure that solves the task: no class where a function does, no layer for one call
  site, no speculative options.
- Expose intermediate values in the signatures, so every component is testable on its own. One big
  function hiding its steps is a weak skeleton (Thm 2.2).

## The contract of a function

```
one line: what + why
@param  <name> — a few words
@returns — a few words
@throws <NamedError> — EVERY error it can raise, each a named, declared type
Ensures:
  WHEN <situation> THEN <observable result>
```

- **Terse, always.** One fact per line, fragments, no articles, no prose. Detailed prose contracts
  lower the implementer's accuracy, most for small models (Skeleton Coding, Fig. 2, 9).
- **Complex functions first.** Ensures go to the functions with real logic; a trivial getter or
  mapper may have none.
- Each Ensures line is testable: a concrete situation, an observable result.

## spec/INVARIANTS.md

Rules that two or more modules must agree on. Format in `~/.claude/skel/templates/INVARIANTS.md`:

```
## I<n> — <short title>
<the rule>. <what breaks if it is violated>.
Must agree: <the functions, classes or modules involved>
```

A rule about one function stays in its Ensures, not here.

## Planned tests

The skeleton agent's summary.md lists the tests it expects, one line each, mapped to the Ensures or
@throws line it proves. The tester writes the real ones (`tester.md`).

## What makes a skeleton good (Thm 2.4)

Short, narrow interfaces, composable contracts: if every part meets its contract, the whole is
correct. The skeleton gate scores exactly that (`gates.md`).
