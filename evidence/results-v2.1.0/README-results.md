# v2.1.0（8e3fde3）复跑结果 · C:\AI 环境

> 只记事实。数据目录 `C:\AI\bench\results`、`C:\AI\data`；日志 `C:\AI\bench\logs`。
> 被测代码：`C:\AI\bench\repo`（`git clone --depth 1`，HEAD `8e3fde3`，VERSION 2.1.0，测试 64/64 绿）

## 环境差异（D: → C:）

| 项 | D:（HDD，Seagate 4TB SATA） | C:（NVMe，Predator GM7000 1TB） |
|---|---|---|
| SWE-bench Lite 274 题 | 3 分片中位 cold 47.8s、最大 159s | **6 分片中位 cold 27.8s**、`cbm=False` 0 |
| 总耗时 | 未跑完 | **约 35 分钟**（6 分片） |

## 1. SWE-bench Lite 定位（274 题，LocAgent `edit_functions` GT）

| 指标 | v2.0.0（473b99b） | **v2.1.0（8e3fde3）** | 变化 |
|---|---:|---:|---:|
| File Acc@1 | 34.67 | **45.26** | +10.59 |
| File Acc@3 | 53.28 | **64.60** | +11.32 |
| File Acc@5 | 58.03 | **73.36** | +15.33 |
| Module Acc@5 | — | 50.36 | — |
| Function Acc@5 | 21.5 | **36.50** | +15.0 |

同批对照（v2.0 实测，未重跑，与版本无关）：

| 方法 | File@1 | File@3 | File@5 |
|---|---:|---:|---:|
| 本工具 v2.1.0 | **45.26** | **64.60** | **73.36** |
| 本工具 v2.0.0 | 34.67 | 53.28 | 58.03 |
| 纯 BM25（朴素分词） | 33.21 | 53.28 | 60.95 |
| 纯 BM25（标识符切分） | 37.59 | 55.84 | 62.04 |

→ v2.1 相对最强 BM25 对照：**@1 +7.67pp、@3 +8.76pp、@5 +11.32pp**（v2.0 是 −2.9~−4.0pp）。

质量指标：274/274 全部 `cbm_available=true`、`ok=true`；中位 `cold_index` 27.8s、`locate` 3.49s、`checkout` 6.3s。

## 2. Multi-SWE-bench（进行中）

三条泳道，快照目录 `C:\AI\snap\multiswe`（全新下载）：

| 泳道 | 语言 | 题数 |
|---|---|---:|
| py | python | 100 |
| b1 | ts, go, java | 75 |
| b2 | rust, c, cpp, js, kotlin | 125 |

## 3. 已就绪、待跑

| 基准 | 题数 | 任务表 | 状态 |
|---|---:|---|---|
| SWE-PolyBench Verified | 382 | `C:\AI\data\polybench\tasks-verified.jsonl` | 2 题冒烟通过 |
| LCA Bug Localization | 150 | `C:\AI\data\lca\tasks.jsonl` | 2 题冒烟通过 |
| MULocBench | 1,040（跳过 70 条无 gold） | `C:\AI\data\mulocbench\tasks.jsonl` | 待跑 |
| Bench4BL | ~1,000（待抽样） | — | 待核查数据布局 |

新增工具：`C:\AI\bench\harness\run-loc.py`（通用定位 runner）与 `prep-polybench.py` / `prep-lca.py` / `prep-mulocbench.py`（数据集 → tasks.jsonl）。

## Bench4BL：数据布局已打通，但下载带宽不可行（记为阻塞）

- 仓库：`https://github.com/exatoa/Bench4BL`（已 clone 到 `C:\AI\data\bench4bl`，311 MB / 1,482 文件）
- 数据形态：51 个 subject（5 旧 + 46 新，Java 为主），每个 subject 一个 `.tar`，从 SourceForge `irblsensitivity` 逐仓下载，内含 bug report + **对应版本的源码快照**；官方口径 10,017 条 bug report
- 实测带宽：`curl` 单连接约 **100–120 KB/s**（Commons/CSV.tar 74.1 MB，15 分钟只下到 23.8 MB）
- 推算：单科目 10–25 分钟；51 个 subject（Wildfly/Spring 系单包更大）合计 **数十小时**，不可行
- 处理：CSV.tar 继续后台续传；同时改用该方向的新一代替代数据集 **BeetleBox**（`bug-localization/BeetleBox`，HF 托管，10,445 条，含 `before_fix_sha`），抽 1,000 条（c++ 360 / js 261 / java 190 / python 159 / go 30，18 仓）作为第 6 项，**在报告里明确标注它是替代，不是 Bench4BL 本身**

## 3. SWE-PolyBench Verified 382 题（v2.1.0，C: NVMe，6 分片）

- 落盘 **381/382**，cbm=False 0，ok=False 0；缺的 1 条是 `huggingface__transformers-25884`（巨仓 checkout 未落盘，见日志）
- **all-gold**：@1 **20.2**｜@3 **30.4**｜@5 **36.0**｜@10 **41.7**
- **any-gold**：@1 37.8｜@3 53.0｜@5 59.8｜@10 67.7
- 分语言 all-gold @5 / @10：Python 62.5 / 68.8（n=112）｜Java 42.0 / 47.8（n=69）｜JavaScript 25.0 / 35.0（n=100）｜TypeScript **13.0 / 14.0**（n=100）
- 单题成本：冷建图 5.8–19.4s（dubbo/rocketmq 最大），checkout 1.7–11.0s

## 4. Long Code Arena Bug Localization 150 题（v2.1.0）

- 150/150 落盘，`cbm=False` 0，`ok=False` 0
- **all-gold**：@1 **15.3**｜**@2 19.3（官方 k=2）**｜@3 21.3｜@5 26.0｜@10 30.0
- **any-gold**：@1 50.7｜@2 66.0｜@3 73.3｜@5 78.7｜@10 86.0
- 分语言 all-gold @2 / @5：python 28.0 / 34.0｜java 16.0 / 22.0｜kotlin 14.0 / 22.0
- **多文件 gold 的 107 题：all-gold @2 = 0.9%、@5 = 5.6%（any-gold 66.4% / 79.4%）**

### 补充：业主提供的 `Bench4BL-master.zip`（221 MB）核查结果

- 内容 = 官方 GitHub 仓库源码：`README.md` / `downloads.sh` / `packing.sh` / `unpacking.sh` / `scripts/`（45）/ `techniques/`（1,567，6 套 IRBL 技术实现与其 Eclipse 工程元数据）/ `analysis/`（106，论文结果表）
- **不含数据本体**：压缩包里 `tar/xml/csv` 只有 18 个，且是分析结果表；51 个 subject 的 `.tar`（bug report + 对应版本源码快照）仍需从 SourceForge 下载
- 结论：Bench4BL 依旧处于阻塞状态，阻塞点是**数据托管带宽**，不是解析代码

## 5. MULocBench 1,040 题（v2.1.0）

- 1040/1040 落盘；cbm=False 7 条、ok=False 5 条（待隔离重跑）
- all-gold：@1 12.7｜@3 21.9｜@5 26.1｜@10 30.8
- any-gold：@1 32.6｜@3 50.5｜@5 56.4｜@10 62.7
- 单文件 gold（526 题）：all-gold @5 47.5；多文件 gold（514 题）：all-gold @5 4.1（any 65.6）
- 中途因 C 盘写满（WinError 112）在 766 处中断；清理约 380 GB 索引缓存后改为不保留 checkout 续跑

## 6. Bench4BL 544 题（真数据）

- 数据：浏览器下载的 5 个 subject（CODEC/COLLECTIONS/IO/LANG/MATH），gold 由修复提交反推
- 题目分布：CODEC 22 / COLLECTIONS 73 / IO 79 / LANG 159 / MATH 211
- 运行中

### Bench4BL 第一次跑的分数作废（已定位原因）

- 首跑 537 题得到 all-gold @1 1.5 / @5 4.7 / @10 7.3——数字不可用
- 原因：query 抽取写错。JIRA 导出的 RSS 里第一个 <title> 是频道标题，正则抓到了 "ASF JIRA / This file is an XML representation of an issue"，实际 query 只有 56 字符
- 修复：改用 ElementTree 取 `.//item` 的 title + description + comment，query 中位 2–6 KB；同时把 RELEASE-NOTES / NOTICE / LICENSE 也排除出 gold
- 重新生成 533 题（CODEC 17 / COLLECTIONS 72 / IO 77 / LANG 156 / MATH 211），等 BeetleBox 跑完后重跑

### Bench4BL 533 题（修好 query 后，有效）

- 533/533 落盘，cbm=False 0，ok=False 0
- all-gold：@1 **67.2**｜@5 **79.4**｜@10 **82.7**
- any-gold：@1 81.4｜@5 91.7｜@10 94.0
- 单文件 gold（429 题）：@5 91.8；多文件 gold（104 题）：@5 27.9（any 91.3）
- 首跑（query 抽取错误）的结果已隔离到 results/bench4bl-quarantine-invalid-query，不采用

### Bench4BL AspectJ 284 题（legacy 格式，进行中）

- AspectJ 是旧格式：gold 在 bugrepo/repository.xml 的 <fixedFiles>，base = fixdate 前最后一个提交
- 路径前缀自动归一（org.aspectj/modules/weaver/... → weaver/...），284/286 映射成功

### Bench4BL 的一个事实（记录，不作分析）

- 533 条任务里，query 中出现 gold 文件名的占 **33.0%**，出现 gold 类名（去掉 .java）的占 **88.6%**
- 即：Java issue 报告本身通常直接点名类名，这与 SWE-bench 的自然语言 issue 文本性质不同

## 总表（v2.1.0 @8e3fde3，C: NVMe，全部 all-gold，附 any-gold）

| 基准 | n | @1 | @3 | @5 | @10 | any@1 / any@5 / any@10 |
|---|---:|---:|---:|---:|---:|---|
| SWE-bench Lite | 274 | 45.3 | 64.6 | 73.4 | 82.8 | 45.3 / 73.4 / 82.8 |
| Multi-SWE | 298 | 30.9 | 49.7 | 56.0 | 65.4 | 52.3 / 80.9 / 89.3 |
| SWE-PolyBench Verified | 382 | 20.2 | 30.4 | 35.9 | 41.9 | 37.7 / 59.7 / 67.8 |
| LCA Bug Localization | 150 | 15.3 | 21.3 (k=2: 19.3) | 26.0 | 30.0 | 50.7 / 78.7 / 86.0 |
| MULocBench | 1040 | 12.6 | 21.9 | 26.1 | 30.8 | 32.6 / 56.5 / 62.9 |
| Bench4BL（Commons 5 科目） | 533 | 67.2 | — | 79.4 | 82.7 | 81.4 / 91.7 / 94.0 |
| Bench4BL AspectJ（legacy） | 284 | 10.9 | — | 19.0 | 20.4 | 30.3 / 50.0 / 58.1 |
| BeetleBox | 990 | 4.8 | — | 9.5 | 12.8 | 18.3 / 38.2 / 48.5 |

### 跑批中发现的问题（事实清单）

1. v2.1.0 首版 ac933d7 自带 3 条测试失败（已报给开发，8e3fde3 修复，64/64 绿）
2. 建图 60s 硬超时导致 6 泳道并发时 4/6 分片静默降级（8e3fde3 已改为可配 + 打 warning）
3. C 盘被索引缓存撑满一次（380 GB），MULocBench 在 766/1040 中断后清理续跑
4. Bench4BL 首跑 query 抽取错误（只拿到 RSS 频道标题），已作废隔离重跑
5. Bench4BL AspectJ 是旧格式（无 bugs.txt），gold 在 repository.xml，需单独适配
6. Multi-SWE 有 2 条 go-zero 题 locate 返回空（no_candidates），保留为事实
7. BeetleBox 有 4 题 checkout 失败（react/ansible/svelte 巨仓），补跑后仍 2 条 ok=False
8. Bench4BL 的 Java issue 文本里 88.6% 直接出现 gold 类名（33.0% 出现文件名）
9. RepoBench 未重跑：本轮队列聚焦定位类，检索类沿用 v2.0 结果
10. 仍缺 8 个 Bench4BL 科目（COMPRESS/CONFIGURATION/CRYPTO/WEAVER/ENTESB/JBMETA/AMQP/LDAP），SourceForge 对脚本客户端 403

## 追加：Bench4BL 扩样（2026-11-30 22:25）

新增 3 个科目（COMPRESS 89 / CONFIGURATION 108 / WEAVER 2，共 199 题，cbm=False 0）：

| 批次 | n | @1 | @5 | @10 | any@1 / @5 / @10 |
|---|---:|---:|---:|---:|---|
| Commons 5 科目（旧） | 533 | 67.2 | 79.4 | 82.7 | 81.4 / 91.7 / 94.0 |
| Commons 3 科目（新） | 199 | 51.8 | 74.9 | 80.4 | 67.8 / 92.0 / 96.5 |
| **Commons 8 科目合并** | **732** | **63.0** | **78.1** | **82.1** | **77.7 / 91.8 / 94.7** |

仍未拿到：CRYPTO（Commons 第 10 个）、JBoss 2 个、Spring 2 个——SourceForge 对这些路径返回项目页而非文件，需人工在文件列表里点。

## 追加：Bench4BL Commons 全量（10 科目，2026-11-30 22:42）

| 科目 | bugs | 映射 |
|---|---:|---:|
| CODEC | 42 | 22 |
| COLLECTIONS | 92 | 73 |
| COMPRESS | 113 | 89 |
| CONFIGURATION | 133 | 108 |
| CRYPTO | 8 | 7 |
| CSV | 14 | 14 |
| IO | 91 | 79 |
| LANG | 217 | 159 |
| MATH | 245 | 211 |
| WEAVER | 2 | 2 |
| **合计** | **957** | **764** |

**Commons 全量 736 题**（去重后计分口径）：all-gold @1 **62.9**｜@5 **78.0**｜@10 **82.1**；any-gold 77.9 / 91.8 / 94.7。

未拿到：JBoss（ENTESB/JBMETA）、Spring（AMQP/LDAP）——浏览器连续多文件下载被 Chrome 的「允许多个文件」策略拦住，5 个任务停在 `.crdownload`，需人工放行一次。

## 追加：Bench4BL JBoss + Spring（2026-11-30 22:50）

| 科目 | 家族 | 映射题数 |
|---|---|---:|
| JBMETA | JBoss | 15 |
| AMQP | Spring | 85 |
| LDAP | Spring | 46 |
| **小计** | | **132**（计分） |

该批 all-gold @1 **35.6**｜@5 **50.0**｜@10 **59.8**（any 57.6 / 80.3 / 88.6）——明显低于 Commons 组的 62.9 / 78.0 / 82.1。

**Bench4BL 合计（Commons 10 + JBoss 1 + Spring 2）**：869 题，all-gold @1 **58.7**｜@5 **73.8**｜@10 **78.7**；any-gold 74.8 / 90.1 / 93.8。

未完成：ENTESB（JBoss，131 MB）浏览器下载停在 131.59 MB 不再推进，镜像连接中断；重开标签页未恢复。
