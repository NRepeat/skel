---
description: Guided setup — walk the user through skel's config step by step, as a checklist
---

Set skel up with the user. Start by running `skel describe` and `skel doctor`, and read `skel config list`. Then show the checklist below with the current state of each item (✅ done, ⬜ open, ⚠ problem). Go through the open items **one at a time**. For each, ask one question with 2–4 options, recommendation first, and apply the answer yourself with `skel config set`. Never ask the user to edit a file or run a command you can run.

1. **Where code is developed.**
   - **Coder workspaces** (remote; supported): `coder` must be logged in (`skel doctor`). List the workspaces with `coder list`.
   - **Local** (on this machine; supported). For each repo, run `skel local add <name> <path to the clone>`. It installs the agent scripts and dtach, and maps the repo. Agents get worktrees in `~/agents/<id>` and state in `~/.agents`, and they use the user's own Claude Code login, MCP servers and settings. The user watches the code in their editor (`orch.open` gives `zed <path>`). Never fall back to writing code yourself.
   - Both can be mixed: some workspaces local, some in Coder.
   - **Where the user watches the agents' code.** Ask which, then check it for every mapped workspace (`skel doctor` does):
     - **Delta** (each agent gets its own thread with a Changes pane): the repo in the workspace needs `.delta/settings.json`, and Delta must be signed in inside the workspace. If `skel doctor` reports it not signed in, the user runs `coder ssh <ws> -t -- ~/.local/bin/delta auth login` (interactive; never do it for them). Without it no thread appears and the user sees nothing.
     - **Editor over SSH** (Zed, VS Code, Cursor; `orch.open` gives the link): needs `coder config-ssh` once. A committed skeleton shows no pending changes in an editor, so point the user at the spec/ files.
2. **Projects.** Map each project to a workspace and repo (`projects.projects`, `projects.repos`). Propose the mapping from `coder list` and each workspace's git remote, and let the user confirm it.
3. **Preview links.** For each workspace, ask for the preview URL pattern, on any preview host, for example `https://preview.example.com/{branch_slug}` or Vercel's `https://app-git-{branch_slug}-team.vercel.app`, with the variables `{id} {branch} {branch_slug} {pr}` (`projects.preview_url`). Skip it when there is none.
4. **Tracker.** linear, github or none (`tracker.adapter`).
   - Linear: the user runs `skel tracker key` (interactive; never ask for the key in chat).
   - Check that the state names in `tracker.states` exist in the tracker; offer to rename them.
5. **Agents.** Show the defaults:
   - skeleton: Opus, high effort;
   - coder and tester: Sonnet;
   - critic and gate: on, Sonnet;
   - reviewer: on, Opus.
   Ask whether to change models or effort, or plug in their own CLI agent (`runtime: custom`, `cmd` with `{prompt_file}`).
6. **Policy.**
   - ship: `pr` or `merge`;
   - status: `on-change`, `interval` or `off`;
   - reply language and style;
   - the agents' language.
7. **Workspaces.** Run `skel workspace setup <ws>` for each mapped workspace that lacks `agent-run`.
8. **Repo rules (optional).** Offer to draft `SKEL.md` for a repo: its conventions, commands and verification steps. It goes in through a normal task, not by you editing the repo.
9. **Check.** Run `skel doctor` and show the final checklist, every item ✅ or a named reason.

Keep each message short: the checklist plus the one current question.
