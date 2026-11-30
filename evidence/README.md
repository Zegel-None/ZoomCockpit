# evidence/：公开基准的完整脚手架与原始结果

这个目录是 **ZoomCockpit 全部公开基准实测的可复现材料**：脚本、逐题结果、对照实验、分析脚本，以及当时的交接文档。
README 里的每一个基准数字都能在这里找到对应的原始 JSONL，并能用本目录的脚本重跑。

> 版本：v2.0.0（`HEAD 473b99b`，跑批期间 `src/` 冻结未改）
> 跑批方式：`node bin/zoom-cockpit.mjs locate --compact --k 10 --budget 4000 "<问题>"`，全默认参数，零模型、零向量库、零付费 API

---

## 目录结构

```
evidence/
├─ REPRODUCE.md                 复现手册：逐条命令 + 硬约束 + 发布前校验清单
├─ RESULTS-authoritative-*.md  主报告：口径、七张表、分仓库、人工复核、局限
├─ RESULTS-ONE-PAGE.md          一页成绩单
├─ HANDOFF-2026-11-30.md        交接文档（含"我犯过的错与被推翻的数字"）
├─ TEST-LEDGER-2026-11-30.md    逐次跑批台账（含失败的尝试）
├─ KNOWN-ISSUE-cbm-unavailable.md  CBM 不可用时 locate 的行为缺陷
├─ 05-权威基准跑分计划-*.md      开跑前的计划
├─ 06-提升方向-外部借鉴-*.md     7 条改进方案（外部证据 + 成本 + 验收）
│
├─ run-swe-lite.py              SWE-bench Lite 274 题（分片/分块/断点续跑）
├─ run-swe-chunked.ps1          分块驱动（每轮两片各 40 题，块间清缓存）
├─ run-multiswe.py              Multi-SWE 派生定位（9 语言）
├─ run-repobench.py             RepoBench-R 检索子任务
├─ run-*-bm25.py                三套纯 BM25 对照（同批题、同 gold、同候选集）
├─ make-report.py               从原始 JSONL 重渲染主报告（幂等）
├─ analyze-hub.py               文件体积分位分析（验证 hub 稀释）
├─ analyze-fusion.py            工具 × BM25 的 RRF 融合模拟
├─ analyze-swe-lite.py / analyze-repobench.py   分仓库强弱 + 人工复核样例
├─ start-benches.ps1            一次性拉起多条泳道（幂等）
│
├─ swe-lite-results/            274 题逐题记录 + 隔离的失败记录
├─ swe-lite-bm25/               BM25 对照 summary、逐题预测、融合模拟、hub 分析
├─ multiswe-*/                  各语言批次（cases/summary/sample）
├─ multiswe-bm25/               各批次的 BM25 对照
├─ repobench-results/           3×500 首轮
├─ repobench-results-2k/        3×2000 扩样
└─ repobench-bm25/              两种分词器的对照
```

---

## 先读什么

| 想知道 | 读 |
|---|---|
| 结论与口径 | `RESULTS-authoritative-2026-11-30.md` 第 0 节 |
| 每题的原始数据 | `swe-lite-results/cases*.jsonl`、`multiswe-*/cases.jsonl`、`repobench-results-2k/cases.jsonl` |
| 哪些数字被推翻过 | `HANDOFF-2026-11-30.md` 第 9 节（10 条） |
| 怎么重跑 | `REPRODUCE.md` |
| 下一步改什么 | `06-提升方向-外部借鉴-2026-11-30.md` |

---

## 三条硬约束（违反会得到假分）

1. **索引缓存路径必须纯 ASCII**：`--index-cache` 指向含中文的目录时，`codebase-memory-mcp` 会 exit 1、索引为空、`locate` 恒返回 `index_unavailable`，**指标静默变 0**。
2. **并发不超过 2 条泳道 × `CBM_WORKERS≤4`**：更高并发会让建图卡在 120 秒超时，记录里表现为 `cbm_available=false`（悄悄降级成 rg），这种记录必须隔离重跑。
3. **`run-multiswe.py` 不自动清理索引缓存**：python×100 一轮留下约 **29 GB**（`%TEMP%\zc-mswe-idx-*`）。每轮跑完手动删。

---

## 脚本里写死的东西（换机器必改）

这些脚本是按本机路径写死的，远端接手时改三处即可：

| 变量 | 本机值 | 说明 |
|---|---|---|
| `BENCH` / `LAB` | `.../public-benchmarks` → 现在就是本目录 | 脚本用 `Path(__file__).parent`，**不用改** |
| 被测仓库 | `D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev` | 改成远端 clone 路径 |
| CBM 二进制 | `%USERPROFILE%\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe` | `node bin/zoom-cockpit.mjs setup` 生成 |
| 快照根 | `D:\...\.zc-swe-lite-repos`、`D:\...\.zc-multiswe\_snap` | 首次跑会自动下载（约 8 GB + 6 GB） |

`make-report.py` 接受 `--cockpit <路径>`（默认取本目录的父目录，即仓库根）与 `--head <sha>`
（把报告头部钉在跑批时的提交上，例如 `--head 473b99b`；不加则取当前 HEAD）。

---

## 数据来源（都在公共数据集上，可重新下载）

| 基准 | 数据集 | 本目录里有什么 |
|---|---|---|
| SWE-bench Lite | `princeton-nlp/SWE-bench_Lite` + `czlll/SWE-bench_Lite`（LocAgent 的定位标注） | 结果与逐题预测；parquet 未入库，用 `REPRODUCE.md` 的命令下载 |
| Multi-SWE-bench | `ByteDance-Seed/Multi-SWE-bench`（per-repo jsonl） | 结果与样本清单（含 lang/repo/instance_id/base_commit） |
| RepoBench | `tianyang/repobench_python_v1.1` | 结果与 6000 条样本清单 |
| 对照 | 自建 Okapi BM25（k1=1.5 / b=0.75） | 两种分词器各一套 summary + 逐题预测 |

---

## 一个提醒

这个目录里的数字是**测量结果**，不是宣传材料。它们显示：Multi-SWE 是唯一稳定领先的场景；SWE-bench Lite 与 RepoBench 都低于调优过的 BM25。
改代码后请用同一套脚本重测，并同时看这三个基准——**只在其中一个涨、把另一个弄崩的改动不算成功**。
