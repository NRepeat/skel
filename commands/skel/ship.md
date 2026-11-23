---
description: The user approves shipping a task; open the PR and run the review loop
argument-hint: <task id>
allowed-tools: Bash(skel code*), Read, Agent
---

<objective>
The user approves shipping task $ARGUMENTS: open the PR, run the review loop, report the PR link and
the verdict.
</objective>

<execution_context>
@~/.claude/skel/workflows/ship.md
@~/.claude/skel/references/policy.md
</execution_context>

<process>
Follow ~/.claude/skel/workflows/ship.md end to end, with approvals.ship = 'user'.
</process>
