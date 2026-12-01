"""v3.0.0 一键盘点：把 results-v3.0.0 下所有基准的 cases*.jsonl 汇总成一张表。

只读聚合，不启动任何基准。用法：
    python make-summary-v3.py            # 打印 Markdown 表
    python make-summary-v3.py --md out.md # 同时写入文件
"""
import argparse
import glob
import json
from pathlib import Path

ROOT = Path(r"C:\AI\bench\results-v3.0.0")

BENCHES = [
    ("SWE-bench Lite", "swe-lite", (1, 3, 5, 10), 274),
    ("Multi-SWE", "multiswe-*", (1, 3, 5, 10), 300),
    ("SWE-PolyBench Verified", "polybench", (1, 3, 5, 10), 382),
    ("LCA Bug Localization", "lca", (1, 2, 3, 5, 10), 150),
    ("MULocBench", "mulocbench", (1, 3, 5, 10), 1040),
    ("Bench4BL (14 subjects)", "bench4bl", (1, 5, 10), 1209),
    ("BeetleBox", "beetlebox", (1, 5, 10), 1000),
]


def load(pattern: str):
    rows = []
    for d in sorted(glob.glob(str(ROOT / pattern))):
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
    # Multi-SWE runner schema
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
        "# ZoomCockpit v3.0.0 基准结果",
        "",
        "> 被测：v3.0.0 `d7d9e23`（`npm test` 72/72 绿）。口径：`locate --compact --k 10 --budget 4000`，全默认参数，零模型。",
        "> all-gold = 金标全部落在 top-k 内；any-gold = 命中任意一个。只记事实。",
        "> LCA 的官方评价点是 k=2，因此单独列出 @2 列；其余基准没有 @2。",
        "",
        "| 基准 | 已跑 / 总数 | @1 | @2 | @3 | @5 | @10 | any@1 | any@5 | any@10 | cbm=False | ok=False |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]

    for name, pat, ks, expected in BENCHES:
        rows = load(pat)
        bad_cbm = sum(1 for r in rows if not r.get("cbm_available"))
        bad_ok = sum(1 for r in rows if not r.get("ok"))
        cells = {}
        n_scored = 0
        for k in ks:
            m = metric(rows, k)
            if m:
                cells[k] = m[0]
                cells[f"any{k}"] = m[1]
                n_scored = m[2]
        def c(key):
            return f"{cells[key]:.1f}" if key in cells else "—"
        lines.append(
            f"| {name} | {len(rows)} / {expected} | {c(1)} | {c(2)} | {c(3)} | {c(5)} | {c(10)} | "
            f"{c('any1')} | {c('any5')} | {c('any10')} | {bad_cbm} | {bad_ok} |"
        )

    lines += ["", "## RepoBench（检索类，单独口径）", ""]
    rb_files = glob.glob(str(ROOT / "repobench" / "summary*.json")) + glob.glob(str(ROOT / "repobench" / "*.json"))
    if rb_files:
        for f in sorted(set(rb_files)):
            lines.append(f"- `{Path(f).name}`")
    else:
        lines.append("- 未跑")

    text = "\n".join(lines) + "\n"
    print(text)
    if args.md:
        args.md.write_text(text, encoding="utf8", newline="\n")
        print(f"wrote {args.md}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
