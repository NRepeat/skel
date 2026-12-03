# Workflow: gate

First the mechanical check (`skel.check`, skeleton and code stages), then `skel-critic` and `skel-gate`
in parallel on one artifact; the method is `~/.claude/skel/references/gates.md`. Inputs: STAGE
(`prompt` | `skeleton` | `code`), ID, the artifact. Snippets run as in `task.md`.

## 0. The mechanical check (skeleton, code): a script before any LLM

A small fix has no skeleton: its check is the changed files against the approved scope (`state.scope`).

```js
const id = '<ID>', workspace = '<ws>', stage = '<skeleton | code>'
const agent = stage === 'skeleton' ? `${id}-skeleton` : id
const r = await skel.check({ workspace, id, stage })
if (!r.passed && !r.exhausted.length) await skel.rework({ workspace, id: agent, notes: r.notes })
return { passed: r.passed, failures: r.failures, warnings: r.warnings, exhausted: r.exhausted, attempts: r.attempts, skipped: r.skipped }
```

- `passed`: go to step 1. Show the user the one-line result (`checked` components, `skipped`, the
  number of `warnings`). Warnings never fail the check; they go to skel-gate (step 2), which judges them.
- Failed, not exhausted: the snippet already sent the exact failures back to that agent (only the
  failing components, with rule and counterexample). `skel.wait` it (9-minute calls), then this step
  again. No LLM judges a failed check, and it is not a gate round.
- `exhausted` (a component failed `policy.checkAttempts` times): stop and bring the failures to the user
  word for word; they decide: fix the contract (a skeleton change), accept, or drop.

## 1. Which round, which judges

```js
const id = '<ID>', stage = '<prompt | skeleton | code>'
const [s, cfg] = await Promise.all([skel.state({ id }), skel.config()])
return { round: (s.rounds?.[stage] ?? 0) + 1, critic: cfg.agents.critic.enabled, gate: cfg.agents.gate.enabled,
  workspace: s.workspace, decisions: s.decisions ?? [], parts: s.parts ?? null, prompt: s.prompt }
```

- Round 4 or more: two reworks are used up. Do not gate again: bring the work to the user with the
  last notes (step 5) and stop.

## 2. Spawn both, in one message (parallel)

- **Agent `skel-critic`** (skip when `critic` is false):
  - USER SAID: the user's exact words for this task;
  - PLAN: the artifact (`prompt`: the prompt text; `skeleton`: "the skeleton of <ID>" plus its overview
    from the runner's report; `code`: what the coder did, from the runner's report);
  - WHY: your reasons;
  - DECISIONS: `decisions` from step 1.
- **Agent `skel-gate`** (skip when `gate` is false):
  - GATE: STAGE; ROUND: the round;
  - ISSUE: title, description, labels;
  - CONTEXT: project rules and decisions you collected (DECISIONS.md, CLAUDE.md, codegraph findings);
  - ARTIFACT: the prompt text (`prompt`), or WORKSPACE + ID (`skeleton`, `code`); it reads them through
    `skel code --read`;
  - PARTS: the planned split (`skeleton`, optional);
  - CHECK: "skel.check passed" with its `checked` list (`skeleton`, `code`): it does not re-score those;
    and its `warnings` word for word (signature and architecture rules a script flagged but cannot
    decide: F-split, F-name, F-primitive, F-iface1, F-dup, P-variants, A6): it scores each as real or not.

## 3. Record the round

Take CRITIC from `VERDICT:` of skel-critic (GO for a skipped one), GATE from `VERDICT:` of skel-gate
(PASS for a skipped one), and the rubric scores as `{ item: 0..2 }`. Keep the rule ids the notes name
(F-*, P-*, A1–A8, e.g. `src/order.ts parseOrder: F-params`): the record keeps them for `skel.lessons`,
which skel adds to the next rework itself.

```js
const r = await skel.recordGate({ id: '<ID>', stage: '<stage>', round: <round>, critic: '<GO | ASK_USER | REVISE>',
  gate: '<PASS | REWORK>', scores: { /* Fit: 2, Contracts: 1, … */ }, notes: `<NOTES FOR REWORK, or the critic's lines, or "disabled">` })
return r
```

For STAGE `skeleton`, also keep the gate's SEAMS: `skel.state({ id, set: { seams: [...] } })` (an array
replaces the old one).

## 4. Decide

- `passed`: exit PASS. Report the verdict in one line.
- critic **ASK_USER**: put its WHY QUESTIONS to the user and wait; their answer joins `decisions`
  (read, append, set: arrays replace). Then back to step 1.
- critic **REVISE** or gate **REWORK**: rework only the components the notes name (Prop 3.1), then
  back to step 1:
  - `prompt`: rewrite only those parts yourself (`prompt.md` step 2);
  - `skeleton`: Agent **skel-runner**, PHASE `skeleton-rework`, NOTES = the notes;
  - `code`: Agent **skel-runner**, PHASE `rework`, NOTES = the code notes; notes on the tester's files
    go as PHASE `tests-rework` instead. Give it WORKSPACE, ID, REPO, MODEL from the state, and DECISIONS.

## 5. After round 3 fails

Bring it to the user: the stage, the rounds, both verdicts and the notes, word for word. Ask what to do:
accept as is, change the plan, or drop the task. Do not start a fourth round on your own.
