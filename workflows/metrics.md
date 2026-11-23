# Workflow: metrics (the pipeline's own numbers)

From the task records in `<SKEL_HOME>/tasks/*/gates.jsonl`: every gate round, counted check and escape.
**Internal.** Show them only here, when the user asks. Never put a number or a lesson into a PR, a
tracker status, summary.md / public.md, a delivery report or anything the client sees. Snippets run as in
`task.md`.

## 1. Run it

```js
const since = undefined     // '<YYYY-MM-DD>' from the arguments, else all records
const project = undefined   // '<project>' from the arguments (state.project, else the workspace)
const format = undefined    // 'json' when the user asked for an export: also writes <SKEL_HOME>/metrics/metrics-<date>.json
return await skel.metrics({ since, project, format })
```

No records yet (`records: 0`): say so in one line and stop.

## 2. Report

Short, in this order; rates as percentages, `null` as "n/a":
1. One line: tasks, records, the window (`since`), the project; the export file when written.
2. Rules, worst first (`rules`, at most 10): `rule — failures in tasks; by stage; by model`; by project only
   when there is more than one.
3. Stages (`stages`): per prompt / skeleton / code, the gate's first-pass rate, the check's first-pass rate,
   mean rounds and checks, and how often it went to the user (`gateToUser`, `checkToUser`).
4. Roles and models (`roles`): one line per role, model and effort: check and gate pass rates, mean check
   time. Cost: not recorded (no token data from the agent runs); say so once if asked.
5. Script vs gate (`disagreement`): of `compared` rounds, how often the script passed and the gate said
   REWORK, and how often the script failed and the gate said PASS.
6. ε per gate (`epsilon`): escapes / passes. Where it is not well below the stage's rework rate, the LLM
   layer is not helping there (`references/gates.md`, Tracking ε).
7. Weekly (`weekly`): one row per week, oldest first, so before/after reads top to bottom.

Then stop. Proposals (a contract to tighten, a rule for `.skel/prompts/<role>.md`) only if the user asks;
the session-end step in `handoff.md` makes them.
