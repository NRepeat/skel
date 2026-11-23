---
description: Show this project's agents' open questions, and answer one
argument-hint: [<agent id> <answer>]
allowed-tools: Bash(skel code*), Read, Agent
---

<objective>
No arguments: list the open questions word for word. With `<agent id> <answer>` ($ARGUMENTS): send the
answer to that agent and resume its task. Never put a secret value in an answer.
</objective>

<execution_context>
@~/.claude/skel/workflows/question.md
</execution_context>

<process>
No arguments: ~/.claude/skel/workflows/question.md step 1. With arguments: the first word is the agent
id, the rest the user's answer; steps 2, 4 and 5.
</process>
