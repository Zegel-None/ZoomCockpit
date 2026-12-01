# BUG 报告：两个会让跑批「静默降级 / 直接崩」的问题（v3.0-hybrid `c83e788`）

> 实测：2026-12-01 13:50–16:30（Asia/Shanghai）｜Windows x64 / Node v26.13.1
> 被测：`c83e788`（VERSION 3.0.0，v3.0 hybrid）
> 两个问题都在**正式跑基准时**撞到，且都不报错或报错位置与根因无关。

---

## 问题 1：显式设置 `COCKPIT_CBM_CACHE_DIR` 会让 CBM 静默退化为 `rg_fallback`

### 现象

```bash
COCKPIT_CBM_CACHE_DIR=D:\zc_cache\cbm node bin/zoom-cockpit.mjs locate "..." --root <repo> --compact --k 3
# => {"status":"ok","total":177,"mode":"rg_fallback", ...}
```

响应里多出 `"mode":"rg_fallback"`，`cold_index_ms` 从 5–20 秒掉到 **341 ms**（根本没建图），但**没有任何 stderr / 非零退出码**。

### 对照实测（同一 commit、同一二进制，只是缓存目录不同）

| 场景 | 二进制 | `COCKPIT_CBM_CACHE_DIR` | 结果 |
|---|---|---|---|
| A | 旧 `~/.cache/zoom-cockpit/bin/…` | 未设置（默认为 `%TEMP%\zoom-cockpit-cbm-*`） | ✅ 图谱正常 |
| B | 新 `<cache>\bin\…` | 显式指向 `<cache>\cbm2` | ❌ `rg_fallback` |
| C | 旧二进制 | 显式指向 `<cache>\cbm3` | ❌ `rg_fallback` |
| D | 新二进制 | 未设置 | ✅ 图谱正常 |

结论：**与二进制无关，只跟「是否显式设置 `COCKPIT_CBM_CACHE_DIR`」有关。**

### 影响

`REMOTE-DEV.md` 里明确要求把 `COCKPIT_CBM_CACHE_DIR` 指向纯英文路径——按该文档配置的接手方，会**全程静默跑在 rg 兜底上**，拿到一份明显偏低但看起来正常的分数。这正是文档想避免的「全 0 模型跑分」同类事故。

### 建议

- `COCKPIT_CBM_CACHE_DIR` 指定的目录不可用时，打 warning 或直接报错，不要静默 fallback；
- 或者在 `setup --check` 里加一项：用该 env 跑一次真实索引，验证 `mode != rg_fallback`。

---

## 问题 2：`evidence/run-swe-lite.py` 在 CBM 全部不可用时会崩在汇总阶段

### 现象

CBM 不可用时（见问题 1），`prod_files` 为 `None`，汇总阶段抛异常：

```
File "run-swe-lite.py", line 563, in main
    "median_prod_files": round(median(r["prod_files"] for r in records if r.get("prod_files")), 0) ...
statistics.StatisticsError: no median for empty data
```

### 原因

`evidence/run-swe-lite.py:563`：

```python
"median_prod_files": round(median(r["prod_files"] for r in records if r.get("prod_files")), 0) if records else None,
```

`if records` 只保证**记录非空**，不保证**过滤后的序列非空**。当所有记录都没有 `prod_files` 时，`median([])` 抛 `StatisticsError`。

### 影响

跑批全程无异常、逐题结果已落盘，最后一步写 `summary.json` 时整体崩溃，**看起来像跑批失败**，实际数据是好的。我这边是在自己的通用 runner 里打了补丁才继续的。

### 建议改法

```python
"median_prod_files": (lambda xs: round(median(xs), 0) if xs else None)(
    [r["prod_files"] for r in records if r.get("prod_files")]
),
```

同样的写法在 `median_locate_ms` / `median_checkout_s` / `median_cold_index_ms` 上是安全的（这些字段总是存在），但建议统一加守卫。

---

## 附：验证过没问题的部分

- 双 ONNX 模型加载正常：`setup --check --json` → `installed=true / modelsReady=true / smokeTest={ok:true, embedDim:256, rerankDevice:"cpu", rerankDtype:"q8"}`
- full 模式跑批：`local_models_ready` 覆盖 274/274（SWE）、150/150（LCA）、382/382（PolyBench）
- `reranked` 覆盖 268/274（SWE）、150/150、382/382
- `npm install` 时 `onnxruntime-node@1.31.1` 的 postinstall 被 npm 默认策略拦下，但本机原生库已存在因此可用；干净的远端机器上需要注意（见 `BUG-REPORT-v3.0-hybrid-c83e788.md`）
