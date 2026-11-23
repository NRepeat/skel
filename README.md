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

- **Agents** (prefixed `skel-`, like GSD's `gsd-*`, so they never clash with your own `critic.md`)
  - `skel-critic`: checks every plan against your words and your earlier decisions.
  - `skel-gate`: a checklist plus a 0–2 rubric, with evidence for every score.
  - `skel-runner`: drives one task through the phases.
- **The method as files, laid out like GSD** (thin commands load workflows; workflows name the exact
  `skel code` snippet or agent for each step):
  ```
  ~/.claude/skel/
  ├── rules/ORCHESTRATOR.md   role and hard rules; the one import in your CLAUDE.md
  ├── workflows/              task (the whole cycle) · prompt · skeleton · tests · implement · gate
  │                           ship · question · setup · drop · handoff · status
  ├── references/             contracts · branches · tester · gates · models · policy
  ├── templates/              skeleton.d.ts · skeleton.go · INVARIANTS.md · coder-prompt.md
  │                           agent-summary.md · delivery-report.md · handoff.md
  └── core/ bin/ workspace/ docs/ examples/
  ```
- **Task state in files:** `.skel/tasks/<id>/state.json` (phase, agents, prompt, approvals, rounds per
  gate, PR, links) and `gates.jsonl` (one line per gate round), through `orch.state` and
  `orch.recordGate`. A task resumes from its state.
- **Code Mode: `skel code`** (no MCP server; markdown and a CLI only, like GSD)
  - The model pipes JavaScript against a typed `orch` API into `skel code`; `skel code --types` prints the API.
  - The code runs in a Docker sandbox with no network, no files and no environment.
  - Coder credentials stay in the CLI process, outside the sandbox, and are never printed.
  - `skel code --read` allows only the read-only calls, for reviewers.
- **Commands**
  - `/skel:task`, `/skel:issue`, `/skel:status`, `/skel:inbox`, `/skel:ship`, `/skel:drop`, `/skel:handoff`, `/skel:config`.
  - An inbox hook brings this project's agents' questions into your session (only workspaces its
    `.skel/projects.json` maps, and only its tasks' agents once it has task state).
- **CLI `skel`:** setup and config only (install, uninstall, init, config, sync, doctor, local,
  workspace, tracker, describe), plus `code`, the one door to the agents. Pipeline steps are not
  subcommands; they are `orch` calls inside `skel code`.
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
- the runtime in `~/.claude/skel/`: the orch API and its sandbox (`core/`, no dependencies), the
  local agent scripts (`bin/`), `workspace/`, the rules, `workflows/`, `references/`, `templates/`,
  the docs and the config examples;
- the sandbox image `orch-sandbox` (when Docker is there);
- the commands in `~/.claude/commands/skel/` and the agents `skel-critic`, `skel-gate`, `skel-runner`
  in `~/.claude/agents/`. Every path in that markdown is written as `~/.claude/skel/…`; with `--local`
  the installer renders it as `.claude/skel/…`. Agents installed under the old names (`critic.md`,
  `gate-reviewer.md`, `task-runner.md`) are removed, but only when they carry skel's mark;
- the permission `Bash(skel *)` and the inbox hook in `~/.claude/settings.json`.

It does not edit `~/.claude/CLAUDE.md`. Projects opened afterwards need no restart; only sessions
already open do. `skel code` and the hook find a project's config from the folder Claude Code runs
in (the nearest `.skel/`); outside a skel project the hook does nothing. `skel` must be on PATH
(step 1), since the agents call it.

Earlier versions served `orch` as the MCP servers `skel` and `skel-read`. `skel install` and
`skel uninstall` remove those registrations and their `mcp__skel__code` / `mcp__skel-read__code`
permissions.

**Optional: keep the orchestrator off Coder.** To make `skel code` the only way the session reaches
Coder, deny the Coder CLI in `~/.claude/settings.json` (skel does not add this for you):

```json
{ "permissions": { "deny": ["Bash(coder *)"] } }
```

`skel code` still works: it runs `coder` from its own process, not through Claude Code's Bash tool.

**Trade-off of a CLI instead of MCP:** a subagent's Bash cannot be limited per command. So the
skel-gate keeping to `skel code --read` is a written rule in its prompt plus the `--read` flag,
not a tool restriction as the read-only MCP server was.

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

- [docs/method.md](docs/method.md): the method (Skeleton Coding) as an overview, and why each choice
  was made; the pieces are in [references/](references/).
- [workflows/task.md](workflows/task.md): the cycle the orchestrator runs, step by step.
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
- **Task memory** (vector search over past tasks) was removed until its value is measured.

Next:
- built-in Codex and Gemini runtimes, and a Jira tracker;
- evals from strands-agents/evals for the gate metrics;
- a public release.

## References

- Golatkar, Achille, Zabounidis et al. "Skeleton Coding: Program Structure as a Specification for
  Agents", arXiv:2610.38214, https://arxiv.org/html/2610.38214v1. The method skel implements.
- Jia, Huang, Vytla et al. "What Is Your Agent's GPA? A Framework for Evaluating Agent Goal-Plan-Action
  Alignment", arXiv:2510.08847, https://arxiv.org/html/2510.08847. The basis of the gate design: goal,
  plan and action are judged separately, by reference-free LLM judges with rubrics backed by evidence.
