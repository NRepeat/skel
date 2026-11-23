# Workflow: implement (GPA action)

The coder `<ID>` (and the tester `<ID>-tests`, `tests.md`) build the change. New logic builds on the
frozen skeleton branch; a small fix builds on the base. Snippets run as in `task.md`.

## 1. Tracker step `coding`

```js
const id = '<ID>'
const cfg = await skel.config()
if (cfg.tracker.adapter !== 'none') await skel.setState({ id, step: 'coding' })
const s = await skel.state({ id })
const runner = s.kind === 'small-fix' ? 'build' : 'implement'
const agents = [...new Set([...(s.agents ?? []), id, `${id}-tests`, ...(s.parts ?? []).map((p) => `${id}-${p.part}`)])]
return await skel.state({ id, set: { phase: 'coding', runner, agents } })
```

## 2. Run it

Agent **skel-runner** with:
- WORKSPACE, ID, REPO, MODEL (`hard` -> opus, coder only) from the state;
- TASK = `state.prompt` word for word (the approved prompt);
- PHASE `implement` (new logic; refused before `approvals.skeleton`) or `build` (small fix);
- PARTS = `state.parts` (implement only, when set);
- SEAMS = `state.seams`, when set;
- DECISIONS = `state.decisions`.

It starts the coder and the tester in one call, judges the tester first (`tests.md` step 2), sends
`skel.testsReady`, waits for the coder (9-minute waits, up to about 165 min), enforces the mechanical
checks and verification, and reworks at most 2 rounds itself.

The coder writes only inside the `@skel:begin/end` regions the skeleton left (plus imports) and runs
`skel-check code` itself before its summary; the contract predicates are the truth it is judged by.

Exit by its STATUS:
- `done-verified` -> `gate.md` STAGE `code`: step 0, `skel.check`, before any LLM;
- `needs-user` with a question -> `question.md`, then this step again with the same PHASE;
- `still-running` -> post status (policy) and run it again later with the same PHASE;
- `failed` -> bring the report to the user.

## 3. While it runs

Post one status line per agent as `policy.status` says (`status.md`).

## 4. After the code gate

- PASS: ask the user for the ship yes (`ship.md`), unless autonomous.
- A failed `skel.check`: its notes go straight back to the coder (gate.md step 0), the failing
  components only, up to `policy.checkAttempts` per component; no LLM round is spent on it.
- REWORK: `gate.md` sends skel-runner back with PHASE `rework` / `tests-rework`; each note names its
  component and only that is redone.
