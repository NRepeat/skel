# Policy (`skel.config().policy`) and the user's yes points

## Reply

- `reply.language`: `auto` means the user's own language.
- `reply.style`: `concise` puts the result first, in a few plain lines, no time estimates; `detailed`
  explains fully.

## Status

Post one line per running agent (role, phase, last result) without being asked:
- `on-change`: at every phase change;
- `interval`: also every `intervalMin` minutes; wait for agents in steps no longer than that;
- `off`: only when asked.

## Ship

What the user's go covers:
- `pr`: open the PR and stop. The user merges.
- `merge`: once the code gate passes and the user said go, `skel.mergePr`.
- Production deploys, DNS and deleting data without a copy need the user's explicit word, whatever the
  policy says.

## Sandbox

Where `skel code` runs the JavaScript (`skel doctor` prints the active mode and, for auto, why):
- `auto` (default): `docker` when Docker runs and the `skel-sandbox` image is built, else `deno`,
  else `skel code` fails and says how to fix it.
- `docker`: a container with no network, a read-only root, no capabilities, capped pids and memory,
  running Deno with no permissions.
- `deno`: the same Deno on this machine, with no `--allow-*` flag and no remote or npm imports. No
  Docker needed; skel brings Deno as the npm package `deno`.
- `off`: `node:vm` inside skel, with only `skel` and `console`; no `process`, `require` or `import`.
  **Not a security boundary**: code can reach the skel process through the objects it is handed.
  With `off` the one-door rule rests on trusting the model, so keep to `skel` as if it were enforced.

Change it with `skel config set policy.sandbox <mode>`, and only on the user's word.

## Mechanical check

`checkAttempts` (default 3, 1..10): how many times `skel.check` may fail on one component before it
stops going back to the agent and comes to the user (`exhausted`), like ai-functions `max_attempts`.
The commands it runs per workspace: `projects.check.<workspace>.test` (else `npm test`, `go test ./...`
or pytest, detected) and `.mutation` (none by default).

`checks` (default `{}`): severity per skel-check rule id over its defaults (`functions.md`, `patterns.md`
tables): `error` fails the check, `warn` is reported (`warnings`, to skel-gate), `off` drops it. The
architecture rules A1–A8 take theirs from `architecture.json` `severity`.

## codegraph

`codegraph` (bool, default from the install answer): codegraph (MIT, github.com/colbymchenry/codegraph)
for the coding agents. True: agent-run indexes each worktree, local agents get its MCP server from the
runtime, Coder agents from `/etc/agent-mcp.json` (`skel workspace setup`), F-dup also searches the index,
`/skel:arch` adds its edges. False: no index; a Coder workspace's own `/etc/agent-mcp.json` is left as is.

## Who writes the skeleton

`agents.skeleton.mode`: `agent` (default) or `human`, set by `skel install --skeleton`, `/skel:setup` or
`skel config set`. One task overrides it with `skel.state({ id, set: { skeletonMode } })` when the user
says "I'll write the skeleton" (or "you design it").

## Roles

Skip `skel-critic` when `agents.critic.enabled` is false and `skel-gate` when `agents.gate.enabled` is
false (record the skipped judge as GO / PASS with the note "disabled"). Skip the PR review loop when
`agents.reviewer.enabled` is false.

## The user's yes points

1. The prompt (`workflows/prompt.md`).
2. The skeleton (`workflows/skeleton.md`).
3. Shipping (`workflows/ship.md`).
Merging is the user's, unless `ship: merge` and the user said go.

**Autonomous mode** is on only when the user says so, for a task or for the session. A passed gate then
replaces the yes at points 1 to 3, and the PR opens by itself. The merge is never automatic. Record it:
`skel.state({ id, set: { autonomous: true } })`. skel checks it in code: `approval({ by: 'autonomous' })` is
refused unless that stage's gate passed after its last check; `drop` and the merge (`approval ship` by the
user) are never autonomous. An agent's question goes to the gate (`workflows/question.md`): it answers, but it
never gives access; to an access request it says "continue without it" or "stop", and after "stop" only the
user can answer.

## Tracker

`skel.setState({ id, step })` with step start | prompt | skeleton | coding | question | review |
dropped; tracker.json maps them to state names. Status changes only: no comments, through any tool
(trackers mirror comments to clients). With `tracker.adapter` `none`, skip setState.
Everything beyond the status (summary, verification, review) goes into the PR.

## Delivery report

Every finished task ends with the report in `~/.claude/skel/templates/delivery-report.md`: the link
(`skel.link`, else the PR), the environment and the commit, what was verified and how (desktop and
mobile for UI), the gate verdicts and rounds.

## Secrets

Never ask for, write or pass a secret value: not in the thread, not in `skel` calls, not in prompts or
answers. An agent asks for access by name; granting it happens outside skel.
