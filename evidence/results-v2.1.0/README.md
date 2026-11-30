# results-v2.1.0：七个基准的原始结果（v2.1.0 @8e3fde3）

> 跑批环境：Windows，C: NVMe；被测代码 = `8e3fde3`（`git clone --depth 1`，VERSION 2.1.0）。
> 全部为**零模型、零向量库**：`locate --compact --k 10 --budget 4000`，参数全默认。
> 只记事实，不做分析。

## 文件

| 文件 | 内容 |
|---|---|
| `README-results.md` | 总表 + 每榜口径 + 10 条问题清单（完整报告） |
| `swe-lite.jsonl` | SWE-bench Lite 274 题（LocAgent `edit_functions` GT） |
| `multiswe.jsonl` | Multi-SWE-bench 300 题（9 语言，gold 由 `fix_patch` 推，排除测试） |
| `polybench.jsonl` | SWE-PolyBench Verified 382 题（gold 由 PR patch 推，排除测试） |
| `lca.jsonl` | Long Code Arena Bug Localization 150 题（官方 test split，gold = `changed_files`） |
| `mulocbench.jsonl` | MULocBench 1,040 题（gold 含配置/文档/测试/资源文件） |
| `bench4bl.jsonl` | Bench4BL 533 题（CODEC/COLLECTIONS/IO/LANG/MATH，gold = 修复提交改动文件） |
| `bench4bl-aspectj.jsonl` | Bench4BL AspectJ 284 题（旧格式，gold = `<fixedFiles>`，base = fixdate 前最后一个提交） |
| `beetlebox.jsonl` | BeetleBox 992 题（`updated_files` gold，`before_fix_sha` 为基线） |
| `make-summary.py` | 从上面这些 jsonl 重算总表 |
| `run-loc.py` | 通用定位 runner（支持 `local_git`：从本地 git archive 取树，不下载） |
| `prep-*.py` | 各数据集 → `tasks.jsonl` 的适配器（含 Bench4BL 的新/旧两种格式） |

## 每条记录的关键字段

```
instance_id     题目 id
repo, commit    仓库与基线提交
files           locate 返回的 top-10 文件（按序）
gt.file         金标文件列表
ok              locate 是否成功
cbm_available   图谱索引是否就绪（false = 已降级为 rg 兜底，该记录不可用）
cold_index_ms / locate_ms / checkout_s   计时
```

## 复算

```bash
python make-summary.py     # 需要把 BENCHES 里的路径改成本目录
```

all-gold 口径：金标**全部**落在 top-k 内才算命中（LocAgent `eval_metric.py` 规则）；同时给出 any-gold 与 Recall。
