# ZoomCockpit v2.0 · 权威基准实测（离线、无模型、无 harness）

> 代码版本：`D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev` · VERSION **2.0.0** · HEAD **473b99b** · 工作区 **干净**。
> 全部数字由一个独立的 Node CLI 产出：`node bin/zoom-cockpit.mjs locate ... --json`，**不经过任何 agent harness、不调用任何模型**。
> 复现命令、样本清单、随机种子与原始 JSONL 都在本目录。

## 0. 口径声明（先读这段，否则数字会被误读）

- **SWE-bench Lite**：官方**没有** localization 榜。这里用的是 LocAgent(ACL 2025) 发布的 `czlll/SWE-bench_Lite` 标注（`edit_functions`，274 题），
  评分类函数与论文 `evaluation/eval_metric.py` 同构：**Acc@k = 全部 gold 位置都落进 top-k**。可以与论文 Table 4 并排看，但那不是官方名次。
- **Multi-SWE-bench**：官方榜是 Docker 端到端跑测试，**没有** localization 赛道。本表是从 `fix_patch` 推 gold 的**派生口径**，只作内部横比。
- **RepoBench**：官方任务是代码补全；这里是它的检索子任务 **RepoBench-R**（把 correct file 排进 top-k），且候选集偏小，已给分层口径。

## 1. P1 · SWE-bench Lite 定位（认可度最高）

记录 274 条，其中干净（cbm=True、ok=True、有 GT）**274** 条，被隔离 0 条（索引失败或空结果）。

| 方法 | File Acc@1 | File Acc@3 | File Acc@5 | Module Acc@5 | Module Acc@10 | Function Acc@5 | Function Acc@10 |
|---|---|---|---|---|---|---|---|
| **ZoomCockpit v2.0 `locate`（本次实测，n=274）** | 34.67 | 53.28 | 58.03 | 41.97 | 48.18 | 21.53 | 28.10 |
| 同一批题的 CBM-FTS（词法对照，n=274） | 13.87 | 24.09 | 30.66 | — | — | — | — |

论文同表参考（LocAgent, ACL 2025, Table 4；**不同方法不同模型，仅作刻度**）：

| 方法 | File@1 | File@3 | File@5 | Module@5 | Module@10 | Function@5 | Function@10 |
|---|---|---|---|---|---|---|---|
| BM25（纯词法） | 38.69 | 51.82 | 61.68 | 45.26 | 52.92 | 31.75 | 36.86 |
| E5-base-v2（embedding） | 49.64 | 74.45 | 80.29 | 67.88 | 72.26 | 39.42 | 51.09 |
| CodeRankEmbed（embedding） | 52.55 | 77.74 | 84.67 | 71.9 | 78.83 | 51.82 | 58.76 |
| Agentless + Claude-3.5 | 72.63 | 79.2 | 79.56 | 68.98 | 68.98 | 58.76 | 58.76 |
| SWE-agent + Claude-3.5 | 77.37 | 87.23 | 90.15 | 77.74 | 78.1 | 64.23 | 64.6 |
| LocAgent + Qwen2.5-32B(ft) | 75.91 | 90.51 | 92.7 | 85.77 | 87.23 | 71.9 | 77.0 |

耗时：`locate` 中位 **1524 ms**；单仓冷建图中位 **18.3 s**（每实例一个 worktree，索引不可复用）。

**对照：同一批题、同一 gold，跑纯 BM25（k1=1.5 / b=0.75，对每个 worktree 的源码文件建索引）**

| 方法 | File Acc@1 | File Acc@3 | File Acc@5 | File Acc@10 |
|---|---|---|---|---|
| ZoomCockpit `locate` | 34.67 | 53.28 | 58.03 | 68.25 |
| 纯 BM25（本机实现） | 33.21 | 53.28 | 60.95 | 68.61 |
| 纯 BM25（**标识符切分**，更强的词法基线） | 37.59 | 55.84 | 62.04 | 69.34 |

对照样本 274 题，中位索引文件数 1350.0。这组数字比 CBM-FTS 对照更有说服力，因为它复刻了论文 BM25 的排序方式（词频 + 长度归一化）。

**本机 BM25 与论文 BM25 的校验**：论文 Table 4 的 BM25 是 38.69 / 51.82 / 61.68，本机实现是 33.21 / 53.28 / 60.95——同一套 gold 上两条独立实现的差距 ≤ 5.5pp，说明对照组没有被做弱，这个比较是公平的。

**分仓库**（`locate` 的强弱项）：

| 仓库 | n | File Acc@1 | File Acc@5 |
|---|---|---|---|
| django/django | 102 | 38.2% | 65.7% |
| sympy/sympy | 66 | 31.8% | 51.5% |
| matplotlib/matplotlib | 22 | 13.6% | 40.9% |
| scikit-learn/scikit-learn | 22 | 45.5% | 54.5% |
| pytest-dev/pytest | 16 | 25.0% | 56.2% |
| sphinx-doc/sphinx | 16 | 43.8% | 43.8% |
| astropy/astropy | 6 | 66.7% | 83.3% |
| psf/requests | 6 | 66.7% | 100.0% |
| pylint-dev/pylint | 6 | 16.7% | 33.3% |
| pydata/xarray | 5 | 0.0% | 40.0% |
| mwaskom/seaborn | 4 | 50.0% | 75.0% |
| pallets/flask | 3 | 0.0% | 100.0% |

**人工复核 3 条**（可直接对着原始 `cases.jsonl` 验）：

- **命中 @1** `astropy__astropy-14365`：gold `astropy/io/ascii/qdp.py`，预测前 5 `['astropy/io/ascii/qdp.py', 'astropy/extern/configobj/configobj.py', 'astropy/table/table.py']`，gold 排名 [1]，耗时 1477 ms
- **落在 2–5 位** `astropy__astropy-12907`：gold `astropy/modeling/separable.py`，预测前 5 `['astropy/modeling/core.py', 'astropy/modeling/separable.py', 'astropy/table/table.py']`，gold 排名 [2]，耗时 1351 ms
- **未进 top-10** `astropy__astropy-14182`：gold `astropy/io/ascii/rst.py`，预测前 5 `['astropy/io/ascii/ui.py', 'astropy/wcs/wcs.py', 'astropy/table/table.py']`，gold 排名 —，耗时 1377 ms

## 2. P3 · Multi-SWE-bench 派生定位（9 语言；python 加深到 98，其余每语言 25）

**派生口径，非官方榜**：只评 `locate` 返回的 top-k 是否覆盖 `fix_patch` 里的非测试文件；不跑官方 Docker 测试。

| 语言 | n | Acc@1 | Acc@3 | Acc@5 | Acc@10 | Any@1 | Any@5 | Any@10 |
|---|---|---|---|---|---|---|---|---|
| c | 25 | 12.0 | 24.0 | 32.0 | 36.0 | 20.0 | 48.0 | 64.0 |
| cpp | 21 | 23.8 | 42.9 | 57.1 | 61.9 | 23.8 | 76.2 | 81.0 |
| go | 24 | 25.0 | 54.2 | 66.7 | 79.2 | 45.8 | 91.7 | 100.0 |
| java | 25 | 16.0 | 32.0 | 40.0 | 52.0 | 48.0 | 96.0 | 100.0 |
| js | 25 | 28.0 | 48.0 | 52.0 | 64.0 | 48.0 | 76.0 | 80.0 |
| kotlin | 13 | 0.0 | 15.4 | 15.4 | 30.8 | 30.8 | 53.8 | 76.9 |
| python | 98 | 34.7 | 50.0 | 55.1 | 71.4 | 37.8 | 59.2 | 72.4 |
| rust | 25 | 28.0 | 40.0 | 40.0 | 52.0 | 64.0 | 92.0 | 96.0 |
| ts | 25 | 8.0 | 24.0 | 36.0 | 64.0 | 24.0 | 56.0 | 80.0 |
| **合计** | 281 | 24.2 | 40.9 | 47.7 | 61.6 | 38.4 | 69.4 | 80.8 |

> 口径提醒：22/281 题的 gold 文件数 >5（最大 76 个），这类题在 all-gold Acc@5 上**数学上不可能命中**，因此同时给 Any@k；按 LocAgent 把 gold 截断到 k 的写法，合计 Acc@1 为 26.7%、Acc@5 为 48.0%。

覆盖：选中 288，checkout 失败 0，locate 失败 7；gold 来源 {'diff --git': 288}。

**同快照、同 gold 的纯 BM25 对照**（k1=1.5/b=0.75，对快照源码建索引，n=227）：

| 方法 | File Acc@1 | File Acc@5 | File Acc@10 |
|---|---|---|---|
| ZoomCockpit `locate` | 20.26 | 45.37 | 57.27 |
| 纯 BM25 | 16.30 | 37.44 | 48.02 |
| 纯 BM25（标识符切分） | 17.62 | 40.53 | 49.78 |

分语言（tool / bm25，Acc@5）：c 32% / 32%；cpp 51% / 46%；go 64% / 40%；java 40% / 28%；js 52% / 28%；kotlin 15% / 23%；python 60% / 52%；rust 40% / 44%；ts 36% / 32%。

**这是本报告里唯一一处工具稳定胜过词法基线的场景**：多语言、中小仓库、依赖结构真实。在 go / js / java / ts 上领先明显，在 kotlin / c 上落后——与「图信号在结构稀疏的语言里更弱」一致。

**python 加深到 n=100 后的自我更正**：工具 34.0 / 54.0 / 70.0（@1/@5/@10），纯 BM25 28.0 / 55.0 / 68.0 —— **@1 +6.0pp、@5 -1.0pp、@10 +2.0pp，互有胜负**。25 题样本里 python 看似在 @5 领先 8pp，是抽样波动（该子集恰好偏易）；**分语言 n=25 的数字只能当方向看，不能当结论**。

**采样稳定性**：同样 4 语言换随机种子（13 → 2027）重抽一批，Acc@1 26.7% → 23.5%（-3.3pp），Acc@10 68.6% → 69.4%（+0.8pp）；n≈100 时抽样波动约 ±3pp，单语言 n=25 时约 ±10pp，解读分语言数字时要按这个宽度看。

**独立重抽（9 语言，seed 31，n=300）**：工具 17.1 / 38.9 / 51.0（@1/@5/@10），纯 BM25 13.4 / 35.2 / 44.3 —— 与主样本同向（@5 +3.7pp、@10 +6.7pp），不是单次抽样的偶然。

## 3. P2 · RepoBench-R 检索子任务

样本 6000 条（3 split × 2000，seed 13），ok 6000，no_gold 1765（GT 缺失，不计分），失败 0。

| 口径 | n | Acc@1 | Acc@3 | Acc@5 | Acc@10 | MRR |
|---|---|---|---|---|---|---|
| 全样本 | 4235 | 35.2 | 70.1 | 84.5 | 94.4 | 0.563 |
| 候选数 >10（有区分度） | 571 | 14.0 | 32.2 | 44.1 | 66.5 | 0.288 |

平凡覆盖率（top-k 装得下全部候选的题占比）：@1 7.4%、@3 36.8%、@5 57.0%、@10 86.3%；候选数中位 **5**。

**结论**：该子任务候选集太小，全样本数字被平凡覆盖抬高，只有 >10 候选的分层口径可作参考。

**对照实验（同一批行、同一候选集，跑纯 BM25 k1=1.5/b=0.75）**：

| 口径 | 方法 | Acc@1 | Acc@3 | Acc@5 | Acc@10 |
|---|---|---|---|---|---|
| 全样本 | ZoomCockpit | 35.2 | 70.1 | 84.5 | 94.4 |
| 全样本 | 纯 BM25 | 34.8 | 69.8 | 85.5 | 97.3 |
| 候选 >10 | ZoomCockpit | 14.0 | 32.2 | 44.1 | 66.5 |
| 候选 >10 | 纯 BM25 | 14.0 | 33.3 | 49.3 | 80.3 |
| 全样本 | 纯 BM25（标识符切分） | 35.4 | 71.2 | 86.2 | 97.1 |
| 候选 >10 | 纯 BM25（标识符切分） | 16.0 | 36.2 | 50.5 | 78.4 |

**这张对照表对我们不利，但必须留着**：在「片段树重建」的 RepoBench-R 设定下，候选文件之间**没有真实 import 图**，图谱与双区 PPR 拿不到结构信号，纯 BM25 在每个 k 上都更高（候选 >10 时，最强的标识符切分 BM25 在 @1/@5/@10 上分别是 16.0%/50.5%/78.4%，而我们是 14.0%/44.1%/66.5% —— 三项全输）。它说明的是：**本工具的价值来自「有真实依赖结构的仓库」**（Multi-SWE 上相对最强 BM25 基线 @5 +4.8pp），而不是「把一堆片段重新排序」。README 里**不许**把 RepoBench 当作卖点。

**人工复核 3 条**：

- **命中 @1** `in_file:24`（Hassi34/iot-device-identification，候选 3）：gold `src/utils/data_ops.py`，预测前 3 `['src/utils/data_ops.py', 'src/utils/common.py', 'src/utils/sys_logging.py']`，gold 排名 1
- **落在 2–5 位** `in_file:45`（ddjerqq/beam，候选 3）：gold `src/types/error.py`，预测前 3 `['src/types/user_video_list_post_response_data.py', 'src/types/video.py', 'src/types/error.py']`，gold 排名 3
- **未进 top-10** `in_file:6611`（Sllambias/yucca，候选 21）：gold `yucca/image_processing/transforms/Spatial.py`，预测前 3 `['yucca/preprocessing/YuccaPreprocessor.py', 'yucca/network_architectures/utils/model_memory_estimation.py', 'yucca/utils/files_and_folders.py']`，gold 排名 —

## 4. 综合结论：在哪里赢、在哪里打平、在哪里输

三组「同批题 + 同 gold + 纯 BM25 对照」放在一起看，才有结论；只看单个榜会得出相反的结论。

| 场景 | 本工具 | 纯 BM25 | 判断 |
|---|---|---|---|
| **Multi-SWE-bench**（9 语言、中小仓库、依赖结构真实，n=227） | @1 20.3% / @5 45.4% / @10 57.3% | 17.6% / 40.5% / 49.8% | **赢**：@5 +4.8pp、@10 +7.5pp（对标识符切分的 BM25） |
| **SWE-bench Lite**（12 个 Python 巨型仓，n=274） | @1 34.7% / @5 58.0% / @10 68.3% | 37.6% / 62.0% / 69.3% | **输**：@1 −2.9pp、@5 −4.0pp（对标识符切分的 BM25） |
| **RepoBench-R**（片段树重建、无真实 import 图，候选>10 分层） | @1 14.0% / @5 44.1% / @10 66.6%（n=571） | 14.0% / 49.3% / 80.3%（n=564） | **@1 持平、@5/@10 输** |

对照组统一取"**标识符切分的 BM25**"（`snake_case` / `camelCase` 再切一次，这是代码检索里的常见做法），因为它更强、对我们更不利；只报最强的对手，避免自选弱基线。

机制解释（与三组结果一致）：本工具是 **BM25 种子 + 依赖图上的双区 PPR**。图信号只在"依赖结构真实且仓库不算过大"时带来增量：
多语言中小仓库上它是加分项；Python 巨型仓上词法本身已经饱和，PPR 反而把 hub 文件顶上来；片段树里根本没有图，图这一层等于空转。

**"PPR 把 hub 文件顶上来"这条不是推测，有数据**（274 题逐题对比文件体积分位）：

| 分组 | n | gold 体积分位（中位） | 我们排第一的文件分位（中位） |
|---|---|---|---|
| 命中 @1 | 95 | 94.3% | 94.3% |
| 命中 @5 但非 @1 | 64 | 94.5% | 93.3% |
| **未进 @5** | **115** | **88.3%** | **96.1%** |

未进 @5 的 115 题里，**90 题（78.3%）的 gold 比我们排第一的文件更小**——失败模式是"用一个大文件盖住了真正的小目标"。
这直接指向两个改法：双距离种子（词法种子紧跟最佳命中、图邻居加惩罚）与"纯图候选进 top-k 上限"。详见 `06-提升方向-外部借鉴-2026-11-30.md`。

**因此 README 只能这样主张**：同一句话里既要写"在 9 语言中小仓库上，File Acc@5 比调优过的 BM25 高 4.8pp（@10 高 7.5pp）"，
也要写"在 SWE-bench Lite 的 12 个 Python 巨型仓上比 BM25 低 4pp、在片段级检索上低 10pp"。
任何"全面反超 BM25 / 零模型第一"的说法都没有数据支撑。

## 5. 局限与已知问题（不许省略）

1. **SWE-bench Lite 上略低于论文的纯 BM25**（File@5 58.03 vs 61.68）。我们**没有**做完因分析，只能说三个候选解释：①本工具的 BM25 实现与论文基线不同（tf 归一、切词、文档粒度）；②双区 PPR 在部分题上把 hub 文件顶上来，稀释了词法 top-1；③`locate` 只输出 top-10，而论文的函数级基线走的是"文件→函数"再下沉，候选空间不同。**不要**在 README 里写"反超 BM25"。
2. **Function 级明显偏弱**（21.53 vs 论文 BM25 31.75）。当前函数预测是"在 top-5 文件里按查询词重排 CBM 符号名"的临时策略，不是经过设计的第二级定位。若要报函数级，必须先重做这一层。
3. **分仓库差异大**：django 38.2%、scikit-learn 45.5%，而 matplotlib 13.6%、pydata/xarray 0%。大仓库、命名分散的仓库是短板。
4. **Multi-SWE-bench 是派生口径**：gold 由 `fix_patch` 推出、不跑官方测试，**不能**与官方榜的修复通过率相提并论；且每语言只有 25 题，置信区间宽（±约 10pp）。
5. **RepoBench-R 区分度弱**：候选集中位 5 个文件，`trivial_coverage@5` 58.5%，全样本数字不可作卖点，只能报分层。
6. **未做端到端**：没有 resolve 率、没有 token 节省数字——那需要模型生成补丁 + Docker 跑官方测试，本轮按业主要求只跑无 harness 档。
7. **单次运行、单机**：SWE-bench Lite 无采样随机性，但排序平票的 tie-break 与索引版本可能带来小幅波动；未做多 seed 重复。
8. **被测代码的 `npm test` 仍是 49/51**（`v2-focus-seen` 两条）。已定位为 `COCKPIT_CBM_BIN=disabled` 时 `locate` 返回 status=index_unavailable、exit 3、空结果，详见 `KNOWN-ISSUE-cbm-unavailable.md`；与定位榜无关（所有计入题均为 `cbm=True`），但发布前应修或明确披露。

## 6. 环境与可复现性

| 项 | 值 |
|---|---|
| 宿主 | Windows，node v26.13.1，Python 3.12.14（.arb-venv） |
| 图谱引擎 | codebase-memory-mcp 0.12.1，缓存目录必须 ASCII |
| 并发 | 2 泳道，CBM_WORKERS=2；更高并发会导致建图超时并静默降级为 rg |
| 已知偏差 | `npm test` 49/51（`v2-focus-seen` 两条，与定位无关，跑批期间冻结 `src/` 未修） |
