# ZoomCockpit v3.0.0 基准结果

> 被测：v3.0.0 `d7d9e23`（`npm test` 16 files / 72 tests 全绿，exit 0）。
> 口径：`locate --compact --k 10 --budget 4000`，全默认参数；零模型、零向量库。
> all-gold = 金标全部落在 top-k 内；any-gold = 命中任意一个。只记事实，不做分析。

## 已完成

### SWE-bench Lite（274 / 274）

| 指标 | all-gold |
|---|---:|
| @1 | 49.1 |
| @3 | 66.3 |
| @5 | 73.3 |
| @10 | 86.4 |

- `cbm=False` 0 条；`ok=False` 1 条：`pylint-dev__pylint-7080`（locate 返回空列表，重跑后仍为空，`prod_files=841`）
- 中位冷建图 29.6 s、中位 locate 4.58 s
- 对照 v2.1.0（`8e3fde3`）：34.67 / 53.28 / 58.03 / 68.25（@1/@3/@5/@10 中的 @10 未单独记）

### LCA Bug Localization（150 / 150）

| 指标 | all-gold | any-gold |
|---|---:|---:|
| @1 | 12.7 | 48.7 |
| @2（官方口径） | 19.3 | — |
| @5 | 24.0 | 76.0 |
| @10 | 28.0 | 81.3 |

- `cbm=False` 0、`ok=False` 0

## 进行中

| 基准 | 进度 |
|---|---|
| SWE-PolyBench Verified | 见 `RESULTS.md` |
| Multi-SWE | 启动中 |

## 文件

| 文件 | 内容 |
|---|---|
| `swe-lite.jsonl` | SWE-bench Lite 274 题逐题记录 |
| `lca.jsonl` | LCA 150 题逐题记录 |
| `RESULTS.md` | 自动生成的完整表（含未完成基准的当前进度） |
| `make-summary-v3.py` | 一键聚合（兼容 run-loc 与 run-multiswe 两种 schema） |
