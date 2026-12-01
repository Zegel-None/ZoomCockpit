# ZoomCockpit 产品与架构设计（活文档）

> **文档状态**：活文档（持续迭代，未明确指令开工前不修改业务代码）  
> **最后更新**：2026-12-01  
> **文档定位**：沉淀 ZoomCockpit 的产品定义、能力优先级、行业竞品与权威基准调研结论、技术架构定案及跨宿主护栏审计结果。后续每次讨论产生新共识或推翻旧假设，均直接修订本文档。

---

## 一、产品核心定位与边界

### 1. 一句话定位
**ZoomCockpit 是面向本地编码 Agent 的跨宿主通用代码结构驾驶舱（通过标准 MCP + `SKILL.md` 接入）。**

它的目标不是替代宿主原生工具（`rg`、`read_file`、`bash`、`apply_patch`），也不是替代宿主 Harness 自身的上下文压缩机制；而是在原生文本读取方式之外，给 Agent 提供一套**更懂代码结构、可自由变焦、改前知波及、改后可审计、省上下文且在无独显本地机器上轻快稳定**的能力层——让不同底子的主流 Harness 装上它之后，在这个领域里都能把能力拉齐并整体拔高一截。

### 2. 五条不可妥协的产品原则
1. **使用者是 Agent，不是人类**：人类自然语言习惯（如中搜英/英搜中）由宿主大模型和 `SKILL.md` 引导解决，工具本身不背负跨人类语言模型的包袱；真正追求的是**多编程语言通用性**（Python / TypeScript / JavaScript / Go / Rust / Java / C / C++ 等）。
2. **不限制 Agent 的自主探索节奏**：不规定“调用一次就必须搞定”、不强迫固定调用顺序、不禁止使用原生 `rg` / `read_file`。简单任务少调，复杂任务多轮反复缩放与验证，需要几次就几次。
3. **精度大于节约，节约来自去噪而非砍关键信息**：绝不为了压缩率把关键逻辑裁丢导致返工；省 Token 的正道是事前骨架缩圈、精准切片、减少整文件盲读与无效噪音。
4. **纯本地、离线、零重模型、核显小主机可用**：彻底卸下 v3.0 引入的本地重型神经网络包袱（Cross-Encoder 重排、多语静态词向量、ONNX 运行时强制依赖），回归确定性、极轻量的本地静态图谱与词法引擎，零外部 API 依赖。
5. **不拍脑袋编魔法数字**：预算、深度、返回条数等运行参数由调用方按需控制或通过目标硬件实测标定，不在产品设计里硬写死未经实测的阈值与比例。

### 3. 历史教训备忘（来自 v3.1 实测）
- v3.0-hybrid 的双 ONNX（静态多语向量 + Cross-Encoder 重排）在配对实测中，仅在 SWE-bench Lite `@5` 上带来唯一一项统计显著收益（`+5.1pp`），`@1` 反而下降，Multi-SWE 全指标略负，却在 28 核 NVMe 机器上带来 **3.4×–18.8×** 延迟暴涨（单次 `locate` 中位 15.8s–21.1s），在目标核显机上不可用。
- 仅靠文件级单点 `locate` 榜无法代表产品力：此前 8 个榜全部只测 `locate`，对 `brief`、`zoom --skeleton`、`impact`、Token 消耗与弱机时延覆盖率均为零。

---

## 二、能力优先级与四大核心模块设计

严格按既定产品优先级排序：**① 改前防炸与精准跑测 > ② 长对话压缩续接与事前省 Token > ③ 核显机极速稳定零折腾 > ④ 多语言与 Monorepo / 多文件协同定位**。

### 1. 第一优先级：改前防炸、改后审计与精准跑测（`impact`）
> **核心护城河**：原生文本工具做不到、单跳 LSP 做不全、五大厂原生 Harness 均未做成零配置跨语言开箱能力。

- **多跳双向影响面（Blast Radius）**：
  - 支持以文件、符号或当前工作区 `git diff` 为入口。
  - 采用**文件级 + 符号/方法级双粒度静态依赖图**（借鉴 `HyRTS` / `PKRTS`）：优先沿符号调用边、继承/实现边精准剪枝降噪；在动态语言解析不确定时自动回退到文件级导入边保底安全。
  - 融合三路信号：**静态调用/导入/继承闭包**（主干）+ **Git 历史演化共变边**（捕捉事件总线、反射、配置等隐性耦合，借鉴 `PTS` / `RIPPLE` Seed-to-Scope）+ **测试路径与测试框架映射**。
- **改后结构残留审计（Diff Audit Mode）**：
  - 借鉴 `RefactorBench` / `SWE Refactor Bench` 的结构审计思路：针对当前 `git diff` 中修改签名、改名或删改导出的符号，扫描全仓图谱排查遗漏未改的上游调用点或悬空引用。
- **精准测试闭包与可执行指向（Targeted Test Selection）**：
  - 沿依赖与测试覆盖关联边产出按相关性排序的最小测试集合与建议验证目标，解决“不测易回归、全测太慢太烧 Token”的两难。
- **分层输出给宿主做意图过滤**：
  - ZoomCockpit 承担 `RIPPLE` 范式的确定性第一阶段（Seed-to-Scope），通过紧凑边类型标签（如 `[call]`、`[import]`、`[inherit]`、`[cochange]`、`[test]`）把证据分层交给宿主大模型做第二阶段意图判断。

### 2. 第二优先级：长对话压缩续接与事前渐进省 Token（`brief` + `zoom` + 客观工作区焦点）
> 大厂 Harness 普遍在做“爆上下文后的事后压缩”；ZoomCockpit 补齐“读取前的事前控噪”与“压缩后的结构化续接”。

- **动态全局与焦点地图（`brief` / `brief --focus`）**：
  - 借鉴 ARB `BCY@8k` 零向量榜首 **`Aider RepoMap`** 范式：纯 Tree-sitter 跨文件引用图 + 焦点 Personalized PageRank（PPR）排序 + 按调用方预算二分打包，动态呈现全局承重骨架与当前焦点邻域签名。
  - **压缩后无状态续接（锚定磁盘客观真值）**：以工作区真实 `git status` / `git diff` 与近期变更文件作为天然焦点锚点，不依赖脆弱的进程内聊天历史记忆；宿主完成上下文压缩或切新窗口后，Agent 随时可拉取围绕当前改动的焦点结构图与未验证影响面，迅速重建空间感。
- **自由变焦阅读（`zoom`）**：
  - **骨架模式（`--skeleton`）**：基于 Tree-sitter AST 保留导入导出、类/接口/函数签名、关键结构与精确行号范围，剥离实现体，帮助 Agent 先看结构再决定是否展开。
  - **源码切片模式（`--source`）**：按符号或行号区间精准读取局部实现，附带文件当前校验指纹（防基于过期内容编辑）。
- **无害避重与响应投影**：
  - 返回体默认采用紧凑、高信息密度的投影格式（避免臃肿深层 JSON，响应 `ProMCP` 对返回体膨胀的警示）。
  - 避重机制严格遵守“永不阻断显式读取”原则（详见第五节护栏审计结论）。

### 3. 第三优先级：本地核显机极速稳定与零折腾底座（Runtime & Static Graph Layer）
> 体验底线：跨编程语言开箱即用、低资源占用、增量更新极快、绝不静默降级。

- **Tree-sitter 跨语言统一底座 + 声明式模块/重导出解析层**：
  - 不把编译器级 `SCIP` 或逐语言重型 `LSP` 作为默认前提，保持跨语言零配置、低内存与语法容错能力。
  - 专门补强跨文件模块解析层（解决 v3.1 PolyBench 上 TS/JS 远弱于 Python 的断边短板）：重点打穿 JS/TS Monorepo（`package.json` workspaces/exports、`tsconfig.json` `baseUrl`/`paths`、barrel `export * from` 重导出穿透），并覆盖 Python 相对导入/`__init__.py` 重导出、Go/Rust/Java 包路径映射。
- **文件级增量重索引**：
  - 借鉴工业级索引工程实践：按文件哈希/mtime 只重解析脏文件及其邻接边，避免 Agent 高频改代码时触发全仓重建卡顿。
- **零静默降级铁律与沙箱兼容缓存**：
  - 遇超大仓超时或图谱不可用时平滑回退到高速文本搜索（`rg` 兜底），并在返回元信息里显式标注 `degraded` 状态与原因，绝不静默假装正常。
  - 缓存路径与 SQLite 锁策略适配多进程、Windows 与严格沙箱环境（详见第五节）。

### 4. 第四优先级：多语言 & Monorepo / 多文件协同定位（`locate`）
> 不拿小模型硬仿 `SweRank` 卷单文件 Python 静态榜，而是充当 `LocAgent` / `CoSIL` / `RepoGraph` 路线的高速确定性多关系图底座，把推理收敛交还给宿主大模型。

- **多关系统一图 + 非代码工程文件纳入**：统一表达目录/包归属、导入/重导出、符号调用、继承实现、Git 历史共变，并纳入构建脚本、依赖清单、配置文件等非代码工程资产（覆盖 `MULocBench` 场景）。
- **锚点 + 协同改动簇成组召回**：从单文件孤立打分升级为“强命中锚点 + 强耦合协作者成组呈现”，正面攻克多文件任务漏改配套文件的短板（如 LCA 多文件子集）。
- **多线索入口 + 低置信度诚实退让**：支持任务描述、报错堆栈、git 变更与双向符号/文件锚点；信号弱时不硬凑垃圾候选，直接返回低置信提示，让宿主 Agent 切回原生 `rg` 或目录探索。

---

## 三、全维度权威 Benchmark 地图与 Top-3 路线借鉴

不再局限于离线检索算法榜，按**算法能力、端到端工程修改、压缩记忆效率、MCP 协议效能、系统工程压测**五类权威基准对标：

| 对应产品方向 | 权威 Benchmark / 压测集 | 榜单 Top-3 主流技术路线 | ZoomCockpit 的取舍 |
|---|---|---|---|
| **① 改前防炸 & 精准跑测** | Defects4J & 真实提交 RTS、SWE-bench/PolyBench `F2P/P2P`、Apache CIA（ICSE 2026 `RIPPLE`）、ARB `code2test`、**RefactorBench**、**SWE Refactor Bench**、**FeatureBench**、**SWE-Evo**、**CodeReviewBench**、**SWT-bench** | 1. 文件+方法双粒度静态图 RTS（`STARTS`/`HyRTS`/`PKRTS`）<br>2. 动态追踪 / Git 历史演化预测（`Ekstazi`/Meta `PTS`）<br>3. 两阶段“耦合扩散 + 意图过滤”与结构迁移审计（`RIPPLE`/Graph-Backed TIA/`CodeReviewBench` 双循环） | 舍弃运行时插桩与内置 LLM；取 **双粒度静态图 + Git 共变 + 测试映射 + Diff 残留审计**，把第二阶段意图过滤交还宿主大模型 |
| **② 压缩续接 & 事前省 Token & MCP 效能** | **ARB (`BCY@8k`)**、**ContextBench**、**SWE-Effi**、**SERBench**、**JetBrains Observation Masking**、**Factory.ai Probe Compaction**、**LongMemEval-V2**、**MemoryAgentBench**、**MCP-Bench**、**LiveMCPBench**、**ProMCP / MCPGauge** | 1. 零模型图排序二分打包（`Aider RepoMap`）+ 轻量观察遮罩<br>2. 功能探针式结构状态 + 外部环境记忆（Factory.ai / `AgentRunbook-C`）<br>3. 极简 MCP Schema + 响应投影信封 + 复合输入（`ProMCP` / Anthropic 最佳实践） | 舍弃 0.6B 本地神经略读器（`SWE-Pruner`）；取 **`RepoMap` 焦点打包 + AST 骨架切片 + 基于磁盘客观 diff 的焦点续接 + 极简 MCP Schema 与紧凑投影输出** |
| **③ 核显机性能 & 跨语言图谱基建** | **Zoekt / ripgrep / oxc / SCIP** 工业大仓压测语料（Linux / Chromium / VS Code / Spring Boot 等）、**SWARM-CG**、**PyCG**、**Jelly**、**SWE-PolyBench（分语言）**、**Terminal-Bench** | 1. 零索引并发扫描（`ripgrep`）<br>2. 编译器级索引（`SCIP`/LSP）或单语言深度分析（`Jelly`/`PyCG`）<br>3. Tree-sitter 增量解析 + 作用域/模块绑定规则（`Stack Graphs` / `Kiro` 思路） | 以 **Tree-sitter 增量解析 + 模块/重导出解析层**为主力，`ripgrep` 做显式降级兜底；不强制依赖编译器/LSP |
| **④ 多语言 & Monorepo / 多文件定位** | **SWE-bench Pro**、**Multi-SWE-bench**、**SWE-bench Multilingual**、**SWE-PolyBench**、**Loc-Bench**、**MULocBench**、**LCA**（SWE-Lite 仅作参照系） | 1. 多关系图引导交互探索（`LocAgent`/`OrcaLoca`/`CoSIL`/`RepoGraph`）<br>2. 专用大代码向量 + 大模型列表重排（`SweRank`/`Qwen3-Embedding-8B`+`CodeRankLLM`）<br>3. 词法+AST 轻量分层（`Agentless`/`CodeGrep`） | 放弃核显机跑不动的大型向量/重排路线；把 **路线 1 的多关系图与协作者成组召回底座**交给强宿主大模型多轮使用 |

### 3.1 全景权威榜单库（7 大类 60+ 论文/GitHub/社区/竞赛主流基准）

| 类别 | 收录权威榜单 / 评测集（学术顶会、GitHub 主流、社区排行榜与工程压测） | 主要考察维度 |
|---|---|---|
| **A. 端到端真实仓库修复与工程演化（12 个）** | `SWE-bench`（Verified / Lite / Full）、`SWE-bench Pro`（Scale AI）、`SWE-bench Multilingual`、`Multi-SWE-bench`（7 语言）、`SWE-PolyBench`（Amazon Science，4 语言+节点召回）、`SWE-bench-Live` / `SWE-rebench`（防污染实时拉取）、`SWE-bench Multimodal`、`SWE-Evo`、`FeatureBench` / `FeatureLoop`、`Commit0`、`DevBench`、`Aider Polyglot` | 多文件修 Bug、新特性演进、跨语言编辑、长周期防回归与端到端闭环 |
| **B. 改前影响面、重构迁移、精准测选与代码审查（11 个，对应优先级 ①）** | `Apache CIA`（ICSE `RIPPLE` 基准）、`Defects4J`、`BugsInPy`、`RefactorBench`、`SWE Refactor Bench`（整仓技术栈迁移审计）、`SWT-bench`、`TestGenEval`、`CodeReviewBench`、`ARB code2test`、`SWE-bench / PolyBench F2P/P2P` 测试映射集、`PR-Bench` | 变更影响扩散（CIA）、回归测试选择（RTS）、重构完整性审计与缺陷防漏 |
| **C. 上下文效率、压缩续接与 Agent 记忆（11 个，对应优先级 ②）** | `ContextBench`（金标准上下文 Precision/Recall/F1）、`SWE-ContextBench`（跨任务上下文复用）、`SWE-Effi`（Token/时间/成功率综合效费比）、`SERBench`、`ARB BCY@8k`、`LongCodeBench`、`RepoQA`、`LongBench-v2` / `RULER` / `MRCR`、`LongMemEval(-V2)`、`MemoryAgentBench`、`Factory.ai Probe Compaction` & `JetBrains Observation Masking` | 上下文信噪比、Token 滚雪球抑制、压缩后结构信息保留与跨轮记忆续接 |
| **D. 代码定位、多文件协同与代码检索（12 个，对应优先级 ④）** | `Loc-Bench`（Bug/Feature/安全/性能四类）、`LOCA-bench`（可控上下文增长）、`MULocBench`（含配置/文档/评论/提交等非代码文件）、`VLocBench`（Cisco 安全漏洞终端定位）、`Long Code Arena (LCA)`（JetBrains 6 子任务）、`CoIR`（10 集代码检索）、`CodeRAG-Bench`、`CodeSearchNet`、`AdvTest` / `CosQA`、`RepoBench`、`CrossCodeEval`、`RepoEval` | 文件/类/函数多粒度定位、多文件协同修改、非代码资产召回与跨文件检索 |
| **E. 静态调用图、类型推导与跨语言程序分析（8 个，对应优先级 ③ 精度）** | `SWARM-CG` / `SWARM-JS`、`TraceEval`（动态追踪实测真值调用图）、`PyCG` / `HeaderGen` / `Jarvis`（Python 调用图）、`Jelly` / `TAJS`（JS 调用图）、`TypeEvalPy`、`Doop` / `Tai-e` / `Judge`（DaCapo Java 指针与调用图）、`Stack Graphs` / `SCIP` 符号解析测试集、`Tree-sitter` 多语言容错语料 | 动态语言与跨文件调用边准确率/召回率、作用域绑定与语法容错能力 |
| **F. MCP 协议效能、工具调度与终端执行（8 个，对应宿主接入层）** | `LiveMCPBench`（70 Server / 527 Tool 工具海洋）、`MCPMark Verified`（BenchLM 真实多服务压测）、`MCP-Universe`、`MCP-Bench`、`MCPWorld`、`ProMCP` / `MCPGauge`、`Terminal-Bench`（1.0/2.1/4.0）、`BFCL`（Berkeley Function Calling Leaderboard） | 海量工具发现率、Schema 污染控制、工具组合可靠性、传输延迟与终端执行 |
| **G. 本地弱机性能、索引速度与工程压测（5 个，对应优先级 ③ 速度）** | `ripgrep` / `ugrep` / `Zoekt` 工业巨仓基准语料（Linux Kernel / Chromium / VS Code / Spring Boot / Kubernetes）、`oxc` / `Biome` / `Tree-sitter` 解析与增量更新基准、`SQLite` 多进程并发 WAL 压测基准、`RACE-bench`（中间推理步数与开销） | 核显/弱机冷热建库耗时、内存上限、并发锁抗压与增量更新延迟 |

### 3.2 对标各榜 Top 方案的逐项落后差距审计

对照上述 7 大类榜单排名靠前的技术方案，把 ZoomCockpit 当前设计真实存在的落后项分为两类：

#### 一、真落后且**零重模型就能补齐的 6 项架构短板**（后续应纳入设计升级）
1. **缺“构建系统与包目标依赖图”及“核心枢纽爆破升级提醒”**（落后于 Factory / Bazel / 工业级 Graph-Backed TIA）：目前 `impact` 仅规划了源码导入边 + Git 共变边，未把 `package.json` workspaces、`Cargo.toml`、`go.mod`、`pom.xml`/`build.gradle`、`pyproject.toml`、`BUILD.bazel`、CI workflow 中的包间依赖与测试归属直接纳入图谱；同时缺少“当改动命中高扇出核心/安全基础设施时，显式提示升级到更大范围集成测试”的防虚假安全感（False Confidence）机制。
2. **缺“仓库级非参数演进记忆（Git Commit Message / 历史缺陷→文件索引）”**（落后于 Memory-Augmented `LocAgent`、`SWE-ContextBench`、`MULocBench` Top 方案）：目前只利用了 Git 历史“文件共变关系”，尚未把近期 git log 提交说明建立轻量本地 FTS/BM25 倒排索引。对于自然语言描述与代码命名脱节或涉及配置文件/文档的缺陷，这是一项近乎零开销却能显著缩小与大向量模型语义差距的高性价比能力。
3. **缺“文件内局部类型/作用域解析与类层次（CHA）收窄”**（落后于 `PyCG` / `Jelly` / `Stack Graphs` 在 `SWARM-CG`、`TraceEval` 上的表现）：纯 Tree-sitter 语法级调用边在 Python/JS/TS 遇到 `self.run()`、`obj.save()`、同名方法、继承重写时存在大量同名误连（假阳性扇出）或断边。不依赖重型编译器，仅增加文件内局部绑定（变量构造赋值、参数类型注解、`this`/`self` 解析与类继承链收窄）即可大幅拉高调用图与 `impact` 信噪比。
4. **缺“跨层契约字面量边（配置/路由/环境变量/事件名/表名）”**（落后于 `MULocBench`、`VLocBench`、`SWE Refactor Bench` 前沿要求）：当前图谱只建代码 AST 的 import/call/inherit 边，对 `process.env.X`、YAML/JSON/TOML 配置 key、HTTP 路由字符串、事件总线 topic、SQL 表名等非代码与隐性耦合仍是盲区，而轻量的确定性字面量契约索引即可补上。
5. **缺“超大符号内部按查询意图做 AST 块级精准切片”**（落后于 `SWE-Pruner` / `SWE-Pruner Pro` 与 `ContextBench` 精确率洞察）：当前 `zoom --source` 粒度停留在“按符号抽完整函数体”，但面对数百行的巨型函数或大配置块，直接吐整函数仍会制造上下文膨胀；增加围绕命中行/调用点的 AST 最小外包块 + 局部变量声明切片，可在零神经网络前提下逼近神经略读器的控噪效果。
6. **缺“可选本地共享 Daemon / Streamable HTTP 传输模式”**（落后于 `LiveMCPBench` / `MCPMark` 高并发趋势）：当前仅规划每宿主/每代理独立拉起 stdio 进程，在 Antigravity `/swarm` 或 Codex 多子代理并发场景下，多个 stdio 进程重复加载图谱不仅翻倍吃核显机内存，还徒增 SQLite 锁争抢；增加可选本地共享 Daemon / Streamable HTTP 复用单份内存图谱能从根源化解多代理并发开销。

#### 二、有意取舍的 3 项客观天花板（受“零重模型、核显机、跨语言零配置”定位约束，不盲目跟风）
1. **单轮纯自然语言语义检索榜（`CoIR`、`CodeRAG-Bench`、`SweRank`）**：榜单 Top 是 `SFR-Embedding-Code-2B_R`、`voyage-code-2`、`SweRankEmbed-7B` + `SweRankLLM` 列表重排。ZoomCockpit 明确放弃重型本地向量/重排模型（v3.1 已实测验证核显机不可用），接受单轮静态语义榜天然落后，改用“词法 + 多关系图 + Commit 历史索引 + 交还宿主旗舰大模型多轮探索”在端到端任务上扳回性价比。
2. **运行时动态追踪与全程序编译器指针分析（`TraceEval`、`Ekstazi`、`Doop`/`Tai-e`、`SCIP`）**：动态插桩和完整编译器前端在反射/元编程/复杂多态上的完备度必然高于零配置 Tree-sitter；我们以“轻量局部类型/作用域解析 + 双粒度图 + Git 共变”逼近工程甜蜜点，不强制用户配置整套语言编译环境。
3. **侵入模型内部表征或常驻神经略读器/奖励模型（`SWE-Pruner` 0.6B、`SWE-Pruner Pro` 内部头、`HiLoRM`）**：作为跨四家通用外部 MCP 工具，既无法读取闭源宿主模型隐藏层，也不应在核显机上常驻神经推理进程，改以确定性 AST 骨架、块级切片与头尾锚定输出逼近其省 Token 收益。

### 3.3 GitHub 同赛道开源竞品盘点与路线反思（不盲目造轮子）

经 2026 年最新全网与 GitHub 检索，**“本地 Tree-sitter + SQLite 代码图 + Blast Radius + 省 Token MCP”赛道已爆发多个 29K–46K+ Stars 的头部开源项目**，部分在单点底座或 Hooks 集成上已明显领先于从零自研的原型：

| 项目（GitHub） | 社区体量 / 技术栈 / 许可 | 已明显做得比我们原型更强的地方 | 依然存在的软肋 / 差异化空间 |
|---|---|---|---|
| **`DeusData/codebase-memory-mcp`** | **46K+ stars** · 纯 C 单静态二进制 · 开源 | 极速 C 引擎内置 158 语言 Tree-sitter + 可选 LSP 混合解析 + SQLite 属性图 + 原生共享 Daemon；Linux Kernel 级大仓几分钟建库、亚毫秒图查询；覆盖 HTTP 路由、文档/配置、Blast Radius 与变更感知测选 | 暴露 14–17 个 MCP 工具（工具面偏重）；动态语言去歧义与切分支增量同步有社区修补 fork；未针对 DSH/Codex/Claude/Antigravity 做协议级深水区适配（如 8 关键字 schema、头尾锚定、`structuredContent` 分叉防坑），缺 `RepoMap` 压缩续接地图 |
| **`GitNexus`** | **45K+ stars** · TypeScript · **PolyForm Noncommercial 1.0.0（禁免费商用！）** | `npx gitnexus setup` 自动检测并配置 Claude Code、Codex、Antigravity，原生挂载 `PreToolUse`/`PostToolUse` Hooks 自动注入图谱上下文与检测 git checkout 过期索引 | **非商业许可（企业内部商用受限）**；本地 DB 写锁竞争导致 Hook 静默跳过；Node 20–24 运行时偏重且可选 embedding 在离线内网易受阻 |
| **`tirth8205/code-review-graph`** | **33K+ stars** · 纯 Python · **MIT 开源** | 直击优先级 ①：Tree-sitter + SQLite + git diff Blast Radius、风险打分、受影响调用方与测试缺口分析、GitHub Actions PR 评论、一键配置多宿主 | 纯 Python 编写，大 Monorepo 冷启偏慢；暴露约 **30 个细粒度 MCP 工具**（在 DSH 默认 `'eager'` 下 Schema 税高、模型选择负担重）；偏向 PR 审查视角而非全流程压缩续接驾驶舱 |
| **`oraios/serena`** | **29K+ stars** · LSP 代理 · 开源 | 40+ 语言真 LSP 语义精度（泛型、多态、跨文件安全重命名远超纯 AST） | 无全局可遍历调用/导入图，无 `git diff` 影响面与测选；强依赖重型外部 Language Server |
| **`jgravelle/jcodemunch-mcp`** | ~2.6K+ stars · AST 字节偏移 · **非商用免费/商用收费** | 81 语言符号级精确抽体 + `find_importers` / `get_blast_radius` / Git 决策历史挖掘 + 分级工具面（`core`/`standard`/`full`）+ Claude Hook | **商用需付费授权**；切分支同步需维护 |
| **`probelabs/probe`** | 开源 · Rust 原生极速 | **零索引、零向量**：`ripgrep` 速度 + Tree-sitter 完整函数/类 AST 块提取 + BM25 排序 | 专注无状态代码检索，无持久化跨文件调用图与多跳 `impact` |
| **其他垂直新锐** | `sdsrss/code-graph-mcp`（路由追踪）、`ThinkyMiner/codeTree`（git churn 共变+影响面）、`Mibayy/token-savior`（命令日志压缩）、`vk0dev/code-impact-mcp`（改前门禁）、`sunerpy/codegraph-rust`、`cavenine/ctxpp`（Go） | 在特定语言/场景已有成熟实现可借鉴 | 普遍缺乏“极简 4 工具面 + 四家 Harness 源码级协议适配 + 压缩后客观 diff 续接 + 商用自由 MIT”四合一闭环 |

> **关键战略决策岔路口**：
> - **方案 A（直接用现成）**：个人/非商用直接用 `GitNexus`（或弱机备选 `codebase-memory-mcp`），零研发成本即可覆盖 75%–85% 目标能力。
> - **方案 B（极轻量补位外挂 / 封装）**：先用现成开源主力跑 1–2 周真实项目；若真切感受到剩余 15%–25% 痛点（AST 骨架 `zoom --skeleton`、压缩后 `git diff` 焦点 `RepoMap`、真精准测选、DSH 极简适配），再只做 2–3 个工具的极轻量伴生 MCP，绝不从零重写整套图引擎。
> - **方案 C（坚持纯自研轻量 MIT 核心）**：仅在明确需要“100% 自主可控 MIT 商用 + 深度整合构建目标图/局部类型解析/契约边”时选择。

#### 3.3.1 `GitNexus`（v1.6.12）源码级一手核验结论（非商用场景专项评估）

已将 `abhigyanpatwari/GitNexus` v1.6.12 完整拉取至 `.zc-harness-refs/gitnexus/` 逐文件核验，对照 ZoomCockpit 设计与四家目标宿主给出诚实判断：

1. **已显著强于我们原型的部分（直接覆盖约 75%–85% 核心价值，尤其优先级 ①）**：
   - **优先级 ① 改前影响面与跨层契约远超原型**：内置 `impact`（深度分组 `d=1`/`d=2`、置信度、`summaryOnly`、`limit`/`offset` 分页、`maxTokens` 预算截断、过期诊断）、`detect_changes`（直接把 `git diff` 映射到受影响执行流与风险）、`route_map` / `tool_map` / `shape_check` / `api_impact`（前后端路由与 API 返回字段契约检查）、`trace`（最短调用路径）、`rename`（语义 dry-run + `plan_token`）、可选 `--pdg` 语句级数据/控制流依赖与污点分析，以及完整的类型解析系统。
   - **MCP 关键最佳实践已落地**：`src/mcp/tools.ts:45-50` 完整标注了四件套 `READ_ONLY_TOOL_ANNOTATIONS`（天然解锁 Codex 并行+免弹窗审批与 Claude 并行）；同时支持 stdio 与 `http-transport.ts`；本地向量依赖（`@huggingface/transformers` + `onnxruntime-node`）拆在 `package.json:138` 的 `gitnexusEmbeddingStack` 中，核心 Tree-sitter + LadybugDB + BM25 无需 GPU/ONNX 即可跑。
   - **三家宿主开箱即用**：`npx gitnexus setup`（`src/cli/setup.ts`）已自动安装 Claude Code、Codex 与 Antigravity 的 MCP、Skills 与 Hooks。
2. **与我们设计不符或存在真实短板的 4 处差距（剩余 15%–25%）**：
   - **零 DeepSeek Harness (`dsh`) 适配 + 协议细节硬伤**：源码中完全无 DSH 集成；暴露 **19–20 个 MCP 工具**（`src/mcp/tools.ts` 达 1,200+ 行、约 78KB 描述），在 DSH 默认 `'eager'` 模式下前置 Schema 税极重，且 `inputSchema` 使用 `minimum`/`maximum`/`minLength`/`minItems` 及数组类型（超出 DSH 8 关键字 PTC 子集）；`src/mcp/server.ts:217-229` **未设置 MCP `server.instructions`**（Claude `Explore` 子代理与 Antigravity 懒加载 `instructions.md` 拿不到前置路由引导）；Antigravity setup（`setup.ts:845,997`）仍写 `~/.gemini/antigravity/mcp_config.json` 与 `AfterTool` Hook，与最新官方路径略有漂移。
   - **缺失优先级 ② 的核心省 Token / 压缩续接能力**：其 `read_file` 与 `grep` 只是普通行读和正则搜索（与宿主原生直接重叠），**没有多文件 AST 骨架（`zoom --skeleton`）**、没有超大函数内部 AST 块级切片，也**没有锚定 `git diff` 的 `Aider RepoMap` 风格 PPR 预算拓扑图（`brief --focus`）**。
   - **精准测选偏弱 + 缺 Git 演化记忆**：`impact` 默认 `includeTests: false`（`tools.ts:553,670`），开启后也仅沿静态符号边遍历，缺少专门的 `F2P` 精准测选与构建目标依赖图；源码中**零 Git 共变（co-change）边与 Commit Message 历史 FTS 索引**。
   - **核显/弱机底座偏重与工程摩擦**：强制 Node `^22.18.0 || >=24.11.0`（`package.json:180`），依赖原生 `@ladybugdb/core` 图库 + 12 个原生 Tree-sitter 绑定 + `@scarf/scarf` 安装遥测（`package.json:94`）；低内存/ARM64 环境偶发 LadybugDB mmap 虚拟内存问题，多代理并发写时 `.lbug` 写锁冲突会导致 Hook 静默跳过。
3. **非商用结论**：**不建议现在从零重造整套图引擎**——直接先装 `GitNexus` 上真仓试用（若弱机遇到 Node/LadybugDB 内存或锁摩擦，优先换试纯 C 单二进制的 `DeusData/codebase-memory-mcp`）；只有在真实日常使用 1–2 周后明确卡在“AST 骨架 + 压缩续接 RepoMap + 真精准测选 + DSH 极简适配”这剩余 20% 痛点时，再做一个 2–3 工具的极轻量伴生 MCP 补位即可。

#### 3.3.2 “四条能力各挑最强开源项目缝合”的源码级可行性审计

已将候选 5 个代表性开源项目全部下载至 `.zc-harness-refs/` 完成源码级解耦与接口审计（仍冻结业务代码，未动手）：

| 目标能力 | 已下载源码仓 | 语言 / 开源协议 | 源码级可拆性 & 真实成色结论 |
|---|---|---|---|
| **③ 核显机极速底座（且意外覆盖 ①/④ 约 85%）** | `DeusData/codebase-memory-mcp` | **纯 C 单静态二进制 · MIT** | **最佳统一底盘（最大惊喜）**：内置 164 语言 Tree-sitter + Hybrid LSP + **开放式 SQLite 图库**（`store.c:365-433`：`nodes`/`edges`/`file_hashes`/`index_coverage`）+ 共享 Session Coordination Daemon + `pass_githistory.c`（Git 共变 `FILE_CHANGES_WITH`）+ `pass_tests.c`（`TESTS`/`TESTS_FILE`）+ `pass_importance.c`（Aider 风格符号重要度）+ `EnvVar`/`Route`/`CI`/`Docker`/`K8s`/`Terraform` 跨层边 + `detect_changes` + `get_file_outline` + `get_code_snippet` + 全套 `cli <tool> --format json`。**且已源码级踩准我们的 MCP 护栏**：四件套 `annotations`（`mcp.c:980-984`）、`server.instructions`（`mcp.c:1555`）、故意不发 `outputSchema` 规避 Codex `structuredContent` 陷阱（`mcp.c:970-976`）、输入 Schema 零 DSH 违规关键字、Antigravity 已适配最新 `.gemini/config/mcp_config.json`。 |
| **① 改前防炸 & 跨层契约（对比组 A）** | `abhigyanpatwari/GitNexus` | TypeScript · PolyForm Noncommercial | 强在 `shape_check`、`--pdg` 污点/控制流、`rename`（`plan_token`）；**但极难拆代码**：`local-backend.ts` 单文件 **11,579 行**，与 60+ 管线文件及 `@ladybugdb/core` Cypher 引擎深度强耦合，只能整包黑盒用，**不适合拆零件缝合**。 |
| **① Diff 审查 + DSH 安装器（对比组 B）** | `tirth8205/code-review-graph` | Python · **MIT** | 整体是 30 工具 Python 引擎（底座不如 CBM），但 `code_review_graph/dsh.py`（仅 **307 行**）极其干净独立——是 5 个项目里**唯一原生实现 DeepSeek Harness `~/.dsh/cordis.patch.yml` 无损 YAML patch（保留 `!!js` 标签）**的模块，可直接借鉴/复用。 |
| **② AST 多文件骨架 / 块级切片 / 零索引定位** | `probelabs/probe` | **Rust 单二进制 · Apache-2.0（Cargo 标 MIT）** | **最干净的零索引 AST 外挂**：原生 CLI `probe symbols <多文件> -o json`（多文件 AST 骨架）、`probe extract file:line` / `file#symbol` / `--diff -o outline-diff`（函数/块级精准切片）、`probe search --max-tokens -o outline|json`（ripgrep + BM25 + AST 块合并），单二进制随调随走、零索引、零常驻内存。 |
| **② 压缩续接 `brief --focus` RepoMap** | `Aider-AI/aider`（`aider/repomap.py`） | Python · **Apache-2.0** | 全文件仅 **867 行**，但直接照搬会拽进 `diskcache`/`grep_ast`/`pygments`/`networkx` 整套 Python 依赖；**正确拆法是只移植其核心 ~120 行算法（焦点个性化 PageRank + 二分 Token 预算打包）**，直接跑在 CBM 已建好的 SQLite `nodes`/`edges` 图上，彻底省掉第二遍 Tree-sitter 解析。 |

- **对标本地现有代码（`ZoomCockpit v3.0`）的冷酷复盘与纠偏**：
  - **撞车事实**：对照本仓库现有 `src/` 可知，本地 `ZoomCockpit v3.0` **本来就已经是「`codebase-memory-mcp` 纯 C 底座（`src/setup-cbm.mjs`、`src/core/cockpit-cbm.mjs` 只读直连 SQLite）+ Node.js 4 工具门面（`brief`/`locate`/`zoom`/`impact`）+ `repomap-lite.mjs` + `cbm-skeleton.mjs` + `impact-multihop.mjs` + `git-cochange.mjs`」**！因此，再提“CBM 单底座 + 极薄 4 工具胶水”本质上是在绕一圈回到已验证表现平庸的旧架构。
  - **本地 v3.0 实测很一般（`evidence/results-v3.1/`）的两层根因**：
    1. **外层胶水把 CBM 用坏了**：`src/core/cockpit-cbm.mjs:137-184` 为每个仓单开独立 `slotDir` 并强覆 `CBM_CACHE_DIR` 同步 `spawnSync` 建库，直接撞上新版 CBM “单账户单一规范 `CBM_CACHE_DIR`” 准入屏障且吃不到共享 Daemon；`impact-multihop.mjs:85` 仅查 `IMPORTS` 单边，未利用新版 CBM 自身已完善的 `detect_changes` / `trace_path` / `TESTS` / `FILE_CHANGES_WITH` / `Hybrid LSP`；同时 Node 侧重复造了一堆慢速词法/共变/双 ONNX 管线，把零模型 `locate` 拖到 **4.58s–6.27s**（双 ONNX 飙到 **15.8s–21.1s**）。
    2. **更本质的静态图天花板**：实测 PolyBench TS `@5=29.0%` / JS `@5=27.0%`、LCA 多文件 107 题 `@1=0.0%` / `@5=6.5%`、MULocBench `@5=25.5%`、SWE-Lite 输 embedding 7pp / 输 LLM agent 30pp——单靠“给 CBM 套 Node 壳子 + 缝合 Aider PPR/Probe”无法突破纯静态图在单轮定位上的客观天花板。
  - **三条真正不自欺欺人的出路**：
    1. **直接裸用原生开源单品（零自研壳子）**：非商用直接分别实测原生 **`GitNexus`**（深度类型解析、`shape_check`、`--pdg`）与原生 **`codebase-memory-mcp`**（纯 C 164 语言、共享 Daemon、原生 Hooks，不再包一层 Node 壳子）；
    2. **若真要二开/缝合，放弃“在外部包 Node 胶水”，改为直接切入内核差异**：例如直接在 `codebase-memory-mcp`（C/MIT）源码内按需补 DSH 安装/裁剪工具面，或走完全不同的“真 LSP 语义（`serena`）+ 无状态 `probe`”路线；
    3. **淘汰赛实测定生死**：拿本地 v3.0（零模型）与原生 `codebase-memory-mcp`、原生 `GitNexus` 在同一 TS 仓与 Python 仓上直接对比 `impact`（F2P 测选）与真实 Agent 端到端任务——若原生开源项目直接打平或碾压，果断让旧架构退役。

---

## 四、五大厂 Harness 现状对比与接入正负面影响分析

| 宿主 Harness | 原生现状特点 | 接入 ZoomCockpit 的正面影响 | 接入后的负面冲突与风险 |
|---|---|---|---|
| **DeepSeek Harness (`dsh`)** | Cordis 插件微内核、重视 Prefix Caching、自带事后 `tool-result-pruner`（留头留尾剪中间）与单跳 `dsh-tool-lsp`；MCP 默认 `'eager'`（可选 `'on-demand'`）、支持 `workflow-ptc` | 补齐零配置多语言图谱、多跳 `impact`/diff 审计/精准测选；把“事后剪中间段”前移为“事前骨架+精确切片” | 默认 `'eager'` 模式下有前置 Schema 税；与内置 `dsh-tool-lsp` 路由重叠；对 Prefix Caching 敏感；stdio 启动含临时 Probe 探测进程 |
| **Claude Code** | 原生 `Read`/`Bash`（macOS/Linux/WSL 默认不加载独立 `Grep`/`Glob`，改由 `Bash` 内置 `bfs`/`ugrep`）+ 可选外置 `LSP` 插件、自动压缩重读最近 5 个文件、`Explore` 子代理（不含 `CLAUDE.md`）；MCP 默认开启 `ToolSearch` 懒加载、实验性 `Code Mode` | 补齐原生缺失的跨文件多跳 `impact`/审计/测选；免去逐语言安装外部 LSP 二进制；降低 `Explore` 子代理暴力盲读整文件的隐性总 Token | 强原生肌肉记忆 + 旧模型（Opus 4.6 / Haiku 4.5 及更早）的 `Read-before-edit` 硬门槛易导致“调完 MCP 仍补调 `Read`”；若只在 `CLAUDE.md` 写路由，`Explore` 看不到 |
| **OpenAI Codex CLI** | 最极简原语（零 LSP、零 Tree-sitter、零代码图）、Shell + `apply_patch` + `new_context` 无摘要切窗 + 终端 OS 沙箱；支持 `tool_search`（英文 BM25 延迟加载 MCP）与 `code-mode` | **边际净收益最高**：几乎零重叠，一步补齐结构图、变焦、防炸、审计、测选与跨窗续接 | **CLI 模式经由 Shell 运行在终端 OS 沙箱内**（默认本地 stdio MCP 跑在宿主机，除非声明 `codex/sandbox-state`）；`new_context` 切窗无摘要易致状态失同步；Windows 文件锁脆弱 |
| **Google Antigravity** | 极简内置文件工具（当前已无 `view_file_outline`，原 `view_file` 亦已演进为 `read_file`；无内置 LSP/Tree-sitter）、`/codesearch` 仅为人机 TUI 面板；原生支持模块化 `SKILL.md`、MCP 默认懒加载、Hooks、Sidecars 与 `/swarm` 共享工作区多代理 | 零重叠补齐单/多文件 AST 骨架、跨文件调用图、多跳 `impact` 与 diff 审计；与 `SKILL.md` / Hooks / Plugins 契合度高 | `/swarm` 默认共享同一工作区引发多代理并发写索引锁竞争；CLI 模式受终端沙箱禁写 `~/.config` 等路径限制；远程云端工作区无法直连本地 MCP |
| **Amazon Kiro & Strands Harness** | **Kiro**：内置多语言 Tree-sitter（单文件 outline/AST 搜）+ 可选 LSP、云端跨端漫游；**Strands**：通用框架 + 输出卸载文件 + Lifecycle Hooks | 对 **Strands** 增益极高（补齐代码大脑并可挂进 Lifecycle Hooks）；对 **Kiro** 补齐零配置跨文件 `impact`/测选且不锁死 AWS 生态 | 与 **Kiro** 内置 Tree-sitter 双重解析浪费内存与 I/O；Kiro 切云端会话时本地 MCP 断联；需与 Strands 输出卸载机制避免多余往返 |
| **阿里 Qwen Code & Qoder** | **Qwen Code**：开源 CLI + 实验 LSP + 长上下文硬抗；**Qoder**：闭源平台 + Repo Wiki + 代码图 + RL 对齐模型 | 对开源 **Qwen Code** 增益极高（告别长上下文硬吞，轻量获得实时增量图谱、变焦与精准测选） | 在闭源 **Qoder** 上与 Repo Wiki 重叠且易撞 RL 专属工具惯性；开源 CLI 挂小参数本地模型时，对复杂工具参数容错率极低 |

---

## 五、护栏红队审计与修正后的最终架构护栏（防跨宿主反噬）

> 这一节记录对初版 5 条护栏的对抗性复盘：确认每一条不仅解决原有负面风险，更**不会在一个 Harness 里治病、到了另一个 Harness 里反而变成纯负面收益**。

### 护栏 1：把“服务端隐式扣留已读内容（`seen`）”修正为“显式读取永不扣留 + 客观工作区真值锚定”
- **初版漏洞与跨宿主反噬**：
  - 初版提出按 `session_id` 隔离 `seen` 并让 Agent 在压缩后传 `reset_seen`。
  - **为什么会反噬**：标准 MCP 协议并不跨宿主统一传递子代理/线程 ID；若把 `session_id` 做成工具参数让模型手传，小模型必传错且增加 Schema 税；更致命的是 DSH 的 `tool-result-pruner`、Claude Code 的自动压缩（大文件压缩后退化为仅留路径引用）、Codex 的 `new_context` 无摘要切窗对 MCP 服务端完全不可见，模型根本想不起来传 `reset_seen`，最终导致**宿主刚把旧代码剪掉、MCP 侧还扣着不给看**的纯负面死锁。
- **修正后的跨宿主无害方案**：
  1. **显式读取接口（`zoom`）永不因 `seen` 扣留内容**：只要 Agent 点名读某个文件/符号，说明此刻它上下文里就是需要，永远完整返回所请求内容并附带当前文件指纹；
  2. **探索/列表接口（`locate`/`brief`）避重采用无状态优先**：支持调用方显式传入 `exclude_files`（纯无状态、零猜测），默认不做会隐藏结果的激进服务端拦截；
  3. **压缩续接锚定磁盘客观真值而非进程内聊天记忆**：`brief --focus` 和工作台视图优先以工作区真实 `git status` / `git diff` / 近期磁盘改动为锚点——天然跨压缩、跨 `new_context`、跨子代理、跨重启且永远准确。

### 护栏 2：Schema 静态克制但拒绝“隐晦残缺”
- **初版风险**：一味追求极短 Schema，容易把参数语义压得过于隐晦，或者把多种不相关模式塞进同一个工具里，导致小参数本地模型（如 `Qwen Code` 接小模型）频频传错参、陷入重试死循环。
- **修正后的跨宿主无害方案**：
  - 工具定义、名称、JSON Schema **永久静态**（严守 DSH / Claude Code / Strands 的 Prefix Caching 铁律，绝不向系统前缀注入动态状态）；
  - 保持少量正交工具 + 极简扁平参数 + 清晰枚举说明（**克制而不隐晦**），同时照顾顶级模型的前缀缓存和小模型的零错误传参。

### 护栏 3：废除“按大厂品牌分叉多份 `SKILL.md`”，改为“统一按任务信号路由 + 可选工具面裁剪开关”
- **初版漏洞与跨宿主反噬**：
  - 初版提出针对 Claude Code / Kiro / Codex 写不同版本的 `SKILL.md`。
  - **为什么会反噬**：各家 Harness 迭代极快（如 Antigravity 工具集变动、Codex 随时可能加 LSP），按品牌硬编码分叉必定迅速过时；且在 Claude Code 里一刀切劝退 `zoom --skeleton`，会直接扼杀大文件探索与 Explore 子代理省 Token 的核心收益。
- **修正后的跨宿主无害方案**：
  1. **只维护一份「按任务信号与环境现实路由」的统一 `SKILL.md`**：不写死宿主品牌，只声明清晰原则——单点精确搜字面量用原生文本搜索、已知小文件直接读、已有强 LSP 的单点类型跳转直接用 LSP；面对陌生模块全景、大文件先骨后肉、跨文件多跳 `impact`、改后 diff 残留审计、精准跑测时调用 ZoomCockpit。
  2. **服务端提供可选工具集过滤开关（如 `--tools`）**：供集成方在强重叠宿主（如已有内置 Tree-sitter outline 的 Kiro）中按需关闭个别重叠工具，既消除工具选择噪音，又不增加提示词维护分裂。

### 护栏 4：废除“唠叨式静态盲区免责声明”，改为“紧凑边标签 + 真降级才报警”
- **初版漏洞与跨宿主反噬**：
  - 初版提出在 `impact` 输出里附带动态语言静态盲区提醒。
  - **为什么会反噬**：面对谨慎型强模型（尤其是 Claude Code 和 Codex 旗舰模型），每次返回都带一句“静态分析可能有盲区，请核查”会立刻触发模型的焦虑复查，导致每次 `impact` 后紧跟一连串冗余 `Grep` + `Read`，**直接把省下来的时间和 Token 全部双倍吐回去**。
- **修正后的跨宿主无害方案**：
  - 正常运行时**不说废话**，直接用极短结构化标签标明每条边的证据来源（`[call]`、`[import]`、`[inherit]`、`[cochange]`、`[test]`），模型自然知道哪条是硬调用、哪条是历史共变；
  - **只有真正发生故障或退化时**（如索引超时走 `rg_fallback`、文件未入库、解析出错），才显式输出紧凑的 `degraded` 状态码与受影响范围——做到“正常不添乱、异常不撒谎”。

### 护栏 5：沙箱可写缓存降级链 + 跨平台并发安全存储
- **初版漏洞与跨宿主反噬**：
  - 初版只提了 SQLite WAL + 同命名空间，漏掉了两个真实会直接打崩宿主的坑：
    1. **Codex / Antigravity 终端沙箱（及 Strands 容器沙箱）禁止写入工作区外敏感目录**：在 CLI 模式经由 Shell 运行时，若硬编码写 `~/.cache` 或 `~/.config`，沙箱内直接权限报错或触发静默降级（注：Codex 默认本地 stdio MCP 运行在宿主机，仅在声明 `codex/sandbox-state` 或走 CLI Shell 时受 OS 沙箱约束）；
    2. **Windows / WSL `/mnt/c` / 网络盘下多进程 SQLite WAL 锁竞争与损坏风险**：在 Antigravity `/swarm`（默认共享工作区）、多 Worker 或 Windows 本地跑批下极易抛 `SQLITE_BUSY` 或锁死。
- **修正后的跨宿主无害方案**：
  1. **缓存目录弹性降级链**：优先使用显式配置目录 → 用户可写缓存目录 → 工作区缓存/系统临时目录 → 纯内存索引兜底，并在状态字段透明暴露当前 `cache_mode`，确保无论在宿主机 MCP 还是 Codex/Antigravity 终端沙箱 CLI 里均开箱可用；
  2. **稳健的并发与文件锁策略**：写索引采用单写队列 + 合理 `busy_timeout` + 异常锁回退（非 WAL 兼容模式或只读降级），并过滤构建产物与高频抖动目录，防止 `git checkout` 或 `/swarm` 并发拖垮磁盘与进程；
  3. **明确部署边界**：ZoomCockpit 与代码工作区必须处于同一文件系统命名空间（本地开发跑本地，容器/沙箱开发随容器内侧部署）。

### 5.6 护栏修正后：重新带入五大厂 Harness 的最新收益与残留问题评估

引入上述 5 条修正护栏后，初版最危险的几类硬冲突（压缩/微压缩 `seen` 死锁、子代理状态串味、免责文字触发双倍复查、沙箱禁写家目录、品牌分叉提示词漂移）均已被消化；但**修正本身也引入了新的客观权衡（例如：取消 `zoom` 服务端强扣留后，弱模型不再被自动拦截重复读；`git diff` 客观锚点在“纯只读调研、尚未动代码”阶段为空）**，同时部分宿主的结构性硬边界依然客观存在。

| 宿主 Harness | 最新净收益评级（较初版变化） | 已落稳的核心好处 | 修正护栏已消除的旧坑 | 依然无法根除的残留问题（结构性天花板 / 新权衡） |
|---|---|---|---|---|
| **OpenAI Codex CLI** | **★★★★★**（稳居最高，工程落地风险大幅下降） | 零重叠全维度补齐（结构图 + 骨架变焦 + `impact`/diff 审计/测选 + 客观 diff 续接） | 弹性缓存链消除 CLI 终端沙箱报错；取消强 `seen` 扣留消除 `new_context` 切窗盲区；单写队列缓解 Windows 锁 | ① 全只读沙箱下 CLI 模式被迫退回内存缓存，重启即冷建库；② 云端沙箱需随容器同侧部署；③ 尚未改代码的纯调研期若切窗/压缩，无 `git diff` 可自动锚定；④ 取消强 `seen` 扣留后，若模型忘掉曾读过文件，仍可能重复调用 `zoom` |
| **开源 Qwen Code** | **★★★★★**（维持极高，小模型容错明显提升） | 告别长上下文暴力硬吞，零平台绑定获得实时增量图谱、变焦、防炸与精准测选 | 扁平清晰 Schema 显著压低本地小模型传参出错率；无 `seen` 强扣留避免压缩后死锁 | ① **挂载小参数本地模型时**，仍需支付静态 MCP Schema 的固定注意力与前置 Token 税，且取消强 `seen` 后弱模型仍可能重复读同一文件；② 动态语言静态近似天花板依然存在 |
| **Amazon Strands Harness** | **★★★★★**（维持极高，落地更顺滑） | 补齐代码结构大脑，`impact` / diff 残留审计天然接入 Lifecycle Hooks 做改后门禁 | 静态 Schema 保住 Bedrock Prefix Caching；弹性缓存链适配沙箱；紧凑投影输出减少无谓文件卸载 | ① 部署在云端无服务器 AgentCore 沙箱时，仍需将 ZoomCockpit 打包进同一沙箱镜像内运行；② 极大仓库单次返回仍需调用方合理控预算，避免再触发外层卸载二次读盘 |
| **DeepSeek Harness (`dsh`)** | **★★★★☆ → ★★★★★（明显上升）** | 补齐零配置多语言图谱、多跳 `impact`/diff 审计/测选；把事后硬剪中间段升级为事前骨架切片 | 永久静态 Schema 零损伤 Prefix Caching；无 `seen` 强扣留彻底消除 `tool-result-pruner` 与紧急压缩后的双重遮蔽；统一任务信号 `SKILL.md` 划清与 `dsh-tool-lsp` 边界 | ① 默认 `'eager'` 模式下简单单文件任务仍有静态 Schema 前置税（可切 `'on-demand'` 或 CLI 模式规避）；② 若本机已配好重型 LSP，强类型单点推导仍以 LSP 为准；③ 纯调研未改代码时压缩，无 `git diff` 自动续接锚点 |
| **Claude Code** | **★★★★☆（稳定性大幅上升，但仍有原生惯性摩擦）** | 补齐原生缺失的跨文件多跳 `impact`/diff 审计/精准测选；免外部 LSP 二进制；大文件与 `Explore` 子代理可借骨架切片省 Token | 彻底消除自动压缩后与 `seen` 叠加死锁；彻底消除 `Explore` 子代理串味；去掉唠叨免责提醒减少“焦虑复查”；配合 `server.instructions` 与 `readOnlyHint: true` 覆盖无 `CLAUDE.md` 的 `Explore` | ① **最顽固的残留摩擦**：旧模型（Opus 4.6 / Haiku 4.5 及更早）存在 `Read-before-edit` 门槛（调 MCP 读过代码不免除改前 `Read`），且模型对原生 `Read`/Bash `grep` 仍有习惯偏好；② 已配强 LSP 的项目里，单点精确类型推导仍应让位给原生 LSP |
| **Google Antigravity** | **★★★★★（无单文件骨架重叠，价值高于初版预估）** | 零重叠补齐单/多文件 AST 骨架、跨文件调用图、多跳 `impact`、diff 审计与精准测选 | 单写队列 + 锁回退抗住 `/swarm` 共享工作区并发；无 `seen` 强扣留彻底消除多代理互相遮蔽；弹性缓存链兼容终端沙箱 | ① 远程云端工作区仍无法直接挂宿主机本地 MCP；② 多代理高并发冷启同一未建库巨仓时，首次建库排队仍有等待感 |
| **Amazon Kiro / 阿里 Qoder** | **★★★☆☆（定位清醒：仅作差异化增量）** | 补齐零配置多跳 `impact`、diff 残留审计与精准测试闭包，且跨宿主不绑定生态 | 通过 `--tools` 裁剪掉与 Kiro outline / Qoder 静态视图重叠的工具，显著减少模型选择噪音 | ① **结构性硬伤无法靠护栏消除**：在 **Kiro** 上依然不可避免双份 Tree-sitter 解析带来的双倍 CPU/内存/磁盘开销，且 Kiro 云端漫游会断联本地 MCP；② 在 **Qoder** 上依然面临 `Qwen-Coder-Qoder` 强 RL 工具惯性与原生 Repo Wiki 重叠，边际投入产出比天然偏低 |

> **跨所有宿主的 3 项共性结构天花板（诚实留底，不靠话术掩盖）**：
> 1. **零散小任务的前置税**：任何常驻 MCP 都有基础 Schema + `SKILL.md` 占用；在只需改一两行的小仓库/微任务里，工具本身可能一次都用不上，净贡献接近零或略负（靠复杂多文件/大仓/长会话里的收益来大幅覆盖）。
> 2. **静态近似的理论上限**：Tree-sitter + 模块规则 + Git 共变永远无法在反射、依赖注入、元编程等极端动态场景下达到 100% 编译器完备性；`impact` 与 diff 审计是极强的“高信噪比护栏”，而非形式化证明。
> 3. **纯只读调研期（`git diff` 为空）的压缩续接**：一旦开始改代码，磁盘 `git diff` 就是天然可靠的客观锚点；但在一字未改的纯前期阅读阶段若宿主发生压缩，`brief --focus` 依然依赖宿主摘要或 Agent 传入目标路径/关键词作为焦点。

---

### 5.7 四家聚焦定案（仅面向 DeepSeek Harness / Claude Code / Codex / Antigravity）

当目标宿主明确收束为 **DeepSeek Harness (`dsh`)、Claude Code、OpenAI Codex CLI、Google Antigravity** 这四家之后，结合一手官方源码/文档核验（详见 5.8 节），设计空间变得非常干净：

1. **可以果断卸掉的跨宿主历史妥协**：
   - **不再有双份 Tree-sitter 内存碰撞**（四家均无内置 Tree-sitter 全仓图谱或单文件 AST 骨架，不再为 Kiro 让路）；
   - **不再有闭源 RL 平台 Repo Wiki 碰撞**（不再为 Qoder 让路）；
   - **不再需要为极弱本地小模型过度阉割信息密度**（四家默认均为旗舰级推理模型，极擅长消费高密度结构化投影和精准边界指令）。
2. **四家共同基因带来的定向优化**：
   - **彻底退出“普通行号读文件”战场，消除 `Read` 冲突**：四家原生都有极强的文本搜索与文件读取（`Read` / `tool-fs` / `read_file` / Shell）。因此 `zoom` 彻底聚焦在四家原生全部做不到的两件事——**单/多文件 AST 骨架压缩**与**按符号名精准抽取源码体**，绝不和原生 `Read` 抢常规行段阅读（在 Claude 旧模型上也规避了“调 MCP 读行段、改前还得再 `Read` 一遍”的无谓重叠）。
   - **把 `impact --diff` 打造成零摩擦核心入口**：四家全都是“探索 → 改代码 → 跑测验证”闭环，且四家原生全员缺失跨文件多跳波及面、改后 diff 残留审计与精准测选。`impact` 直接支持消费实时工作区 `git diff`，天然避开一切原生工具惯性冲突。
   - **头尾锚定输出布局（Head-First + Tail-Anchor）**：高优先结论（直接影响点、核心测试）放最前面（Head），降级状态码、截断信息与下一步坐标放最末尾（Tail）——经一手源码核验，此布局同时精准免疫 **DSH `tool-result-pruner` / `spill-policy`**、**Codex `truncate_middle_chars` / `truncate_mcp_tool_result`** 以及 **Claude Code MCP 错误截断** 的“留头留尾剪中间”机制。
   - **为延迟发现（Lazy / ToolSearch / BM25）与程序化调用（PTC / Code Mode）原生优化，辅以 CLI 兜底**：四家中 Claude Code、Antigravity、Codex（支持 `supports_search_tool` 时）已默认延迟加载 MCP Schema，DSH 亦支持 `'on-demand'` 模式；因此“前置 Schema 税”已大幅缓解，真正决定效果的新关键变为**英文首行描述发现率**、**`readOnlyHint: true` 并行执行**与**`structuredContent` 供 PTC/Code Mode 直接消费**。同时保留同一套核心引擎的 CLI 模式，兜底 DSH 默认 `'eager'` 场景或极严沙箱。

#### 四家聚焦版工具分工矩阵
| 工具 | 四家原生是否具备（一手源码/文档实证） | 在四家聚焦方案中的唯一职责 |
|---|---|---|
| **`impact`**（第一优先） | **四家全无** | 改前多跳双向波及面 + 改后 `git diff` 残留调用审计 + 精准测试闭包指向（附紧凑边标签 `[call]/[import]/[inherit]/[cochange]/[test]`） |
| **`brief`**（第二优先） | **四家全无** | Tree-sitter 引用图 + 焦点 PPR 二分预算仓库拓扑图；脏工作区自动融合 `git diff` 客观锚点，专治四家自动压缩/`new_context` 切窗后的全局失忆 |
| **`zoom`**（第二优先） | **四家全无**（已核实 Antigravity 无 `view_file_outline`） | 严守“只做 `Read` 做不到的事”：**单/多文件 AST 骨架压缩** + **按符号名精准抽体**（永不因 `seen` 扣留、不抢行号直读） |
| **`locate`**（第四优先） | 四家仅靠纯文本/单跳外置 LSP | 多关系图 + 协同改动簇成组召回（覆盖多文件、Monorepo 与非代码配置）+ 低置信度诚实早停交还原生文本检索 |

#### 四家聚焦版净收益与残留边界（一手核验后更新）
| 目标宿主 | 聚焦版净收益 | 针对性定制红利 | 仍需诚实面对的残留边界 |
|---|---|---|---|
| **DeepSeek Harness (`dsh`)** | **★★★★★** | 静态 Schema 零伤 Prefix Caching；头尾锚定免疫 `tool-result-pruner` 中段裁剪；`structuredContent` 无缝喂给 `workflow-ptc`；首行 ≤160 字符描述适配 `'on-demand'` 目录；免逐语言配置 `dsh-lsp-stdio` | 默认 `'eager'` 模式下极简单文件任务仍有 Schema 前置税（切 `'on-demand'` 或 CLI 可规避）；已配重型 LSP 时单点类型推导仍以 LSP 为准 |
| **OpenAI Codex CLI** | **★★★★★** | 零重叠全维度补齐；`readOnlyHint: true` 解锁原生并发调用；头尾锚定免疫 `truncate_mcp_tool_result` 中段裁剪；英文描述命中 `tool_search` BM25；`structuredContent` 适配 `code-mode`；弹性缓存链护航 CLI 终端沙箱 | 全只读终端沙箱下 CLI 模式只能走内存索引；云端沙箱需同侧部署；纯调研未动代码期 `new_context` 切窗无 `git diff` 自动锚点 |
| **Google Antigravity** | **★★★★★** | **一手核实无 `view_file_outline` 重叠**，`zoom --skeleton` 与跨文件图谱全维度净增益；英文 `server.instructions` 落入 `instructions.md` 适配默认懒加载；单写队列抗 `/swarm` 共享工作区并发；可打包为 Plugin（MCP + Skill + Hooks） | 远程云端工作区需同侧部署；多代理高并发首次撞巨仓建库仍有排队等待 |
| **Claude Code** | **★★★★½** | 默认 `ToolSearch` 大幅化解常驻 Schema 税；`readOnlyHint: true` 解锁与原生只读工具并行；`server.instructions` 可触达无 `CLAUDE.md` 的 `Explore` 子代理；`structuredContent` 适配实验性 `Code Mode`；免去外置 LSP 二进制与 monorepo 内存暴涨 | 旧模型（Opus 4.6 / Haiku 4.5 及更早）的 `Read-before-edit` 门槛仍要求编辑前调用原生 `Read`；已配强 LSP 的项目单点精确类型推导仍归原生 LSP |

---

### 5.8 四家官方源码/文档一手核验结论与设计修正

为杜绝“用过期预训练印象指导架构设计”，已将四家最新官方源码与官方文档完整拉取至本地 `.zc-harness-refs/` 目录逐行对照核验：
- **DeepSeek Harness (`dsh`)**：`.zc-harness-refs/deepseek-harness/`（commit `841f76d3`）
- **OpenAI Codex**：`.zc-harness-refs/openai-codex/`（commit `51957a2`）
- **Claude Code 官方文档与仓库**：`.zc-harness-refs/claude-docs/en/`（来自 `code.claude.com/docs` 12 篇核心文档）及 `.zc-harness-refs/claude-code-repo/`（commit `73c7bd6`）
- **Google Antigravity 官方文档**：`.zc-harness-refs/antigravity-docs/`（来自 `antigravity.google/docs` 的 `llms.txt` 与 11 篇完整页面文本）

#### 一、核验对照表：铁证成立 vs. 过期预训练打脸修正

| 核验议题 | 此前设计里的判断 | 本地一手源码/文档实证 | 核验结论与修订动作 |
|---|---|---|---|
| **核心护城河（多跳 `impact` / diff 审计 / 精准测选 / 零配置跨语言图谱）** | 四家原生均不具备 | Codex 核心零 LSP/Tree-sitter；Antigravity `BuiltinTools` 无任何 LSP/Tree-sitter；DSH `tool-lsp` 仅 4 个单跳光标操作；Claude `LSP` 需外置插件与 `PATH` 二进制且文档直言高内存与 monorepo 误报 | **铁证成立**（核心产品方向 100% 成立） |
| **头尾锚定输出（Head-First + Tail-Anchor）** | 主要针对 DSH `tool-result-pruner` | 实证发现 **三家全用留头留尾剪中间**：DSH `ToolResultPruner`（默认 `thresholdChars: 8192`, `headChars: 4096`, `tailChars: 1024`）& `spill-policy`（50% 头 + 50% 尾）、Codex `truncate_middle_chars` / `truncate_mcp_tool_result`、Claude Code MCP 错误截断（>~11,000 字符留首尾各 5,000） | **超预期成立**（升级为跨四家核心输出规范） |
| **Codex `new_context` 与 Antigravity `/swarm` 并发风险** | `new_context` 易丢状态；`/swarm` 共享工作区有写锁竞争 | Codex `new_context_window.rs:14-15` 明确无摘要开新窗；Antigravity `docs_swarm.txt:96` 明确 `Workers share your workspace by default` | **铁证成立**（护栏 1 与护栏 5 并发锁机制实锤必要） |
| **Antigravity 是否自带 `view_file_outline`** | 声称 Antigravity 有原生单文件 `view_file_outline`，与 `zoom --skeleton` 重叠 | `docs_sdk_tools.txt:35-62` 完整内置工具枚举与全站 grep（`outline`/`lsp`/`tree-sitter` = **0 命中**），`docs_hooks.txt:156-162` 明确旧名 `view_file` 已退役为 `read_file`；`/codesearch` 仅为人类 TUI 搜索面板 | **打脸修正**：删除“与 `view_file_outline` 重叠”说法，Antigravity 对 `zoom --skeleton` 实为零重叠净增益 |
| **MCP 前置 Schema 税是否全员常驻扣费** | 认为四家接入 MCP 都常驻扣减前置 Schema Token，需靠 CLI 逃避 | **三家已默认懒加载**：Claude Code 默认开启 `ToolSearch`（`mcp.md:1955-2096`，仅加载工具名与 `server.instructions`）；Antigravity 默认懒加载并写盘 `instructions.md`（`docs_mcp.txt:222-282`）；Codex 在 `supports_search_tool` 下全部 MCP 注册为 `Deferred` 并走英文 BM25 `tool_search`（`mcp_tool_exposure.rs:155-159`）；仅 DSH 默认 `'eager'`（但支持 `'on-demand'`） | **打脸修正**：静态 Schema 仍保 Prefix Caching，但设计重心从“死抠逃税”转向**优化懒加载/ToolSearch 发现率**（CLI 退居兜底） |
| **Claude Code 的压缩、去重、搜索与重读摩擦根因** | 称其有 `Microcompact`、同文件 `Read` 去重、默认 `Grep`/`Glob` | 12 篇官方文档 grep `Microcompact` = **0 命中**、无同文件 `Read` 去重文档；macOS/Linux/WSL 默认工具集已**移除独立 `Grep`/`Glob`** 改用 `Bash`（`bfs`/`ugrep`）；真实摩擦根因是旧模型（Opus 4.6 / Haiku 4.5 及更早）的 **`Read-before-edit` 硬门槛**（`tools-reference.md:265,271`）以及 **`Explore` 子代理启动时不读 `CLAUDE.md`**（`sub-agents.md:33-49`） | **打脸修正**：修正护栏 1 与 5.6/5.7 描述；不能只把路由写在 `CLAUDE.md`，必须写进 MCP `server.instructions` |
| **Codex 沙箱是否默认隔离 stdio MCP** | 认为 Codex 默认把 stdio MCP 放进沙箱拦截 `~/.cache` | `sandbox_metadata.rs:17-54` 实证：Codex 默认在**宿主机**启动本地 stdio MCP，仅在 MCP 主动声明 `codex/sandbox-state` 能力时才接入沙箱；**真正跑在 OS 终端沙箱里的是经由 Shell 调用的 CLI 模式**（Codex `bwrap`/Seatbelt 与 Antigravity `docs_sandbox.txt` 均拦截 `~/.config` 等路径） | **精准修正**：护栏 5 的弹性缓存降级链依然 100% 必要，但精确界定其主战场是 **CLI 终端沙箱模式与容器环境** |

#### 二、一手源码里挖出的 4 项新增硬核 MCP 工程要求（此前完全遗漏）

1. **Tool Search / Lazy-Loading 优先元数据规范**：
   - **英文简洁的 `server.instructions`**：Claude Code `ToolSearch`（`mcp.md:1966`，与描述一样受 `4,096` 字符前缀搜索窗口约束）、Antigravity 懒加载（写入 `instructions.md`，`docs_mcp.txt:242`）、DSH（`server-context.ts`）都会在工具未展开前注入 `server.instructions`；这同时也是触达 Claude `Explore` 子代理（不读 `CLAUDE.md`）的唯一官方通道。
   - **每个工具 `description` 的第一行 ≤ 160 字符、使用英文高区分度关键词**：DSH `'on-demand'` 目录只截取描述的**第一行并截断至 `160` 字符**（`tool-loading.ts:113-132`）；Codex `tool_search` 使用**英文 BM25 分词**（`tool_search.rs:193` `Language::English`）；Claude `ToolSearch` 仅匹配描述前 `4,096` 字符。
   - **高频核心工具支持可选常驻引导**：可在文档中给出 Antigravity `"eager": true` 或 Claude `_meta["anthropic/alwaysLoad"]: true` 的按需配置建议（默认尊重宿主懒加载，不强塞）。
2. **所有只读工具强制声明完整四件套 MCP `annotations`**：
   - 统一标注 `annotations: { readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: false }`。
   - 经一手文档与源码实证：在 **Codex** 中 `readOnlyHint: true` 同时解锁并行执行（`tools/handlers/mcp.rs:193-205`）与**免弹窗自动批准**（`mcp_tool_call.rs:2805-2832`，缺省时 `destructiveHint`/`openWorldHint` 默认为 `true` 会触发审批弹窗）；在 **Claude Code** 中 `readOnlyHint: true` 解锁并行执行且与 `idempotentHint: true` 一同开启 HTTP 断连自动重试一次（`mcp.md:1736-1752`）；在 **DSH / Antigravity** 中安全透传无副作用。
3. **审慎实现 PTC / Code Mode 的 `structuredContent` + 8 关键字最小公约数 `outputSchema`**：
   - 三家均已落地程序化工具调用（DSH `workflow-ptc`、Codex `code-mode`、Claude 实验性 `Code Mode`），但**源码实证发现 Codex 与 DSH 对 `structuredContent` 存在严重语义分叉**（详见 5.9 节暗雷 ① 与 ②）：
     - `outputSchema`（及 `inputSchema`）必须严格限定在 **DSH 8 关键字最小公约数子集**（`type`、`oneOf`、`properties`、`required`、`additionalProperties: boolean`、`items`、`enum`、`const`），禁用 `anyOf`/`allOf`/`$ref`/`minimum`/`pattern`/`nullable`；
     - 若输出 `structuredContent`，其自身必须是极简扁平且键序同样遵循 **Head-First + Tail-Anchor** 的紧凑 JSON（或默认仅发 `content`、按需 `--structured` 开启），避免在 Codex 上覆盖精简文本投影导致反噬。
4. **毫秒级无锁启动（抗 DSH 探测进程）与跨宿主超时/内存底线**：
   - 四家超时底线实测：Claude `alwaysLoad` 启动等待上限 `5s`（`mcp.md:2091`），Codex `DEFAULT_STARTUP_TIMEOUT = 30s` / `DEFAULT_TOOL_TIMEOUT = 300s`（`rmcp_client.rs:125-126`），DSH stdio 先拉临时 Probe 进程且默认单次调用超时 `60s`（`mcp-client/README.md:30,102,161`），Antigravity 默认连接 `300s` / 单次调用 `180s`（`docs_mcp.txt:198-205`）。
   - 同时 DSH 会清理子进程环境中的 `KEY|PASSWORD|SECRET|TOKEN|DSH_*` 变量，Claude Code 在 Linux/WSL 下可通过 `CLAUDE_CODE_TOOL_MEMORY_LIMIT` 施加 cgroup 内存上限（`tools-reference.md:244-246`）。
   - 因此 ZoomCockpit MCP 进程在 `initialize` 与 `tools/list` 阶段必须**零重 I/O、零 SQLite 排他锁、亚秒级响应**，单次冷启/增量工具调用必须在 `< 60s` 内有界返回或显式降级，并保持极低常驻内存。

---

### 5.9 最新全套设计（含 3.2 节 6 项升级与 5.8 节规范）的四家源码级兼容性审计

将 3.2 节识别出的 6 项升级能力与 5.8 节 MCP 规范，再次逐项对照 `.zc-harness-refs/` 中四家源码与文档做硬兼容性审查：

#### 一、新抓出的 4 颗跨宿主兼容性硬暗雷（不看源码极易踩爆）
1. **暗雷 ①：`structuredContent` 在 Codex 上会直接丢弃 `content` 文本块！**
   - **源码铁证**：DSH（`mcp-client/src/tools.ts:466-469`）在普通对话中只渲染 `content` 文本，仅 PTC 读 `structuredContent`；但 **Codex（`codex-rs/protocol/src/models.rs:2500-2522`）只要发现 `structured_content` 非 null，就会直接扔掉整个 `content` 文本，把 `serde_json::to_string(structured_content)` 原始 JSON 直接塞给模型！**
   - **硬规避**：绝不能把 `content` 做精简、把 `structuredContent` 做臃肿；要么默认只吐紧凑 `content` 文本（按需 `--structured` 给 PTC 开关），要么保证 `structuredContent` 本身极简扁平且键序严格遵循 Head-First + Tail-Anchor（核心命中键在前，`status`/`degraded` 键在尾）。
2. **暗雷 ②：DSH `assertSupportedJsonSchema` 仅接受 8 个 JSON Schema 关键字！**
   - **源码铁证**：`deepseek-harness/packages/core/tools/src/json-schema.ts:76-87` 明确拒绝 `anyOf`、`allOf`、`$ref`/`$defs`、`minimum`/`maximum`、`minLength`/`maxLength`、`pattern`、`format`、`nullable`、数组型 `type: ["string","null"]`；一旦超集，DSH 会把 PTC 输出类型降级为 `{}`，同时 Ajv 运行时校验（`tools.ts:249-250,350-369`）若遇结构不匹配会直接抛 `MCP_INVALID_RESULT` 熔断调用。
   - **硬规避**：全套 `inputSchema` / `outputSchema` 严格收敛到上述 8 关键字最小公约数。
3. **暗雷 ③：四家全员原生支持 `Streamable HTTP` + Loopback `http://127.0.0.1`，但终端沙箱 CLI 模式默认断网！**
   - **源码/文档铁证**：四家均放行 loopback `http://localhost`/`127.0.0.1`/`::1`（DSH `transport: 'streamable-http'` + 404/400 自动重连；Codex `StreamableHttp` + `agent_plugin_config.rs:299-307`；Claude `type: "http"` + 断连重试一次；Antigravity `serverUrl`——**注意不认 `httpUrl` 与 legacy SSE**，且 Antigravity App 原生有 **Sidecars** `docs_sidecars.txt` 可托管共享 Daemon 生命周期）。
   - **硬规避**：默认仍以 **stdio 零配置开箱** 为主；共享 Daemon（Streamable HTTP）作为进阶可选且仅绑定 `127.0.0.1`；**CLI 模式严禁依赖连接 localhost HTTP Daemon**（因为 Antigravity `docs_sandbox.txt:52,97` 与 Codex 终端沙箱默认彻底断网），必须能直接读本地磁盘缓存独立执行。
4. **暗雷 ④：环境变量契约索引必须“只索引键名、绝不读 `.env` 值”**
   - 结合 DSH 凭证脱敏与安全边界，跨层字面量边在扫描环境变量与配置文件时，只提取标识符/键名（如 `DATABASE_URL`、`STRIPE_WEBHOOK_SECRET`），严禁读取 `.env` 等秘密文件中的实际值。

#### 二、3.2 节 6 项新增能力在四家宿主的兼容性矩阵

| 新增能力（3.2 节） | DeepSeek Harness | Claude Code | OpenAI Codex | Google Antigravity | 兼容性硬约束 |
|---|---|---|---|---|---|
| **1. 构建目标依赖图 + 核心枢纽升级提醒** | 🟢 完全兼容 | 🟢 完全兼容 | 🟢 完全兼容 | 🟢 完全兼容 | 纯静态解析 manifest/build 文件，**绝不调用外部 `bazel`/`mvn`/`cargo` 子进程**；枢纽提醒用极短标签（如 `[hub:escalate-tests]`）遵守护栏 4 |
| **2. Git Commit 历史演进 FTS/BM25 索引** | 🟢 兼容 | 🟢 兼容 | 🟢 兼容 | 🟢 兼容 | 非 git 仓或 shallow clone 优雅跳过并标状态；限制提交窗口与预算，绝不拖慢冷启碰 `60s` 超时或 Claude cgroup 内存上限；只跑离线只读 `git` 操作 |
| **3. 文件内局部类型/作用域解析与 CHA 收窄** | 🟢 完全兼容 | 🟢 完全兼容 | 🟢 完全兼容 | 🟢 完全兼容 | 纯内存静态增量计算，严控常驻内存防 Linux/WSL cgroup OOM |
| **4. 跨层契约字面量边（配置/路由/环境变量/表名）** | 🟢 完全兼容 | 🟢 完全兼容 | 🟢 完全兼容 | 🟢 完全兼容 | 只索引高区分度字面量与变量名，**严禁读 `.env` 密钥值** |
| **5. 超大符号内部 AST 块级精准切片** | 🟢 完全兼容（更少触发 `8192` 中段剪裁） | 🟡 轻微摩擦（旧模型 `Read-before-edit` 改前仍需补 `Read`） | 🟢 完全兼容（与 `apply_patch` 绝配） | 🟢 完全兼容（与 `read_file` 互补） | 每个切片必带精确起止行号 + 文件校验指纹，方便 Claude 补 `Read` 与 Codex 拼 patch |
| **6. 可选本地共享 Daemon / Streamable HTTP** | 🟢 原生支持（404/400 自动重连） | 🟢 原生支持（只读/幂等断连自动重试） | 🟢 原生支持（放行 loopback HTTP） | 🟢 原生支持 `serverUrl` + App `Sidecars` 托管 | 默认保留 `stdio` 零配置；Daemon 仅绑 `127.0.0.1`；**CLI 模式严禁强依赖 localhost HTTP** |

---

## 六、待落地工程基线清单（设计定稿后再启动，当前冻结代码）

待本设计文档达成最终一致并解除代码冻结后，按以下顺序推进落地：

1. **工程清障与瘦身（先止血）**：
   - 修复实测已记录的 4 个 Bug（`COCKPIT_CBM_CACHE_DIR` 静默降级、`tests/v3-hybrid-neuro-symbolic.test.mjs` 断言缺陷、`evidence/run-swe-lite.py` 空数据 `median` 崩溃、`npm install` 被 `onnxruntime-node` postinstall 阻断）；
   - 将默认核心彻底剥离重型 ONNX 权重与运行时依赖，校正 `README` 中过时的 v3.0 口径。
2. **按 `1 → 3 → 4 → 2` 分阶段实现与验收**：
   - 阶段 A（方向 `1`）：升级 `impact`（双粒度静态图 + Git 共变 + 测试映射 + `git diff` 改后残留审计），用 SWE-Lite `FAIL_TO_PASS` 与 PolyBench `F2P` 建立首个自动化测试选择评测；
   - 阶段 B（方向 `3`）：升级 `brief --focus`（客观 `git diff` 焦点续接 + `RepoMap` 预算二分打包）、`zoom`（永不扣留显式读取 + 紧凑响应投影）、极简静态 MCP Schema 与统一任务信号 `SKILL.md`；
   - 阶段 C（方向 `4`）：文件级增量重索引、沙箱弹性缓存链、零静默降级契约与目标核显机真实性能压测；
   - 阶段 D（方向 `2`）：补齐 JS/TS Monorepo 模块与 barrel re-export 解析、多文件协同成组召回与非代码工程文件覆盖，并在代表性宿主（如 Codex CLI 与 Claude Code）上做配对 A/B 端到端消融验收。

---

## 七、变更日志

| 日期 | 变更摘要 |
|---|---|
| 2026-12-01 | 初版落盘：确立“面向 Agent 的跨宿主代码结构驾驶舱”定位、`1 > 3 > 4 > 2` 优先级、五大厂 Harness 对比、五类权威 Benchmark 调研结论，并完成 5 条架构护栏的红队审计与跨宿主反噬修正。 |
| 2026-12-01 | 补充 5.6 节：基于护栏修正后的最新版设计，重新评估五大厂 Harness 接入后的净收益变化、已消除旧坑与客观残留天花板（含取消强 `seen` 扣留和 `git diff` 锚点在纯只读期的权衡）。 |
| 2026-12-01 | 补充 5.7 节：目标范围收束至 DeepSeek Harness / Claude Code / Codex / Antigravity 四家后的聚焦定案（退出普通行读竞争、`impact --diff` 零摩擦入口、头尾锚定布局免疫 DSH 中段裁剪、MCP+CLI 双入口兜底前置税）。 |
| 2026-12-01 | **一手源码/文档核验与打脸修正（新增 5.8 节并修订 4/5/5.6/5.7 节）**：基于拉取到本地 `.zc-harness-refs/` 的四家最新源码与官方文档，修正 Antigravity `view_file_outline`（实际已无）、Claude Code `Microcompact`/`Read` 去重与 `Grep`/`Glob` 默认值（实为 `Read-before-edit` 门槛与 `Explore` 不读 `CLAUDE.md`）、MCP 全员常驻 Schema 税（三家已默认懒加载/BM25）及 Codex MCP vs CLI 沙箱边界；新增 4 项硬核 MCP 工程规范（英文首行 ≤160 字符描述与 `server.instructions`、`annotations.readOnlyHint: true` 解锁双宿主并行、PTC/Code Mode `structuredContent` + 严格 `outputSchema`、无锁毫秒启动抗 DSH Probe）。 |
| 2026-12-01 | **全景榜单扩充与对标 Top 方案落后项审计（新增 3.1 与 3.2 节）**：梳理 7 大类 60+ 权威论文/GitHub/社区/竞赛基准，逐项对比各榜排名靠前的技术路线，识别出 6 项“零重模型也能补齐的真短板”（构建目标依赖图与枢纽升级提醒、Commit 历史非参数索引、文件内局部类型/作用域解析、跨层契约字面量边、超大符号 AST 块级切片、可选共享 Daemon/Streamable HTTP）及 3 项主动取舍的客观天花板。 |
| 2026-12-01 | **最新全套设计的四家源码级兼容性复审（新增 5.9 节并细化 5.8 节）**：逐项对照 `.zc-harness-refs/` 源码，抓出 4 颗真实跨宿主硬暗雷——① Codex 遇到非空 `structuredContent` 会直接丢弃 `content` 文本改喂原始 JSON；② DSH `assertSupportedJsonSchema` 仅允许 8 个 JSON Schema 关键字；③ 四家均原生支持 `Streamable HTTP` + loopback（Antigravity App 还有 Sidecars 可托管 Daemon），但终端沙箱 CLI 断网不可依赖 localhost；④ 必须填全 4 个 `annotations` 标志（解锁 Codex 并行+免弹窗审批与 Claude 并行+HTTP 断连重试），同时明确 6 项新增能力在四家的兼容性约束与超时底线。 |
| 2026-12-01 | **GitHub 同赛道开源竞品全景调研（新增 3.3 节）**：系统盘点 `codebase-memory-mcp`（46K+ stars, 纯 C）、`GitNexus`（45K+ stars, 非商用许可）、`code-review-graph`（33K+ stars, MIT/Python）、`serena`（29K+ stars, LSP）、`jcodemunch-mcp`、`probe` 等头部开源项目，明确各家领先点与软肋，提出“直接组合 / 基于极速开源内核做四家协议级驾驶舱封装 / 自研”三条现实路线。 |
| 2026-12-01 | **`GitNexus` v1.6.12 源码级一手核验（新增 3.3.1 节）**：拉取 `.zc-harness-refs/gitnexus/` 逐文件审计，确认其已生产级覆盖我们约 75%–85% 能力（尤其是优先级 ① `impact`/`detect_changes`/API 契约/类型解析及四件套 `annotations`、三家宿主一键 setup），同时明确其 4 处真实差距（零 DSH 适配且 19–20 工具 78KB Schema 缺 `server.instructions`；无 `zoom --skeleton` 与压缩后 `RepoMap`；无 Git 共变/Commit 索引与专门测选；Node 22.18+ + LadybugDB 内存/锁摩擦与 `@scarf/scarf` 遥测）。明确非商用首选直接先用现成主力（或弱机备选 `codebase-memory-mcp`），真有痛点再做极轻量补位小工具，不重复造图引擎。 |
| 2026-12-01 | **四大核心能力开源“缝合”源码级可行性审计（新增 3.3.2 节）**：将 `codebase-memory-mcp`（纯 C/MIT）、`code-review-graph`（Python/MIT）、`probe`（Rust/Apache-2.0）、`aider/repomap.py`（Python/Apache-2.0）全部拉取至 `.zc-harness-refs/` 并连同 `GitNexus` 完成源码级解耦审计。发现 `GitNexus`（`local-backend.ts` 11,579 行强耦合 LadybugDB）极难拆零件；而 `codebase-memory-mcp` 意外已内置 164 语言 + SQLite 开放图 + Git 共变 + 测试边 + Aider 风格重要度 + 共享 Daemon + 全套 MCP 护栏（四件套注解、无 `outputSchema` 防 Codex 坑、零 DSH 违规 schema 关键字）。 |
| 2026-12-01 | **3.3.2 节重大纠偏（对照本地 `src/` 与 `evidence/results-v3.1/`）**：明确承认“CBM 单底座 + 4 工具 Node 门面 + Aider PPR”方案与本地已实测平庸的 `ZoomCockpit v3.0` 高度撞车；剖析本地 v3.0 性能差（4.58–6.27s 零模型延迟、`CBM_CACHE_DIR` 冲突、仅查 `IMPORTS` 单边）与 PolyBench TS/JS、LCA 多文件崩盘的双重根因，收敛出“直接裸用原生开源单品 / 直接二开内核或换真 LSP 路线 / 同仓淘汰赛实测定退役”三条清醒出路。 |
| 2026-12-01 | **最终一轮自研优化落地与 DSH 带 Agent 淘汰赛手册发布**：完成四大核心追求的集中改造（① `impact --diff` 改后悬空/签名残留审计 + 多边图谱 + Git 共变 + `[hub:escalate-tests]` + 头尾锚定 + 修复 DSH `suggestedCommands` 置空 Bug；② `brief --focus auto` 压缩续接工作集 + 多文件 `zoom --skeleton --compact`；③ 本地 ONNX 改为严格 opt-in 默认零模型 + 修复相对 `COCKPIT_CBM_CACHE_DIR` 静默降级与沙箱回退 + 显式 `degraded`/`degradedReason`；④ TS Monorepo `extends`/`workspaces`/`exports` 解析 + Git commit 历史词法通道 + MCP 四宿主协议合规），并发布 [`docs/AGENT-EVAL-DSH.md`](./AGENT-EVAL-DSH.md) 供用户运行 DeepSeek Harness + DeepSeek 带 Agent 配对 A/B 最终裁决。 |
