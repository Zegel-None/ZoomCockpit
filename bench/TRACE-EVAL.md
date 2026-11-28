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
