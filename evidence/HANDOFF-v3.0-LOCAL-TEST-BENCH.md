# ZoomCockpit v3.0 — 下次本地全量评测保姆级执行手册（Full Mode vs 消融对比）

> **致接手跑批的本地 Agent / 开发者（必读！）**
> 上一轮评测之所以跑成了 `local_models_ready: false`（全 0 模型模式），是因为：
> 1. 旧文档残留了 v2.0“只装 vitest / 零模型”的过期说明；
> 2. `run-swe-lite.py` 与 `run-multiswe.py` 之前调用了同步接口，且未开启模型强校验；
> 3. `onnxruntime-node` 原生动态库曾经与 `@huggingface/transformers` 内置绑定存在双版本冲突（现已在 `src/core/local-models.mjs` 彻底修复为统一单实例绑定，并加上了真实张量推理冒烟自检）。
>
> **本轮代码已全部修复完毕！请严格按下面 Step 0 → Step 4 顺序执行，脚本自带 `--mode full --require-models` 防呆门禁——若双 ONNX 模型未就绪会在第 0 秒立刻报错退出，绝不会再误跑成 0 模型！**

---

## Step 0：本轮代码升级清单（你将验证的新能力）

1. **P0 空结果清零与跨语言破壁**：
   - 修复外部构建日志长复合词洪泛挤占语料词槽（根治 `pylint-dev__pylint-7080` 空结果）；
   - 修复全仓高频项目词误删（根治 `apache__dubbo-5279` 空结果）；
   - 新增离线中英软件工程概念词桥（`src/core/cjk-code-lexicon.mjs`）+ 本地多语言静态向量对齐（根治 `dubbo-437`、`go-zero-1783`、`go-zero-2116` 纯中文 Issue 零命中）；
   - 新增空结果结构化诊断字段 `emptyReason`（`query_no_indexable_tokens` / `cross_lingual_needs_models` / `zero_corpus_overlap`）。
2. **P1 本地双 ONNX 模型统一加载修复 + 推理冒烟门禁 + 全评测脚本异步化**：
   - 根治 `onnxruntime-node` 与 `@huggingface/transformers` 原生库 `ERR_DLOPEN_FAILED` 冲突，新增自定义分类头会话回退；
   - `setup` 与 `setup --check` 自动执行真实 ONNX 向量编码 + 跨编码器打分冒烟测试；
   - `run-loc.py`、`run-swe-lite.py`、`run-multiswe.py` 全部升级为异步 `dispatchCockpitCommandAsync` 并支持 `--mode {full,no-rerank,zero-model,auto}` 与 `--require-models`。
3. **P2 意图门控工程配置/构建清单/文档支持（MulLocBench 专项提升，SWE-bench 零噪音）**：
   - 支持 `pyproject.toml`、`Cargo.toml`、`go.mod`、`pom.xml`、`build.gradle*`、`CMakeLists.txt`、`Makefile`、`Dockerfile`、`package.json`、`tsconfig.json`、`.yaml/.toml/.json/.xml/.md/.rst/.html/.css` 等工程文件；
   - 严格拦截 `package-lock.json`、`Cargo.lock`、`yarn.lock`、`CHANGELOG`、`LICENSE`、`*.min.*` 等噪音大文件；
   - 默认归入 Tier B（不干扰纯代码 Bug 定位），仅当查询显式点名或命中依赖/构建/配置/文档意图时自动晋升 Tier A 榜首。
4. **P3 两跳 TS Monorepo Barrel 穿透 & 纯转发桶降权 + Git 演化共变边 (`FILE_CHANGES_WITH`)**。
5. **P4 大仓热查询零 `statSync` 快速通道**（`>=400` 文件大仓连续查询省去重复全盘 `statSync` 扫描）。

---

## Step 1：环境配置与模型就绪硬核验（PowerShell 复制即跑）

打开 PowerShell，进入 `ZoomCockpit` 仓库根目录：

```powershell
# 1. 设置纯 ASCII 高速盘缓存目录（避开中文用户名及 \r \n \t 转义坑，注意目录名勿以 r/n/t 开头）
New-Item -ItemType Directory -Force -Path D:\zc_cache\bin, D:\zc_cache\models, D:\zc_cache\cbm_idx, D:\zc_cache\fts_idx, D:\zc_cache\vec_idx | Out-Null
$env:COCKPIT_CBM_BIN         = "D:\zc_cache\bin\codebase-memory-mcp.exe"
$env:COCKPIT_MODEL_CACHE_DIR = "D:\zc_cache\models"
$env:COCKPIT_CBM_CACHE_DIR   = "D:\zc_cache\cbm_idx"
$env:COCKPIT_FTS_CACHE_DIR   = "D:\zc_cache\fts_idx"
$env:COCKPIT_VEC_CACHE_DIR   = "D:\zc_cache\vec_idx"
$env:COCKPIT_MAX_CACHE_MB    = "12288"

# 2. 安装 npm 本地离线推理依赖（@huggingface/transformers + onnxruntime-node）
npm install

# 3. 一键下载 CBM 图谱二进制 + 双量化 ONNX 模型（自动测速 hf-mirror.com 与 huggingface.co）
node bin/zoom-cockpit.mjs setup --dir D:\zc_cache\bin --models-dir D:\zc_cache\models

# 【若国内网络偶发慢，可显式指定镜像】：
# node bin/zoom-cockpit.mjs setup --dir D:\zc_cache\bin --models-dir D:\zc_cache\models --mirror https://hf-mirror.com

# 4. 硬核验：检查 CBM + 双 ONNX 模型真实前向推理自检结果！
node bin/zoom-cockpit.mjs setup --check --json
```

**停下来核对输出！必须看到以下三个值才算通过：**
- `"installed": true`
- `"modelsReady": true`
- `"smokeTest": { "ok": true, "embedDim": 256, "rerankCount": 2, ... }`

---

## Step 2：跑单测与单题真模型热推理验证（约 30 秒）

```powershell
# 1. 契约与语法检查
npm run lint

# 2. Vitest 全量单测（验证全部新增 P0~P4 单元测试 100% 绿灯）
npm test

# 3. 单题真模型推理冒烟：确认输出 JSON 里包含 "semanticModel" 字段且 "reranked": true！
node bin/zoom-cockpit.mjs locate "优惠券折扣与税费四舍五入计算" --root bench/fixtures/polyglot-shop --compact --with-symbols
```

---

## Step 3：正式开跑评测（完整双模型档 `--mode full --require-models`）

> **硬件并发建议（无独显核显迷你主机）**：
> - 单进程直接跑默认 `--shards 1 --cbm-workers 2` 最稳；
> - 若想加速且内存 `>= 16GB`，可开 **2 个终端并行跑 `--shards 2 --shard 0` 与 `--shards 2 --shard 1`**（不要超过 2 个 shard，避免多套 ONNX 线程抢占 CPU 缓存）。
> - 每个脚本启动第一行都会打印 `=== ZoomCockpit v3.0 Preflight === mode=full | cbm=True | onnx_models_ready=True | smoke={'ok': True, ...}`，一眼可确认双模型已挂载！

### 3.1 先跑 30 题快速冒烟（2~3 分钟确认分数、耗时与字段正常）
```powershell
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . `
  --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\swe-lite\tasks.jsonl `
  --dataset-name swe-bench-lite-v3-smoke `
  --repos-dir D:\zc_snap\swe_lite `
  --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\swe-lite-smoke `
  --mode full --require-models `
  --limit 30
```
跑完打开 `evidence\results-v3.0-full\swe-lite-smoke\summary.json`，确认：
- `"local_models_ready": 30`（不再是 0！）
- `"semantic_recall_applied": 30`
- `"reranked_applied": 30`

### 3.2 全量基准评测命令（统一使用 `run-loc.py` 常驻热内存模型 Worker）

假设你的预处理题集 `tasks.jsonl` 存放在 `D:\bench-data\<数据集>\tasks.jsonl`（与上一轮 `v3.0.0` 目录一致）：

```powershell
# 1) SWE-bench Lite 全集 (274 题)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\swe-lite\tasks.jsonl `
  --dataset-name swe-bench-lite `
  --repos-dir D:\zc_snap\swe_lite --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\swe-lite `
  --mode full --require-models

# 2) LocBench 全集 (560 题)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\locbench\tasks.jsonl `
  --dataset-name Loc-Bench_V1 `
  --repos-dir D:\zc_snap\locbench --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\locbench `
  --mode full --require-models

# 3) SWE-PolyBench (500 题，重点检验 TS 两跳 Barrel 穿透与多语言提升)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\swe-polybench\tasks.jsonl `
  --dataset-name SWE-PolyBench `
  --repos-dir D:\zc_snap\polybench --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\swe-polybench `
  --mode full --require-models

# 4) Multi-SWE-bench (450 题，重点检验中文 Issue 跨语言清零与 9 语言泛化)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\multiswe\tasks.jsonl `
  --dataset-name Multi-SWE-bench `
  --repos-dir D:\zc_snap\multiswe --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\multiswe `
  --mode full --require-models

# 5) SWE-bench Multilingual (300 题)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\swe-multilingual\tasks.jsonl `
  --dataset-name SWE-bench_Multilingual `
  --repos-dir D:\zc_snap\swe_multilingual --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\swe-multilingual `
  --mode full --require-models

# 6) MulLocBench (1,663 题，重点检验新增 Config/Manifest/Doc 意图门控与多文件耦合)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\mullocbench\tasks.jsonl `
  --dataset-name MulLocBench `
  --repos-dir D:\zc_snap\mullocbench --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-full\mullocbench `
  --mode full --require-models
```
> 若你使用独立的 `evidence/run-swe-lite.py` 或 `evidence/run-multiswe.py` 跑分，同样只需追加 `--mode full --require-models` 即可！

---

## Step 4：【可选但极有价值】SWE-bench Lite 三档消融对比（仅 274 题，跑得很快）

如果时间充裕，建议在 `SWE-bench Lite`（或 `Multi-SWE-bench`）上加跑两组轻量消融，这样就能在分析报告中精确拆出每一层模块的硬核增益：

```powershell
# 消融组 A：仅启用 Stage 2B 静态多语言向量，关闭 Stage 4 跨编码器重排 (--mode no-rerank)
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\swe-lite\tasks.jsonl `
  --dataset-name swe-bench-lite-no-rerank `
  --repos-dir D:\zc_snap\swe_lite --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-ablation\swe-lite-no-rerank `
  --mode no-rerank --require-models

# 消融组 B：纯零模型极速档 (--mode zero-model)，检验 P0/P2/P3 算法升级本身对零模型基线的纯增益
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . --cbm $env:COCKPIT_CBM_BIN `
  --tasks D:\bench-data\swe-lite\tasks.jsonl `
  --dataset-name swe-bench-lite-zero-model `
  --repos-dir D:\zc_snap\swe_lite --index-cache $env:COCKPIT_CBM_CACHE_DIR `
  --output-dir evidence\results-v3.0-ablation\swe-lite-zero-model `
  --mode zero-model
```

---

## Step 5：跑完交接验收清单（发回给远端分析前自查 4 项）

跑完后检查各目录下的 `summary.json`：
1. Full 模式下 `summary.json` 中 **`local_models_ready` 等于总题数**，且 `semantic_recall_applied > 0`、`reranked_applied > 0`；
2. `instances_failed` 接近 `0`（历史 5 道真源码空结果已清零，仅剩极个别无意义乱码题且在 `empty_reasons` 中标记为 `zero_corpus_overlap`）；
3. `cbm_ready` 接近总题数（无中文路径或高并发死锁导致的 `cbm_available: false`）；
4. 将 `evidence/results-v3.0-full/`（及可选的 `results-v3.0-ablation/`）下的 `summary.json` 与 `cases.jsonl` 提交或打包发回即可！
