# BUG 报告：ZoomCockpit 最新提交 `ac933d7`（VERSION 2.1.0）

> 给开发用。全部为实测结果，命令与输出可复现。
> 报告时间：2026-11-30 14:50（Asia/Shanghai）

---

## 0. 被测对象与环境

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/Zegel-None/ZoomCockpit` |
| 提交 | **`ac933d7`** `refactor: enhance repository analysis and ranking` |
| VERSION / package.json | **2.1.0 / 2.1.0**（版本号未随本次提交变动） |
| 上一提交 | `faf28ec` `feat: bump version to 2.1.0 and enhance locate tool`（测试 **60/60 全绿**） |
| 环境 | Windows 10/11 x64，Node **v26.13.1**，npm 独立安装（`npm install` 已执行），CPU 28 逻辑核 |
| 复现目录 | `D:\Agent-Studio\Antigravity-Workspace\.zc-bench-v210\repo`（`git clone --depth 1`，detached at `ac933d7`） |

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit
git checkout ac933d7
npm install
npm test
```

---

## 1. 总览

```
Test Files  1 failed | 13 passed | 1 skipped (15)
Tests       3 failed | 59 passed | 2 skipped (64)
Duration    6.08s
exit code   1
```

- 3 条失败**全部**在本次提交新增的 `tests/v21-open-architecture.test.mjs`（该文件共 4 条用例，1 条通过）。
- 仓库自带 CI（`.github/workflows/ci.yml:25` 执行 `npm test`）在这个提交上**会红**。

| # | 用例 | 性质 | 一句话 |
|---|---|---|---|
| B1 | `resolves portable static-musl Linux archives in setup-cbm …` | **测试写错** | 断言了不存在的字段 `.archive` |
| B2 | `prevents giant 50-symbol utility hub files … Max-Node Symbol-PPR` | **测试夹具缺字段 + 产品代码无兜底** | 测试自建的 `csr` 没有 `selfRetain`，`runCsrSymbolPpr` 直接抛 TypeError |
| B3 | `locates deep line-200 query-relevant methods … SQLite FTS5 symbol chunks` | **产品行为不符预期** | 只识别出 `class InvoiceReconciler`，类里的方法全部丢失 |

---

## 2. B1 — 测试断言了不存在的字段

**失败输出**
```
AssertionError: expected undefined to be 'codebase-memory-mcp-linux-amd64-porta…'
❯ tests/v21-open-architecture.test.mjs:30:31
```

**测试代码** `tests/v21-open-architecture.test.mjs:27-32`
```js
const linuxX64 = resolveCbmReleaseAsset('linux', 'x64');
expect(linuxX64?.archive).toBe('codebase-memory-mcp-linux-amd64-portable.tar.gz');
```

**实现** `src/setup-cbm.mjs:11-16`（字段名是 `asset`，不是 `archive`）
```js
if (platform === 'linux' && arch === 'x64')
  return { asset: 'codebase-memory-mcp-linux-amd64-portable.tar.gz', exe: 'codebase-memory-mcp' };
```

**实测（直接调用，不经过测试）**
```
resolveCbmReleaseAsset('linux','x64')  = {"asset":"codebase-memory-mcp-linux-amd64-portable.tar.gz","exe":"codebase-memory-mcp"}
resolveCbmReleaseAsset('linux','arm64')= {"asset":"codebase-memory-mcp-linux-arm64-portable.tar.gz","exe":"codebase-memory-mcp"}
resolveCbmReleaseAsset('darwin','arm64')= {"asset":"codebase-memory-mcp-darwin-arm64.tar.gz", ...}
resolveCbmReleaseAsset('win32','x64')  = {"asset":"codebase-memory-mcp-windows-amd64.zip", ...}
```

**结论**：实现正确，测试应把 `.archive` 改成 `.asset`。

---

## 3. B2 — 测试自建 CSR 缺 `selfRetain`，`runCsrSymbolPpr` 直接崩

**失败输出**（vitest 只显示到抛错行）
```
FAIL tests/v21-open-architecture.test.mjs > … Max-Node Symbol-PPR
❯ tests/v21-open-architecture.test.mjs:99:34
```

**用同一份夹具直接调用（去掉断言）得到的真实异常**
```
TypeError: Cannot read properties of undefined (reading '3')
    at runCsrSymbolPpr (src/core/cbm-rank.mjs:491:21)
    at rankCandidatesRrf (src/core/cbm-rank.mjs:723:22)
    at tests/…:99
```

**原因链**
- 产品代码 `src/core/cbm-rank.mjs:473`
  ```js
  const { rowPtr, colIdx, val, selfRetain, n } = csr;
  ...
  if (selfRetain[u] > 0) {          // L491: selfRetain 为 undefined 时抛 TypeError
  ```
- `selfRetain` 由 `buildCsrFromRowMaps()`（`src/core/cbm-rank.mjs:64,94,96`）生成；本仓库内部调用都走它，所以线上不炸。
- 测试在 `tests/v21-open-architecture.test.mjs:95` 手工拼了一个 `csr`：
  ```js
  csr: { n: totalNodes, rowPtr, colIdx: Int32Array.from(cols), val: Float64Array.from(vals) }
  ```
  **没有 `selfRetain`** → 崩。

**两侧都应改**
1. 测试夹具补 `selfRetain: new Float64Array(totalNodes)`（或按真实语义填自留率）。
2. 产品代码加兜底更稳妥：`const selfRetain = csr.selfRetain ?? new Float64Array(n);` —— 现在只要外部调用方自己拼 CSR 就会崩。

---

## 4. B3 — 深层方法没被识别：只返回类名，方法全丢

**失败输出**
```
AssertionError: expected 'InvoiceReconciler' to be 'recalculateWithholdingTaxRounding'
Expected: "recalculateWithholdingTaxRounding"
Received: "InvoiceReconciler"
❯ tests/v21-open-architecture.test.mjs:129:28
```

**夹具**（`tests/v21-open-architecture.test.mjs:107-127`）：一个 `.ts` 文件，前 30 行是 30 个 `export function topBoilerplateN`，第 61 行起是
```ts
export class InvoiceReconciler {
  public validateHeader(id: string) { … }
  public recalculateWithholdingTaxRounding(subtotalCents: number, treatyBps: number) { … }
}
```
查询词：`recalculateWithholdingTaxRounding treatyBps rawWithholding`。

**实测输出（直接调用 `rankFileSymbols` / `rankRepositoryFunctions`）**
```json
[3] file symbols   = [{"name":"InvoiceReconciler","label":"Class","startLine":61,"score":0.016393}]
[3] repo functions = []
```

即：**只识别出 1 个符号（类），类里的两个方法一个都没识别**；`rankRepositoryFunctions` 直接返回空数组。

**相关实现**
- `src/core/cbm-rank.mjs:938` `rankFileSymbols(projectRoot, relFile, query, {...})`
- `src/core/cbm-rank.mjs:1024` `rankRepositoryFunctions(projectRoot, query, topFiles, {...})`

**结论**：这是产品侧问题（符号抽取/排序没有覆盖 `class` 内 `public` 方法，且仓库级函数排序在该文件上返回空），不是测试写错。

---

## 5. 顺带发现（不是测试失败，但会影响使用）

### 5.1 建图有 60 秒硬超时，超时后**静默降级**、不重试

- 位置：`src/core/cockpit-cbm.mjs`，`runCbmIndexSync()` 内
  ```js
  spawnSync(bin, cliArgs, { ...opts, timeout: Math.min(60000, remaining) })
  ```
- 现象：并发跑批时单仓建图被 60s 掐断 → 返回 null → `locate` 退回 `rg` 兜底，**结果里只体现为 `cbm_available: false`，日志无报错**。
- 实测：6 条泳道并发时，6 个分片里 **4 个**出现该情况（`cold_index_ms ≈ 61,000`）；降到 3 条泳道后 20 条记录里 18 条正常（`cold 35–48s`）。
- 影响：任何并发调用（CI 里多个 agent 同时 locate、跑批）都会得到**不一致的检索质量**而不自知。建议：超时值可配置（如读 `COCKPIT_CBM_TIMEOUT_MS`），或超时后至少重试一次/显式报错。

### 5.2 两条内建基准测试被跳过

`tests/bench-repro.test.mjs:20,29` 用的是 `it.skipIf(!resolveCbmBinary(REPO_ROOT))`。本机 CBM 二进制在 `%USERPROFILE%\.cache\zoom-cockpit\bin\`，`resolveCbmBinary(REPO_ROOT)` 找不到 → 两条被 skip。若这两个测试是发布门槛，建议显式说明二进制查找路径，或在 CI 里 `node bin/zoom-cockpit.mjs setup` 后再跑。

### 5.3 `npm test` 退出码与输出不一致的历史现象

上一版 `faf28ec` 上 `npm test` 打印 `Tests 60 passed (60)` 但 shell 退出码为 **1**；本次 `ac933d7` 因真有失败，退出码 1 属正常。若上一版现象可复现，值得查一下 vitest 进程退出路径。

---

## 6. 本提交里正常的部分（已实测）

| 检查 | 结果 |
|---|---|
| `npm run bench`（内置多语言集） | `zoom-locate` R@10 100%、All Gold@5 95.8%、MRR 0.647 |
| `npm run bench:skeleton` | 引擎语料 −90.1%、多语言语料 −59.7%，导出符号保留 100% |
| CLI `locate --json` | exit 0，schema 与 v2.0 兼容 |
| CLI `zoom --skeleton --compact` | exit 0，返回 36 个符号及行号 |
| CLI `impact --compact` | exit 0，给出 14 生产/14 测试依赖 |
| `npm run build`（workbench UI） | 成功，169 ms |
| `node workbench/server.mjs` | `listening on http://0.0.0.0:3000` |
| DSH 插件入口 `index.js` | `name=zoom-cockpit`、`inject=["tools","workingDirectory"]`、`apply()` 存在 |
| 已删除的 `evidence/.wild-repos/dayjs` | `evidence/run-wild-repos-bench.mjs` 用的是 `tmpdir()` 缓存，**未受影响** |

---

## 7. 附：失败用例清单（可直接贴给开发）

```
tests/v21-open-architecture.test.mjs
  × resolves portable static-musl Linux archives in setup-cbm to avoid glibc runtime mismatches      L30
  × prevents giant 50-symbol utility hub files from drowning focused 1-hop collaborators via Max-Node Symbol-PPR  L99 (TypeError @ src/core/cbm-rank.mjs:491)
  × locates deep line-200 query-relevant methods over top-of-file helpers via SQLite FTS5 symbol chunks           L129
  ✓ exposes structured RRF channel diagnostics and query-aware topSymbols in cmdLocate
```

复现命令（单文件）：
```bash
npx vitest run tests/v21-open-architecture.test.mjs
```
