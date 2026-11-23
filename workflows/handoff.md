# Workflow: handoff

Write what is done, what is open and the next step, for the next session or person.

## 1. Collect the facts

Run the snippet of `status.md` (`skel code --read`), plus the open questions:

```js
return await skel.inbox()
```

Add any task under `<SKEL_HOME>/tasks/` (`skel config path`) that has no agents left: read its
`state.json` (phase, pr, link, verdicts).

## 2. Write it

Fill `~/.claude/skel/templates/handoff.md` and write it to
`<SKEL_HOME>/handoff-<YYYY-MM-DD-HHMM>.md`. Show it. Sections: Done (PR links, verified), Running
(agent, phase, last result), Waiting on the user (questions, prompt / skeleton / ship approvals), Next
step (one line per task). Keep it short.
