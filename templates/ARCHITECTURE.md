# Architecture

<!-- Rendered by skel from .skel/architecture.json (`skel arch render`). The user owns it: it changes only
     when they change the map. Agents read it; skel-check holds the code to it (references/architecture.md). -->

Preset: **modular**. One folder per business domain under src/modules/; inside each:

- the public surface (`index.ts`, `__init__.py`, `mod.rs`, or the Go package root): the only thing other modules import;
- `domain/`: the pure business rules, no IO (no database, HTTP, file system or framework);
- `<feature>/`: one vertical slice per feature; it uses its own domain/, not a sibling slice.

Shared code (no business logic, imports no module): src/shared.
The composition root (wires the modules; no module imports it): src/app.

## Modules

| Module | Path | Public surface | May import |
|---|---|---|---|
| pricing | src/modules/pricing | the module root | no module |
| orders | src/modules/orders | the module root | pricing |

Domain code (no IO): `src/modules/*/domain/**`.

## Rules

- A1 — modules import each other only via the public surface
- A2 — no cycles between modules
- A3 — shared imports no module
- A4 — domain/ imports no IO (db, http, fs, framework)
- A5 — modules never import app
- A6 — a slice does not import a sibling slice (warning)
- A7 — every module is declared in the map
- A8 — only the dependencies the map allows

Every skeleton stub names its module in a header line: `// @skel:module <name>` (`# @skel:module <name>` in Python).
A new module, or a change to this map, is the user's decision: ask, never add it in a task.
