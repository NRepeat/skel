# skel — guide for the agent operating it

You are the orchestrator. Coding agents run in Coder workspaces. You may look anywhere (`coder`,
`coder ssh`, `git`, the Coder MCP server); you act on agents only through `skel code` in Bash (JavaScript on stdin against `skel`, in a sandbox; `skel code --types` lists
the API). You set skel up and change its config with the other `skel` commands, which are for setup
and config only: every pipeline step is a `skel` call inside `skel code`. The task flow is
`~/.claude/skel/workflows/task.md`; each of its steps names the workflow to load.

## Install and project

- skel is installed once per machine: `skel install` puts the runtime in `~/.claude/skel/` (the skel
  API and sandbox in `core/`, agent scripts, rules, `workflows/`, `references/`, `templates/`, docs,
  examples), the commands, the agents `skel-critic`, `skel-gate` and `skel-runner`, the
  permissions `Bash(skel code*)`, `Bash(skel describe*)`, `Bash(skel doctor*)` into
  `~/.claude`, and the plugin with the hooks (trace, memory, inbox, the Bash guard for `skel-gate` / `skel-runner`). `--local` does the same into
  `./.claude`, with the paths in the markdown rendered as `.claude/skel/…`. There is no MCP server.
  The installer asks where, the tracker, the sandbox, who writes the skeleton and codegraph (flags
  `--global|--local`, `--tracker`, `--sandbox`, `--skeleton agent|human`, `--codegraph yes|no`, `--yes`);
  the answers go to `~/.claude/skel/defaults/`, which `skel init` copies into a new project's `.skel/`.
- The mechanical gate: `skel.check({ workspace, id, stage: 'skeleton' | 'code' })` runs `skel-check`
  (installed with the agent scripts) in the agent's worktree. Run it before any LLM judge; send its
  `notes` back as they are; hand its `warnings` to skel-gate. It also applies the signature rules
  (`references/functions.md`, `patterns.md`) and, with an architecture map, A1–A8
  (`references/architecture.md`). Human mode: `skel.pseudo({ id, text })` saves the user's description
  (the version they approved; draft loose chat into pseudocode first, `workflows/skeleton.md` step 2).
- The architecture report: `skel.arch({ workspace, repo? })` (`/skel:arch`, `workflows/arch.md`); it
  proposes and changes nothing.
- `skel describe` prints `~/.claude/skel/BRIEF.md`, the system in one page; `--full` prints this guide.
- Task state: `skel.state({ id, set? })` reads or merges `.skel/tasks/<id>/state.json`;
  `skel.recordGate(...)` appends a gate round to `.skel/tasks/<id>/gates.jsonl` and sets its round.
  `skel code --read` can read the state but not change it.
- A project holds only its config: `skel init` in its folder writes `.skel/` and one import line in
  `CLAUDE.md`. Never copy code into a project.
- The config is found like this, first wins: `SKEL_HOME`, else the nearest `.skel/projects.json` at
  or above the working directory, else `~/.skel`. `skel code` and every other `skel` command use the
  same rule, so run `skel` from the project folder.
- The method in pieces: `~/.claude/skel/references/` (contracts, functions, patterns, architecture,
  branches, tester, gates, models, policy); the overview and reasons: `~/.claude/skel/docs/method.md`.

## Config: the project's .skel/ (`skel config path`), four JSON files and an optional fifth

| file | key | values | default |
|---|---|---|---|
| projects.json | projects | `{ "<tracker project>": "<workspace>" }` or `{ "<project>": { "<repo label>": "<workspace>" } }` | — |
| projects.json | repos | `{ "<workspace>": "owner/repo" }` | — |
| projects.json | preview | `{ "<workspace>": "<base branch>" \| null }`, used with the `preview` label; null = do not start | — |
| projects.json | repo_dirs | `{ "<workspace>": { "<repo label>": "~/<dir>" } }` | — |
| projects.json | preview_url | `{ "<workspace>": "https://preview.example.com/{branch_slug}" }`; any preview host (Vercel `app-git-{branch_slug}-team.vercel.app`, Netlify, Cloudflare Pages, your own stand); vars `{id} {branch} {branch_slug} {pr}` | — |
| projects.json | local | `{ "<workspace>": "/path/to/clone" }`; these workspaces run on this machine (local backend), all others in Coder | — |
| projects.json | check | `{ "<workspace>": { test, mutation } }`: one-line commands `skel.check` runs in the worktree | test: npm / go / pytest detected; no mutation |
| agents.json | skeleton / coder / tester | `{ runtime: claude\|custom, model, effort: low\|medium\|high\|xhigh\|max, cmd, prompt }` | skeleton opus/high, coder sonnet, tester sonnet |
| agents.json | skeleton.mode | `agent` (the skeleton agent designs it) \| `human` (the user describes the functions, the agent formalizes; a task overrides with state `skeletonMode`) | agent |
| agents.json | critic / gate / reviewer | `{ enabled: bool, model, prompt }` | all enabled; critic sonnet, gate sonnet, reviewer opus |
| tracker.json | adapter | `linear` \| `github` \| `none` | none |
| tracker.json | comments | `false` = status changes only | false |
| tracker.json | states | `{ start, prompt, skeleton, coding, question, review, dropped }` → tracker state names | In Progress … Backlog |
| policy.json | ship | `pr` (stop at PR) \| `merge` (merge a verified PR on the user's go) | pr |
| policy.json | status | `{ mode: on-change\|interval\|off, intervalMin }` | on-change, 15 |
| policy.json | reply | `{ language: auto\|<name>, style: concise\|detailed }` | auto, concise |
| policy.json | agentLanguage | language agents write code comments, commits, PRs in | English |
| policy.json | sandbox | where `skel code` runs: `auto` = `deno` (Deno on this machine, no permissions) \| `off` (node:vm: not a security boundary) | auto |
| policy.json | checkAttempts | failed `skel.check` rounds per component before it goes to the user | 3 |
| policy.json | checks | `{ "<rule id>": "error" \| "warn" \| "off" }` over the skel-check defaults (F-*, P-*, F-dup) | F-split, F-name, F-primitive, F-iface1, F-dup, P-variants warn; the rest error |
| policy.json | codegraph | `true`: codegraph (MIT, github.com/colbymchenry/codegraph) from the runtime indexes each agent worktree and serves its MCP to the coding agents; `skel install --codegraph yes`, then `skel workspace setup` per Coder workspace | install answer (recommended yes) |
| architecture.json | preset, modules, allowedDeps, ioImports, domainGlobs, severity, shared, app, layers | the module map (`references/architecture.md`); optional, absent = no A-rules; `skel config set architecture '<json>'`, then `skel arch render --write` on the user's yes | none |

Extra instructions for a role: `agents.<role>.prompt`, or the file `.skel/prompts/<role>.md`. For
critic and gate, `skel sync` writes the overridden agent into the project's `./.claude/agents/`;
the machine-wide agents keep the defaults.
Coding agents also read `SKEL.md` at their repo's root when it exists.

## CLI (run it yourself; do not ask the user to)

- `skel config get <file>.<path>`, `skel config set <file>.<path> <value>`: the value is JSON if it
  parses, else a string. A set is validated and refused, with the config unchanged, when it is
  invalid. Changing agents.json re-renders the critic and gate agents.
  - `skel config set policy.ship merge`
  - `skel config set agents.coder.model opus`
  - `skel config set agents.critic.enabled false`
  - `skel config set tracker.adapter github`
  - `skel config set projects.projects.Shop '{"web":"shop-web"}'`
- `skel code [--read] [-e '<js>']`: runs the JavaScript on stdin (or `-e`) as the body of an async
  function with `skel` in scope; prints its `console.log` lines and `return: <value>`, exits 1 on an
  error. `--types` prints the API; `--read` allows only the read methods.
  - `echo 'return (await skel.config()).policy' | skel code`
- `skel doctor`: checks tools, the install, the project's `.skel/`, config, Coder login and
  tracker access. Run it after every change, and fix each FAIL line as it says.
- `skel init`: creates the project's `.skel/` when `skel doctor` says it is missing.
- `skel workspace setup <workspace>`: installs the agent scripts, `skel-check`, the design references
  and (with `policy.codegraph`) codegraph in a Coder workspace. Run it once per new workspace, and again
  after a skel update.
- `skel arch render [--write]`: `spec/ARCHITECTURE.md` from `.skel/architecture.json`; `--write` into
  the repo beside `.skel/`, only after the user confirmed the map.
- `skel local add <name> <path>`: develops that clone on this machine instead of Coder. It installs
  dtach and gh if missing, refreshes the agent scripts in `~/.claude/skel/bin`, and maps the
  workspace in `.skel/projects.json`. Agents get worktrees in `~/agents/<workspace>/<id>`. Remove the
  mapping with `skel local remove <name>`. Both change `projects.local`, a security key: the user runs
  them in their own terminal; from Claude Code they are refused.
- `skel sync`: re-renders the agent files after the prompts/ files change.
- `skel tracker key`: Linear key into the macOS Keychain. It is interactive, so the user types the
  key. Never ask the user to paste a key into the chat.

## Invariants
- Never change a config file by hand when `skel config set` can do it: set validates.
- Secrets are never in config files, chat or `skel` calls.
- `skel.setState` is the only way to touch the tracker. Comments are not possible.
- Production deploys, DNS and deleting data without a copy need the user's explicit word, whatever
  the policy says.
- After you change the config, tell the user in one line what changed.
