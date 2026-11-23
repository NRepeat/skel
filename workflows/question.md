# Workflow: question (an agent asks the user)

An agent that needs a decision or access writes question.md and stops. It shows up in `skel.wait`, in
a skel-runner report (STATUS needs-user), or in the prompt context through the inbox hook. The inbox
holds only this project's agents: workspaces its projects.json maps, and, once it has task state, the
agents of its tasks. Snippets run as in `task.md`.

## 1. List the open questions

```js
return await skel.inbox()
```

Show each word for word, with the workspace and the agent id.

## 2. Mark the task Needs Input

The task id is the agent id without its `-skeleton`, `-tests` or `-<part>` suffix.

```js
const id = '<task ID>'
const cfg = await skel.config()
if (cfg.tracker.adapter !== 'none') await skel.setState({ id, step: 'question' })
const s = await skel.state({ id })
return await skel.state({ id, set: { phase: 'question', resume: s.phase === 'question' ? s.resume : s.phase } })
```

## 3. Ask the user

Word for word, with the task id. A request for access: never ask for the secret value and never send
it through `skel`; say which name the agent needs, and that granting it happens outside skel.

## 4. Send the answer

```js
const workspace = '<ws from the inbox>', agent = '<agent id from the inbox>', id = '<task ID>'
const r = await skel.answer({ workspace, id: agent, text: `<the user's answer>` })
const s = await skel.state({ id })
const cfg = await skel.config()
const step = { start: 'start', prompt: 'prompt', skeleton: 'skeleton', coding: 'coding', review: 'review' }[s.resume]
if (step && cfg.tracker.adapter !== 'none') await skel.setState({ id, step })
await skel.state({ id, set: { phase: s.resume ?? 'coding', resume: null } })
return r
```

## 5. Resume

Agent **skel-runner** again with the same PHASE as before (`state.runner`); it finds the agent in
`skel.agents` and continues from `skel.wait`.
