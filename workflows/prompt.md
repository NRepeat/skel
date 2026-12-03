# Workflow: prompt (GPA goal)

Write the coding agent's prompt, gate it, get the user's yes. Snippets run as in `task.md`.

## 1. Tracker step `prompt`

```js
const id = '<ID>'
const cfg = await skel.config()
if (cfg.tracker.adapter !== 'none') await skel.setState({ id, step: 'prompt' })
return await skel.state({ id, set: { phase: 'prompt' } })
```

## 2. Write it

Fill `~/.claude/skel/templates/coder-prompt.md` from the issue, the mapping and the context of
`task.md` step 1. Rules:
- every requirement of the issue maps to a line; nothing the issue does not ask for;
- acceptance criteria a test or a browser check can prove;
- the files, modules and existing patterns to follow (the modules by their architecture-map names, and
  the existing functions to reuse that `task.md` step 1 found); the project decisions that apply;
- the bullet "Relevant files and modules: <paths>" names every file or folder the change may touch, as plain
  paths: for a small fix the approval pins them as the scope, and edits elsewhere are denied;
- no secrets; no open choice left to the coder.

Do not add the verification, skeleton or tester rules, or lessons: skel appends them to every run
(the task's lessons, or for a new task the project's 3 most common failures).

```js
const id = '<ID>'
return await skel.state({ id, set: { prompt: `<the prompt>` } })
```

## 3. Gate `prompt`

Follow `~/.claude/skel/workflows/gate.md` with STAGE `prompt`, ARTIFACT = the prompt text. On
REWORK, rewrite only the parts the notes name, save it as in step 2, and gate again.

## 4. The user's yes

Show the prompt and the gate verdict. Wait for a yes (skip when `autonomous` is set and the gate
passed). The user's corrections: apply them, save, and gate again only if they changed scope.

```js
const id = '<ID>'
await skel.approval({ id, stage: 'prompt', by: '<user | autonomous>' })
return await skel.state({ id, set: { decisions: ['<the user\'s words that decided something>'] } })
```

Exit: `approvals.prompt` set. A prompt the user rejects after the gate passed is an escape
(`~/.claude/skel/references/gates.md`, Tracking ε): `skel.escape({ id, stage: 'prompt', by: 'user' })`.
