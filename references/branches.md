# Three agents, three branches

```
main ──┬─▶ agent/<ID>-skeleton   skeleton agent (Opus): spec/ + empty region files, then STOP
       │        │ ◀── orch.check, then gate (skel-critic + skel-gate) ◀── user: yes / edits
       │        │  (frozen from here on)
       │        ├─▶ agent/<ID>-tests   tester (Sonnet): tests from the contract, red on the stubs
       │        └─▶ agent/<ID>         coder (Sonnet): fills the regions; merges the tests; makes them green
       │                 │ ◀── code gate: orch.check (every predicate), then LLM review, per component
       └──────────────── PR ◀── reviewer loop ◀── user: ship ──▶ user merges
```

| Agent id | Branch | Started by | Writes |
|---|---|---|---|
| `<ID>-skeleton` | `agent/<ID>-skeleton` | `orch.skeleton` | `spec/`, and source files holding only `@skel` regions with empty bodies |
| `<ID>-tests` | `agent/<ID>-tests` | `orch.tests` | test files only |
| `<ID>` | `agent/<ID>` | `orch.approve` (new logic) or `orch.run` (small fix) | the code: inside the regions (+ imports) |
| `<ID>-<part>` | `agent/<ID>-<part>` | `orch.part` | only its files |

Each has its own Delta thread (or `orch.open` editor link). The user sees the skeleton diff alone
first, then the coder's work.

## The freeze

- Once the user approves the skeleton, `agent/<ID>-skeleton` is the fixed reference.
- The coder starts from it (`git reset --hard agent/<ID>-skeleton`) and may not change or delete
  anything under `spec/`. Before every commit:
  `git diff --name-only --diff-filter=MDR agent/<ID>-skeleton -- spec/` prints nothing.
- The only files it adds to `spec/` are `*.check.ts`: type-level proofs that the code matches the stubs
  (`export const matches: typeof Spec = Impl`); tsc fails when a signature drifts.
- If the skeleton is wrong, the coder does not work around it: it asks through `question.md`.

## Changing the skeleton after approval

The user edits it in the skeleton's own thread and commits there. Then `orch.skeletonUpdated`: the
coder merges the new skeleton and aligns the code. It counts as a rework round.

## Parts

- At most 3, file-disjoint, each `orch.part({ part, files })` from the skeleton branch.
- **Only when the contracts compose**: the skeleton gate scored Composability 2 and listed no SEAMS
  (Thm 2.4). Otherwise parallel parts conflict at the seams; run one coder.
- When all parts pass, `orch.approve({ parts })` starts the coder, which merges them in order and
  verifies the whole.

## Small fixes

No new exported function, module, type or data shape: no skeleton. The tester writes a test that fails
on the base branch, the coder (`orch.run`) makes it pass. The choice is mechanical: any new exported
symbol means a skeleton; when unsure, a skeleton.
