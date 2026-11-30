# External Wild Repositories Benchmark Summary (k = 10)

> Generated at: 2026-11-30T05:46:12.855Z

## 1. Navigation Accuracy & Context Token Cost (`git` commit history split)

| Repository | Files | Queries | Method | R@1 | R@3 | R@5 | R@10 | MRR | Avg Tokens | Avg ms |
|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|
| `zc-wild-dayjs` | 188 | 150 | `grep-raw` | 34.0% | 56.7% | 64.7% | 72.7% | 0.461 | 1031.0 | 5.28 |
| `zc-wild-dayjs` | 188 | 150 | `grep-bm25` | 50.7% | 74.7% | 81.3% | 85.3% | 0.638 | 902.8 | 4.66 |
| `zc-wild-dayjs` | 188 | 150 | `cbm-fts` | 35.3% | 50.0% | 51.3% | 56.7% | 0.432 | 357.0 | 11.43 |
| `zc-wild-dayjs` | 188 | 150 | `zoom-locate` | 45.3% | 66.0% | 81.3% | 94.0% | 0.599 | 724.3 | 126.12 |
| `typer` | 341 | 48 | `grep-raw` | 22.9% | 37.5% | 43.8% | 50.0% | 0.324 | 1285.9 | 8.72 |
| `typer` | 341 | 48 | `grep-bm25` | 25.0% | 39.6% | 43.8% | 47.9% | 0.330 | 660.6 | 4.79 |
| `typer` | 341 | 48 | `cbm-fts` | 27.1% | 39.6% | 43.8% | 81.3% | 0.377 | 629.5 | 23.55 |
| `typer` | 341 | 48 | `zoom-locate` | 20.8% | 35.4% | 39.6% | 50.0% | 0.298 | 1013.5 | 303.05 |

## 2. Zoom-2 Skeleton Token Compression & Exported Signature Retention

| Repository | Files | Full-File Tokens | Skeleton Tokens | Token Reduction | Exported Symbol Retention |
|---|---:|---:|---:|---:|---:|
| `zc-wild-dayjs` | 188 | 81,837 | 9,035 | **-89%** | **100%** (2) |
| `typer` | 341 | 188,037 | 20,613 | **-89%** | **100%** (580) |
