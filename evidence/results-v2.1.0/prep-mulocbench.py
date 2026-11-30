"""Prepare MULocBench (arXiv 2509.25242) as tasks.jsonl.

Gold = every path in `file_loc.files[]` (code, config, doc, test, asset all included —
that is the point of this benchmark). `file_loc` is a Python-literal string.
"""
import argparse
import ast
import json
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--jsonl", type=Path, default=None, help="local all_data_card.jsonl")
    args = ap.parse_args()

    if args.jsonl:
        p = args.jsonl
    else:
        from huggingface_hub import hf_hub_download

        p = Path(hf_hub_download("somethingone/MULocBench", "all_data_card.jsonl", repo_type="dataset"))

    n = 0
    skipped = 0
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf8", newline="\n") as fh:
        for line in p.read_text(encoding="utf8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            try:
                loc = ast.literal_eval(r.get("file_loc") or "{}")
            except Exception:  # noqa: BLE001
                skipped += 1
                continue
            files = [str(f.get("path", "")).lstrip("./") for f in loc.get("files", []) if f.get("path")]
            files = sorted(set(files))
            if not files:
                skipped += 1
                continue
            repo = f"{r['organization']}/{r['repo_name']}"
            fh.write(json.dumps({
                "instance_id": "muloc-" + str(abs(hash(r.get("iss_html_url", ""))) % 10**10),
                "repo": repo,
                "base_commit": loc.get("base_commit") or r.get("base_commit"),
                "problem_statement": (r.get("title") or "") + "\n\n" + (r.get("body") or ""),
                "gold_files": files,
                "lang": "python",
                "issue_label": r.get("iss_label"),
                "multi_file": len(files) > 1,
            }, ensure_ascii=True) + "\n")
            n += 1
    print(f"mulocbench: {n} tasks (skipped {skipped}) -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
