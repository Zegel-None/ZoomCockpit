# 论文与工程资料

**优先** 表示已有清晰的本仓落点和验收方式，**实验** 表示要先验证迁移假设，**有需求再做** 表示需要具体使用场景，**背景** 表示用于界定方案。任务号见 [开发任务](DEVELOPMENT.md)，实践条目见 [代码目录](CODE-INDEX.md)。

## 论文与技术报告

### P01 · 优先 · Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations

Evan Miller，Anthropic，2024，arXiv:2411.00640。重点看配对比较、按相关问题分簇和标准误。迁移到 **ZC-01** 时，同一个任务跑每个检索器，并按仓库或同一问题的变体成组重采样。仓库数过少时先报告逐仓结果和不确定性。 [论文](https://arxiv.org/abs/2411.00640) · [PDF](https://arxiv.org/pdf/2411.00640v1) · [Anthropic 解读](https://www.anthropic.com/research/statistical-approach-to-model-evals)

### P02 · 实验 · Discovering Language Model Behaviors with Model-Written Evaluations

Ethan Perez 等，Findings of ACL 2023，DOI `10.18653/v1/2023.findings-acl.847`。Anthropic 主导并有合作者。借鉴多阶段生成、筛选和人工验证。**ZC-06** 可生成同名接口、桶重导出、零词重叠和无答案等最小反例，再以源码真值核验。**C19** 展示公开样本的数据形状。 [正式论文](https://aclanthology.org/2023.findings-acl.847/) · [PDF](https://aclanthology.org/2023.findings-acl.847.pdf) · [Anthropic 页面](https://www.anthropic.com/research/discovering-language-model-behaviors-with-model-written-evaluations)

### P03 · 实验 · Agentic Property-Based Testing: Finding Bugs Across the Python Ecosystem

Muhammad Maaz、Liam DeVoe、Zac Hatfield-Dodds、Nicholas Carlini，2025，arXiv:2510.09907，NeurIPS 2025 Deep Learning for Code Workshop。Anthropic、MATS 与 Northeastern 合作。重点看从类型与文档识别可验证属性、最小反例和独立验证。**ZC-06** 迁移到自有 fixture 的骨架保真、预算、影响路径和缓存一致性。**C15** 是作者仓。 [论文](https://arxiv.org/abs/2510.09907) · [PDF](https://arxiv.org/pdf/2510.09907) · [Anthropic 文章](https://www.anthropic.com/research/property-based-testing)

### P04 · 实验 · Circuit Tracing: Revealing Computational Graphs in Language Models

Emmanuel Ameisen 等，Anthropic，2025-03-27，官网研究论文。重点看 *Grouping Features into Supernodes*、*Attribution Graph Evaluation* 和 *Appendix: Graph Pruning*。**ZC-05** 可借鉴节点与边分两阶段裁剪、保留对目标贡献最大的路径，再用源码路径保真率验证。原论文的图是模型归因图，**C14** 是配套开源实现。 [论文原文](https://transformer-circuits.pub/2025/attribution-graphs/methods.html) · [开源发布](https://www.anthropic.com/research/open-source-circuit-tracing)

### P05 · 有需求再做 · Clio: Privacy-Preserving Insights into Real-World AI Use

Alex Tamkin 等，Anthropic，2024 年 arXiv 预印本 `2412.13678`。看分层聚类、去标识与最小聚合量。若 **ZC-01/08** 日后需要汇总经授权的导航日志，可用其方式寻找失败模式，并优先在本地汇总粗粒度统计。其对用户话题的保护结果由自己的威胁模型和检查界定。 [论文](https://arxiv.org/abs/2412.13678) · [PDF](https://arxiv.org/pdf/2412.13678) · [Anthropic 解读](https://www.anthropic.com/research/clio)

### P06 · 实验 · Bloom: an open source tool for automated behavioral evaluations

Isha Gupta 等，Anthropic Alignment Science，2025-12-19。以作者公开技术报告为阅读入口。用可配置的行为定义生成场景并保存判定，可为 **ZC-06** 的错误路径与不确定性场景提供生成方法，gold 仍须人工或程序验证。**C16** 是配套代码。 [技术报告](https://alignment.anthropic.com/2025/bloom-auto-evals/) · [Anthropic 发布](https://www.anthropic.com/research/bloom)

## 工程文章、官方文档与 Cookbook

### E01 · 优先 · Introducing Contextual Retrieval

2024-09-19。为段落附加文档相关上下文，分别进入 BM25 与向量检索，结合候选后可再排序。样本含代码库场景，附录按数据集、Top-K、嵌入模型和重排等分层。**ZC-02** 先试本地可重算的结构上下文，再测模型生成上下文及重排的边际收益。上游检索单元和评分口径与 ZoomCockpit 的文件任一命中率不同，收益须重测。对应 **C01/C02**。[Appendix II PDF](https://www-cdn.anthropic.com/5722e7658c9302d8b97a3238de1bb8e6afdf04b9.pdf) [官方原文](https://www.anthropic.com/research/contextual-retrieval)

### E02 · 优先 · Effective context engineering for AI agents

2025-09-29。看 *Context retrieval and agentic search* 与 *Context engineering for long-horizon tasks*。轻量引用保留路径等标识，需要时再展开。**ZC-03/04/08** 把证据坐标和当前读取步骤带在结果里，优先交付首轮小输出。对应 **C07/C18**。 [官方原文](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)

### E03 · 优先 · Writing effective tools for agents — with agents

2025-09-11。看 *Evaluating your tools* 与 *Returning only high-signal information*。迁移可解释的工具结果、摘要与详细展开选项和基于真实任务的工具评测。**ZC-03/04** 应覆盖同名符号、空结果、预算不足与合法路径。对应 **C03/C05/C06**。 [官方原文](https://www.anthropic.com/research/writing-tools-for-agents)

### E04 · 设计参考 · Building effective agents

2024-12-19。看 Appendix 2 里的 ACI 工具设计和编码 agent 示例。**ZC-03/09** 从现有四个原语开始，先验证单轮、短链和失败反馈。对应 **C17**。 [官方原文](https://www.anthropic.com/research/building-effective-agents)

### E05 · 优先 · Demystifying evals for AI agents

2026-01-09。区分 trial、轨迹、grader 和最终 outcome，并比较 pass@k 与 pass^k。**ZC-01/04/06/09** 分开文件命中、实际打开的证据，以及可独立验证的任务结果。对应 **C03/C06/C12**。 [官方原文](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)

### E06 · 优先 · Raising the bar on SWE-bench Verified with Claude 3.5 Sonnet

2025-01-06。起点为修复前的 checkout，结果由测试判定，工具设计据失败轨迹迭代。**ZC-01/04** 可用作 commit 冻结、对照 harness 和验收流程的参考。SWE-bench 是外部基准，本文是 Anthropic 对其应用的报告。 [官方原文](https://www.anthropic.com/research/swe-bench-sonnet)

### E07 · 优先 · Quantifying infrastructure noise in agentic coding evals

2026-02-05。资源配置自身能改变 agentic coding eval 结果。**ZC-01/04** 固定并记录 runner、预热、索引器版本、并发、超时和预算。失败按环境问题与任务失败分别报告。 [官方原文](https://www.anthropic.com/research/infrastructure-noise)

### E08 · 优先 · Equipping agents for the real world with Agent Skills

2025-10-16。把启动时元数据、触发后主文件和按需引用资料分层。**ZC-04** 保持技能入口短而清晰，训练样例和复杂情况放到需要时展开的材料，并以真实调用验证。对应 **C05/C06**。 [官方原文](https://www.anthropic.com/research/equipping-agents-for-the-real-world-with-agent-skills)

### E09 · 设计参考 · Code execution with MCP: Building more efficient agents

2025-11-04。可按需载入工具说明，并在工具侧过滤和合并输出。**ZC-03/09** 迁移分层结果、高信号返回和批量读取已有目标的思路。 [官方原文](https://www.anthropic.com/research/code-execution-with-mcp)

### E10 · 设计参考 · Introducing advanced tool use on the Claude Developer Platform

2025-11-24。Tool Search、Programmatic Tool Calling、tool use examples 是三种独立能力。**ZC-04/09** 优先验证调用说明与清晰示例。C07 的向量示例搜索工具定义，可借其评测思路，代码文件召回实验另用 C01。 [官方原文](https://www.anthropic.com/research/advanced-tool-use)

### E11 · 设计参考 · Prompt engineering for Claude’s long context window

2023-09-23。官方案例把先摘取证据再回答和 few-shot 作为实验变量。**ZC-03/04** 迁移为先读小段可验证源码再推断，针对旧模型和文档任务的结果只作设计背景。 [官方原文](https://www.anthropic.com/news/prompting-long-context)

### E12 · 有需求再做 · Effective harnesses for long-running agents

2025-11-26。初始化和接力会话通过进度文件及 Git 状态交接。**ZC-08** 只考虑可重定位的导航证据与下一次查询，不引入通用 agent 运行器。对应 **C09**。 [官方原文](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)

### E13 · 有需求再做 · The components of agent memory

2026-11-06。区分历史记录的采集、整理、存储和取回。**ZC-08** 将当前源码证据、人工笔记和任务状态明确分离，并给证据设置可验证的版本坐标。对应 **C18**。 [官方原文](https://www.anthropic.com/research/components-of-agent-memory)

### E14 · 有需求再做 · How we built our multi-agent research system

2025-06-13。看搜索策略、工具预算、并行分工和引用子流程。**ZC-09** 先测单 agent 二次查询，只有并行组在相同任务预算下改善结果时才引入。对应 **C10**。 [官方原文](https://www.anthropic.com/research/multi-agent-research-system)

### E15 · 优先 · How Claude Code works in large codebases

2026-05-14。官方叙述强调本地实时源码、字面查找、跟随引用和分层指引，同时指出搜索需要良好的起点。**ZC-02/04/07** 用 live checkout 的 lexical-first 流程做比较，并测索引更新滞后。对应 **C04/C13**。 [官方原文](https://claude.com/resources/articles/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start)

### E16 · 实验 · Knowledge graph construction with Claude

官方 Cookbook。展示关系抽取、别名归一和对 gold 的 precision/recall。**ZC-05/07** 用于评估补充信号和边的证据，LLM 抽取关系的适用域是知识图谱示例。对应 **C11**。 [官方原文](https://platform.claude.com/cookbook/capabilities-knowledge-graph-guide)

### E17 · 有需求再做 · Scaling Managed Agents: Decoupling the brain from the hands

2026-04-08。查看 session、harness、sandbox 三者的边界和持久化历史。**ZC-08** 借鉴事实记录与派生视图分离，变更文件后可重验。 [官方原文](https://www.anthropic.com/research/managed-agents)

### E18 · 优先 · Citations

官方 API 文档。可定位引用的源内容和范围。**ZC-03** 将同一思路落为本地路径、行区间和内容版本，验证引用来自源码，并让模型明确何时应重新读。对应 **C08**。 [官方原文](https://platform.claude.com/docs/en/build-with-claude/citations)

### E19 · 实验 · Open-sourcing circuit tracing tools

2025-05-29。配合 **P04/C14** 读图剪枝实现与可交互的局部子图。**ZC-05** 借鉴算法形状和显示方式，具体边语义与保留标准来自代码导航评测。 [官方原文](https://www.anthropic.com/research/open-source-circuit-tracing)

### E20 · 背景 · Redesigning source control at Anthropic

2026-10-13。源码管理服务的工程案例包含代码搜索。对 **ZC-08** 的工作树身份和记录生命周期提供背景，文章描述涉及 Anthropic 内部系统，做公开实现索引时以有源码的 C09/C18 为准。 [官方原文](https://www.anthropic.com/research/redesigning-source-control)

### E21 · 有需求再做 · Increase web search accuracy and efficiency with dynamic filtering

2026-02-17。在工具侧过滤搜索结果以减少上下文流量。**ZC-09** 可比较结果去重和二阶段证据筛选。网页基准的成绩不计入代码导航。 [官方原文](https://claude.com/resources/articles/improved-web-search-with-dynamic-filtering)

### E22 · 优先 · Eval awareness in Claude Opus 4.6’s BrowseComp performance

2026-03-06。公开研究展示了评测识别和答案污染对测量的影响。**ZC-01** 冻结修复前工作树，隔离 gold 和 grader，并分开开发集与外部留出集。 [官方原文](https://www.anthropic.com/research/eval-awareness-browsecomp)

### E23 · 有需求再做 · Harness design for long-running application development

2026-03-24。重点是工作分段、结构化交接和独立 evaluator。**ZC-08** 借鉴续读资料的持久化，**ZC-04** 借鉴独立盲评。 [官方原文](https://www.anthropic.com/research/harness-design-long-running-apps)

### E24 · 优先 · Reproduce Claude’s agentic search benchmark scores in the Messages API

官方 Cookbook，关注复现实验参数、运行与评分的接口。**ZC-01/09** 可以沿用 runner 的分层，基准换成本地源码任务，并由人工 gold 评分。对应 **C12**。 [官方原文](https://platform.claude.com/cookbook/evals-agentic-search-reproduce-agentic-search-benchmarks)

## 检索与收录口径

检索从 [Anthropic Research](https://www.anthropic.com/research)、[Engineering](https://www.anthropic.com/engineering)、[Alignment Science](https://alignment.anthropic.com/)、[官方站点地图](https://www.anthropic.com/sitemap.xml)、[Claude Cookbook](https://platform.claude.com/cookbook) 和作者仓双向交叉。站点地图中有 217 个单层 Research/Engineering 路径，关键词初筛得到 55 个候选。另从官方文章、出版页和仓库查找未在初筛路径命中的原文与代码。纳入与代码定位、渐进读取、图解释、预算、工具流程或评测直接相关的工作。

外部数据集可用于设计验证。SWE-bench 原论文由其作者团队发表，Anthropic 自有的内容是 **E06** 的评测应用报告。 [SWE-bench 原论文](https://arxiv.org/abs/2310.06770)

论文集以原文链接交付。P01、P02、P03、P05 和 E01 附录均已打开 PDF 核验，P04、P06 使用作者在线正文。OpenReview 的 Bloom PDF 在此次核验时返回访问挑战，技术报告采用可直接阅读的作者页面。
