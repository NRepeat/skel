---
description: Drop a task completely — its agents, branches and tracker state
argument-hint: <task id>
---

The user drops task $ARGUMENTS. With `skel code` (JavaScript on stdin; `skel code --types` lists the API):
1. Find its agents in the task's workspace with `orch.agents`: `<id>`, `<id>-skeleton`, `<id>-tests`, `<id>-<part>`.
2. Remove each with `orch.clean({ workspace, id, force: true })`. The archive stays in the workspace.
3. Run `orch.setState({ id, step: 'dropped' })`, unless the tracker adapter is `none`.
4. If a PR is open, do not close it. Name it, and ask the user whether to close it.

Report what was removed, in one line per agent.
