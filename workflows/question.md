# Workflow: question (an agent asks the user)

An agent that needs a decision or access writes question.md and stops. It shows up in `orch.wait`, in
a skel-runner report (STATUS needs-user), or in the prompt context through the inbox hook. The inbox
holds only this project's agents: workspaces its projects.json maps, and, once it has task state, the
agents of its tasks. Snippets run as in `task.md`.

## 1. List the open questions

```js
return await orch.inbox()
```

Show each word for word, with the workspace and the agent id.

## 2. Mark the task Needs Input

The task id is the agent id without its `-skeleton`, `-tests` or `-<part>` suffix.

```js
const id = '<task ID>'
const cfg = await orch.config()
if (cfg.tracker.adapter !== 'none') await orch.setState({ id, step: 'question' })
const s = await orch.state({ id })
return await orch.state({ id, set: { phase: 'question', resume: s.phase === 'question' ? s.resume : s.phase } })
```

## 3. Ask the user

Word for word, with the task id. A request for access: never ask for the secret value and never send
it through `orch`; say which name the agent needs, and that granting it happens outside skel.

## 4. Send the answer

```js
const workspace = '<ws from the inbox>', agent = '<agent id from the inbox>', id = '<task ID>'
const r = await orch.answer({ workspace, id: agent, text: `<the user's answer>` })
const s = await orch.state({ id })
const cfg = await orch.config()
const step = { start: 'start', prompt: 'prompt', skeleton: 'skeleton', coding: 'coding', review: 'review' }[s.resume]
if (step && cfg.tracker.adapter !== 'none') await orch.setState({ id, step })
await orch.state({ id, set: { phase: s.resume ?? 'coding', resume: null } })
return r
```

## 5. Resume

Agent **skel-runner** again with the same PHASE as before (`state.runner`); it finds the agent in
`orch.agents` and continues from `orch.wait`.
