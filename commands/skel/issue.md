---
description: Find, read or take an issue from the tracker
argument-hint: <issue id> | find <query>
---

`$ARGUMENTS`

- `find <query>`: list `orch.findIssues({ query })`, one line each: id, state, project, title.
- `<issue id>`: show `orch.issue({ id })` (title, project, labels, state, short description) and ask whether to run it. On yes, follow `/skel:task <id>`.

With tracker adapter `none`, say so and offer `skel config set tracker.adapter linear|github`.
