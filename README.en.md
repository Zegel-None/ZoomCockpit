# ZoomCockpit · 100% Local Offline Hybrid Neuro-Symbolic Codebase Cockpit for Coding Agents

[简体中文](./README.md) | **English** | [Local Benchmark Runbook](./evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md) | [Agent Takeover Guide](./REMOTE-DEV.md) | [Benchmark Evidence](./evidence/)

**ZoomCockpit v3.0** is a **100% local, offline, zero-cloud-API codebase navigation and progressive-zoom engine** built for coding agents and CPU/iGPU mini-PCs. It natively bridges **multilingual (Chinese/English mixed) natural-language queries to English code identifiers**, and ships for **Google Antigravity**, **OpenAI Codex (Desktop / CLI)**, **DeepSeek Harness (DSH)**, **warm persistent stdio MCP** (Claude Code / Cursor / Windsurf), and **standalone CLI**.

---

## Architecture: Hybrid Neuro-Symbolic Dual-Tier Engine

ZoomCockpit v3.0 combines structural AST graphs, information-retrieval theory, and quantized local ONNX models—with zero external network calls at runtime:

1. **Full Neuro-Symbolic Mode (Default Recommended)**:
   - **Stage 1 — Query Purification & Signals**: BLIZZARD stacktrace/telemetry purification, headline & CLI flag extraction, and offline CJK-to-English software engineering lexicon bridging.
   - **Stage 2A — Structured Lexical Retrieval**: SQLite FTS5 BLUiR 4-field indexing (`path_types`, `callables`, `code_body`, `doc_comments`), corpus-existence conserving IDF term selection, Lv & Zhai BM25+, `NEAR()` phrase proximity, and RM3 pseudo-relevance feedback.
   - **Stage 2B — Local Multilingual Static Semantic Recall**: `minishlab/potion-multilingual-128m-onnx` with incremental SQLite `Int8` vector caching (`file_vecs`).
   - **Stage 3 — Heterogeneous Symbol-PPR & Evolutionary Graph**: `codebase-memory-mcp` Tree-sitter AST call/inheritance graph + 2-hop TypeScript/JS monorepo barrel penetration & pure-barrel demotion + bounded Git evolutionary co-change coupling (`FILE_CHANGES_WITH`), fused via parameter-free Cormack RRF (`k=60`) and intent-gated manifest/config/doc tiering.
   - **Stage 4 — Local Cross-Encoder Precision Reranking**: Quantized `jinaai/jina-reranker-v2-base-multilingual` over condensed AST evidence cards, kept warm in resident MCP memory.
2. **Zero-Model Fast Mode (Automatic Fallback / `--zero-model`)**:
   - Runs Stages 1 + 2A + 3 with zero neural inference (`~50–300ms` per query), already reaching **61.3% File@1 / 86.1% Any@5** on SWE-bench Lite.

---

## Four Core Tools

| Tool / Command | Purpose | v3.0 Highlights | Typical Budget |
|---|---|---|---|
| **`brief`** | Initial repo orientation or **post-compaction focus recovery** | • Language mix, module topology & Kneedle hubs<br>• **`brief --focus <files\|task>`**: budget-aware PPR focus map | `~400–1,200 tok` |
| **`locate`** | Locate implementation, config, or manifest files from issues, CJK queries, stacktraces, or edits | • **BLUiR BM25+/RM3 + Static Multilingual ONNX Vectors + Cross-Encoder Rerank**<br>• **2-hop TS barrel penetration + Git co-change edges + Intent-gated manifests (`pyproject.toml`, `Cargo.toml`, `pom.xml`, etc.)**<br>• **`--context-pack`**: Precision-first AST Context Pack (100% unabridged target function bodies + imports + class fields + 1-hop contracts, folding unrelated siblings) | `~500–1,200 tok` |
| **`zoom`** | Inspect compressed AST skeletons first, then read exact source slices | • `zoom <file> --skeleton`: saves **85.3% tokens** avg across 6 languages<br>• `zoom <file:L1-L2> --source`: exact line/symbol slices with SHA-256 guard | **`60%–85%`** fewer tokens |
| **`impact`** | Compute blast radius & regression tests before editing | • Multi-hop callers, routes & `<=3`-hop reverse-import test closures with runnable commands | Budget-bounded |

---

## 3-Step Setup & Mandatory Self-Check

### Prerequisites
- **Node.js `>= 22.5.0`** (uses built-in `node:sqlite`)
- Optional: [`ripgrep`](https://github.com/BurntSushi/ripgrep) (`rg`) and `git`

### Step 1: Install Local Inference Dependencies
> **Important**: v3.0 requires `@huggingface/transformers` and `onnxruntime-node` for local offline ONNX inference. Always run `npm install` first!

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit
npm install
```

### Step 2: Provision CBM Graph Engine + Local Quantized ONNX Dual Models
`setup` automatically races `hf-mirror.com` and `huggingface.co` to download the `codebase-memory-mcp` binary and both quantized ONNX models, then runs a **real tensor forward-pass smoke test**:

```bash
# Standard one-command setup (CBM binary + dual ONNX models + inference smoke test)
node bin/zoom-cockpit.mjs setup

# Air-gapped / offline import from a pre-downloaded local directory:
node bin/zoom-cockpit.mjs setup --model-dir /path/to/offline-models

# Optional Zero-Model installation only (skips ONNX model downloads):
node bin/zoom-cockpit.mjs setup --skip-models
```

### Step 3: Verify Full Neuro-Symbolic Readiness
```bash
node bin/zoom-cockpit.mjs setup --check --json
```
Confirm all three fields are true before running benchmarks or production MCP:
- `"installed": true`
- `"modelsReady": true`
- `"smokeTest": { "ok": true, ... }`

---

## Integration Modes

### 1. Resident stdio MCP (Claude Code / Cursor / Windsurf)
Keeps ONNX pipelines and FTS/vector handles warm in memory for zero cold-start latency:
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

### 2. Native Host Plugins (Google Antigravity / OpenAI Codex / DeepSeek Harness)
```bash
node bin/zoom-cockpit.mjs setup --antigravity
node bin/zoom-cockpit.mjs setup --codex
```
For DSH, point **Plugins → Add plugin** directly to the cloned repository root.

### 3. Standalone CLI Examples
```bash
# Post-compaction focus map
node bin/zoom-cockpit.mjs brief --focus "auth token refresh" --budget 1200 --root /path/to/repo

# Cross-lingual locate + precision AST context pack
node bin/zoom-cockpit.mjs locate "删除缓存 evict stale session" --with-symbols --context-pack --root /path/to/repo

# Ablation flags: disable reranker (--no-rerank) or run pure Zero-Model mode (--zero-model)
node bin/zoom-cockpit.mjs locate "pyproject.toml optional dependencies" --zero-model --root /path/to/repo

# Compressed skeleton (-85.3% tokens) -> exact line slice
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts --skeleton --root /path/to/repo
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts:40-88 --source --compact --root /path/to/repo
```

---

## Public Benchmark Evidence (4,347 Tasks Across 7 Suites)

> Numbers below compare `v2.0.0` against `v3.0.0` in **Zero-Model Mode** across 4,347 tasks. For running Full Neuro-Symbolic Mode (`--mode full --require-models`) on local hardware, see [`evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md`](./evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md).

| Benchmark Suite | Key Metrics | v2.0.0 Baseline | v3.0.0 (Zero-Model) | Gain / Control |
|---|---|---|---|---|
| **SWE-bench Lite** (274, Python) | File@1 / Any@5 / Func@10 | 34.7% / 68.3% / 26.6% | **61.3% / 86.1% / 57.3%** | **+26.6pp** File@1 (vs 37.6% split-BM25) |
| **LocBench** (560, Python) | File@1 / Any@5 / Func@10 | 23.9% / 52.2% / 13.0% | **59.5% / 84.1% / 55.9%** | **+35.6pp** File@1, **4.3×** Func@10 |
| **SWE-PolyBench** (500, Py/Go/Java/TS) | File@1 / Any@5 / Recall@5 | — | **43.9% / 75.2% / 64.9%** | **3.6×** over raw CBM-FTS (12.0%) |
| **Multi-SWE-bench Derived** (450, 9 langs) | File@1 / Any@5 / Recall@10 | 24.2% / 47.7% / 61.6% | **42.1% / 71.0% / 67.3%** | **+17.9pp** File@1 (**92.0%** Go Any@5) |
| **SWE-bench Multilingual** (300, 9 langs) | File@1 / Any@5 / Recall@5 | — | **48.8% / 76.6% / 67.1%** | Robust across Rust/C/C++/Java/PHP/Ruby |
| **RepoQA** (600, 60 repos / 6 langs) | Needle R@1 / R@5 / R@10 | 37.5% / — / 77.7% | **58.3% / 85.2% / 91.5%** | **+20.8pp** R@1, **91.5%** R@10 |
| **MulLocBench** (1,663, all issue types) | Code Any@5 / Overall Any@5 | — | **69.4%** / 56.1% | v3.0 adds intent-gated manifest/config/doc indexing + dual ONNX semantic recall |

---

## License & Credits

Built on [DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp), [MinishLab Potion](https://github.com/MinishLab/model2vec), [Jina Reranker v2](https://huggingface.co/jinaai/jina-reranker-v2-base-multilingual), [Transformers.js / ONNX Runtime](https://github.com/huggingface/transformers.js), and [ripgrep](https://github.com/BurntSushi/ripgrep). Incubated inside **[DoneGate](https://github.com/Zegel-None/DoneGate)** and released under the **[MIT License](./LICENSE)**.
