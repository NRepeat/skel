# Workflow: setup (guided, as a checklist)

Set skel up with the user. Config goes through the CLI (`skel config set`, validated); nothing here
needs `skel code` except the checks. Never ask the user to edit a file or run a command you can run.

## 1. Read the current state

Run `skel describe`, `skel doctor` and `skel config list`. Show the checklist below with each item ✅
done, ⬜ open or ⚠ problem.

## 2. Go through the open items one at a time

For each: one question with 2–4 options, recommendation first; apply the answer yourself with
`skel config set`. Keep each message short: the checklist plus the one current question.

1. **Where code is developed.**
   - **Coder workspaces** (remote): `coder` must be logged in (`skel doctor`); list them with `coder list`.
   - **Local** (this machine): per repo `skel local add <name> <path to the clone>`. It installs the
     agent scripts and dtach and maps the repo. Agents get worktrees in `~/agents/<id>` and state in
     `~/.agents`, with the user's own Claude Code login, MCP servers and settings. The user watches
     the code in their editor (`orch.open` gives `zed <path>`). Never fall back to writing code yourself.
   - Both can be mixed.
   - **Where the user watches the agents' code.** Ask, then check it for every mapped workspace
     (`skel doctor` does):
     - **Delta** (one thread per agent, with a Changes pane): the repo needs `.delta/settings.json`,
       and Delta signed in inside the workspace. Not signed in: the user runs
       `coder ssh <ws> -t -- ~/.local/bin/delta auth login` (interactive; never do it for them).
     - **Editor over SSH** (Zed, VS Code, Cursor; `orch.open` gives the link): `coder config-ssh` once.
       A committed skeleton shows no pending changes in an editor, so point the user at spec/.
2. **Projects.** Map each project to a workspace and repo (`projects.projects`, `projects.repos`).
   Propose it from `coder list` and each workspace's git remote; the user confirms.
3. **Preview links.** Per workspace, the preview URL pattern on any host, for example
   `https://preview.example.com/{branch_slug}` or `https://app-git-{branch_slug}-team.vercel.app`;
   variables `{id} {branch} {branch_slug} {pr}` (`projects.preview_url`). Skip when there is none.
4. **Tracker.** linear, github or none (`tracker.adapter`).
   - Linear: the user runs `skel tracker key` (interactive; never ask for the key in chat).
   - Check that the state names in `tracker.states` exist in the tracker; offer to rename them.
5. **Agents.** Show the defaults (`~/.claude/skel/references/models.md`): skeleton Opus high; coder
   and tester Sonnet; critic and gate on, Sonnet; reviewer on, Opus. Ask whether to change models or
   effort, or plug in their own CLI agent (`runtime: custom`, `cmd` with `{prompt_file}`).
   **Who writes the skeleton** (`agents.skeleton.mode`): `agent` (recommended: the skeleton agent designs
   it) or `human` (the user describes each function, `~/.claude/skel/templates/skeleton.pseudo.md`, and
   the agent only formalizes it; any task can still switch either way). `skel config set
   agents.skeleton.mode human`.
6. **Policy** (`~/.claude/skel/references/policy.md`): ship `pr` or `merge`; status `on-change`,
   `interval` or `off`; reply language and style; the agents' language; the sandbox (`auto`,
   `docker`, `deno` or `off`; `skel doctor` shows the active one; `off` is no security boundary, so
   recommend it only when neither Docker nor Deno can run).
7. **Workspaces.** `skel workspace setup <ws>` for each mapped Coder workspace that lacks `agent-run`
   or `skel-check` (re-run it after a skel update: it installs the checker). Optional per workspace:
   the test and mutation commands `orch.check` runs (`skel config set projects.check.<ws>.test
   '"npm test"'`, `.mutation '"npx stryker run"'`); without them it detects npm/go/pytest.
8. **Repo rules (optional).** Offer to draft `SKEL.md` for a repo (conventions, commands,
   verification). It goes in through a normal task (`task.md`), not by you editing the repo.

## 3. Check

Run `skel doctor` and show the final checklist: every item ✅ or a named reason.
