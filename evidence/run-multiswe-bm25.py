"""Fair BM25 control for the Multi-SWE-bench derived-localization run.

Same idea as `run-swe-lite-bm25.py`: plain Okapi BM25 (k1=1.5, b=0.75) over each snapshot's
source files, same query text and same gold, so "graph + PPR vs lexical" is measurable across
languages instead of assumed.

Usage: python run-multiswe-bm25.py [--limit N]
"""
import argparse
import ast
import json
import math
import re
from collections import Counter
from pathlib import Path
from statistics import median

LAB = Path(__file__).resolve().parent
SNAP = Path(r"D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\_snap")
HF = Path(r"D:\Agent-Studio\Antigravity-Workspace\.zc-multiswe\hf-cache")
TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+")
SRC_EXT = {".py", ".pyi", ".ts", ".tsx", ".js", ".jsx", ".go", ".rs", ".java", ".kt", ".c", ".cc",
           ".cpp", ".h", ".hpp", ".rb", ".php", ".cs", ".swift", ".m", ".scala", ".kts"}
SKIP_DIRS = {".git", "node_modules", "build", "dist", "out", "target", ".venv", "__pycache__",
             ".mypy_cache", "site-packages", ".gradle", "vendor"}
MAX_BYTES = 400_000
SOURCES = [
    "multiswe-results", "multiswe-results2", "multiswe-kotlin", "multiswe-cpp-retry",
]


SPLIT_RE = re.compile(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+")


def tokenize(text, split_identifiers=False):
    toks = TOKEN_RE.findall(text.lower())
    if not split_identifiers:
        return toks
    out = []
    for tok in toks:
        out.append(tok)
        for part in re.split(r"[_\W]+", tok):
            if part and part != tok:
                out.extend(p.lower() for p in SPLIT_RE.findall(part) or [part])
    return out


def index_repo(root: Path, split_identifiers=False):
    docs = {}
    for p in root.rglob("*"):
        if p.is_dir() or p.suffix.lower() not in SRC_EXT:
            continue
        if any(part in SKIP_DIRS for part in p.relative_to(root).parts):
            continue
        try:
            if p.stat().st_size > MAX_BYTES:
                continue
            docs[p.relative_to(root).as_posix()] = tokenize(p.read_text(encoding="utf8", errors="ignore"),
                                                            split_identifiers)
        except Exception:  # noqa: BLE001
            continue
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


def build_query(row):
    q = str(row.get("problem_statement") or "").strip()
    if q:
        return q
    parts = []
    for key in ("title", "body"):
        v = str(row.get(key) or "").strip()
        if v:
            parts.append(v)
    return "\n\n".join(parts).strip()


def load_queries(dirs):
    """instance_id -> query, for every source jsonl referenced by the runs we scored."""
    wanted = {}
    for name in dirs:
        f = LAB / name / "cases.jsonl"
        if not f.is_file():
            continue
        for line in f.read_text(encoding="utf8").splitlines():
            line = line.strip()
            if not line:
                continue
            c = json.loads(line)
            wanted[c["instance_id"]] = c.get("source_file")
    queries = {}
    for inst, src in wanted.items():
        if not src:
            continue
        p = HF / src
        if not p.is_file():
            continue
        for line in p.open(encoding="utf8"):
            try:
                row = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            iid = str(row.get("instance_id") or "")
            if not iid:
                num = row.get("number")
                org = str(row.get("org") or "")
                repo = str(row.get("repo") or "")
                slug = repo if "/" in repo else (f"{org}/{repo}" if org else repo)
                if slug and num is not None:
                    iid = f"{slug.replace('/', '__')}-{num}"
            if iid == inst:
                queries[inst] = build_query(row)
                break
    return queries


def rate(records, key, k):
    n = allc = 0
    for r in records:
        gold = set(r["gold"])
        if not gold:
            continue
        n += 1
        if gold <= set(r[key][:k]):
            allc += 1
    return (n, round(allc / n, 4) if n else None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--dirs", default=",".join(SOURCES), help="comma-separated multiswe-* run dirs")
    ap.add_argument("--split-identifiers", action="store_true")
    ap.add_argument("--out", type=Path, default=None)
    a = ap.parse_args()
    if a.out is None:
        a.out = LAB / "multiswe-bm25" / ("summary-split-id.json" if a.split_identifiers else "summary.json")

    claimed, seen = {}, set()
    for name in a.dirs.split(","):
        f = LAB / name / "cases.jsonl"
        if not f.is_file():
            continue
        rows = [json.loads(x) for x in f.read_text(encoding="utf8").splitlines() if x.strip()]
        for r in rows:
            claimed.setdefault(r["lang"], {})[r["instance_id"]] = r
    cases = [r for per in claimed.values() for r in per.values()]
    cases.sort(key=lambda r: r["instance_id"])
    if a.limit:
        cases = cases[: a.limit]

    queries = load_queries(a.dirs.split(","))
    records, missing = [], []
    for i, c in enumerate(cases, 1):
        q = queries.get(c["instance_id"])
        slug = c["repo"].replace("/", "__")
        root = SNAP / f"{slug}--{c['base_commit'][:12]}"
        if not q or not root.is_dir():
            missing.append(c["instance_id"])
            continue
        docs = index_repo(root, a.split_identifiers)
        records.append({"instance_id": c["instance_id"], "lang": c["lang"],
                        "gold": c.get("gold_no_tests_existing") or [],
                        "bm25": bm25_rank(q, docs, split_identifiers=a.split_identifiers),
                        "tool": c["top10"], "files_n": len(docs)})
        if i % 20 == 0:
            print(f"[{i}/{len(cases)}] records={len(records)} missing={len(missing)}", flush=True)

    by_lang = {}
    for lang in sorted({r["lang"] for r in records}):
        rows = [r for r in records if r["lang"] == lang]
        by_lang[lang] = {"n": len(rows),
                         "bm25": {f"Acc@{k}": rate(rows, "bm25", k) for k in (1, 5, 10)},
                         "tool": {f"Acc@{k}": rate(rows, "tool", k) for k in (1, 5, 10)}}
    summary = {
        "method": "Okapi BM25 (k1=1.5,b=0.75) over snapshot source files, top-10",
        "scored": len(records),
        "missing": len(missing),
        "median_files_indexed": median(r["files_n"] for r in records) if records else None,
        "bm25": {f"Acc@{k}": rate(records, "bm25", k) for k in (1, 5, 10)},
        "tool": {f"Acc@{k}": rate(records, "tool", k) for k in (1, 5, 10)},
        "by_lang": by_lang,
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
    print(json.dumps({k: v for k, v in summary.items() if k != "by_lang"}, indent=2))


if __name__ == "__main__":
    main()
