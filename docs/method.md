# The method

skel implements **Skeleton Coding** (Golatkar, Achille et al., *Skeleton Coding: Program Structure as a
Specification for Agents*, [arXiv 2610.38214](https://arxiv.org/html/2610.38214v1)). It adds a few things the paper suggests but does not
build: separate branches and agents for structure, tests and code, a tester that never sees the code,
and gates that check each stage.

## 1. What the paper shows

A coding agent first picks a **structure**: data types, modules, functions. Tests then select one
program within that structure. The paper's point is that the developer cannot know in advance how
many tests are enough, because that depends on the structure the agent will pick.

| Result | What it means in practice |
|---|---|
| **Thm 2.1: the structure decides how much a test is worth.** Under a weak skeleton each test rules out one wrong program; under a strong one it rules out half. A suite that is optimal for one structure fails with high probability under another. | Write tests only after the structure is fixed, and against that structure. |
| **Thm 2.2: interfaces make internal state observable.** A chain of n components may need O(2ⁿ) end-to-end tests but only O(n) local tests, because later code masks a fault before it reaches the output. | Test each interface (local tests), not only the final output. |
| **Prop 2.3: some requirements no test can check**, such as code quality and internal design. | Only the skeleton can state them. |
| **Thm 2.4: a good skeleton** is short, has narrow interfaces and composable contracts. If every part meets its contract, the whole is correct, so parts can be built in parallel without conflicts. | Split work across agents only when the contracts compose. |
| **Prop 3.1: check per component.** Retrying the whole program costs the product of the failure odds; retrying one component costs their sum. | When a check fails, rework only the component that failed. |
| **Prop 3.2: an LLM judge helps only when it errs much less than the agent.** Vague contracts let violations through, however good the judge. | Run mechanical checks first, the LLM review second, and keep contracts precise. |
| **Experiments.** Code-like skeletons beat prose design docs. Overly detailed contracts hurt, especially small models. With a detailed skeleton, a small model comes within 5–8 points of a large one at 15–26× lower cost, and code erosion drops by about 25%. | A strong model writes the skeleton and a cheaper one implements it. Keep contracts terse, and write them first for the most complex functions. |

## 2. The skeleton

The skeleton is code. It lives under `spec/` in the repo and is versioned, diffed and reviewed like
code.
- **Stubs:** types, signatures and constants, with no bodies.
  - TypeScript: `.d.ts` files with `export declare`.
  - Go: `panic("skeleton")` bodies.
- **A short contract per function:** one line on what it does, `@param` / `@returns`, every `@throws`
  as a named error type, and `Ensures:` as short `WHEN … THEN …` lines. Terse: one fact per line, no
  prose.
- **`spec/INVARIANTS.md`:** the rules that several modules must agree on, as `## I<n> — title`, the
  rule, what breaks if it is broken, and `Must agree:`.
- **The planned tests**, each mapped to an `Ensures` or `@throws` line.

Later tasks change the skeleton first. It stays in the repo as the record of design decisions.

## 3. What skel adds: three agents, three branches

```
main ──┬─▶ agent/<ID>-skeleton   skeleton agent (Opus): spec/ only, then STOP
       │        │ ◀── gate (critic + gate-reviewer) ◀── you: yes / edits
       │        │  (frozen from here on)
       │        ├─▶ agent/<ID>-tests   tester (Sonnet): tests from the contract, red on the stubs
       │        └─▶ agent/<ID>         coder (Sonnet): implements; merges the tests; makes them green
       │                 │ ◀── code gate: mechanical checks, then LLM review, per component
       └──────────────── PR ◀── reviewer loop ◀── you: ship ──▶ you merge
```

- **The skeleton branch is frozen** once you approve it. The coder starts from it and may not change
  or delete anything under `spec/`. Before every commit it checks
  `git diff --name-only --diff-filter=MDR agent/<ID>-skeleton -- spec/`, which must print nothing. It
  may add only `*.check.ts` files there: type-level proofs that the code matches the stubs (TypeScript
  fails when a signature drifts).
- **The tester is independent of the coder.**
  - It writes tests from the contracts and the issue's acceptance criteria only, and never sees the
    implementation. That way the tests check behaviour rather than repeat what the code happens to do.
  - Every test must fail on the empty stubs, and the red run is the evidence. A test that passes on a
    stub checks nothing.
  - It writes at least one local test per stub (Thm 2.2), plus end-to-end tests for the seams when the
    contracts do not compose (Thm 2.4).
- **The coder may not change the tests.** If it thinks a test is wrong, it asks you through
  `question.md`.
- **Each agent has its own thread** (with Delta) or editor link. You see the skeleton diff alone first,
  then the coder's work. You can switch back to the skeleton's thread and change it. The coder then
  merges the new skeleton version (`orch.skeletonUpdated`).
- **Parallel parts** (at most 3) run only when the skeleton gate finds the contracts composable. Each
  part owns a separate set of files.
- **Small fixes** (no new exported function, module or type) skip the skeleton. The tester writes a
  test that fails on the base branch, and the coder makes it pass. The phase is chosen mechanically:
  any new exported symbol means a skeleton.

## 4. Gates

A gate is `critic` and `gate-reviewer`, run in parallel at three points: the prompt, the skeleton and
the code. Both must pass. Otherwise their notes go back for rework, at most 2 rounds, and then the
gate brings the work to you.
The gates follow Agent GPA ([arXiv 2510.08847](https://arxiv.org/html/2510.08847)): goal (the prompt
gate), plan (the skeleton gate) and action (the code gate) are checked separately, each with rubric
evidence.
- **`critic`** checks your words and earlier decisions against the artifact: was it asked for, is
  anything out of scope, is there a smaller step?
- **`gate-reviewer`** has two layers, mechanical checks first (Prop 3.2):
  1. **Mechanical:** tests, the type check over `.check.ts`, the mutation score of the tester's tests,
     and **erosion**: the share of cyclomatic complexity in functions with CC > 10.
  2. **LLM:** a yes/no checklist plus a rubric scored 0–2, with evidence for every score. Any "no" or
     any 0 sends the work back. Each note names the failing component, and only that component is
     reworked (Prop 3.1).
- **The skeleton gate also scores** composability (whether parts can be built in parallel),
  observability (whether every intermediate value is reachable through an interface) and terseness.

## 5. Why each choice

| Choice | Reason |
|---|---|
| Skeleton before tests and code | Thm 2.1: tests only make sense against a fixed structure |
| Code-like `spec/`, not a design doc | Experiments: stubs and contracts beat prose architecture |
| Terse contracts, complex functions first | Overly detailed contracts lower accuracy (Fig. 2, 9) |
| Opus for the skeleton, Sonnet for the code | A small model is near a large one at a fraction of the cost (Fig. 5) |
| Separate tester, red on stubs | Tests derived from the code check nothing; red proves they constrain behaviour |
| Local tests per interface | Thm 2.2: exponentially fewer tests than end-to-end |
| Frozen skeleton branch | One fixed reference: agents rely on it, not on memory |
| Parts only when contracts compose | Thm 2.4: otherwise parallel parts conflict at the seams |
| Mechanical checks before the LLM gate | Prop 3.2: an informal judge only helps when it errs rarely |
| Per-component rework | Prop 3.1: the retry cost adds instead of multiplying |
| Your yes on the prompt and the skeleton | You control the structure, the step where your judgement adds the most |

## References

- Golatkar, Achille, Zabounidis et al. *Skeleton Coding: Program Structure as a Specification for
  Agents*. arXiv:2610.38214. https://arxiv.org/html/2610.38214v1
- Jia, Huang, Vytla et al. *What Is Your Agent's GPA? A Framework for Evaluating Agent Goal-Plan-Action
  Alignment*. arXiv:2510.08847. https://arxiv.org/html/2510.08847
