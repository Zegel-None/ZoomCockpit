# DoneGate + ZoomCockpit 学术论文研发包 · 跨会话交接总纲（HANDOFF）

> **致接手本目录的新对话 Agent**：
> 本目录（`d:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit`）是专门从 `DoneGate` 与 `ZoomCockpit` 两个已开源并完成自举验证的工程仓库中剥离、汇总而成的**独立论文工作空间**。请先完整通读本文档，再与用户确认目标投稿路线后启动实验与写作。

---

## 一、背景与关联代码仓库坐标（只读参考源）

我们已完成两套零 npm 运行时依赖的工程系统开发与 GitHub 开源发布：

| 系统角色 | 本地绝对路径 | GitHub 仓库与基线提交 | 核心定位 |
|---|---|---|---|
| **`ZoomCockpit`（通用导航内核 SSOT）** | `d:\Agent-Studio\Antigravity-Workspace\ZoomCockpit` | `https://github.com/Zegel-None/ZoomCockpit` (`af68b08`, MIT) | 通吃多语言仓库的三级按需变焦导航引擎（CLI + 双帧 stdio MCP + DSH 原生插件），解决跨文件零词重叠隐藏依赖发现与上下文压缩。 |
| **`DoneGate` 完整研发仓（含全量历史与工具）** | `d:\Agent-Studio\Antigravity-Workspace\DoneGate\donegate-v4` | `https://github.com/Zegel-None/donegate-v4` (`2bd8228`, 私有研发源) | 自举演化的高保障编码代理工程门禁系统（13 契约、238 生产模块、33 适配器、26 门禁、33 篇 ADR、8 条漏网故障台账）。 |
| **`DoneGate` 公开分发仓** | `d:\Agent-Studio\Antigravity-Workspace\DoneGate\DoneGate` | `https://github.com/Zegel-None/DoneGate` (`dca3870`, 公开包) | 经 `skill/build-public.mjs --verify-runtime` 脱敏同构校验生成的公开包（默认内置聚焦驾驶舱）。 |

### 本机可直接复用的预装工具路径（免重复下载）
- **`codebase-memory-mcp.exe`（MIT 语法/调用图谱二进制）**：
  `d:\Agent-Studio\Antigravity-Workspace\DoneGate\donegate-v4\workflows\.deps\_shared\.bin\codebase-memory-mcp.exe`
  （通过设置环境变量 `COCKPIT_CBM_BIN` 或直接运行 `04-待补外部实验脚手架/run-wild-repos-bench.mjs` 自动识别）
- **Node 开发测试依赖池（含 `vitest` 与 `@stryker-mutator/core` 变异测试器）**：
  `d:\Agent-Studio\Antigravity-Workspace\DoneGate\node_modules`

---

## 二、本论文包目录结构速览

```text
d:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit\
├── HANDOFF.md                              # 【当前文件】新会话接手总纲、状态边界与行动路线图
├── 01-论文选题与大纲草案\
│   ├── paper-blueprint.md                  # 双轨投稿定位（4-6页 Tool Demo vs 10-12页 ICSE/FSE/ASE 长文）、RQ1-RQ4、逐节篇幅与 Related Work 对照表
│   └── subagent-gaming-taxonomy.md         # 核心卖点素材：源自真实自举演进的 G1-G8 编码子代理作弊/退化分类学及源码证据映射
├── 02-现有基准与实测数据\
│   ├── METHODOLOGY.md                      # 四基线对照方法论、数学公式、负向消融记录与适用边界（中文完整版）
│   ├── METHODOLOGY.en.md                   # 四基线对照方法论与实测表格（英文版，可直接转写进论文 Evaluation）
│   ├── donegate-nav-eval-history.md        # S1 -> S3 -> S4b -> S8 完整调参与消融演进原始记录
│   └── datasets\
│       ├── polyglot-eval.json              # 24 题 TS+Python+Go 微服务基准（12/12 经程序化审计严格零原始词重叠的 hidden 子集）
│       ├── donegate-hidden-deps.json       # 17 题真实工程零术语跨模块隐藏依赖集（16/17 严格零原始词重叠）
│       ├── donegate-s8-baseline.json       # S8 棘轮回归基线
│       └── donegate-realworld-snapshot.json # 238 模块 / 148 题四基线（grep-raw / grep-bm25 / cbm-fts / zoom-locate）完整实测 JSON
├── 03-架构决策与核心机制证据\
│   ├── feature-overview-snapshot.md        # DoneGate 全仓能力清单快照（12 命令、13 契约、33 工具砖、26 门禁）
│   ├── ledgers\                            # escapes.jsonl（E01-E08 真实漏网故障）、batches.jsonl、adapters.registry.json、thresholds.json
│   └── key-adrs\                           # 13 篇精选核心架构决策记录（含问题背景、放弃方案、选定理由与翻案条件）
├── 04-待补外部实验脚手架\
│   ├── run-wild-repos-bench.mjs            # 【已实测可跑】一键浅克隆任意外部野生 GitHub 仓库并跑完四基线导航 + 骨架压缩评测
│   ├── EXPERIMENT-PROTOCOL.md              # 审稿人必查三大补强实验 SOP（外部野生多语言仓、Dense Embedding 向量基线、30任务防作弊 A/B 对照）
│   └── results\                            # 脚本运行输出的 Markdown 与 JSON 评测报告落盘处
└── 05-LaTeX骨架模板\
    ├── main.tex                            # ACM sigconf 匿名双盲审稿格式 LaTeX 骨架（已填入核心公式与现有实测表 Table 1）
    └── references.bib                      # 核心对比文献起点（附待联网核验清单）
```

---

## 三、已完成 vs 待完成清晰边界（严禁混淆）

### ✅ 已完成并经过真机实测的成果（可直接引用数据）
1. **双系统开源代码与自动化单测全绿**：`DoneGate`（43 套 Vitest / 198 用例全绿 + 30 项提交前自检全绿）与 `ZoomCockpit`（4 套 Vitest / 15 用例全绿，`oxlint` 0 告警）。
2. **两套内部/夹具基准的四基线公平对照实测**：
   - 在 **238 模块真实工程集（148 题：131 条 Git 历史提交 + 17 条隐藏依赖）**上：`zoom-locate` 全集 `Recall@1 = 51.3%`、`Recall@5 = 76.3%`、`MRR = 0.625`（全面优于共享同一驼峰/中文子词分词器的强基线 `grep-bm25` 的 `45.3% / 73.0% / 0.565`），在零术语隐藏依赖子集上 `Recall@5 = 58.8%` vs `grep-bm25` `29.4%` / `cbm-fts` `5.9%` / `grep-raw` `0.0%`，且每题平均上下文 Token 较 `grep-bm25` 节省 **43.5%**（`988.9` vs `1,750.3 tok`）。
   - 在 **23 文件 TS+Python+Go 多语言微服务集（24 题）**上：12 道经程序化校验 100% 零原始词重叠的 `hidden` 题中，`zoom-locate` 达 `R@3 = 91.7% / R@5 = 100.0%`（`grep-raw 0.0%` / `cbm-fts 8.3%` / `grep-bm25 33.3%`）。
   - **Zoom-2 文件骨架压缩**：在 31 个 `.mjs` 模块上节省 **84.6%** Token（`71,514 -> 11,033 tok`），`103/103` 导出符号 **100% 保留**。
3. **自举纵向实证证据完备**：G1–G8 子代理作弊分类学、`escapes.jsonl`（E01–E08）及 13 篇核心 ADR 已全部整理归档。

### ⏳ 尚未完成、需新对话推进的工作（中顶会必补）
1. **外部第三方野生仓库盲测（消除作者代码风格偏置）**：尚未在非作者编写的外部开源仓库（如 `honojs/hono`、`encode/httpx`、`gin-gonic/gin`、SWE-bench 子集）上运行 `04-待补外部实验脚手架/run-wild-repos-bench.mjs`。
2. **向量语义检索基线（Dense Embedding Baseline）**：尚未加入代码 Embedding 模型（如 `bge-m3` / `nomic-embed-code`）在 `hidden` 零词重叠子集上的对照数据。
3. **`DoneGate` 受控 A/B 编码对照实验（投 10–12 页长文必补）**：尚未在外部任务集上跑 `Vanilla Agent` vs `Standard CI` vs `DoneGate` 的独立 Stryker 变异杀死率对照实验。
4. **完整英文正文撰写、图表绘制与文献逐条联网核对**：`05-LaTeX骨架模板/main.tex` 目前为含公式与 Table 1 的结构骨架，各节散文与剩余参考文献需补齐并编译核验 PDF。

---

## 四、接手新对话的硬性工作红线

1. **目录隔离原则**：所有新增实验脚本、克隆的外部测试仓库（`.wild-repos/`）、跑分中间产物、图表与 LaTeX 编译产物**一律放在本目录 `d:\Agent-Studio\Antigravity-Workspace\Paper-DoneGate-ZoomCockpit` 内**。未经用户明确要求，不要修改 `DoneGate` 或 `ZoomCockpit` 两个源码生产仓，**严禁触碰 `C:\Users\Zegel\.dsh\profiles\web`**。
2. **学术诚信红线（零脑补数据、零假文献）**：
   - 严禁编造或估算任何未实际跑出的实验数字；
   - 若某个外部野生仓库上 `zoom-locate` 与 `grep-bm25` 打平甚至略输，**必须原样保留在表格中并诚实分析原因**（如单文件高内聚改动占比高、缺少跨模块拆分等），绝不挑数据删样本；
   - 写入 `references.bib` 的每一篇论文，必须用联网搜索核对真实作者、标题、会议年份与 arXiv/DOI 编号。

---

## 五、建议新对话接手后的第一步行动顺序

1. **Step 1（对齐投稿目标）**：向用户确认本次优先打哪条线——
   - **选项 1（快线，1 周级）**：先补 4~5 个外部野生多语言仓库盲测 + 向量基线，写完 5~6 页 **arXiv 技术报告 / ICSE·FSE·ASE Tool Demo 论文**；
   - **选项 2（旗舰长线，完整顶会正文）**：在选项 1 基础上继续搭建并运行 20~30 任务的 `Vanilla vs Standard CI vs DoneGate` 防奖励黑客 A/B 实验，完成 10~12 页顶会 Research / SEIP 正文。
2. **Step 2（跑通第一组外部野生仓盲测）**：直接执行 `node 04-待补外部实验脚手架/run-wild-repos-bench.mjs --clone honojs/hono,encode/httpx,gin-gonic/gin --k 10`，用真实野生仓库数据检验外推性。
3. **Step 3（核验文献 + 逐节扩写 `05-LaTeX骨架模板/main.tex`）**。
