# 测试台账：今天实际执行过的每一次跑批（2026-11-30）

> 逐条对应磁盘上的产出目录与日志，**不按结论分组，按执行顺序**。
> 时间均为 Asia/Shanghai。目录前缀 `PB\` = `D:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\04-待补外部实验脚手架\public-benchmarks\`

---

## A. DSH 插件安装（不是基准，但是今天的第一个任务）

| 时间 | 动作 | 产出 / 结果 |
|---|---|---|
| 23:40–00:00 | `git clone --branch v2.0.0` → `C:\Users\Zegel\.dsh\profiles\web\local-plugins\zoom-cockpit`；改 profile `package.json`（dependency + bundles）；`pnpm install --lockfile-only` | `dsh --profile web --dump-config` 合成出 `- id: zoom-cockpit`；四把工具 `cockpit_brief/locate/zoom/impact` 实测可用 |
| 同上 | 修两个 profile 既有破损 | `@local/dsh-donegate` 的 `0.4.0` → link 说明符；`pnpm-workspace.yaml` 的 `allowBuilds` 占位文本 → `true` |
| 同上 | 备份 | `profiles\web\*.bak-20261129-*` |

---

## B. 环境与数据核对（跑批前）

| 时间 | 动作 | 结果 |
|---|---|---|
| 00:10 | HF / hf-mirror / GitHub 连通性 | 均 200（期间 SSL 抖动 2 次） |
| 00:10 | 磁盘、内存、核数 | C: 80 GB、D: 1.94 TB、RAM 63.8 GB、28 逻辑核 |
| 00:10 | 长路径、git、CBM、venv | `LongPathsEnabled=1`；`setup --check` 就绪；`.arb-venv` 3.12.14 可用（无 pandas/numpy） |
| 00:12 | Docker | 29.8.0 可用（本轮未使用） |
| 00:15 | SWE-bench Lite 官方 parquet / `czlll` 标注 | 300 行 / 274 行，落到 `PB\swe-lite-data\` |

---

## C. SWE-bench Lite 定位（274 题）

| # | 时间 | 跑法 | 样本 | 结果目录 | 关键数字 / 备注 |
|---|---|---|---|---|---|
| C1 | 00:24 | 单实例冒烟（django） | 1 | 临时 | clone 34s、checkout 86s、冷建图 17.9s、热 2.2s、gold 命中第 5 → 证明链路可行 |
| C2 | 00:28 | `run-swe-lite.py --limit 3`（cache 在 **D:**） | 3 | `PB\swe-lite-smoke` | **失败的尝试**：cold 295ms、`ok=0`、`cbm=False` → 缓存必须放 `%TEMP%` |
| C3 | 00:31 | 同上（cache 在 `%TEMP%`） | 4 | `PB\swe-lite-smoke2` | `cbm_ready=4`、冷建图 1.46s；改用 `czlll` 的 `edit_functions` 作 GT |
| C4 | 00:36–01:00 | 4 分片并行全量 | 274 | `PB\swe-lite-results` | **失败的尝试**：并发过高，25 条 `cbm=False` + 19 条空结果 |
| C5 | 01:35–02:48 | `run-swe-chunked.ps1`（2 泳道 × 每块 40 题，块间清缓存） | 274 | `PB\swe-lite-results\cases.shard*.jsonl` + `quarantine\` | **成功**：274/274 干净（`cbm=True`、`ok=True`、单 gold） |
| C6 | 03:05 | BM25 对照（朴素分词，对每个 worktree 建索引） | 274 | `PB\swe-lite-bm25\summary.json` | 33.21 / 53.28 / 60.95 / 68.61 |
| C7 | 04:10 | BM25 对照（**标识符切分**） | 274 | `PB\swe-lite-bm25\summary-split-id.json` | 37.59 / 55.84 / 62.04 / 69.34 → **工具从"打平"变成"输"** |
| C8 | 08:30–08:55 | 同上 + `--dump-cases`（供融合模拟） | 274 | `PB\swe-lite-bm25\cases-split-id.jsonl` | 逐题 top-10（工具 vs BM25） |

**工具最终成绩**（274 题，`PB\swe-lite-results\cases*.jsonl`）：
@1 34.67 / @3 53.28 / @5 58.03 / @10 68.25；分仓库：django 38.2%、sklearn 45.5%、matplotlib 13.6%、xarray 0%（@1）。

---

## D. Multi-SWE-bench 派生定位

| # | 时间 | 跑法 | 样本 | 结果目录 | 关键数字 / 备注 |
|---|---|---|---|---|---|
| D1 | 01:30 | 冒烟（4 语言各 1） | 4 | `PB\multiswe-smoke` | 4/4 成功；单实例 15.6s |
| D2 | 01:40–02:06 | 4 语言（py/ts/go/java）× 25，seed 13 | 100 | `PB\multiswe-results` | n=99，@1 22.2 / @5 50.5 / @10 66.7 |
| D3 | 02:40–03:28 | 同 4 语言，**seed 2027**（稳定性） | 100 | `PB\multiswe-results-seed2027` | n=98，@1 23.5 / @5 53.1 / @10 69.4 |
| D4 | 02:50–03:30 | 扩 5 语言（rust/c/cpp/js/kotlin）× 25 | 100 | `PB\multiswe-results2` | n=94；**kotlin 0 条**（数据集行无 `instance_id`） |
| D5 | 03:36 | `--plan-only` 诊断 kotlin | 0 | `PB\multiswe-plan-kotlin` | 定位：`instance_id=None` → 需派生 |
| D6 | 03:38–03:44 | 修派生 id 后跑 kotlin | 13 | `PB\multiswe-kotlin` | n=13（数据池上限），@5 15.4 |
| D7 | 03:50–04:04 | cpp 重跑（首轮 6 条 `index_unavailable`） | 25 | `PB\multiswe-cpp-retry` | n=21，@5 57.1 |
| D8 | 04:35–05:59 | python 加深 × 100 | 100 | `PB\multiswe-python100` | n=98，@1 34.7 / @5 55.1 / @10 71.4 |
| D9 | 06:30–07:14 | **9 语言 seed 31 重抽**（c/cpp/go） | 111 | `PB\multiswe-rep2-a` | n=101，@5 44.6 |
| D10 | 07:35–07:41 | 9 语言 seed 31（java/js/kotlin） | 69 | `PB\multiswe-rep2-b` | n=67，@5 40.3 |
| D11 | 07:44–08:00 | 9 语言 seed 31（rust/ts/python） | 120 | `PB\multiswe-rep2-c` | n=120，@5 36.7 |

**对照（BM25）**

| 文件 | 覆盖 | 数字 |
|---|---|---|
| `PB\multiswe-bm25\summary.json` | 227 题（25/语言） | 朴素 BM25 16.30 / 37.44 / 48.02 |
| `PB\multiswe-bm25\summary-split-id.json` | 同上 | **标识符切分** 17.62 / 40.53 / 49.78 |
| `PB\multiswe-bm25\python100.json` | python n=100 | 28.0 / 55.0 / 68.0（vs 工具 34.0 / 54.0 / 70.0） |
| `PB\multiswe-bm25\rep2abc-split-id.json` | seed 31 全 9 语言 n=300 | 13.4 / 35.2 / 44.3（vs 工具 17.1 / 38.9 / 51.0） |

---

## E. RepoBench-R 检索子任务

| # | 时间 | 跑法 | 样本 | 结果目录 | 关键数字 / 备注 |
|---|---|---|---|---|---|
| E1 | 00:46 | 冒烟 3 split × 7 | 21 | `PB\repobench-smoke` | 21/21 成功；发现 `gold_snippet_index` 语义与假设不符 |
| E2 | 01:00–01:33 | 3 split × 500，seed 13 | 1500 | `PB\repobench-results` | n=1059，@1 34.5 / @5 83.9 |
| E3 | 06:20–07:23 | 3 split × **2000**，seed 13 | 6000 | `PB\repobench-results-2k` | n=4235；候选>10 分层 n=571，@1 14.0 / @5 44.1 / @10 66.5 |
| E4 | 03:1x | BM25 对照（1500 样本，朴素） | 1044 | `PB\repobench-bm25\summary.json` | 候选>10：@5 50.0 |
| E5 | 07:28 | BM25 对照（2000 样本，朴素） | 4173 | `PB\repobench-bm25\summary-2k.json` | 候选>10：@1 14.0 / @5 49.3 / @10 80.3 |
| E6 | 08:50 | BM25 对照（2000 样本，**标识符切分**） | 4173 | `PB\repobench-bm25\summary-2k-split-id.json` | 候选>10：@1 16.0 / @5 50.5 / @10 78.4 |

---

## F. 离线分析（不算跑批，但结论都来自这里）

| 时间 | 脚本 | 输入 | 产出 | 结论 |
|---|---|---|---|---|
| 02:55 | `analyze-swe-lite.py` | `swe-lite-results\cases*.jsonl` | 控制台 + 人工复核 | 分仓库强弱；3 条命中/中位/漏题样例 |
| 05:05 | `analyze-repobench.py` | `repobench-results\cases.jsonl` | 控制台 | 3 条样例；`gold@10` 分布 |
| 08:15 | `analyze-hub.py` | 274 题 + worktree | `PB\swe-lite-bm25\hub-analysis.json` | 未进@5 的 115 题：gold 体积分位 88.3% vs 我们 top1 96.1%；78.3% 的漏题 gold 更小 |
| 09:00 | `analyze-fusion.py` | `cases-split-id.jsonl` | `PB\swe-lite-bm25\fusion-study.json` | RRF 等权 @5 69.7%（vs 单路 58.0/62.0）；上限 73.7% —— **模拟，非实测** |

---

## G. 结果与材料的对应关系（"结果在哪里"）

| 想看什么 | 看哪里 |
|---|---|
| 三个榜的最终表与口径 | `PB\RESULTS-authoritative-2026-11-30.md`（`make-report.py` 可重渲染） |
| 一页结论 | `PB\RESULTS-ONE-PAGE.md` |
| 每一题的 top-10 / gold / 耗时 | `PB\swe-lite-results\cases*.jsonl`、`PB\multiswe-*\cases.jsonl`、`PB\repobench-results-2k\cases.jsonl` |
| 被判定无效的记录 | `PB\swe-lite-results\quarantine\`（25 条） |
| 对照组逐题预测 | `PB\swe-lite-bm25\cases-split-id.jsonl` |
| 每次跑的原始输出 | `PB\logs\*.log`（60 个） |
| 复现命令 | `PB\REPRODUCE.md` |
| 环境与硬约束 | `PB\REPRODUCE.md` 第 0 节 + 本文第 B 节 |
| 我犯的错、被推翻的数字 | `PB\HANDOFF-2026-11-30.md` 第 9 节 |

---

## H. 一共多少数据

| 类别 | 量 |
|---|---|
| SWE-bench Lite 有效题 | 274（另有 25 条隔离记录） |
| Multi-SWE 有效题（去重合并） | 281 主样本 + 300 独立重抽 + 100 python 加深 + 100 调参重抽等 |
| RepoBench 有效行 | 1,059（首轮）+ 4,235（扩样） |
| 对照组打分覆盖 | SWE 274、Multi-SWE 227+100+300、RepoBench 1,044+4,173 |
| 源码快照 | 273 个 worktree（7.8 GB）+ 467 个快照（6.2 GB） |
| 跑批日志 | 60 个 |
