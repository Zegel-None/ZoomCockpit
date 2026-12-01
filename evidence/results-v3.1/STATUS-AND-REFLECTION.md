# 现状与反思（2026-12-01 17:20 停止跑批）

> 业主指示：停止剩余跑批，把现状与反思推到仓库，供开发调整路线与评测方法。
> 被测：v3.0-hybrid `c83e788`（VERSION 3.0.0）｜full 模式（`--mode full --require-models`）
> 机器：Windows / 28 逻辑核 / 64 GB / C: NVMe；`COCKPIT_ONNX_THREADS=2`

---

## 一、停止时的事实状态

### 已完成且 `bad=0`

| 基准 | 样本 | @1 | @3 | @5 | @10 | 模型/重排 |
|---|---:|---:|---:|---:|---:|---|
| SWE-bench Lite | 274 / 274 | 45.6 | 70.8 | 78.1 | 87.2 | 274 / 268 |
| LCA Bug Localization | 150 / 150 | 12.7 | —（@2 17.3） | 27.3 | 31.3 | 150 / 150 |
| SWE-PolyBench Verified | 382 / 382 | 22.0 | 35.9 | 40.6 | 50.3 | 382 / 382 |
| Multi-SWE（py 100 / b1 75 / b2 124） | 299 / 300 | 33.8 | 50.8 | 54.8 | 64.9 | 299 / 299 |

`bad` = `cbm_available=false` 或 `ok=false`。四条全部为 0。

### 未完成（已停止，数据不完整，**不对外引用**）

| 基准 | 停止时进度 | 说明 |
|---|---|---|
| MULocBench | **610 / 1040** | 中途停止，样本非随机截断（按分片内的仓/提交顺序），**不可作为结果** |
| Bench4BL 1209 | 0 / 1209 | 队列未轮到 |
| BeetleBox 1000 | 0 / 1000 | 队列未轮到 |
| RepoBench 3×2000 | 0 / 6000 | 队列未轮到 |

### 上一版（v3.0.0 `d7d9e23`，zero-model）可供对照的完整数据

| 基准 | @1 | @5 | @10 |
|---|---:|---:|---:|
| SWE-bench Lite 274 | 49.1 | 73.3 | 86.4 |
| Multi-SWE 300 | 35.6 | 55.7 | 66.1 |
| SWE-PolyBench 382 | 23.6 | 38.7 | 46.6 |
| LCA 150 | 12.7 | 24.0 | 28.0 |
| MULocBench 1040 | 12.4 | 25.5 | 31.1 |
| Bench4BL 1209 | 45.3 | 58.8 | 62.5 |
| BeetleBox 992 | 4.0 | 9.0 | 14.0 |
| RepoBench cross_file_random 2000 | 34.0 | 83.2 | 92.4 |

---

## 二、full 模式到底值不值（本轮最硬的结论）

配对 bootstrap（同题同 gold、2000 次重采样）+ McNemar：

| 基准 | 指标 | full | zero | 差 | 95% CI | 判定 |
|---|---|---|---|---|---|---|
| SWE-Lite | @1 | 45.8 | 49.1 | −3.3 | [−8.8, +2.6] | 不显著 |
| SWE-Lite | @5 | 78.4 | 73.3 | **+5.1** | **[+0.7, +9.5]** | **唯一显著** |
| PolyBench | @1 / @5 | 22.0 / 40.6 | 23.6 / 38.7 | −1.6 / +1.8 | 均跨 0 | 不显著 |
| LCA | @2 / @5 | 17.3 / 27.3 | 19.3 / 24.0 | −2.0 / +3.3 | 跨 0 / 边缘 | 不显著 |
| Multi-SWE | @1 / @5 / @10 | 34.0 / 55.2 / 65.3 | 35.7 / 55.9 / 66.3 | −1.7 / −0.7 / −1.0 | 全部跨 0 | 不显著（且方向为负） |

**延迟代价**：locate 中位数 zero → full

| 基准 | zero | full | 倍数 |
|---|---:|---:|---:|
| SWE-Lite | 4.58 s | 17.61 s | 3.8× |
| PolyBench | 6.27 s | 21.07 s | 3.4× |
| LCA | 0.84 s | 15.80 s | 18.8× |

→ **结论：双 ONNX 重排换来 1 个显著指标（SWE @5 +5.1pp）与 4 个不显著，代价是 3.4–18.8× 延迟。目标机型是迷你核显，该代价会被进一步放大。**

---

## 三、能力分布：强在哪、崩在哪（事实）

| 维度 | 数据 |
|---|---|
| 单文件、Python、中小仓 | LCA 单文件 43 题 @1 44.2 / @5 79.1；PolyBench Python 113 题 @1 40.7 / @5 60.2 |
| **多文件 gold 全对** | LCA 多文件 107 题：**@1 0.0 / @5 6.5**（all-gold @2 只有 17.3 的根因） |
| **TypeScript / monorepo** | PolyBench TS 100 题 @5 **29.0**、JS 100 题 @5 27.0；Python 是 TS 的 2.1× |
| 多语言跨文件 | Multi-SWE 对最强词法对照 +16.2pp（唯一大幅领先） |
| 对比 embedding / LLM agent | SWE-bench Lite @1 45.6 vs embedding 52.6、LLM agent 75.9（外部数字为此前调研记录） |

---

## 四、反思：这套评测方法本身的问题

### 4.1 工具 × 覆盖：三把工具完全没被测

| 工具 | 八个榜里被测次数 |
|---|---|
| `locate` | **8 / 8** |
| `brief` | 0 |
| `zoom --skeleton` | 0（仅仓库自带 skeleton-eval） |
| `impact` | 0（仅早期 ARB `code2test` 一份） |

### 4.2 粒度与判定方式的错配

八榜全是文件级、多数 all-gold。而产品真实形态是「给 agent 一个候选集，agent 去读」。
LCA 是直接反例：**all-gold @1 12.7 vs any-hit @1 46.0**，差距 33pp。
**用 all-gold @1 评价候选集工具，等于用「能不能一把猜中」代替「agent 能不能用」。**

### 4.3 榜单组合系统性低估优势、放大短板

唯一有公开可比性的 SWE-bench Lite 是 **274 题全 Python 全单文件**（我们只 +8pp 于词法，且输 embedding 7pp）；
而我们领先最大的 Multi-SWE（+16.2pp）**没有公开 leaderboard**。
→ 继续在 SWE-bench Lite 上追 embedding，是拿短板撞长板。

### 4.4 零成本项

八个榜不测：延迟、token、弱机可用性。而这三项恰是「省 token、核显可用」的核心主张。

---

## 五、反思：能力可测性与「必须用 agent」的边界

判据：**输出的属性 → 纯代码/数据可测；行为的属性 → 必须有 agent。**

| 能力 | 可纯代码/数据测 | 必须 agent |
|---|---|---|
| `locate` | ✅ 全部 | — |
| `brief` | ✅ 模块图 vs 目录/构建清单召回 | ❌ 是否让 agent 少走弯路 |
| `zoom --skeleton` | ✅ 保留率、压缩比（-90.1%，保留 100%） | ❌ 只给骨架能否照样改对 |
| `zoom --source` | ✅ 切片正确性（行号 / sha / 预算截断） | ❌ 切片够不够用 |
| `impact` | ✅ 依赖集合 P/R；**测试选择命中率** | ❌ 是否真提前拦住回归 |
| 省 token | ⚠️ 仅能算读回结果的 token 数（代理） | ❌ 真实节省取决于 agent 读什么 |
| 弱机可用 | ✅ 全部 | — |
| **端到端价值** | — | ❌ **唯一完全无法替代** |

**量化结论：约 70% 的能力可离线测死，剩下 30% 是行为问题——而 30% 恰是「给 AI agent 用的代码导航」这一价值主张的核心。**

### 三个「看似要 agent、其实可用数据算」的关键点

1. **`impact` 的测试选择有现成 ground truth**
   SWE-bench Lite 自带 `FAIL_TO_PASS` / `PASS_TO_PASS`；PolyBench 的 `test.csv` 有 `P2P` / `F2P` / `F2F` 列。
   → 可直接算「推荐的测试命令 vs 实际 F2P 的召回/精确率」。纯数据、零模型，且**目前无人做过**。

2. **骨架/切片可用「oracle 最小充分上下文」代理**
   `效率 = 解决该题所需最小 token / 工具给出的 token`。完全离线、可复现。

3. **定位可用「预算内覆盖率」替代单点命中**
   4k / 8k token 预算内覆盖多少 gold（ARB v2 的 BCY 系列就是这个思路）。

### 关于「必须 agent」那部分的可执行做法

| 做法 | 说明 | 成本 |
|---|---|---|
| **脚本化 agent** | 不用 LLM，固定策略消费工具输出，测 token 与信息覆盖 | 极低、完全可复现 |
| **冻结中立 agent** | 固定版本 + 固定模型 + 固定 prompt，**只报 A/B 相对差** | 中 |
| **消融实验** | A 组 grep+read，B 组本工具，配对比较解决率/token/轮次 | 中 |

> 业主此前否决「DSH + 模型端到端」，针对的是**绝对分**（harness 会污染）。消融实验只比相对差，配对设计可抵消大部分 harness 偏差——两者不冲突：**工具分用数据榜；产品价值必须端到端（相对）。**

---

## 六、给路线调整的具体建议

1. **主叙事换轴**：从「SWE-bench Lite 定位分」换成「多语言 / monorepo / 依赖波及」
   支撑：SWE +8pp 且输 embedding 7pp；Multi-SWE +16pp；`impact` 零评测（空白高地）
2. **重排器默认关**：只换来 SWE @5 +5.1pp（唯一显著），代价 3.4–18.8× 延迟；建议 `--rerank-top 20` 窄口径 + 弱机实测
3. **优先修多文件与 TS**：多文件全覆盖率 0%（LCA 107 题全错）；TS @5 29.0 vs Python 60.2
4. **评测方法改造顺序**：① 测试选择命中率（用 F2P）→ ② oracle 上下文效率 → ③ 脚本化 agent 消融 → ④ 真 LLM 消融（只报相对 + 配对 CI）

---

## 七、本轮踩到的工程问题（已单独立 bug 报告）

| # | 问题 | 报告 |
|---|---|---|
| 1 | `c83e788` 有 1 条测试失败，断言本身不可能成立（2 文件断言 ≥2 条边） | `evidence/bug-reports/BUG-REPORT-v3.0-hybrid-c83e788.md` |
| 2 | 显式设置 `COCKPIT_CBM_CACHE_DIR` → CBM **静默退化**为 `rg_fallback`（零报错） | `evidence/bug-reports/BUG-REPORT-v3.0-hybrid-runner-env.md` |
| 3 | `evidence/run-swe-lite.py:563` 在 CBM 全不可用时 `median([])` 崩溃 | 同上 |
| 4 | `npm install` 时 `onnxruntime-node` 的 postinstall 被默认策略拦下（干净机器上会致模型加载失败） | 同上 |

---

## 八、复现

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit && git checkout c83e788 && npm install
node bin/zoom-cockpit.mjs setup --dir <ASCII dir>\bin --models-dir <ASCII dir>\models
node bin/zoom-cockpit.mjs setup --check --json   # 期望 modelsReady=true, smokeTest.ok=true

# 注意：不要设置 COCKPIT_CBM_CACHE_DIR（会静默降级）
export COCKPIT_CBM_BIN=<ASCII dir>/bin/codebase-memory-mcp.exe
export COCKPIT_MODEL_CACHE_DIR=<ASCII dir>/models
export COCKPIT_ONNX_THREADS=2

python evidence/run-swe-lite.py --cockpit . --cbm "$COCKPIT_CBM_BIN" \
  --parquet <swe-lite gt parquet> --repos-dir <dir> --index-cache <dir> \
  --output-dir <dir> --cbm-workers 2 --mode full --require-models \
  --shards 8 --shard 0
```
