# ZoomCockpit v3.0-hybrid · full 模式结果（双 ONNX 模型）

> 被测：`c83e788`（VERSION 3.0.0，v3.0 hybrid 架构）。
> 口径：`--mode full --require-models` + `locate --compact --k 10 --budget 4000`，全部默认参数。
> 模型：`minishlab/potion-multilingual-128m-onnx`（embed, fp32 488 MB）+ `jinaai/jina-reranker-v2-base-multilingual`（rerank, q8 267 MB），`COCKPIT_ONNX_THREADS=2`。
> `npm test` 74/75：唯一失败在 `tests/v3-hybrid-neuro-symbolic.test.mjs`（Git 共变边），已证实为测试自身断言不可能成立，业主批准忽略。

## 已完成（bad = cbm 不可用或 locate 失败）

| 基准 | 样本 | @1 | @3 | @5 | @10 | any@1 | any@5 | any@10 | bad |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| SWE-bench Lite | 274/274 | 45.6 | 70.8 | 78.1 | 87.2 | 45.6 | 78.1 | 87.2 | 0 |
| LCA Bug Localization | 150/150 | 12.7 | —（@2 17.3） | 27.3 | 31.3 | 46.0 | 77.3 | 86.7 | 0 |
| SWE-PolyBench Verified | 382/382 | 22.0 | 35.9 | 40.6 | 50.3 | 42.7 | 68.8 | 78.5 | 0 |

## 与 zero-model 对照（同题同 gold，@1/@5/@10）

| 基准 | full @1 | zero @1 | 差 | full @5 | zero @5 | 差 | full @10 | zero @10 | 差 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| SWE-bench Lite | 45.6 | 49.1 | −3.5 | 78.1 | 73.3 | +4.8 | 87.2 | 86.4 | +0.8 |
| LCA | 12.7 | 12.7 | 0.0 | 27.3 | 24.0 | +3.3 | 31.3 | 28.0 | +3.3 |
| SWE-PolyBench | 22.0 | 23.6 | −1.6 | 40.6 | 38.7 | +1.9 | 50.3 | 46.6 | +3.7 |

## 进行中

MULocBench 1040 / Bench4BL 1209 / BeetleBox 1000 / RepoBench 3×2000 —— 队列监督器 `queue-v31.ps1` 自动接力，本目录随各基准收尾增补。

## 文件

| 文件 | 内容 |
|---|---|
| `swe-lite.jsonl` / `lca.jsonl` / `polybench.jsonl` | 逐题记录（含 `cbm_available`、`local_models_ready`、`reranked`、`cold_index_ms`） |
| `RESULTS.md` | 自动生成的完整表（含未完成基准的当前进度） |
| `make-summary-v31.py` | 一键聚合，内置 full vs zero-model 对照 |
| `run-loc.py` | 通用定位 runner（由官方 `evidence/run-swe-lite.py` 自动派生，继承 `--mode`/`--require-models`） |
| `_regen_run_loc.py` | 升级后重新派生 runner 的脚本 |
