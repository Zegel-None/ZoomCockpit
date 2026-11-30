# 五家论文与产品资料

核验日期 2026-11-28。以编码 agent 读取、理解和使用代码的产品流程作为筛选标准。研究项 **A/O/W/D/Q-R** 对应论文或报告，产品项 **A/O/W/D/Q-P** 对应官方工程文章、文档或发布说明。本轮打开了 14 份相关 PDF，原件通过作者或出版方链接提供。代码编号见 [实践代码索引](CODE-INDEX.md)，待证假设见 [开发任务](ROADMAP.md)。

## Anthropic · 即时读取与上下文工程

- **A-R1 · 优先 · Agentic coding and persistent returns to expertise**。Zoe Hitzig 等，2026。研究用约 40 万次 Claude Code 会话构造任务、交互与结果标签，并讨论领域知识、使用行为和成功率的关系。它把任务按人实际在做什么拆开，报告能从轨迹核验的成功证据。用来设计驾驶舱的角色和任务分组，样本是观察性产品数据，不能据此推断驾驶舱会带来收益。 [Anthropic 结果](https://www.anthropic.com/research/claude-code-expertise) · [研究报告 PDF](https://assets.claude.com/433472e34b60db1a52ebf0b8c6600f057b6908c5.pdf)
- **A-R2 · 背景 · How AI Impacts Skill Formation**。Judy Hanwen Shen、Alex Tamkin，arXiv:2601.20245。其随机实验分别测量人员效率、概念理解、读代码和调试。对本项目的用途是提示评测也应将取到正确信息与最终执行分开，具体评分对象为 agent 轨迹和测试结果。 [论文](https://arxiv.org/abs/2601.20245) · [PDF](https://arxiv.org/pdf/2601.20245) · [工程解读](https://www.anthropic.com/research/AI-assistance-coding-skills)
- **A-P1 · 优先 · 长任务如何继续取得上下文**。产品会话观察报告呈现连续任务时长与中断方式，长任务工程文章公开初始化、工作分段、持久交接和独立 evaluator。可借其分段机制测 agent 恢复时必须补读的源码，以及重复注入是否减少。关联 **A-C2**。 [自主性观察](https://www.anthropic.com/research/measuring-agent-autonomy) · [长任务 Harness](https://www.anthropic.com/research/harness-design-long-running-apps) · [跨会话参考实现说明](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)
- **A-P2 · 背景 · 代码查找如何接入下游 agent**。Claude Ship 于 2026-11-23 发布介绍，把发现、策略和修复放到同一 PR 工作流。驾驶舱的直接参考是大型仓库的本地读取方式，以及公开 code-explorer 和 Action 如何通过路径与行段给下一步 agent 提供输入。关联 **A-C1/A-C3**。 [Claude Ship](https://claude.com/resources/articles/introducing-claude-ship) · [面向大型代码库的操作经验](https://claude.com/resources/articles/how-claude-code-works-in-large-codebases-best-practices-and-where-to-start)
- **A-P3 · 实验 · 结构化检索和本地即时读取**。Contextual Retrieval 的分块定位和候选融合可以做排序实验。产品侧的即时读取、按需披露和引用坐标可以单独做流程实验。两者为互补方案。详细 notebook、向量和评估脚本沿用 [上轮专题](../06-Anthropic论文与实践代码索引/CODE-INDEX.md)。 [Contextual Retrieval](https://www.anthropic.com/research/contextual-retrieval) · [Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)

## OpenAI · 从工作产物到任务控制

- **O-R1 · 优先 · SWE-Lancer**。Samuel Miserendino 等，arXiv:2502.12115，2025。用真实自由职业软件任务及历史支付定义任务价值，区分实现与管理决策，使用经工程师核验的端到端测试或历史管理选择。写作先讲任务与现实代价，再讲环境、模型、评分与错误类型。可借其固定任务环境与盲测，平台来源、任务构成和金钱口径有适用边界。关联 **O-C3**。 [论文](https://arxiv.org/abs/2502.12115) · [PDF](https://arxiv.org/pdf/2502.12115) · [发布说明](https://openai.com/index/swe-lancer/)
- **O-R2 · 设计参考 · GDPval**。Tejal Patwardhan 等，arXiv:2510.04374，2025。跨职业收集真实工作产物，按真实任务输入和专家评价评估成果。本项目可借任务采样与事前验收标准来定义 agent 产出的补丁和独立测试结果。 [论文](https://arxiv.org/abs/2510.04374) · [PDF](https://arxiv.org/pdf/2510.04374) · [发布说明](https://openai.com/index/gdpval/)
- **O-P1 · 优先 · 真实任务的评测缺陷**。OpenAI 先审视 SWE-bench Verified，后对另一套编码评测做自动筛查和多人审阅。工作重点是题意与测试一致性、覆盖和污染。建议保留难样本、记录多名校验者的分歧，并隔离人工 gold。 [SWE-bench Verified 审查](https://openai.com/index/why-we-no-longer-evaluate-swe-bench-verified/) · [Separating signal from noise](https://openai.com/index/separating-signal-from-noise-coding-evaluations/)
- **O-P2 · 优先 · 结构化操作与状态协议**。Codex App 提供项目和 worktree 入口，App Server（2026-02-04 文章）用 Thread、Turn 和 Item 封装状态和事件。驾驶舱可用相同分层，让 MCP、CLI 和不同宿主将相同索引证据交给 agent，并从轨迹准确识别已向模型提交的片段。关联 **O-C1**。 [Codex App](https://openai.com/index/introducing-the-codex-app/) · [App Server](https://openai.com/index/unlocking-the-codex-harness/) · [Agent loop](https://openai.com/index/unrolling-the-codex-agent-loop/)
- **O-P3 · 优先 · Agent 的渐进知识入口**。Harness Engineering 用短 AGENTS.md 作目录，将较深资料留在仓库内由 agent 读取。Symphony（2026-04-27）按工单维护独立工作区和执行。可借前者的按需入口及后者的工作树作用域，记录证据究竟来自哪个版本。关联 **O-C2**。 [Harness Engineering](https://openai.com/index/harness-engineering/) · [Symphony](https://openai.com/index/open-source-codex-orchestration-symphony/)

## Amazon/AWS · 意图、理解、结构化动作与验证

- **W-R1 · 优先 · CODESTRUCT: Code Agents over Structured Action Spaces**。Myeongsoo Kim 等，ACL 2026。把代码库表为 AST 实体，用结构化操作及配套读取工具减少文本窗口内的定位摩擦。论文比较不同工具接口在改代码和多轮协助任务上的表现，报告了任务结果和成本。对驾驶舱最直接的比较是固定模型和仓库，用文本工具、符号读取、驾驶舱流程分别跑相同任务。关联 **W-C3**。 [正式论文](https://aclanthology.org/2026.acl-long.607/) · [PDF](https://aclanthology.org/2026.acl-long.607.pdf) · [Amazon Science](https://www.amazon.science/publications/codestruct-code-agents-over-structured-action-spaces)
- **W-R2 · 优先 · CodeAssistBench**。Myeongsoo Kim 等，Amazon Science 收录 2025。将 GitHub issue 转成多轮互动场景，定义迭代式满意条件与对话评分，对照测试结果与过程中是否澄清、满足需求。适合驾驶舱的只读理解、口径调整和追问任务。模拟用户、judge 和程序测试的信号应分别报告。关联 **W-C5**。 [论文](https://www.amazon.science/publications/codeassistbench-cab-dataset-benchmarking-for-multi-turn-chat-based-code-assistance) · [PDF](https://cdn.amazon.science/73/6a/f8d80fc4478daa2244d27ffd7de3/scipub-approval152129-38435889-codeassistbench-cab-dataset-benchmarking-for-multiturn-chatbased-code-assistance.pdf) · [作者仓](https://github.com/amazon-science/CodeAssistBench)
- **W-R3 · 优先 · CoRet: Improved Retriever for Code Editing**。ACL 2025 Short Papers，Amazon Science 收录。检索学习考虑语义、代码结构和调用关系，并测 bug 定位与改代码所需范围。与 Contextual Retrieval 和本仓 PPR 对照时，固定快照、候选域和粒度。本文引用论文，没有把第三方实现当作者代码。 [正式论文](https://aclanthology.org/2025.acl-short.62/) · [PDF](https://aclanthology.org/2025.acl-short.62.pdf) · [Amazon Science](https://www.amazon.science/publications/coret-improved-retriever-for-code-editing)
- **W-R4 · 实验 · CSR-Bench**。Yijia Xiao 等，UC San Diego 与 Amazon 合作，arXiv:2502.06111。把研究仓库部署、依赖和示例运行作为成功标准，记录环境与执行。适合补一个非检索任务「找到项目的可运行入口并验证」。结果不要混入纯导航的文件召回统计。关联 **W-C4**。 [论文](https://arxiv.org/abs/2502.06111) · [PDF](https://arxiv.org/pdf/2502.06111) · [Amazon Science](https://www.amazon.science/publications/csr-bench-benchmarking-llm-agents-in-deployment-of-computer-science-research-repositories)
- **W-P1 · 优先 · KiroBench 与真实任务分布**。2026-11-26 公布内部评测设计，文章报告 300 多项任务，包括理解、重构、测试、环境和命令行。题目可有 outcome verifier 或 rubric judge，并经过验证与筛选。可借工作类别和验证流程，内部数据与分数无法按此公告独立复现。 [KiroBench](https://kiro.dev/blog/kirobench/)
- **W-P2 · 设计参考 · Kiro Specs 与 Crew**。Kiro 将工作梳理为 Requirements、Design、Tasks，Crew（发布介绍 2026-08-04）公开 ACP 和过程事件。Checkpoint 文档区分文件恢复和分叉对话。可借任务范围和工作区版本来约束 agent 读入的范围。Crew 为公开源码，Kiro IDE/CLI 商品实现由官方文档界定。关联 **W-C1/W-C2**。 [Specs](https://kiro.dev/docs/specs/) · [Crew](https://kiro.dev/blog/introducing-kiro-crew/) · [Checkpoint](https://kiro.dev/docs/checkpoints/) · [CLI V3](https://kiro.dev/blog/cli-3/)

## DeepSeek · 预算约束、可验证环境与长期运行

- **D-R1 · 背景 · DeepSeek-Coder-V2**。DeepSeek-AI，arXiv:2406.11931，2024。论文以代码模型能力、语言范围与上下文扩展为对象。适合作为不同模型能力来源，不能用独立代码模型分数推断某种仓库工作流的产品效果。关联 **D-C3**。 [论文](https://arxiv.org/abs/2406.11931) · [PDF](https://arxiv.org/pdf/2406.11931)
- **D-R2 · 优先 · DeepSeek-V3.2**。arXiv:2512.02556，2025。训练描述包含大规模合成的可执行代理环境、任务和评分。可借「每项任务有环境、目标和可验证结果」来生产自有导航题，人工审查保留外部样本。关联 **D-C4**。 [论文](https://arxiv.org/abs/2512.02556) · [PDF](https://arxiv.org/pdf/2512.02556)
- **D-R3 · 实验 · DeepSeek-V4 与 V4.1-Flash**。arXiv:2606.19348、2609.19969，2026。V4 从长上下文运行成本切入，V4.1-Flash 加强 KV cache 压缩及长任务效率，并有合成代理任务章节。可迁移的是报告冷暖延迟、成本、上下文长度与完成度的组合。驾驶舱压缩的是交给工具使用者的源码上下文，KV 压缩位于模型侧。 [V4](https://arxiv.org/abs/2606.19348) · [V4 PDF](https://arxiv.org/pdf/2606.19348) · [V4.1-Flash](https://arxiv.org/abs/2609.19969) · [V4.1 PDF](https://arxiv.org/pdf/2609.19969) · [1017 API 更新](https://api-docs.deepseek.com/news/news261017/)
- **D-P1 · 优先 · DeepSeek Harness 与 Superagent prototype**。公开运行时用插件拼装宿主，将类型化会话事件与模型上下文投影分离。公开原型包含路由、执行和 worker 交接。可借持久坐标和重验流程，减少 agent 续读时重复注入旧内容。关联 **D-C1/D-C2**。 [Harness 架构](https://deepseek-harness.github.io/deepseek-harness/en/reference/) · [原型](https://github.com/deepseek-ai/dsh-superagent-prototype) · [Codex 接入](https://api-docs.deepseek.com/quick_start/agent_integrations/codex/)

## 阿里千问 · 可验证训练、跨宿主执行与时间视图

- **Q-R1 · 优先 · Qwen3-Coder-Next Technical Report**。Qwen Team，Ruisheng Cao 等，arXiv:2603.00729，2026-03。把可执行环境、可验证编码任务与中期训练和强化学习结合，并比较多个代理基准。对本项目可借鉴的是任务和环境如何绑定、怎样用多语言仓检验稳健性。对比时应控制模型、harness、采样与预算。关联 **Q-C4**。 [论文](https://arxiv.org/abs/2603.00729) · [PDF](https://arxiv.org/pdf/2603.00729) · [模型发布](https://huggingface.co/Qwen/Qwen3-Coder-Next)
- **Q-R2 · 背景 · Qwen3 Technical Report**。Qwen Team，arXiv:2505.09388，2025。含代码、推理和 agent 任务评估，提供不同模型表现的参考。选模型做实验时，记录实际版本和是否启用推理，能力报告与 Qwen Code 的工具行为分别衡量。 [论文](https://arxiv.org/abs/2505.09388) · [PDF](https://arxiv.org/pdf/2505.09388)
- **Q-P1 · 优先 · Qwen Code 原生宿主流程**。开源源码覆盖 grep、read、LSP、会话和 ACP。可从同一宿主的原生查找出发，对照增加驾驶舱后的证据发现、消歧和工具往返。时间线设计资料公开了工作区归属、分页和过期状态。关联 **Q-C1/Q-C2/Q-C3**。 [Qwen Code](https://github.com/QwenLM/qwen-code) · [Qwen-Agent](https://github.com/QwenLM/Qwen-Agent) · [Qwen3-Coder 发布](https://qwenlm.github.io/blog/qwen3-coder/)
- **Q-P2 · 背景 · Qwen4-Max 的通用工作交付**。阿里云于 2026-11-16 发布，定位面向工作、创作和研究。公布的长上下文能力可以帮助选择对照组，驾驶舱仍以真实总代价和任务通过率衡量。公开材料是 API 文档和发布说明。 [阿里发布](https://www.alibabacloud.com/en/press-room/alibaba-unveils-qwen4-max) · [Model Studio 文档](https://www.alibabacloud.com/help/en/model-studio/qwen4-max)

## 五种写法与本项目的证据

| 来源 | 文章靠什么说服读者 | ZoomCockpit 需要给出的证据 |
|---|---|---|
| Anthropic 的 A-R1/A-P3 | 先从实际交互定义任务，再比较上下文如何到达模型 | 测 agent 有没有取得完成任务所需的代码，记录工具输出和实际上屏的源码 |
| OpenAI 的 O-R1/O-R2 | 从有真实价值的任务起步，用独立测试和专家评审看完成的产物 | 用冻结任务和独立测试区分检索改善与编码结果改善 |
| AWS 的 W-R1/W-R2/W-P1 | 明确改变了哪个工具接口，配合真正需要多轮交互的工作分类和多种验收 | 对比相同模型下的文本、符号与渐进导航。测 agent 在多步任务里实际获得的必要代码 |
| DeepSeek 的 D-R2/D-R3 | 解释技术改动解决的成本或能力瓶颈，报告预算与任务结果，并列配置和消融 | 画证据覆盖对读取成本、延迟的曲线。分别量化索引、PPR、骨架与按需源码的贡献 |
| 千问的 Q-R1 | 描述可执行任务和验证器如何构建，说明模型与评测环境，并比较不同基准 | 为每个产品任务附固定快照、判断规则和复现方式，验证收益能否跨语言、宿主和模型重复 |

## 独立研究对照

这几项补强 agent 取上下文的证据，作者或研究归属独立于上表的五家公司。

- **ContextBench**。Han Li 等，arXiv:2602.05892。对 8 种语言的代码任务标注 gold context，用 agent 轨迹测文件、行或上下文范围，区分探索和实际使用。适合外部测量 agent 读哪些文件和代码行。使用时先对齐 gold 的粒度和充分条件。 [论文](https://arxiv.org/abs/2602.05892) · [项目](https://contextbench.github.io/)
- **Agent Retrieval Bench**。Bowen Qin、Yi Xie，arXiv:2607.24882。固定基础提交，涵盖从堆栈找代码、从编辑找波及面、找测试、无答案及反事实对照。适合测试小预算下定位到必要文件及该拒绝猜测时的行为。 [论文](https://arxiv.org/abs/2607.24882)
- **Evaluating AGENTS.md**。Thibaud Gloaguen 等，arXiv:2602.11988。对仓级上下文说明做受控检验，论文报告其设置下概览并未带来普遍收益。将短指引、仓库概览与按需工具作为对照，观察实际输入成本和任务通过。 [论文](https://arxiv.org/abs/2602.11988)
- **How Should Agents See Code?**。Melika Sepidband 等，arXiv:2611.07286。把 AST、调用图、模块图、文档搜索和混合地图作为工具变量。论文相关工作需纳入这一相近方向，并说明 ZoomCockpit 的任务预算、动态展开、真源验证及外部测量如何构成自己的可检验贡献。 [论文](https://arxiv.org/abs/2611.07286)
- **The Missing Complement / SERBench**。Zhexi Feng 等，arXiv:2609.20050。给定 agent 已经看到的片段，按集合评分检索是否补齐所有缺失的证据。这与驾驶舱要解决的「当前这一步还要读什么」直接相邻。论文可用于设计已读集合与缺失证据的对照，并检验重复读取和预算下的集合覆盖。 [论文](https://arxiv.org/abs/2609.20050) · [作者仓](https://github.com/LordTARN1SHED/SERBench)

## 阅读边界

材料来自五家官网、研究 PDF、arXiv、ACL Anthology 和作者/厂商仓库。正式论文、内部或观察性评测、商品文档和开源例程各保留原有证据等级。选材覆盖会改变导航、理解、交接、验收和产品度量的做法，未按模型排行榜覆盖全部发布。上游每项收益都保留在其任务、模型和预算范围内。
