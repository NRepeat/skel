---
description: Architecture report — modules, erosion, cross-module edges, cycles, leaks, trend; proposes, never changes code
argument-hint: "[<workspace>]"
allowed-tools: Bash(skel *), Read
---

<objective>
Report the repo's architecture against .skel/architecture.json and propose fixes; the user decides.
</objective>

<execution_context>
@~/.claude/skel/workflows/arch.md
</execution_context>

<process>
Follow ~/.claude/skel/workflows/arch.md end to end. Workspace: $ARGUMENTS, else the project's only one (ask when there are several).
</process>
