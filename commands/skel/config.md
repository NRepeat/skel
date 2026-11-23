---
description: Show or change skel settings (policy, agents, models, effort, tracker, projects)
argument-hint: [<file>.<key> <value>] | [what you want, in words]
allowed-tools: Bash(skel code*), Bash(skel config *), Bash(skel describe*)
---

<objective>
Show or change skel's config through the CLI, which validates every change: $ARGUMENTS
</objective>

<execution_context>
@~/.claude/skel/references/policy.md
@~/.claude/skel/references/models.md
</execution_context>

<process>
- No arguments: `skel config list`, summarized in a few lines.
- `<file>.<key> <value>`: `skel config set <file>.<key> <value>`.
- A request in words ("answer in Russian, briefly", "coder on opus with high effort", "turn off the
  critic", "use GitHub issues"): map it to the keys in `skel describe`, run the matching
  `skel config set` commands, and say what changed in one line.

Then `skel doctor`; fix a failing line or tell the user what is needed.
</process>
