# skel — guide for the agent operating it

You are the orchestrator. Coding agents run in Coder workspaces; you reach them only through the
MCP tool `mcp__skel__code` (JavaScript against `orch`, in a sandbox). You set skel up and change its
config with the `skel` CLI in Bash. Follow `ORCHESTRATOR.md` for the task flow.

## Config: SKEL_HOME (`skel config path`), four JSON files

| file | key | values | default |
|---|---|---|---|
| projects.json | projects | `{ "<tracker project>": "<workspace>" }` or `{ "<project>": { "<repo label>": "<workspace>" } }` | — |
| projects.json | repos | `{ "<workspace>": "owner/repo" }` | — |
| projects.json | preview | `{ "<workspace>": "<base branch>" \| null }`, used with the `preview` label; null = do not start | — |
| projects.json | repo_dirs | `{ "<workspace>": { "<repo label>": "~/<dir>" } }` | — |
| projects.json | preview_url | `{ "<workspace>": "https://…{branch_slug}…" }`; vars `{id} {branch} {branch_slug} {pr}` | — |
| projects.json | local | `{ "<workspace>": "/path/to/clone" }`; these workspaces run on this machine (local backend), all others in Coder | — |
| agents.json | skeleton / coder / tester | `{ runtime: claude\|custom, model, effort: low\|medium\|high\|xhigh\|max, cmd, prompt }` | skeleton opus/high, coder sonnet, tester sonnet |
| agents.json | critic / gate / reviewer | `{ enabled: bool, model, prompt }` | all enabled; critic sonnet, gate sonnet, reviewer opus |
| tracker.json | adapter | `linear` \| `github` \| `none` | none |
| tracker.json | comments | `false` = status changes only | false |
| tracker.json | states | `{ start, prompt, skeleton, coding, question, review, dropped }` → tracker state names | In Progress … Backlog |
| policy.json | ship | `pr` (stop at PR) \| `merge` (merge a verified PR on the user's go) | pr |
| policy.json | status | `{ mode: on-change\|interval\|off, intervalMin }` | on-change, 15 |
| policy.json | reply | `{ language: auto\|<name>, style: concise\|detailed }` | auto, concise |
| policy.json | agentLanguage | language agents write code comments, commits, PRs in | English |

Extra instructions for a role: `agents.<role>.prompt`, or the file `SKEL_HOME/prompts/<role>.md`.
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
- `skel doctor`: checks tools, config, Coder login, MCP and tracker access. Run it after every
  change, and fix each FAIL line as it says.
- `skel workspace setup <workspace>`: installs the agent scripts in a Coder workspace. Run it once
  per new workspace.
- `skel local add <name> <path>`: develops that clone on this machine instead of Coder. It installs the
  agent scripts and dtach and maps the workspace. Agents get worktrees in `~/agents/<id>`. Remove the
  mapping with `skel local remove <name>`.
- `skel sync`: re-renders the agent files after the prompts/ files change.
- `skel tracker key`: Linear key into the macOS Keychain. It is interactive, so the user types the
  key. Never ask the user to paste a key into the chat.

## Invariants
- Never change a config file by hand when `skel config set` can do it: set validates.
- Secrets are never in config files, chat or `orch` calls.
- `orch.setState` is the only way to touch the tracker. Comments are not possible.
- Production deploys, DNS and deleting data without a copy need the user's explicit word, whatever
  the policy says.
- After you change the config, tell the user in one line what changed.
