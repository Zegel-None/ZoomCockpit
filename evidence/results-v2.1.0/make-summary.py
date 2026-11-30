"""Aggregate every benchmark result dir under C:\\AI\\bench\\results into one fact table."""
import json
import glob
from pathlib import Path

ROOT = Path(r"C:\AI\bench\results")

BENCHES = [
    ("SWE-bench Lite 274", "swe-lite", (1, 3, 5, 10)),
    ("Multi-SWE 300", "multiswe-*", (1, 3, 5, 10)),
    ("SWE-PolyBench Verified 382", "polybench", (1, 3, 5, 10)),
    ("LCA Bug Localization 150", "lca", (1, 2, 3, 5, 10)),
    ("MULocBench 1,040", "mulocbench", (1, 3, 5, 10)),
    ("Bench4BL 533", "bench4bl", (1, 5, 10)),
    ("Bench4BL AspectJ 284", "bench4bl-aspectj", (1, 5, 10)),
    ("BeetleBox 1,000", "beetlebox", (1, 5, 10)),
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
    print("| 基准 | n | " + " | ".join("all@k / any@k" for _ in (0,)) + " | cbm=False | ok=False |")
    print("|---|---:|" + "---:|" * 3)
    for name, pat, ks in BENCHES:
        rows = load(pat)
        if not rows:
            print(f"| {name} | 0 | — | — | — |")
            continue
        cells = []
        n = 0
        for k in ks:
            m = metric(rows, k)
            if m:
                cells.append(f"k={k}: {m[0]} / {m[1]}")
                n = m[2]
        bad_cbm = sum(1 for r in rows if not r.get("cbm_available"))
        bad_ok = sum(1 for r in rows if not r.get("ok"))
        print(f"| {name} | {n or len(rows)} | " + " | ".join(cells) + f" | {bad_cbm} | {bad_ok} |")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
