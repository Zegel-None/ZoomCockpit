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

# ZoomCockpit — Three-Step Codebase Graph Navigation (v2)

Start from the information you already have. Read a known line range directly. Search exact literals with `rg`. Use `locate` to find an unknown implementation or its cross-file collaborators. Use `brief` for a repository map, or `brief --focus <files|query>` after context compaction or when taking over an unfamiliar/legacy repo.

## Tool Surface Mapping

Depending on the active environment, invoke the corresponding surface:

| Step | DSH Native Plugin | MCP Server (`zoom-cockpit mcp`) | CLI (`zoom-cockpit`) |
|---|---|---|---|
| **0. Repo / Focus Map** | `cockpit_brief` (`focus?`) | `brief` (`focus?`, `budget?`) | `zoom-cockpit brief [--focus <files\|task>] [--budget <tok>]` |
| **1. Task Locate** | `cockpit_locate` | `locate` (`compact?`, `withSymbols?`, `changed?`, `intent?`, `anchorMode?`, `excludeSeen?`) | `zoom-cockpit locate "<task>" [--compact] [--with-symbols] [--changed <f1,f2>] [--intent auto\|test\|impact]` |
| **2. Skeleton / Graph** | `cockpit_zoom` (`skeleton: true`) | `zoom` (`skeleton: true`) | `zoom-cockpit zoom <target> --skeleton` |
| **3. Impact Radar** | `cockpit_impact` | `impact` | `zoom-cockpit impact <file-or-symbol>` |
| **4. Bounded Source** | `cockpit_zoom` (`source: true`) | `zoom` (`source: true`) | `zoom-cockpit zoom <file:start-end> --source` |

## Standard Three-Step Workflow

1. **Step 0 / Step 1 — Focus Map & Task-Semantic Discovery (`brief --focus` + `locate`)**
   - After context compaction or when onboarding onto a large/unfamiliar repo, call `brief({ focus: "<task or changed files>", budget: 3000 })` to get a personalized focus neighborhood with exported symbol spans plus global Kneedle hubs — without reading the whole repo.
   - For task retrieval, call `locate({ query: "<feature, symptom, or module>", compact: true, withSymbols: true, budget: 4000 })`.
     - `locate` fuses **C-native SQLite FTS5** (`chunks_fts` Callan MaxP over AST symbol chunks & files), **Exact AST Symbol IDF**, **Multi-Language Stacktrace/Path Signals**, and **Symbol-Level IDF-Weighted Personalized PageRank** (`alpha=0.15`) via **unweighted Cormack Reciprocal Rank Fusion (`k=60`)**, plus optional `/v1/rerank` cross-encoder fusion (`--rerank`).
     - On huge repos or when `codebase-memory-mcp` is unavailable, `locate` automatically falls back to **`rg` / Node-walk + SQLite FTS5 + lightweight import graph** (`mode: "rg_fallback"`) instead of failing.
     - **Query-aware one-hop jump (`withSymbols: true`)**: compact `locate` attaches the highest query-relevant AST symbol `[startLine-endLine]` coordinates (via FTS5 chunk BM25 + Symbol-PPR) so you can jump directly to `zoom(..., { source: true })` even inside multi-thousand-line files.
     - **Automatic intent & change fusion**: pass `changed: ["path/to/edited.ts"]` (or `intent: "test" | "impact" | "trace"`) to fuse downstream callers and `<=3`-hop tests straight into `locate` via unweighted `RRF(k=60)`. Test and stacktrace queries are auto-detected under `intent: "auto"`.
     - **Bidirectional anchor (`anchorMode: "both"`)**: default `anchor` follows outgoing dependencies only; pass `anchorMode: "both"` to include incoming callers and gracefully fall back to global retrieval if the anchor is unindexed.
     - **Session `seen` Set-Complement masking**: over MCP, files already opened via `zoom` are deterministically partitioned behind unseen candidates in subsequent `locate` calls while still seeding graph propagation (auto-invalidated as soon as the file changes on disk). Pass `includeSeen: true` to opt out, or pass `excludeSeen: [...]` explicitly.
     - **Early-stop guardrail**: when compact `locate` returns `confidence: "low"` (or `no_candidates`), stop expanding and switch to exact `rg` search or narrow your query instead of reading noisy files.

2. **Step 2 — High-Compression Structure & Call Chain (`zoom` with `skeleton: true`)**
   - Pass candidate file(s) or symbol name(s) into `zoom({ targets: ["path/to/file.ts"], skeleton: true })` (or omit `skeleton` to inspect full 2-hop inbound/outbound `CALLS` edges with trust markers).
   - File skeletons retain module headers, imports, re-exports, and top-level function/class signatures with exact `[Lstart-Lend]` spans at ~70%–85% lower token cost than reading full files.
   - Edges prefixed with `≈` denote heuristic name-matched `inferred` calls rather than import-proven edges; verify them before assuming hard coupling.

3. **Step 3 — Impact Check & Bounded Source Slice (`impact` + `zoom` with `source: true`)**
   - Before changing an exported signature, route, or shared module, run `impact({ targets: ["path/to/file.ts"], compact: true })` to list callers, direct/transitive/`<=3`-hop reverse-import tests, and suggested `vitest` / `pytest` / `go test` / `cargo test` commands.
   - Read only the exact line span you need to edit via `zoom({ targets: ["path/to/file.ts:40-95"], source: true, compact: true })` (or your native `read` tool with those line bounds).
   - Pass `expectedSha256` or `evidence: true` / `priorEvidenceId` across turns to verify unchanged slices without retransmitting source; if `stale_source` or `stale_evidence` is returned, relocate before editing.

## When Plain `grep` / `rg` Is Better

Do **not** force graph ranking when lexical exact-match is strictly superior:
- Searching for an **exact error message string literal**, log code, environment variable name, or UUID.
- Enumerating **100% of occurrences** of an identifier across comments, docs, and templates during a global rename.
