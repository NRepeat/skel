---
description: Show every skel agent and where each task stands
---

With one `mcp__skel__code` call:
1. Read `orch.workspaces()`.
2. For every running workspace, read `orch.agents()`.
3. For each agent, read `orch.summary()`.

Report one line per task: id, agent role (skeleton, tests, coder), status, verified yes/no, open question yes/no. Then list the open questions from `orch.inbox()`.
