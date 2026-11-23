---
description: The user approves shipping a task; open the PR and run the review loop
argument-hint: <task id>
---

The user approves shipping task $ARGUMENTS. Run the `task-runner` with PHASE `review` and `SHIP: yes` for it (step 5 of the orchestrator rules). Then record it with `orch.remember` and report the PR link and the review verdict.
