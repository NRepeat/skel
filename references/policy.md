# Policy (`orch.config().policy`) and the user's yes points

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
- `merge`: once the code gate passes and the user said go, `orch.mergePr`.
- Production deploys, DNS and deleting data without a copy need the user's explicit word, whatever the
  policy says.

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
replaces the yes at points 1 and 2, and the PR opens by itself. The merge is never automatic. Record it:
`orch.state({ id, set: { autonomous: true } })`.

## Tracker

`orch.setState({ id, step })` with step start | prompt | skeleton | coding | question | review |
dropped; tracker.json maps them to state names. Status changes only: no comments, through any tool
(trackers mirror comments to clients). With `tracker.adapter` `none`, skip setState.
Everything beyond the status (summary, verification, review) goes into the PR.

## Delivery report

Every finished task ends with the report in `~/.claude/skel/templates/delivery-report.md`: the link
(`orch.link`, else the PR), the environment and the commit, what was verified and how (desktop and
mobile for UI), the gate verdicts and rounds.

## Secrets

Never ask for, write or pass a secret value: not in the thread, not in `orch` calls, not in prompts or
answers. An agent asks for access by name; granting it happens outside skel.
