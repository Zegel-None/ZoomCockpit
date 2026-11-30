# 复现手册（权威基准实测，2026-11-30）

> 目的：任何人拿到这台机器（或等价环境）都能把 `RESULTS-authoritative-2026-11-30.md` 里的数字重跑出来。
> 所有命令都在 `public-benchmarks/` 目录下执行；路径按本机实际情况替换。

## 0. 前置

| 项 | 要求 | 本机实际 |
|---|---|---|
| 被测代码 | `ZoomCockpit-evidence-dev` v2.0.0，**工作区干净** | HEAD `473b99b`，干净 |
| Node | ≥ 22.5 | v26.13.1 |
| Python | ≥ 3.10，需 `pyarrow` / `requests` / `huggingface_hub` | `.arb-venv` 3.12.14（**没有** pandas / numpy，脚本不依赖） |
| 图谱引擎 | `codebase-memory-mcp` 已安装 | `%USERPROFILE%\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe` |
| 磁盘 | ≥ 120 GB 空闲（worktree + 索引） | D: 1.9 TB / C: 70 GB |

**两条硬约束（踩过坑，违反会得到假分）**

1. `--index-cache` / `COCKPIT_CBM_CACHE_DIR` **必须纯 ASCII**。路径含中文（本目录名就是 `04-待补外部实验脚手架`）时引擎 exit 1、索引为空、`locate` 恒返回 `index_unavailable`，指标会**静默变 0**。
2. 单轮并发不要超过 **2 条泳道 × CBM_WORKERS=2**；更高并发会让建图在 120 s 处超时，记录表现为 `cbm_available=false`（走了 rg 降级，口径不一致）。出现这种记录要**隔离重跑**，不能算分。
3. `run-multiswe.py` **不会自动清理索引缓存**：python×100 一轮就留下 **29 GB**（`%TEMP%\zc-mswe-idx-*`）。每轮跑完手动删掉对应目录，否则 C 盘会被吃光（本轮已因此清理过两次）。

## 1. SWE-bench Lite 定位（274 题）

```powershell
$BENCH='D:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\04-待补外部实验脚手架\public-benchmarks'
$PY="$BENCH\.arb-venv\Scripts\python.exe"

# 1.1 取数据：官方 test 集 + LocAgent 的定位标注（GT）
& $PY -c "from huggingface_hub import hf_hub_download as d; import shutil; shutil.copyfile(d(repo_id='princeton-nlp/SWE-bench_Lite',repo_type='dataset',filename='data/test-00000-of-00001.parquet'), r'$BENCH\swe-lite-data\test-00000-of-00001.parquet')"
& $PY -c "from huggingface_hub import hf_hub_download as d; import shutil; shutil.copyfile(d(repo_id='czlll/SWE-bench_Lite',repo_type='dataset',filename='data/test-00000-of-00001.parquet'), r'$BENCH\swe-lite-data\czlll-localization-gt.parquet')"

# 1.2 跑批（分块驱动：每轮两片各 40 题，块间清索引缓存）
pwsh -NoProfile -File "$BENCH\run-swe-chunked.ps1"

# 1.3 出分
& $PY "$BENCH\make-report.py"
```

- 单实例：codeload tar.gz 下载 + 解包（0–110 s，命中缓存则 0）+ CBM 建图（django 25–30 s，小型仓 1–2 s）+ `locate`（中位 1.5 s）。
- 274 题实测总耗时约 **4 小时**（2 泳道，含两次因并发过高导致的返工）。
- 产物：`swe-lite-results/cases.jsonl`（每题的 top-10、gold、耗时、cbm 状态）、`summary.json`。

## 2. Multi-SWE-bench 派生定位（9 语言 × 25 题）

```powershell
$CBM = "$env:USERPROFILE\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe"
$REPO='D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit-evidence-dev'

# 4 语言（先行实验）
& $PY "$BENCH\run-multiswe.py" --cockpit $REPO --cbm $CBM `
  --repos-dir 'D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\_snap' `
  --index-cache "$env:TEMP\zc-mswe-idx" --output-dir "$BENCH\multiswe-results" `
  --langs python,ts,go,java --per-lang 25 --seed 13 --cbm-workers 2

# 5 语言扩展
& $PY "$BENCH\run-multiswe.py" --cockpit $REPO --cbm $CBM `
  --repos-dir 'D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\_snap' `
  --index-cache "$env:TEMP\zc-mswe-idx2" --output-dir "$BENCH\multiswe-results2" `
  --langs rust,c,cpp,js,kotlin --per-lang 25 --seed 13 --cbm-workers 2
```

- 样本清单在 `multiswe-results*/sample.jsonl`（lang / repo / instance_id / base_commit），可直接核对。
- gold = `fix_patch` 的 `diff --git` 文件集合，默认排除测试文件（各语言规则见 `run-multiswe.py:is_test_file`）。
- 产物：`cases.jsonl` + `summary.json`（分语言 Acc@k / AnyAcc@k / Recall@k / 覆盖与失败计数）。

## 3. RepoBench-R 检索子任务（3 split × 500）

```powershell
& $PY "$BENCH\run-repobench.py" --cockpit $REPO --cbm $CBM `
  --index-cache "$env:TEMP\zc-repobench-idx" `
  --output-dir "$BENCH\repobench-results" --per-split 500 --seed 13
```

- 数据集 `tianyang/repobench_python_v1.1`（23,561 行 / 472 MB），脚本按前缀发现带哈希的 parquet 文件名。
- **`gold_snippet_index` 的语义是"跨文件定义出处"，不是"含 next_line 的 snippet"**；`in_file` split 的该字段全为 -1（无 GT）。这两点已在脚本内固化，README 与报告里必须照此措辞。
- 产物：`cases.jsonl`（每题候选数、top10、gold 来源）、`summary.json`（含 `trivial_coverage` 与候选数 >10 的分层指标）。

## 4. 校验清单（发布前逐条打勾）

- [ ] `RESULTS-*.md` 顶部的 VERSION / HEAD / 工作区状态是当次跑批的
- [ ] `swe-lite-results` 里 `cbm_available=false` 或 `ok=false` 的记录数为 **0**（否则隔离重跑）
- [ ] 每题记录数 = 274（去重后），12 个仓库齐全
- [ ] Multi-SWE 每语言的 `selected` 与实际 `scored` 差异有解释（shortfall / checkout 失败）
- [ ] RepoBench 报告里同时给出全样本与"候选>10"分层两套数
- [ ] README 中不再出现"官方名次 / 权威榜 / 零模型第一"这类措辞
