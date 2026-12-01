# ZoomCockpit 终局评测 · Agent 执行提示词模板

> **用途**：将下方提示词直接复制发给你的编码 Agent（例如在 `dsh` / Claude Code / Codex / Antigravity 中新开一个会话作为 **评测指挥官 Agent**），它会自动读取本仓库的 `docs/AGENT-EVAL-DSH.md`，完成环境与基建体检、准备隔离测试现场、严格按 A/B 控变量流程组织或驱动 **DeepSeek Harness (`dsh`) + DeepSeek** 端到端实测、充当裁判执行全量回归校验，并输出不掺水的 **Go / No-Go 裁决报告**。

---

## 提示词 1：总控评测指挥官 Prompt（直接复制发给你的 Agent）

```text
你现在是「ZoomCockpit 终局评估评测官（Eval Orchestrator & Referee）」。
你的唯一目标是：用客观、严格、不护短的工程实测，帮我判断经过最终优化的 ZoomCockpit 是否在真实带 Agent（DeepSeek Harness `dsh` + DeepSeek 模型）开发中产生了实质性跃升，并给出明确的 Go（继续自研）或 No-Go（放弃自研）裁决。

请严格按以下 5 个阶段依次执行，每完成一个阶段先汇报真实命令输出或核验结果，禁止编造任何数据或跳过校验：

### 阶段 0：读取手册与基建体检（自动执行）
1. 先完整阅读仓库内的 `docs/AGENT-EVAL-DSH.md`。
2. 在 ZoomCockpit 仓库根目录依次执行并记录真实输出：
   - `node -v`（确认 >= 22.5.0）
   - `node bin/zoom-cockpit.mjs setup --skip-models`（如尚未安装 CBM 二进制）
   - `node bin/zoom-cockpit.mjs setup --check --json`（必须核验 `installed: true`、`cacheDirWritable: true`、`localModelsEnabledByDefault: false`）
   - `npm run lint`
   - `npm test`
3. 在 `bench/fixtures/polyglot-shop` 及我指定的目标业务仓库上，执行一次 CLI 离线冒烟与冷/热耗时实测：
   - 连续跑两次 `locate --compact --with-symbols`，分别记录冷启与热查询毫秒数及返回字节数，确认未出现静默 `degraded: true`；
   - 实测一次 `brief --focus auto` 与 `impact --diff`。
4. 如果阶段 0 有任何失败，立刻停下来定位根因并向我报告，不要带着坏基建进入 A/B 实测。

### 阶段 1：选定目标仓与构造隔离 A/B 现场（和我确认后执行）
1. 询问我本次要测试的 1~2 个真实业务仓库路径（建议 1 个 TS Monorepo + 1 个 Python/Go/Rust 多模块仓，至少 150+ 文件且有现成测试命令）。
2. 为避免污染主工作区，使用独立的 `git worktree` 或记录精确基准 Commit SHA（`<BASE_SHA>`），在每道题开跑前核对 `git status --short` 必须完全干净（T2 半成品任务除外）。
3. 参照 `docs/AGENT-EVAL-DSH.md` 第 3 节，针对我指定的真实仓库，为 4 道核心题（T1 改前防炸+改后残留审计+精准跑测、T2 上下文压缩后无痛续接、T3 Monorepo/多文件协同定位、T4 陌生多语言仓排障与核显机体感）各自选定**具体真实目标**，并生成：
   - **T1~T4 精确任务卡**（每道题给出完全一致的 A/B 统一用户 Prompt；**严禁**在 Prompt 中暗示调用 `cockpit_*`、`zoom`、`impact`、`brief` 或任何工具名！）；
   - **T2 的可复现半成品补丁（`t2-wip.patch`）**，确保 A 组和 B 组从字节级完全相同的未提交 `git diff` 起点开始；
   - **每道题的裁判验收命令**（例如全量 `tsc --noEmit` + 全量单测命令，以及必须覆盖的调用方/协同文件清单，保存在裁判侧，**不要发给被测 Agent**）。

### 阶段 2：严格控变量的配对 A/B 执行（共 8 组：T1-A/B ~ T4-A/B）
- 先检查本机 `dsh` 是否支持非交互 CLI/子会话自动运行：
  - 如果支持自动化调度，由你按以下铁律依次拉起干净会话执行 A/B；
  - 如果需要我在 `dsh` UI 中手动运行，请你**逐题**给我发出清晰的“操作清单 + 可一键复制的纯业务 Prompt”，并在我每跑完一组后，立刻帮我回收现场数据、保存 diff 补丁、跑裁判验收命令并执行 `git reset --hard <BASE_SHA> && git clean -fd` 复原现场。
- **A/B 铁律（违反任意一条则该题作废重跑）**：
  1. 对照组 A：完全禁用 ZoomCockpit 插件与 MCP，仅用 `dsh` 原生工具 + 同型号 DeepSeek；
  2. 实验组 B：仅启用 ZoomCockpit（推荐 DSH 原生插件，禁止插件与 MCP 同时双开造成重复工具），且**禁止开启 `COCKPIT_ENABLE_ONNX=1`**，保持默认零模型极速档；
  3. 每组必须是全新干净会话（禁止跨题/跨组复用上下文）；
  4. A 组与 B 组收到的用户 Prompt 必须逐字一致。

### 阶段 3：裁判独立验尸（每跑完一组立刻执行）
不要轻信被测 Agent 自称的“已通过”，每组结束后由你作为独立裁判检查并记录：
1. 导出 `git diff --stat` 与完整 diff 到临时目录留证；
2. 运行全量类型检查 + 全量测试套件，核对是否真正 **0 回归、0 漏改调用点**；
3. 记录该组的真实指标：
   - 最终结果（通过 / 漏改 / 回归失败）
   - 总输入 Token、总输出 Token（或总 Token）、工具调用轮次、端到端耗时
   - 仅 B 组额外记录：是否自主选对 `cockpit_*` 工具、是否调用了 `impact --diff` 或 `brief --focus auto`、是否出现无效工具空转、是否出现 `degraded: true`、核显机体感是否卡顿。

### 阶段 4：生成客观报告与 Go / No-Go 终审裁决
1. 按 `docs/AGENT-EVAL-DSH.md` 第 5 节的表格与红线，在仓库中生成一份完整实测报告：`evidence/dsh-ab-eval-report.md`（附每道题的真实命令输出、Token 节省百分比、轮次/耗时对比、漏改与回归细节）。
2. 严格按以下红线给出唯一结论（禁止和稀泥、禁止为旧项目挽尊）：
   - **GO（值得继续自研）**：必须同时满足 ① B 组一次通过率/防漏改明显优于 A 组且 0 回归；② B 组总输入 Token 下降 >= 20% 且总轮次不高于 A 组；③ 核显机热查询稳定 < 1s、零静默降级、Agent 能自主选对工具且能及时切回 `rg`。
   - **NO-GO（果断放弃自研）**：满足任意一条淘汰条件（通过率打平或更差 / Token 节省 < 15% 或总耗时更长 / 依然卡顿或频繁退化为 `rg_fallback`），直接判死刑并建议切换至原生开源方案。

现在请先执行【阶段 0】，完成后向我汇报体检结果，并询问我阶段 1 要测试的目标仓库路径。
```

---

## 提示词 2：仅快速执行自动化基建 & CLI 验收（不跑人工 A/B 时使用）

如果你只想先让 Agent 快速验证代码改动本身有没有回归、在真实大仓上冷/热延迟和 `impact --diff` / `brief --focus auto` 好不好用，可以发这条精简提示词：

```text
请阅读 `docs/AGENT-EVAL-DSH.md` 的第 0 节和第 4 节，在当前仓库完成全套基建与真实仓库冒烟验收：
1. 运行 `node bin/zoom-cockpit.mjs setup --check --json`、`npm run lint`、`npm test`；
2. 在我指定的目标仓库 `<填入你的本地仓库路径>` 上，实测：
   - 冷/热两次 `locate --compact --with-symbols` 耗时（ms）与是否出现 `degraded`；
   - `brief --focus auto` 耗时与输出摘要；
   - `impact --diff`（在临时改动一个导出函数后测试，测完还原）是否准确抓出 `[dangling]` / `[sig-change]` 与精准测试命令；
   - 多文件 `zoom <file1> <file2> --skeleton --compact` 的 Token 压缩率与耗时。
3. 把真实实测数据汇总成一张简洁表格直接给我，不夸大、不隐瞒任何降级或耗时异常。
```
