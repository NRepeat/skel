# Workflow: ship

Only after the user's yes to shipping this task (or autonomous mode with the code gate passed).
Snippets run as in `task.md`.

## 1. Check and record the go

```js
const id = '<ID>'
const s = await orch.state({ id })
if (!s.verdicts?.code?.passed) return { refuse: 'the code gate has not passed', verdicts: s.verdicts }
const cfg = await orch.config()
if (cfg.tracker.adapter !== 'none') await orch.setState({ id, step: 'review' })
// The hard gate for ship() and mergePr(): call it ONLY after the user's yes to shipping (or autonomous).
await orch.approval({ id, stage: 'ship', by: '<user | autonomous>' })
return await orch.state({ id, set: { phase: 'review', runner: 'review' } })
```

`orch.ship` itself also refuses without a verified summary, without `orch.check` stage `code` passed on
the current commit (tasks with a skeleton), and without the code gate.

`refuse`: tell the user why, and stop.

## 2. PR and review loop

Agent **skel-runner** with WORKSPACE, ID, REPO from the state, PHASE `review`, `SHIP: yes`,
DECISIONS. It opens the PR (`orch.ship`, refused unless verified), runs the reviewer (skipped when
`agents.reviewer.enabled` is false), feeds CHANGES back, at most 2 review rounds. It never merges.

A reviewer CHANGES on code the gate passed is an escape: record it (`~/.claude/skel/references/gates.md`).

## 3. Link, PR, merge

```js
const id = '<ID>', workspace = '<ws>', pr = <PR number from the report>
const [link, note, cfg] = await Promise.all([orch.link({ workspace, id, pr }), orch.clientNote({ workspace, id }), orch.config()])
const state = await orch.state({ id, set: { pr, link } })
return { link, note, ship: cfg.policy.ship, verdicts: state.verdicts, rounds: state.rounds }
```

- `ship` is `merge` and the user said go: `orch.mergePr({ workspace, id })`. Never deploy to production.
- `pr`: stop; the user merges.

## 4. Close and report

`task.md` step 9: phase `done`, the delivery report
(`~/.claude/skel/templates/delivery-report.md`).
