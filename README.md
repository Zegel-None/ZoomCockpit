# ZoomCockpit · 面向 AI 编程代理的代码按需变焦驾驶舱

**简体中文** | [English](./README.en.md) | [v2.0.0 Release](https://github.com/Zegel-None/ZoomCockpit/releases/tag/v2.0.0) | [基准原始材料](./evidence/) | [远端开发接手清单](./REMOTE-DEV.md)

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

> **口径**：下表的每一个数字都由仓库内脚本自跑产出（`public-benchmarks/`），**没有向任何官方榜提交，也不提供任何排名**。
> 方法：`node bin/zoom-cockpit.mjs locate --compact --k 10 --budget 4000 "<问题描述>"`，全默认参数；零模型调用、零向量库、零付费 API。
> **对照组**：能配的都配了同批题、同 gold 的纯 BM25（`k1=1.5, b=0.75`），并额外给出"标识符切分"的加强版——只报最强的那个对手。

### 1. 七个公开基准的总表（含小众专项榜）

| 基准（样本） | 指标 | 本工具 | 同场对照 | 结论 |
|---|---|---|---|---|
| **SWE-bench Lite 定位**（274 题，LocAgent 标注） | File@1 / @5 / @10 | 34.7 / 58.0 / 68.3 | BM25（标识符切分）**37.6 / 62.0 / 69.3** | **输**（−2.9 ~ −4.0pp） |
| **Multi-SWE-bench 派生定位**（9 语言 281 题） | File@1 / @5 / @10 | **24.2 / 47.7 / 61.6** | BM25（标识符切分）17.6 / 40.5 / 49.8 | **赢**（@5 +4.8pp，独立重抽 300 题仍 +3.7pp） |
| **RepoBench-R**（3×2000 条，候选 >10 的 571 条） | File@1 / @5 / @10 | 14.0 / 44.1 / 66.5 | BM25（标识符切分）**16.0 / 50.5 / 78.4** | **输**（三项全低） |
| **RepoQA**（60 真实仓 / 600 题，6 语言） | R@1 / R@10 / MRR | 37.5 / 77.7 / 0.503 | `grep+BM25` 36.5 / 75.3 / 0.488 | **基本打平**（微胜，+1.0pp / +1.4pp） |
| **Loc-Bench_V1**（46 个 Python 仓） | File@1 / @10 / Func@5 | 23.9 / 52.2 / 8.7 | 本仓 CBM-FTS 8.7 / 41.3 / 4.35 | **胜自建 FTS**，但无外部 BM25 对照 |
| **ARB v2**（427 题，跨 25 仓 6 语言） | R@20 / MRR / BCY@8k | 37.6 / **0.214** / 29.2 | 官方 BM25 **44.5** / 0.152 / 20.5 | **R@20 输、MRR 与预算覆盖赢** |
| **SERBench**（cal500 / 500 个多轮状态） | mss@8 / group@8 / nov@8 | 10.4 / 17.5 / 26.4 | 遮罩 BM25 **12.6 / 19.7 / 29.0** | **输**（对同机制的 BM25 全面落后） |

> 前三个（SWE-bench Lite / Multi-SWE / RepoBench）是本轮新跑的；后四个是 v2.0 检索管线的上一轮自跑结果，原始 JSON 都在 `public-benchmarks/` 对应目录里。

### 2. 这组成绩说明我们哪些能力是真的

1. **多语言、中小仓库的跨文件定位**：Multi-SWE 是七个榜里唯一稳定领先的（9 语言里 go/js/java/ts 明显领先，kotlin/c 落后），换种子重抽仍成立。这是调用图 + 双区 PPR 唯一被证实的增量场景。
2. **排序质量而非召回**：ARB 上我们 R@20 低于官方 BM25（37.6% vs 44.5%），但 **MRR 更高（0.214 vs 0.152）、8K 预算覆盖更高（29.2% vs 20.5%）**——即"捞得少，但排得靠前、更省预算"。
3. **换工具比单入口强**：ARB 的 `code2test`（改代码找该跑哪些测试）用 `locate` 是 **0.0%**，改用 `impact` 后 R@20 到 **33.8%**——能力在工具路由上，不在单一路径上。
4. **骨架压缩**：跨 6 语言骨架把源码 token 压到 **14.7%（省 85.3%）**，这是与定位准确率无关、但直接省钱的真实能力。
5. **对大仓库的"图谱优于裸词法"**：Loc-Bench 上 File@1 23.9% vs 本仓 FTS 8.7%（2.7×）。

### 3. 这组成绩说明我们哪些能力不足

1. **大仓库会被 hub 文件带偏**：SWE-bench Lite 274 题里，未进 top-5 的 115 题中 **78.3% 的 gold 比我们排第一的文件更小**——失败模式是"大文件盖住小目标"，这是双区 PPR 的结构性缺陷。
2. **Function 级定位差**：Loc-Bench Func@5 8.7%、SWE-bench Lite Func@5 21.5%（同批 BM25 31.8%）。当前只是"在 top-5 文件里按词重排符号"，没做真正的第二级定位。
3. **片段级检索不如纯 BM25**：RepoBench-R 三项全低；片段树没有真实依赖图，图这一层等于空转。
4. **多轮状态遮蔽没打出优势**：SERBench 上对"同机制的遮罩 BM25"三项全输——`--exclude-seen` 的想法对，但实现没赢过朴素做法。
5. **绝对水平仍低**：Loc-Bench File@1 23.9%、SWE-bench Lite File@1 34.7%，离 embedding 检索（52.6/84.7）和 LLM agent（75.9/92.7）都远。
6. **巨型仓冷建图超时**：历史上 ARB 有 26/427 题因此计 0 分。

### 4. 已知短板与 v2.1 计划

- **v2.1 计划**：标识符切分词法层 → RRF 多路融合（词法/图/符号名） → 双距离种子 + 纯图候选上限 → 置信度 gating。
- **验收纪律**：每条改动都要在**同一套 harness、同一个最强基线**上跑完这七个榜，只在 Multi-SWE 涨、把 SWE-bench Lite 跑崩的改动不算成功。
- **不做的事**：不引入向量库、不调用付费 API；可选的重排器默认关闭，超时静默回退。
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
