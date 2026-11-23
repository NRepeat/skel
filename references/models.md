# Models and effort

`agents.json` decides (`skel.config().agents`, `skel config set agents.<role>.model <m>`). Defaults:

| Role | Model | Effort | Why |
|---|---|---|---|
| skeleton | Opus | high | the structure decides how much every later test is worth |
| coder | Sonnet | default | with a detailed skeleton a small model is within 5–8 points of a large one at 15–26× lower cost (Skeleton Coding, Fig. 5) |
| tester | Sonnet | default | tests from a terse contract |
| parts | Sonnet; Haiku only for a part the orchestrator marks trivial | default | |
| skel-critic, skel-gate | Sonnet | | |
| reviewer (PR) | Opus | | |

- The `hard` label on an issue moves the **coder** to Opus (`model: 'opus'` on `skel.approve` or
  `skel.run`); never the tester.
- Do not pass a model to `skel.skeleton`, `skel.tests` or `skel.part` unless the user asked: the role's
  model applies.
- `effort`: low | medium | high | xhigh | max, per role.
- `runtime: custom` plugs any CLI agent in with `cmd` containing `{prompt_file}`.
- A strong model fixes the structure; a cheaper one fills it in. Most of the spend goes into the
  skeleton, not the typing.
- Human mode (`agents.skeleton.mode: human`): the user designs, the skeleton agent only formalizes and
  proposes. Sonnet is usually enough there (`skel config set agents.skeleton.model sonnet`); keep Opus
  when the descriptions are mostly prose.
