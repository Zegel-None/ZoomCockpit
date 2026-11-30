# ZoomCockpit Codebase Graph Navigation

When exploring unfamiliar repositories, tracing cross-file hidden dependencies, inspecting module structure, or checking downstream blast radius before editing code, prefer the `zoom-cockpit_cockpit` MCP server (`brief`, `locate`, `zoom`, `impact`) over dumping full files or running blind repository-wide `grep` loops.

## Mandatory Multi-Workspace Rule

- The `zoom-cockpit_cockpit` MCP server runs with `--require-root`. **Always pass `root` set to the active workspace's absolute directory path** on every `brief`, `locate`, `zoom`, and `impact` call.

## Progressive Three-Step Zoom Workflow

1. **Zoom-0 / Step 1 (`brief` + `locate`)**:
   - Call `brief({ root })` for a repository map, or `brief({ root, focus: "<files or task>", budget: 3000 })` after context compaction / when onboarding onto a large repo.
   - Call `locate({ root, query, compact: true, withSymbols: true, budget: 4000 })` to surface C-native SQLite FTS5 chunk matches, zero-lexical-overlap Symbol-PPR collaborators, multi-language stacktrace targets, and query-aware `[startLine-endLine]` symbol coordinates via unweighted `RRF(k=60)` (auto-falls back to `rg` / Node-walk + FTS5 if CBM is unavailable).
   - Pass `changed: [...]` or `intent: "test" | "impact" | "trace"` to fuse callers and `<=3`-hop tests directly; pass `anchorMode: "both"` for bidirectional anchor expansion with fallback.
   - Over MCP, files already opened via `zoom` are deterministically partitioned behind unseen candidates in subsequent `locate` calls (invalidated when edited on disk; pass `includeSeen: true` to opt out). Stop early when `confidence: "low"` is returned.
2. **Step 2 (`zoom` with `skeleton: true`)**:
   - Call `zoom({ root, targets: ["path/to/file.ext"], skeleton: true })` to inspect headers, imports, re-exports, and top-level signatures with `[Lstart-Lend]` spans at ~60%–85% lower token cost than reading full files.
   - Omit `skeleton` to inspect full 2-hop inbound/outbound `CALLS` edges (`≈` denotes heuristic inferred edges; verify before assuming hard coupling).
3. **Step 3 (`impact` + `zoom` with `source: true`)**:
   - Before modifying exported signatures, shared modules, or routes, call `impact({ root, targets: ["path/to/file.ext"], compact: true })` to inspect callers, `<=3`-hop transitive tests, and suggested test commands.
   - Read only the bounded lines you need via `zoom({ root, targets: ["path/to/file.ext:start-end"], source: true, compact: true })` or native `read_file` with those exact line bounds.
4. **Translate CLI Next-Step Hints to MCP**:
   - Tool outputs include CLI hints like `zoom-cockpit zoom <file> --skeleton` or `zoom-cockpit impact <file>`. Execute the equivalent `zoom-cockpit_cockpit` MCP tool with `root` instead of shelling out to the CLI.

## When Plain Search Is Better

- Use exact lexical search (`rg` / `grep`) directly when looking up exact error message literals, log codes, UUIDs, environment variable names, or enumerating 100% of identifier occurrences for a global rename.
