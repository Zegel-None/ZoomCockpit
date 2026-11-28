# ZoomCockpit Codebase Graph Navigation

When exploring unfamiliar repositories, tracing cross-file hidden dependencies, inspecting module structure, or checking downstream blast radius before editing code, prefer the `zoom-cockpit_cockpit` MCP server (`brief`, `locate`, `zoom`, `impact`) over dumping full files or running blind repository-wide `grep` loops.

## Mandatory Multi-Workspace Rule

- The `zoom-cockpit_cockpit` MCP server runs with `--require-root`. **Always pass `root` set to the active workspace's absolute directory path** on every `brief`, `locate`, `zoom`, and `impact` call.

## Progressive Three-Step Zoom Workflow

1. **Zoom-0 / Step 1 (`brief` + `locate`)**:
   - Call `brief({ root })` when the task needs the repository map. Read a known file range directly, or use an exact-literal search when the task provides a specific string.
   - Call `locate({ root, query, budget: 4000 })` to surface both seed files and zero-lexical-overlap upstream/downstream collaborators via in-degree damped Personalized PageRank.
   - Set `compact: true` on `locate` when only the ranked candidates and match reasons are needed.
2. **Step 2 (`zoom` with `skeleton: true`)**:
   - Call `zoom({ root, targets: ["path/to/file.ext"], skeleton: true })` to inspect headers, imports, re-exports, and top-level signatures with `[Lstart-Lend]` spans at ~60%–85% lower token cost than reading full files.
   - Omit `skeleton` to inspect full 2-hop inbound/outbound `CALLS` edges (`≈` denotes heuristic inferred edges; verify before assuming hard coupling).
3. **Step 3 (`impact` + `zoom` with `source: true`)**:
   - Before modifying exported signatures, shared modules, or routes, call `impact({ root, targets: ["path/to/file.ext"] })` to inspect callers, <=3-hop transitive tests, and suggested test commands.
   - Read only the bounded lines you need via `zoom({ root, targets: ["path/to/file.ext:start-end"], source: true })` or native `read_file` with those exact line bounds.
4. **Translate CLI Next-Step Hints to MCP**:
   - Tool outputs include CLI hints like `zoom-cockpit zoom <file> --skeleton` or `zoom-cockpit impact <file>`. Execute the equivalent `zoom-cockpit_cockpit` MCP tool with `root` instead of shelling out to the CLI.

## When Plain Search Is Better

- Use exact lexical search (`rg` / `grep`) directly when looking up exact error message literals, log codes, UUIDs, environment variable names, or enumerating 100% of identifier occurrences for a global rename.
