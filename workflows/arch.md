# Workflow: arch (the architecture report)

A report over the whole repo against `.skel/architecture.json` (`~/.claude/skel/references/architecture.md`).
It proposes; it never changes code or the map. Snippets run as in `task.md`.

## 1. No map yet

`orch.config().architecture` is null: say so in one line and offer `/skel:setup`'s architecture step
(it proposes a map from the tree; the user confirms). Stop.

## 2. Run it

```js
const workspace = '<ws>'   // Coder: also repo: '<the clone folder>'
const r = await orch.arch({ workspace })
return { commit: r.commit, preset: r.preset, edgeSource: r.edgeSource, modules: r.modules, edges: r.edges, cycles: r.cycles,
  counts: r.counts, violations: Object.fromEntries(Object.entries(r.violations).map(([k, v]) => [k, v.slice(0, 5)])), trend: r.trend }
```

It stores the report as the new baseline (`.skel/arch/last.json`, per workspace); `skel code --read` runs
it without storing.

## 3. Report to the user

Short, in this order:
1. One line: commit, preset, modules, edges, cycles, total violations (and `edgeSource`).
2. A table per module: files, lines, functions, erosion %.
3. What is wrong, per rule, worst first: cycles (A2), A4 leaks (IO in domain/), A1 deep imports, then the
   rest; at most 5 lines each, `file — detail`.
4. The trend since the last report (`trend`, null on the first run): files/lines/erosion per module that
   moved, edges, cycles, violations per rule (+ worse, - better).
5. Proposals, each one line and numbered: a fix as a task (`/skel:task`), a map change (a new module, an
   allowed dependency) through `/skel:setup`, or a severity change (`architecture.severity`). The user
   decides; do nothing until they pick one.
