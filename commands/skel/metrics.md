---
description: Pipeline metrics — most failed rules, first-pass rates, rounds, models, script vs gate, ε, weekly; internal, for the user only
argument-hint: "[since <YYYY-MM-DD>] [project <name>] [json]"
allowed-tools: Bash(skel code*)
---

<objective>
Show the user the pipeline's own numbers from the task records. Internal: never into a PR, tracker or report.
</objective>

<execution_context>
@~/.claude/skel/workflows/metrics.md
</execution_context>

<process>
Follow ~/.claude/skel/workflows/metrics.md end to end. Arguments: $ARGUMENTS.
</process>
