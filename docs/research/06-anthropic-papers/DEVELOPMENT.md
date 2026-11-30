# ZoomCockpit 开发任务

源码工作目录为 `D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit`，本索引依据 `6514a3e4e5aaf74047b00de106fcc0b426abdf47`。先对照当前 HEAD 与下面的入口，再用驾驶舱查看相关文件骨架和影响面。项目当前的核心约束是零 npm 运行时依赖、宿主解耦和渐进读取。各项结果须通过原有 `npm test`、`npm run bench` 及任务卡的新增验收。上游引用按编号在 [论文与工程资料](PAPERS.md) 和 [代码目录](CODE-INDEX.md) 查找。

## ZC-01 · 优先 · 多文件和行级导航评测

**当前落点** · `bench/nav-eval.mjs` 的 `scorePredictions`、`extractGitHistoryDataset` 与 `runBenchmarkSuite`，`bench/datasets/` 和 `tests/bench-repro.test.mjs`。外部脚手架可参考论文工作区的 [run-wild-repos-bench.mjs](../04-待补外部实验脚手架/run-wild-repos-bench.mjs)。所有方法使用同批任务、候选池与测量预算。

**开发内容** · 保留 `recallAtK` 旧字段，通过文档标注其含义为任一命中率。新增 `allRequiredHitAtK`、每题文件集合召回及适用时的行区间覆盖。样本区分必须读取的文件、次要证据和无答案任务。修复类任务使用修复前 commit、问题描述和独立 gold，分别记录修改文件与应阅读的跨文件证据。运行同时记录准确率、首个相关排名、首次打开正确证据所需工具数、估算 Token 与耗时。任务成功率仅在独立 grader 可判定时报告。

**验收** · 两文件 gold 只命中一份时，任一命中为 1、全命中为 0、集合覆盖为 0.5。目录与行级 gold 用同一冻结快照核查。保留每任务结果、坏例、模型或 harness 配置、runner 资源、冷暖缓存和 CBM 版本，按仓库或任务族给出配对差值和区间。开发集与外部留出集分开，基线至少覆盖 BM25、CBM FTS 和现有 PPR。样本过少时逐仓报告并标示不确定性。相关 **P01、E05–E07、E22、E24、C02/C12**。

## ZC-02 · 优先 · 结构上下文与混合检索

**当前落点** · `src/core/cbm-rank-terms.mjs` 的 `scoreSeeds`，`src/core/cbm-rank.mjs` 的图传播，`src/cockpit/cockpit-locate.mjs` 的排序与打包。候选筛选当前排除测试和夹具等路径，生产导航与影响面有各自候选域。相关代码测试在 `tests/core-rank-skeleton.test.mjs`。

**开发内容** · 为文件或符号片段构造可追溯上下文，由模块路径、导出、所属符号、导入和一跳已验证关系组成。上下文字段独立索引并携带来源及索引版本。召回时合并词法、向量和结构候选，按同一预算设置可关闭的消融。顺序为现有多字段种子/PPR、上下文 BM25、纯向量、混合、混合 + PPR，再观察 rerank 是否值得。向量与 reranker 先用本地或离线 sidecar 作比较。外部模型仅用于可公开语料的独立试验。

**验收** · 同批外部任务上对比 literal、短自然语言、严格零重叠、多 gold 及无答案分组。分开报告种子增益、PPR 增益、重排增益、索引时间与磁盘增量，记录工作树修改后结果时效和冷暖延迟。离线边际收益足够再讨论运行时集成。相关 **E01/E02/E15、C01/C02**。

## ZC-03 · 优先 · MCP 证据坐标与下一步读取

**当前落点** · `src/cockpit/cockpit-locate.mjs` 返回 file、score、contract、reason，`src/cockpit/cockpit-mcp.mjs` 的 `formatDispatchResult` 输出文本，`src/cockpit/cockpit-source.mjs` 已支持 `path:start-end`。预算由 `src/core/view-budget.mjs` 及各入口处理。

**开发内容** · 复用已有结构化候选，提供可选的字段化证据模式。一个证据条目包含相对路径、可用的行区间、来源类型、边置信度和内容版本，文本保留最有价值的证据与下一步提示。支持消费对应区间的 `zoom`，统一区分无种子、无候选、预算不足与缺索引，给出具体的恢复路径。先核对当前支持的 MCP 版本及客户端，按兼容能力选择输出字段或保留文本降级。

**验收** · 对版本变动、重名文件、修改后行位移、多工作区重复相对路径、低预算和空结果编写回归。所有展示的坐标都能在对应 root 解析，过期证据能提示重新取源，CLI 与既有 MCP 客户端可读。用 **ZC-01** 记录首次正确打开证据的步数。`tests/polyglot-cli-mcp.test.mjs` 覆盖双帧端到端，插件入口也跑现有回归。相关 **E02/E03/E09/E11/E18、C03–C05、C07/C08**。

## ZC-04 · 优先 · 导航技能的入口选择与 A/B

**当前落点** · `skills/zoom-cockpit/SKILL.md`、`rules/AGENTS.md` 和 `skills/zoom-cockpit/agents/openai.yaml`。四个工具已按操作区分，不同宿主的命名可通过现有适配层表达。

**开发内容** · 将 exact 查询、自然语言定位、已知文件/符号和改动影响分别配一条可执行示例。示例明确何时先用 exact 搜索，何时调 `locate`，何时跟到可信边或读取 source。技能主文档只保留路径选择和 root 契约，复杂示例可按需读取。A/B 比较同一模型、任务、起点、调用数和预算下的当前指引与新指引。

**验收** · 至少覆盖报错字面串、同名符号、隐藏协作者、测试回归和多 root。记录首工具选择、正确文件/行、调用数、Token 和失败后恢复，保存盲评分。与 **ZC-03** 并行时先基于当前公开 schema 测试，依赖新字段的例子后接。相关 **E02/E03/E05/E08/E10/E15/E23、C03–C06、C17**。

## ZC-05 · 实验 · 预算内保留关键路径

**当前落点** · `src/core/cbm-rank.mjs`、`src/core/cbm-skeleton.mjs`、`src/core/impact-radar.mjs`、`src/core/impact-multihop.mjs`、`src/cockpit/cockpit-source.mjs`。项目已有按置信度加权与按视图预算裁剪，实验集中在裁剪结果里能否同时保留支持该结论的节点和边。

**开发内容** · 构建有任务起点、目标、边权和证据的局部图，以两阶段节点/边选择输出。种子、已证实的边和到必要测试的证据路径可设为保留项，省略的节点、边和路径量可见。候选策略先和现有前缀截断比较。

**验收** · 在固定 Token 下记录必要路径保留率、关键符号保真率、误显边比例和时延。证明结果能区分 `proven`、`same-contract`、`inferred`，保留到源码的可验证坐标。单独展示 hub 霸榜和桶重导出等困难样本。相关 **P04、E16/E19、C11/C14**。

## ZC-06 · 实验 · 反例生成与属性测试

**当前落点** · `bench/fixtures/polyglot-shop/`、`bench/datasets/`、`bench/nav-eval.mjs` 的 `verifyHiddenZeroLexicalOverlap`，以及 `tests/core-rank-skeleton.test.mjs`。影响面属性可对 `src/core/impact-multihop.mjs` 的独立逆图函数做隔离测试。

**开发内容** · 离线生成少量可重建的任务，覆盖同名导出、无关的同名调用、重导出链、CJK 公共字串、循环依赖和无答案。人工或程序审查每个 gold 的真实路径。属性包括调低预算后不可出现超预算输出、归一化后的路径可读、反向传递边记录实际跳数、工作树变化可重验。先在自有 fixture 中引入一处已知错误检验测试灵敏度。

**验收** · 每条生成任务存生成方式、人工复核与证据，同一语义的变体同组抽样，holdout 不进入调参。CI 用确定性的本地 fixture，评测生成阶段与 CI 评分阶段分开。相关 **P02/P03/P06、E05、C15/C16/C19**。

## ZC-07 · 实验 · 可选语言服务器补充影响路径

**当前落点** · `src/core/impact-radar.mjs`、`src/core/impact-multihop.mjs`、`src/core/cockpit-cbm.mjs` 与 `src/core/cbm-edge-trust.mjs`。影响报告目前合并文本锚点、静态调用和反向导入。

**开发内容** · 先将一个语言（建议 TypeScript）的 definition/references 结果在试验脚本中转成现有坐标。按来源管理静态解析边、启发边和 LSP 解析边，比较符号消歧和引用完整性。若原型有效，再按可选 provider 对接。

**验收** · 有或无 LSP 都跑同一组 fixture，记录精确率、召回、启动时延及超时降级。覆盖同名导出、重导出和编辑后状态，注明静态边与 LSP 边冲突时的处理方式。相关 **E15/E16、C11/C13**。

## ZC-08 · 有需求再做 · 导航证据跨会话续读

**当前落点** · `src/core/cockpit-cache.mjs`、`src/core/cockpit-cbm.mjs`、`src/cockpit/cockpit-source.mjs`，以及 **ZC-03** 的证据坐标。与引擎缓存键复用前先核对其适用范围。

**开发内容** · 导出任务查询、已验证路径与范围、待核实问题、下一步动作、工作树身份和相关文件版本。恢复时可检查局部变化后重新定位；不同工作树单独标识。优先做本地可读的交接文件，观察跨会话复用是否足够频繁。

**验收** · 在同一提交、未提交改动、切分支或工作树的场景下可恢复或识别过期。与冷启动对比重复源码读取次数和首个有效证据耗时。相关 **E02/E12/E13/E17/E20/E23、C07/C09/C18**，需要汇总授权日志时参考 **P05**。

## ZC-09 · 有需求再做 · 高歧义任务二次检索

**当前落点** · `src/cockpit/cockpit-locate.mjs` 和 `src/core/cbm-rank.mjs`。使用同一工具操作与预算，将额外查询交给评测试验层。

**开发内容** · 第一轮返回候选和证据类型。无种子、候选得分接近或证据薄弱时，从可信符号/路径补一轮查询并去重。先用实测对比单查询、更大 K、两轮策略。只有外部案例展示稳定收益时再试并行。

**验收** · 各组固定总调用、总 Token、候选数量上限和任务输入。比较多文件 gold 命中、首次证据时间、二轮触发率与失败场景。相关 **E04/E05/E09/E10/E14/E21/E24、C07/C10/C12/C17**。

## 派到新对话时可复制

> 在 `D:\Agent-Studio\Antigravity-Workspace\ZoomCockpit` 实现任务 **ZC-XX**。打开本索引的 DEVELOPMENT.md 读取对应任务卡，再按 PAPER/CODE 编号查看原始资料与固定提交。先用 ZoomCockpit 确认当前 HEAD 的入口、调用方与测试。提交时给出实际改动、受影响入口、复现命令、同批对照结果与失败样本。其他任务按本卡的依赖约定交接。
