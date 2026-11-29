# ZoomCockpit · 代码知识图谱三级按需变焦驾驶舱

[English](./README.en.md) | **简体中文** | [评测方法论与四基线对照](./bench/METHODOLOGY.md)

**ZoomCockpit** 是一个**零 npm 运行时依赖**的通用代码仓库按需变焦导航引擎，支持 **CLI 命令行**、**标准 stdio MCP 服务**（Claude Code / Cursor / Windsurf）、**OpenAI Codex 桌面端/CLI 原生插件**、**Google Antigravity 原生插件**与 **DeepSeek Harness (DSH) 原生宿主插件**五种接入形态。

它专门解决 AI 编程代理在大型/陌生多语言仓库中的两个核心痛点：
1. **盲跑 `grep` 找不到零词汇重叠的跨文件隐藏依赖**（入口文件有查询词，真正要改的下游协作者完全叫另一个名字）；
2. **整篇 `read_file` 塞爆上下文窗口**（在定位阶段把几千行函数体读进上下文，稀释推理注意力）。

---

## 核心架构：三级按需变焦（Progressive 3-Step Zoom）

ZoomCockpit 以 MIT 开源语法图谱二进制 [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) 生成的本地持久化 SQLite 为图底座，叠加自研排序、边置信度与骨架压缩算法：

| 层级 | 命令 / 工具 | 作用与算法原理 | 典型开销 |
|---|---|---|---|
| **Zoom-0 根视口** | `brief` / `cockpit_brief` | 自动扫描任意仓库语言分布、顶层目录模块组、测试套件，并用 **Satopää Kneedle 无参最大曲率拐点**提取跨模块承重枢纽签名。 | `~400–1,200 tok` |
| **Step 1 语义寻路** | `locate` / `cockpit_locate` | 多字段词性分离种子打分 + **三级调用边置信度过滤**（直连 `IMPORTS` / $\le 4$ 跳桶重导出 vs 启发式降权）+ **目标入度阻尼（$d_{\text{in}}^{-0.35}$）双向加权图个性化 PageRank（$\alpha=0.65$）**。 | `~600–1,000 tok` |
| **Step 2 骨架压缩** | `zoom --skeleton` / `cockpit_zoom` | 基于词法掩码与符号行区间生成 **Agentless 式高压缩比文件骨架**（保留文件头、`imports`、重导出与顶层签名行号区间）及双向 2-Hop 调用链。 | 较读全文省 **`60%–85%`** Token |
| **变更前影响面** | `impact` / `cockpit_impact` | 跨文件导出符号、API 路由、DOM 锚点与 **$\le 3$ 跳反向导入测试闭包**雷达，自动推导推荐执行的 `vitest` / `pytest` / `go test` / `cargo test` 命令。 | 按需无截断 |
| **Step 3 末步直读** | `zoom <file:L1-L2> --source` | 锁定精确行号区间后，仅按行切片直读需要修改的真实源码。 | 精确可控 |

---

## 公开可复现评测摘要（详见 [`bench/METHODOLOGY.md`](./bench/METHODOLOGY.md)）

我们在**完全相同的生产源码候选池**与**统一 Token 标尺（$\lceil\text{chars}/3\rceil$）**下，将 `zoom-locate` 与三组基线正面对比：
- `grep-raw`：朴素多词 `ripgrep`/`grep` 覆盖词种数 + 命中行数排序；
- `grep-bm25`：**强词法公平基线**（共享完全相同的驼峰/下划线/中文子词分词器 + 标准 Okapi BM25 $k_1=1.5, b=0.75$）；
- `cbm-fts`：**AST 符号检索消融基线**（SQLite FTS5 BM25，关闭图传播）。

### 1. 真实 238 模块工程基准（131 条真实 Git 提交 + 17 条跨模块隐藏依赖 = 148 题，`k=10`）

| 数据子集 | `grep-raw` | `grep-bm25`（强词法 BM25） | `cbm-fts`（仅 AST 符号） | **`zoom-locate`（本文方法）** |
|---|---:|---:|---:|---:|
| **`git` 历史提交 (131 题)** R@1 / R@5 | 38.2% / 66.4% | 50.4% / **78.6%** | 46.6% / 64.1% | **55.0%** / **78.6%** |
| **`hidden` 隐藏依赖 (17 题)** R@5 / R@10 | 0.0% / 5.9% | 29.4% / 41.2% | 5.9% / 5.9% | **58.8%** / **76.5%** |
| **`all` 全集 (148 题)** R@1 / R@5 / MRR | 33.8% / 58.8% / 0.438 | 45.3% / 73.0% / 0.565 | 41.2% / 57.4% / 0.485 | **51.3%** / **76.3%** / **0.625** |
| **全集平均上下文消耗 / 题** | 1,547.4 tok | 1,750.3 tok | 583.6 tok | **988.9 tok（较 BM25 省 43.5%）** |

### 2. 自包含多语言微服务基准（TS + Python + Go，23 源码模块，克隆 2 秒复现，`k=5`）

- 在程序化校验 **12/12 严格零原始词重叠**的 `hidden` 下游协作者子集上：`grep-raw` **R@5 = 0.0%**，`cbm-fts` **R@5 = 8.3%**，`grep-bm25` **R@5 = 33.3%**，而 **`zoom-locate` 达到 R@3 = 91.7% / R@5 = 100.0%**。
- **骨架压缩基准（`node bench/skeleton-eval.mjs`）**：对本仓 31 个 `.mjs` 模块压缩率达 **`-84.6%`**（`71,514 tok → 11,033 tok`），`103/103` 顶层导出符号 **100% 保留**。

> **何时不该用 `locate`？** 当你已知精确报错文案、错误码常量或需全仓 100% 穷举重命名引用时，直接运行 `rg` 更快（`< 1ms`）且无 Top-$k$ 截断。完整消融实验与适用边界请查阅 [`bench/METHODOLOGY.md`](./bench/METHODOLOGY.md)。

---

## 快速开始（五选一）

### 前置准备（Node.js $\ge 22.5.0$，内置 `node:sqlite`）

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit

# 一键下载安装 MIT 协议 codebase-memory-mcp 语法图谱二进制至 ~/.cache/zoom-cockpit/bin
node bin/zoom-cockpit.mjs setup
```

### 方式一：OpenAI Codex 桌面端 / CLI 原生插件一键安装（推荐 Codex 用户）

`ZoomCockpit` 仓库根目录内置标准 Codex Plugin 与 Marketplace 清单（`.codex-plugin/plugin.json` + `.mcp.json` + `.agents/plugins/marketplace.json` + `skills/zoom-cockpit/agents/openai.yaml`），一条命令即可完成安装：

```bash
# 自动检测 Codex 桌面端/CLI 并以原生插件市场安装（zoom-cockpit@zoom-cockpit）+ 写入 ~/.codex/AGENTS.md 路由守则
node bin/zoom-cockpit.mjs setup --codex

# 检查就绪状态 / 卸载
node bin/zoom-cockpit.mjs setup --codex --check
node bin/zoom-cockpit.mjs setup --codex --uninstall
```

也可直接在 Codex CLI 中通过原生插件命令安装：
```bash
codex plugin marketplace add Zegel-None/ZoomCockpit
codex plugin add zoom-cockpit@zoom-cockpit
```

启用后 Codex 桌面端将自动装载：
- **原生插件卡片与开关（`zoom-cockpit@zoom-cockpit`）**：自动挂载 `zoom_cockpit` stdio MCP 服务（`--require-root` 多工作区安全模式）与 `$zoom-cockpit` 隐式触发技能；
- **`~/.codex/AGENTS.md` 受管路由块**：明确界定何时优先使用 `zoom_cockpit`、何时直接用 `rg`/`grep`，卸载时自动无痕移除且不破坏用户原有配置。

### 方式二：Google Antigravity 原生插件一键安装（推荐 Antigravity 用户）

`ZoomCockpit` 仓库根目录内置标准 Antigravity Plugin 清单（`plugin.json` + `mcp_config.json` + `rules/AGENTS.md` + `skills/zoom-cockpit/SKILL.md`），可通过一条命令安装到 `~/.gemini/config/plugins/zoom-cockpit/`：

```bash
# 安装 Antigravity 原生插件（自动启用 --require-root 多工作区安全模式与持久化图谱缓存）
node bin/zoom-cockpit.mjs setup --antigravity

# 检查插件就绪状态 / 卸载
node bin/zoom-cockpit.mjs setup --antigravity --check
node bin/zoom-cockpit.mjs setup --antigravity --uninstall
```

启用后 Antigravity 将自动装载：
- **多工作区安全 stdio MCP（`zoom-cockpit_cockpit`）**：暴露 `brief`、`locate`、`zoom`、`impact`，开启 `--require-root` 强制每次调用显式传入目标工作区绝对路径，避免全局常驻进程扫错目录；
- **随包 `zoom-cockpit` 渐进披露 Skill 与 `rules/AGENTS.md`**：自动规范三步按需变焦路由，并在 Customizations 插件页一键启停。

### 方式三：DeepSeek Harness (DSH) 原生插件一键接入（推荐 DSH 用户）

`ZoomCockpit` 仓库根目录本身即标准 **DSH Host Plugin Bundle**（`@local/dsh-zoom-cockpit`），无需任何编译步骤：

1. 在 DSH 图形界面打开 **Plugins → Add plugin（或向 DSH Agent 发送指令调用 `plugin_manager` 的 `install_bundle`）**，将路径指向克隆好的本地目录：
   ```text
   /absolute/path/to/ZoomCockpit
   ```
2. 启用插件后，DSH 会话将自动获得：
   - **4 把并发安全只读工具**：`cockpit_brief`、`cockpit_locate`、`cockpit_zoom`、`cockpit_impact`（自动跟随当前会话工作区目录，亦可通过 `root` 参数跨仓检索）；
   - **随包 `zoom-cockpit` 寻路技能**：自动注入三级按需变焦最佳实践。

### 方式四：标准 stdio MCP 服务（Claude Code / Cursor / Windsurf）

在客户端的 `mcpServers` 配置中加入：

```json
{
  "mcpServers": {
    "zoom-cockpit": {
      "command": "node",
      "args": ["/absolute/path/to/ZoomCockpit/bin/zoom-cockpit.mjs", "mcp"]
    }
  }
}
```
> MCP 服务同时兼容 `NDJSON` 与 `Content-Length` 双帧协议；每个工具（`brief`、`locate`、`zoom`、`impact`）均支持 `root` 参数切换目标仓库。若以全局常驻方式服务多工作区，建议在 `args` 末尾追加 `--require-root` 强制显式传参。你也可以将 `skills/zoom-cockpit` 复制或软链接至 `~/.agents/skills/zoom-cockpit`。

### 方式五：任意仓库 CLI 直接调用

```bash
# 0. 查看目标仓库全局地图与承重接口
node bin/zoom-cockpit.mjs brief --root /path/to/your-repo

# 1. 按任务语义定位相关文件（PPR 图排序）
node bin/zoom-cockpit.mjs locate "结账重复提交防重与异步事件投递" --root /path/to/your-repo

# 2. 查看目标文件高压缩骨架
node bin/zoom-cockpit.mjs zoom services/checkout/order-orchestrator.ts --skeleton --root /path/to/your-repo

# 3. 改动前检查跨文件调用与关联单测命令
node bin/zoom-cockpit.mjs impact services/checkout/replay-fence.ts --root /path/to/your-repo

# 4. 按精确行号区间直读源码
node bin/zoom-cockpit.mjs zoom services/checkout/replay-fence.ts:1-20 --source --root /path/to/your-repo
```

---

## 本地复现测试与公开评测

### 紧凑结果与 agent 轨迹

`locate --compact` 返回候选路径、分数与命中依据。它沿用现有排序并省去候选骨架。已有入口文件时，可试用 `--anchor <file>` 只在它的出向图谱依赖中继续定位。需要行号时，用 `zoom --skeleton --compact` 取得索引中的符号行段，`--symbol <name>` 可按名称筛选。用 `zoom --source --compact` 读取实时源码，可带 `--expect-sha256` 校验行段来自同一文件版本。MCP 和 DSH 对应参数为 `compact`、`anchor`、`symbol` 和 `expectedSha256`。多工作区 MCP 调用继续带上绝对路径 `root`。

```sh
node bin/zoom-cockpit.mjs locate "校验支付通知签名" --root /path/to/repo --compact --k 5 --budget 300
node bin/zoom-cockpit.mjs locate "摘要算法" --root /path/to/repo --compact --anchor src/verify.ts
node bin/zoom-cockpit.mjs zoom src/verify.ts --root /path/to/repo --skeleton --compact --symbol verify
node bin/zoom-cockpit.mjs zoom src/verify.ts:22-35 --root /path/to/repo --source --compact --budget 400
node bench/nav-eval.mjs --suite polyglot --k 5 --methods zoom-locate,zoom-compact
node bench/trace-eval.mjs tasks.json runs.json
```

成功的紧凑结果以项目现有的字符数估算控制预算，`omitted` 为因预算省略的请求候选或范围数。预算容不下首项时返回 `budget_exceeded`。范围超出当前文件时返回 `range_outside_file`。再次读取同一文件时可传入此前的指纹 `--expect-sha256 <hash>`（MCP 或 DSH 参数 `expectedSha256`），文件变化时返回 `stale_source`，由调用方重新定位。

已知文件和精确符号名、还不知道行号时，用 `zoom <文件> --source --compact --symbol <名称>` 一次取得唯一符号的实时源码及行号。MCP 和 DSH 使用同一个 `symbol` 参数。同名、索引不可用或源码已变化时，结果提供可区分的状态。整段超预算时，可根据返回的新坐标缩小范围。

`impact <目标> --compact --budget <上限>` 按记录预算返回受影响的生产文件、相关测试和可容纳的验证命令。结果区分直接引用、反向导入和推断测试，保留行号或关系路径，并报告索引可用性和省略数。MCP 与 DSH 使用 `compact: true`。

`test_call_path` 表示经反向导入到达的接口被测试调用。结果附上文件链与被调用符号，供 agent 选取需要核实的测试。它属于静态候选，具体覆盖以运行轨迹为准。

跨轮保留源码时，用 `zoom --source --compact --evidence` 同时取得源码和 `evidenceId`。后续对同一工作树、路径和行段传 `--prior-evidence-id <id>`，返回 `unchanged` 时复用已保留的原始源码。收到 `stale_evidence` 后重新定位。文件消失或行号超出范围时也重新定位。上下文压缩后如果原始源码已丢失，直接重读。MCP 和 DSH 使用 `evidence: true` 与 `priorEvidenceId`。文件版本变化会使证据失效，包括行段之外的改动。

如果调用方还保有同文件的精确符号名，可在校验证据时加 `--recover-symbol <name>`（MCP 或 DSH 参数 `recoverSymbol`）。证据失效且索引可以确认唯一符号时，`refreshed` 返回当前位置、实时完整符号源码和新证据 ID。调用方应保存新的行号。整段超预算时，如预算容得下提示，结果会给出新行号及 `minimumBudget`，供调用方缩小范围。同名、缺少索引或文件已改名时需要重新定位。

如果只需确认原片段的文本及位置，加 `--relocate-identical`（MCP 或 DSH 参数 `relocateIdentical`）。同一文件版本已变时，工具在限定扫描量内找唯一的原始文本。匹配返回 `identical_source`、新行号和新证据 ID，宿主复用已保留的源码。出现多处相同文本或超过扫描预算时，按正常失效处理。两个参数可一起用，先查相同文本，再查精确符号。依赖或外层作用域变化时，读取这些位置的当前证据。精确符号回退的图谱等待与索引构建共享八秒窗口。

轨迹评分使用 [记录格式](./bench/TRACE-EVAL.md)。导航基准新增 `All Gold@5` 和 `Gold Coverage@5`，衡量前五候选的必需文件覆盖。轨迹评分单独统计实际读入的源码和独立测试结果。

```bash
npm install          # 仅安装开发态 vitest，生产运行零依赖
npm test             # 运行核心算法、MCP 双帧协议、DSH 插件契约与基准复现测试
npm run bench        # 2 秒复现 TS+Python+Go 多语言四基线对照评测
npm run bench:skeleton # 复现 Zoom-2 文件骨架压缩率与导出保真率评测
```

---

## 开源协议与致谢

- 本项目基于 [MIT License](./LICENSE) 完全开源。
- 底层多语言 AST 与调用图解析对接开源项目 [DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp)（MIT License）。
- 最初孵化自高保障工程门禁系统 [DoneGate](https://github.com/Zegel-None/DoneGate)，作为其默认内置且可插拔替换的通用代码导航内核独立开源。
