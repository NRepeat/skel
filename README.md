# skel

A coding pipeline for Claude Code that puts the program's structure first. Your Claude Code
session becomes the **orchestrator**. It writes no code. It runs coding agents in Coder workspaces
and holds them to a skeleton and to tests, at gates you approve.

```
task ─▶ context ─▶ prompt ─▶ [gate] ─▶ you: yes
                                         │
          small fix ◀────────────────────┤
              │                          ▼ new logic
              │                 skeleton agent (Opus) ─▶ [gate] ─▶ you: yes
              │                          │
              ▼                          ├─▶ tester agent: tests from the contract, red on stubs
          coder agent (Sonnet) ◀─────────┘   coder agent: on the frozen skeleton, makes them green
              │
              ▼
   [gate: mechanical checks, then LLM review] ─▶ you: yes ─▶ PR ─▶ review loop ─▶ you merge
```

**Why the skeleton first?** A coding agent picks the program's structure itself, and how many tests
it takes to pin down the right program depends on that structure. Under a weak structure each test
rules out one wrong program; under a strong one it rules out half. So you fix the structure up front:
stubs, signatures, short contracts (`@throws`, `Ensures: WHEN … THEN …`) and cross-module
invariants. You review it, and the agents implement and test against it. This follows *Skeleton
Coding* (arXiv 2610.38214): structural specifications cut test error about in half against the best
behavioral ones, and let a small model come close to a large one at a fraction of the cost.

## What you get

- **Agents**
  - `critic`: checks every plan against your words and your earlier decisions.
  - `gate-reviewer`: a checklist plus a 0–2 rubric, with evidence for every score.
  - `task-runner`: drives one task through the phases.
- **MCP server `skel`**
  - A Code Mode tool: the model writes JavaScript against a typed `orch` API.
  - The code runs in a Docker sandbox with no network, no files and no environment.
  - Coder credentials stay outside the sandbox.
  - `skel-read` is the same tool restricted to read-only calls, for reviewers.
- **Task memory**
  - Finished tasks go into sqlite-vec with local multilingual embeddings, plus keyword search.
  - New tasks start from similar past ones.
- **Commands**
  - `/skel:task`, `/skel:status`, `/skel:inbox`, `/skel:ship`.
  - An inbox hook brings agents' questions into your session.
- **Optional:** Delta, which syncs the agents' sessions to one sidebar with one thread per agent.

## Requirements

- Claude Code, Node ≥ 22.6, Docker (for the sandbox), git.
- A Coder deployment. One workspace per repo runs the agents (`workspace/setup.sh` prepares it).
- In each workspace: Claude Code (logged in), `gh` (logged in) and git.

## Install

```bash
cd your-orchestrator-folder        # any folder you will run Claude Code in
npx skel --dry-run                 # see every step first
npx skel                           # install into ./.claude (or --global for ~/.claude)
```

The installer:
- copies the server to `./.skel/mcp` and builds the sandbox image;
- writes `./.skel/config.json`;
- adds the agents, the commands and the rules (imported from `./CLAUDE.md`);
- registers both MCP servers and the inbox hook.

With `--global` it does not edit your `~/.claude/CLAUDE.md`; it prints the one import line to add.

Then:
1. Edit `.skel/config.json`: map your projects to Coder workspaces and repos.
2. Prepare each workspace once (see `docs/workflow.md`).
3. Restart Claude Code in the folder, then run `/skel:task <issue id or description>`.

Remove it with `npx skel --uninstall`.

## How to work with it

See [docs/workflow.md](docs/workflow.md).

## Status

0.1, private. The backend is Coder only.

Next:
- a `local` backend (git worktrees and Claude on your own machine);
- GitHub Issues as a tracker;
- evals from strands-agents/evals for the gate metrics;
- a public release.
