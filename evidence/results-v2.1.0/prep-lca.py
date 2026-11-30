"""Prepare Long Code Arena bug-localization (JetBrains) as tasks.jsonl.

Official test split = 50 tasks per language (python / java / kt), human-verified.
Gold = `changed_files` (the PR's changed files, test files included — that is the
benchmark's own definition; run-loc reports Acc@k / Recall over all of them).
"""
import argparse
import ast
import json
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--langs", default="java,kt,py")
    ap.add_argument("--data-dir", type=Path, default=None, help="local dir with <lang>/test-00000-of-00001.parquet")
    args = ap.parse_args()

    import pyarrow.parquet as pq

    n_out = 0
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf8", newline="\n") as fh:
        for lang in [x.strip() for x in args.langs.split(",") if x.strip()]:
            if args.data_dir:
                p = args.data_dir / lang / "test-00000-of-00001.parquet"
            else:
                from huggingface_hub import hf_hub_download

                p = Path(hf_hub_download("JetBrains-Research/lca-bug-localization",
                                         f"{lang}/test-00000-of-00001.parquet", repo_type="dataset"))
            rows = pq.read_table(p).to_pylist()
            for r in rows:
                try:
                    changed = ast.literal_eval(r.get("changed_files") or "[]")
                except Exception:  # noqa: BLE001
                    changed = []
                changed = [str(x).lstrip("./") for x in changed if str(x).strip()]
                if not changed:
                    continue
                repo = f"{r['repo_owner']}/{r['repo_name']}"
                fh.write(json.dumps({
                    "instance_id": f"lca-{lang}-{r['id']}",
                    "repo": repo,
                    "base_commit": r["base_sha"],
                    "problem_statement": (r.get("issue_title") or "") + "\n\n" + (r.get("issue_body") or ""),
                    "gold_files": sorted(set(changed)),
                    "lang": lang,
                    "multi_file": len(set(changed)) > 1,
                }, ensure_ascii=True) + "\n")
                n_out += 1
    print(f"lca: {n_out} tasks -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
