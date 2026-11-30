# 远端开发接手清单（REMOTE-DEV）

> 给**另一台机器上的 agent** 用：clone 本仓库后，按第 2 节把环境配好，按第 5 节开工。
> 本文件只写"要装什么、怎么验、有哪些坑"，不重复产品说明（那是 README 的事）。

---

## 1. 你要接手的是什么

**只有 `main` 一个分支。** 所有能在远端用得上的东西都已经在 main 里：

| 内容 | 位置 |
|---|---|
| v2.0 已发布基线 + **v2.1 进行中的代码**（RRF 融合、repomap-lite、正文 BM25、可选 rerank；测试 60/60 绿） | `src/`、`tests/` |
| 七个公开基准的脚手架与原始结果 | `evidence/` |
| 施工蓝图与历史交接 | `docs/planning/` |
| 环境清单（就是本文件） | `REMOTE-DEV.md` |

```bash
git clone https://github.com/Zegel-None/ZoomCockpit.git
cd ZoomCockpit            # 直接在 main 上开发
```

---

## 2. 环境清单（必需）

| # | 依赖 | 版本要求 | 本机实测 | 安装 | 验证 |
|---|---|---|---|---|---|
| 1 | **Node.js** | `>= 22.5`（需要 `node:sqlite`） | v26.13.1 | 官方安装包 / nvm | `node -v` |
| 2 | **git** | 任意较新版本 | 2.56.1 | 系统包 | `git --version` |
| 3 | **ripgrep**（可选但强烈建议） | 任意 | 14.x | `winget install BurntSushi.ripgrep.MSVC` / `apt install ripgrep` | `rg --version` |
| 4 | **磁盘** | ≥ 120 GB 空闲（跑全量基准时） | C: 70 GB / D: 1.9 TB | — | — |

**生产运行零 npm 依赖**：`node bin/zoom-cockpit.mjs` 直接可跑。只有跑测试才需要装 devDependency：

```bash
npm install          # 只装 vitest
npm test             # 期望：Test Files 14 passed / Tests 60 passed
```

---

## 3. 图谱引擎（跑定位基准必需）

`locate` 的图信号来自 `codebase-memory-mcp`，仓库不携带二进制：

```bash
node bin/zoom-cockpit.mjs setup --check   # 检查
node bin/zoom-cockpit.mjs setup           # 下载到 ~/.cache/zoom-cockpit/bin/
```

- Windows 产物：`%USERPROFILE%\.cache\zoom-cockpit\bin\codebase-memory-mcp.exe`
- Linux/macOS：同名目录下的对应二进制
- **没有它也能跑**，但会退化成 rg 兜底，基准分数会不同（且本仓库的基准数字不适用）

---

## 4. 跑基准还要装什么（只在需要复测时）

| 依赖 | 版本 | 用途 | 安装 |
|---|---|---|---|
| Python | ≥ 3.10（实测 3.12.14） | `evidence/run-*.py` | 系统包 / uv |
| `pyarrow` | 任意较新 | 读 parquet（SWE-bench / RepoBench） | `pip install pyarrow` |
| `requests` | 任意较新 | 下载 codeload tar.gz | `pip install requests` |
| `huggingface_hub` | 任意较新 | 拉数据集 | `pip install huggingface_hub` |
| 网络 | — | huggingface.co、codeload.github.com | 能 200 即可 |

**不需要** pandas / numpy / datasets / torch——脚本刻意只用 pyarrow。

首次跑基准会自动下载源码快照（约 **8 GB + 6 GB**，放在你指定的 `--repos-dir`），不需要 git clone。

---

## 5. 开工顺序

```text
1. npm test                         # 先确认 60/60 绿（分支上）
2. node bin/zoom-cockpit.mjs brief --root <某个仓库>     # 冒烟：能出 Zoom-0 地图
3. 读 evidence/README.md 与 evidence/06-提升方向-*.md     # 知道要改什么、怎么验收
4. 改 src/（每次只做一条）
5. npm test                         # 单测必须继续绿
6. 用 evidence/run-swe-lite.py 与 run-multiswe.py 复测   # 至少跑其中一个榜，看指标方向
7. 提交：分支上 commit，PR 到 main
```

**验收纪律**（来自本轮实测，必须遵守）：每条改动都要在**同一套 harness、同一个最强基线**（BM25 的"标识符切分"版）上测；
只在 Multi-SWE 涨、把 SWE-bench Lite 跑崩的改动**不算成功**。

---

## 6. 五个坑（都在本机踩过）

1. **索引缓存路径必须纯 ASCII**。路径含中文时引擎 exit 1、索引为空、`locate` 恒 `index_unavailable`，**分数静默变 0**。
2. **并发别超过 2 条泳道 × `CBM_WORKERS=4`**。更高并发会让建图卡在 120 s 超时，结果里出现 `cbm_available=false`（悄悄降级），这种记录要隔离重跑。
3. **`run-multiswe.py` 不清索引缓存**：python×100 一轮留 29 GB，记得手动删 `%TEMP%/zc-mswe-idx-*`。
4. **Windows 长路径**：`git config --global core.longpaths true`，并确认注册表 `LongPathsEnabled=1`（少部分仓库深层目录会超 260 字符）。
5. **PowerShell 变量名不区分大小写**：`$LOG` 与 `$log` 是同一个变量，写驱动脚本时别用同名。

---

## 7. 不要拉进仓库的东西

`.gitignore` 已覆盖常见项；另外**不要**把下面这些提交进来（体积大且可再生）：

- 源码快照与 worktree：`.zc-swe-lite-repos/`（7.8 GB）、`.zc-multiswe/_snap/`（6.2 GB）
- HF 缓存、CBM 索引目录、`node_modules/`
- 跑批日志（`*.log`，60 个）

---

## 8. 远端与本地的一处差异

本轮所有基准是在 **Windows** 上跑的（脚本里有 `.ps1` 分块驱动与 Windows 路径）。
Python 脚本本身跨平台，换 Linux 时只需改路径常量；PowerShell 驱动可以不用，直接 `python run-swe-lite.py ... --shards 2 --shard 0` 两个进程并行即可。

---

## 9. 交接文档索引

| 想知道 | 文件 |
|---|---|
| 基准的全部结论与口径 | `evidence/RESULTS-authoritative-2026-11-30.md` |
| 每题的原始数据 | `evidence/*/cases.jsonl` |
| 哪些数字被推翻过（10 条） | `evidence/HANDOFF-2026-11-30.md` 第 9 节 |
| 逐次跑批台账 | `evidence/TEST-LEDGER-2026-11-30.md` |
| 怎么复现 | `evidence/REPRODUCE.md` |
| 下一步改什么 | `evidence/06-提升方向-外部借鉴-2026-11-30.md` |
| 历史施工蓝图（v2 架构 / v2.1 双档） | `docs/planning/01–04` |
| 竞品与论文调研 | `docs/research/07-cockpit-products/` |
| 第三方参考实现（Aider RepoMap） | `docs/reference/aider-repomap.py` |
| 早期交接与优化说明（历史存档） | `docs/history/` |
