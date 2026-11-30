# 一页成绩单（ZoomCockpit v2.0 · 离线定位基准 · 2026-11-30）

> 被测代码：`ZoomCockpit-evidence-dev` **v2.0.0 / HEAD 473b99b / 工作区干净**
> 跑法：`node bin/zoom-cockpit.mjs locate ... --json`，**零模型、零向量库、零 API、无 agent harness**
> 对照组：同批题、同 gold、同一候选集上自建的 **Okapi BM25**（k1=1.5/b=0.75），并给出"标识符切分"的加强版
> 原始数据：`swe-lite-results/`、`multiswe-*/`、`repobench-results-2k/`、`*-bm25/`

---

## 一句话结论

**在 9 语言的中小仓库上是真的赢，在 Python 巨型仓上输给调优过的 BM25，在片段级检索上明显输。**
任何"全面反超 BM25 / 零模型第一"的表述都没有数据支撑。

---

## 三张表

### 1. SWE-bench Lite 定位（274 题，LocAgent 标注，可与论文并排）

| 方法 | File@1 | File@3 | File@5 | File@10 |
|---|---|---|---|---|
| **ZoomCockpit** | **34.67** | **53.28** | **58.03** | **68.25** |
| 纯 BM25（朴素分词） | 33.21 | 53.28 | 60.95 | 68.61 |
| 纯 BM25（标识符切分，最强基线） | **37.59** | **55.84** | **62.04** | **69.34** |

论文刻度：BM25 38.69/51.82/61.68；CodeRankEmbed（embedding）52.55/77.74/84.67；LocAgent+Qwen2.5-32B 75.91/90.51/92.70。
**判断：对最强词法基线全 k 落后 2.9–4.0pp。** 分仓库看，django（102 题）38.2%、sklearn 45.5%、matplotlib 13.6%、xarray 0%。

### 2. Multi-SWE-bench 派生定位（9 语言 / 281 题；非官方榜）

| 方法 | File@1 | File@5 | File@10 |
|---|---|---|---|
| **ZoomCockpit** | **24.2** | **47.7** | **61.6** |
| 纯 BM25（标识符切分） | 17.6 | 40.5 | 49.8 |

分语言 @5：go 64%、python 55%、cpp 57%、js 52%、java 40%、rust 40%、ts 36%、c 32%、kotlin 15%。
**判断：@5 +4.8pp、@10 +7.5pp，是本报告唯一稳定领先的场景。** 独立重抽（c/cpp/go，seed 31，n=111）同向：@5 +6.4pp。

**独立重抽（全 9 语言，seed 31，n=300）**：工具 17.1 / 38.9 / 51.0，BM25 13.4 / 35.2 / 44.3 —— @5 +3.7pp、@10 +6.7pp，同向。

### 3. RepoBench-R 检索子任务（3 split × 2000，候选>10 分层）

| 方法 | File@1 | File@5 | File@10 |
|---|---|---|---|
| ZoomCockpit | 14.0 | 44.1 | 66.5 |
| 纯 BM25 | 14.0 | **49.3** | **80.3** |

**判断：@1 持平、@5/@10 输。** 候选集中位 5、平凡覆盖@5 57%，该子任务区分度弱，且片段树里没有真实依赖图。

---

## 为什么输赢分布是这样（机制）

本工具 = **BM25 种子 + 依赖图上的双区 PPR**：

- 依赖结构真实、仓库中小 → 图信号有增量（Multi-SWE，赢）；
- Python 巨型仓 → 词法本身已饱和，PPR 把 hub 文件顶上来（SWE-bench Lite，输）；
- 片段树 → 根本没有图，图这一层空转（RepoBench，输）。

**"PPR 顶掉小文件"已有数据**（274 题逐题比文件体积分位）：未进 @5 的 115 题里，gold 体积分位 88.3%、而我们排第一的文件是 96.1%；**78.3%（90/115）的漏题，gold 比我们排第一的文件更小**。
失败模式 = 用一个大文件（hub）盖住了真正的小目标，正好对应"双距离种子 + 纯图候选上限"两个改法。

---

## 不能声称的四件事

1. ❌ "在 SWE-bench Lite 上超过 BM25"——对最强基线是**落后**。
2. ❌ "零模型第一 / 权威榜排名"——三个榜的官方赛道都不是纯定位。
3. ❌ "RepoBench 表现好"——@5/@10 明显低于 BM25。
4. ❌ "修复成功率 / 省 token"——本轮按要求只跑无 harness 档，没做端到端。

---

## 可以声称的三件事

1. ✅ 在 9 语言中小仓库的派生定位上，File Acc@5 比调优过的 BM25 **高 4.8pp**（@10 高 7.5pp），且**不依赖任何模型/向量库/API**。
2. ✅ 相对同一批仓库的"弱词法对照"（CBM-FTS），定位质量提升明显（+20.8pp @1）——但这条不能等同于"超过 BM25"。
3. ✅ 全流程可复现：样本清单、随机种子、每题的 top-10、耗时、失败计数全部落盘，`make-report.py` 一条命令重渲染。

---

## 复现入口

```powershell
$BENCH='D:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\04-待补外部实验脚手架\public-benchmarks'
pwsh -NoProfile -File "$BENCH\run-swe-chunked.ps1"                                  # SWE-bench Lite 274 题
& "$BENCH\.arb-venv\Scripts\python.exe" "$BENCH\run-multiswe.py" --help             # 9 语言
& "$BENCH\.arb-venv\Scripts\python.exe" "$BENCH\run-repobench.py" --help            # RepoBench
& "$BENCH\.arb-venv\Scripts\python.exe" "$BENCH\make-report.py"                      # 重渲染本页
```

详见 `REPRODUCE.md`（含两条硬约束：索引缓存必须 ASCII、并发不超过 2 泳道×2 workers）。
