# 本地 / 远端 Agent 接手与开发评测总清单（REMOTE-DEV · v3.0）

> **给接手本项目的本地 Agent 或开发者**：
> 请严格按本文第 **1 → 2 → 3 → 4** 节顺序配置与核验！
> **历史教训警告**：旧版 v2.0 文档曾写“零 npm 依赖、零模型”，那是早已淘汰的历史口径！**ZoomCockpit v3.0 默认是「100% 本地离线混合神经符号双模型架构」**。如果你跳过 `npm install` 或没检查 `modelsReady: true` 就直接开跑基准，或者调用了同步 `dispatchCockpitCommand` 而不是异步 `dispatchCockpitCommandAsync`，就会全部退化成零模型模式（`local_models_ready: false`）！

---

## 1. 一分钟看懂 ZoomCockpit v3.0 的两种运行模式

| 运行模式 | 触发条件 / CLI 参数 | 启用组件 | 适用场景 |
|---|---|---|---|
| **完整神经符号档（Full Mode，默认主力）** | 已执行 `npm install` + `node bin/zoom-cockpit.mjs setup`<br>评测脚本传 `--mode full --require-models` | CBM 多语言 AST 图谱 + SQLite FTS5 BLUiR/BM25+/RM3 + 离线中英词桥 + Git 共变边 + **Stage 2B 静态多语言向量 (`potion-multilingual-128m-onnx`)** + **Stage 4 跨编码器重排 (`jina-reranker-v2-base-multilingual`)** | **正式全量基准评测**、日常常驻 MCP 服务、中英跨语言/语义鸿沟定位 |
| **零模型极速档（Zero-Model Mode，消融/轻量兜底）** | 传 `--zero-model`（评测脚本传 `--mode zero-model`）或安装时传 `--skip-models` | CBM 多语言 AST 图谱 + SQLite FTS5 BLUiR/BM25+/RM3 + 离线中英词桥 + Git 共变边（0 神经网络推理） | 消融对比实验（验证双模型增量贡献）、超低配纯 CPU 环境 |

> **代码调用铁律**：
> - 同步函数 `cmdLocate` / `dispatchCockpitCommand` **永远只跑零模型路径**（因为 Node 同步调用无法驱动异步 ONNX Runtime 会话）。
> - 凡是需要启用 Stage 2B 静态向量与 Stage 4 重排器的入口（CLI、常驻 MCP、评测脚本 `run-loc.py` / `run-swe-lite.py` / `run-multiswe.py`），**一律使用异步 `await dispatchCockpitCommandAsync(...)` 或 `await cmdLocateAsync(...)`**（现所有官方评测脚本均已修复为异步热内存 Worker）。

---

## 2. 必装环境清单

| # | 依赖 | 版本要求 | 用途 | 验证命令 |
|---|---|---|---|---|
| 1 | **Node.js** | **`>= 22.5.0`**（强制，需内置 `node:sqlite`） | 核心引擎 + ONNX 本地推理 | `node -v` |
| 2 | **npm 运行时包** | `package.json` 锁定（`@huggingface/transformers` + `onnxruntime-node`） | 本地离线加载双量化 ONNX 模型 | `npm ls --depth=0` |
| 3 | **git** | 任意较新版本 | 演化共变耦合边提取（`git log`）与代码管理 | `git --version` |
| 4 | **ripgrep (`rg`)** | 推荐 14.x+ | 超大仓无图降级加速 | `rg --version` |
| 5 | **Python（仅跑基准需要）** | `>= 3.10` + `pip install pyarrow requests huggingface_hub` | 驱动 `evidence/` 下的公开评测脚本 | `python --version` |

---

## 3. 标准初始化与硬性验收三步曲（缺一不可）

克隆或拉取最新代码后，在仓库根目录依次执行：

### Step 1：安装跨平台 ONNX 推理依赖与测试工具
```powershell
npm install
```

### Step 2：下载安装 CBM 图谱二进制 + 本地离线双 ONNX 模型
```powershell
# 自动并发测速 hf-mirror.com（国内镜像）与 huggingface.co，支持断点续传
node bin/zoom-cockpit.mjs setup

# 若国内直连波动，可强制指定国内镜像：
# node bin/zoom-cockpit.mjs setup --mirror https://hf-mirror.com

# 若机器完全断网，可从预先准备好的离线模型目录导入：
# node bin/zoom-cockpit.mjs setup --model-dir D:\zc-offline-models
```

### Step 3：执行就绪状态与真实推理冒烟自检（生死线！）
```powershell
node bin/zoom-cockpit.mjs setup --check --json
```
**必须人工或脚本断言以下 JSON 字段全部为真，才允许开始完整档评测**：
```json
{
  "installed": true,
  "modelsReady": true,
  "smokeTest": {
    "ok": true,
    "embedDim": 256,
    "rerankCount": 2
  }
}
```
> 如果 `"modelsReady": false` 或 `"smokeTest.ok": false`，说明模型文件未下全或 `node_modules` 未正确安装（重新执行 `npm install` 与 `node bin/zoom-cockpit.mjs setup` 即可修复）。

---

## 4. Windows 无独显迷你主机环境变量与纯 ASCII 缓存规范

**血泪坑点提醒**：`codebase-memory-mcp` 在 Windows 上遇到含中文用户名路径（如 `C:\Users\张三\...`）或含 `\r` / `\n` / `\t` 转义歧义的路径时会建图失败！建议在跑批前统一将缓存指向纯 ASCII 高速盘路径（注意目录名不要以 `r`、`n`、`t` 开头，例如用 `_cache`、`_snap`）：

```powershell
$env:COCKPIT_CBM_BIN        = "D:\zc_cache\bin\codebase-memory-mcp.exe"   # 或默认 $env:USERPROFILE\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe（仅当用户名纯英文）
$env:COCKPIT_MODEL_CACHE_DIR = "D:\zc_cache\models"
$env:COCKPIT_CBM_CACHE_DIR   = "D:\zc_cache\cbm_idx"
$env:COCKPIT_FTS_CACHE_DIR   = "D:\zc_cache\fts_idx"
$env:COCKPIT_VEC_CACHE_DIR   = "D:\zc_cache\vec_idx"
$env:COCKPIT_MAX_CACHE_MB    = "12288"
```
> 若自定义了 `COCKPIT_MODEL_CACHE_DIR` 和 `COCKPIT_CBM_BIN` 所在目录，首次安装可执行：
> `node bin/zoom-cockpit.mjs setup --dir D:\zc_cache\bin --models-dir D:\zc_cache\models`

---

## 5. 标准开发与本地评测流水线

```powershell
# 1. 静态契约门禁（检查语法、依赖白名单、版本号 3.0.0 同步、宿主无关边界）
npm run lint

# 2. 全量单元测试（Vitest）
npm test

# 3. 单条中英跨语言 + 双模型热推理真实冒烟（确认输出 JSON 含 "semanticModel" 与 "reranked": true）
node bin/zoom-cockpit.mjs locate "删除缓存优惠券折扣税费计算" --root bench/fixtures/polyglot-shop --compact --with-symbols --context-pack

# 4. 开跑公开基准（务必加上 --mode full --require-models，防止任何配置疏漏导致静默跑成 0 模型！）
# 详细 7 大榜单分片命令请直接复制阅读：evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md
```

---

## 6. 常见排坑速查

1. **跑出来的 `summary.json` 里 `local_models_ready: 0` / `reranked_applied: 0`？**
   - 说明没装好模型或用了 `--mode zero-model`。现在加上 `--mode full --require-models` 后，未就绪会在第 0 秒直接报错拦截，绝不再白跑几小时！
2. **并发跑批该开多大？**
   - 在无独显核显迷你主机（如 16G~32G 内存、8 核 16 线程 CPU）上，每个常驻 Node Worker 会热驻留一套 ONNX 模型（约占 600MB~900MB 内存）。建议 **`--shards 2 --cbm-workers 2`**（总内存稳控在 2.5GB 内，且避免 CPU 线程争抢拖慢单题延迟）。
3. **禁止提交进 Git 的目录**：
   - `node_modules/`、源码快照目录（`_snap/`、`bench-repos/`）、索引与模型缓存目录、临时跑批日志 `*.log`。只需保留 `evidence/results-v3.0.*/**/summary.json`（及必要的抽样分析或压缩包）供复盘。
