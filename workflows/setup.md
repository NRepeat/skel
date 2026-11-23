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
   - **Local** (this machine): per repo `skel local add <name> <path to the clone>`, which the user runs
     in their own terminal (it changes a security key; give them the exact command). It installs the
     agent scripts and dtach and maps the repo. Agents get worktrees in `~/agents/<ws>/<id>` and state in
     `~/.agents/<ws>`, with the user's own Claude Code login, MCP servers and settings, and NOT isolated
     from the user's account (Keychain, ~/.ssh). A cloned project's `.skel/` values for the security keys
     count only after the user runs `skel trust`; `skel doctor` says what is ignored. The user watches
     the code in their editor (`skel.open` gives `zed <path>`). Never fall back to writing code yourself.
   - Both can be mixed.
   - **Where the user watches the agents' code.** Ask, then check it for every mapped workspace
     (`skel doctor` does):
     - **Delta** (one thread per agent, with a Changes pane): the repo needs `.delta/settings.json`,
       and Delta signed in inside the workspace. Not signed in: the user runs
       `coder ssh <ws> -t -- ~/.local/bin/delta auth login` (interactive; never do it for them).
     - **Editor over SSH** (Zed, VS Code, Cursor; `skel.open` gives the link): `coder config-ssh` once.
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
   recommend it only when neither Docker nor Deno can run). The rule severities (`policy.checks`,
   `references/functions.md` and `patterns.md` tables) only if the user wants one stricter or looser.
   **codegraph** (`policy.codegraph`; MIT, github.com/colbymchenry/codegraph): recommend yes. Yes gives the
   coding agents a local code index per worktree and its MCP server, F-dup reads it, `/skel:arch` adds its
   edges. Off -> `skel install --codegraph yes` (installs it into the runtime, no sudo), then re-run
   `skel workspace setup` for Coder workspaces.
7. **Architecture** (`~/.claude/skel/references/architecture.md`; optional, recommended for a new or
   small/medium project). Read the tree of each local repo (`git ls-files`, top 3 levels; codegraph
   `codegraph files` when indexed) and propose a map in one message: the preset (`modular` for a new
   project; `fsd` when the tree already has app/pages/widgets/features/entities/shared; else `custom`),
   the modules with their paths, and `allowedDeps` from the imports you see. Ask: confirm, edit, or skip.
   On yes: `skel config set architecture '<the json>'` (validated), then `skel arch render --write` (writes
   `spec/ARCHITECTURE.md` into the repo beside `.skel/`; for a repo elsewhere print it with `skel arch
   render` and give it to the user). The user commits that file; it is theirs, and no task may change it.
   Then offer `/skel:arch` for the first report.
8. **Workspaces.** `skel workspace setup <ws>` for each mapped Coder workspace that lacks `agent-run`
   or `skel-check` (re-run it after a skel update: it installs the checker). Optional per workspace:
   the test and mutation commands `skel.check` runs (`skel config set projects.check.<ws>.test
   '"npm test"'`, `.mutation '"npx stryker run"'`); without them it detects npm/go/pytest.
9. **Repo rules (optional).** Offer to draft `SKEL.md` for a repo (conventions, commands,
   verification). It goes in through a normal task (`task.md`), not by you editing the repo.

## 3. Check

Run `skel doctor` and show the final checklist: every item ✅ or a named reason.
