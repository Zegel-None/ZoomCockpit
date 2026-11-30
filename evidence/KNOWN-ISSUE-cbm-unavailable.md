# 已知缺陷：`COCKPIT_CBM_BIN=disabled` 时 `locate` 返回 exit 3 与空结果

> 记录时间：2026-11-30 04:50（跑批期间只做诊断，**未改 `src/`**，以免前后题口径不一致）
> 影响范围：`npm test` 的 `tests/v2-focus-seen.test.mjs` 两条失败；**不影响本轮三个基准的任何分数**（所有计入的题都是 `cbm=True`）。

## 复现（最小）

```powershell
$d = "$env:TEMP\zc-issue-repro"; # 只有两个文件的极小仓库
$env:COCKPIT_CBM_BIN = 'disabled'
node bin/zoom-cockpit.mjs locate syncLedger --root $d --compact
# => {"status":"index_unavailable","fallback":"workspace_search"}   exit=3
```

同样调用把 `COCKPIT_CBM_BIN` 去掉（引擎可用）：

```json
{"status":"ok","total":2,"results":[{"file":"src/alpha.ts","score":0.564417,...},{"file":"src/beta.ts",...}],"omitted":0}
```
exit=0。

## 与单测的冲突

`tests/v2-focus-seen.test.mjs` 的两条用例都设置了 `COCKPIT_CBM_BIN='disabled'`，然后断言
`exitCode === 0` 且 `results[0].file` 有值（分别是 `--exclude-seen` 与 MCP `seen` 遮罩）。
实测得到 `exit 3` + 无 `results`，因此报：

- `expected 3 to be +0`
- `Cannot read properties of undefined (reading '0')`

## 两种解释（未定论）

1. **契约已变**：代码有意在索引不可用时返回 `index_unavailable` 让调用方自己降级，而单测还停留在"无 CBM 也要给出排序"的旧契约 → 改测试即可。
2. **真回归**：`rg` 兜底（`src/core/rg-fallback.mjs`）在极小仓库/`--compact` 路径上没有生效，本该返回排序却返回了不可用 → 改代码。

判定需要一行日志：在 `dispatchCockpitCommand` 的 `locate` 分支里打印"为什么没走 rg 兜底"。跑完 24 小时窗口后再做，避免中途改 `src/`。

## 与基准的关系

- SWE-bench Lite：274/274 `cbm=True`，无降级记录；相关失败已在 `swe-lite-results/quarantine/` 隔离并重跑。
- Multi-SWE-bench：`index_unavailable` 的记录**计为失败、不计 0 分**（覆盖表里单列），因此不会污染 Acc@k。
- RepoBench：走的是候选片段树，索引不可用时脚本会以 preflight 断言直接退出，不会静默出分。
