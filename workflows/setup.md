# Workflow: setup (find what you can, ask two things)

Set skel up for this project. Find every value you can yourself; the user decides only where agents write
code, and runs `skel trust` in their own terminal. Config goes through the CLI (`skel config set`,
validated). Never ask the user to edit a file or run a command you can run.

You may look anywhere: the CLI (`coder`, `git`), a workspace over `coder ssh`, the Coder MCP server, the tracker.
Start with the commands below; they usually answer it. skel's own source is not needed for setup.

## 1. Find

No config (`skel doctor`, line `config:` FAIL): run `skel init` yourself, without asking. It picks the place: in a
Delta worktree (a thread's throwaway folder) `~/.skel`, which every thread reads; in a normal clone `./.skel`,
untracked, plus the rules import (a CLAUDE.md that is in git is left alone, the import goes into CLAUDE.local.md).
Never propose another place for the settings. "This Mac" agents need a lasting clone: never a Delta worktree's
path in `skel local add`; ask for the user's own clone. Then run `skel describe`, `skel doctor`, `skel config list`, and work out, without asking:
- **Repos:** `git remote get-url origin` of this folder (and of any other clone the user names) -> `owner/name`.
- **Coder workspaces:** `coder list`, or the Coder MCP server's `coder_list_workspaces` when the session has it
  (`claude mcp list`; added with `claude mcp add --scope user coder -- coder exp mcp server`). A workspace whose name matches the repo
  name (or its last part) is its workspace. No match by name: look at the clones inside,
  `coder ssh <ws> -- 'for d in ~/*/; do [ -d "$d/.git" ] && echo "$d $(git -C "$d" remote get-url origin)"; done'`
  (this starts a stopped workspace). Still none: the repo is a local candidate.
- **Project:** the tracker's project name for these repos (the issue the user mentioned, or the repo name
  when nothing better is known). It keys `projects.projects`.
- **Where the user watches the agents:** all three work at once, nothing to choose. Delta when the repo has
  `.delta/settings.json` (one thread per agent); an editor over SSH (`coder config-ssh`, `skel doctor` checks
  it; `skel.open` gives the link); a plain Claude session in the terminal: `agent-attach <ID>` on this Mac,
  `coder ssh <ws> -t -- agent-attach <ID>` for Coder (detach without stopping it: `Ctrl-\`). Name in the
  summary which of them are ready.
- **Tracker:** `tracker.adapter` and the key from `skel doctor`; check that the state names in
  `tracker.states` exist in the tracker.
- **Workspaces:** after mapping, `skel doctor` checks each Coder workspace (reachable, skel scripts, Delta
  signed in); a line `skel scripts in <ws>` FAIL means `skel workspace setup <ws>` (also after a skel update).
- Agents, policy, sandbox, codegraph: the installer's defaults stand.

## 2. One message: what you will apply, and the one question

Show what you found as a short list of the values you will set (project -> workspace -> repo, watch, tracker
states, workspace setup to run). Under it, one line each for what is optional and can wait: preview links
(`projects.preview_url`, `{id} {branch} {branch_slug} {pr}`), the architecture map (`/skel:arch`), `SKEL.md`
for a repo (through a normal task), models and policy (`/skel:config`). Then ask only:

**Where do agents write code for this repo?** Recommendation first:
- **Coder** (the matching workspace exists): isolated from the user's Mac.
- **This Mac:** the user runs `skel local add <name> <path to the clone>` in their own terminal (it changes a
  security key; give the exact command). Agents get worktrees in `~/agents/<ws>/<id>` and state in
  `~/.agents/<ws>`, with the user's own Claude Code login, MCP servers and settings, NOT isolated from the
  user's account (Keychain, ~/.ssh). Never fall back to writing code yourself.
- **Both:** say per repo.

The user may correct any found value in the same reply.

## 3. Apply

- `skel config set` each value (with corrections), then `skel doctor`; for each `skel scripts in <ws>` FAIL run
  `skel workspace setup <ws>`.
- Delta not signed in inside a workspace: the user runs `coder ssh <ws> -t -- ~/.local/bin/delta auth login`
  (interactive; never do it for them).
- A wrong tracker state name: rename it in `tracker.states` to the tracker's own.

## 4. Check and hand over

Run `skel doctor`. Every line ok, except `security settings trusted` until the user runs `skel trust` in
their own terminal: say so in one line (a project's `.skel/` cannot change agent models or `policy.ship` on
this machine without it). Any other FAIL: its reason and fix, in one line each.
