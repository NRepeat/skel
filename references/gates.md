# Gates

A gate is `skel-critic` and `skel-gate`, run in parallel, at three points. It passes only when the
critic says GO and the gate says PASS. Otherwise the notes go back, at most 2 rework rounds (gate
rounds 1, 2, 3), and then the work goes to the user with the notes. Every round is recorded with
`orch.recordGate`; the procedure is `~/.claude/skel/workflows/gate.md`.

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
contracts let violations through however good the judge. So at the code gate:
1. **Mechanical**, from the coder's `## Verification`: tests pass, tsc over `spec/*.check.ts`, the
   mutation score of the tester's tests, **erosion** (sum of CC over functions with CC > 10, divided by
   the sum of CC over all changed functions). A failed test or tsc fails the gate before anything else.
2. **LLM**: the checklist and rubric.

## Per-component rework (Prop 3.1)

Retrying the whole program costs the product of the failure odds; retrying one component costs their
sum. So every rework note names its component (file and function, or stub, or the tester's file), and
the rework touches only those:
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

Each round is a line in `<SKEL_HOME>/tasks/<id>/gates.jsonl` (`orch.recordGate`). An **escape** is a
PASS that a later stage contradicts: the PR reviewer returns CHANGES on code the code gate passed, the
user sends back a skeleton the skeleton gate passed, or the user rejects a prompt the prompt gate
passed. Record it at once:

```js
const s = await orch.state({ id })
await orch.state({ id, set: { escapes: { code: (s.escapes?.code ?? 0) + 1 } } })
```

ε per stage ≈ escapes / passes over the project's tasks. When ε at a stage is not well below the
agents' rework rate there, the LLM layer is not helping: tighten the contracts or add a mechanical
check before trusting it more.
