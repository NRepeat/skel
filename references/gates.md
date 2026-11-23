# Gates

A gate is `skel-critic` and `skel-gate`, run in parallel, at three points. It passes only when the
critic says GO and the gate says PASS. Otherwise the notes go back, at most 2 rework rounds (gate
rounds 1, 2, 3), and then the work goes to the user with the notes. Every round is recorded with
`skel.recordGate`; the procedure is `~/.claude/skel/workflows/gate.md`.

## Agent GPA: three stages, judged separately

After *What Is Your Agent's GPA?* (arXiv 2510.08847): goal, plan and action are checked apart, each by
a reference-free judge with a rubric backed by evidence.

| GPA | skel stage | Artifact | What fails it |
|---|---|---|---|
| Goal | `prompt` | the coder's prompt | a requirement missing, scope added, criteria no test can prove |
| Plan | `skeleton` | `spec/` on `agent/<ID>-skeleton` | prose contracts, hidden seams, contracts that do not compose |
| Action | `code` | the diff of `<ID>` and `<ID>-tests` | failing mechanical checks, spec drift, unverified claims |

## The two judges

- **skel-critic**: the user's words and earlier decisions against the artifact. Was it asked for? Is
  anything out of scope? Is there a smaller step? GO | ASK_USER | REVISE.
- **skel-gate**: quality. Checklist (yes/no) plus a rubric scored 0–2, evidence for every score.
  Any "no" or any 0 fails. PASS | REWORK.

## Mechanical first, LLM second (Prop 3.2)

An informal judge helps only when its error rate ε is far below the agent's failure rate; vague
contracts let violations through however good the judge. So at the skeleton and code gates:
1. **`skel.check`** (skel-check in the agent's worktree, `contracts.md` lists what it verifies): the
   executable contracts and the structure, checked by a script. Any failure goes straight back to the
   agent with the exact rule and counterexample, no LLM involved, like ai-functions `post_conditions`:
   the failing component only, up to `policy.checkAttempts` (default 3) failed checks per component,
   then to the user (`exhausted`).
2. **LLM**, only when the check passed: skel-critic and skel-gate judge what a script cannot: fit to the
   task and the user's words, simplicity, composability and seams, observability, test quality,
   conventions. skel-gate never re-scores what the check verified (contract entries, label pairing,
   terseness counts, markers, spec/ frozen, tests passing). At the code gate it still reads the mutation
   score and erosion from the coder's `## Verification`.

## Per-component rework (Prop 3.1)

Retrying the whole program costs the product of the failure odds; retrying one component costs their
sum. So every rework note names its component (file and function, or stub, or the tester's file), and
the rework touches only those. skel.check writes such notes itself (`notes`). For the LLM notes:
- a note on the tester's tests -> skel-runner PHASE `tests-rework`;
- a note on the code -> PHASE `rework`;
- a note on a stub or invariant -> PHASE `skeleton-rework` (before approval) or, after approval, the
  user changes the skeleton and PHASE `skeleton-updated`;
- a note on the prompt -> the orchestrator rewrites only the named parts.

## The skeleton gate also scores

- **Composability** (Thm 2.4, J_S = 0): if each stub meets its contract, is the whole correct? Every
  seam where it is not goes under SEAMS; below 2 means no parallel parts, and the tester writes
  end-to-end tests for the seams.
- **Observability**: every intermediate value reachable through an interface.
- **Terseness**: one fact per line (`contracts.md`).

## Tracking ε (how good the gate is)

Each round is a line in `<SKEL_HOME>/tasks/<id>/gates.jsonl` (`skel.recordGate`), beside every counted
`skel.check` and every escape. An **escape** is a PASS that a later stage contradicts: the PR reviewer
returns CHANGES on code the code gate passed, the user sends back a skeleton the skeleton gate passed, or
the user rejects a prompt the prompt gate passed. `skel.rework` and `skel.feedback` record it themselves
(once per passed round); the prompt case by hand:

```js
await skel.escape({ id, stage: 'prompt', by: 'user', notes: '<what was wrong>' })
```

Write the rule ids (F-*, P-*, A1–A8) into the gate notes: `recordGate` keeps them for `skel.lessons`.
These records, lessons and metrics are internal: never in a PR, tracker, summary.md/public.md or report.

ε per stage ≈ escapes / passes over the project's tasks (`skel.metrics().epsilon`). When ε at a stage is not well below the
agents' rework rate there, the LLM layer is not helping: tighten the contracts or add a mechanical
check before trusting it more.
