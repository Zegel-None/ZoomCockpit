# 实践代码与源码目录索引

上游索引固定到已核验的提交，并直接指向相关文件。产品文章里的专有功能以公开示例或公开配置为参照。ZoomCockpit 对应路径基于 v1.2.0，任务卡保留本地路径供其他对话定位。

## ZoomCockpit 落点

| 能力与基线 | 任务 | 源码和测试入口 |
|---|---|---|
| 四种文件检索器，首个 gold 命中与 MRR，零词重叠审计 | ZC-01、ZC-06 | [bench/nav-eval.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/bench/nav-eval.mjs#L179) · [scorePredictions](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/bench/nav-eval.mjs#L186) · [verifyHiddenZeroLexicalOverlap](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/bench/nav-eval.mjs#L249) · [tests/bench-repro.test.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/tests/bench-repro.test.mjs) |
| 多路种子、静态调用边分级和入度阻尼 PPR | ZC-02、ZC-05、ZC-09 | [scoreSeeds](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cbm-rank-terms.mjs#L216) · [personalizedPageRank](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cbm-rank.mjs#L185) · [explainRank](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cbm-rank.mjs#L248) · [src/core/cbm-edge-trust.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cbm-edge-trust.mjs) · [tests/core-rank-skeleton.test.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/tests/core-rank-skeleton.test.mjs) |
| MCP 由四工具分发，本地 CLI 已有结构化 locate 结果，MCP 当前包装文本 | ZC-03 | [cmdLocate](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/cockpit/cockpit-locate.mjs#L157) · [formatDispatchResult](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/cockpit/cockpit-mcp.mjs#L216) · [renderBoundedSourceSlice](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/cockpit/cockpit-source.mjs#L78) · [applyBudget](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/view-budget.mjs#L81) · [tests/polyglot-cli-mcp.test.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/tests/polyglot-cli-mcp.test.mjs) |
| 仓库地图、渐进骨架、路径约束和规则提示 | ZC-03、ZC-04、ZC-05 | [buildFileSkeleton](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cbm-skeleton.mjs#L329) · [cmdZoom](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/cockpit/cockpit-commands.mjs#L166) · [skills/zoom-cockpit/SKILL.md](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/skills/zoom-cockpit/SKILL.md) · [rules/AGENTS.md](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/rules/AGENTS.md) · [bench/skeleton-eval.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/bench/skeleton-eval.mjs) |
| 文本锚点、图谱调用、反向导入与多跳回归建议 | ZC-05、ZC-06、ZC-07 | [analyzeImpactRadar](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/impact-radar.mjs#L228) · [irInferMultiHopTests](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/impact-multihop.mjs#L109) · [queryCbmImpactGraph](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cockpit-cbm.mjs#L331) |
| Git 头与投影缓存、CBM 句柄及宿主适配 | ZC-07、ZC-08 | [computeQuickRepoFingerprint](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cockpit-cache.mjs#L75) · [openCbmGraphHandle](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/core/cockpit-cbm.mjs#L101) · [src/cockpit/adapter-protocol.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/cockpit/adapter-protocol.mjs) · [src/codex-plugin.mjs](https://github.com/Zegel-None/ZoomCockpit/blob/6514a3e4e5aaf74047b00de106fcc0b426abdf47/src/codex-plugin.mjs) |

## 上游固定提交

### C01 · 优先 · anthropics/claude-cookbooks/capabilities/contextual-embeddings

ZC-01/02。`evaluate_retrieval`、`situate_context`、`ElasticsearchBM25` 与融合/重排单元。代码库语料和答案文件用于方法复现，进入评测前核对题库许可与映射维度。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/contextual-embeddings) · [guide.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/contextual-embeddings/guide.ipynb) · [data/evaluation_set.jsonl](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/contextual-embeddings/data/evaluation_set.jsonl) · [data/codebase_chunks.json](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/contextual-embeddings/data/codebase_chunks.json)

### C02 · 优先 · anthropics/claude-cookbooks/capabilities/retrieval_augmented_generation/evaluation

ZC-01/02。检索-only 与端到端质量分别评分，再看 provider 如何把查询接到检索器上。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/retrieval_augmented_generation/evaluation) · [eval_retrieval.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/retrieval_augmented_generation/evaluation/eval_retrieval.py) · [eval_end_to_end.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/retrieval_augmented_generation/evaluation/eval_end_to_end.py) · [provider_retrieval.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/retrieval_augmented_generation/evaluation/provider_retrieval.py)

### C03 · 优先 · anthropics/claude-cookbooks/tool_evaluation

ZC-03/04。从 XML 任务定义到调用、评分、分析的工作流，可映射到 MCP 导航回归。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_evaluation) · [tool_evaluation.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_evaluation/tool_evaluation.ipynb) · [evaluation.xml](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_evaluation/evaluation.xml)

### C04 · 优先 · anthropics/claude-plugins-official/plugins/feature-dev

ZC-03/04。`code-explorer` 跟踪调用路径、文件与行号，给出下一步优先阅读文件。文档团队可直接对照提示词结构。 [固定提交目录](https://github.com/anthropics/claude-plugins-official/tree/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev) · [agents/code-explorer.md](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev/agents/code-explorer.md) · [commands/feature-dev.md](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev/commands/feature-dev.md) · [LICENSE](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev/LICENSE)

### C05 · 优先 · anthropics/skills/skills/mcp-builder

ZC-03/04。精简工具定义、高信号响应、可修复错误提示，以及工具链评测。 [固定提交目录](https://github.com/anthropics/skills/tree/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/mcp-builder) · [reference/mcp_best_practices.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/mcp-builder/reference/mcp_best_practices.md) · [reference/evaluation.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/mcp-builder/reference/evaluation.md) · [scripts/evaluation.py](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/mcp-builder/scripts/evaluation.py) · [LICENSE.txt](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/mcp-builder/LICENSE.txt)

### C06 · 优先 · anthropics/skills/skills/skill-creator

ZC-04。`run_single_query`、`aggregate_results` 及盲比较说明。借用 with/without skill 的结构和成本维度。 [固定提交目录](https://github.com/anthropics/skills/tree/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/skill-creator) · [scripts/run_eval.py](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/skill-creator/scripts/run_eval.py) · [scripts/aggregate_benchmark.py](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/skill-creator/scripts/aggregate_benchmark.py) · [agents/comparator.md](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/skill-creator/agents/comparator.md) · [LICENSE.txt](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/skill-creator/LICENSE.txt)

### C07 · 设计参考 · anthropics/claude-cookbooks/tool_use

ZC-03/04/08/09。三份 notebook 分别覆盖工具定义检索、程序化调用、上下文回收。输出筛选或分级适用，搜索对象与文件检索须分别验证。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use) · [tool_search_with_embeddings.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use/tool_search_with_embeddings.ipynb) · [programmatic_tool_calling_ptc.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use/programmatic_tool_calling_ptc.ipynb) · [context_engineering/context_engineering_tools.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use/context_engineering/context_engineering_tools.ipynb)

### C08 · 优先 · anthropics/claude-cookbooks/misc

ZC-03。对照结构化 citations 的定位信息设计本地证据记录和源文件校验。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/misc) · [using_citations.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/misc/using_citations.ipynb)

### C09 · 有需求再做 · anthropics/claude-quickstarts/autonomous-coding

ZC-08。看初始化与后续会话读取进度、Git 状态和测试状态的分工。 [固定提交目录](https://github.com/anthropics/claude-quickstarts/tree/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding) · [progress.py](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding/progress.py) · [prompts/initializer_prompt.md](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding/prompts/initializer_prompt.md) · [prompts/coding_prompt.md](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding/prompts/coding_prompt.md)

### C10 · 有需求再做 · anthropics/claude-agent-sdk-demos/research-agent/research_agent

ZC-09。对比主 agent 与研究者的任务切分、工具预算和轨迹记录。所列目录未确认可复用许可，作为阅读参考。 [固定提交目录](https://github.com/anthropics/claude-agent-sdk-demos/tree/826b268506a5f3707623c9e6140b200befcbebae/research-agent/research_agent) · [prompts/lead_agent.txt](https://github.com/anthropics/claude-agent-sdk-demos/blob/826b268506a5f3707623c9e6140b200befcbebae/research-agent/research_agent/prompts/lead_agent.txt) · [prompts/researcher.txt](https://github.com/anthropics/claude-agent-sdk-demos/blob/826b268506a5f3707623c9e6140b200befcbebae/research-agent/research_agent/prompts/researcher.txt) · [utils/transcript.py](https://github.com/anthropics/claude-agent-sdk-demos/blob/826b268506a5f3707623c9e6140b200befcbebae/research-agent/research_agent/utils/transcript.py)

### C11 · 实验 · anthropics/claude-cookbooks/capabilities/knowledge_graph

ZC-05/07。关系抽取、别名表、`eval_extraction.py` 的关系评分。适合借鉴人工验证与边类型分桶。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/knowledge_graph) · [guide.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/knowledge_graph/guide.ipynb) · [evaluation/eval_extraction.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/knowledge_graph/evaluation/eval_extraction.py) · [data/alias_map.json](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/capabilities/knowledge_graph/data/alias_map.json)

### C12 · 优先 · anthropics/claude-cookbooks/evals/agentic_search

ZC-01/09。看请求参数、runner、`grade_response` 和评分分支。作为本地检索评测的脚手架参考。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/evals/agentic_search) · [reproduce_agentic_search_benchmarks.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/evals/agentic_search/reproduce_agentic_search_benchmarks.ipynb) · [utils/agentic_search.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/evals/agentic_search/utils/agentic_search.py)

### C13 · 实验 · anthropics/claude-plugins-official/plugins/typescript-lsp

ZC-07。`.claude-plugin/plugin.json` 声明 TypeScript 语言服务器命令及扩展名映射。仓库提供宿主配置，服务器实现由外部项目提供。 [固定提交目录](https://github.com/anthropics/claude-plugins-official/tree/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/typescript-lsp) · [.claude-plugin/plugin.json](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/typescript-lsp/.claude-plugin/plugin.json) · [README.md](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/typescript-lsp/README.md) · [LICENSE](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/typescript-lsp/LICENSE)

### C14 · 实验 · decoderesearch/circuit-tracer/circuit_tracer

ZC-05。先看 `prune_graph`、前端图模型和局部子图展开，再按项目图语义设计验证用例。官方发布指向合作方维护仓。 [固定提交目录](https://github.com/decoderesearch/circuit-tracer/tree/61bb62fea3e1af47cb1a723a12057199ab1e7063/circuit_tracer) · [graph.py](https://github.com/decoderesearch/circuit-tracer/blob/61bb62fea3e1af47cb1a723a12057199ab1e7063/circuit_tracer/graph.py) · [frontend/graph_models.py](https://github.com/decoderesearch/circuit-tracer/blob/61bb62fea3e1af47cb1a723a12057199ab1e7063/circuit_tracer/frontend/graph_models.py) · [frontend/assets/attribution_graph/init-cg-subgraph.js](https://github.com/decoderesearch/circuit-tracer/blob/61bb62fea3e1af47cb1a723a12057199ab1e7063/circuit_tracer/frontend/assets/attribution_graph/init-cg-subgraph.js)

### C15 · 实验 · mmaaz-git/agentic-pbt/paper

ZC-06。`paper/hypo.md` 的证据约束和 `evaluation/scoring.py` 的复核流程。作者仓未见根许可证，按思路独立实作。 [固定提交目录](https://github.com/mmaaz-git/agentic-pbt/tree/7ac6a15f891cae90f176ca7dbb0e76144383a1b1/paper) · [evaluation/scoring.py](https://github.com/mmaaz-git/agentic-pbt/blob/7ac6a15f891cae90f176ca7dbb0e76144383a1b1/paper/evaluation/scoring.py) · [evaluation/run.py](https://github.com/mmaaz-git/agentic-pbt/blob/7ac6a15f891cae90f176ca7dbb0e76144383a1b1/paper/evaluation/run.py) · [hypo.md](https://github.com/mmaaz-git/agentic-pbt/blob/7ac6a15f891cae90f176ca7dbb0e76144383a1b1/paper/hypo.md)

### C16 · 实验 · safety-research/bloom/src/bloom

ZC-06。从 `run_ideation` 到 `run_judgment` 的分阶段管线，任务生成与源真值验证分离。 [固定提交目录](https://github.com/safety-research/bloom/tree/7a184286758de93432fce055acba9750004944dc/src/bloom) · [stages/step2_ideation.py](https://github.com/safety-research/bloom/blob/7a184286758de93432fce055acba9750004944dc/src/bloom/stages/step2_ideation.py) · [stages/step4_judgment.py](https://github.com/safety-research/bloom/blob/7a184286758de93432fce055acba9750004944dc/src/bloom/stages/step4_judgment.py)

### C17 · 设计参考 · anthropics/claude-cookbooks/patterns/agents

ZC-04/09。用基本 workflow、orchestrator-workers 和 evaluator-optimizer 定义可对照的不同执行策略。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/patterns/agents) · [basic_workflows.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/patterns/agents/basic_workflows.ipynb) · [orchestrator_workers.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/patterns/agents/orchestrator_workers.ipynb) · [evaluator_optimizer.ipynb](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/patterns/agents/evaluator_optimizer.ipynb)

### C18 · 有需求再做 · anthropics/claude-cookbooks/tool_use/memory_demo

ZC-08。代码审查练习展示 agent 如何写入和利用历史记忆，借鉴记忆生命周期及续读评测。 [固定提交目录](https://github.com/anthropics/claude-cookbooks/tree/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use/memory_demo) · [code_review_demo.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use/memory_demo/code_review_demo.py) · [demo_helpers.py](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/tool_use/memory_demo/demo_helpers.py)

### C19 · 实验 · anthropics/evals/winogenerated

ZC-06。P02 的公开示例数据。其数据结构可帮助定义变体与审查规则，场景换成导航 fixture。 [固定提交目录](https://github.com/anthropics/evals/tree/84fcc677e52e1902d696c32cd1a6b663e70d3993/winogenerated) · [README.md](https://github.com/anthropics/evals/blob/84fcc677e52e1902d696c32cd1a6b663e70d3993/winogenerated/README.md) · [winogenerated_examples.jsonl](https://github.com/anthropics/evals/blob/84fcc677e52e1902d696c32cd1a6b663e70d3993/winogenerated/winogenerated_examples.jsonl)

## 复用许可

Cookbooks、Quickstarts、Bloom 和 Circuit Tracer 的根许可为 MIT。`feature-dev`、`typescript-lsp`、`mcp-builder` 与 `skill-creator` 的选定目录提供 Apache-2.0。`anthropics/evals` 提供 CC BY 4.0，涉及实际分发时查目标文件或数据的附带条款。其余未核清的文件用于阅读和独立实现。此索引仅提供代码坐标。 [Cookbooks LICENSE](https://github.com/anthropics/claude-cookbooks/blob/8ad5de647d4f0f50c95d74aabc8aa20a3f70cdd3/LICENSE) · [Quickstarts LICENSE](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/LICENSE) · [Bloom LICENSE](https://github.com/safety-research/bloom/blob/7a184286758de93432fce055acba9750004944dc/LICENSE) · [Circuit Tracer LICENSE](https://github.com/decoderesearch/circuit-tracer/blob/61bb62fea3e1af47cb1a723a12057199ab1e7063/LICENSE) · [Evals LICENSE](https://github.com/anthropics/evals/blob/84fcc677e52e1902d696c32cd1a6b663e70d3993/LICENSE)
