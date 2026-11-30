# ZoomCockpit v3.0.0 — 本地测试与全基准复测交接文档

遵循「远端不跑单测与大规模题集，全部由本地执行」的约定，本交接文档提供 **ZoomCockpit v3.0.0（100% 本地离线混合神经符号定位 + 精度优先 AST 上下文引擎）** 在 Windows 无独显迷你主机上的完整一键配置、单测验收与 8 大题集跑车命令。

---

## 0. v3.0.0 核心升级速览（针对 3,953 题实证瓶颈逐一击破）

1. **100% 本地离线多语言双模型（零外部 API，常驻热驻留）**
   - **Stage 2B 跨语言静态向量召回**：`minishlab/potion-multilingual-128m-onnx`（原生对齐中文/中英混合查询与英文代码标识符/注释，SQLite `file_vecs` Int8 增量持久化，增量 0ms，冷建库 5,000 文件仅 ~1s）。
   - **Stage 4 跨编码器精排**：`jinaai/jina-reranker-v2-base-multilingual`（量化 ONNX，对 Top-20 浓缩 AST 证据卡做精细交叉注意力重排并经 RRF(`k=60`) 保序融合）。
   - **严格断网保证**：查询与建库时强制 `env.allowRemoteModels = false`，绝不发起任何外部网络请求。
2. **BLIZZARD 查询净化 + BLUiR 四域单遍索引 + BM25+ + RM3 伪相关反馈**
   - 自动剥离 GitHub Issue 模板与系统遥测噪音（彻底根治 `microsoft/vscode` 中 `issueReporterMain.ts` 霸榜问题）。
   - `files_fts` 升级为 `(path_types, callables, code_body, doc_comments)` 四域独立长度归一化 + `fts5vocab` 真实语料 IDF 选词 + Lv & Zhai BM25+ 下界补偿 + `NEAR()` 邻近加成 + RM3 词汇鸿沟自动桥接。
3. **非核心目录三级隔离 + xQuAD 同名克隆反刷屏**
   - 默认将 `docs/`、`examples/`、`testdata/`、`sandbox/`、`migrations/000*_` 置于核心源码之后（除非查询显式点名或传 `--include-aux`），并对同名克隆文件（如 `10x apps.py`）施加覆盖度去重。
4. **全量 CBM 边类型解锁 + TypeScript Monorepo 别名与 Barrel 穿透 + 全局函数级校准**
   - 解锁文件内 `CALLS`（如 `bulk_create -> _batched_insert`）及跨文件 `INHERITS`/`IMPLEMENTS`/`OVERRIDES`；支持 `tsconfig.json` `paths`、`packages/*` 工作区包与 `index.ts` Barrel 一跳穿透；补齐 `.svelte` / `.vue` / `.proto` / `.graphql` / `.pyx` 支持；新增 1 跳强耦合伴侣通道提升多文件同时命中率 (`all@5`)。
5. **「精度大于节约」AST 上下文打包 (`--context-pack` / MCP `contextPack: true`)**
   - 100% 完整保留目标函数/方法源码体 + 顶部导入声明 + 外层类字段状态 + 1 跳耦合契约签名，仅折叠同文件无关兄弟方法并附精确 `[Lstart-Lend]` 坐标。
6. **统一 LRU 磁盘缓存自清理 (`touchAndPruneCacheDir`)**
   - 默认上限 8GB / 32 个最近活跃仓库槽位（可通过 `COCKPIT_MAX_CACHE_MB` 调整），长跑数千个 commit 不再爆盘。

---

## 1. 本地安装与双模型一键部署（PowerShell）

在本地 ZoomCockpit 仓库根目录执行：

```powershell
# 1. 安装跨平台本地推理依赖（@huggingface/transformers + onnxruntime-node）
npm install

# 2. 一键自检并自动下载 CBM 图谱引擎 + 本地离线多语言双模型
#    （自动并发探测 hf-mirror.com 国内镜像与 huggingface.co 选最快源下载，支持断点续传）
node bin/zoom-cockpit.mjs setup

# 【可选：若处于纯内网离线环境】可从本地预下载目录直接导入模型：
# node bin/zoom-cockpit.mjs setup --model-dir D:\offline-zc-models

# 3. 验证引擎与本地 ONNX 模型就绪状态（应显示 modelsReady / ready: true）
node bin/zoom-cockpit.mjs setup --check --json
```

---

## 2. 本地静态契约与全量单元测试验收

```powershell
# 1. 语法、离线依赖白名单、版本号 3.0.0 同步、宿主无关边界检查
npm run lint

# 2. 运行 Vitest 全量单测（含新增 tests/v3-hybrid-neuro-symbolic.test.mjs）
npm test

# 3. 运行 Node 原生纯逻辑单测
npx tsx --test tests/node-runner/zero-magic-logic.test.ts

# 4. 运行内置多语言零词汇重叠基准
npm run bench
```

---

## 3. 中英混合搜英文符号 & 精度优先 AST 上下文包快速实测

```powershell
# 在本仓库或任意英文开源项目上直接用中英混合语句检索，并一次性输出完整目标函数 AST 上下文包：
node bin/zoom-cockpit.mjs locate "优惠券折扣 VAT 税费四舍五入计算逻辑" --root bench/fixtures/polyglot-shop --compact --with-symbols --context-pack
```

---

## 4. 本地 8 大题集复测（常驻热模型 Worker 模式）

`evidence/results-v2.1.0/run-loc.py` 已升级为**单分片常驻 Node 热内存进程**（ONNX 模型在整个题集跑车期间仅加载 1 次，零进程冷启开销，自动释放 Windows worktree 句柄）：

```powershell
# 示例 1：先跑 SWE-bench Lite 前 30 题快速冒烟验证延迟与命中率提升
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . `
  --cbm "$env:USERPROFILE\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe" `
  --tasks D:\bench-data\swe-lite\tasks.jsonl `
  --dataset-name swe-bench-lite-v3 `
  --repos-dir D:\bench-repos `
  --index-cache D:\bench-cache\cbm `
  --output-dir evidence\results-v3.0.0\swe-lite-smoke `
  --limit 30

# 示例 2：重点复测此前最痛的 TypeScript Monorepo（vscode / mui / svelte）与 SWE-bench Lite 全集
python evidence/results-v2.1.0/run-loc.py `
  --cockpit . `
  --cbm "$env:USERPROFILE\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe" `
  --tasks D:\bench-data\swe-poly-ts\tasks.jsonl `
  --dataset-name swe-poly-ts-v3 `
  --repos-dir D:\bench-repos `
  --index-cache D:\bench-cache\cbm `
  --output-dir evidence\results-v3.0.0\swe-poly-ts

# 【可选消融对比】加上 --no-rerank 可单独观察 Stage 1-3（BLUiR + 静态多语言向量 + 图谱PPR）与 Stage 4 跨编码器的各自增益
```

跑完后只需将 `evidence/results-v3.0.0/*/summary.json`（或失败 case 样本）发回即可继续下一轮针对性调优！
