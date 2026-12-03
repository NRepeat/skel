# Workflow: skeleton (GPA plan, new logic only)

The skeleton agent writes `spec/` (stubs and executable contracts) and the empty implementation files
(one `@skel:begin/end` region per function) on `agent/<ID>-skeleton`; a script checks it; the user
approves it; it is frozen. The format is `~/.claude/skel/references/contracts.md`, the branches
`~/.claude/skel/references/branches.md`. Snippets run as in `task.md`.

## 1. Tracker step `skeleton`

```js
const id = '<ID>'
const cfg = await skel.config()
if (cfg.tracker.adapter !== 'none') await skel.setState({ id, step: 'skeleton' })
return await skel.state({ id, set: { phase: 'skeleton', runner: 'skeleton', agents: [`${id}-skeleton`] } })
```

## 2. Who writes it: agent or human mode

```js
const id = '<ID>'
const [s, cfg] = await Promise.all([skel.state({ id }), skel.config()])
return { mode: s.skeletonMode ?? cfg.agents.skeleton.mode, pseudo: await skel.pseudo({ id }) }
```

- `agent`: step 3.
- `human` (the config, or the user said "I'll write the skeleton": `skel.state({ id, set: { skeletonMode:
  'human' } })`; "you design it" sets `'agent'`):
  1. **Collect.** Ask the user to describe the functions in any form: pseudocode with
     `@requires/@ensures/@raises` (`~/.claude/skel/templates/skeleton.pseudo.md`), a typed signature with a
     docstring, prose, or just talking it through in the chat, in any language. Or they write
     `.skel/tasks/<ID>/skeleton.pseudo.md` themselves.
  2. **Draft, when it is loose.** Already pseudocode or signatures: go to 3 with it word for word. Loose chat
     or prose: interpret it into the pseudocode form yourself, one block per function:
     `name(args) -> result`, then `@requires …`, `@ensures WHEN … THEN …` (or `КОГДА … ТО …`), `@raises
     <Error> WHEN …`. Keep the user's names and wording; add nothing they did not say. Mark every guess on
     its own line, `# ? assumed: <what and why>` (a name you picked, a type, an error you inferred). Show
     the draft and ask them to edit or approve it.
  3. **Approve.** Only the version the user approved is saved: `skel.pseudo({ id, text })`, word for word
     (their edits included, `# ?` lines removed or kept as they say). Never edit it afterwards.
  4. **Formalize.** Step 3 starts the agent with that description. When it has a gap (no checkable
     guarantee, a vague one, an unnamed error, a function without a signature) or breaks a design rule
     (`functions.md`, `patterns.md`, the architecture map), the agent does not invent and does not reject:
     it stops with a question listing numbered additions, e.g. `applyCode: add "@ensures WHEN qty is 0
     THEN total 0"?`. Show them to the user as they are; each one accepted, changed or rejected. Append
     only the accepted lines to the description (the user's words, under the function they belong to),
     save it with `skel.pseudo({ id, text })`, and send the agent `skel.answer` with the accepted
     description in full. Then wait again.
  5. **Check 1:1.** skel.check (step 4) compares spec/ with the accepted description: names, arity, types
     where given, the number of @requires/@ensures, the error names. The user still approves (step 5).

## 3. Start it and wait

Agent **skel-runner** with WORKSPACE, ID, REPO, TASK = `state.prompt` word for word, PHASE `skeleton`,
DECISIONS. No MODEL: Opus by default (`models.md`). Exit: it reports STATUS needs-user with the
skeleton. A `question` report goes to `question.md` (in human mode it is usually the proposals of
step 2.4; in agent mode often a new module or a dependency the architecture map does not allow: the
user's call, and a map change goes through `/skel:arch`, never through the task).
The skeleton rule points the agent at `references/functions.md` (always), `patterns.md` (structure
choices) and `architecture.md`, and makes it search the code for an existing function first.

## 4. The mechanical check, then show it and gate it in parallel

Run `~/.claude/skel/workflows/gate.md` step 0 with STAGE `skeleton` first. A failed check goes back to
the agent by itself (exact rule and counterexample); show the user nothing until it passes, except when a
component is `exhausted`. Then:

```js
const id = '<ID>', workspace = '<ws>'
const sk = `${id}-skeleton`
const [diff, sum, open, threads] = await Promise.all([skel.diff({ workspace, id: sk }), skel.summary({ workspace, id: sk }),
  skel.open({ workspace, id: sk }), skel.threads({ limit: 10 }).catch(() => [])])
const patch = diff.patch.split(/^(?=diff --git )/m).filter((h) => / b\/spec\//.test(h)).join('')
return { stat: diff.stat, patch, overview: sum.summary, open, thread: threads.find((t) => t.name?.includes(sk)) ?? null }
```

- Paste the spec/ diff (stubs, contracts and INVARIANTS.md, trimmed), the design overview and planned
  tests from summary.md, the check result in one line (with its `warnings`: F-split, F-name, F-primitive,
  F-iface1, F-dup, P-variants, A6 by default), and the `open` link.
- No thread for `<ID>-skeleton` within a minute of its start: say so at once (Delta is not signed in
  in that workspace; `skel doctor` names it) and give the `open` link instead.
- At the same time run the rest of `~/.claude/skel/workflows/gate.md` (steps 1–5) with STAGE `skeleton`,
  PARTS if you plan any. Add its verdict when it returns.

## 5. The user's yes

- Edits from the user, or gate notes: Agent **skel-runner**, PHASE `skeleton-rework`, NOTES = the edits;
  then step 4 again. In human mode an edit to a function's description goes into the description first
  (`skel.pseudo`), so the 1:1 check follows it. A skeleton the user sends back after the gate passed is an escape (`gates.md`).
- Yes (or `autonomous` and the gate passed):

```js
const id = '<ID>', workspace = '<ws>'
// The hard gate: pins the skeleton commit the user said yes to. Call it ONLY after that yes (or autonomous).
await skel.approval({ workspace, id, stage: 'skeleton', by: '<user | autonomous>' })
return await skel.state({ id, set: { parts: <[{ part, files }] or null> } })
```

Parts only when the gate scored Composability 2 and listed no SEAMS (`branches.md`).

Exit: `approvals.skeleton` recorded with the commit; from here the skeleton is frozen at it. `approve`,
`part`, `tests` and `skeletonUpdated` refuse without it, and `skel.check` stage `code` reports any later
skeleton commit as `skeleton-moved`, until the new commit has its own check and yes.

## Later: the user changed the approved skeleton

They edit it in the skeleton's thread and commit there. Run `skel.check` stage `skeleton` on it, show the
diff, and on their yes record `skel.approval({ workspace, id, stage: 'skeleton' })` again (the new commit).
Then Agent **skel-runner**, PHASE `skeleton-updated`; it counts as a code rework round (`skel.recordGate`
at the next code gate).
