# BUG 报告：ZoomCockpit v3.0.0（`2cfca14`）

> 实测时间：2026-11-30 23:44（Asia/Shanghai）｜环境：Windows x64，Node v26.13.1，`npm install` 后 `npm test`
> 结论：**72 条用例中 6 条失败，3 个测试文件红**，CI（`.github/workflows/ci.yml` 跑 `npm test`）会红。

## 总览

```
Test Files  3 failed | 13 passed (16)
Tests       6 failed | 66 passed (72)
exit code   1
```

| # | 文件 | 用例 | 现象 |
|---|---|---|---|
| V1 | `tests/v2-retrieval.test.mjs` | ranks compact high-TF files above huge files … Okapi BM25 | 断言 `0.5040 > 0.7439` 失败——排序反了 |
| V2 | `tests/v2-focus-seen.test.mjs` | auto-tracks seen files … invalidates when modified on disk | 期望 `src/alpha.ts`，实得 `src/bravo.ts` |
| V3 | `tests/v3-hybrid-neuro-symbolic.test.mjs` | strips GitHub Issue template boilerplate & VSCode telemetry via `purifyIssueQuery` | 期望输出**不含** `vsliv368`，实际仍含；同时抛出 `Error: Invalid composition range` |
| V4 | 同上 | lifts 1-hop coupled companions … without dethroning Anchor #1/#2 | 期望结果包含 `services/checkout/outbox-relay.ts`，实际 5 条里没有 |
| V5 | 同上 | builds precision AST contextPack … | `Error: EPERM, Permission denied: C:\Users\Zegel\AppData\Local\Temp\zc-v3-pack-wsLnZ4` |
| V6 | 同上 | enforces bounded LRU disk cache eviction … | `TypeError: Cannot read properties of undefined (reading 'removed')` |

## 关键判断

- **V1、V2 是 v2 行为的回归**：v2.1.0（`8e3fde3`）上这两条是绿的（64/64），v3.0.0 变成红——说明 v3 的重排/遮蔽逻辑改动影响了 v2 已固定的排序结果。
- **V3、V4 是 v3 新功能自测失败**：`purifyIssueQuery` 没清掉 VSCode 遥测串，1-hop 伴侣文件没进 top 结果。
- **V5 可能是 Windows 环境问题**：`EPERM` 出现在临时目录清理路径，建议改成 `rmSync(..., {force:true, maxRetries:3})` 或先 `chmod`；但也可能是 contextPack 在 Windows 上写文件后未释放句柄。
- **V6 大概率是实现与测试不同步**：返回对象上没有 `removed` 字段。

## 复现

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit && git checkout 2cfca14
npm install
npm test
# 单文件
npx vitest run tests/v2-retrieval.test.mjs tests/v2-focus-seen.test.mjs tests/v3-hybrid-neuro-symbolic.test.mjs
```

## 对照（同一台机器、同一套 node_modules）

| 版本 | 提交 | 结果 |
|---|---|---|
| v2.1.0 | `8e3fde3` | 15 files / **64 tests 全绿** |
| v3.0.0 | `2cfca14` | 16 files / 72 tests，**6 红** |

## 影响

按既定规则，测试未绿之前不开跑基准——这 6 条修好后我再跑全量（SWE-bench Lite / Multi-SWE / PolyBench / LCA / MULocBench / Bench4BL 909 / BeetleBox / RepoBench）。
