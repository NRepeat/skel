# Workflow: skeleton (GPA plan, new logic only)

The skeleton agent writes `spec/` (stubs and executable contracts) and the empty implementation files
(one `@skel:begin/end` region per function) on `agent/<ID>-skeleton`; a script checks it; the user
approves it; it is frozen. The format is `~/.claude/skel/references/contracts.md`, the branches
`~/.claude/skel/references/branches.md`. Snippets run as in `task.md`.

## 1. Tracker step `skeleton`

```js
const id = '<ID>'
const cfg = await orch.config()
if (cfg.tracker.adapter !== 'none') await orch.setState({ id, step: 'skeleton' })
return await orch.state({ id, set: { phase: 'skeleton', runner: 'skeleton', agents: [`${id}-skeleton`] } })
```

## 2. Who writes it: agent or human mode

```js
const id = '<ID>'
const [s, cfg] = await Promise.all([orch.state({ id }), orch.config()])
return { mode: s.skeletonMode ?? cfg.agents.skeleton.mode, pseudo: await orch.pseudo({ id }) }
```

- `agent`: step 3.
- `human` (the config, or the user said "I'll write the skeleton": `orch.state({ id, set: { skeletonMode:
  'human' } })`; "you design it" sets `'agent'`):
  1. Ask the user to describe the functions, pointing at `~/.claude/skel/templates/skeleton.pseudo.md`:
     each as pseudocode with `@requires/@ensures/@raises`, a typed signature with a docstring, or prose,
     in any language. They answer in the chat or write `.skel/tasks/<ID>/skeleton.pseudo.md`.
  2. A chat answer: save it word for word, `orch.pseudo({ id, text })`. Never edit it yourself.
  3. Step 3 starts the agent with that description. When the description has a gap (no checkable
     guarantee, a vague one, an unnamed error, a function without a signature), the agent does not
     invent and does not reject: it stops with a question listing numbered additions, e.g.
     `applyCode: add "@ensures WHEN qty is 0 THEN total 0"?`. Show them to the user as they are; each
     one accepted, changed or rejected. Append only the accepted lines to the description (the user's
     words, under the function they belong to), save it with `orch.pseudo({ id, text })`, and send the
     agent `orch.answer` with the accepted description in full. Then wait again.
  4. orch.check (step 3) compares spec/ with the accepted description 1:1: names, arity, types where
     given, the number of @requires/@ensures, the error names. The user still approves (step 4).

## 3. Start it and wait

Agent **skel-runner** with WORKSPACE, ID, REPO, TASK = `state.prompt` word for word, PHASE `skeleton`,
DECISIONS. No MODEL: Opus by default (`models.md`). Exit: it reports STATUS needs-user with the
skeleton. A `question` report goes to `question.md` (in human mode it is usually the proposals of
step 2.3).

## 4. The mechanical check, then show it and gate it in parallel

Run `~/.claude/skel/workflows/gate.md` step 0 with STAGE `skeleton` first. A failed check goes back to
the agent by itself (exact rule and counterexample); show the user nothing until it passes, except when a
component is `exhausted`. Then:

```js
const id = '<ID>', workspace = '<ws>'
const sk = `${id}-skeleton`
const [diff, sum, open, threads] = await Promise.all([orch.diff({ workspace, id: sk }), orch.summary({ workspace, id: sk }),
  orch.open({ workspace, id: sk }), orch.threads({ limit: 10 }).catch(() => [])])
const patch = diff.patch.split(/^(?=diff --git )/m).filter((h) => / b\/spec\//.test(h)).join('')
return { stat: diff.stat, patch, overview: sum.summary, open, thread: threads.find((t) => t.name?.includes(sk)) ?? null }
```

- Paste the spec/ diff (stubs, contracts and INVARIANTS.md, trimmed), the design overview and planned
  tests from summary.md, the check result in one line, and the `open` link.
- No thread for `<ID>-skeleton` within a minute of its start: say so at once (Delta is not signed in
  in that workspace; `skel doctor` names it) and give the `open` link instead.
- At the same time run the rest of `~/.claude/skel/workflows/gate.md` (steps 1–5) with STAGE `skeleton`,
  PARTS if you plan any. Add its verdict when it returns.

## 5. The user's yes

- Edits from the user, or gate notes: Agent **skel-runner**, PHASE `skeleton-rework`, NOTES = the edits;
  then step 4 again. In human mode an edit to a function's description goes into the description first
  (`orch.pseudo`), so the 1:1 check follows it. A skeleton the user sends back after the gate passed is an escape (`gates.md`).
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
