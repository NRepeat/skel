# Workflow: status

One `skel code --read` call (read only; nothing here changes anything):

```js
// The task an agent belongs to: <ID>-skeleton, <ID>-tests, <ID>-<part> (a part only when <ID> has state).
const taskOf = async (id) => {
  const m = id.match(/^(.*)-(skeleton|tests)$/)
  if (m) return m[1]
  const p = id.match(/^(.*)-([a-z0-9]{1,8})$/)
  if (p && (await skel.state({ id: p[1] })).phase && !(await skel.state({ id })).phase) return p[1]
  return id
}
const rows = []
for (const w of (await skel.workspaces()).filter((w) => w.status === 'running')) {
  for (const a of await skel.agents({ workspace: w.name }).catch(() => [])) {
    const task = await taskOf(a.id)
    const [s, st] = await Promise.all([skel.summary({ workspace: w.name, id: a.id }).catch(() => null), skel.state({ id: task })])
    const role = a.id === task ? 'coder' : a.id.endsWith('-skeleton') ? 'skeleton' : a.id.endsWith('-tests') ? 'tests' : 'part'
    rows.push({ workspace: w.name, task, id: a.id, role, status: s?.status ?? a.status, verified: !!s?.verified, phase: st.phase ?? null, rounds: st.rounds ?? {} })
  }
}
return rows
```

Report one line per agent: task, id, role, status, verified yes/no, phase, gate rounds. Then the open
questions (`question.md` step 1, with `skel code`: the inbox is not in the read door).
