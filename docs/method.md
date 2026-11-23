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

## 2. What skel adds, in pieces

```
main ──┬─▶ agent/<ID>-skeleton   skeleton agent (Opus): spec/ only, then STOP
       │        │ ◀── gate (skel-critic + skel-gate) ◀── you: yes / edits
       │        │  (frozen from here on)
       │        ├─▶ agent/<ID>-tests   tester (Sonnet): tests from the contract, red on the stubs
       │        └─▶ agent/<ID>         coder (Sonnet): implements; merges the tests; makes them green
       │                 │ ◀── code gate: mechanical checks, then LLM review, per component
       └──────────────── PR ◀── reviewer loop ◀── you: ship ──▶ you merge
```

The method lives in `references/`, one piece per file; the agent reads the one it needs:

| Reference | What it holds |
|---|---|
| [contracts.md](../references/contracts.md) | the skeleton as code under `spec/`: stubs, terse contracts (`@throws`, `Ensures: WHEN … THEN …`), `spec/INVARIANTS.md` |
| [branches.md](../references/branches.md) | three agents on three branches, the freeze, `orch.skeletonUpdated`, parts only when contracts compose, small fixes |
| [tester.md](../references/tester.md) | tests from the contract only, red on the stubs, local per interface, seams end to end |
| [gates.md](../references/gates.md) | skel-critic + skel-gate, mechanical first then the LLM rubric, per-component rework, Agent GPA (goal/plan/action = prompt/skeleton/code), tracking ε |
| [models.md](../references/models.md) | Opus for the skeleton, Sonnet for the code, effort per role |
| [policy.md](../references/policy.md) | reply, status, ship, your yes points, autonomous mode, tracker, secrets |

How a task runs, step by step, is in `workflows/` (`task.md` calls the others); the artifacts the
steps fill in are in `templates/`.

### Executable contracts, a script before the LLM, and human mode

The model describes as little as it can and writes the rest as code. Each Ensures line in a stub has a
predicate in a contract file beside it (`spec/<path>.contract.ts`, Python decorators, Go `contracts.go`,
Rust `_contract.rs`), and the skeleton leaves each source file with one `@skel:begin/end` region per
function, empty. `orch.check` runs skel-check in the agent's worktree: at the skeleton, the structure and
the pairing of every Ensures and error with its predicate; at the code, the regions, the frozen spec/,
the signatures, and every predicate on the real code (fast-check / hypothesis / proptest when the repo
has them). A failure goes back to that component with the rule and the counterexample, without an LLM,
up to `policy.checkAttempts` times, as `post_conditions` do in strands-labs/ai-functions; this is Prop 3.1
and 3.2 made literal. The LLM gate then judges only what a script cannot: fit, simplicity, composability,
whether the predicates mean what the task means.

In human mode (`agents.skeleton.mode: human`, or one task) the person writes the skeleton: pseudocode with
`@requires/@ensures/@raises`, a typed signature with a docstring, or prose, in any language. The agent
only formalizes it; where a guarantee or an error name is missing it proposes the line and the person
accepts or not. skel-check holds spec/ to the accepted description 1:1.

## 3. Why each choice

| Choice | Reason |
|---|---|
| Skeleton before tests and code | Thm 2.1: tests only make sense against a fixed structure |
| Code-like `spec/`, not a design doc | Experiments: stubs and contracts beat prose architecture |
| Terse contracts, complex functions first | Overly detailed contracts lower accuracy (Fig. 2, 9) |
| Executable predicates beside the stubs, checked by a script | Prop 3.2 at ε = 0 for whatever a predicate can state; prose cannot be checked |
| Regions in the source files | The coder fills components, nothing else: per-component rework (Prop 3.1) has a mechanical boundary |
| Human mode | The person who knows the design states it; the agent formalizes without deciding |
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
