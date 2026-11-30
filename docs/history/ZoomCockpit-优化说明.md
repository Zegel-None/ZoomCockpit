# ZoomCockpit 本轮优化说明

这轮优化把编码 Agent 的导航拆成几件可单独调用的事。先找候选文件，再取得所需符号或源码行段。改代码前查看可追溯的调用方和测试，跟进任务只补齐缺少的源码。收益最明确的是**少传候选、少做一次符号定位、少重复读取，以及补出旧版漏掉的间接测试**。这些能力已集成到本地分支 `work/zoom-cockpit-agent-navigation`，基线 `6514a3e`，交付提交 `8d7193c`。新增入口按需启用。 [项目用法](../ZoomCockpit-evidence-dev/README.md)

## 代码改了什么

| 改动 | Agent 实际拿到什么 | 验证结果 |
| --- | --- | --- |
| **紧凑找文件和读源码** | `locate --compact` 返回候选路径、分数和命中依据。`zoom --skeleton --compact` 返回符号与行段。`zoom --source --compact` 读取工作树中的实时源码，可校验文件指纹。预算省略、坐标越界、文件变化和索引不可用都有可区分的状态。 | 内置 24 题的 Top 5 必需文件覆盖均为 100%。候选工具平均输出估算由 606.0 降到 197.5 Token，约少 **67%**。 |
| **一次读到已知符号** | 知道文件和精确符号名时，`zoom --source --compact --symbol` 直接定位并读源码。返回实时源码、实际行号和指纹，也可同时发证据 ID。遇到同名候选或索引过期时给出明确状态，整段超预算时可根据坐标缩小范围。 | Hono 和 HTTPX 四个符号的 20 组配对取得相同源码、行号、指纹和证据 ID。每组从 **2 次工具调用降到 1 次**，MCP 请求和响应合计估算少 163–190 Token。 |
| **复用已读源码** | `evidenceId` 用于校验同一工作树中的文件、行段和文件版本。源码仍在上下文且版本一致时只返回 `unchanged`。文件发生变化时，可在同文件内查找唯一的原片段并返回新坐标，或按精确符号重新定位并读取。 | Hono 两文件试验中，复用组第二轮保留了已读的 17 行，只交付新文件的 3 行。全量重读组交付了 20 行，两组均读齐并答对。 |
| **让影响面能指导验证** | `impact --compact` 在预算内列出调用方、相关测试、关系依据和可用的验证命令。反向导入链可接一条来自测试的调用边，并标为 `test_call_path`。 | 在 650 工具 Token 的估算预算内找到了旧版漏掉的 HTTPX `tests/test_decoders.py`。实际运行 `test_gzip`，确认 `Response.iter_bytes` 到达了解码器的 `decode` 和 `flush`。 |
| **减少索引重复开销** | 一次紧凑定位内共用图谱索引及工作树校验。骨架基准遍历复用同一索引。紧凑检索给 BM25 同分条目增加文件路径排序键。 | 暖缓存紧凑定位的中位耗时，Hono 由 28.49 降到 19.69 ms，HTTPX 由 10.82 降到 5.74 ms，候选 JSON 完全一致。两次独立建索引也得到一致的候选 JSON 和排序。 |
| **细化 Agent 的读取与评测** | 技能规则支持从已知路径或精确字面量直接读起，未知实现再定位，按需调用 `brief`。轨迹把候选命中、实际交付源码、无关或重复读取、首次取证时间，以及修改测试结果分别记录。 | 保留了原生搜索和行读、旧版驾驶舱、紧凑符号版的逐题对照。另抽查四类任务的 12 个有效试次，54 个工具响应均匹配宿主完成事件和同轮后续输入用量。两种取证评分逐项一致。 |

已知入口文件时，`locate --compact --anchor <file>` 可把候选限定到该文件的出向依赖。跨轮恢复可显式选择 `--relocate-identical` 或 `--recover-symbol`。工作树切换、片段不唯一或原始源码已从上下文丢失时，需要重新取证。上述工具能力已接入 CLI、stdio MCP 和 DSH。 [接口与用法](../ZoomCockpit-evidence-dev/README.md)

代码入口见 [候选定位](../ZoomCockpit-evidence-dev/src/cockpit/cockpit-locate.mjs)、[源码与符号读取](../ZoomCockpit-evidence-dev/src/cockpit/cockpit-source.mjs)、[证据 ID](../ZoomCockpit-evidence-dev/src/cockpit/cockpit-evidence.mjs)、[影响面](../ZoomCockpit-evidence-dev/src/cockpit/cockpit-impact.mjs) 和 [轨迹评分](../ZoomCockpit-evidence-dev/bench/TRACE-EVAL.md)。主要试验记录见 [一次读符号](04-待补外部实验脚手架/agent-pilot/pilot-exact-symbol-read.json)、[索引提速](04-待补外部实验脚手架/agent-pilot/pilot-request-snapshot-after.json)、[跨轮补读](04-待补外部实验脚手架/agent-pilot/pilot-evidence-v3-partial-reuse.json) 和 [解码器测试轨迹](04-待补外部实验脚手架/agent-pilot/pilot-decoder-test-trace.json)。

## 哪些收益已经测到

- **工具输出和模型输入分别计量。** 上表中的候选压缩、单次符号读取和 650 Token 影响面预算来自本地工具文本估算。Hono 的两文件复用试验里，第二轮模型实际输入由 32,561 降到 32,543 Token，耗时由 3.94 降到 3.86 秒。少重传 17 行可以确认，整轮成本差异很小。这只是一组真实 Agent 对照。 [重读轨迹](04-待补外部实验脚手架/agent-pilot/pilot-evidence-v3-partial-read.json) · [复用轨迹](04-待补外部实验脚手架/agent-pilot/pilot-evidence-v3-partial-reuse.json)
- **索引优化的收益集中在重复工作。** Hono 和 HTTPX 的整仓骨架基准遍历耗时分别从 5,094 降到 172 ms、从 161 降到 32 ms，压缩率和导出保留率一致。初次建索引仍有单独开销，该次对照约为 17.45 秒和 6.23 秒。 [修改前](04-待补外部实验脚手架/agent-pilot/pilot-request-snapshot-before.json) · [修改后](04-待补外部实验脚手架/agent-pilot/pilot-request-snapshot-after.json) · [冷启动](04-待补外部实验脚手架/agent-pilot/pilot-request-snapshot-cold.json)
- **测试漏检有所修复。** Hono 表单和 HTTPX 客户端案例在同一预算内同时保留了调用方和测试。HTTPX 解码器场景新增了 25 个静态测试候选，其中实际运行验证了 `test_gzip`，其余候选仍需核实。 [影响面对照](04-待补外部实验脚手架/agent-pilot/pilot-compact-impact-call-paths.json)

## 为什么保留当前默认

用固定模型、宿主、工作树和预算，分别在 Koa 和 Click 的冻结留出集上测试。16 道题，三个方案各跑两轮，共 **96 个有效试次**。修改题共 **24 个补丁**，全部通过独立测试和隔离回放。正式裁决要求必要源码覆盖、独立测试通过率和无答案正确停止率按任务类型至少持平，同时耗时或实际输入 Token 至少一项在两轮都改善。

| 任务 | 原生搜索和行读 | 旧版驾驶舱 | 紧凑符号版 | 采用的默认路径 |
| --- | ---: | ---: | ---: | --- |
| 精确定位（读齐源码） | 8/8 | 8/8 | 8/8 | 精确搜索后按行读。三组都没有返回候选列表。 |
| 跨文件定位（读齐源码） | 7/8 | 8/8 | 8/8 | 旧版定位后读源码。紧凑版两轮各比旧版多用约 1.5 万实际输入 Token。 |
| 无答案（正确停止） | 8/8 | 8/8 | 8/8 | 精确搜索确认缺失后停止。紧凑版相对旧版的成本改善未在两轮重复。 |
| 修改（读齐源码） | 6/8 | 7/8 | 7/8 | 旧版导航后用独立测试验证。三组测试均为 8/8，紧凑版首轮比旧版少读齐一题。 |

另外对启动指引、预载仓库概览和紧凑工具做了单独对照。预载概览相对最小指引在四道开发题上都增加了实际输入，用 `brief` 仍按任务需要。已知入口的四道依赖题上，仅图谱和词法加图谱都命中 4/4，仅图谱的首位命中更多，混合检索保留为可选。纯移行的逆序实测中，Agent 在复用之后又读了一次旧坐标，整轮成本改善未复现。主留出集裁决对应当时冻结的紧凑符号版，较晚加入的一次符号直读、证据恢复和间接测试路径各有独立对照。 [配对裁决](04-待补外部实验脚手架/agent-pilot/holdout-current-gate.json) · [启动指引对照](04-待补外部实验脚手架/agent-pilot/entry-study-v3.jsonl) · [已知入口对照](04-待补外部实验脚手架/agent-pilot/pilot-anchor-study.json)

## 验收与接手

交付分支通过 40 项回归测试、导航和骨架基准。解包后启动独立 MCP 服务，实测了精确符号读取、服务重启后的证据校验和 HTTPX 间接测试路径。当前交付位置是本地分支，现用默认路径沿用上表。 [完整实验与复跑方法](04-待补外部实验脚手架/agent-pilot/README.md) · [更新后的施工计划](07-大厂驾驶舱产品与论文调研/ROADMAP.md)

