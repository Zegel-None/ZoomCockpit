# Agent 实践代码与上下文状态索引

本页固定到实际打开并核验的 Git 提交。优先找 agent 的上下文入口、工具输入输出、源码读取与评测轨迹。工作区、会话时间和恢复只用于判断哪些代码需要重新获取。商品正式发布与论文发表另见 [研究资料](RESEARCH.md)。复用前以各目录许可及附带材料条款为准。

## 先看工具与状态

| 对象 | 公开做法 | 对 agent 取上下文的验证问题 |
|---|---|---|
| **按需读代码** | Qwen Code 提供 grep/read/LSP，AWS CodeStruct 提供 readCode 与 filemap，Anthropic 的 code-explorer 追踪路径和行号。Q-C1、W-C3、A-C1 | 同一 agent 在同预算下实际读了多少必要、无关或重复源码 |
| **工具轨迹** | Codex App Server 用 Thread、Turn、Item，Kiro Crew 将工具来源与结果作为独立事件，Qwen 有具体的轨迹投影实现。O-C1、W-C2、Q-C2 | 评测器能否从轨迹区分候选、实际返回的源码和独立测试结果 |
| **会话重放与分叉** | DeepSeek Harness 用追加型会话事件派生模型视图，并对冷历史分叉做测试。Kiro 区分会话分叉与工作区回退。D-C1、W-P2 | 重放能否得到相同的有效源码坐标，分叉后能否识别父版本 |
| **实际代码的时间点** | Symphony 保存每工单的独立工作区，Qwen 的恢复设计保留已完成工具调用的收据，Codex 协议提供带历史投影的线程。O-C2、Q-C2、O-C1 | 在同提交的不同工作树、未提交改动、重命名和分支切换后，能否判断证据是否要重新取得 |
| **跨轮接力** | Anthropic 的长任务样例保存测试清单和进度，DeepSeek 原型有 worker 交接。A-C2、D-C2 | 下一轮或另一 agent 能否少重复读取，迅速补齐失效的证据 |

即时事件、派生视图、代码快照、会话 checkpoint 各有不同语义。可先在 ZoomCockpit 结果里携带 `workspaceId`、任务、来源、行段与内容指纹，读时校验，再按需取得最新源码。

## ZoomCockpit 本地落点

| 方向 | 基线入口 | 交接任务 |
|---|---|---|
| 任务和评测 | `bench/nav-eval.mjs`、`bench/datasets/`、`tests/bench-repro.test.mjs` | PRD-01 |
| 证据输出 | `src/cockpit/cockpit-locate.mjs`、`src/cockpit/cockpit-mcp.mjs`、`src/cockpit/cockpit-source.mjs`、`src/core/impact-radar.mjs` | PRD-02 |
| 宿主与入口选择 | `src/cockpit/adapter-protocol.mjs`、`skills/zoom-cockpit/SKILL.md`、`tests/polyglot-cli-mcp.test.mjs` | PRD-03 |
| 缓存和工作区身份 | `src/core/cockpit-cache.mjs`、`src/core/cockpit-cbm.mjs` | PRD-04 |
| 排序、图谱、符号骨架 | `src/core/cbm-rank-terms.mjs`、`src/core/cbm-rank.mjs`、`src/core/cbm-skeleton.mjs`、`tests/core-rank-skeleton.test.mjs` | PRD-05 |

## Anthropic

### A-C1 · 优先 · anthropics/claude-plugins-official/plugins/feature-dev

**PRD-02/03**。勘察入口、追踪执行链，给后续 agent 提供优先读的源码文件和行号。 固定提交日期为 2026-11-25。 [固定提交目录](https://github.com/anthropics/claude-plugins-official/tree/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev) · [agents/code-explorer.md](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev/agents/code-explorer.md) · [commands/feature-dev.md](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev/commands/feature-dev.md) · [plugins/feature-dev/LICENSE](https://github.com/anthropics/claude-plugins-official/blob/0fbfda5a91f4adc311daca25acc99132f40f0b6e/plugins/feature-dev/LICENSE)

### A-C2 · 实验 · anthropics/claude-quickstarts/autonomous-coding

**PRD-04**。初始化与后续会话分工，使用测试清单和进度文件恢复工作。 固定提交日期为 2026-11-06。 [固定提交目录](https://github.com/anthropics/claude-quickstarts/tree/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding) · [progress.py](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding/progress.py) · [prompts/initializer_prompt.md](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding/prompts/initializer_prompt.md) · [prompts/coding_prompt.md](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/autonomous-coding/prompts/coding_prompt.md) · [LICENSE](https://github.com/anthropics/claude-quickstarts/blob/4a4224bdf0e9cfb3332167b69c90457403813625/LICENSE)

### A-C3 · 优先 · anthropics/claude-code-action/examples

**PRD-02**。可读的 GitHub Action 用例，比较分析结果、测试失败与评审如何被放回协作入口。 固定提交日期为 2026-11-25。 [固定提交目录](https://github.com/anthropics/claude-code-action/tree/4411a9e9b0283becf4b924f7bce360fd7756c78c/examples) · [manual-code-analysis.yml](https://github.com/anthropics/claude-code-action/blob/4411a9e9b0283becf4b924f7bce360fd7756c78c/examples/manual-code-analysis.yml) · [pr-review-comprehensive.yml](https://github.com/anthropics/claude-code-action/blob/4411a9e9b0283becf4b924f7bce360fd7756c78c/examples/pr-review-comprehensive.yml) · [test-failure-analysis.yml](https://github.com/anthropics/claude-code-action/blob/4411a9e9b0283becf4b924f7bce360fd7756c78c/examples/test-failure-analysis.yml) · [LICENSE](https://github.com/anthropics/claude-code-action/blob/4411a9e9b0283becf4b924f7bce360fd7756c78c/LICENSE)

## OpenAI

### O-C1 · 优先 · openai/codex/codex-rs

**PRD-02/04**。App Server 把 Thread、Turn、Item 及历史投影作为可消费接口，适合对照事件与界面分离。 固定提交日期为 2026-11-27。 [固定提交目录](https://github.com/openai/codex/tree/18c09f20ce44d9e2dfb3c77b49a5800231c5ad47/codex-rs) · [app-server/README.md](https://github.com/openai/codex/blob/18c09f20ce44d9e2dfb3c77b49a5800231c5ad47/codex-rs/app-server/README.md) · [app-server-protocol/src/protocol/v2/item.rs](https://github.com/openai/codex/blob/18c09f20ce44d9e2dfb3c77b49a5800231c5ad47/codex-rs/app-server-protocol/src/protocol/v2/item.rs) · [app-server-protocol/src/protocol/thread_history_projection.rs](https://github.com/openai/codex/blob/18c09f20ce44d9e2dfb3c77b49a5800231c5ad47/codex-rs/app-server-protocol/src/protocol/thread_history_projection.rs) · [LICENSE](https://github.com/openai/codex/blob/18c09f20ce44d9e2dfb3c77b49a5800231c5ad47/LICENSE)

### O-C2 · 有需求再做 · openai/symphony

**PRD-04**。规格、调度器与任务工作区实现。具体看非终态任务如何继续、失败如何重试、工作区怎样归属。 固定提交日期为 2026-09-15。 [固定提交目录](https://github.com/openai/symphony/tree/be10a1b79df723d6d7612b5651c8522704dafb2e) · [SPEC.md](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/SPEC.md) · [elixir/lib/symphony_elixir/orchestrator.ex](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/lib/symphony_elixir/orchestrator.ex) · [elixir/lib/symphony_elixir/workspace.ex](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/lib/symphony_elixir/workspace.ex) · [LICENSE](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/LICENSE)

### O-C3 · 优先 · openai/frontier-evals/project/swelancer

**PRD-01**。真实任务的固定环境、评测运行指引及独立许可。 固定提交日期为 2026-10-12。 [固定提交目录](https://github.com/openai/frontier-evals/tree/b78dab1da774a6456b1ed9c48c9ff194ee3ff36d/project/swelancer) · [README.md](https://github.com/openai/frontier-evals/blob/b78dab1da774a6456b1ed9c48c9ff194ee3ff36d/project/swelancer/README.md) · [Dockerfile_x86_per_task](https://github.com/openai/frontier-evals/blob/b78dab1da774a6456b1ed9c48c9ff194ee3ff36d/project/swelancer/Dockerfile_x86_per_task) · [LICENSE.md](https://github.com/openai/frontier-evals/blob/b78dab1da774a6456b1ed9c48c9ff194ee3ff36d/project/swelancer/LICENSE.md)

## Amazon/AWS

### W-C1 · 优先 · kirodotdev/KiroCrew

**PRD-01/03**。该上游技能面向解释。驾驶舱借用案例、触发判断和可复跑评分来测试 agent 的工具入口。 固定提交日期为 2026-11-27。 [固定提交目录](https://github.com/kirodotdev/KiroCrew/tree/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc) · [src/kiro_crew/builtin_skills/explain-for/SKILL.md](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/src/kiro_crew/builtin_skills/explain-for/SKILL.md) · [evals/explain-for/cases.json](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/evals/explain-for/cases.json) · [evals/explain-for/run_evals.py](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/evals/explain-for/run_evals.py) · [LICENSE](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/LICENSE)

### W-C2 · 实验 · kirodotdev/KiroCrew

**PRD-04**。上下文管理、工具调用来源与结果事件可独立追溯。 固定提交日期为 2026-11-27。 [固定提交目录](https://github.com/kirodotdev/KiroCrew/tree/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc) · [docs/architecture/context-management.md](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/docs/architecture/context-management.md) · [src/kiro_crew/acp/_dispatch_parts/tool_call_provenance.py](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/src/kiro_crew/acp/_dispatch_parts/tool_call_provenance.py) · [src/kiro_crew/acp/_dispatch_parts/tool_result_events.py](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/src/kiro_crew/acp/_dispatch_parts/tool_result_events.py) · [LICENSE](https://github.com/kirodotdev/KiroCrew/blob/b3decb4fbc9e70fb6f28646bc398c2a10b54a4cc/LICENSE)

### W-C3 · 优先 · amazon-science/CodeStruct

**PRD-03/05**。从论文到可复现实验、基于结构的读取和文件地图。 固定提交日期为 2026-04-16。 [固定提交目录](https://github.com/amazon-science/CodeStruct/tree/d89efa473754f455d38ab47b4dc938cfc8334a0d) · [REPRODUCE.md](https://github.com/amazon-science/CodeStruct/blob/d89efa473754f455d38ab47b4dc938cfc8334a0d/REPRODUCE.md) · [SWE-agent/tools/ast_read/bin/readCode](https://github.com/amazon-science/CodeStruct/blob/d89efa473754f455d38ab47b4dc938cfc8334a0d/SWE-agent/tools/ast_read/bin/readCode) · [SWE-agent/tools/filemap/bin/filemap](https://github.com/amazon-science/CodeStruct/blob/d89efa473754f455d38ab47b4dc938cfc8334a0d/SWE-agent/tools/filemap/bin/filemap) · [SWE-agent/config/default_with_readcode.yaml](https://github.com/amazon-science/CodeStruct/blob/d89efa473754f455d38ab47b4dc938cfc8334a0d/SWE-agent/config/default_with_readcode.yaml) · [LICENSE](https://github.com/amazon-science/CodeStruct/blob/d89efa473754f455d38ab47b4dc938cfc8334a0d/LICENSE)

### W-C4 · 实验 · amazon-science/CSR-Bench

**PRD-01**。把理解或准备陌生仓库的工作落到可执行环境和脚本。 固定提交日期为 2025-07-23。 [固定提交目录](https://github.com/amazon-science/CSR-Bench/tree/b95a735b2dabefa5973adad8b22b94a6d28ec5f5) · [README.md](https://github.com/amazon-science/CSR-Bench/blob/b95a735b2dabefa5973adad8b22b94a6d28ec5f5/README.md) · [main.py](https://github.com/amazon-science/CSR-Bench/blob/b95a735b2dabefa5973adad8b22b94a6d28ec5f5/main.py)

### W-C5 · 优先 · amazon-science/CodeAssistBench

**PRD-01/03**。多轮任务生成、运行及评分条件的作者实现，可参照其区分验收和用户满意的方式。 固定提交日期为 2026-04-15。 [固定提交目录](https://github.com/amazon-science/CodeAssistBench/tree/67925cdb3fcc96c72bc264249fbd334a53351924) · [docs/DATA_PIPELINE.md](https://github.com/amazon-science/CodeAssistBench/blob/67925cdb3fcc96c72bc264249fbd334a53351924/docs/DATA_PIPELINE.md) · [examples/run_iterative_evaluation.py](https://github.com/amazon-science/CodeAssistBench/blob/67925cdb3fcc96c72bc264249fbd334a53351924/examples/run_iterative_evaluation.py) · [prompts/judge/system_prompt.md](https://github.com/amazon-science/CodeAssistBench/blob/67925cdb3fcc96c72bc264249fbd334a53351924/prompts/judge/system_prompt.md) · [LICENSE](https://github.com/amazon-science/CodeAssistBench/blob/67925cdb3fcc96c72bc264249fbd334a53351924/LICENSE)

## DeepSeek

### D-C1 · 优先 · deepseek-ai/deepseek-harness

**PRD-02/04**。核心插件、上下文可见视图、持久化与会话分叉。一起核对文档和分叉测试。 固定提交日期为 2026-11-22。 [固定提交目录](https://github.com/deepseek-ai/deepseek-harness/tree/4b399c39a6d1479cd84ca591b4d7c88e24d38a96) · [packages/core/README.md](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/core/README.md) · [docs/subsystems/session.md](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/docs/subsystems/session.md) · [docs/subsystems/compaction.md](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/docs/subsystems/compaction.md) · [packages/api/session-controller/tests/session-fork.host.spec.ts](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/packages/api/session-controller/tests/session-fork.host.spec.ts) · [LICENSE](https://github.com/deepseek-ai/deepseek-harness/blob/4b399c39a6d1479cd84ca591b4d7c88e24d38a96/LICENSE)

### D-C2 · 有需求再做 · deepseek-ai/dsh-superagent-prototype

**PRD-04**。长期工作原型把任务路由、执行、交接和外部事件入口分开。 固定提交日期为 2026-10-31。 [固定提交目录](https://github.com/deepseek-ai/dsh-superagent-prototype/tree/8c32a9dc5d72c033816c6a8110b37f40cf94fba4) · [docs/001-domain.md](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/001-domain.md) · [docs/007-architecture.md](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/docs/007-architecture.md) · [prompts/handoff-worker.md](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/prompts/handoff-worker.md) · [src/sources/github.ts](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/src/sources/github.ts) · [LICENSE](https://github.com/deepseek-ai/dsh-superagent-prototype/blob/8c32a9dc5d72c033816c6a8110b37f40cf94fba4/LICENSE)

### D-C3 · 背景 · deepseek-ai/DeepSeek-Coder-V2

**PRD-05**。编码模型使用方法与模型许可。作为共用评测的供给来源。 固定提交日期为 2025-11-11。 [固定提交目录](https://github.com/deepseek-ai/DeepSeek-Coder-V2/tree/a2b4e0a25b5dab1ee87e8080f76e4512b0725b7b) · [README.md](https://github.com/deepseek-ai/DeepSeek-Coder-V2/blob/a2b4e0a25b5dab1ee87e8080f76e4512b0725b7b/README.md) · [LICENSE-MODEL](https://github.com/deepseek-ai/DeepSeek-Coder-V2/blob/a2b4e0a25b5dab1ee87e8080f76e4512b0725b7b/LICENSE-MODEL) · [LICENSE-CODE](https://github.com/deepseek-ai/DeepSeek-Coder-V2/blob/a2b4e0a25b5dab1ee87e8080f76e4512b0725b7b/LICENSE-CODE)

### D-C4 · 实验 · deepseek-ai/DeepSeek-V3.2

**PRD-01/05**。模型调用及推理示例。训练环境的全面可复现性以论文和发布仓公开资料为限。 固定提交日期为 2025-11-18。 [固定提交目录](https://github.com/deepseek-ai/DeepSeek-V3.2/tree/87e509a2e5a100d221c97df52c6e8be7835f0057) · [README.md](https://github.com/deepseek-ai/DeepSeek-V3.2/blob/87e509a2e5a100d221c97df52c6e8be7835f0057/README.md) · [inference/README.md](https://github.com/deepseek-ai/DeepSeek-V3.2/blob/87e509a2e5a100d221c97df52c6e8be7835f0057/inference/README.md) · [LICENSE](https://github.com/deepseek-ai/DeepSeek-V3.2/blob/87e509a2e5a100d221c97df52c6e8be7835f0057/LICENSE)

## 阿里千问

### Q-C1 · 优先 · QwenLM/qwen-code

**PRD-03/05**。原生词法查找、按范围读文件、LSP 一并对照，在同一宿主里测驾驶舱增量。 固定提交日期为 2026-11-28。 [固定提交目录](https://github.com/QwenLM/qwen-code/tree/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a) · [packages/core/src/tools/grep.ts](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/packages/core/src/tools/grep.ts) · [packages/core/src/tools/read-file.ts](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/packages/core/src/tools/read-file.ts) · [packages/core/src/lsp/native-lsp-service.ts](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/packages/core/src/lsp/native-lsp-service.ts) · [LICENSE](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/LICENSE)

### Q-C2 · 实验 · QwenLM/qwen-code

**PRD-04**。从时间线投影、会话控制面、恢复设计到压缩。设计文档和源码各自佐证实际功能边界。 固定提交日期为 2026-11-28。 [固定提交目录](https://github.com/QwenLM/qwen-code/tree/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a) · [docs/design/2026-11-02-channel-events-timeline.zh-CN.md](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/docs/design/2026-11-02-channel-events-timeline.zh-CN.md) · [packages/web-shell/client/trajectory/buildTimeline.ts](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/packages/web-shell/client/trajectory/buildTimeline.ts) · [docs/design/2026-10-22-managed-checkpoint-recovery.zh-CN.md](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/docs/design/2026-10-22-managed-checkpoint-recovery.zh-CN.md) · [packages/acp-bridge/src/session-control-plane.ts](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/packages/acp-bridge/src/session-control-plane.ts) · [packages/core/src/services/chatCompressionService.ts](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/packages/core/src/services/chatCompressionService.ts) · [LICENSE](https://github.com/QwenLM/qwen-code/blob/add9dd8e3b7f7af8f5ae60ee38ef7cfdafff186a/LICENSE)

### Q-C3 · 有需求再做 · QwenLM/Qwen-Agent

**PRD-04**。上层 agent 放置历史与知识检索的另一种实现，用读写边界和用例做对照。 固定提交日期为 2026-03-04。 [固定提交目录](https://github.com/QwenLM/Qwen-Agent/tree/31a4d36d123688581a9e9744427272b33ce940e0) · [qwen_agent/memory/memory.py](https://github.com/QwenLM/Qwen-Agent/blob/31a4d36d123688581a9e9744427272b33ce940e0/qwen_agent/memory/memory.py) · [tests/memory/test_memory.py](https://github.com/QwenLM/Qwen-Agent/blob/31a4d36d123688581a9e9744427272b33ce940e0/tests/memory/test_memory.py) · [LICENSE](https://github.com/QwenLM/Qwen-Agent/blob/31a4d36d123688581a9e9744427272b33ce940e0/LICENSE)

### Q-C4 · 背景 · QwenLM/Qwen3-Coder

**PRD-05**。代码模型发布物和复现入口。Qwen Code 的运行时代码见 Q-C1/Q-C2。 固定提交日期为 2026-03-24。 [固定提交目录](https://github.com/QwenLM/Qwen3-Coder/tree/33bc6aabd7791ad7b32f7e92104f11f2359ba890) · [README.md](https://github.com/QwenLM/Qwen3-Coder/blob/33bc6aabd7791ad7b32f7e92104f11f2359ba890/README.md)

## 独立评测实践

- **X-C1 · EuniAI/ContextBench**。用 agent 轨迹计量实际读过的代码，参考评测入口、轨迹解析和命中指标。 [contextbench/evaluate.py](https://github.com/EuniAI/ContextBench/blob/1436c28a8eb95496da4ea69ad458b9f8a8eb7d61/contextbench/evaluate.py) · [contextbench/metrics/compute.py](https://github.com/EuniAI/ContextBench/blob/1436c28a8eb95496da4ea69ad458b9f8a8eb7d61/contextbench/metrics/compute.py) · [contextbench/parsers/trajectory.py](https://github.com/EuniAI/ContextBench/blob/1436c28a8eb95496da4ea69ad458b9f8a8eb7d61/contextbench/parsers/trajectory.py)
- **X-C2 · eyuansu62/agent-retrieval-bench**。参考无 gold、反事实对照、上下文预算与 agent 检索评分。 [src/agent_retrieval_bench/agentic_eval.py](https://github.com/eyuansu62/agent-retrieval-bench/blob/9e4d68937f29d5967afd62f4f6a24c1478298133/src/agent_retrieval_bench/agentic_eval.py) · [src/agent_retrieval_bench/abstention.py](https://github.com/eyuansu62/agent-retrieval-bench/blob/9e4d68937f29d5967afd62f4f6a24c1478298133/src/agent_retrieval_bench/abstention.py) · [src/agent_retrieval_bench/context_cost.py](https://github.com/eyuansu62/agent-retrieval-bench/blob/9e4d68937f29d5967afd62f4f6a24c1478298133/src/agent_retrieval_bench/context_cost.py)
- **X-C3 · LordTARN1SHED/SERBench**。按 agent 已知与缺失证据评分，参考候选集合的充分性、源码来源与预算。 [docs/EVALUATION.md](https://github.com/LordTARN1SHED/SERBench/blob/8c27a88e48dcbcd4a5745573c95937a4740f4406/docs/EVALUATION.md) · [schemas/prediction.schema.json](https://github.com/LordTARN1SHED/SERBench/blob/8c27a88e48dcbcd4a5745573c95937a4740f4406/schemas/prediction.schema.json) · [src/serbench/_reference_scorer.py](https://github.com/LordTARN1SHED/SERBench/blob/8c27a88e48dcbcd4a5745573c95937a4740f4406/src/serbench/_reference_scorer.py)

## 公开范围核对

KiroBench 为内部基准，CodeAssistBench、CSR-Bench 和 Kiro Crew 是另外的公开工作。Claude Code Action 为公开集成样例，Claude Ship 为产品资料。OpenAI 的仓库覆盖 Codex CLI、App Server 与 Symphony。DeepSeek 和千问的开源模型材料与开源宿主分列。CSR-Bench 和 Qwen3-Coder 索引的 Git 仓根目录未检出许可证文件，引用方式按具体发布物核验。
