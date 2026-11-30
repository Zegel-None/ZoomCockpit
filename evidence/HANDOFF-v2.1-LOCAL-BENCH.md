# 交接文档：ZoomCockpit v2.1 开源范式去轮子重构 & 本地全量测试/基准跑车手册

> 版本：`@local/dsh-zoom-cockpit@2.1.0`
> 原则：**零运行时外部 npm 依赖（`dependencies: undefined`）、零手搓调参魔法乘数、全部测试与重型基准由本地工作站执行**

---

## 1. 本轮 v2.1.0 已完成的全部工程改动清单

针对 `HANDOFF-2026-11-30.md` 暴露出的六大结构性短板（Python 巨型仓 64KB 截断盲区、文件级 Hub PPR 大文件盖小目标、函数级 `Func@5` 仅 21.5%、多语言栈帧盲区、手搓权重魔法数、Windows 无 `rg` 时 `COCKPIT_CBM_BIN=disabled` 报 exit 3），已完成全链路开源标准范式重构：

1. **内置 C 引擎 `node:sqlite` FTS5 + Callan (SIGIR 1994) MaxP 分块聚合（`src/core/sqlite-fts-engine.mjs`、`src/core/body-bm25.mjs`）**
   - 移除手搓 JS `k1/b` 与字段魔法权重（`4.0 / 3.0 / 2.2 / 1.5`），直接复用 Node 22+ 内置 C 级 SQLite `FTS5` 虚拟表 `bm25(chunks_fts)`。
   - 同时索引 **AST 符号分块**（`[start_line, end_line]` 函数/方法/类体）与 **512 KB 文件全文**（彻底消除旧版 64 KB 截断在 Django `query.py` 等大文件尾部的盲区）。
   - 采用无参 **Callan MaxP**（$\text{score}(f) = \max_{c \in f} -\text{bm25}(c)$）聚合文件得分，并同步产出文件内函数相关性排序。
   - 双粒度标识符分词器新增保留 3–6 位数字状态码（如 `401`、`429`、`500`）。

2. **LocAgent / RepoGraph 异构符号级 CSR 图 + Aider `IDF * sqrt(tf)` + Max-Node 文件聚合（`src/core/cbm-rank.mjs`、`src/core/repomap-lite.mjs`）**
   - 移除旧文件级入度惩罚魔法指数（`inDeg ** 0.35`、边类型手工系数 `1.5 / 1.0 / 0.55`、`alpha = 0.65`）。
   - 构建 `(File + Symbol)` 异构 CSR 稀疏图，融合 CBM 的 `CALLS`、`USAGE`、`IMPORTS` 以及 Git 历史共变边 **`FILE_CHANGES_WITH`**。
   - 边权严格采用 **Aider RepoMap (Apache-2.0)** 公式：$\text{IDF}(v) \cdot \sqrt{\text{tf}(u, v)}$（其中 $\text{IDF}(v) = \ln(1 + F / (\text{df}(v) + 1))$），对未证明的同名启发式调用按均匀贝叶斯 $1 / |\text{defs}(\text{name})|$ 消歧。
   - 运行标准阻尼因子 **$\alpha = 0.15$（$d = 0.85$）** 的符号级 Personalized PageRank，并以 **Max-Node 聚合**（$\max_{s \in f} \text{PPR}(s)$）替代节点求和，从数学根源消除“包含几十个工具函数的大文件 Hub 累加淹没小目标文件”的稀释效应。

3. **Cormack et al. (SIGIR 2009) 等权无参 `RRF(k = 60)` 统一融合（`src/core/cbm-rank.mjs`、`src/core/cbm-rank-terms.mjs`、`src/core/reranker-client.mjs`）**
   - 初始检索四路正交信号（`FTS5 分块词法`、`精确 AST 符号定义 IDF`、`异构图 Symbol-PPR`、`结构化路径/栈帧`）统一按无权重 $\sum \frac{1}{60 + r_m(d)}$ 融合；精确并列分优先信任直接词法/符号证据再看派生 PPR。
   - 可选 `/v1/rerank` Cross-Encoder 重排（`--rerank`）同样改为初筛名次与重排名次的等权 `RRF(k = 60)`（废除旧 `0.75 / 0.25` 线性魔法配比）。

4. **10 语言错误栈帧解析器（`src/core/stacktrace-signals.mjs`）**
   - 覆盖 Python Traceback、JVM（Java / Kotlin / Scala 包名自动还原相对目录 `a.b.Foo(Foo.kt:42)` $\rightarrow$ `a/b/Foo.kt`）、V8/Node TS/JS、Rust `panic` / `--> file.rs:line:col`、Go 双行 goroutine 栈、Ruby、C/C++ GDB/ASan `#0 ... at file.cpp:line`、PHP 与编译器 `file:line:col`。

5. **SERBench 确定性集合补集（Set-Complement）`seen` 已读遮罩 + Windows 无 `rg` 纯 Node 兜底修复**
   - 已读文件继续保留图传播种子能力，但在排序输出中严格置于未读候选集之后（废除旧 `* 0.18` 魔法衰减）。
   - 修复 `KNOWN-ISSUE-cbm-unavailable.md`：在 Windows 环境即使禁用 CBM 且未安装 `rg`，`searchWithRgFallback` 也会自动退化为纯 Node 目录遍历 + 内置 SQLite FTS5 + 轻量静态 Import 图，不再返回 `exit 3`。
   - 修复 Linux 端 `setup-cbm.mjs` 默认拉取 `*-portable.tar.gz` 静态便携包并在 `resolveCbmBinary` 增加 `--version` 可执行性探针。

6. **查询感知函数级定位（`rankFileSymbols` / `rankRepositoryFunctions`）与 `:3000` 诊断工作台（`/workbench/*`）**
   - `--compact --with-symbols` 与 `evidence/run-swe-lite.py` 已接入 `rankRepositoryFunctions`（融合 FTS5 符号块排名、Symbol-PPR 排名与类名作用域拼接 `path:Class.method`），可直接复测 SWE-bench Lite `Func@5` / `Func@10`。
   - 新增零运行时依赖 `:3000` 实时诊断与基准工作台（`npm run dev`），可视化展示每个候选文件的四通道 RRF 排名拆解、一键切换 `Seen` 集合补集遮罩、源码/骨架渐进下钻与多跳影响面雷达。

---

## 2. 本地第一阶段：快速单测与内建基准回归（约 30 秒）

将本仓库代码同步至你的本地目录（例如 `D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev`）后，在 PowerShell 执行：

```powershell
$REPO = 'D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev'
Set-Location $REPO

# 1) 语法、零运行时依赖契约、版本号一致性与宿主无关边界静态校验
npm run lint

# 2) 构建 :3000 诊断工作台静态样式
npm run build

# 3) Node 原生纯逻辑单测（多语言栈帧 / RRF 并列决胜 / Set-Complement seen 遮罩）
npx --yes tsx --test tests/node-runner/zero-magic-logic.test.ts

# 4) 全量 Vitest 套件（含新增 v21-open-architecture.test.mjs）
npm test

# 5) 验证此前 KNOWN-ISSUE-cbm-unavailable.md 的 Windows 降级修复（CBM 禁用 + rg 禁用/默认）
$env:COCKPIT_CBM_BIN = 'disabled'
npm test
Remove-Item Env:\COCKPIT_CBM_BIN -ErrorAction SilentlyContinue

# 6) 内建多语言零词法重叠基准（polyglot）与骨架压缩率基准
npm run bench
npm run bench:skeleton

# 7) 外部小型开源仓快速抽检（已修复 run-wild-repos-bench.mjs 相对导入路径）
node evidence/run-wild-repos-bench.mjs --clone iamkun/dayjs,tiangolo/typer,colinhacks/zod --k 10
```

---

## 3. 本地第二阶段：三大权威基准 v2.1 复测（直接复用本地缓存与 `.arb-venv`）

> **三条硬约束（务必保持与 v2.0 完全一致以确保 A/B 严格可比）**
> 1. `--index-cache` / `COCKPIT_CBM_CACHE_DIR` **必须是纯 ASCII 路径**（统一放 `$env:TEMP\...`），禁止放在含中文目录路径下。
> 2. 并发上限：**最多 2 条泳道 × `--cbm-workers 2`（不超过 4）**，防止大仓建图 120s 超时退化。
> 3. 每轮跑批结束后清理 `%TEMP%\zc-*-idx*` 临时索引缓存，释放 C 盘空间。

如果评测目录在独立的 `public-benchmarks` 下，请先把本仓更新后的 `evidence\run-swe-lite.py` 拷过去（已向后兼容升级 `zc.rankRepositoryFunctions` 函数级定位）：

```powershell
$REPO  = 'D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev'
$BENCH = 'D:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\04-待补外部实验脚手架\public-benchmarks'
$PY    = "$BENCH\.arb-venv\Scripts\python.exe"
$CBM   = "$env:USERPROFILE\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe"

Copy-Item "$REPO\evidence\run-swe-lite.py" "$BENCH\run-swe-lite.py" -Force
```

### 3.1 SWE-bench Lite 274 题全量复测（含 `File@1/3/5/10` + 升级版 `Module@5/10` + `Func@5/10`）

建议输出到新目录 `swe-lite-results-v21` 以便与旧 `swe-lite-results` 逐题 diff（包括重点核查此前 115 道漏题中的大文件 Hub 误判率）：

```powershell
$OUT_SWE = "$BENCH\swe-lite-results-v21"
$IDX_SWE = "$env:TEMP\zc-swelite-v21-idx"

# 先跑前 20 题冒烟确认 cbm_available=True 且 locate_ms / funcs 正常：
& $PY "$BENCH\run-swe-lite.py" `
  --cockpit $REPO `
  --cbm $CBM `
  --repos-dir 'D:\Agent-Studio\Antigravity-Workspace\.zc-swe-lite-repos' `
  --index-cache $IDX_SWE `
  --output-dir $OUT_SWE `
  --limit 20 `
  --keep-checkouts `
  --clear-index-cache

# 冒烟无误后，断点续跑跑满剩余全部 274 题（双分片并发或单泳道分块）：
& $PY "$BENCH\run-swe-lite.py" `
  --cockpit $REPO `
  --cbm $CBM `
  --repos-dir 'D:\Agent-Studio\Antigravity-Workspace\.zc-swe-lite-repos' `
  --index-cache $IDX_SWE `
  --output-dir $OUT_SWE `
  --cbm-workers 2 `
  --keep-checkouts `
  --clear-index-cache
```

### 3.2 Multi-SWE-bench 9 语言复测（同一 `seed 13` 与独立重抽 `seed 31`）

```powershell
# 主样本：9 语言 × 25 题（seed 13）
$IDX_MSWE = "$env:TEMP\zc-mswe-v21-idx"
& $PY "$BENCH\run-multiswe.py" `
  --cockpit $REPO `
  --cbm $CBM `
  --repos-dir 'D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\_snap' `
  --index-cache $IDX_MSWE `
  --output-dir "$BENCH\multiswe-results-v21-s13" `
  --langs python,ts,go,java,rust,c,cpp,js,kotlin `
  --per-lang 25 `
  --seed 13
Remove-Item $IDX_MSWE -Recurse -Force -ErrorAction SilentlyContinue

# 独立重抽：9 语言 × 35 题（seed 31，对照 multiswe-rep2-{a,b,c}）
& $PY "$BENCH\run-multiswe.py" `
  --cockpit $REPO `
  --cbm $CBM `
  --repos-dir 'D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\_snap' `
  --index-cache $IDX_MSWE `
  --output-dir "$BENCH\multiswe-results-v21-s31" `
  --langs python,ts,go,java,rust,c,cpp,js,kotlin `
  --per-lang 35 `
  --seed 31
Remove-Item $IDX_MSWE -Recurse -Force -ErrorAction SilentlyContinue
```

### 3.3（可选）开启本地轻量 Cross-Encoder 重排档（`Qwen3-Reranker-0.6B` / `bge-reranker-v2-m3`）

若本地已启动兼容 `/v1/rerank` 的 `llama-server --reranking`（如 `http://127.0.0.1:8080/v1/rerank`），只需设置环境变量即可在不修改评测脚本的情况下启用 RRF 二阶段重排：

```powershell
$env:COCKPIT_RERANK_URL   = 'http://127.0.0.1:8080/v1/rerank'
$env:COCKPIT_RERANK_MODEL = 'Qwen3-Reranker-0.6B'
$env:COCKPIT_RERANK_TOP   = '20'
node bin/zoom-cockpit.mjs locate --root $REPO --rerank --compact "rankCandidatesRrf Symbol PPR"
```

---

## 4. 跑完后需要回传给我的结果摘要

本地跑完后，只需将以下产物粘贴或上传回传，我们即可进入下一轮逐题误差诊断与精细打磨：

1. **阶段一终端输出**：`npm test`、`COCKPIT_CBM_BIN=disabled npm test` 以及 `evidence/results/wild-bench-report.md`。
2. **SWE-bench Lite v2.1 汇总**：`swe-lite-results-v21\summary.json`（重点关注 `zoom_locate.file` 的 `Acc@1/3/5`、`zoom_locate.function` 的 `Acc@5/10`，以及 `cbm_ready == 274`）。
3. **Multi-SWE-bench v2.1 汇总**：`multiswe-results-v21-s13\summary.json` 与 `multiswe-results-v21-s31\summary.json`（重点关注 Kotlin/Java/Go/Rust/C++ 栈帧与符号级 PPR 带来的分语言增益）。
4. **若仍有顽固漏题**：运行 `analyze-hub.py` 或导出前 10 道 `v2.1` 未进 `@5` 但 `BM25` 命中的 `instance_id` 列表，我可以直接针对具体 AST 边结构继续迭代。
