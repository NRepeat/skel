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

On top of the paper, skel runs three agents on three branches:
- **skeleton**: frozen once you approve it;
- **tester**: writes tests from the contract only, and they must fail on the stubs;
- **coder**: builds on the frozen skeleton and may not change the specs or the tests.

There is a gate at every stage. The full method, the paper's results, our additions and why each choice
was made are in **[docs/method.md](docs/method.md)**.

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
  - `/skel:task`, `/skel:issue`, `/skel:status`, `/skel:inbox`, `/skel:ship`, `/skel:drop`, `/skel:handoff`, `/skel:config`.
  - An inbox hook brings agents' questions into your session.
- **CLI `skel`:** install, config, doctor and workspace setup. The orchestrator runs it too.
- **Optional:** Delta, which syncs the agents' sessions to one sidebar with one thread per agent.

## Requirements

- Claude Code, Node ≥ 22.6, Docker (for the sandbox), git, `gh` (logged in, for PRs).
- Where the agents run, per repo (you can mix both):
  - **Local**, on your machine: `skel local add <name> <path to clone>`. It needs `dtach`, and installs
    it with brew or apt. Agents work in `~/agents/<id>` with your own Claude Code login.
  - **Coder**: one workspace per repo, prepared once with `skel workspace setup <workspace>`. Each
    workspace needs Claude Code (logged in), `gh` (logged in) and git.

## Install

Like GSD: one install per machine into `~/.claude`, and each project holds only its config.

```bash
# 1. the CLI: from a clone (`npm link`), or `npm i -g` from the package
git clone <skel repo> && cd skel && npm link

# 2. once per machine
skel install --dry-run               # see every step first
skel install                         # into ~/.claude (--local: into ./.claude, this folder only)

# 3. per project, in its folder
skel init                            # ./.skel/ config + one import line in ./CLAUDE.md
claude                               # then run /skel:setup
```

`skel install` puts everything under `~/.claude` and touches no project:
- the runtime in `~/.claude/skel/`: the MCP server (`mcp/`, its dependencies installed once), the
  local agent scripts (`bin/`), `workspace/`, the rules, the docs and the config examples;
- the sandbox image `orch-sandbox` (when Docker is there);
- the commands in `~/.claude/commands/skel/` and the agents in `~/.claude/agents/`;
- the MCP servers `skel` and `skel-read` (user scope) and the inbox hook in `~/.claude/settings.json`.

It does not edit `~/.claude/CLAUDE.md`. Projects opened afterwards need no restart; only sessions
already open do. The MCP server and the hook find a project's config from the folder Claude Code runs
in (the nearest `.skel/`); outside a skel project the hook does nothing.

`skel init` writes `./.skel/{projects,agents,tracker,policy}.json` and `./.skel/prompts/`, and adds
`@~/.claude/skel/rules/ORCHESTRATOR.md` to `./CLAUDE.md`. No code goes into the project.
`/skel:setup` then walks you through the config. `skel uninstall` removes the install and keeps every
project's `.skel/`.

## Configure

Settings live in four files in the project's `.skel/` (`skel config path`; `SKEL_HOME` overrides it):

| File | What it holds |
|---|---|
| `projects.json` | which workspace and repo each project uses, and preview links |
| `agents.json` | per role (skeleton, coder, tester, critic, gate, reviewer): runtime (`claude` or any CLI agent via `custom`), model, effort, on/off, extra prompt |
| `tracker.json` | `linear`, `github` or `none`, and how pipeline steps map to tracker states |
| `policy.json` | how far "go" ships (`pr` or `merge`), when status is posted, reply language and style, the agents' language |

- **Change a setting:** `skel config set <file>.<key> <value>`. It validates and refuses a bad value.
  Or say it in words with `/skel:config`, for example "coder on opus, high effort".
- **Add instructions to a role:** put them in `.skel/prompts/<role>.md`.
- **Add rules for one repo:** put them in `SKEL.md` at the repo's root; the coding agents read it.
- **For an agent:** `skel describe` prints the guide the orchestrator agent itself reads.

## How to work with it

- [docs/method.md](docs/method.md): the method (Skeleton Coding), the three agents and branches, the
  gates, and why each choice was made.
- [docs/workflow.md](docs/workflow.md): a task step by step, and what you do at each step.
- [docs/agent-guide.md](docs/agent-guide.md): the guide the orchestrator agent reads (`skel describe`).

## Status

0.1, private.
- **Backends:** local (this machine) and Coder.
- **Agent runtimes:** `claude` and `custom`, which is any CLI agent with a prompt-file flag.
- **Trackers:** Linear, GitHub Issues and none.
- **Known limit of local:** agents load your user-level Claude Code settings, including your
  `~/.claude/CLAUDE.md` and MCP servers. Keep orchestrator-only rules in the project's CLAUDE.md, which
  is what `skel init` does.

Next:
- built-in Codex and Gemini runtimes, and a Jira tracker;
- evals from strands-agents/evals for the gate metrics;
- a public release.
