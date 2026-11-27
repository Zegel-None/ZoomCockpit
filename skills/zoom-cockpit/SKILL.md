---
name: zoom-cockpit
description: >-
  Three-step codebase knowledge graph navigation (locate -> skeleton zoom ->
  bounded source slice + multi-hop impact radar). Use when exploring unfamiliar
  repositories, tracing cross-file hidden dependencies, or checking downstream
  callers and regression tests before editing code.
whenToUse: >-
  When locating modules by task semantics, inspecting file structure with low
  token cost, or analyzing cross-file impact before modifying code.
---

# ZoomCockpit — Three-Step Codebase Graph Navigation

Use ZoomCockpit to navigate repositories progressively instead of dumping full files or running blind repository-wide `grep` loops.

## Tool Surface Mapping

Depending on the active environment, invoke the corresponding surface:

| Step | DSH Native Plugin | MCP Server (`zoom-cockpit mcp`) | CLI (`zoom-cockpit`) |
|---|---|---|---|
| **0. Repo Map** | `cockpit_brief` | `brief` | `zoom-cockpit brief` |
| **1. Task Locate** | `cockpit_locate` | `locate` | `zoom-cockpit locate "<task>"` |
| **2. Skeleton / Graph** | `cockpit_zoom` (`skeleton: true`) | `zoom` (`skeleton: true`) | `zoom-cockpit zoom <target> --skeleton` |
| **3. Impact Radar** | `cockpit_impact` | `impact` | `zoom-cockpit impact <file-or-symbol>` |
| **4. Bounded Source** | `cockpit_zoom` (`source: true`) | `zoom` (`source: true`) | `zoom-cockpit zoom <file:start-end> --source` |

## Standard Three-Step Workflow

1. **Step 1 — Task-Semantic Graph Discovery (`locate`)**
   - Start with `cockpit_locate({ query: "<feature, symptom, or module responsibility>", budget: 4000 })`.
   - `locate` combines BM25/header/path seed scoring with in-degree damped Personalized PageRank (`alpha=0.65`) over `IMPORTS`, `CALLS`, `USAGE`, and git co-change edges, surfacing upstream/downstream collaborators even when they share zero lexical words with your query.
   - If you are entering an unfamiliar repository for the first time, call `cockpit_brief({})` once to view top-level directory groups, language breakdown, and Kneedle load-bearing hub signatures.

2. **Step 2 — High-Compression Structure & Call Chain (`zoom` with `skeleton: true`)**
   - Pass the top candidate file(s) or symbol name(s) into `cockpit_zoom({ targets: ["path/to/file.ts"], skeleton: true })` (or omit `skeleton` to inspect full 2-hop inbound/outbound `CALLS` edges with trust markers).
   - File skeletons retain module headers, imports, re-exports, and top-level function/class signatures with exact `[Lstart-Lend]` spans at ~70%–85% lower token cost than reading full files.
   - Edges prefixed with `≈` denote heuristic name-matched `inferred` calls rather than import-proven edges; verify them before assuming hard coupling.

3. **Step 3 — Impact Check & Bounded Source Slice (`impact` + `zoom` with `source: true`)**
   - Before changing an exported signature, route, or shared module, run `cockpit_impact({ targets: ["path/to/file.ts"] })` to list direct tests, 1-hop transitive tests, <=3-hop reverse-import tests, and suggested `vitest` / `pytest` / `go test` / `cargo test` commands.
   - Read only the exact line span you need to edit via `cockpit_zoom({ targets: ["path/to/file.ts:40-95"], source: true })` (or your native `read` tool with those line bounds).

## When Plain `grep` Is Better

Do **not** force graph ranking when lexical exact-match is strictly superior:
- Searching for an **exact error message string literal**, log code, environment variable name, or UUID.
- Enumerating **100% of occurrences** of an identifier across comments, docs, and templates during a global rename.
- When `codebase-memory-mcp` is not yet installed (run `zoom-cockpit setup` to install it; until then, `cockpit_brief`, `cockpit_impact` text anchors, and `cockpit_zoom(..., { source: true })` still work).
