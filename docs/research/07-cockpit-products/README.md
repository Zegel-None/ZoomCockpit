# 大厂论文与产品调研 · ZoomCockpit

核验日期 **2026-11-28**。ZoomCockpit 源码基线 **`6514a3e`**。产品视角从编码 agent 的工作流出发，覆盖 Anthropic、OpenAI、Amazon/AWS、DeepSeek 和阿里千问。上一轮 Anthropic 的技术资料继续按原编号查阅。[Anthropic 专题索引](../06-Anthropic论文与实践代码索引/README.md)

## 驾驶舱要解决的问题

**让编码 agent 根据当前代码任务，快速、精准地取得所需代码和依赖，在有限上下文内完成实现或验证。源码按需读取。**

例如对「回调偶发重复结算」的修复，agent 需要定位回调入口、幂等状态和相关测试，并读到足以区分重复请求与重放的源码行。驾驶舱先给少量可定位的候选，再按需要展开符号或依赖，最后读取相关行段。仓库中其他部分可以留在索引和文件系统里。精确字面串可以直接查，跨文件关联则利用图谱；找不到时给明确状态和下一步工具参数。

现有版本已提供 `brief`、`locate`、`zoom/source` 和 `impact`。产品输出以 agent 可直接消费的相对路径、符号、行段、关系、置信度和工具接续参数为主。值目前来自索引还是实时源码、结果是否截断或过期，需要能从返回字段辨认。代码的 `recallAt5` 按首个 gold 命中记分，多文件任务还要测必需证据覆盖与实际读取。[现有评分函数](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/bench/nav-eval.mjs#L186)

## 五家的产品切面

| 厂商 | 公开做法 | 对 agent 取代码的启发 |
|---|---|---|
| **Anthropic** | Claude Code 用轻量引用和即时文件检索，长任务通过会话记录交接 | 保留轻量入口和路径/行级坐标，按需取最新源码。搜索、上下文补充、压缩分别评测。[Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) · [Contextual Retrieval](https://www.anthropic.com/research/contextual-retrieval) |
| **OpenAI** | Codex 的短 `AGENTS.md` 作为深入资料的入口，App Server 公开结构化事件；SWE-Lancer 用真实任务和独立验收 | 把上下文组织方式与模型分开测试，基于任务工具轨迹归因，最终用代码和测试确认是否有收益。[Harness Engineering](https://openai.com/index/harness-engineering/) · [App Server](https://openai.com/index/unlocking-the-codex-harness/) · [SWE-Lancer](https://openai.com/index/swe-lancer/) |
| **Amazon/AWS** | CodeStruct 让 agent 通过 AST 实体定位；KiroBench 覆盖理解、重构和执行；CoRet 结合结构与语义 | 基准同时覆盖读代码、找测试和修改。对照原生文本、符号接口与按需图导航。[KiroBench](https://kiro.dev/blog/kirobench/) · [CodeStruct](https://aclanthology.org/2026.acl-long.607/) · [CoRet](https://aclanthology.org/2025.acl-short.62/) |
| **DeepSeek** | Harness 将会话事件和模型可见上下文投影分开；模型报告研究长上下文成本和可执行训练环境 | 区分已存事实与本轮注入量。压缩和续读时保留必要坐标。以端到端成本检验更长上下文和按需获取。[Harness 架构](https://deepseek-harness.github.io/deepseek-harness/en/reference/) · [V4.1-Flash](https://arxiv.org/abs/2609.19969) |
| **阿里千问** | Qwen Code 公开了 grep/read/LSP、会话和工具状态；Qwen3-Coder-Next 用任务环境与独立验收训练与评估 | 在同一个 Qwen 宿主比较原生工具和驾驶舱增量。跨语言与跨模型时固定检索和上下文预算。[Qwen Code](https://github.com/QwenLM/qwen-code) · [Qwen3-Coder-Next](https://arxiv.org/abs/2603.00729) |

## 资料和开发任务

- [论文与产品资料](RESEARCH.md) 记录各家的问题、实验口径、发表时间和可借鉴的方法，也收录与 agent 取上下文直接相关的独立基准。
- [实践代码索引](CODE-INDEX.md) 固定五家 19 组公开代码和 3 组独立评测代码的提交与文件位置。会话事件用于对照 agent 如何复用已读坐标、识别过期结果和减少重复读取。
- [开发任务与论文验证设计](ROADMAP.md) 把基准、紧凑工具输出、同宿主对照、续读和检索实验拆成可独立认领的开发任务。

**先派 PRD-01、PRD-02、PRD-03。** PRD-01 先交付外部 pilot 的任务清单与轨迹约定，其他两路可先做结果接口和原生工具对照。计划已写明按需读取、工作树校验和任务分流的默认行为。新增检索策略按任务层用冻结留出集验证证据覆盖、输入 Token、耗时和独立测试，再决定是否默认启用。 [施工与验收](ROADMAP.md#就绪检查与默认路径验收)
