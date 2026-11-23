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
step (one line per task). Keep it short. No lessons or metrics in it.

## 3. Propose permanent rules (session end)

The rules that kept failing this session, and in the project:

```js
const since = '<ISO time this session started, or omit for today>'
const [session, project] = await Promise.all([skel.lessons({ scope: 'session', since }), skel.lessons({ scope: 'project' })])
return { session, project }
```

For each rule that failed 3 times or more (in the session, or in 2+ tasks of the project), propose one
line for the role that broke it, numbered, in the agents' language (`policy.agentLanguage`):

```
1. .skel/prompts/skeleton.md: "F-params: at most 4 parameters; group the ones that travel together into one record type."
2. .skel/prompts/coder.md: "A4: nothing in domain/ imports db, http or fs; take the data as a parameter."
```

Check `<SKEL_HOME>/prompts/<role>.md` first and skip a rule it already states. Nothing is written
without the user's yes: on a yes, append exactly the accepted lines to that file (create it if missing);
every later agent of that role gets them (`agents.<role>.prompt`). No yes, nothing changes. Nothing to
propose: say nothing.
