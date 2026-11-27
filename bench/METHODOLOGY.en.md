# ZoomCockpit Benchmark Methodology & Four-Baseline Comparison

**English** | [简体中文](./METHODOLOGY.md)

> A benchmark without exact baseline definitions, shared token accounting, strong lexical competitors, and honest failure boundaries has zero engineering credibility. This document specifies **every competing method, fairness invariant, mathematical formula, negative ablation result, and failure mode** in [`bench/`](./). Everything is open-source and reproducible locally in under 3 seconds.

---

## 1. Core Hypothesis

When an AI coding agent navigates an unfamiliar repository, retrieval queries fall into two distinct regimes:

1. **Lexical Queries**: The prompt already contains function names, route paths, config keys, or exact domain terms present inside the target file. Classical lexical search (`ripgrep` / BM25) is already strong here.
2. **Zero-Lexical-Overlap Hidden Dependencies**: The prompt describes **caller-side symptoms or entry workflows** (e.g., *"When checkout is submitted twice, what downstream helper prevents duplicate mutations?"*), while the **downstream collaborator file** shares **zero keywords** with the prompt and is connected only through `IMPORTS`, `CALLS`, or `USAGE` graph edges.

Our hypothesis:
- On **lexical queries**, `zoom-locate` should match or slightly outperform a strong subword Okapi BM25 ranker while sending fewer tokens into the LLM context window via file skeletons;
- On **cross-file hidden dependencies**, pure lexical rankers and graph-free AST symbol search collapse, whereas in-degree damped Personalized PageRank (PPR) over verified import/call edges consistently surfaces the hidden collaborator in Top-3 / Top-5.

---

## 2. Who We Compare Against (Exact Baseline Implementations)

To avoid a strawman comparison against a naive single-word `grep`, [`bench/nav-eval.mjs`](./nav-eval.mjs) evaluates **four methods** over the **exact same candidate file pool**:

| Method ID | Paradigm | Exact Scoring & Ranking Logic (`bench/nav-eval.mjs`) | Context Payload Charged (`outputChars`) |
|---|---|---|---|
| **`grep-raw`** | Multi-term `ripgrep`/`grep` coverage ranker | Extracts ASCII tokens ($\ge 3$ chars) and CJK runs without camelCase splitting; scans all candidate source files and ranks by `(distinct_matched_terms DESC, total_matching_lines DESC, path ASC)`. | Up to **5 matching lines** per Top-$k$ file (each line capped at 120 chars). |
| **`grep-bm25`** | **Strong Lexical Baseline** (Subword + Okapi BM25) | **Uses the exact same subword tokenizer `tokenizeRankQuery` as `zoom-locate`** (`camelCase` / `snake_case` splitting, stopword filtering, CJK full runs + 2-grams) and scores `path + full_source` with standard **Okapi BM25** ($k_1 = 1.5, b = 0.75$). | Up to **5 matching lines** per Top-$k$ file (each line capped at 120 chars). |
| **`cbm-fts`** | **AST Symbol Search Ablation** (Tree-sitter FTS5, Graph Off) | Queries `codebase-memory-mcp`'s SQLite FTS5 index `nodes_fts` (`Function`, `Method`, `Class`, `Variable`, `Route`, `File` names & signatures; excludes Markdown `Section`s), running `AND` with automatic `OR` fallback, ranked by `MIN(bm25(nodes_fts))`. | Up to **5 matched AST symbol signatures** (`file:start-end [Label] name`) per Top-$k$ file. |
| **`zoom-locate`** | **Ours** (Multi-Field Seeds + In-Degree Damped Bidirectional PPR + Skeletons) | Calls the unmodified production `cmdLocate(root, { query, k, budget: 4000, json: true })`: multi-field seed scoring $\rightarrow$ 3-tier call-edge trust & phantom-export filtering $\rightarrow$ in-degree damped bidirectional PPR ($\alpha=0.65$) $\rightarrow$ compact skeleton packing. | **Charged for the full rendered text view returned to the Agent** (header + 80-token file skeletons + rank explanations + footer hints), never just bare file paths. |

---

## 3. Fairness Invariants & Metrics

1. **Identical Candidate Pool**: Every method filters candidate files through `isRankSourceFile(relPath)` (including `.mjs/.cjs/.js/.ts/.tsx/.jsx/.py/.go/.rs/...` and excluding `tests/`, `__tests__/`, `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.go`, and build caches).
2. **Unified Token Ruler**: Every method's rendered output string $T$ is metered as $\text{Tokens}(T) = \lceil |T| / 3 \rceil$, providing a deterministic, tokenizer-agnostic cost comparison.
3. **Metrics**: $\text{Recall}@K$ ($K \in \{1,3,5,10\}$: fraction of queries with at least one `gold` file in Top-$K$), $\text{MRR} = \frac{1}{N}\sum_{i=1}^N \frac{1}{\text{rank}_i}$, and warm-cache $\text{Avg Latency (ms)}$.
4. **Automated Zero-Lexical-Overlap Audit (`verifyHiddenZeroLexicalOverlap`)**: On every run, `bench/nav-eval.mjs` programmatically verifies how many `hidden` queries share strictly **zero** raw keywords with both the relative path and full source text of their target `gold` file(s).

---

## 4. Exact Scoring & Graph Propagation Equations

1. **Multi-Field POS-Aware Seed Vector $s$**:
   $$\text{raw}(f) = \left(\sum_{t \in Q(f)} w_t \cdot \ln\!\left(1 + \frac{N}{1 + \text{df}(t)}\right) \cdot \Big(\text{rr}_{\text{fts}}(f,t) + 2.5\,\mathbb{I}_{\text{hdr}}(f,t) + 2.5\,\mathbb{I}_{\text{path}}(f,t) + \beta(t)\,\mathbb{I}_{\text{body}}(f,t)\Big)\right) \cdot |Q(f)|^{1.5}$$
   where $\beta(t) = 0.8$ for ASCII identifiers, $0.5$ for full CJK runs, and **$0$ for CJK 2-grams** (preventing common two-character substrings from flooding long files). Normalized so $\sum_f s_f = 1$.
2. **3-Tier Call-Edge Trust & Hub In-Degree Damping**:
   - Base weights: `IMPORTS = 1.0`, `CALLS = 0.8`, `FILE_CHANGES_WITH = 0.6`, `USAGE = 0.5`, `SIMILAR_TO = 0.3`, with reverse edges weighted at $0.5\times$ so probability flows both upstream and downstream.
   - Heuristic name-only `CALLS` without a direct `IMPORTS` edge or $\le 4$-hop barrel re-export path (`inferred`), or targeting unexported symbols (`isPhantomHubTarget`), are penalized by $0.2\times$.
   - Log-saturation + target in-degree damping suppresses ubiquitous utility hubs:
     $$\tilde{w}_{u \to v} = \frac{\ln(1 + \sum_{e: u \to v} w_e)}{\max\!\big(1,\, d_{\text{in}}(v)^{0.35}\big)}, \qquad P_{u \to v} = \frac{\tilde{w}_{u \to v}}{\sum_{v'} \tilde{w}_{u \to v'}}$$
3. **Personalized PageRank ($\alpha = 0.65$)**:
   $$r^{(k+1)} = (1 - \alpha) P^\top r^{(k)} + \big(\alpha + (1 - \alpha) m_{\text{dangling}}^{(k)}\big) s$$
   iterated until $\|r^{(k+1)} - r^{(k)}\|_1 < 10^{-6}$ (max 40 steps).

---

## 5. Reproducible Benchmark Results

### 5.1 Track A: Self-Contained Polyglot Microservice Suite (TypeScript + Python + Go)

- **Corpus**: [`bench/fixtures/polyglot-shop/`](./fixtures/polyglot-shop/) (**23** source files across TS gateway/checkout/catalog/notify, Python billing/ledger/risk/analytics, and Go CAS inventory/lease/cache).
- **Dataset**: [`bench/datasets/polyglot-eval.json`](./datasets/polyglot-eval.json) (**24** queries: 12 `lexical` + 12 `hidden`; **12/12 `hidden` queries verified to have 0 raw keyword overlap** with their target `gold` file).
- **Reproduce**: `node bench/nav-eval.mjs --suite polyglot --k 5`

#### `lexical` Split (n = 12)

| Method | R@1 | R@3 | R@5 | MRR | Avg Tokens | Avg Latency (ms) |
|---|---:|---:|---:|---:|---:|---:|
| `grep-raw` | **100.0%** | 100.0% | 100.0% | **1.000** | 317.9 | 0.11 |
| `grep-bm25` | 91.7% | 100.0% | 100.0% | 0.958 | 511.3 | 0.10 |
| `cbm-fts` | 91.7% | 100.0% | 100.0% | 0.958 | 140.2 | 1.02 |
| `zoom-locate` | 91.7% | 100.0% | 100.0% | 0.958 | 605.4 | 7.15 |

#### `hidden` Split (n = 12 · Strictly Zero Raw-Keyword Overlap Downstream Collaborators)

| Method | R@1 | R@3 | R@5 | MRR | Avg Tokens | Avg Latency (ms) |
|---|---:|---:|---:|---:|---:|---:|
| `grep-raw` | 0.0% | 0.0% | 0.0% | 0.000 | 170.8 | 0.09 |
| `grep-bm25` | 0.0% | 8.3% | 33.3% | 0.100 | 392.3 | 0.15 |
| `cbm-fts` | 0.0% | 8.3% | 8.3% | 0.042 | 90.8 | 0.94 |
| **`zoom-locate`** | **0.0%** | **91.7%** | **100.0%** | **0.424** | **606.6** | **6.61** |

> **Why is `R@1 = 0.0%` while `R@3 = 91.7%` and `R@5 = 100.0%` on `hidden`?**
> Every query in `H01..H12` uses vocabulary exclusively from the **caller module**, while `gold` contains **only the downstream zero-overlap callee**. With teleport $\alpha = 0.65$, the caller seed naturally occupies **Rank #1**, and PPR pushes the zero-overlap collaborator into **Rank #2 or #3** (`MRR = 0.424`, mean rank $\approx 2.3$). In practice, `locate` packs both the caller (#1) and the hidden collaborator (#2) together in one ~600-token response.

---

### 5.2 Track B: Real-World Organic Git History + Hidden Dependencies (238 Modules · 148 Queries)

Evaluated on a live 238-module production repository ([`bench/datasets/donegate-realworld-snapshot.json`](./datasets/donegate-realworld-snapshot.json)), combining **131** organic 1–3 file commits from `git log --no-merges` and **17** zero-jargon cross-module dependency queries (**16/17** strict 0 raw-keyword overlap). Run on your own repository via:
```bash
node bench/nav-eval.mjs --repo /path/to/your-repo --k 10
```

| Split | Method | R@1 | R@3 | R@5 | R@10 | MRR | Avg Tokens | Avg Latency (ms) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| **`git` (n=131)** | `grep-raw` | 38.2% | 59.5% | 66.4% | 70.2% | 0.494 | 1738.0 | 31.21 |
| | `grep-bm25` | 50.4% | 70.2% | 78.6% | 84.0% | 0.620 | 1755.0 | 28.51 |
| | `cbm-fts` | 46.6% | 61.8% | 64.1% | 68.7% | 0.544 | 657.5 | 11.54 |
| | **`zoom-locate`** | **55.0%** | **73.3%** | **78.6%** | **84.0%** | **0.654** | **989.5** | **124.38** |
| **`hidden` (n=17)** | `grep-raw` | 0.0% | 0.0% | 0.0% | 5.9% | 0.010 | 79.1 | 8.27 |
| | `grep-bm25` | 5.9% | 17.6% | 29.4% | 41.2% | 0.141 | 1713.6 | 34.67 |
| | `cbm-fts` | 0.0% | 5.9% | 5.9% | 5.9% | 0.029 | 14.4 | 8.20 |
| | **`zoom-locate`** | **23.5%** | **47.1%** | **58.8%** | **76.5%** | **0.399** | **983.7** | **109.90** |
| **`all` (n=148)** | `grep-raw` | 33.8% | 52.7% | 58.8% | 62.8% | 0.438 | 1547.4 | 28.46 |
| | `grep-bm25` | 45.3% | 64.2% | 73.0% | 79.0% | 0.565 | 1750.3 | 31.50 |
| | `cbm-fts` | 41.2% | 55.4% | 57.4% | 61.5% | 0.485 | 583.6 | 11.02 |
| | **`zoom-locate`** | **51.3%** | **70.3%** | **76.3%** | **83.1%** | **0.625** | **988.9** | **122.04** |

---

### 5.3 Track C: Zoom-2 File Skeleton Compression vs. Full-File Read

Reproduce via `node bench/skeleton-eval.mjs`:

| Corpus | Files | Full-File Tokens (`read_file`) | Skeleton Tokens (`zoom --skeleton`) | Token Savings | Exported Symbol Retention |
|---|---:|---:|---:|---:|---:|
| ZoomCockpit Engine (`.mjs`) | 31 | 71,514 | 11,033 | **-84.6%** | **100.0%** (103 / 103) |
| Polyglot Microservice (`.ts`/`.py`/`.go`) | 23 | 4,671 | 1,883 | **-59.7%** | **100.0%** (26 / 26) |

---

## 6. Limitations & When Plain `rg` / `grep` Wins

`zoom-locate` is **not** a silver bullet for every search task. Prefer plain `rg` / `grep` when:
1. **Exact String Literals & Error Codes**: Searching for an exact log message, UUID, or constant string (`grep-raw` runs in `< 1ms` with `100%` precision).
2. **Exhaustive Rename / Global Reference Audits**: `locate` is a budgeted Top-$k$ discovery ranker; use `zoom-cockpit impact` or `rg` when you must touch 100% of occurrences across comments and templates.
3. **Dynamic Reflection & Untyped String Buses**: Static Tree-sitter `IMPORTS`/`CALLS` edges cannot see `eval()` or dynamically concatenated event names.
