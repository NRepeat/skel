# Workflow: skeleton (GPA plan, new logic only)

The skeleton agent writes `spec/` on `agent/<ID>-skeleton`; the user approves it; it is frozen. The
format is `~/.claude/skel/references/contracts.md`, the branches `~/.claude/skel/references/branches.md`.
Snippets run as in `task.md`.

## 1. Tracker step `skeleton`

```js
const id = '<ID>'
const cfg = await orch.config()
if (cfg.tracker.adapter !== 'none') await orch.setState({ id, step: 'skeleton' })
return await orch.state({ id, set: { phase: 'skeleton', runner: 'skeleton', agents: [`${id}-skeleton`] } })
```

## 2. Start it and wait

Agent **skel-runner** with WORKSPACE, ID, REPO, TASK = `state.prompt` word for word, PHASE `skeleton`,
DECISIONS. No MODEL: Opus by default (`models.md`). Exit: it reports STATUS needs-user with the
skeleton. A `question` report goes to `question.md`.

## 3. Show it the moment it lands, gate it in parallel

```js
const id = '<ID>', workspace = '<ws>'
const sk = `${id}-skeleton`
const [diff, sum, open, threads] = await Promise.all([orch.diff({ workspace, id: sk }), orch.summary({ workspace, id: sk }),
  orch.open({ workspace, id: sk }), orch.threads({ limit: 10 }).catch(() => [])])
const patch = diff.patch.split(/^(?=diff --git )/m).filter((h) => / b\/spec\//.test(h)).join('')
return { stat: diff.stat, patch, overview: sum.summary, open, thread: threads.find((t) => t.name?.includes(sk)) ?? null }
```

- Paste the spec/ diff (stubs and INVARIANTS.md, trimmed), the design overview and planned tests from
  summary.md, and the `open` link.
- No thread for `<ID>-skeleton` within a minute of its start: say so at once (Delta is not signed in
  in that workspace; `skel doctor` names it) and give the `open` link instead.
- At the same time run `~/.claude/skel/workflows/gate.md` with STAGE `skeleton`, PARTS if you plan any.
  Add its verdict when it returns.

## 4. The user's yes

- Edits from the user, or gate notes: Agent **skel-runner**, PHASE `skeleton-rework`, NOTES = the edits;
  then step 3 again. A skeleton the user sends back after the gate passed is an escape (`gates.md`).
- Yes (or `autonomous` and the gate passed):

```js
const id = '<ID>'
return await orch.state({ id, set: { approvals: { skeleton: '<user | autonomous>' }, parts: <[{ part, files }] or null> } })
```

Parts only when the gate scored Composability 2 and listed no SEAMS (`branches.md`).

Exit: `approvals.skeleton` set; from here the skeleton branch is frozen.

## Later: the user changed the approved skeleton

They edit it in the skeleton's thread and commit there. Agent **skel-runner**, PHASE
`skeleton-updated`; it counts as a code rework round (`orch.recordGate` at the next code gate).
