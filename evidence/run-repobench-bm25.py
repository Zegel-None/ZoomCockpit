"""BM25 control for RepoBench-R, over exactly the rows and candidate sets the tool saw.

Why: the tool's RepoBench number is uninterpretable without a lexical control. We therefore take
the *same* sampled rows (`repobench-results/sample.jsonl`: split + row_index) and rank their
candidate files with plain Okapi BM25 (k1=1.5, b=0.75), reporting identical metrics, so that
"graph + two-zone PPR vs BM25" becomes measurable on identical inputs.

Usage: python run-repobench-bm25.py [--out <file>]
"""
import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path

LAB = Path(__file__).resolve().parent
TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|\d+")

PARQUET_PREFIX = {
    "in_file": "data/in_file-",
    "cross_file_first": "data/cross_file_first-",
    "cross_file_random": "data/cross_file_random-",
}


SPLIT_RE = re.compile(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+")


def tokenize(text, split_identifiers=False):
    toks = [t.lower() for t in TOKEN_RE.findall(text or "")]
    if not split_identifiers:
        return toks
    out = []
    for tok in toks:
        out.append(tok)
        for part in re.split(r"[_\W]+", tok):
            if part and part != tok:
                out.extend(p.lower() for p in SPLIT_RE.findall(part) or [part])
    return out


def load_split_rows(split):
    import pyarrow.parquet as pq
    from huggingface_hub import HfApi, hf_hub_download

    files = [f for f in HfApi().list_repo_files("tianyang/repobench_python_v1.1", repo_type="dataset")
             if f.startswith(PARQUET_PREFIX[split])]
    files.sort()
    out = []
    for f in files:
        out.extend(pq.read_table(hf_hub_download("tianyang/repobench_python_v1.1", f,
                                                 repo_type="dataset")).to_pylist())
    return out


def bm25_rank(query, docs, k1=1.5, b=0.75, split_identifiers=False):
    qtok = tokenize(query, split_identifiers)
    if not qtok or not docs:
        return list(docs)[:10]
    doc_tokens = {p: tokenize(t, split_identifiers) for p, t in docs.items()}
    n = len(doc_tokens)
    avgdl = sum(len(v) for v in doc_tokens.values()) / max(n, 1) or 1.0
    df = Counter()
    for toks in doc_tokens.values():
        for t in set(toks):
            df[t] += 1
    idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}
    scores = {}
    for path, toks in doc_tokens.items():
        tf = Counter(toks)
        dl = len(toks) or 1
        s = 0.0
        for t in qtok:
            f = tf.get(t)
            if not f:
                continue
            s += idf.get(t, 0.0) * (f * (k1 + 1)) / (f + k1 * (1 - b + b * dl / avgdl))
        scores[path] = s
    return [p for p, _ in sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))][:10]


def candidates_from_row(row):
    docs = {}
    for entry in row.get("context") or []:
        if not isinstance(entry, dict):
            continue
        path = str(entry.get("path") or "").strip()
        if not path:
            continue
        docs[path] = docs.get(path, "") + "\n" + str(entry.get("snippet") or "")
    return docs


def gold_paths(row, docs):
    ctx = row.get("context") or []
    idx = row.get("gold_snippet_index")
    if isinstance(idx, int) and 0 <= idx < len(ctx):
        p = str((ctx[idx] or {}).get("path") or "").strip()
        if p in docs:
            return [p], "index"
    nxt = str(row.get("next_line") or "")
    if len(nxt) >= 12:
        hit = [p for p, t in docs.items() if nxt in t]
        if hit:
            return hit, "text"
    return [], "none"


def rate(rows, k):
    n = allc = 0
    for r in rows:
        gold = set(r["gold"])
        if not gold:
            continue
        n += 1
        if gold <= set(r["pred"][:k]):
            allc += 1
    return (n, round(allc / n, 4) if n else None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", type=Path, default=LAB / "repobench-results" / "sample.jsonl")
    ap.add_argument("--out", type=Path, default=LAB / "repobench-bm25" / "summary.json")
    ap.add_argument("--split-identifiers", action="store_true")
    a = ap.parse_args()

    sample = [json.loads(x) for x in a.sample.read_text(encoding="utf8").splitlines() if x.strip()]
    by_split = {}
    for s in sample:
        by_split.setdefault(s["split"], []).append(s)

    records, stats = [], Counter()
    for split, items in by_split.items():
        table = load_split_rows(split)
        for s in items:
            row = table[s["row_index"]]
            docs = candidates_from_row(row)
            if not docs:
                stats["no_candidates"] += 1
                continue
            query = str(row.get("import_statement") or "") + "\n" + str(row.get("cropped_code") or "")
            pred = bm25_rank(query, docs, split_identifiers=a.split_identifiers)
            gold, src = gold_paths(row, docs)
            stats[f"gold_{src}"] += 1
            if not gold:
                continue
            records.append({"split": split, "id": s.get("id") or f"{split}:{s['row_index']}",
                            "n_candidates": len(docs), "pred": pred, "gold": gold})
        print(f"[{split}] done, records so far {len(records)}", flush=True)

    summary = {
        "method": "Okapi BM25 over the same candidate snippets (k1=1.5, b=0.75)",
        "sampled_rows": len(sample),
        "scored": len(records),
        "gold_source_counts": dict(stats),
        "overall": {f"Acc@{k}": rate(records, k) for k in (1, 3, 5, 10)},
        "candidates_gt_10": {f"Acc@{k}": rate([r for r in records if r["n_candidates"] > 10], k)
                             for k in (1, 3, 5, 10)},
        "per_split": {sp: {f"Acc@{k}": rate([r for r in records if r["split"] == sp], k)
                           for k in (1, 5)} for sp in sorted(by_split)},
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
