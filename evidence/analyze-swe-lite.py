"""Per-repo breakdown + 3 manual spot-checks for the SWE-bench Lite run."""
import collections
import glob
import json
from pathlib import Path

LAB = Path(__file__).resolve().parent
recs = {}
for f in glob.glob(str(LAB / "swe-lite-results" / "cases*.jsonl")):
    for line in open(f, encoding="utf8"):
        line = line.strip()
        if line:
            r = json.loads(line)
            recs[r["instance_id"]] = r
rows = list(recs.values())
rows.sort(key=lambda r: r["instance_id"])

by = collections.defaultdict(lambda: [0, 0, 0])
for r in rows:
    gt = set(r["gt"]["file"])
    top = r["files"]
    b = by[r["repo"]]
    b[0] += 1
    if gt & set(top[:1]):
        b[1] += 1
    if gt & set(top[:5]):
        b[2] += 1

print("repo                              n   Acc@1   Acc@5")
for repo, (n, h1, h5) in sorted(by.items(), key=lambda kv: -kv[1][0]):
    print(f"{repo:<32} {n:3d}  {100*h1/n:5.1f}%  {100*h5/n:5.1f}%")

hit1 = [r for r in rows if set(r["gt"]["file"]) & set(r["files"][:1])]
mid = [r for r in rows if not (set(r["gt"]["file"]) & set(r["files"][:1])) and (set(r["gt"]["file"]) & set(r["files"][:5]))]
miss = [r for r in rows if not (set(r["gt"]["file"]) & set(r["files"][:10]))]
print(f"\n pools: hit@1={len(hit1)} rank2-5={len(mid)} miss@10={len(miss)}")
for label, pool in (("HIT@1", hit1), ("RANK2-5", mid), ("MISS@10", miss)):
    if not pool:
        continue
    ex = pool[0]
    ranks = [i + 1 for i, f in enumerate(ex["files"]) if f in set(ex["gt"]["file"])]
    print(f"\n--- {label}: {ex['instance_id']} ({ex['repo']})")
    print("    gold     :", ex["gt"]["file"])
    print("    top5     :", ex["files"][:5])
    print("    gold rank:", ranks, "| locate_ms", ex["locate_ms"], "| tokens", ex.get("tokens"))
