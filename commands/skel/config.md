---
description: Show or change skel settings (policy, agents, models, effort, tracker, projects)
argument-hint: [<file>.<key> <value>] | [what you want, in words]
---

`$ARGUMENTS`

- No arguments: run `skel config list` and summarize it in a few lines.
- `<file>.<key> <value>`: run `skel config set <file>.<key> <value>`.
- A request in words, such as "answer in Russian, briefly", "coder on opus with high effort", "turn
  off the critic" or "use GitHub issues": map it to the keys in `skel describe`, run the matching
  `skel config set` commands, and say what changed in one line.

Then run `skel doctor`. If a line fails, fix it or tell the user what is needed.
