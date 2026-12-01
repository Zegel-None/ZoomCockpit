# BUG 报告：v3.0 hybrid（`c83e788`）1 条测试失败 —— 断言本身不可能成立

> 实测：2026-12-01 13:21（Asia/Shanghai）｜Windows x64 / Node v26.13.1 / git 2.56
> 被测提交：`c83e788 feat: upgrade to ZoomCockpit v3.0 hybrid architecture`（VERSION 3.0.0）

## 结论先说

```
Test Files  1 failed | 15 passed (16)
Tests       1 failed | 74 passed (75)
exit code   1
```

失败用例：`tests/v3-hybrid-neuro-symbolic.test.mjs > extracts bounded Git evolutionary co-change edges (FILE_CHANGES_WITH) when .git history exists`

**判定：这是测试写错，不是实现错。** 实现按 4 文件输入时结果完全正确（下面有实测）；而该测试只喂 **2 个文件**，却断言 `coEdges.length >= 2` —— 2 个文件最多只可能产生 **1 条** pair 边，所以这条断言在数学上不可能成立。

## 证据

### 1. 实现里有一个明确的入参下限（`src/core/git-cochange.mjs:38`）

```js
if (!projectRoot || !Array.isArray(files) || files.length < 4 || !fileIdxMap) return [];
```

`files.length < 4` 时直接返回空数组。这个下限本身合理：少于 4 个候选文件时，共变图没有实用价值。

### 2. 测试只传 2 个文件（`tests/v3-hybrid-neuro-symbolic.test.mjs`）

```js
const files = ['src/schema.ts', 'src/serializer.ts'];
const idx = new Map(files.map((f, i) => [f, i]));
const coEdges = extractGitCochangeEdges(tmp, files, idx);
expect(coEdges.length).toBeGreaterThanOrEqual(2);   // ← 2 个文件不可能产出 2 条边
expect(coEdges[0].coupling).toBeGreaterThanOrEqual(0.9);  // ← 返回结构是 ochiai，不是 coupling
```

除数量外还有第二个问题：**字段名不符**。实现返回 `{ u, v, coCount, ochiai }`（见 `git-cochange.mjs:120`），测试却读 `coEdges[0].coupling`。即使数量断言通过，这一行也会是 `undefined`。

### 3. 直接调用实测（手工造 3 个提交，两文件同时变更）

```
files=2 edges=0 []                                          ← 被 files.length<4 短路
files=4 edges=1 [{"u":0,"v":1,"coCount":3,"ochiai":1}]      ← 实现完全正确
```

4 文件（其中 2 个是占位文件）时，`coCount=3`、`ochiai=1.0`，与「两文件在 3 个提交里共同变更」的事实吻合。

## 修法建议

任选其一（都在测试侧）：

1. 把测试夹具扩到 ≥4 个文件，断言 `coEdges.length >= 1`，并把 `coupling` 改成 `ochiai`；
2. 若确实想让「2 文件」也产出边，则实现侧把阈值从 `< 4` 改为 `< 2` —— 但这会改变生产行为，不建议为了测试放宽。

## 复现

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit && git checkout c83e788 && npm install
npx vitest run tests/v3-hybrid-neuro-symbolic.test.mjs
```

## 附：本机环境注意（非代码问题）

`npm install` 时这四个包的 install script 被 npm 默认策略拦下：

```
@parcel/watcher@2.6.0 (node-gyp rebuild)
esbuild@0.28.2 (postinstall)
onnxruntime-node@1.31.1 (postinstall: node ./script/install)
protobufjs@7.6.6 (postinstall)
```

其中 `onnxruntime-node` 的 postinstall 被拦会**影响原生二进制落地**，与「双 ONNX 模型加载」直接相关。如果远端 Agent 用的是默认 `ignore-scripts` 策略，模型加载可能因此失败。建议在文档里写明需要放行这些脚本（或提供 `npm install-scripts approve` 的命令）。
