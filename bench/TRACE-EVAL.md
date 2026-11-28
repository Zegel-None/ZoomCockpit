# Agent 轨迹评测

按运行记录给候选命中、必要源码覆盖、首次读齐时间、无关与重复读入和独立测试分别评分。

```sh
node bench/trace-eval.mjs tasks.json runs.json
```

`tasks.json` 是任务数组。每个 `required` 元素是一个必须满足的证据要求，元素内是等价源码范围。每个范围使用仓库相对路径与包含首尾的行号。无答案任务设置 `noAnswer: true`。

```json
[
  {
    "id": "trace-example",
    "required": [
      [{"file": "src/entry.ts", "startLine": 9, "endLine": 11}],
      [{"file": "src/handler.ts", "startLine": 30, "endLine": 34}]
    ]
  }
]
```

`runs.json` 是运行数组。每条记录包含 `taskId`、`method`、`status` 和按时间排序的 `events`。毫秒数从任务开始计时。 `candidate` 用于只返回文件或图谱坐标的事件。 `read` 只记录模型实际收到的源码行，截断后按实际收到的范围记录。针对编辑前取证的试验，记录来自冻结工作树的事件。 `no_answer` 用于 agent 明确停止并说明缺少依据，`timeout` 用于超时。

```json
[
  {
    "taskId": "trace-example",
    "method": "zoom-compact",
    "status": "completed",
    "elapsedMs": 2000,
    "inputTokens": 1500,
    "testPassed": true,
    "events": [
      {"kind": "candidate", "file": "src/handler.ts", "ms": 10},
      {"kind": "read", "file": "src/entry.ts", "startLine": 9, "endLine": 11, "ms": 100},
      {"kind": "read", "file": "src/handler.ts", "startLine": 28, "endLine": 34, "ms": 300, "inputTokens": 600}
    ]
  }
]
```

每个读取事件的 `inputTokens` 是源码到达模型时可观测的累计模型输入，运行顶层的 `inputTokens` 是全程累计输入。使用宿主报告的真实用量，缺失保留为 `null`。`testPassed` 由评分端运行独立测试后填入，只读任务留空。`candidateCoverage` 按候选文件覆盖的证据要求计分，`evidenceCoverage` 按源码行段计分。首个满足全部要求的读取事件才记录为首次读齐。

## 多轮及工作树变化

任务可以用 `phases` 声明每轮的 `id`、`snapshot` 和 `required`。运行按相同顺序填入 `phases`，每轮包含同名的 `id`、`snapshot`、实际 `rootId`、`events` 和本轮耗时与用量。事件时间相对本轮开始。每次编辑或切换快照后开启新阶段。

- `read` 记录实际源码的文件、包含首尾的行号、版本及可选的 `evidenceId`。
- `retain` 记录验证成功的 `unchanged` 或 `identical_source`、`priorEvidenceId` 和当前行号。移行时还记录新 `evidenceId`。旧证据须来自同一工作树、同一文件的已确认读取，移动前后必须保持相同行数。
- `context_reset` 清空当前可用源码及证据 ID。阶段开始前已丢失上下文时设 `resetContext: true`。重置前已经传输的行数仍计入成本。

多轮的 `read` 和 `retain` 要带 `snapshot` 和 `delivery: "confirmed"` 才计入覆盖。Codex 的采集器在宿主回报完全相同的工具输出，且同一 turn 后续有输入用量增量时标记确认。该时间是宿主接受回复的时间，Token 是随后观测到的线程累计输入。缺少其中一项的事件分别记录并从覆盖中排除。启动、回复、确认及用量记录保持独立。逐轮结果分开统计重读和免重传的行数，全部有明确取证要求的阶段读齐后，整体才算完整。

冻结的单阶段对照仍按原始日志中实际返回的范围计分。多轮结果使用新协议，不回填旧实验缺失的宿主确认。
