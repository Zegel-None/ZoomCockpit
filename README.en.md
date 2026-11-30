# ZoomCockpit · On-Demand Codebase Zoom Cockpit for Coding Agents

[简体中文](./README.md) | **English** | [v2.0.0 Release](https://github.com/Zegel-None/ZoomCockpit/releases/tag/v2.0.0)

**ZoomCockpit** is a **zero-LLM, zero-vector-DB, zero-npm-runtime-dependency** local codebase navigation engine for coding agents. It ships natively for **Google Antigravity**, **OpenAI Codex (Desktop / CLI)**, **DeepSeek Harness (DSH)**, **standard stdio MCP** (Claude Code / Cursor / Windsurf), and **standalone CLI**.

### What Real Problem Does It Solve?

In long-running repositories after multiple context compactions—or when onboarding onto an unfamiliar codebase—coding agents consistently hit three failure modes:
1. **Context bloat during exploration**: dumping full files into context just to orient burns tokens and dilutes reasoning before editing even starts;
2. **Blind spots with raw `grep`**: editing a core module misses zero-lexical-overlap callers, ripple files, and regression tests;
3. **Wasted multi-turn re-reads**: after compaction or across turns, agents re-read unchanged files repeatedly.

**ZoomCockpit stays lean on purpose—no vector database to sync, no model inference required by default.** It gives agents a progressive zoom cockpit: recover focus after compaction (`brief --focus`), locate files with one-hop symbol coordinates and test routing (`locate`), inspect compressed skeletons (**-85.3% tokens** on average across 6 languages, `zoom --skeleton`), read exact line slices (`zoom --source`), and automatically mask already-seen unchanged files per MCP session.

---

## Four Core Tools (Progressive Zoom Workflow)

| Tool / Command | When to Use | v2.0 Highlights | Typical Cost |
|---|---|---|---|
| **`brief`** | First look at a repo, or **re-orienting after context compaction** | • `brief`: language mix, directory groups, and Kneedle load-bearing hubs<br>• **`brief --focus <files\|query>`**: budget-aware PPR focus map tailored to the current task | `~400–1,200 tok` |
| **`locate`** | Find the next files to inspect from a task, stack trace, or edited files | • **Okapi BM25 + Two-Zone PPR**: protects direct lexical hits while surfacing hidden graph collaborators<br>• **`--intent auto\|explore\|test\|impact\|trace`**: automatic workflow routing<br>• **`--changed <files>`**: fuses callers and `<=3`-hop tests<br>• **`--with-symbols`**: one-hop exported symbol `[Lstart-Lend]` coordinates<br>• **Automatic `rg` fallback + MCP session `seen` masking** (invalidated on disk `mtimeMs/size` change) | `~500–900 tok` |
| **`zoom`** | Inspect file structure first, then read exact line slices | • `zoom <file> --skeleton`: headers, imports, re-exports, and top-level signature spans (**-85.3% tokens** avg across 6 languages)<br>• `zoom <file:L1-L2> --source`: bounded live source slices with `--symbol` lookup and `--expect-sha256` staleness guard | **`60%–85%`** fewer tokens |
| **`impact`** | Check blast radius and regression tests before editing | • Cross-file symbol callers, API routes, and **`<=3`-hop reverse-import test closure** with ready-to-run test commands | Budget-bounded |

> **Honest scope boundary**: For exact error-message literals, UUIDs, env var names, or exhaustive 100% global rename audits, run `rg` / `grep` directly. Use ZoomCockpit for architecture overview, cross-file discovery, blast radius/tests, post-compaction handoff, and low-token structural reading.

---

## Public Benchmark Results (v2.0.0 · offline · zero-model)

> **Protocol**: every number below was produced by scripts in this repository (`public-benchmarks/`).
> **Nothing here has been submitted to any official leaderboard, and no ranking is claimed.**
> Method: `node bin/zoom-cockpit.mjs locate --compact --k 10 --budget 4000 "<issue text>"` with all-default parameters; zero LLM calls, zero vector databases, zero paid APIs.
> Each benchmark is paired with a **same-questions, same-gold plain BM25 control** (`k1=1.5, b=0.75`) plus an identifier-split variant — we report against the stronger one.

### 1. SWE-bench Lite localization (274 tasks, directly comparable to published papers)

| Method | File@1 | File@3 | File@5 | File@10 |
|---|---:|---:|---:|---:|
| **ZoomCockpit `locate`** | 34.67 | 53.28 | 58.03 | 68.25 |
| Plain BM25 (naive tokenizer) | 33.21 | 53.28 | 60.95 | 68.61 |
| Plain BM25 (identifier-split) | **37.59** | **55.84** | **62.04** | **69.34** |

**Verdict: 2.9–4.0pp below the strongest lexical baseline at every k.** Per-repo @1: scikit-learn 45.5%, sphinx 43.8%, django 38.2%, sympy 31.8%, matplotlib 13.6%, pydata/xarray 0%.

### 2. Multi-SWE-bench derived localization (9 languages, 281 tasks)

| Method | File@1 | File@5 | File@10 |
|---|---:|---:|---:|
| **ZoomCockpit `locate`** | **24.2** | **47.7** | **61.6** |
| Plain BM25 (identifier-split, same 25/language subset) | 17.6 | 40.5 | 49.8 |

**This is the only setting where we consistently win**: @5 +4.8pp, @10 +7.5pp; an independent re-draw of 300 tasks with a different seed points the same way (+3.7pp / +6.7pp).
**Protocol**: gold is derived from `fix_patch`. This is **not an official leaderboard** (the official track only accepts Docker end-to-end runs); 22/281 tasks have more than 5 gold files, so an any-gold figure is reported as well.

### 3. RepoBench-R retrieval subtask (3 × 2000 rows, candidates > 10)

| Method | File@1 | File@5 | File@10 |
|---|---:|---:|---:|
| ZoomCockpit | 14.0 | 44.1 | 66.5 |
| Plain BM25 | 14.0 | 49.3 | 80.3 |
| Plain BM25 (identifier-split) | **16.0** | **50.5** | **78.4** |

**Verdict: we lose on all three.** The candidate set has a median of 5 files (trivial top-5 coverage 57%) and the reconstructed snippet tree has no real dependency graph, so this is **not a selling point**.

### 4. Earlier self-run numbers (delisted)

The earlier RepoQA / Loc-Bench / ARB v2 / SERBench numbers came from an independent pre-v2.0 harness whose controls were this repository's own FTS/lexical implementations, **never cross-checked against an external implementation**. They are no longer listed or ranked here; raw results and protocol remain in `bench/METHODOLOGY.md`.

### 5. Known limitations and the v2.1 plan

- **Hub files win on large repos**: among the 115 SWE-bench Lite tasks we miss in top-5, 78.3% have a gold file *smaller* than the file we ranked first.
- **Function-level localization is weak**: @5 21.5% vs 31.8% for plain BM25 on the same tasks (the current implementation merely re-ranks symbols inside the top-5 files).
- **Snippet-level retrieval is below BM25**: see section 3.
- **Cold indexing times out on mega-repos**: historically cost 26/427 ARB tasks a zero.
- **v2.1 plan**: identifier-split lexical layer → RRF multi-channel fusion → dual-distance seeds with a cap on graph-only candidates → confidence gating. Each change must be validated on the same harness against the strongest baseline.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.5.0`** (built-in `node:sqlite`, zero runtime npm dependencies)
- Optional [`ripgrep`](https://github.com/BurntSushi/ripgrep) (`rg`) for fast mega-repo fallback

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit

# Download MIT-licensed codebase-memory-mcp graph binary to ~/.cache/zoom-cockpit/bin
node bin/zoom-cockpit.mjs setup
```

### 1. Google Antigravity Native Plugin
```bash
node bin/zoom-cockpit.mjs setup --antigravity
node bin/zoom-cockpit.mjs setup --antigravity --check
```

### 2. OpenAI Codex Desktop / CLI Native Plugin
```bash
node bin/zoom-cockpit.mjs setup --codex
# Or via Codex plugin marketplace:
codex plugin marketplace add Zegel-None/ZoomCockpit
codex plugin add zoom-cockpit@zoom-cockpit
```

### 3. DeepSeek Harness (DSH) Native Host Plugin
Point **Plugins → Add plugin** (or `plugin_manager install_bundle`) to the cloned repository path to register `cockpit_brief`, `cockpit_locate`, `cockpit_zoom`, `cockpit_impact`, and the bundled skill.

### 4. Standard stdio MCP (Claude Code / Cursor / Windsurf)
```json
{
  "mcpServers": {
    "zoom-cockpit": {
      "command": "node",
      "args": ["/absolute/path/to/ZoomCockpit/bin/zoom-cockpit.mjs", "mcp", "--require-root"]
    }
  }
}
```

### 5. Standalone CLI Examples
```bash
# Architecture overview or post-compaction focus map
node bin/zoom-cockpit.mjs brief --root /path/to/repo
node bin/zoom-cockpit.mjs brief --focus "auth token refresh" --budget 1200 --root /path/to/repo

# Auto-intent locate with one-hop symbol line coordinates
node bin/zoom-cockpit.mjs locate "verify webhook signature" --intent auto --with-symbols --root /path/to/repo

# Post-edit ripple & test discovery
node bin/zoom-cockpit.mjs locate "update retry policy" --changed src/auth/retry.ts --root /path/to/repo
node bin/zoom-cockpit.mjs impact src/auth/retry.ts --compact --root /path/to/repo

# Compressed skeleton (-85% tokens), then exact line-range source read
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts --skeleton --root /path/to/repo
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts:40-88 --source --compact --root /path/to/repo
```

Run tests locally:
```bash
npm install   # dev-only vitest
npm test      # 51 unit & plugin contract tests
```

---

## Acknowledgments, Influences & Open-Source Integrations

ZoomCockpit builds on proven ideas and open-source foundations rather than reinventing everything in isolation:

### Core Engines & Direct Integrations
- **[DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp)** (MIT License): Multi-language tree-sitter AST extraction and persistent local SQLite symbol/call-graph backend.
- **[BurntSushi/ripgrep](https://github.com/BurntSushi/ripgrep)** (MIT / Unlicense): Zero-config high-speed fallback search engine (`rg-fallback`) for mega-repos and unindexed workspaces.

### Architectural Influences & Incorporated Techniques
- **[Aider RepoMap](https://github.com/Aider-AI/aider)** (Apache-2.0): Inspired our budget-aware Personalized PageRank focus map (`brief --focus`) and upcoming v2.1 lightweight source↔test graph edges.
- **[Agentless](https://github.com/OpenAutoCoder/Agentless)** (UIUC): Inspired hierarchical file skeletons (`zoom --skeleton`) before reading bounded source slices.
- **[Oko](https://github.com/bartlomein/oko)** (MIT): Inspired the zero-vector-DB "local shortlist + optional lightweight reranker" hybrid pattern planned for v2.1.
- **Okapi BM25 & Satopää Kneedle**: Multi-field seed scoring (`k1=1.5, b=0.75`) and parameter-free hub inflection detection in `brief`.

### Public Benchmarks
Thanks to the authors of **[RepoQA](https://github.com/evalplus/repoqa)**, **[Loc-Bench / LocAgent](https://github.com/gersteinlab/LocAgent)**, **[Agent Retrieval Bench (ARB)](https://github.com/eyuansu62/agent-retrieval-bench)**, and **[SERBench](https://github.com/LordTARN1SHED/SERBench)** for rigorous, reproducible evaluation suites.

### Origin & License
- Originally incubated inside **[DoneGate](https://github.com/Zegel-None/DoneGate)** and open-sourced as an independent, pluggable codebase navigation engine under the **[MIT License](./LICENSE)**.
