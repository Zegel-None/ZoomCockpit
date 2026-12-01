# v3.1：v3.0-hybrid full 模式结果与反思（已停止跑批）

> 被测：`c83e788`（VERSION 3.0.0，v3.0 hybrid）。口径：`--mode full --require-models`。
> 业主于 2026-12-01 17:20 指示停止剩余跑批，本目录为**停止时的现状快照 + 反思**。

## 先读哪个

| 想知道 | 读 |
|---|---|
| 现在到底跑到哪、哪些数字可以引用 | **`STATUS-AND-REFLECTION.md`** 第一、二节 |
| 这套评测方法合不合适、路线怎么调 | **`BENCHMARK-FIT-REVIEW.md`**（含工具×覆盖矩阵、四类补充评测） |
| 3–5pp 的差异显不显著、各榜什么水平 | **`ANALYSIS.md`**（配对 bootstrap + McNemar + 分语言/多文件拆解） |
| 逐题明细 | `swe-lite.jsonl` / `lca.jsonl` / `polybench.jsonl` / `multiswe.jsonl` |

## 一句话结论

- 已完成四个基准、`bad=0`：SWE-bench Lite 274（45.6/70.8/78.1/87.2）、LCA 150（12.7/@2 17.3/27.3/31.3）、PolyBench 382（22.0/35.9/40.6/50.3）、Multi-SWE 299（33.8/50.8/54.8/64.9）
- **full 模式相比 zero-model 只换来 1 个显著指标**（SWE @5 +5.1pp，CI [+0.7,+9.5]），代价 3.4–18.8× 延迟
- **八个榜只测了 4 把工具里的 1 把**（`locate`）；`brief` / `zoom --skeleton` / `impact` 零覆盖
- **约 70% 的能力可离线测死，剩下 30%（行为/端到端价值）必须有 agent**，而 30% 恰是产品价值主张核心

## 未完成（数据不完整，不可引用）

| 基准 | 停止时 |
|---|---|
| MULocBench | 610 / 1040（按分片顺序截断，非随机） |
| Bench4BL 1209 / BeetleBox 1000 / RepoBench 3×2000 | 0 |

## 文件说明

| 文件 | 内容 |
|---|---|
| `RESULTS.md` | 自动生成的表（`make-summary-v31.py`），含 full vs zero 对照 |
| `make-summary-v31.py` | 一键聚合，只读 |
| `run-loc.py` | 通用定位 runner，由官方 `evidence/run-swe-lite.py` 自动派生，继承 `--mode`/`--require-models` |
| `_regen_run_loc.py` | 官方 runner 升级后重新派生用（保证口径跟着上游走） |
