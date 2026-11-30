"""Prepare BeetleBox (bug-localization/BeetleBox, 2024) as tasks.jsonl.

Bench4BL 的官方继任数据集：HF 托管、含 before_fix_sha，可直接用 run-loc.py 跑。
Gold = `updated_files`（修复涉及的文件）。
"""
import argparse
import ast
import json
import random
from pathlib import Path


def parse_files(val):
    if isinstance(val, list):
        return [str(x) for x in val]
    try:
        v = ast.literal_eval(str(val))
        return [str(x) for x in v] if isinstance(v, (list, tuple)) else []
    except Exception:  # noqa: BLE001
        return []


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--sample", type=int, default=1000)
    ap.add_argument("--seed", type=int, default=13)
    ap.add_argument("--jsonl", type=Path, default=None)
    args = ap.parse_args()

    if args.jsonl:
        rows = [json.loads(l) for l in args.jsonl.read_text(encoding="utf8").splitlines() if l.strip()]
    else:
        import pyarrow.parquet as pq
        from huggingface_hub import hf_hub_download

        p = Path(hf_hub_download("bug-localization/BeetleBox", "data/test-00000-of-00001.parquet", repo_type="dataset"))
        rows = pq.read_table(p, columns=[
            "repo_name", "repo_url", "issue_id", "updated_files", "title", "body",
            "before_fix_sha", "language",
        ]).to_pylist()

    cand = []
    for r in rows:
        gold = parse_files(r.get("updated_files"))
        url = (r.get("repo_url") or "").rstrip("/")
        if not gold or not url.startswith("https://github.com/") or not r.get("before_fix_sha"):
            continue
        repo = url.replace("https://github.com/", "")
        cand.append({
            "instance_id": f"beetle-{repo.replace('/', '__')}-{r['issue_id']}",
            "repo": repo,
            "base_commit": r["before_fix_sha"],
            "problem_statement": (r.get("title") or "") + "\n\n" + (r.get("body") or ""),
            "gold_files": sorted(set(gold)),
            "lang": r.get("language"),
        })
    rnd = random.Random(args.seed)
    rnd.shuffle(cand)
    picked = cand[: args.sample] if args.sample else cand
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("\n".join(json.dumps(c, ensure_ascii=True) for c in picked) + "\n", encoding="utf8", newline="\n")
    from collections import Counter
    print(f"beetlebox: {len(cand)} usable -> sampled {len(picked)} -> {args.out}")
    print("  by lang:", dict(Counter(c["lang"] for c in picked)))
    print("  repos:", len({c["repo"] for c in picked}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
