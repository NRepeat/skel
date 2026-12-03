# The tester

An independent agent, `<ID>-tests`, started with `skel.tests` together with the coder. A coder testing
its own code tests what it wrote, not what was asked; so the tests come from the contract only.

## Rules (prompts.ts `testsRule` sends them to the agent)

- **Contract only.** Sources: the issue's acceptance criteria, every Ensures and @throws in `spec/`,
  every rule in `spec/INVARIANTS.md`. It never looks at `agent/<ID>`, `~/agents/<ID>` or any other
  worktree.
- **Only after the skeleton is approved.** Tests are informative only against a fixed structure
  (Thm 2.1).
- **Local, per interface (Thm 2.2).** At least one test per stub that has Ensures or @throws, against
  that function's own contract, asserting the intermediate values its signature exposes. A chain of n
  components needs O(n) local tests but up to O(2ⁿ) end-to-end ones, because later code masks a fault.
- **End-to-end tests** only for acceptance criteria and for every SEAM the skeleton gate listed
  (places where stubs that each meet their contract can still combine wrongly).
- **Red on the stubs.** With a skeleton: for the run only, each `@skel` region body in the source files
  returns the empty value of its type, never throwing (then `git checkout` restores them); every test
  must fail on an assertion, not on an import, compile or type error. The contract's predicates are a
  source too: a test per Ensures can assert what its predicate asserts. Without a skeleton (small fix): red on the base branch, which is the bug,
  reproduced. A test that passes there checks nothing.
- **Test files only.** No source, `spec/`, config or existing test.

## What its summary.md must hold

- `## Test files`: one repo-relative path per line.
- `## Coverage`: one line per test, name -> the criterion, Ensures, @throws or invariant it proves.
- `## Verification`: the red-run command, N of N failed, one line per failure (expected vs received).

## How it is judged (skel-runner, before `skel.testsReady`)

1. Only test files committed.
2. Every stub has at least one test of its own; every test maps to a contract line.
3. The red run exists and every failure is an assertion.
Failing any: `skel.rework({ id: '<ID>-tests', notes })`, at most 2 rounds.

## After it passes

`skel.testsReady` tells the coder to merge `agent/<ID>-tests` and make it green without touching those
files (`git diff --name-only --diff-filter=MDR agent/<ID>-tests -- <files>` prints nothing). If the
coder thinks a test is wrong, it asks the user through `question.md`; the user decides.

## Mutation score

If the repo already has StrykerJS or go-mutesting, the coder runs it with only the tester's files over
the changed sources and reports killed/total. skel never adds a mutation tool to a repo.
