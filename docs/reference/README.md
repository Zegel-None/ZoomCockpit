# reference/：第三方参考实现

这里的文件**不参与构建，不被任何代码 import**。放进来只是因为它们是 v2.1 相关算法的参考实现，
远端开发时不必再去翻上游仓库。

## aider-repomap.py

- **来源**：Aider 的 `repomap.py`（`https://github.com/Aider-AI/aider`）
- **许可**：Apache-2.0（上游仓库 LICENSE）
- **用途**：预算感知的 repo map（PageRank over tag graph）参考，对应本仓库的 `brief --focus` 与 `src/core/repomap-lite.mjs`
- **注意**：这是上游文件的拷贝，若上游升级请以官方仓库为准；本仓库不对它做修改

## 没有收录的外部参考（自行按需拉取）

| 项目 | 地址 | 为什么没收录 |
|---|---|---|
| Oko | `https://github.com/bartlomein/oko` | 完整 Rust 仓库约 196 MB，超出"参考实现"的合理体积 |
| RepoGraph | `https://arxiv.org/abs/2410.14684` | 论文，无独立可装包 |
| LocAgent（Loc-Bench 作者实现） | `https://github.com/gersteinlab/LocAgent` | 评测脚手架，`evidence/` 已包含复现所需的命令与数据 |
| CoSIL | `https://arxiv.org/abs/2503.22424` | 论文 |
| repo2graph | `https://pypi.org/project/repo2graph/` | 同架构竞品，装到远端即可对比，不必 vendor |
