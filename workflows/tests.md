# Workflow: tests (the independent tester)

The tester `<ID>-tests` writes tests from the contract only; the method is
`~/.claude/skel/references/tester.md`. It starts **inside** `implement.md`: skel-runner starts it
together with the coder, in the same call, after the skeleton is approved (or at once for a small fix).
This workflow is what the orchestrator checks and the rework path for the tests. Snippets run as in
`task.md`.

## 1. Seams go into the tester's task

When the state has `seams`, pass them to skel-runner as SEAMS; it appends them to the tester's TASK
under "Seams", and the tester writes end-to-end tests for them.

## 2. What skel-runner checks before `orch.testsReady`

1. Only test files committed (no source, spec/, config, or existing test).
2. `## Coverage` maps every test to a criterion, Ensures, @throws or invariant; every stub has a test.
3. `## Verification` shows the red run: N of N failed, each on an assertion.
Failing: `orch.rework({ id: '<ID>-tests' })` with the notes, at most 2 rounds, then it reports.

## 3. Look at it yourself (read only)

```js
const id = '<ID>', workspace = '<ws>'
const t = `${id}-tests`
const [sum, diff] = await Promise.all([orch.summary({ workspace, id: t }), orch.diff({ workspace, id: t })])
return { stat: diff.stat, summary: sum.summary }
```

## 4. Rework of the tests

A code gate note that names a tester file goes back as Agent **skel-runner**, PHASE `tests-rework`,
NOTES = those notes only. After it passes, skel-runner sends `orch.testsReady` to the coder again.

## 5. A test the coder thinks is wrong

The coder asks through question.md; never decide it yourself: `question.md`. If the user agrees the
test is wrong, the fix goes through `tests-rework`, not through the coder.
