---
description: Run a coding task through the skel pipeline (context, prompt gate, skeleton, tests, code, gate, ship)
argument-hint: <issue id or task text>
allowed-tools: Bash(skel code*), Bash(skel describe*), Bash(skel config get*), Read, Glob, Grep, Agent
---

<objective>
Run this task through the skel cycle, from the issue to the delivery report, stopping at the user's
yes points: $ARGUMENTS
</objective>

<execution_context>
@~/.claude/skel/workflows/task.md
@~/.claude/skel/references/policy.md
</execution_context>

<process>
Follow ~/.claude/skel/workflows/task.md from step 0. It names the workflow to load at each step
(prompt, skeleton, implement, gate, ship); read each one when you reach it, and the references it
points to when you need them.
</process>
