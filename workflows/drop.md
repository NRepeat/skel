# Workflow: drop (remove a task completely)

Snippets run as in `task.md`.

## 1. Find its agents

```js
const id = '<ID>'
const s = await skel.state({ id })
const workspace = s.workspace ?? '<ws>'
const mine = (await skel.agents({ workspace })).filter((a) => a.id === id || a.id.startsWith(`${id}-`))
return { workspace, agents: mine.map((a) => `${a.id} ${a.status}`), pr: s.pr ?? null }
```

## 2. Remove them and mark it dropped

```js
const id = '<ID>', workspace = '<ws>', ids = [/* from step 1 */]
// Throwing work away is the user's word (/skel:drop): recorded, and clean({ force }) refuses without it.
await skel.approval({ id, stage: 'drop', by: 'user' })
const out = []
for (const a of ids) out.push(`${a}: ${await skel.clean({ workspace, id: a, force: true }).catch((e) => e.message)}`)
const cfg = await skel.config()
if (cfg.tracker.adapter !== 'none') await skel.setState({ id, step: 'dropped' })
await skel.state({ id, set: { phase: 'dropped' } })
return out
```

The archive stays in the workspace.

## 3. An open PR

Do not close it. Name it, and ask the user whether to close it.

Report what was removed, one line per agent.
