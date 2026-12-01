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

# ZoomCockpit — Task-Signal Codebase Graph & Impact Workflow

Start from what you already know. Read a known line range directly, and use `rg` for exact string literals. Use ZoomCockpit for four high-leverage jobs: **(1) pre-edit blast radius & post-edit residual audit (`impact`)**, **(2) post-compaction working-set recovery (`brief --focus auto`)**, **(3) multi-file structural skeletons (`zoom --skeleton`)**, and **(4) semantic/cross-file multi-language localization (`locate`)**.

## Tool Surface Mapping

| Step | DSH Native Plugin | MCP Server (`zoom-cockpit mcp`) | CLI (`zoom-cockpit`) |
|---|---|---|---|
| **0. Repo / Recovery Map** | `cockpit_brief` (`focus?`) | `brief` (`focus?`, `budget?`) | `zoom-cockpit brief [--focus auto\|<files\|task>] [--budget <tok>]` |
| **1. Task Locate** | `cockpit_locate` | `locate` (`compact?`, `withSymbols?`, `changed?`, `intent?`, `anchorMode?`, `excludeSeen?`) | `zoom-cockpit locate "<task>" [--compact] [--with-symbols] [--changed <f1,f2>] [--intent auto\|test\|impact]` |
| **2. Skeleton / Call Chain** | `cockpit_zoom` (`skeleton: true`) | `zoom` (`skeleton: true`) | `zoom-cockpit zoom <target...> --skeleton [--compact]` |
| **3. Pre/Post-Edit Impact** | `cockpit_impact` (`diff?`) | `impact` (`diff?`, `baseRef?`, `compact?`) | `zoom-cockpit impact [<target...>] [--diff] [--compact]` |
| **4. Bounded Source** | `cockpit_zoom` (`source: true`) | `zoom` (`source: true`) | `zoom-cockpit zoom <file:start-end> --source [--compact]` |

## Task-Signal Routing Rules

1. **Before & After Any Shared-Symbol Edit (`impact` — Highest Priority)**
   - **Before editing** an exported function, class, route, or shared module: call `impact({ targets: ["path/to/file.ts"], compact: true })` to inspect downstream callers, `<=3`-hop tests, `[hub:escalate-tests]` high-fanout warnings, and exact test commands (`vitest` / `pytest` / `go test` / `cargo test`).
   - **After editing** (before running tests or concluding): call `impact({ diff: true, compact: true })` to audit uncommitted `git diff` changes for `dangling_removed_symbol` / `signature_changed_callers` residual references and obtain the exact minimal regression test command.

2. **After Context Compaction or Taking Over a Dirty Repo (`brief --focus auto`)**
   - Call `brief({ focus: "auto", budget: 3000 })` to immediately recover uncommitted changed files, their PPR neighborhood, unverified impact counts, and the suggested regression command—without re-reading previously opened files.
   - For a cold repo overview, call `brief({ budget: 3000 })` or `brief({ focus: "<task or files>", budget: 3000 })`.

3. **Semantic & Cross-File Discovery (`locate` — Zero-Model Millisecond Default)**
   - Call `locate({ query: "<symptom, stack trace, or module>", compact: true, withSymbols: true, budget: 4000 })`.
   - `locate` fuses SQLite FTS5 chunk BM25, AST Symbol IDF, stacktrace/path signals, Git commit-history lexical signals, TS/JS monorepo workspace/export resolution, and Symbol-Level IDF-PPR via unweighted Cormack `RRF(k=60)` with zero ONNX cold-start overhead by default (pass `rerank: true` only when opting into reranking).
   - If `degraded: true` is returned (`rg_fallback`), read `degradedReason` and run `zoom-cockpit setup --check --json` if graph edges are missing.
   - If `no_candidates` or `confidence: "low"` is returned, stop expanding and switch to native `rg` / targeted file read.

4. **Multi-File Structure & Bounded Source (`zoom`)**
   - Inspect 1 or multiple candidate files in a single turn with `zoom({ targets: ["a.ts", "b.ts"], skeleton: true, compact: true, budget: 3000 })` (~70%–85% fewer tokens than reading full files).
   - Read only the exact symbol or line span needed for editing via `zoom({ targets: ["path/to/file.ts:40-95"], source: true, compact: true, evidence: true })` (or native `read` with those line bounds).
   - Pass `priorEvidenceId` or `expectedSha256` across turns to confirm unchanged slices without retransmitting source.

## When Plain `grep` / `rg` Is Better

- Exact error message string literals, log codes, UUIDs, or environment variable names.
- Enumerating 100% of literal occurrences across comments, docs, and templates for a global text rename.
