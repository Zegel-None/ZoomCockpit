"""Prepare SWE-PolyBench (Amazon Science) as tasks.jsonl for run-loc.py.

Gold = files touched by the PR `patch` (test files excluded, SWE-bench convention).
Usage:
  python prep-polybench.py --variant verified   -> 382 tasks
  python prep-polybench.py --variant full       -> 2110 tasks
"""
import argparse
import csv
import json
import re
from pathlib import Path

TEST_PAT = re.compile(r"(^|/)(tests?|__tests__|spec|specs)/|(^|/)(test_|test-)[^/]*$|[._-](test|spec)\.[a-z]+$|Test\.(java|kt|scala)$|Tests\.(java|kt|scala)$")
DIFF_PAT = re.compile(r"^diff --git a/(.+?) b/(.+)$", re.M)


def gold_from_patch(patch: str) -> list[str]:
    files = []
    for a, b in DIFF_PAT.findall(patch or ""):
        p = b if b != "/dev/null" else a
        if p and not TEST_PAT.search(p):
            files.append(p)
    return sorted(set(files))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--variant", choices=["verified", "full"], default="verified")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--csv", type=Path, default=None, help="local test.csv (skips HF download)")
    args = ap.parse_args()

    if args.csv:
        path = args.csv
    else:
        from huggingface_hub import hf_hub_download

        repo = "AmazonScience/SWE-PolyBench_Verified" if args.variant == "verified" else "AmazonScience/SWE-PolyBench"
        path = Path(hf_hub_download(repo, "test.csv", repo_type="dataset"))

    csv.field_size_limit(10**9)
    rows = list(csv.DictReader(path.open(encoding="utf8", errors="replace")))
    n_out = 0
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf8", newline="\n") as fh:
        for r in rows:
            gold = gold_from_patch(r.get("patch", ""))
            if not gold:
                continue
            fh.write(json.dumps({
                "instance_id": r["instance_id"],
                "repo": r["repo"],
                "base_commit": r["base_commit"],
                "problem_statement": r.get("problem_statement", ""),
                "gold_files": gold,
                "lang": r.get("language", ""),
                "variant": args.variant,
            }, ensure_ascii=True) + "\n")
            n_out += 1
    print(f"{args.variant}: {len(rows)} rows -> {n_out} tasks with gold files -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
