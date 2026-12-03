# Architecture: the project's skeleton

A task's skeleton fixes the structure of one change. The architecture map fixes the structure of the
project: which modules exist, what each may import, where business rules live. Same reason, one level up:
structure cannot be tested from outputs, only stated (Skeleton Coding, Prop 2.3). A test of `price()` passes
whether `orders` reaches into `pricing/domain/` or goes through its surface; only a stated rule and a script
that holds the code to it keep the modules apart. Universal and deliberately loose, for small and medium
projects: a few rules that catch erosion, nothing about naming or file layout inside a slice.

## Where it lives

- `.skel/architecture.json`: the map, machine-readable. Optional: absent = no architecture checks.
  `skel init` does not write it; `/skel:setup` proposes one from the current tree (and codegraph if indexed),
  the user confirms, `skel config set architecture '<json>'` writes it (validated).
- `spec/ARCHITECTURE.md` in the repo: the same map for people and agents, rendered in one fixed format
  (`skel arch render --write`; `templates/ARCHITECTURE.md` is the example). Human-owned: it changes only when
  the user changes the map. A skeleton that edits it fails `architecture-doc`.

## Presets

**modular** (the default for new projects):

```
src/modules/<domain>/
  index.ts | __init__.py | mod.rs | the Go package root   public surface: all other modules import
  domain/                                                  pure business rules, no IO
  <feature>/                                               one vertical slice per feature
src/shared/                                                no business logic, imports no module
src/app/                                                   composition root: wires the modules
```

**fsd** (feature-sliced): layers `app > pages > widgets > features > entities > shared` under `src/`
(`layers` overrides the paths); a layer imports only the layers below it, no slice imports another slice of
its own layer. Only the layer rule is mirrored (A8) plus cycles (A2); a project that already runs steiger
keeps it as the authority.

**custom**: only what the map lists (`modules`, `shared`, `app`, `domainGlobs`, `allowedDeps`).

## The map

```json
{
  "preset": "modular",
  "modules": [{ "name": "pricing", "path": "src/modules/pricing", "surface": "src/modules/pricing/index.ts" }],
  "allowedDeps": { "orders": ["pricing"] },
  "ioImports": { "ts": ["@acme/db"] },
  "domainGlobs": ["src/modules/*/domain/**"],
  "severity": { "A6": "off" }
}
```

- `surface` (optional): the one file or folder other modules import; default the module root (`index`,
  `__init__`, `mod.rs`, the Go package).
- `allowedDeps`: module -> the modules it may import; a module not listed may import any, via the surface.
- `ioImports`: added to the built-in IO list per language (`ts|py|go|rs`): fs, node:*, http, net, child_process,
  db drivers and ORMs (pg, prisma, sqlalchemy, database/sql, sqlx, …), HTTP clients and frameworks
  (axios, express, next, react, django, fastapi, gin, axum, …).
- `shared`, `app`, `modulesDir`, `root`, `layers` (fsd): override the preset's paths.
- `severity`: `A1`–`A8` -> `error | warn | off`.

## Rules

| id | rule | default | because |
|---|---|---|---|
| A1 | modules import each other only via the public surface | error (fsd: off) | past the surface a module cannot change its insides |
| A2 | no cycles between modules | error | in a cycle no module can be tested or changed alone |
| A3 | shared imports no module | error | everyone imports shared, so it would pull that module in everywhere |
| A4 | `domain/` imports no IO (db, http, fs, framework) | error | business rules stay testable without a database or a network |
| A5 | modules never import app | error | app wires the modules; a module that needs app cannot stand alone |
| A6 | a slice never imports a sibling slice of its module directly | warn | slices stay independent; what they share goes through domain/ or the surface |
| A7 | every module is declared in the map; every stub names its module | error | a module outside the map escapes every other rule |
| A8 | only the dependencies `allowedDeps` allows (fsd: the layer order) | error | a new dependency is the user's decision |

## How skel-check applies them

- The import scanner has no dependencies: TS/JS `import`/`export … from`/`require`/`import()`, Python
  `import`/`from`, Go `import`, Rust `use crate::`/`self::`/`super::` and `mod`. Relative paths, tsconfig
  `paths`/`baseUrl`, the Go module path and the crate root are resolved; anything else is a package (A4).
- **skeleton stage**: every stub file starts with `// @skel:module <name>` (`#` in Python); missing, unknown,
  or not the module its path is in -> A7. The stubs and contracts are scanned as the source files they mirror
  (`spec/src/x.d.ts` stands for `src/x.ts`), the region files as themselves.
- **code stage**: the change's source files (not spec/, not tests). If the repo already configured
  dependency-cruiser, eslint-plugin-boundaries, import-linter or go-arch-lint, skel-check runs it on the same
  files and merges its findings (best effort: a missing binary is reported under `skipped`).
- A2 at either stage: the cycles over the whole repo's module graph that an edge of the change closes.

## The report (`/skel:arch`)

`skel.arch({ workspace })` (`workflows/arch.md`): per module files, lines, functions and erosion (the share of
cyclomatic complexity in functions over CC 10, approximated from decision points); the module edges (plus
codegraph's resolved imports when the repo has an index), cycles, A4 leaks, A1 deep imports, every rule's
count; and the trend against the last report (`.skel/arch/last.json`). The report proposes; decisions about
the map and the code stay with the user.
