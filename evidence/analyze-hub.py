"""Test the "hub dilution" hypothesis with file-size evidence.

Idea: if two-zone PPR is pulling hub files (big, heavily imported) to the top, then on the cases we
miss, the gold file should be systematically *smaller* than the files we ranked above it, and the
gold's size percentile inside its repo should be low.

Output: hit vs miss comparison of (a) gold size percentile, (b) predicted-top-1 size percentile,
(c) how often the gold is smaller than the predicted median.
"""
import json
import statistics
from pathlib import Path

LAB = Path(__file__).resolve().parent
REPOS = Path(r"D:\Agent-Studio\Antigravity-Workspace\.zc-swe-lite-repos")
EXT = {".py", ".pyi", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs", ".java", ".kt", ".c", ".cc",
       ".cpp", ".h", ".hpp", ".rb", ".php", ".cs"}
SKIP = {".git", "node_modules", "build", "dist", ".venv", "__pycache__", ".mypy_cache"}

size_cache = {}


def repo_sizes(root: Path):
    key = str(root)
    if key in size_cache:
        return size_cache[key]
    sizes = {}
    for p in root.rglob("*"):
        if p.is_dir() or p.suffix.lower() not in EXT:
            continue
        if any(part in SKIP for part in p.relative_to(root).parts):
            continue
        try:
            sizes[p.relative_to(root).as_posix()] = p.stat().st_size
        except OSError:
            continue
    size_cache[key] = sizes
    return sizes


def percentile(sizes, path):
    if path not in sizes or not sizes:
        return None
    ordered = sorted(sizes.values())
    v = sizes[path]
    import bisect

    return bisect.bisect_left(ordered, v) / len(ordered)


def main():
    cases = {}
    for f in sorted((LAB / "swe-lite-results").glob("cases*.jsonl")):
        for line in f.read_text(encoding="utf8").splitlines():
            line = line.strip()
            if line:
                c = json.loads(line)
                cases[c["instance_id"]] = c

    rows = []
    for cid, c in cases.items():
        root = REPOS / f"{c['repo'].replace('/', '__')}--{c['commit']}"
        if not root.is_dir():
            continue
        sizes = repo_sizes(root)
        if not sizes:
            continue
        gold = c["gt"]["file"][0]
        g_pct = percentile(sizes, gold)
        p_pct = percentile(sizes, c["files"][0]) if c["files"] else None
        pm = [percentile(sizes, f) for f in c["files"][:10]]
        pm = [x for x in pm if x is not None]
        hit1 = gold in set(c["files"][:1])
        hit5 = gold in set(c["files"][:5])
        rows.append({"id": cid, "repo": c["repo"], "gold_pct": g_pct, "pred1_pct": p_pct,
                     "pred_median_pct": statistics.median(pm) if pm else None,
                     "hit1": hit1, "hit5": hit5,
                     "gold_bytes": sizes.get(gold), "pred1_bytes": sizes.get(c["files"][0]) if c["files"] else None})

    def agg(label, subset):
        if not subset:
            return
        g = [r["gold_pct"] for r in subset if r["gold_pct"] is not None]
        p = [r["pred1_pct"] for r in subset if r["pred1_pct"] is not None]
        m = [r["pred_median_pct"] for r in subset if r["pred_median_pct"] is not None]
        print(f"{label:<12} n={len(subset):3d}  gold 体积分位中位={statistics.median(g)*100:5.1f}%  "
              f"预测top1 分位中位={statistics.median(p)*100:5.1f}%  预测top10 分位中位={statistics.median(m)*100:5.1f}%")

    print("假设：漏掉的 gold 是被'更大的 hub 文件'顶掉的")
    agg("命中@1", [r for r in rows if r["hit1"]])
    agg("命中@5(非@1)", [r for r in rows if r["hit5"] and not r["hit1"]])
    agg("未进@5", [r for r in rows if not r["hit5"]])

    miss = [r for r in rows if not r["hit5"] and r["gold_pct"] is not None and r["pred1_pct"] is not None]
    smaller = sum(1 for r in miss if r["gold_pct"] < r["pred1_pct"])
    print(f"\n未进@5 的 {len(miss)} 题里，gold 比我们排第一的文件**更小**的比例：{smaller}/{len(miss)} = {smaller/len(miss)*100:.1f}%")

    out = LAB / "swe-lite-bm25" / "hub-analysis.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"rows": rows}, indent=1) + "\n", encoding="utf8")
    print(f"\n明细写入 {out}")


if __name__ == "__main__":
    main()
