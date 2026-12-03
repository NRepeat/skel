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

The model describes as little as it can and writes code. Every guarantee in a stub is an executable
predicate beside it (TypeScript `contract({ requires, ensures, throws })`, Python `@requires` /
`@ensures` / `@raises`, Go and Rust predicate functions), and the source files come with one
`@skel:begin/end` region per function for the coder to fill. A script, `skel-check` (`skel.check`),
checks the skeleton and then runs every predicate on the code before any LLM judges it. A failure goes
back to that one component with its counterexample, as `post_conditions` do in strands-labs/ai-functions.
You can also write the skeleton yourself (human mode): describe the functions in pseudocode, a typed
signature with a docstring or prose, in your own language, or just tell the orchestrator what they do
(it drafts the pseudocode for you to confirm), and the agent only formalizes it.

The skeleton agent designs signatures by two references distilled from refactoring.guru,
[functions.md](references/functions.md) and [patterns.md](references/patterns.md), and searches the code
for an existing function before declaring a new one; skel-check enforces their mechanical rules
(F-params, F-flag, F-magic, F-sentinel, F-dup, P-named, …). An optional architecture map
(`.skel/architecture.json`, preset `modular`, `fsd` or `custom`, [architecture.md](references/architecture.md))
is the project's own skeleton: modules talk only through their public surface, no cycles, no IO in
`domain/`. skel-check holds both the skeleton and the code to it, and `/skel:arch` reports the whole repo.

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
  │                           ship · question · setup · drop · handoff · status · arch
  ├── references/             contracts · functions · patterns · architecture · branches · tester · gates
  │                           models · policy
  ├── templates/              skeleton.d.ts/.contract.ts/.impl.ts · skeleton_contract.py · skeleton.go
  │                           contracts.go · skeleton.rs · skeleton_contract.rs · skeleton.pseudo.md
  │                           INVARIANTS.md · ARCHITECTURE.md · coder-prompt.md · agent-summary.md
  │                           delivery-report.md · handoff.md
  └── core/ bin/ workspace/ docs/ examples/
  ```
- **Task state in files:** `.skel/tasks/<id>/state.json` (phase, agents, prompt, approvals, rounds per
  gate, PR, links) and `gates.jsonl` (one line per gate round), through `skel.state` and
  `skel.recordGate`. A task resumes from its state.
- **Memory, `.skel/skel.db`** (git-ignored; `node:sqlite` only, no vectors, models or downloads)
  - Units with a known outcome: an agent's decision and what became of it, a gate verdict with its rules, an error
    and the call that worked (from the trace), a question and its answer. Each has exact keys (file, module,
    component, rule, contract label, role; codegraph symbols when `policy.codegraph`) and a transcript link.
  - skel writes them (gates, answers, ship, clean, done) and searches them: exact keys first, then full text. The
    model never queries it: the matches come with a new agent's task, a rework, an agent's question and the judges.
    Anything that looks like a secret is not stored.
  - The session extract: when a stage of a task has ended, the Stop hook asks the orchestrator for its decisions,
    failures, the user's words and open questions; `skel.extract` checks the quotes and every reference. After a
    compaction the task state and the last extract come back word for word.
- **Control, no LLM:** a coding agent's file edits are held to the approved scope (PreToolUse hook), `skel.check`
  fails on a file outside it however it was written, and each `skel.*` call is allowed only at its stage.
- **Code Mode: `skel code`** (no MCP server; markdown and a CLI only, like GSD)
  - The model pipes JavaScript against a typed `skel` API into `skel code`; `skel code --types` prints the API.
  - The code runs in a sandbox with no network, no files and no environment, picked by
    `policy.sandbox`: `auto` (the default) or `deno` — Deno with no permissions on this machine — or
    `off`. No Docker.
  - `off` runs the code in `node:vm` inside skel with only `skel` and `console` visible. **vm is not a
    security boundary**: code can reach the skel process through the objects it is handed, so with
    `off` the one-door rule rests on trusting the model. Choose it only where Deno cannot run.
  - Coder credentials stay in the CLI process, outside the sandbox, and are never printed.
  - `skel code --read` allows only the read-only calls, for reviewers.
- **Commands**
  - `/skel:task`, `/skel:issue`, `/skel:status`, `/skel:inbox`, `/skel:ship`, `/skel:drop`, `/skel:handoff`, `/skel:config`, `/skel:arch`.
  - An inbox hook brings this project's agents' questions into your session (only workspaces its
    `.skel/projects.json` maps, and only its tasks' agents once it has task state).
- **CLI `skel`:** setup and config only (install, uninstall, init, config, sync, doctor, local,
  workspace, tracker, describe), plus `code`, the one door to the agents. Pipeline steps are not
  subcommands; they are `skel` calls inside `skel code`.
- **Optional:** Delta, which syncs the agents' sessions to one sidebar with one thread per agent.

## Requirements

- Claude Code, Node ≥ 22.13 (`node:sqlite`), git, `gh` (logged in, for PRs). No Docker: the sandbox is Deno,
  which `skel install` brings as the npm package `deno` (no sudo).
- Where the agents run, per repo (you can mix both):
  - **Local**, on your machine: `skel local add <name> <path to clone>`. It needs `dtach`, and installs
    it with brew or apt. Agents work in `~/agents/<workspace>/<id>` with your own Claude Code login.
    **A local agent is not isolated from your account:** it runs as you, so it can read your Keychain
    items, `~/.ssh`, and any file you can. skel narrows only its environment (an allow-list), the env
    files it gets (`env_files`) and what it may change in your Claude config; use Coder for isolation.
  - **Coder**: one workspace per repo, prepared once with `skel workspace setup <workspace>`. Each
    workspace needs Claude Code (logged in), `gh` (logged in) and git.

## Install

Like GSD: one install per machine into `~/.claude`, and each project holds only its config.

```bash
# 1. the CLI: from a clone (`npm link`), or `npm i -g` from the package
git clone <skel repo> && cd skel && npm link

# 2. once per machine
skel install --dry-run               # see every step first
skel install                         # asks five questions, then installs

# 3. per project, in its folder
skel init                            # ./.skel/ config + one import line in ./CLAUDE.md
claude                               # then run /skel:setup
```

In a terminal, `skel install` asks, one line each, Enter takes the default:
1. **Where:** this machine, `~/.claude` (default), or this project only, `./.claude`.
2. **Tracker:** none (default), linear or github. For Linear it offers to store the API key in the
   macOS Keychain right away (`skel tracker key`: typed, never echoed).
3. **Sandbox:** auto (default: Deno with no permissions) or off.
4. **Who writes the skeleton:** the skeleton agent (default), or you (human mode: you describe the
   functions, the agent formalizes them; `docs/workflow.md`, "Writing the skeleton yourself"). Any
   task can still switch.
5. **codegraph:** yes (default) or no. Yes installs [codegraph](https://github.com/colbymchenry/codegraph)
   (`@colbymchenry/codegraph`) into the runtime (`~/.claude/skel/tools`, no sudo, never into a
   project): agents index their worktree, search it before declaring a function, and get its MCP
   server; `skel workspace setup` installs it in Coder workspaces too (`policy.codegraph`).

Flags answer them instead: `--global` / `--local`, `--tracker <none|linear|github>`,
`--sandbox <auto|deno|off>`, `--skeleton <agent|human>`, `--codegraph <yes|no>`; `--yes` (or no
terminal, as in CI) takes the defaults for the rest. Example: `skel install --local --yes --tracker none --sandbox deno`.

The tracker, sandbox, skeleton and codegraph answers are defaults for projects: there is no project at install
time, so they go to `~/.claude/skel/defaults/{tracker,policy,agents}.json`, and `skel init` copies those instead of
the examples when it creates a project's `.skel/`. A `--local` install into a folder that already
has `.skel/` also writes the answers given into it. Change one project later with
`skel config set tracker.adapter …` / `skel config set policy.sandbox …`. Without an answer, a
reinstall keeps the saved defaults. The sandbox answer is also the machine's own default, in
`~/.skel/machine.json`: what every project gets until you trust its own value (below).

`skel install` puts everything under `~/.claude` and touches no project:
- the runtime in `~/.claude/skel/`: `BRIEF.md` (the whole system in one page for agents), the skel
  API and its sandbox (`core/`, with the npm package `deno` installed into `core/node_modules`), the
  local agent scripts (`bin/`), `workspace/`, the rules, `workflows/`, `references/`, `templates/`,
  the docs, the config examples and `defaults/`;
- the commands in `~/.claude/commands/skel/` and the agents `skel-critic`, `skel-gate`, `skel-runner`
  in `~/.claude/agents/`. Every path in that markdown is written as `~/.claude/skel/…`; with `--local`
  the installer renders it as `.claude/skel/…`. Agents installed under the old names (`critic.md`,
  `gate-reviewer.md`, `task-runner.md`) are removed, but only when they carry skel's mark;
- in `~/.claude/settings.json`: the permissions `Bash(skel code*)`, `Bash(skel describe*)` and
  `Bash(skel doctor*)` (nothing else of skel is pre-approved; the old `Bash(skel *)` is removed), the
  inbox hook, and a PreToolUse hook (`core/guard.mjs`) that lets the subagent `skel-gate` run only
  `skel code --read` and `skel-runner` only `skel code` in Bash. Each hook command is quoted; with
  `--local` it names the runtime relative to the project, so a committed `.claude/settings.json` works
  in every clone.

It does not edit `~/.claude/CLAUDE.md`. Projects opened afterwards need no restart; only sessions
already open do. `skel code` and the hook find a project's config from the folder Claude Code runs
in (the nearest `.skel/`); outside a skel project the hook does nothing. `skel` must be on PATH
(step 1), since the agents call it.

Earlier versions served the API (then named `orch`) as the MCP servers `skel` and `skel-read`.
`skel install` and `skel uninstall` remove those registrations and their `mcp__skel__code` /
`mcp__skel-read__code` permissions. They also built the sandbox image as `orch-sandbox` and read Coder
credentials from the Keychain items `orch-coder-url` / `orch-coder-token` (or `~/.config/orch/`): skel
no longer reads those. Store the credentials again as `skel-coder-url` / `skel-coder-token` (or
`~/.config/skel/url`, `token`); `skel doctor` says so when only the old ones exist, and
`skel uninstall` lists an old `orch-sandbox` image without removing it.

**Coder MCP (optional).** With Coder's own MCP server connected (`claude mcp add --scope user coder -- coder exp mcp server`), the
orchestrator can list and look into workspaces with its tools (`coder_list_workspaces`,
`coder_workspace_read_file`, …); `/skel:setup` uses it to find your workspaces. Without it, the `coder` CLI
does the same. It runs under your Coder login. Agents are still started, reworked and shipped through
`skel code`, which does not use this server.

**Optional: keep the orchestrator off Coder.** By default the orchestrator may look anywhere. To make `skel code` the only way the session reaches
Coder, deny the Coder CLI in `~/.claude/settings.json` (skel does not add this for you):

```json
{ "permissions": { "deny": ["Bash(coder *)", "mcp__coder"] } }
```

`skel code` still works: it runs `coder` from its own process, not through Claude Code's Bash tool.

**A CLI instead of MCP:** agent frontmatter cannot limit Bash per command, so the installed
PreToolUse hook does it: Claude Code names the subagent (`agent_type`) in the hook's input, and the
guard denies any Bash command from `skel-gate` but one `skel code --read` call (heredoc with a quoted
delimiter, `-e`, or `--types`), and from `skel-runner` but `skel code`.

**Security keys.** `policy.sandbox`, `policy.ship`, `agents.*.runtime|cmd|env` and
`projects.check|local|env_files` decide what runs on your machine and with what. They change only from
your own terminal: `skel config set` / `skel local add` refuse them from a pipe, a script or a Claude Code
session (where a prompt-injected model could turn the sandbox off). A project's `.skel/` comes with the
repo, so its values for these keys count only once you trust exactly those values on this machine:
`skel trust` shows them and records your yes (with a hash) in `~/.skel/machine.json`; an interactive
`skel config set` of such a key records it too. Until then the machine's defaults apply and
`skel doctor` names what is ignored.

`skel init` writes `./.skel/{projects,agents,tracker,policy}.json` (tracker and policy from the
install's `defaults/`) and `./.skel/prompts/`, and adds
`@~/.claude/skel/rules/ORCHESTRATOR.md` to `./CLAUDE.md`. No code goes into the project.
`/skel:setup` then finds the config itself and asks only where agents write code. `skel uninstall` removes the install and keeps every
project's `.skel/`. It edits `settings.json` first, takes back the folder trust its agent scripts
added to `~/.claude.json` (they record each entry), removes the files, then lists what it leaves on the
machine (`~/.agents`, `~/agents`, the archive, `~/.skel/machine.json`, the Keychain item, the Docker
image earlier versions built) and, in a terminal, offers to remove each.

## Configure

Settings live in four files (and an optional fifth) in the project's `.skel/` (`skel config path`; `SKEL_HOME` overrides it):

| File | What it holds |
|---|---|
| `projects.json` | which workspace and repo each project uses, preview links, `local` repos, `check` commands, and `env_files` (per workspace, the gitignored env files copied into each agent worktree; none by default) |
| `agents.json` | per role (skeleton, coder, tester, critic, gate, reviewer): runtime (`claude` or any CLI agent via `custom`), model, effort, on/off, extra prompt, `env` (variable names a local agent may see beyond the base list: PATH, HOME, USER, LOGNAME, LANG, LC_*, TERM, SHELL, TMPDIR, CLAUDE_CONFIG_DIR; never `SKEL_LINEAR_API_KEY` or `CODER_*`) |
| `tracker.json` | `linear`, `github` or `none`, how pipeline steps map to tracker states, and optionally `repos` / `teams` (the only repos or Linear teams skel reads or moves; GitHub defaults to `projects.json` repos) |
| `policy.json` | how far "go" ships (`pr` or `merge`), when status is posted, reply language and style, the agents' language, the sandbox (`auto` = `deno`, `off`), check rule severities (`checks`), `codegraph`, `maxAgents` (at once per workspace, default 5) |
| `architecture.json` | optional, never written by `skel init`: the module map (`references/architecture.md`); `skel arch render --write` turns it into the repo's `spec/ARCHITECTURE.md` |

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

## Limitations

- **The local backend is not a sandbox.** Agents run as you: your Keychain, `~/.ssh` and files are
  reachable. The environment allow-list and `env_files` narrow what they are handed, not what they can
  read. Use Coder workspaces when that matters.
- **`policy.sandbox off`** runs snippets in `node:vm` inside the `skel` process. No host object or
  function is handed in (`skel` and `console` are built inside the context, one string-only bridge),
  but it is the same process: not a boundary against V8 bugs, an endless loop, or memory. Prefer deno.
- **The approvals are recorded, not proven.** `skel.approval` is the hard gate the code checks
  (approve, ship, merge, drop refuse without it), but the orchestrator model is what calls it after your
  yes. It stops a skipped step, not a model that lies about your answer; for that, keep autonomous mode
  off and watch the thread. The same goes for `state.autonomous`: the model sets it on your word.
- **The scope hook sees file edits, not the shell.** It holds Edit, Write, MultiEdit and NotebookEdit of Claude
  agents; a write through Bash is caught by `skel.check` (and refused by `ship`), not stopped. A `custom`
  runtime has no hooks, only the check. A local agent runs as you and could change its own scope file.
- **Long calls.** Every Coder or local command is cut at 15 minutes, and `skel.wait` returns after at
  most 9 (call it again). A `check` whose project tests run longer than 15 minutes fails as a timeout;
  move the slow suite out of `projects.json check.<ws>.test`.
- **skel-check reads code with heuristics,** not a full parser per language: stubs, regions, imports
  (one statement per line, by its grammar) and signatures are recognized by patterns. Unusual forms (two
  imports on one line, decorators wrapping a stub, macros) are reported as changes or missed functions
  rather than accepted. The contract runner shares a process with the code it checks, so the code
  cannot forge the result line (a nonce it never sees tags it), but it can still interfere with the
  checker in that process (prototype pollution); a Go implementation's `init()` runs before the runner
  reads its nonce.
- **Platforms:** macOS and Linux. Windows is not supported (bash, dtach, `security`). The scripts keep
  to bash 3.2, macOS's own.
- **`skel.threads`** lists Delta threads and works only where the Delta app is installed.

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
- refactoring.guru, the refactoring and design-pattern catalogs `references/functions.md` and
  `patterns.md` are distilled from (each entry links its source).

## Credits

- [codegraph](https://github.com/colbymchenry/codegraph) by Colby McHenry, MIT License: the optional
  code index (`policy.codegraph`). skel does not bundle it: `skel install --codegraph yes` installs the
  npm package `@colbymchenry/codegraph` unchanged into `~/.claude/skel/tools` (its `package.json`
  declares `"license": "MIT"`; the license text is in the upstream repository).
