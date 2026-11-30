"""Offline fusion study: what would combining the tool with an identifier-aware BM25 buy?

Input: `swe-lite-bm25/cases-split-id.jsonl` (per case: tool top-10 order, bm25 top-10 order, gold).

We measure, on the same 274 instances:
  1. ceiling  : share of the tool's misses whose gold *is* inside the BM25 top-10 (recoverable)
  2. RRF      : reciprocal rank fusion of the two orders (k=60, plus a weight grid)
  3. union    : tool top-10 followed by the BM25 extras (pure candidate augmentation, no re-rank)

Caveat: this is a *harness-level simulation* on top of the shipped v2.0 outputs. It estimates the
upper bound of "add a second lexical channel / fix the tokenizer", not what an implementation would
necessarily achieve.
"""
import json
from pathlib import Path

LAB = Path(__file__).resolve().parent
CASES = LAB / "swe-lite-bm25" / "cases-split-id.jsonl"


def rate(rows, key, k):
    n = hit = 0
    for r in rows:
        gold = set(r["gold"])
        if not gold:
            continue
        n += 1
        if gold <= set(r[key][:k]):
            hit += 1
    return (n, round(hit / n, 4) if n else None)


def main():
    rows = [json.loads(x) for x in CASES.read_text(encoding="utf8").splitlines() if x.strip()]
    rows = [r for r in rows if r.get("gold")]
    print(f"cases={len(rows)}")

    # 1) ceiling: how many tool misses are recoverable from the BM25 top-10
    miss10 = [r for r in rows if not set(r["gold"]) <= set(r["tool"][:10])]
    recov = [r for r in miss10 if set(r["gold"]) <= set(r["bm25"][:10])]
    print(f"工具 top-10 漏掉 {len(miss10)} 题，其中 gold 在 BM25 top-10 内的：{len(recov)} "
          f"({len(recov)/max(len(miss10),1)*100:.1f}%) —— 这是融合可回收的上限")

    # 2) RRF
    def rrf(r, k=60, w_tool=0.5, w_bm25=0.5):
        score = {}
        for i, f in enumerate(r["tool"][:10]):
            score[f] = score.get(f, 0.0) + w_tool / (k + i + 1)
        for i, f in enumerate(r["bm25"][:10]):
            score[f] = score.get(f, 0.0) + w_bm25 / (k + i + 1)
        return [f for f, _ in sorted(score.items(), key=lambda kv: (-kv[1], kv[0]))]

    results = {}
    for w in (0.0, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0):
        key = f"rrf_w{w}"
        for r in rows:
            r[key] = rrf(r, w_tool=w, w_bm25=1 - w)
        results[key] = {f"@{k}": rate(rows, key, k) for k in (1, 3, 5, 10)}

    # 3) union (tool first, then bm25 extras)
    for r in rows:
        seen, out = set(), []
        for f in r["tool"][:10] + r["bm25"][:10]:
            if f not in seen:
                seen.add(f)
                out.append(f)
        r["union"] = out
    results["union_tool_first"] = {f"@{k}": rate(rows, "union", k) for k in (1, 3, 5, 10)}

    results["tool_only"] = {f"@{k}": rate(rows, "tool", k) for k in (1, 3, 5, 10)}
    results["bm25_only"] = {f"@{k}": rate(rows, "bm25", k) for k in (1, 3, 5, 10)}

    print(f"\n{'方案':<18}{'@1':>8}{'@3':>8}{'@5':>8}{'@10':>8}")
    for name in ("tool_only", "bm25_only", "union_tool_first",
                 "rrf_w0.3", "rrf_w0.4", "rrf_w0.5", "rrf_w0.6", "rrf_w0.7"):
        if name not in results:
            continue
        v = results[name]
        print(f"{name:<18}{v['@1'][1]*100:>7.1f}%{v['@3'][1]*100:>7.1f}%{v['@5'][1]*100:>7.1f}%{v['@10'][1]*100:>7.1f}%")

    out = LAB / "swe-lite-bm25" / "fusion-study.json"
    out.write_text(json.dumps({"cases": len(rows), "recoverable_misses": len(recov),
                               "tool_misses_top10": len(miss10), "results": results}, indent=2) + "\n",
                   encoding="utf8")
    print(f"\n写入 {out}")


if __name__ == "__main__":
    main()
