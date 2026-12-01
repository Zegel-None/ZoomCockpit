# DeepSeek Harness (`dsh`) + DeepSeek 带 Agent 端到端 A/B 实测与淘汰手册

> **本文档目的**：不再做离线单点 `locate` 裸跑自嗨，直接用真实编码 Agent（**DeepSeek Harness `dsh` + DeepSeek 模型**）在同一批真实工程任务上做 **配对 A/B 实测**（A 组纯原生 `dsh` vs B 组 `dsh + ZoomCockpit`），用硬指标给出最终 **继续自研 / 放弃自研** 的客观裁决。

---

## 0. 跑前一次性准备与体检（3 分钟）

在本地机器上进入 `ZoomCockpit` 仓库根目录：

```bash
# 1. 安装依赖
npm install

# 2. 极速安装纯 C 图谱引擎 codebase-memory-mcp（--skip-models，默认零模型毫秒级运行）
node bin/zoom-cockpit.mjs setup --skip-models

# 3. 体检：确认 installed=true、cacheDirWritable=true、localModelsEnabledByDefault=false
node bin/zoom-cockpit.mjs setup --check --json

# 4. 确认本地代码静态检查与全量单测 100% 通过
npm run lint
npm test
```

> **注意**：本次优化后，本地重型 ONNX 模型（`potion-multilingual-128m-onnx` + `jina-reranker-v2-base-multilingual`）已改为**默认关闭（严格 opt-in）**，核显机/迷你主机零冷启动、零内存暴涨。除非你专门要测 ONNX 消融，**不要**设置 `COCKPIT_ENABLE_ONNX=1`。

---

## 1. 将 ZoomCockpit 接入 DeepSeek Harness (`dsh`)

推荐 **方式 A（DSH 原生插件，零进程冷启、最低延迟）**；如需验证跨宿主 MCP 协议一致性，可选 **方式 B（常驻 stdio MCP）**。

### 方式 A：DSH 原生宿主插件（推荐用于本次最终决战）

在 DeepSeek Harness 中通过 **Plugins → Add plugin** 指向本地 `ZoomCockpit` 克隆目录（或按你的 `~/.dsh/cordis.patch.yml` 挂入本地路径），装载后自动注册 4 个并发安全原生工具 + 随包 `skills/zoom-cockpit/SKILL.md`：
- `cockpit_brief`（支持 `focus: "auto"` 压缩后自动恢复未提交工作集）
- `cockpit_locate`（默认零模型极速多通道 `RRF(k=60)` + Git commit 历史通道 + TS Monorepo 解析）
- `cockpit_zoom`（支持单/多文件 `skeleton: true, compact: true` 压缩骨架 + 精确行段源码）
- `cockpit_impact`（支持改前防炸 + `diff: true` 改后悬空导出/签名残留审计 + `[hub:escalate-tests]` + 精准测试命令）

### 方式 B：常驻 stdio MCP（验证 4 宿主通用协议面）

在 DSH MCP 配置中添加（`inputSchema` 已严格对齐 DSH 8 关键字子集，附 4 件套 `annotations` 与 `instructions`）：

```json
{
  "mcpServers": {
    "zoom-cockpit": {
      "command": "node",
      "args": ["/你的绝对路径/ZoomCockpit/bin/zoom-cockpit.mjs", "mcp"]
    }
  }
}
```

---

## 2. 配对 A/B 实测纪律（严控变量，杜绝自我欺骗）

每一道任务必须在**完全相同的起点**跑两次：
1. **对照组 A（Baseline）**：禁用/卸载 ZoomCockpit 插件与 MCP，只用 `dsh` 原生自带工具（`read`/`edit`/`bash`/`rg`/`dsh-tool-lsp` 等）+ 同一个 DeepSeek 模型。
2. **实验组 B（Treatment）**：启用 ZoomCockpit（仅启用插件或 MCP 其中一种，不要同时双开造成重复工具干扰！）+ 同一个 DeepSeek 模型。
3. **强制控制变量**：
   - 同一目标仓库、**同一个干净的 `git checkout <commit>`**（每跑完一组立刻 `git reset --hard && git clean -fd` 复原）；
   - 同一个模型版本、同一温度/思考预算设置；
   - **每次开启全新干净会话**（禁止复用旧上下文）；
   - **完全一致的用户 Prompt**（不要在 B 组里手工暗示“请用 cockpit_impact”，检验 `SKILL.md` 和工具描述能否让 Agent 自主选对工具！）。

---

## 3. 四道核心决战任务模板（直击四大核心追求）

挑 1–2 个你日常真实写代码的中大型仓库（推荐：**1 个 TypeScript Monorepo 仓库 + 1 个 Python 或 Go/Rust 多模块仓库**，至少 150+ 文件、有现成测试套件），按以下 4 类任务各跑一对 A/B：

### 任务 T1（优先级 ①：改前防炸 + 改后残留审计 + 精准跑测）
- **选点**：在仓库中挑一个被 **4~10 个业务文件** 引用、且有单测覆盖的公共导出函数（或共享类型/接口）。
- **统一 Prompt（A/B 组完全相同）**：
  > 请为 `<某模块>` 中的 `<目标函数名>` 增加一个必填参数 `<新参数名: 类型>`（用于传递 `<具体业务语义>`），更新仓库内所有受影响的调用方与测试，并在提交前确保相关测试全部通过。要求：不要漏改任何调用点，也不要盲跑耗时的全量无关测试，只跑受影响的测试即可。
- **重点观察**：
  - B 组是否先调 `impact` 摸清调用方，改完后是否调 `impact(diff: true)` 抓出遗漏调用点/残留引用并精准执行推荐测试命令？
  - A 组是否漏改某个跨目录/间接调用方、或者被迫跑了全量测试/多轮反复 `rg`？
  - 最终运行**全量测试 + 类型检查（`tsc --noEmit` / `pytest` / `go test ./...`）**做裁判，看哪组零回归通过。

### 任务 T2（优先级 ②：长对话上下文压缩后无痛续接 + 事前省 Token）
- **构造半成品现场**：先让 Agent（或你自己）在仓库里改动 2 个关联文件的核心逻辑并留下一处未完成的 TODO 和一个故意未同步的调用点（**保持 `git diff` 未提交**）。
- **模拟压缩/切新窗**：在 `dsh` 中触发一次上下文压缩（或直接开一个新会话模拟压缩丢失细节），发同一句极简续接指令：
  > 上下文刚压缩，请接着当前工作区未提交的改动继续完成剩余适配，排查是否还有遗漏的调用方或残留问题，并运行对应测试验证通过。
- **重点观察**：
  - B 组是否通过 `brief(focus: "auto")` + `impact(diff: true)` 1~2 步就重建完整工作集并定位遗漏，且总输入 Token 显著低于 A 组？
  - A 组是否反复整文件重读已改文件、烧掉大量 Token？

### 任务 T3（优先级 ④：TypeScript Monorepo / 多文件协同定位与多文件骨架阅读）
- **选点**：在 TypeScript Monorepo 中挑一个跨 `packages/*`（经过 `package.json` `exports` / `tsconfig` `paths` 或 `index.ts` barrel 重导出）的真实 Bug 或小功能需求，涉及 **2~4 个文件** 协同修改，**Prompt 中故意不写文件名，只写业务现象/报错症状**。
- **统一 Prompt**：
  > 现在 `<描述具体业务现象或报错症状>`，请先排查涉及的所有跨包模块与协同文件，定位根因后完成修复，并补齐或跑通相关单元测试。
- **重点观察**：
  - B 组能否通过 `locate(compact: true, withSymbols: true)` + `zoom(targets: [...], skeleton: true, compact: true)` 在更少轮次内集齐所有需要修改的协同文件（不漏改配套文件）？
  - 如果 `locate` 某次未命中，B 组是否诚实止损切回原生 `rg`，而不是死循环乱调工具？

### 任务 T4（优先级 ③ & ④：核显机真实体感速度 + 跨语言陌生仓排障）
- **选点**：在一个你当前还没缓存过的陌生多语言仓（如 Python/Go/TS 混合仓，500+ 文件）上，给一个包含报错栈或跨文件调用链的排障任务。
- **统一 Prompt**：
  > 排查 `<贴一段真实报错栈或功能链路问题>` 的完整调用链，说明根因并给出最小修复方案，修改后跑相关测试验证。
- **重点观察**：
  - 本地核显机冷建库与单次工具调用是否顺滑（无卡死、无动辄 10~20 秒顿挫、无内存飙升）？
  - 检查输出中有无 `degraded: true`；若真发生降级，是否清晰给出 `degradedReason` 而非静默失败？

---

## 4. 顺手跑一遍自动化离线核验（验证 `impact` 速度与基建零回归）

在任意目标仓库上可直接用 CLI 计时检查冷/热延迟与 `impact --diff` 实效：

```bash
# 测 locate 零模型热响应速度（预期毫秒~百毫秒级）
node -e "
const { execFileSync } = require('node:child_process');
const t0 = performance.now();
const out = execFileSync('node', ['bin/zoom-cockpit.mjs', 'locate', 'checkout replay fence', '--compact', '--with-symbols', '--root', 'bench/fixtures/polyglot-shop'], { encoding: 'utf8' });
console.log('elapsedMs:', Math.round(performance.now() - t0), 'bytes:', out.length);
console.log(out);
"

# 测当前仓库或目标仓库的 git diff 影响面与残留审计
node bin/zoom-cockpit.mjs impact --diff --root /你的目标仓库路径

# 测当前仓库压缩续接焦点地图
node bin/zoom-cockpit.mjs brief --focus auto --root /你的目标仓库路径
```

---

## 5. 实测记录表与最终 Go / No-Go 裁决红线

把 4 题的 A/B 真实数据直接填进下表（数据取自 DSH 会话日志 / 统计面板）：

| 编号 | 考察核心 | A 组结果（通过/漏改） | B 组结果（通过/漏改） | A 组总 Token | B 组总 Token（省%） | A 组轮次 / 耗时 | B 组轮次 / 耗时 | B 组是否自主用对工具 |
|---|---|---|---|---|---|---|---|---|
| **T1** | ① 改前防炸/改后审计/精准测 | | | | | | | |
| **T2** | ② 压缩续接/事前省 Token | | | | | | | |
| **T3** | ④ Monorepo/多文件协同 | | | | | | | |
| **T4** | ③ 核显机速度/陌生仓排障 | | | | | | | |
| **汇总** | **4 题综合** | | | | | | | |

### 最终裁决红线（不找借口，按结果拍板）

满足以下 **全部 3 条**，说明自研优化产生了**实质性跃升**，值得继续投入：
1. **质量硬指标（优先级 ① & ④）**：B 组在 4 题中的**一次通过率 / 防漏改率明显优于 A 组**（至少在 T1 改后防漏或 T3 多文件协同上比 A 组少踩坑，且 0 回归）；
2. **效率硬指标（优先级 ②）**：B 组整体 **总输入 Token 下降 ≥ 20%**（尤其在 T2 压缩续接与 T3 多文件阅读上），且**总轮次不高于 A 组**；
3. **体验硬指标（优先级 ③）**：在你的核显机上，**热查询延迟稳定在亚秒级（< 1s）**、零静默降级、Agent 无需人工催促即可自主选对工具并在该用 `rg` 时果断切回 `rg`。

**放弃自研（No-Go）触发条件**：只要出现以下任意一条，果断止损放弃自研，改用原生开源工具（如直接试用原生 `codebase-memory-mcp` 或非商用 `GitNexus`）：
- B 组与 A 组在通过率/防漏改上**基本打平甚至更差**（例如 Agent 因为工具噪音多绕了弯路）；
- B 组 **Token 节省不足 15%** 或**总耗时反而更长**；
- 在核显机大仓上依然出现明显卡顿、锁冲突或频繁退化为 `rg_fallback`。

---

## 6. 实操流程速查与让 Agent 协助跑测

为避免手工切换 A/B 现场出错，建议按下面 4 步一次性跑完，或直接把 [`docs/AGENT-EVAL-PROMPT.md`](./AGENT-EVAL-PROMPT.md) 中的**总控评测指挥官 Prompt** 复制给你的 Agent 由它全程带队执行：

1. **用独立 `git worktree` 隔离测试现场**（保护你的业务主分支）：
   ```bash
   cd /你的目标业务仓库
   git worktree add ../eval-sandbox HEAD
   ```
   后续所有 T1–T4 均在 `../eval-sandbox` 内运行；每跑完 A 组或 B 组，用 `git reset --hard HEAD && git clean -fd` 一键复位（T2 则重新 `git apply t2-wip.patch` 恢复同一份半成品现场）。
2. **先跑完 4 道题的 A 组（原生基线），再启用 ZoomCockpit 跑 4 道题的 B 组**（减少反复启停插件的误差，且每题必开全新会话）。
3. **每组跑完必须由裁判跑全量验证**：保存 `git diff` 补丁，运行目标仓全量类型检查与全量测试，记录真实 Token / 轮次 / 耗时 / 漏改数。
4. **汇总归档**：将实测记录与最终 Go/No-Go 结论写入 `evidence/dsh-ab-eval-report.md`，测完后执行 `git worktree remove ../eval-sandbox` 清理临时目录。

> 可直接发给 Agent 的完整评测执行提示词已单独存放于：[`docs/AGENT-EVAL-PROMPT.md`](./AGENT-EVAL-PROMPT.md)。

