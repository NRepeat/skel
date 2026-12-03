# Working with skel

You talk to one Claude Code session, the orchestrator. It never writes code. It writes prompts, runs
agents in Coder workspaces, checks their work at gates, and stops for your yes at three points: the
prompt, the skeleton, and shipping the PR.

## 1. One-time setup

1. **Install once per machine.** Get the CLI (`npm link` in a clone, or `npm i -g` from the package),
   then run `skel install`. It goes into `~/.claude` and touches no project. See the README.
2. **Per project:** run `skel init` in its folder (it writes `.skel/` and one import line in
   `CLAUDE.md`, no code), open Claude Code there and run `/skel:setup`. The setup finds the steps below
   from git, Coder and the tracker, shows what it will set, and asks only where agents write code.
   Coder's MCP server is used to find workspaces when it is connected; the `coder` CLI otherwise.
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
   - **codegraph** (`policy.codegraph`, asked at install): a local code index the agents search before
     declaring a function; recommended.
   - **Architecture map (optional):** the first `/skel:arch` reads your tree, proposes modules and who
     may import whom (preset `modular` for a new project, `fsd`, or `custom`), and on your yes writes
     `.skel/architecture.json` and `spec/ARCHITECTURE.md`. That file is yours: commit it; tasks never
     change it. `/skel:arch` then reports the repo against it (module sizes, erosion, cross-module
     imports, cycles, IO in domain code, the trend since last time) and proposes fixes you choose from.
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
| Skeleton (new logic) | The skeleton agent (Opus) writes stubs, one-line contracts and an executable predicate per guarantee under `spec/`, plus the empty source files with one `@skel:begin/end` region per function, on its own branch `agent/<ID>-skeleton`. It follows the signature rules (`references/functions.md`, `patterns.md`), reuses existing functions it finds, and keeps to the architecture map. A script (`skel.check`) checks all of that first and sends failures back by itself (warnings, such as a possible duplicate, go to the gate); then a gate scores it, including whether the contracts compose. Or you write it yourself (section 3). | Review the diff and say **yes**, or tell it what to change. |
| Tests | The tester agent writes tests from the contract only, never from the code, at least one per stub. They must fail on the empty stubs (or on the base branch for a small fix). | Nothing. |
| Code | The coder (Sonnet) starts from the frozen skeleton, writes only inside the regions, merges the tests and makes them green. It may not change `spec/` or the tests. When one looks wrong, it asks you. | Answer questions if any (see 4). |
| Code gate | `skel.check` first: regions filled and intact, `spec/` frozen, signatures, every contract predicate run on the code with the counterexample it finds, the tests. A failure goes back to that component alone, up to 3 times, with no LLM. Then the LLM review (plus mutation score, complexity), at most 2 rounds. | Nothing, unless it comes back to you. |
| Ship | Run `/skel:ship <ID>` when you agree. That opens the PR and the reviewer loop. | Merge the PR yourself. |

Several tasks can run at once, one `skel-runner` each.

## 3. Writing the skeleton yourself

By default the skeleton agent designs the skeleton. You can take that role: for every task (`skel
install --skeleton human`, the setup question, or `skel config set agents.skeleton.mode human`) or for
one task ("I'll write the skeleton"). The agent then only formalizes what you wrote. It keeps your names,
parameters, types and errors exactly and adds nothing.

Describe each function in any of three forms, mixed as you like
(`~/.claude/skel/templates/skeleton.pseudo.md` has more):

```
parse(text) -> items, skipped
  @requires text — строка
  @ensures КОГДА text пустой ТО items []
  @raises ParseError КОГДА строка не вида key=value
```

```python
def compute_integral(integral: str) -> sympy.Expr:
    """Compute the integral symbolically and return its value as a sympy expression."""
```

or a plain sentence of what it should do. Write the text in your own language. Only the keywords
`@requires`, `@ensures` and `@raises` are fixed, and both `WHEN … THEN …` and `КОГДА … ТО …` work.
Typed signatures work in TypeScript (`function total(items: Item[]): number`), Go and Rust
(`pub fn percent(code: &str) -> Result<u32, CodeError>` under a `///` doc) too.

**You can just tell the orchestrator what the functions do.** Talk it through in the chat, as loosely
as you like; it drafts the pseudocode for you to confirm, in the form above, with your names and
wording, and every guess marked on its own line (`# ? assumed: amount is in cents`). Edit it or say yes;
only the version you approve goes to the agent.

Paste it in the chat, or write `.skel/tasks/<ID>/skeleton.pseudo.md`. When a function has no checkable
guarantee, a vague one, an error without a name, or no signature, the agent does not guess. It proposes
the exact line to add, for example `add "@ensures WHEN qty is 0 THEN total 0"?`. The same happens when
your description breaks a signature rule (say, five parameters, or a boolean flag): it proposes the fix
and you decide; kept as written is fine too. You accept, change or reject each one, and only what you
accept goes in. A script then checks spec/ against your description
1:1: the same names, numbers of parameters, types, numbers of guarantees and error names. You approve
the skeleton as usual.

## 4. When an agent asks something

An agent that needs a decision or access writes a question and stops. It reaches you in three ways:
- in the orchestrator's next reply (the inbox hook adds open questions to every prompt; only this
  project's: the workspaces its `.skel/projects.json` maps and, once it has task state, its tasks' agents);
- in `/skel:inbox`;
- as a macOS notification, if you install the optional watcher.

Answer with `/skel:inbox <ID> <your answer>`, or just tell the orchestrator. Never paste secrets: an
agent asks for access by name only.

## 5. Autonomous mode

Say "autonomous mode" for one task or for the session. A passed gate then replaces your yes on the
prompt, the skeleton and shipping, and the PR opens by itself. Merging always stays with you. The gate
also answers the agents' questions. It cannot give access: it says "continue without it", or stops the
task until you answer.

## 6. Watching the agents

- `/skel:status`: one line per agent, with role, status, whether it is verified, and any open question.
- In a workspace: `agent-ls`, and `agent-attach <ID>` to join a live session. Detach with `Ctrl-\`.
- With Delta (optional): each agent (skeleton, tests, coder) gets its own thread. The Changes pane
  shows the skeleton diff first, then the coder's.

## 7. Models

- Opus writes the skeleton.
- Sonnet does the coder, the tester and the parts. A trivial part may use Haiku.
- The `hard` label on an issue moves the coder to Opus.

With a detailed skeleton a small model gets close to a large one at far lower cost, so most of the
spend goes into the structure, not the typing.
