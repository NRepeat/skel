---
description: Show the agents' open questions, and answer one
argument-hint: [<agent id> <answer>]
---

With no arguments: list `orch.inbox()` word for word, with workspace and agent id for each question.

With arguments `$ARGUMENTS`: the first word is the agent id, the rest is the user's answer. Send it with `orch.answer` to the workspace that the inbox shows for that id, then resume that task as the orchestrator rules say. Never put a secret value in an answer.
