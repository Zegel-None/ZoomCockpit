# ZoomCockpit · On-Demand Codebase Zoom Cockpit for Coding Agents

[简体中文](./README.md) | **English** | [v2.0.0 Release](https://github.com/Zegel-None/ZoomCockpit/releases/tag/v2.0.0) | [benchmark evidence](./evidence/) | [remote dev setup](./REMOTE-DEV.md)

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

> **Protocol**: every number below was produced by scripts in this repository (`public-benchmarks/`). **Nothing has been submitted to any official leaderboard, and no ranking is claimed.**
> Method: `node bin/zoom-cockpit.mjs locate --compact --k 10 --budget 4000 "<issue text>"` with all-default parameters; zero LLM calls, zero vector databases, zero paid APIs.
> **Controls**: wherever a control was possible we ran a same-questions, same-gold plain BM25 (`k1=1.5, b=0.75`), plus an identifier-split variant — and we report against the stronger one.

### 1. All seven public benchmarks

| Benchmark (sample) | Metrics | This project | Same-run control | Verdict |
|---|---|---|---|---|
| **SWE-bench Lite localization** (274 tasks, LocAgent relabel) | File@1 / @5 / @10 | 34.7 / 58.0 / 68.3 | BM25 identifier-split **37.6 / 62.0 / 69.3** | **We lose** (−2.9 to −4.0pp) |
| **Multi-SWE-bench derived localization** (9 languages, 281 tasks) | File@1 / @5 / @10 | **24.2 / 47.7 / 61.6** | BM25 identifier-split 17.6 / 40.5 / 49.8 | **We win** (@5 +4.8pp; +3.7pp on a 300-task independent re-draw) |
| **RepoBench-R** (3×2000 rows; 571 with >10 candidates) | File@1 / @5 / @10 | 14.0 / 44.1 / 66.5 | BM25 identifier-split **16.0 / 50.5 / 78.4** | **We lose** on all three |
| **RepoQA** (60 repos / 600 needles, 6 languages) | R@1 / R@10 / MRR | 37.5 / 77.7 / 0.503 | `grep+BM25` 36.5 / 75.3 / 0.488 | **Effectively a tie** (slightly ahead) |
| **Loc-Bench_V1** (46 Python repos) | File@1 / @10 / Func@5 | 23.9 / 52.2 / 8.7 | in-repo CBM-FTS 8.7 / 41.3 / 4.35 | **Wins against our own FTS**, no external BM25 control |
| **ARB v2** (427 tasks, 25 repos, 6 languages) | R@20 / MRR / BCY@8k | 37.6 / **0.214** / 29.2 | official BM25 **44.5** / 0.152 / 20.5 | **Loses R@20, wins MRR and budget coverage** |
| **SERBench** (cal500, 500 agent states) | mss@8 / group@8 / nov@8 | 10.4 / 17.5 / 26.4 | state-masked BM25 **12.6 / 19.7 / 29.0** | **We lose** to the same-mechanism BM25 |

> The first three were run in this round; the last four are earlier self-run results from the v2.0 retrieval pipeline. Raw JSON for all of them lives under `public-benchmarks/`.

### 2. What these results say we are actually good at

1. **Cross-file localization in mid-sized, multi-language repos** — the only benchmark where we win consistently (go/js/java/ts lead; kotlin/c trail). Holds under a different sampling seed.
2. **Ranking rather than recall**: on ARB our R@20 is below official BM25 (37.6% vs 44.5%) but **MRR is higher (0.214 vs 0.152)** and 8K-budget coverage is higher (29.2% vs 20.5%) — we retrieve less, but put it higher and spend fewer tokens.
3. **Tool routing beats a single entry point**: ARB `code2test` scores **0.0%** through `locate` but **33.8% R@20** through `impact`.
4. **Skeleton compression**: 6-language skeletons shrink source to **14.7% of tokens (85.3% saved)** — a real cost win, independent of localization accuracy.
5. **Graph beats raw lexical on mid-size repos**: Loc-Bench File@1 23.9% vs 8.7% for the in-repo FTS (2.7×).

### 3. What these results say we are bad at

1. **Hub files win on large repos**: among the 115 SWE-bench Lite tasks we miss in top-5, **78.3% have a gold file smaller than the file we ranked first** — a structural defect of the two-zone PPR.
2. **Function-level localization is weak**: Loc-Bench Func@5 8.7%, SWE-bench Lite Func@5 21.5% (BM25 31.8% on the same tasks). We only re-rank symbols inside the top-5 files.
3. **Snippet-level retrieval loses to plain BM25**: RepoBench-R, all three metrics — the snippet tree has no real dependency graph, so the graph layer is dead weight.
4. **Seen-masking shows no advantage**: on SERBench we lose all three metrics to a state-masked BM25 — right idea, no win over the naive implementation.
5. **Absolute level is still low**: Loc-Bench File@1 23.9%, SWE-bench Lite File@1 34.7%, far from embedding retrieval (52.6 / 84.7) and LLM agents (75.9 / 92.7).
6. **Cold indexing times out on mega-repos**: historically cost 26/427 ARB tasks a zero.

### 4. Known limitations and the v2.1 plan

- **v2.1 plan**: identifier-split lexical layer → RRF fusion (lexical / graph / symbol-name) → dual-distance seeds with a cap on graph-only candidates → confidence gating.
- **Acceptance rule**: every change must be re-measured on the same harness and the same strongest baseline across all seven benchmarks. A change that lifts Multi-SWE but breaks SWE-bench Lite does not count.
- **What we will not do**: no vector database, no paid API; an optional reranker stays default-OFF with a silent timeout fallback.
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
