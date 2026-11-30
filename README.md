# ZoomCockpit · 面向 AI 编程代理的代码按需变焦驾驶舱

**简体中文** | [English](./README.en.md) | [v2.0.0 Release](https://github.com/Zegel-None/ZoomCockpit/releases/tag/v2.0.0)

**ZoomCockpit** 是一个**零大模型依赖、零向量数据库、零 npm 运行时依赖**的本地代码导航引擎。支持 **Google Antigravity**、**OpenAI Codex（桌面端 / CLI）**、**DeepSeek Harness (DSH)** 原生插件，以及 **标准 stdio MCP**（Claude Code / Cursor / Windsurf）和 **通用 CLI** 五种接入形态。

### 它解决什么真实问题？

当一个项目开发了几周、上下文已经压缩过很多轮，或者你刚接手一个陌生的大仓库时，AI Agent 通常面临三个顽疾：
1. **上下文一读就爆**：为了搞清架构和定位修改点，把几十个大文件整篇塞进上下文，真正写代码时注意力早已被稀释；
2. **只靠 `grep` 找不全隐蔽依赖与测试**：改了一个核心函数，却漏改调用它的上游模块或对应单测，因为它们之间没有字面关键词重叠；
3. **多轮探索反烧 Token**：上下文压缩后忘了之前看过什么，反复重读同一个文件、在无关目录里兜圈。

**ZoomCockpit 的思路很克制：不做笨重的向量库同步，也不替 Agent 做决策，只把代码库变成可按需变焦的本地驾驶舱**——先看焦点地图、再精准定位（带行号与测试关联）、先读压缩骨架（平均省 **85.3%** Token）、最后按精确行段直读源码，并自动屏蔽本会话已经看过的未改动文件。

---

## 核心能力：四把工具，按需变焦

| 工具 / 命令 | 适用场景 | v2.0 核心能力 | 典型 Token 开销 |
|---|---|---|---|
| **`brief`** | 刚进入陌生仓库，或**上下文压缩后快速恢复焦点** | • `brief`：扫描语言分布、目录模块与 Kneedle 自动承重枢纽<br>• **`brief --focus <文件或任务>`**：围绕当前任务做预算感知焦点地图，压缩后一条命令找回上下文 | `~400–1,200 tok` |
| **`locate`** | 按任务描述、报错栈、改动文件找下一步该看的文件 | • **Okapi BM25 + 双区保护 PPR**：词法直命中保底不被图传播冲掉，同时顺着调用图捞回隐藏协作者<br>• **`--intent auto\|explore\|test\|impact\|trace`**：按查询自动分流（查实现 / 找测试 / 找波及 / 追报错）<br>• **`--changed <files>`**：融合变更调用方与 ≤3 跳回归测试<br>• **`--with-symbols`**：一跳直接附带导出符号 `[Lstart-Lend]` 行号，省去多余跳转<br>• **自动 `rg` 降级 + MCP 会话级 `seen` 遮罩**：已读未改文件自动降权（磁盘改动即失效） | `~500–900 tok` |
| **`zoom`** | 先看文件结构骨架，锁定后再按精确行段直读 | • `zoom <file> --skeleton`：保留文件头、imports、重导出与顶层签名行号，**跨 6 语言平均省 85.3% Token**<br>• `zoom <file:L1-L2> --source`：按行切片直读真实源码，支持 `--symbol` 精确符号定位与 `--expect-sha256` 变更校验 | 较读全文省 **`60%–85%`** |
| **`impact`** | 改代码前评估波及范围与必跑测试 | • 跨文件导出符号调用方、API 路由与 **≤3 跳反向导入测试闭包**，直接给出可执行测试命令（`vitest` / `pytest` / `go test` / `cargo test`） | 按预算可控 |

> **使用边界（诚实约定）**：当你已知精确报错文案、错误码常量、UUID，或需要全仓 100% 穷举做全局重命名时，直接用 `rg` / `grep` 更快更准；需要架构概览、跨文件定位、找波及面/测试、压缩后接手和省 Token 读结构时，交给 ZoomCockpit。

---

## 公开基准实测（v2.0.0 · 离线 · 零模型）

> **口径**：以下数字全部由仓库内脚本自跑产出（`public-benchmarks/`），**没有向任何官方榜提交，也不提供任何排名**。
> 方法：`node bin/zoom-cockpit.mjs locate --compact --k 10 --budget 4000 "<问题描述>"`，全默认参数；零模型调用、零向量库、零付费 API。
> 每个基准都配了**同批题、同 gold 的纯 BM25 对照**（`k1=1.5, b=0.75`），并额外给出"标识符切分"的加强版——只报最强的那个对手。

### 1. SWE-bench Lite 定位（274 题，可与论文并排看）

| 方法 | File@1 | File@3 | File@5 | File@10 |
|---|---:|---:|---:|---:|
| **ZoomCockpit `locate`** | 34.67 | 53.28 | 58.03 | 68.25 |
| 纯 BM25（朴素分词） | 33.21 | 53.28 | 60.95 | 68.61 |
| 纯 BM25（标识符切分） | **37.59** | **55.84** | **62.04** | **69.34** |

**结论：对最强词法基线，每个 k 都低 2.9–4.0pp。** 分仓库 @1：scikit-learn 45.5%、sphinx 43.8%、django 38.2%、sympy 31.8%、matplotlib 13.6%、pydata/xarray 0%。

### 2. Multi-SWE-bench 派生定位（9 语言，281 题）

| 方法 | File@1 | File@5 | File@10 |
|---|---:|---:|---:|
| **ZoomCockpit `locate`** | **24.2** | **47.7** | **61.6** |
| 纯 BM25（标识符切分，同批 25 题/语言子集） | 17.6 | 40.5 | 49.8 |

**这是唯一稳定领先的场景**：@5 +4.8pp、@10 +7.5pp；换随机种子独立重抽 300 题仍同向（+3.7pp / +6.7pp）。
**口径**：gold 由 `fix_patch` 推出，**不是官方榜**（官方只认 Docker 端到端跑测试）；22/281 题的 gold 多于 5 个文件，因此另给 any-gold 口径。

### 3. RepoBench-R 检索子任务（3 × 2000 条，候选 >10 分层）

| 方法 | File@1 | File@5 | File@10 |
|---|---:|---:|---:|
| ZoomCockpit | 14.0 | 44.1 | 66.5 |
| 纯 BM25 | 14.0 | 49.3 | 80.3 |
| 纯 BM25（标识符切分） | **16.0** | **50.5** | **78.4** |

**结论：三项全输。** 该子任务候选集中位只有 5 个文件（top-5 平凡覆盖 57%），且片段树里没有真实依赖图，本工具不占优，**不作为卖点**。

### 4. 历史自跑数据（不再列表、不再排名）

RepoQA / Loc-Bench / ARB v2 / SERBench 四组数据由 v2.0 之前的独立脚手架自跑，其对照组是本仓库自带的 FTS / 词法实现，**未与外部实现交叉验证**，故此处不再列表、不再排名；原始结果与口径见 `bench/METHODOLOGY.md`。

### 5. 已知短板与 v2.1 计划

- **大仓会被 hub 文件带偏**：274 题里未进 top-5 的 115 题中，78.3% 的漏题 gold 比我们排第一的文件更小。
- **Function 级定位偏弱**：@5 21.5%，低于同批 BM25 的 31.8%（当前实现只是"在 top-5 文件里按词重排符号"）。
- **片段级检索低于 BM25**：见第 3 节。
- **巨型仓冷建图超时**：历史 ARB 中 26/427 题因此计 0 分。
- **v2.1 计划**：标识符切分词法层 → RRF 多路融合 → 双距离种子与纯图候选上限 → 置信度 gating；每条都要在同一套 harness、同一个最强基线上验证。

---

## 快速开始（五种接入方式）

### 前置要求
- **Node.js `>= 22.5.0`**（使用内置 `node:sqlite`，生产运行零 npm 依赖）
- 可选安装 [`ripgrep`](https://github.com/BurntSushi/ripgrep)（`rg`）以获得最佳超大仓降级体验

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit

# 一键下载安装 MIT 协议 codebase-memory-mcp 图谱二进制至 ~/.cache/zoom-cockpit/bin
node bin/zoom-cockpit.mjs setup
```

### 方式一：Google Antigravity 原生插件（推荐）

```bash
node bin/zoom-cockpit.mjs setup --antigravity
# 检查就绪状态 / 卸载
node bin/zoom-cockpit.mjs setup --antigravity --check
node bin/zoom-cockpit.mjs setup --antigravity --uninstall
```
自动注册 `--require-root` 多工作区安全 stdio MCP（`zoom-cockpit_cockpit`）、`skills/zoom-cockpit/SKILL.md` 与 `rules/AGENTS.md`。

### 方式二：OpenAI Codex 桌面端 / CLI 原生插件

```bash
node bin/zoom-cockpit.mjs setup --codex
# 或通过 Codex CLI 插件市场直接安装
codex plugin marketplace add Zegel-None/ZoomCockpit
codex plugin add zoom-cockpit@zoom-cockpit
```

### 方式三：DeepSeek Harness (DSH) 原生宿主插件

仓库根目录即标准 DSH Host Plugin Bundle（`@local/dsh-zoom-cockpit`）。在 DSH 中通过 **Plugins → Add plugin**（或 `plugin_manager install_bundle`）指向本地克隆路径即可自动装载 `cockpit_brief` / `cockpit_locate` / `cockpit_zoom` / `cockpit_impact` 与配套 Skill。

### 方式四：标准 stdio MCP（Claude Code / Cursor / Windsurf）

```json
{
  "mcpServers": {
    "zoom-cockpit": {
      "command": "node",
      "args": ["/absolute/path/to/ZoomCockpit/bin/zoom-cockpit.mjs", "mcp", "--require-root"]
    }
  }
}
```
> 兼容 `NDJSON` 与 `Content-Length` 双帧协议；多工作区模式下每次调用需传入目标仓库绝对路径 `root`。也可将 `skills/zoom-cockpit` 链接至 `~/.agents/skills/zoom-cockpit`。

### 方式五：CLI 直接调用（常用工作流速查）

```bash
# 0. 全局地图 / 压缩后按任务恢复焦点地图
node bin/zoom-cockpit.mjs brief --root /path/to/repo
node bin/zoom-cockpit.mjs brief --focus "auth token refresh" --budget 1200 --root /path/to/repo

# 1. 自动意图定位 + 一跳带出符号行号（跳过已读文件）
node bin/zoom-cockpit.mjs locate "verify webhook signature" --intent auto --with-symbols --root /path/to/repo

# 2. 改代码后找波及文件与关联测试
node bin/zoom-cockpit.mjs locate "update retry policy" --changed src/auth/retry.ts --root /path/to/repo
node bin/zoom-cockpit.mjs impact src/auth/retry.ts --compact --root /path/to/repo

# 3. 先看高压缩骨架（省 ~85% Token），再按精确行段直读源码
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts --skeleton --root /path/to/repo
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts:40-88 --source --compact --root /path/to/repo
```

开发自检：
```bash
npm install   # 仅安装开发测试依赖 vitest
npm test      # 运行全部 51 项核心算法、插件契约与 MCP 协议单元测试
```

---

## 技术渊源、开源融合与致谢

ZoomCockpit 的核心竞争力不是闭门造车，而是把开源社区经受过实战检验的优秀思想融进一套**轻量、统一、零向量库**的本地工程底座里：

### 底层引擎与直接依赖
- **[DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp)**（MIT License）：提供跨多语言的 tree-sitter AST 解析与本地持久化 SQLite 符号/调用图底座。
- **[BurntSushi/ripgrep](https://github.com/BurntSushi/ripgrep)**（MIT / Unlicense）：作为超大仓或索引不可用时的零配置极速降级检索引擎（`rg-fallback`）。

### 融合与借鉴的开源项目与算法思想
- **[Aider RepoMap](https://github.com/Aider-AI/aider)**（Apache-2.0）：借鉴其基于 Personalized PageRank 的预算感知动态焦点地图设计，衍生出本项目的 `brief --focus` 压缩恢复工作流（以及 v2.1 规划中的轻量源码↔测试双向边与正文词法增强）。
- **[Agentless](https://github.com/OpenAutoCoder/Agentless)**（UIUC）：借鉴其“先看文件骨架与签名区间、最后只读必要行段”的层次化上下文收敛范式，演进为 `zoom --skeleton`（跨 6 语言实测省 85.3% Token）。
- **[Oko](https://github.com/bartlomein/oko)**（MIT）：启发了“零向量库：本地词法/图初筛 + 可选轻量重排器精排”的混合架构方向（规划于 v2.1 增强档）。
- **Okapi BM25 & Satopää Kneedle**：分别用于多字段词性分离种子打分（`k1=1.5, b=0.75`）和 `brief` 无参自动提取承重枢纽拐点。

### 公开评测基准致谢
感谢以下开源评测团队提供的严格、可复现基准，帮助我们用真实公开数据而非自嗨实验持续迭代产品：
- **[RepoQA](https://github.com/evalplus/repoqa)**（COLM 2024）
- **[Loc-Bench / LocAgent](https://github.com/gersteinlab/LocAgent)**（ACL 2025）
- **[Agent Retrieval Bench (ARB)](https://github.com/eyuansu62/agent-retrieval-bench)**
- **[SERBench](https://github.com/LordTARN1SHED/SERBench)**

### 项目孵化与开源协议
- 本项目最初孵化自高保障工程门禁系统 **[DoneGate](https://github.com/Zegel-None/DoneGate)**，作为其可独立插拔的代码导航内核开源。
- 采用 **[MIT License](./LICENSE)** 开源发布。
