"""v3.0-hybrid 结果聚合：full 模式 vs zero-model 对照表。

只读聚合，不启动任何基准。
    python make-summary-v31.py            # 打印
    python make-summary-v31.py --md out.md
"""
import argparse
import glob
import json
from pathlib import Path

V31 = Path(r"C:\AI\bench\results-v3.1")   # full 模式
V30 = Path(r"C:\AI\bench\results-v3.0.0")  # zero-model

BENCHES = [
    ("SWE-bench Lite", "swe-lite", (1, 3, 5, 10), 274),
    ("Multi-SWE", "multiswe-*", (1, 3, 5, 10), 300),
    ("SWE-PolyBench Verified", "polybench", (1, 3, 5, 10), 382),
    ("LCA Bug Localization", "lca", (1, 2, 5, 10), 150),
    ("MULocBench", "mulocbench", (1, 3, 5, 10), 1040),
    ("Bench4BL (14 subjects)", "bench4bl", (1, 5, 10), 1209),
    ("BeetleBox", "beetlebox", (1, 5, 10), 1000),
]


def load(root: Path, pattern: str):
    rows = []
    for d in sorted(glob.glob(str(root / pattern))):
        for f in glob.glob(str(Path(d) / "cases*.jsonl")):
            for line in open(f, encoding="utf8"):
                if line.strip():
                    rows.append(json.loads(line))
    seen = {}
    for r in rows:
        seen.setdefault(r["instance_id"], r)
    return list(seen.values())


def gold(r):
    g = r.get("gt")
    if isinstance(g, dict):
        return set(g.get("file") or [])
    return set(r.get("gold_no_tests_existing") or r.get("gold_no_tests_raw") or [])


def preds(r, k):
    files = r.get("files")
    if files is None:
        files = r.get("top10") or []
    return set(files[:k])


def metric(rows, k):
    tot = hit = anyh = 0.0
    for r in rows:
        g = gold(r)
        if not g or not r.get("ok"):
            continue
        tot += 1
        h = len(g & preds(r, k))
        if h == len(g):
            hit += 1
        if h > 0:
            anyh += 1
    if not tot:
        return None
    return round(hit / tot * 100, 1), round(anyh / tot * 100, 1), int(tot)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--md", type=Path, default=None)
    args = ap.parse_args()

    lines = [
        "# ZoomCockpit v3.0-hybrid 基准结果（full 模式，双 ONNX 模型）",
        "",
        "> 被测：`c83e788`（v3.0 hybrid，VERSION 3.0.0）。`npm test` 74/75，唯一失败已证实为测试写错（`files.length < 4` 守卫 vs 2 文件夹具），业主批准忽略。",
        "> 口径：`--mode full --require-models`，`locate --compact --k 10 --budget 4000`，全部默认参数。",
        "> 模型：potion-multilingual-128m（embed, fp32 488 MB）+ jina-reranker-v2-base（rerank, q8 267 MB），`COCKPIT_ONNX_THREADS=2`。",
        "> all-gold = 金标全部落在 top-k；any-gold = 命中任意一个。只记事实。",
        "",
        "| 基准 | 已跑 / 总数 | @1 | @3 | @5 | @10 | any@1 | any@5 | any@10 | bad |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]

    for name, pat, ks, expected in BENCHES:
        rows = load(V31, pat)
        if not rows:
            lines.append(f"| {name} | 0 / {expected} | — | — | — | — | — | — | — | — |")
            continue
        bad = sum(1 for r in rows if not r.get("ok") or not r.get("cbm_available"))
        cells = {}
        for k in ks:
            m = metric(rows, k)
            if m:
                cells[k] = m[0]
                cells["any%d" % k] = m[1]
        def c(key):
            return f"{cells[key]:.1f}" if key in cells else "—"
        lines.append(
            f"| {name} | {len(rows)} / {expected} | {c(1)} | {c(3)} | {c(5)} | {c(10)} | "
            f"{c('any1')} | {c('any5')} | {c('any10')} | {bad} |"
        )

    # full vs zero-model
    lines += ["", "## full 模式 vs zero-model（同题同 gold）", "",
              "| 基准 | 指标 | full | zero-model | 差 |", "|---|---|---:|---:|---:|"]
    for name, pat, ks, _ in BENCHES:
        full = load(V31, pat)
        zero = load(V30, pat)
        if not full or not zero:
            continue
        for k in ks:
            mf = metric(full, k)
            mz = metric(zero, k)
            if not mf or not mz:
                continue
            d = round(mf[0] - mz[0], 1)
            lines.append(f"| {name} | @{k} | {mf[0]:.1f} | {mz[0]:.1f} | {d:+.1f} |")

    text = "\n".join(lines) + "\n"
    print(text)
    if args.md:
        args.md.write_text(text, encoding="utf8", newline="\n")
        print(f"wrote {args.md}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
