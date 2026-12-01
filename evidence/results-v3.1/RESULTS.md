# ZoomCockpit v3.0-hybrid 基准结果（full 模式，双 ONNX 模型）

> 被测：`c83e788`（v3.0 hybrid，VERSION 3.0.0）。`npm test` 74/75，唯一失败已证实为测试写错（`files.length < 4` 守卫 vs 2 文件夹具），业主批准忽略。
> 口径：`--mode full --require-models`，`locate --compact --k 10 --budget 4000`，全部默认参数。
> 模型：potion-multilingual-128m（embed, fp32 488 MB）+ jina-reranker-v2-base（rerank, q8 267 MB），`COCKPIT_ONNX_THREADS=2`。
> all-gold = 金标全部落在 top-k；any-gold = 命中任意一个。只记事实。

| 基准 | 已跑 / 总数 | @1 | @3 | @5 | @10 | any@1 | any@5 | any@10 | bad |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| SWE-bench Lite | 274 / 274 | 45.6 | 70.8 | 78.1 | 87.2 | 45.6 | 78.1 | 87.2 | 0 |
| Multi-SWE | 299 / 300 | 33.8 | 50.8 | 54.8 | 64.9 | 55.5 | 81.3 | 89.6 | 0 |
| SWE-PolyBench Verified | 382 / 382 | 22.0 | 35.9 | 40.6 | 50.3 | 42.7 | 68.8 | 78.5 | 0 |
| LCA Bug Localization | 150 / 150 | 12.7 | — | 27.3 | 31.3 | 46.0 | 77.3 | 86.7 | 0 |
| MULocBench | 436 / 1040 | 16.1 | 25.7 | 33.0 | 41.1 | 32.8 | 59.9 | 67.7 | 0 |
| Bench4BL (14 subjects) | 0 / 1209 | — | — | — | — | — | — | — | — |
| BeetleBox | 0 / 1000 | — | — | — | — | — | — | — | — |

## full 模式 vs zero-model（同题同 gold）

| 基准 | 指标 | full | zero-model | 差 |
|---|---|---:|---:|---:|
| SWE-bench Lite | @1 | 45.6 | 49.1 | -3.5 |
| SWE-bench Lite | @3 | 70.8 | 66.3 | +4.5 |
| SWE-bench Lite | @5 | 78.1 | 73.3 | +4.8 |
| SWE-bench Lite | @10 | 87.2 | 86.4 | +0.8 |
| Multi-SWE | @1 | 33.8 | 35.6 | -1.8 |
| Multi-SWE | @3 | 50.8 | 49.7 | +1.1 |
| Multi-SWE | @5 | 54.8 | 55.7 | -0.9 |
| Multi-SWE | @10 | 64.9 | 66.1 | -1.2 |
| SWE-PolyBench Verified | @1 | 22.0 | 23.6 | -1.6 |
| SWE-PolyBench Verified | @3 | 35.9 | 34.0 | +1.9 |
| SWE-PolyBench Verified | @5 | 40.6 | 38.7 | +1.9 |
| SWE-PolyBench Verified | @10 | 50.3 | 46.6 | +3.7 |
| LCA Bug Localization | @1 | 12.7 | 12.7 | +0.0 |
| LCA Bug Localization | @2 | 17.3 | 19.3 | -2.0 |
| LCA Bug Localization | @5 | 27.3 | 24.0 | +3.3 |
| LCA Bug Localization | @10 | 31.3 | 28.0 | +3.3 |
| MULocBench | @1 | 16.1 | 12.4 | +3.7 |
| MULocBench | @3 | 25.7 | 22.1 | +3.6 |
| MULocBench | @5 | 33.0 | 25.5 | +7.5 |
| MULocBench | @10 | 41.1 | 31.1 | +10.0 |
