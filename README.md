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

## 公开权威基准实测（v2.0.0）与零模型同类排名

> **测试口径说明**：以下全部数据均在**纯本地、0 次大模型调用、0 向量库、0 付费 API**条件下，在 4 套第三方公开基准上离线复现测得。同类排名严格限定在**同等零模型本地可直装工具**之间比较（不与 8B Embedding 模型、云端重排 API 或多轮 Claude/GPT Agent 跨物种混排）。

### 1. 四大公开基准：v1.2.0 → v2.0.0 实测对比与同类位置

| 公开基准（评测维度） | 核心指标 | v1.2.0 (`8d7193c`) | **v2.0.0** | 提升幅度 | 零模型同类排名 |
|---|---|---:|---:|---:|---|
| **[RepoQA](https://github.com/evalplus/repoqa)**（60 真实仓 / 600 题，跨 Python / C++ / Java / TS / Rust / Go）<br>按功能描述找源码 + 骨架省 Token | Top-1 命中率 (`R@1`)<br>Top-10 命中率 (`R@10`)<br>综合排位 (`MRR`)<br>跨 6 语言骨架省 Token | 22.8%<br>72.2%<br>0.370<br>省 85.3% | **37.5%**<br>**77.7%**<br>**0.503**<br>**省 85.3%** | **+14.7pp**<br>**+5.5pp**<br>**+0.132**<br>保持 | **第 1 / 3 名**<br>5 项指标全面反超 `grep+BM25` (`0.488`) 与原生 `codebase-memory-mcp` (`0.327`) |
| **[Loc-Bench](https://github.com/gersteinlab/LocAgent)**（46 个真实开源 Python 仓）<br>看真实 Bug / 安全 / 性能 / 需求单定位文件与函数 | File `Acc@1`<br>File `Acc@3`<br>File `Acc@10`<br>Function `Acc@5` | 4.4%<br>28.3%<br>50.0%<br>2.2% | **23.9%**<br>**39.1%**<br>**52.2%**<br>**8.7%** | **5.5×**<br>**+10.9pp**<br>**+2.2pp**<br>**4.0×** | **本机同场第 1 / 2 名**<br>大幅领先原生 `codebase-memory-mcp`（File `Acc@1` 仅 `8.7%`） |
| **[Agent Retrieval Bench (ARB v2)](https://github.com/eyuansu62/agent-retrieval-bench)**（427 题，跨 25 仓 / 6 语言）<br>改代码找测试、找波及面、看报错追根因 | 总体 `Recall@20`<br>8K 预算覆盖 (`BCY@8k`)<br>综合排位 (`MRR`)<br>— `code2test` 找测试 `R@20`<br>— `edit2ripple` 找波及 `R@20`<br>— `trace2code` 追报错 `R@20` | 37.6%<br>29.2%<br>0.214<br>0.0%<br>29.3%<br>95.5% | **50.1%**<br>**33.1%**<br>**0.210**<br>**33.8%**<br>**42.7%**<br>**94.7%** | **+12.5pp**<br>**+3.9pp**<br>-0.004<br>**+33.8pp**<br>**+13.4pp**<br>-0.8pp | **第 2 / 7 名**<br>全面反超 `Lexical`、`BM25` 及 `CodeNib` 全部 3 个零模型静态模式，仅落后第 1 名 `RepoMap` 1 个身位 |
| **[SERBench](https://github.com/LordTARN1SHED/SERBench)**（Cal500 / 500 个多轮开发状态）<br>多轮开发防重复读、补齐缺失最小证据 | 关键新证据 (`Nov@8`)<br>证据组召回 (`Group@8`)<br>角色覆盖 (`Role@8`)<br>必要加权召回 (`NWR@8`)<br>完整最小证据 (`MSS@8`) | 26.4%<br>17.5%<br>20.4%<br>17.2%<br>10.4% | **31.0%**<br>**20.7%**<br>**24.4%**<br>**20.4%**<br>**11.8%** | **+4.6pp**<br>**+3.2pp**<br>**+4.0pp**<br>**+3.2pp**<br>**+1.4pp** | **5 项 `@8` 指标中 4 项第 1**<br>反超官方 `BM25` 及带状态遮罩的 `BM25`（仅 `MSS@8` 差 `0.8pp`） |

### 2. ARB v2 零模型本地工具完整排行榜（345 正例）

以下为 ARB 官方主榜与社区提交中**全部 7 个零模型离线工具**的横向对比（已剔除 Embedding 大模型与付费云端重排 API）：

| 零模型排名 | 工具 | `Recall@20` | `BCY@8k` | `MRR` | 说明 |
|---:|---|---:|---:|---:|---|
| 1 | RepoMap（ARB 官方 Aider 风格算法） | **63.3%** | **37.9%** | **0.216** | 纯排序基线（非独立 MCP 工具，无骨架压缩与会话记忆） |
| **2** | **ZoomCockpit v2.0（本项目）** | **50.1%** | **33.1%** | **0.210** | **完整 MCP 驾驶舱**；MRR 已逼近第 1（含 26 题巨型仓建图超时计 0 分） |
| 3 | Lexical（ARB 官方词法基线） | 49.4% | 26.5% | 0.157 | v2.0 三项指标全面领先 |
| 4 | CodeNib Zoekt（零模型静态索引） | 44.0% | 25.7% | 0.161 | v2.0 三项指标全面领先 |
| 5 | BM25（ARB 官方纯文本基线） | 44.5% | 20.5% | 0.152 | v2.0 三项指标全面领先 |
| 6 | CodeNib BM25（零模型） | 38.9% | 16.6% | 0.121 | v2.0 大幅领先 |
| 7 | CodeNib graph expansion（静态调用图） | 35.0% | 16.6% | 0.120 | 同为静态图工具，v2.0 领先 +15.1pp 且建图快数个数量级 |

### 3. 公开已知短板与路线图（v2.1 规划）

我们同样公开当前 v2.0 的已知边界，方便评估是否适合你的场景：
- **巨型仓库冷建图超时**：在 `transformers`、`spring-boot` 等超大型仓上，当前建图超时后未自动在 20 秒内切 `rg`（导致 ARB 中 26/427 题计 0 分）；v2.1 将加入 20s 硬超时自动切换。
- **纯自然语言正文检索**：当前默认基于“路径 + 符号 + 调用图”检索，未对文件正文做全文倒排索引；v2.1 默认档将融合轻量正文 BM25 + 显式源码↔测试双向边，冲刺零模型全榜第 1。
- **可选增强档（零向量库重排）**：v2.1 将提供默认关闭的可选 HTTP `/rerank` 精排开关（本地初筛 Top-50 → 接本地小模型或云端 `/rerank` 精排），无需维护向量库即可突破纯词法语义上限。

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
