"""Fair BM25 control for SWE-bench Lite localization.

The in-process CBM-FTS control is a full-text index, not the paper's BM25. To answer
"is the tool better than a lexical baseline on the same repos", this builds plain Okapi BM25
(k1=1.5, b=0.75) over each instance's worktree source files and ranks them for the same problem
statement, scored with the same gold (czlll `edit_functions`) and the same Acc@k rule.

Usage: python run-swe-lite-bm25.py [--limit N]
"""
import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path
from statistics import median

import pyarrow.parquet as pq

LAB = Path(__file__).resolve().parent
REPOS = Path(r"D:\Agent-Studio\Antigravity-Workspace\.zc-swe-lite-repos")
TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+")
SRC_EXT = {".py", ".pyi", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs", ".java", ".kt", ".c", ".cc",
           ".cpp", ".h", ".hpp", ".rb", ".php", ".cs", ".swift", ".m", ".scala"}
SKIP_DIRS = {".git", "node_modules", "build", "dist", ".venv", "__pycache__", ".mypy_cache",
             "site-packages", ".tox", ".eggs"}
MAX_BYTES = 400_000


SPLIT_RE = re.compile(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+")


def tokenize(text, split_identifiers=False):
    toks = TOKEN_RE.findall(text.lower())
    if not split_identifiers:
        return toks
    # stress test: also index sub-words of snake_case / camelCase identifiers, which a
    # code-tuned lexical baseline would do. If BM25 stays ahead under this variant, the
    # "we are on par" conclusion is not an artifact of a weak tokenizer.
    out = []
    for t in toks:
        out.append(t)
        for part in re.split(r"[_\W]+", t):
            if part and part != t:
                out.extend(p.lower() for p in SPLIT_RE.findall(part) or [part])
    return out


def index_repo(root: Path, split_identifiers: bool = False):
    docs = {}
    for p in root.rglob("*"):
        if p.is_dir() or p.suffix.lower() not in SRC_EXT:
            continue
        if any(part in SKIP_DIRS for part in p.relative_to(root).parts):
            continue
        try:
            if p.stat().st_size > MAX_BYTES:
                continue
            text = p.read_text(encoding="utf8", errors="ignore")
        except Exception:  # noqa: BLE001
            continue
        docs[p.relative_to(root).as_posix()] = tokenize(text, split_identifiers)
    return docs


def bm25_rank(query, docs, k1=1.5, b=0.75, topk=10, split_identifiers=False):
    qtok = tokenize(query, split_identifiers)
    n = len(docs)
    if not n or not qtok:
        return []
    avgdl = sum(len(v) for v in docs.values()) / n or 1.0
    df = Counter()
    for toks in docs.values():
        for t in set(toks):
            df[t] += 1
    idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}
    scored = []
    for path, toks in docs.items():
        tf = Counter(toks)
        dl = len(toks) or 1
        s = 0.0
        for t in qtok:
            f = tf.get(t)
            if not f:
                continue
            s += idf.get(t, 0.0) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * dl / avgdl))
        if s > 0:
            scored.append((s, path))
    scored.sort(key=lambda kv: (-kv[0], kv[1]))
    return [p for _, p in scored[:topk]]


def gold_files(edit_functions):
    out = []
    for ef in edit_functions or []:
        path = str(ef).split(":", 1)[0]
        if path not in out:
            out.append(path)
    return out


def rate(records, pred_key, k):
    n = allc = 0
    for r in records:
        gold = set(r["gold"])
        if not gold:
            continue
        n += 1
        if gold <= set(r[pred_key][:k]):
            allc += 1
    return (n, round(allc / n, 4) if n else None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--split-identifiers", action="store_true")
    ap.add_argument("--dump-cases", type=Path, default=None,
                    help="write per-case predictions (tool vs bm25) for offline fusion studies")
    ap.add_argument("--out", type=Path, default=None)
    a = ap.parse_args()
    if a.out is None:
        a.out = LAB / "swe-lite-bm25" / ("summary-split-id.json" if a.split_identifiers else "summary.json")

    rows = pq.read_table(LAB / "swe-lite-data" / "czlll-localization-gt.parquet").to_pylist()
    rows.sort(key=lambda r: r["instance_id"])
    if a.limit:
        rows = rows[: a.limit]

    cases = {}
    for f in sorted((LAB / "swe-lite-results").glob("cases*.jsonl")):
        for line in f.read_text(encoding="utf8").splitlines():
            line = line.strip()
            if line:
                c = json.loads(line)
                cases[c["instance_id"]] = c

    records, missing = [], []
    for i, r in enumerate(rows, 1):
        c = cases.get(r["instance_id"])
        slug = r["repo"].replace("/", "__")
        commit = (c["commit"] if c else r["base_commit"][:12])
        root = REPOS / f"{slug}--{commit}"
        if not root.is_dir():
            missing.append(r["instance_id"])
            continue
        docs = index_repo(root, a.split_identifiers)
        pred = bm25_rank(r["problem_statement"], docs, split_identifiers=a.split_identifiers)
        records.append({"instance_id": r["instance_id"], "repo": r["repo"], "gold": gold_files(r.get("edit_functions")),
                        "bm25": pred, "tool": c["files"] if c else [], "files_n": len(docs)})
        if i % 20 == 0:
            print(f"[{i}/{len(rows)}] done, records={len(records)}", flush=True)

    summary = {
        "method": "Okapi BM25 (k1=1.5,b=0.75) over worktree source files, top-10",
        "scored": len(records),
        "missing_checkouts": missing,
        "median_files_indexed": median(r["files_n"] for r in records) if records else None,
        "bm25": {f"Acc@{k}": rate(records, "bm25", k) for k in (1, 3, 5, 10)},
        "tool": {f"Acc@{k}": rate(records, "tool", k) for k in (1, 3, 5, 10)},
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
    if a.dump_cases is not None:
        a.dump_cases.parent.mkdir(parents=True, exist_ok=True)
        with a.dump_cases.open("w", encoding="utf8", newline="\n") as fh:
            for r in records:
                fh.write(json.dumps(r, ensure_ascii=True) + "\n")
        print(f"dumped {len(records)} cases -> {a.dump_cases}")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
