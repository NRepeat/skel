---
description: Find, read or take an issue from the tracker
argument-hint: <issue id> | find <query>
allowed-tools: Bash(skel code*), Bash(skel config get*), Read, Glob, Grep, Agent
---

<objective>
`find <query>`: list matching issues. `<issue id>`: show it and, on the user's yes, run it as a task.
Arguments: $ARGUMENTS
</objective>

<execution_context>
@~/.claude/skel/workflows/task.md
</execution_context>

<process>
- `find <query>`: `return await orch.findIssues({ query: '<query>' })` through `skel code`; one line
  each: id, state, project, title.
- `<issue id>`: `return await orch.issue({ id: '<id>' })`; show title, project, labels, state and a
  short description, and ask whether to run it. On yes, follow ~/.claude/skel/workflows/task.md.
- Tracker adapter `none`: say so and offer `skel config set tracker.adapter linear|github`.
</process>
