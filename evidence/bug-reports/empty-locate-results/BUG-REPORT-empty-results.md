# BUG 报告：`locate` 返回空列表且无任何诊断（v3.0.0 `d7d9e23`）

> 实测环境：Windows x64 / Node v26.13.1 / C: NVMe｜被测提交 v3.0.0 `d7d9e23`（`npm test` 72/72 绿）
> 发现方式：八个基准全量跑批，共 3,147 条记录中出现 6 条这种情况
> 复现材料：本目录 `cases.jsonl`（6 条原始记录）+ `tasks-*.jsonl`（三个数据集里对应的题目定义，共 27 KB）

---

## 1. 现象

`locate` 对这些题返回**空文件列表**，但：

- `cbm_available = true`（图谱索引已就绪）
- 仓库检出成功（`checkout_ok`，`prod_files` 有值）
- `stderr` **为空**，没有报错、没有 warning
- 已隔离重跑一次，结果仍为空（不是偶发）

即调用方只能看到「没有结果」，无法区分是「这题本来就无解」「索引坏了」还是「过滤把结果全删了」。

## 2. 六条清单

| # | 数据集 | instance_id | repo@commit | prod_files | gold | 产物 |
|---|---|---|---|---|---|---|
| 1 | SWE-bench Lite | `pylint-dev__pylint-7080` | pylint-dev/pylint@3c5eca2ded3d | 841 | `pylint/lint/expand_modules.py` | `files=[]`, `locate_ms=1452` |
| 2 | Multi-SWE | `zeromicro__go-zero-2116` | zeromicro/go-zero@74c41e8c | — | `core/jsonx/json.go`, **`go.mod`**, **`go.sum`**, `zrpc/internal/serverinterceptors/statinterceptor.go`, `zrpc/server.go` | `status=no_candidates`, `locate_ms=927` |
| 3 | Multi-SWE | `zeromicro__go-zero-1783` | zeromicro/go-zero@ba8ac974 | — | `core/mapping/unmarshaler.go` | `status=no_candidates`, `locate_ms=643` |
| 4 | BeetleBox | `beetle-SeleniumHQ__selenium-1111` | SeleniumHQ/selenium@4d03f80f | 2786 | **`py/requirements.txt`**, **`py/requirements_lock.txt`** | `files=[]`, `locate_ms=7413` |
| 5 | BeetleBox | `beetle-apache__dubbo-437` | apache/dubbo@4930ffa9 | 2059 | **`pom.xml`** | `files=[]`, `locate_ms=7485` |
| 6 | BeetleBox | `beetle-apache__dubbo-5279` | apache/dubbo@4bc91875 | 2103 | **`dubbo-dependencies-bom/pom.xml`** | `files=[]`, `locate_ms=7817` |

**加粗的 gold 是非源码文件**：`pom.xml` / `requirements.txt` / `go.mod` / `go.sum`。

## 3. 两种可能的成因（供开发判断，未下结论）

### A. 非源码文件被过滤掉，导致候选集为空

第 2、4、5、6 条的 gold 全部或部分是非源码文件。如果 `locate` 的文件候选在进入排序前就按扩展名过滤（只保留 `.py/.js/.ts/.java/.go/...`），那么这些题的目标根本进不了候选池，最终 top-k 为空。

第 1、3 条的 gold 是源码文件，不符合这一解释，说明还有第二种情况。

### B. 候选为空时静默返回

`status=no_candidates`（第 2、3 条）说明管线内部**知道**自己没拿到候选，但这个状态没有升格为对调用方可见的错误，外面拿到的就是一个空列表。

## 4. 建议（不是计划）

- 空结果时返回结构化状态（例如 `status: "no_candidates"` + `reason`），而不是空数组 + 无 stderr；
- 明确候选过滤规则，并在过滤后为空时打一条 warning；
- 如果确实要排除非源码文件，至少让调用方能感知「因为过滤而变空」。

## 5. 影响面（事实）

- 六个基准共 3,147 条记录，命中 6 条（0.19%），**不影响本轮任何基准的总体分数**；
- 但它们是**产品行为**问题，与之前的测试失败不同性质：调用方无法自助判断；
- 同类现象在 v2.1.0（`8e3fde3`）上已经出现过：`zeromicro__go-zero-2116` 和 `-1783` 当时同样是 `no_candidates`，说明不是 v3 新引入。

## 6. 复现

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit && git checkout d7d9e23 && npm install

# 例：pylint-7080（需要该 commit 的源码树）
node bin/zoom-cockpit.mjs locate "<tasks-swe-lite.jsonl 里的 problem_statement>" \
  --root <pylint@3c5eca2ded3d 的检出> --compact --k 10 --budget 4000 --json
# 期望：非空 files；实际：files=[]
```

`tasks-*.jsonl` 里的 `problem_statement` 就是当时喂给 `locate` 的原始 query。

## 7. 本目录文件

| 文件 | 内容 |
|---|---|
| `cases.jsonl` | 6 条失败记录原文（含 `files`、`locate_ms`、`gt`、`cbm_available` 等） |
| `tasks-swe-lite.jsonl` | SWE-bench Lite 对应题（含 `problem_statement`、`edit_functions`、`patch`） |
| `tasks-multiswe.jsonl` | Multi-SWE 两条 go-zero 题 |
| `tasks-beetlebox.jsonl` | BeetleBox 三条题（含 `base_commit`、`gold_files`） |
| 合计 | **27 KB**（不含源码快照） |
