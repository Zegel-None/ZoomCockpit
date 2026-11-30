"""Spot-checks for the RepoBench-R run (hit@1 / rank2-5 / miss)."""
import collections
import json
from pathlib import Path

LAB = Path(__file__).resolve().parent
rows = [json.loads(l) for l in (LAB / "repobench-results" / "cases.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
rows = [r for r in rows if r.get("ok") and r.get("gold_used")]
print("scored", len(rows))
print("candidates>10:", dict(collections.Counter(r["n_candidates"] > 10 for r in rows)))

hit1 = [r for r in rows if r.get("first_gold_rank") == 1]
mid = [r for r in rows if isinstance(r.get("first_gold_rank"), int) and 1 < r["first_gold_rank"] <= 5]
miss = [r for r in rows if r.get("first_gold_rank") is None]
print("hit1", len(hit1), "mid", len(mid), "miss", len(miss))

for label, pool in (("HIT@1", hit1), ("RANK2-5", mid), ("MISS@10", miss)):
    if not pool:
        continue
    ex = pool[0]
    print("---", label, ex["id"], "(" + ex["repo"] + ")", "n_cand=", ex["n_candidates"], "gold=", ex["gold_used"])
    print("    top5:", ex["top10"][:5])
