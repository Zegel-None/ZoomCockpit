# ZoomCockpit · 面向 AI 编程代理的 100% 本地离线混合神经符号变焦驾驶舱

**简体中文** | [English](./README.en.md) | [本地评测与交接手册](./evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md) | [远端/本地 Agent 接手清单](./REMOTE-DEV.md) | [基准原始材料](./evidence/)

**ZoomCockpit v3.0** 是一个 **100% 本地离线运行、零外部云端 API、原生支持中英混合搜英文代码符号** 的代码库按需变焦导航引擎。专为无独显迷你主机与日常开发机设计，支持 **Google Antigravity**、**OpenAI Codex（桌面端 / CLI）**、**DeepSeek Harness (DSH)** 原生插件，以及 **常驻热内存 stdio MCP**（Claude Code / Cursor / Windsurf）和 **独立 CLI** 五种接入形态。

---

## 为什么需要 ZoomCockpit v3.0？

当项目演进数周、上下文经历多轮压缩，或 Agent 刚接手数千文件的陌生多语言仓库时，传统检索方式存在三大结构性瓶颈：
1. **整篇读文件烧爆 Token**：为了理清调用链把十几个大文件塞进上下文，真正修改时注意力已被严重稀释；
2. **纯词法 `grep` 跨不过词汇与跨语言鸿沟**：用中文/中英混合描述搜英文驼峰符号（如“删除缓存”搜 `evictEntry`、“流量复制”搜 `shadowTraffic`），或排查无字面重合的上下游协作者与回归单测时，纯关键词检索直接失明；
3. **重型云端向量库配置繁琐且有隐私顾虑**：外部 API 存在延迟、计费与源码外发风险。

**ZoomCockpit v3.0 采用「符号图谱 + 结构化词法 + 本地轻量量化 ONNX 双模型」的混合神经符号双档架构**：
- **完整神经符号档（默认推荐）**：结合 `codebase-memory-mcp` 多语言 Tree-sitter AST 图谱、SQLite FTS5 BLUiR 四域 BM25+/RM3、离线中英软件工程词桥、Git 演化共变边（`FILE_CHANGES_WITH`）、**Stage 2B 本地多语言静态向量召回**（`potion-multilingual-128m-onnx`，SQLite Int8 增量缓存）与 **Stage 4 本地跨编码器精排**（`jina-reranker-v2-base-multilingual` 量化 ONNX）。在常驻 MCP 服务下模型热驻留内存、零冷启开销，断网 100% 可用。
- **零模型极速档（自动降级 / `--zero-model`）**：若未下载模型或显式传 `--zero-model`，自动以纯词法 + AST 符号级 PPR + 离线中英词桥运行，单次检索仅需数十毫秒。

---

## 核心四把工具：精度优先、按需变焦

| 工具 / 命令 | 适用场景 | v3.0 核心能力 | 典型开销 |
|---|---|---|---|
| **`brief`** | 初入陌生仓库，或**上下文压缩后快速恢复任务焦点** | • 扫描多语言分布、模块边界与 Kneedle 承重枢纽<br>• **`brief --focus <文件或任务>`**：预算感知动态焦点地图 | `~400–1,200 tok` |
| **`locate`** | 按自然语言（含中英混合）、报错栈、改动文件定位目标源码与配置文件 | • **BLIZZARD 噪音净化 + BLUiR 四域 BM25+/RM3 + 真实语料 IDF 保守选词**<br>• **离线中英工程词桥 + Stage 2B 多语言静态向量 + Stage 4 跨编码器精排**<br>• **异构符号级 PPR + TS Monorepo 两跳 Barrel 穿透 + Git 演化共变耦合边**<br>• **意图门控工程配置/清单索引**（按需召回 `pyproject.toml`/`Cargo.toml`/`pom.xml` 等，日常代码查询零噪音）<br>• **`--context-pack`**：精度优先 AST 上下文包（100% 保留命中函数体 + 导入 + 类字段 + 1 跳契约签名，折叠无关兄弟方法） | `~500–1,200 tok` |
| **`zoom`** | 先看高压缩骨架，锁定后再按精确行段或符号直读 | • `zoom <file> --skeleton`：保留文件头、导入、重导出与顶层签名行号（跨 6 语言平均省 **85.3%** Token）<br>• `zoom <file:L1-L2> --source`：按行或 `--symbol` 精确直读源码，支持 `--expect-sha256` 校验 | 省 **`60%–85%`** Token |
| **`impact`** | 改代码前评估跨文件波及范围与必跑回归单测 | • 跨文件导出符号调用链、路由与 **≤3 跳反向导入测试闭包**，直接生成可执行测试命令 | 预算可控 |

---

## 3 分钟安装与必做自检（极其重要）

### 前置要求
- **Node.js `>= 22.5.0`**（依赖内置 `node:sqlite`）
- 可选安装 [`ripgrep`](https://github.com/BurntSushi/ripgrep)（`rg`）与 `git`

### 第一步：克隆并安装本地推理运行时依赖
> **注意**：v3.0 生产运行需要安装 `@huggingface/transformers` 与 `onnxruntime-node` 两个跨平台本地离线推理包，**必须执行 `npm install`**！

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit
npm install
```

### 第二步：一键安装 CBM 图谱引擎 + 本地多语言双 ONNX 模型
`setup` 会自动下载 `codebase-memory-mcp` 二进制，并**自动并发竞速 `hf-mirror.com`（国内镜像）与 `huggingface.co`** 下载量化双模型至 `~/.cache/zoom-cockpit/models`（支持断点续传，安装末尾自动执行真实 ONNX 推理冒烟自检）：

```bash
# 标准一键安装（自动选最快镜像源下载 CBM + 双 ONNX 模型 + 推理自检）
node bin/zoom-cockpit.mjs setup

# 【国内网络可显式指定镜像源】
node bin/zoom-cockpit.mjs setup --mirror https://hf-mirror.com

# 【纯内网离线导入】从预先拷入的本地目录导入双模型（目录内含 potion-multilingual-128m-onnx 与 jina-reranker-v2-base-multilingual）
node bin/zoom-cockpit.mjs setup --model-dir /path/to/offline-models

# 【仅安装零模型极速档】（跳过约 400MB~600MB ONNX 权重下载）
node bin/zoom-cockpit.mjs setup --skip-models
```

### 第三步：核验双模型真正就绪（跑评测或接入 MCP 前必查！）
```bash
node bin/zoom-cockpit.mjs setup --check --json
```
确认输出 JSON 中同时满足以下三项，即代表 **完整神经符号双模型档** 100% 就绪：
- `"installed": true`（CBM AST 图谱引擎已就位）
- `"modelsReady": true`（双 ONNX 模型权重与分词器齐全）
- `"smokeTest": { "ok": true, ... }`（本地 ONNX 静态向量与跨编码器重排均已通过真实张量前向推理自检）

---

## 五种接入方式

### 方式一：常驻 stdio MCP（Claude Code / Cursor / Windsurf 推荐）
常驻进程模式下，ONNX 模型与仓库索引热驻留内存，**零冷启动开销**：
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

### 方式二：Google Antigravity 原生插件
```bash
node bin/zoom-cockpit.mjs setup --antigravity
node bin/zoom-cockpit.mjs setup --antigravity --check
```

### 方式三：OpenAI Codex 桌面端 / CLI 原生插件
```bash
node bin/zoom-cockpit.mjs setup --codex
```

### 方式四：DeepSeek Harness (DSH) 原生宿主插件
在 DSH 中通过 **Plugins → Add plugin** 指向本地克隆目录，自动装载 `cockpit_brief` / `cockpit_locate` / `cockpit_zoom` / `cockpit_impact` 与配套 Skill。

### 方式五：CLI 直接调用（常用速查）
```bash
# 1. 全局架构地图 / 上下文压缩后恢复任务焦点
node bin/zoom-cockpit.mjs brief --root /path/to/repo
node bin/zoom-cockpit.mjs brief --focus "订单优惠券扣减与税费计算" --budget 1200 --root /path/to/repo

# 2. 中英混合定位 + 一次性输出精度优先 AST 上下文包（--context-pack）
node bin/zoom-cockpit.mjs locate "删除缓存后并发请求击穿处理逻辑" --with-symbols --context-pack --root /path/to/repo

# 3. 消融或极速场景：仅禁用重排（--no-rerank）或强制零模型纯词法图谱档（--zero-model）
node bin/zoom-cockpit.mjs locate "pyproject.toml optional dependencies" --zero-model --root /path/to/repo

# 4. 改代码后查波及调用链与必跑单测
node bin/zoom-cockpit.mjs impact src/auth/retry.ts --compact --root /path/to/repo

# 5. 先读压缩骨架（省 85% Token），再按精确行段直读源码
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts --skeleton --root /path/to/repo
node bin/zoom-cockpit.mjs zoom src/auth/retry.ts:40-88 --source --compact --root /path/to/repo
```

---

## 公开基准实测（4,347 题跨 7 大公开基准）

> **透明口径说明**：下表展示 `v2.0.0` 基线与 `v3.0.0` **零模型档（0-Model Mode）** 在仓库内公开脚本上的真实自跑对比（共 **4,347 题**）。完整双 ONNX 神经符号档（`--mode full --require-models`）复测命令详见 [`evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md`](./evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md)。

| 公开基准（题量 / 语言） | 核心指标 | v2.0.0 基线 | v3.0.0（零模型档实测） | 提升幅度 / 同场对照 |
|---|---|---|---|---|
| **SWE-bench Lite 定位**（274 题，Python） | File@1 / Any@5 / Func@10 | 34.7% / 68.3% / 26.6% | **61.3% / 86.1% / 57.3%** | File@1 **+26.6pp**（大幅超越加强版 BM25 37.6%） |
| **LocBench**（560 题，Python） | File@1 / Any@5 / Func@10 | 23.9% / 52.2% / 13.0% | **59.5% / 84.1% / 55.9%** | File@1 **+35.6pp**，Func@10 **4.3×** |
| **SWE-PolyBench**（500 题，Py/Go/Java/TS） | File@1 / Any@5 / Recall@5 | — | **43.9% / 75.2% / 64.9%** | 远超原生 CBM-FTS（12.0% / 30.9%）**3.6×** |
| **Multi-SWE-bench 派生定位**（450 题，9 语言） | File@1 / Any@5 / Recall@10 | 24.2% / 47.7% / 61.6% | **42.1% / 71.0% / 67.3%** | File@1 **+17.9pp**（Go Any@5 达 **92.0%**） |
| **SWE-bench Multilingual**（300 题，9 语言） | File@1 / Any@5 / Recall@5 | — | **48.8% / 76.6% / 67.1%** | 跨 Rust/C/C++/Java/PHP/Ruby 稳健泛化 |
| **RepoQA**（600 题，60 真实仓 6 语言） | Needle R@1 / R@5 / R@10 | 37.5% / — / 77.7% | **58.3% / 85.2% / 91.5%** | R@1 **+20.8pp**，R@10 突破 **91.5%** |
| **MulLocBench**（1,663 题，全类型真实 Issue） | Code Issue Any@5 / 全集 Any@5 | — | **69.4%** / 56.1% | v3.0 现已新增意图门控 Manifest/Config/Doc 支持与双模型语义对齐 |

---

## 本地开发、测试与跑榜指南

- **给另一台机器或本地接手 Agent 的环境与排坑清单**：请直接阅读 [`REMOTE-DEV.md`](./REMOTE-DEV.md)
- **7 大公开基准完整双模型档（`--mode full --require-models`）与消融档一键复测命令**：请直接阅读 [`evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md`](./evidence/HANDOFF-v3.0-LOCAL-TEST-BENCH.md)

```bash
npm run lint   # 语法、离线依赖白名单、版本号同步与宿主解耦契约检查
npm test       # 运行全量 Vitest 单元与契约测试
```

---

## 技术渊源与开源致谢

- **底层引擎与推理底座**：[DeusData/codebase-memory-mcp](https://github.com/DeusData/codebase-memory-mcp)（MIT，多语言 Tree-sitter AST 与持久化图谱）、[MinishLab Model2Vec / Potion](https://github.com/MinishLab/model2vec)（MIT，极速多语言静态蒸馏向量）、[Jina Reranker v2 Multilingual](https://huggingface.co/jinaai/jina-reranker-v2-base-multilingual)（跨语言交叉注意力精排）、[Transformers.js & ONNX Runtime](https://github.com/huggingface/transformers.js)（Apache-2.0 / MIT，本地跨平台量化推理）、[BurntSushi/ripgrep](https://github.com/BurntSushi/ripgrep)。
- **学术与开源算法融合**：**BLUiR**（Saha et al., ASE 2013 结构化四域检索）、**BLIZZARD**（Rahman & Roy, ESEC/FSE 2018 堆栈/噪音自适应重加权）、**BM25+**（Lv & Zhai, CIKM 2011 长文件下界补偿）、**RM3 伪相关反馈**、**Cormack RRF**（SIGIR 2009 无参倒数秩融合）、**Locus / AmaLgam**（Git 演化共变耦合边）、**[Aider RepoMap](https://github.com/Aider-AI/aider)**（动态焦点 PPR 地图）与 **[Agentless](https://github.com/OpenAutoCoder/Agentless)**（层次化 AST 骨架收敛）。
- **公开评测集致谢**：感谢 SWE-bench、LocAgent / LocBench、SWE-PolyBench、Multi-SWE-bench、MulLocBench、RepoQA、Agent Retrieval Bench (ARB) 与 SERBench 团队开源的高质量评测基准。
- 本项目孵化自 **[DoneGate](https://github.com/Zegel-None/DoneGate)**，基于 **[MIT License](./LICENSE)** 开源发布。
