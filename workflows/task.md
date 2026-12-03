# Workflow: task (the whole cycle)

Runs one task from the issue to the delivery report, by calling the other workflows in order. It stops
at the user's yes points (`~/.claude/skel/references/policy.md`) unless autonomous mode is on.

**How to run a snippet.** Every `js` block below is the body of an async function for `skel code`.
Run it in Bash as `skel code <<'EOF'` … `EOF`; give a call that waits `timeout: 600000`. Replace the
`'<ID>'`-style constants at the top; keep the rest. `skel code --types` lists the whole API. If `skel`
is missing or `skel doctor` fails on the install, stop and ask the user to run `skel install`. You
may look anywhere (`coder`, `ssh`, `git`, the Coder MCP server); act on agents only through `skel code`.

**Tracker.** Every `skel.setState` in the snippets is guarded with
`if (cfg.tracker.adapter !== 'none')`: with no tracker, tasks come as plain text and have no state
there. Status changes only, never comments.

**State** lives in `<SKEL_HOME>/tasks/<ID>/state.json` (`skel.state`). The fields the workflows use:
`phase` (start | prompt | skeleton | coding | question | review | done | dropped), `kind` (new-logic |
small-fix), `workspace`, `repo`, `base`, `model`, `prompt` (the approved text), `decisions` (the
user's, as quotes), `approvals` ({ prompt, skeleton, ship, drop }: { at, by: 'user' | 'autonomous', sha
for the skeleton }, written only by `skel.approval` right after the user's yes: the hard gate), `autonomous`,
`runner` (the last skel-runner PHASE), `parts`, `seams`, `pr`, `link`, `rounds` and `verdicts` (from
`skel.recordGate`), `skeletonMode` ('agent' | 'human', overrides the config), `checks` (from
`skel.check`: per stage, passed and failed attempts per component), `scope` (the files the coder may change,
from the approval), `waiting` and `answered` (from `skel.answer`). Each method is allowed only at its phase, and a
phase opens only after its approval: a refusal names what is missing. Beside it, `gates.jsonl`: one line per
gate round, counted check and escape (`skel.escape`), the source of `skel.lessons` and `skel.metrics`.

## 0. Resume or start

```js
const id = '<ID>'
return await skel.state({ id })
```

- It has a `phase`: continue at the step for it (prompt -> 3, skeleton -> 5, coding -> 6, review -> 8,
  question -> `question.md`, done / dropped -> say so and stop).
- Only `{ id }`: a new task, step 1.
- Plain text instead of an issue id: pick a short id (`T-<MMDD>-<word>`) and use it everywhere.

## 1. Context (tracker step `start`)

```js
const id = '<ID>'
const cfg = await skel.config()
const issue = cfg.tracker.adapter === 'none' ? null : await skel.issue({ id })
if (issue) await skel.setState({ id, step: 'start' })
const title = issue?.title ?? '<the first line of the user\'s task text>'
await skel.state({ id, set: { phase: 'start', title, project: issue?.project ?? null, url: issue?.url ?? null } })
return { issue, projects: cfg.projects, repos: cfg.repos, preview: cfg.preview, local: cfg.local, agents: cfg.agents, policy: cfg.policy }
```

The rest of the context: the project's DECISIONS.md (and CLAUDE.md) when present, and codegraph for
the area if a local index exists (`policy.codegraph`; your codegraph tools, or `codegraph query <term> -p
<repo>` / `codegraph explore <words> -p <repo>` in Bash): name the modules the task touches, and the existing
functions it may reuse. With an architecture map (`config().architecture`), name those modules as the map
does. Nothing else.

## 2. Map it

From `projects` (the single source of the mapping) and the issue's labels:
- project -> workspace; for a multi-repo project, a repo label -> workspace (first entry = default);
- `hard` -> model `opus` (the coder only);
- `preview` -> base = `preview[workspace]`; **null means do not start**: tell the user and stop.

```js
const id = '<ID>'
return await skel.state({ id, set: { workspace: '<ws>', repo: '<repo or null>', base: '<base or null>', model: '<opus or null>' } })
```

## 3. Prompt

Follow `~/.claude/skel/workflows/prompt.md`. Exit: the prompt is approved (`approvals.prompt` set).

## 4. Choose the phase, mechanically

Any new exported function, module, type or data shape is **new logic**. When unsure, new logic. A
change to existing code only is a **small fix**.

```js
const id = '<ID>'
return await skel.state({ id, set: { kind: '<new-logic | small-fix>' } })
```

## 5. Skeleton (new logic only)

Who writes it: `agents.skeleton.mode` (default `agent`). The user can override it for this task at any
point before the skeleton starts: "I'll write the skeleton" / "сам опишу функции" ->
`skel.state({ id, set: { skeletonMode: 'human' } })`; "you design it" -> `'agent'`.

Follow `~/.claude/skel/workflows/skeleton.md`. Exit: `approvals.skeleton` set.

## 6. Tests and code

Follow `~/.claude/skel/workflows/implement.md` (it starts the tester too, `tests.md`). Exit: skel-runner
reports `done-verified`.

## 7. Code gate

Follow `~/.claude/skel/workflows/gate.md` with STAGE `code`. Exit: passed, or brought to the user.
Then ask the user for the ship yes (unless autonomous).

## 8. Ship

Follow `~/.claude/skel/workflows/ship.md`. Exit: the PR is open and the review loop has ended.

## 9. Close and report

```js
const id = '<ID>'
return await skel.state({ id, set: { phase: 'done' } })
```

Then report with `~/.claude/skel/templates/delivery-report.md`: gate verdicts, rounds used, PR link.

At any point an agent question pauses the task: `~/.claude/skel/workflows/question.md`.
