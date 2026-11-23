# Working with skel

You talk to one Claude Code session, the orchestrator. It never writes code. It writes prompts, runs
agents in Coder workspaces, checks their work at gates, and stops for your yes at three points: the
prompt, the skeleton, and shipping the PR.

## 1. One-time setup

1. **Install once per machine.** Get the CLI (`npm link` in a clone, or `npm i -g` from the package),
   then run `skel install`. It goes into `~/.claude` and touches no project. See the README.
2. **Per project:** run `skel init` in its folder (it writes `.skel/` and one import line in
   `CLAUDE.md`, no code), open Claude Code there and run `/skel:setup`. The steps below are what
   the setup walks you through.
3. **Map your projects** in `.skel/projects.json`, or with `skel config set`:
   ```json
   {
     "projects":    { "Shop": { "storefront": "shop-storefront", "backend": "shop-backend" } },
     "repos":       { "shop-storefront": "your-org/storefront", "shop-backend": "your-org/backend" },
     "preview":     { "shop-storefront": "dev" },
     "preview_url": { "shop-storefront": "https://preview.example.com/{branch_slug}" }
   }
   ```
   - A project maps to a workspace, or to `{repo label: workspace}` when it has several repos.
   - `preview` sets the base branch used when an issue has the `preview` label. `null` means agents
     must not start there.
   - `preview_url` is the link the orchestrator hands you when a task is done. Any preview host
     works: Vercel (`app-git-{branch_slug}-team.vercel.app`), Netlify, Cloudflare Pages or your own
     stand. The variables are `{id}`, `{branch}`, `{branch_slug}` and `{pr}`.
4. **Choose the tracker, agents and policy.**
   - Tracker: `skel config set tracker.adapter linear` (or `github`), then `skel tracker key` for Linear.
   - Models and effort per role go in `agents.json`. Any CLI agent works as a coder through
     `runtime: custom` and `cmd: "my-agent --prompt-file {prompt_file}"`.
   - How far "go" ships, the status rhythm and the reply language go in `policy.json`.
   - You can also tell the orchestrator in words with `/skel:config`.
5. **Prepare each workspace once.** A Coder workspace needs a clone of its repo in `~`, Claude Code
   and `gh` (both logged in); then run `skel workspace setup <workspace>`. A repo on this machine:
   `skel local add <name> <path>` (installs dtach and gh if missing).
6. Run `skel doctor`. Every line should say ok.

## 2. A task, step by step

Start with `/skel:task <issue id or plain description>`. The command loads
`~/.claude/skel/workflows/task.md`, which runs the steps below and loads one workflow per step
(`prompt.md`, `skeleton.md`, `implement.md` with `tests.md`, `gate.md`, `ship.md`). Each step is
recorded in `.skel/tasks/<ID>/state.json`, and every gate round in `gates.jsonl`, so `/skel:task <ID>`
on a running task resumes where it stopped.

| Step | What happens | What you do |
|---|---|---|
| Context | The orchestrator reads the issue, the project's DECISIONS.md and, if indexed, codegraph. | Nothing. |
| Prompt | It writes the coder's prompt. `skel-critic` checks it against your words, `skel-gate` scores it. | Read it, then say **yes** or correct it. |
| Phase | It picks the phase mechanically: any new exported function, module or type is **new logic**, and anything else is a **small fix**. | Nothing. |
| Skeleton (new logic) | The skeleton agent (Opus) writes stubs and short contracts under `spec/` on its own branch `agent/<ID>-skeleton`. A gate scores it, including whether the contracts compose. | Review the diff and say **yes**, or tell it what to change. |
| Tests | The tester agent writes tests from the contract only, never from the code, at least one per stub. They must fail on the empty stubs (or on the base branch for a small fix). | Nothing. |
| Code | The coder (Sonnet) starts from the frozen skeleton, merges the tests and makes them green. It may not change `spec/` or the tests. When one looks wrong, it asks you. | Answer questions if any (see 3). |
| Code gate | Mechanical checks come first: tests, type check against `spec/`, mutation score, complexity. The LLM review comes second. A failing component goes back alone, at most 2 rounds. | Nothing, unless it comes back to you after 2 rounds. |
| Ship | Run `/skel:ship <ID>` when you agree. That opens the PR and the reviewer loop. | Merge the PR yourself. |

Several tasks can run at once, one `skel-runner` each.

## 3. When an agent asks something

An agent that needs a decision or access writes a question and stops. It reaches you in three ways:
- in the orchestrator's next reply (the inbox hook adds open questions to every prompt; only this
  project's: the workspaces its `.skel/projects.json` maps and, once it has task state, its tasks' agents);
- in `/skel:inbox`;
- as a macOS notification, if you install the optional watcher.

Answer with `/skel:inbox <ID> <your answer>`, or just tell the orchestrator. Never paste secrets: an
agent asks for access by name only.

## 4. Autonomous mode

Say "autonomous mode" for one task or for the session. A passed gate then replaces your yes on the
prompt and the skeleton, and the PR opens by itself. Merging always stays with you.

## 5. Watching the agents

- `/skel:status`: one line per agent, with role, status, whether it is verified, and any open question.
- In a workspace: `agent-ls`, and `agent-attach <ID>` to join a live session. Detach with `Ctrl-\`.
- With Delta (optional): each agent (skeleton, tests, coder) gets its own thread. The Changes pane
  shows the skeleton diff first, then the coder's.

## 6. Models

- Opus writes the skeleton.
- Sonnet does the coder, the tester and the parts. A trivial part may use Haiku.
- The `hard` label on an issue moves the coder to Opus.

With a detailed skeleton a small model gets close to a large one at far lower cost, so most of the
spend goes into the structure, not the typing.
