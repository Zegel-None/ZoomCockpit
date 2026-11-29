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

## Public Benchmark Results (v2.0.0) & Zero-Model Peer Rankings

> **Evaluation protocol**: Every score below was measured **100% locally with 0 LLM calls, 0 vector DBs, and 0 paid APIs** across four public third-party benchmarks. Peer rankings compare strictly against **same-category zero-model local tools** (neural embedding models, paid cloud rerankers, and multi-turn LLM agents are excluded from zero-model peer rank).

### 1. Four Public Benchmarks: v1.2.0 → v2.0.0

| Public Benchmark | Core Metrics | v1.2.0 (`8d7193c`) | **v2.0.0** | Delta | Zero-Model Peer Rank |
|---|---|---:|---:|---:|---|
| **[RepoQA](https://github.com/evalplus/repoqa)** (60 repos / 600 needles, 6 languages)<br>Functional code search + skeleton savings | `R@1`<br>`R@10`<br>`MRR`<br>Skeleton token savings | 22.8%<br>72.2%<br>0.370<br>-85.3% | **37.5%**<br>**77.7%**<br>**0.503**<br>**-85.3%** | **+14.7pp**<br>**+5.5pp**<br>**+0.132**<br>Maintained | **#1 / 3**<br>Beats `grep+BM25` (`0.488`) and raw `codebase-memory-mcp` (`0.327`) on all 5 metrics |
| **[Loc-Bench](https://github.com/gersteinlab/LocAgent)** (46 real Python repos)<br>Real bug / security / perf / feature issue localization | File `Acc@1`<br>File `Acc@3`<br>File `Acc@10`<br>Function `Acc@5` | 4.4%<br>28.3%<br>50.0%<br>2.2% | **23.9%**<br>**39.1%**<br>**52.2%**<br>**8.7%** | **5.5×**<br>**+10.9pp**<br>**+2.2pp**<br>**4.0×** | **#1 / 2 (local head-to-head)**<br>Far ahead of raw `codebase-memory-mcp` (File `Acc@1` `8.7%`) |
| **[Agent Retrieval Bench (ARB v2)](https://github.com/eyuansu62/agent-retrieval-bench)** (427 tasks, 25 repos, 6 langs)<br>`code2test`, `edit2ripple`, `trace2code`, `comment2context` | Overall `Recall@20`<br>`BCY@8k`<br>`MRR`<br>— `code2test` `R@20`<br>— `edit2ripple` `R@20`<br>— `trace2code` `R@20` | 37.6%<br>29.2%<br>0.214<br>0.0%<br>29.3%<br>95.5% | **50.1%**<br>**33.1%**<br>**0.210**<br>**33.8%**<br>**42.7%**<br>**94.7%** | **+12.5pp**<br>**+3.9pp**<br>-0.004<br>**+33.8pp**<br>**+13.4pp**<br>-0.8pp | **#2 / 7**<br>Beats `Lexical`, `BM25`, and all 3 zero-model `CodeNib` retrievers; 1 spot behind `RepoMap` |
| **[SERBench](https://github.com/LordTARN1SHED/SERBench)** (Cal500, 500 agent states)<br>State-conditioned missing evidence recovery | `required_novelty@8`<br>`group_recall@8`<br>`role_coverage@8`<br>`necessity_weighted@8`<br>`mss_complete@8` | 26.4%<br>17.5%<br>20.4%<br>17.2%<br>10.4% | **31.0%**<br>**20.7%**<br>**24.4%**<br>**20.4%**<br>**11.8%** | **+4.6pp**<br>**+3.2pp**<br>**+4.0pp**<br>**+3.2pp**<br>**+1.4pp** | **#1 on 4 of 5 `@8` metrics**<br>Beats official `BM25` and state-masked `BM25` (`MSS@8` within `0.8pp`) |

### 2. ARB v2 Zero-Model Local Tools Leaderboard (345 Positive Samples)

| Peer Rank | Tool (100% Zero-Model, Offline) | `Recall@20` | `BCY@8k` | `MRR` | Notes |
|---:|---|---:|---:|---:|---|
| 1 | RepoMap (ARB Aider-style baseline) | **63.3%** | **37.9%** | **0.216** | File-ranking baseline only (no MCP cockpit, skeleton zoom, or session memory) |
| **2** | **ZoomCockpit v2.0 (this project)** | **50.1%** | **33.1%** | **0.210** | **Full MCP cockpit**; MRR nearly tied with #1 (includes 26 mega-repo timeouts scored as 0) |
| 3 | Lexical (ARB baseline) | 49.4% | 26.5% | 0.157 | Beaten across all 3 metrics by v2.0 |
| 4 | CodeNib Zoekt (static index) | 44.0% | 25.7% | 0.161 | Beaten across all 3 metrics by v2.0 |
| 5 | BM25 (ARB baseline) | 44.5% | 20.5% | 0.152 | Beaten across all 3 metrics by v2.0 |
| 6 | CodeNib BM25 | 38.9% | 16.6% | 0.121 | Outperformed by v2.0 |
| 7 | CodeNib graph expansion | 35.0% | 16.6% | 0.120 | Same static-graph class; v2.0 leads by +15.1pp and builds orders of magnitude faster |

### 3. Known Limitations & v2.1 Roadmap
- **Mega-repo cold-index cap**: Adding a 20s hard timeout on cold graph builds to drop cleanly into `rg` + lightweight edges (eliminating the 26 timeouts on `transformers` / `spring-boot`).
- **Body-text BM25 & explicit source↔test edges**: Expanding default zero-model ranking with lightweight 20KB body-text BM25 and bidirectional `source ↔ test` links to improve natural-language issue search (Loc-Bench) and target #1 zero-model rank on ARB.
- **Optional Zero-Vector-DB Reranker mode**: Default-OFF HTTP `/rerank` adapter (local Top-50 shortlist → local GPU or cloud `/rerank` endpoint) with 4s timeout and silent fallback to default mode.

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
