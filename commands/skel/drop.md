---
description: Drop a task completely — its agents, branches and tracker state
argument-hint: <task id>
allowed-tools: Bash(skel code*)
---

<objective>
The user drops task $ARGUMENTS: remove its agents, mark it dropped, and name any open PR.
</objective>

<execution_context>
@~/.claude/skel/workflows/drop.md
</execution_context>

<process>
Follow ~/.claude/skel/workflows/drop.md end to end.
</process>
