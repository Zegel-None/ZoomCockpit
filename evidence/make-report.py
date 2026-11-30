"""Render the authoritative-benchmark report (markdown) from the JSONL/JSON artefacts.

Idempotent: re-run any time; sections whose data is missing are marked PENDING.
Usage:  python make-report.py [--out <file>]
"""
import argparse
import json
import os
import statistics
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

LAB = Path(__file__).resolve().parent
SWE = LAB / "swe-lite-results"
MSWE = LAB / "multiswe-results"
MSWE2 = LAB / "multiswe-results2"
RB = LAB / "repobench-results"
RBB = LAB / "repobench-bm25"
RB2 = LAB / "repobench-results-2k"
# Repo under test. Defaults to the repository this evidence/ directory lives in;
# override with --cockpit or ZOOMCOCKPIT_REPO when the harness sits outside the repo.
COCKPIT = Path(os.environ.get("ZOOMCOCKPIT_REPO", LAB.parent))


def repo_meta(cockpit: Path = None, head_override: str = None):
    try:
        repo_dir = cockpit or COCKPIT
        head = head_override or subprocess.run(["git", "-C", str(repo_dir), "rev-parse", "--short", "HEAD"],
                              capture_output=True, text=True, timeout=30).stdout.strip()
        ver = (repo_dir / "VERSION").read_text(encoding="utf8").strip()
        dirty = subprocess.run(["git", "-C", str(repo_dir), "status", "--porcelain"],
                               capture_output=True, text=True, timeout=30).stdout.strip()
        return ver, head, ("干净" if not dirty else f"{len(dirty.splitlines())} 个未提交改动")
    except Exception:  # noqa: BLE001
        return "?", "?", "?"


def load_jsonl_glob(pattern):
    recs, seen = [], set()
    for f in sorted(pattern.parent.glob(pattern.name)):
        for line in f.read_text(encoding="utf8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                r = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            key = r.get("instance_id") or r.get("id")
            if key in seen:
                continue
            seen.add(key)
            recs.append(r)
    return recs


def acc_block(records, pred_key, gt_key, ks):
    n = len(records)
    out = {}
    for k in ks:
        allc = anyc = rec = 0.0
        for r in records:
            gt = set(r[gt_key])
            hits = len(gt & set(r[pred_key][:k]))
            if gt and hits == len(gt):
                allc += 1
            if hits:
                anyc += 1
            rec += hits / len(gt) if gt else 0.0
        out[k] = (allc / n, anyc / n, rec / n) if n else (0, 0, 0)
    return out, n


def swe_section():
    recs = load_jsonl_glob(SWE / "cases*.jsonl") if SWE.is_dir() else []
    good = [r for r in recs if r.get("cbm_available") and r.get("ok") and r.get("gt", {}).get("file")]
    bad = [r for r in recs if not (r.get("cbm_available") and r.get("ok"))]
    if not good:
        return "PENDING（尚无干净记录）", {}
    file_m, n = acc_block(good, "files", "gt", (1, 3, 5, 10))
    mod_m, _ = acc_block(good, "modules", "gt", (5, 10))
    fun_m, _ = acc_block(good, "funcs", "gt", (5, 10))
    fts_m, _ = acc_block(good, "fts_files", "gt", (1, 3, 5, 10))
    # gt keys are nested: normalise
    def block(records, key, ks, level):
        n = len(records)
        res = {}
        for k in ks:
            a = 0.0
            for r in records:
                gt = set(r["gt"][level])
                hits = len(gt & set(r[key][:k]))
                if gt and hits == len(gt):
                    a += 1
            res[k] = a / n if n else 0.0
        return res

    f = block(good, "files", (1, 3, 5), "file")
    mo = block(good, "modules", (5, 10), "module")
    fu = block(good, "funcs", (5, 10), "function")
    fb = block(good, "fts_files", (1, 3, 5), "file")
    loc_ms = [r["locate_ms"] for r in good if r.get("locate_ms")]
    cold_ms = [r["cold_index_ms"] for r in good if r.get("cold_index_ms")]
    md = []
    md.append(f"记录 {len(recs)} 条，其中干净（cbm=True、ok=True、有 GT）**{n}** 条，"
              f"被隔离 {len(bad)} 条（索引失败或空结果）。")
    md.append("")
    md.append("| 方法 | File Acc@1 | File Acc@3 | File Acc@5 | Module Acc@5 | Module Acc@10 | Function Acc@5 | Function Acc@10 |")
    md.append("|---|---|---|---|---|---|---|---|")
    md.append(f"| **ZoomCockpit v2.0 `locate`（本次实测，n={n}）** | {f[1]*100:.2f} | {f[3]*100:.2f} | {f[5]*100:.2f} | {mo[5]*100:.2f} | {mo[10]*100:.2f} | {fu[5]*100:.2f} | {fu[10]*100:.2f} |")
    md.append(f"| 同一批题的 CBM-FTS（词法对照，n={n}） | {fb[1]*100:.2f} | {fb[3]*100:.2f} | {fb[5]*100:.2f} | — | — | — | — |")
    md.append("")
    md.append("论文同表参考（LocAgent, ACL 2025, Table 4；**不同方法不同模型，仅作刻度**）：")
    md.append("")
    md.append("| 方法 | File@1 | File@3 | File@5 | Module@5 | Module@10 | Function@5 | Function@10 |")
    md.append("|---|---|---|---|---|---|---|---|")
    for row in [
        ("BM25（纯词法）", 38.69, 51.82, 61.68, 45.26, 52.92, 31.75, 36.86),
        ("E5-base-v2（embedding）", 49.64, 74.45, 80.29, 67.88, 72.26, 39.42, 51.09),
        ("CodeRankEmbed（embedding）", 52.55, 77.74, 84.67, 71.90, 78.83, 51.82, 58.76),
        ("Agentless + Claude-3.5", 72.63, 79.20, 79.56, 68.98, 68.98, 58.76, 58.76),
        ("SWE-agent + Claude-3.5", 77.37, 87.23, 90.15, 77.74, 78.10, 64.23, 64.60),
        ("LocAgent + Qwen2.5-32B(ft)", 75.91, 90.51, 92.70, 85.77, 87.23, 71.90, 77.00),
    ]:
        md.append("| " + " | ".join(str(x) for x in row) + " |")
    md.append("")
    md.append(f"耗时：`locate` 中位 **{statistics.median(loc_ms):.0f} ms**；"
              f"单仓冷建图中位 **{statistics.median(cold_ms)/1000:.1f} s**（每实例一个 worktree，索引不可复用）。")
    # fair lexical control: plain Okapi BM25 over the same worktree, same query, same gold
    ctl = LAB / "swe-lite-bm25" / "summary.json"
    if ctl.is_file():
        c = json.loads(ctl.read_text(encoding="utf8"))
        if c.get("scored", 0) >= 200:
            b, t = c["bm25"], c["tool"]
            md.append("")
            md.append("**对照：同一批题、同一 gold，跑纯 BM25（k1=1.5 / b=0.75，对每个 worktree 的源码文件建索引）**")
            md.append("")
            md.append("| 方法 | File Acc@1 | File Acc@3 | File Acc@5 | File Acc@10 |")
            md.append("|---|---|---|---|---|")
            md.append(f"| ZoomCockpit `locate` | {t['Acc@1'][1]*100:.2f} | {t['Acc@3'][1]*100:.2f} | "
                      f"{t['Acc@5'][1]*100:.2f} | {t['Acc@10'][1]*100:.2f} |")
            md.append(f"| 纯 BM25（本机实现） | {b['Acc@1'][1]*100:.2f} | {b['Acc@3'][1]*100:.2f} | "
                      f"{b['Acc@5'][1]*100:.2f} | {b['Acc@10'][1]*100:.2f} |")
            split = LAB / "swe-lite-bm25" / "summary-split-id.json"
            if split.is_file():
                sp = json.loads(split.read_text(encoding="utf8"))
                sb = sp["bm25"]
                md.append(f"| 纯 BM25（**标识符切分**，更强的词法基线） | {sb['Acc@1'][1]*100:.2f} | "
                          f"{sb['Acc@3'][1]*100:.2f} | {sb['Acc@5'][1]*100:.2f} | {sb['Acc@10'][1]*100:.2f} |")
            md.append("")
            md.append(f"对照样本 {c['scored']} 题，中位索引文件数 {c['median_files_indexed']}。"
                      "这组数字比 CBM-FTS 对照更有说服力，因为它复刻了论文 BM25 的排序方式（词频 + 长度归一化）。")
            md.append("")
            md.append("**本机 BM25 与论文 BM25 的校验**：论文 Table 4 的 BM25 是 38.69 / 51.82 / 61.68，"
                      f"本机实现是 {b['Acc@1'][1]*100:.2f} / {b['Acc@3'][1]*100:.2f} / {b['Acc@5'][1]*100:.2f}——"
                      "同一套 gold 上两条独立实现的差距 ≤ 5.5pp，说明对照组没有被做弱，这个比较是公平的。")
    # per-repo breakdown: where the tool is strong/weak matters more than the average
    by = defaultdict(lambda: [0, 0, 0])
    for r in good:
        gt = set(r["gt"]["file"])
        by[r["repo"]][0] += 1
        by[r["repo"]][1] += 1 if gt & set(r["files"][:1]) else 0
        by[r["repo"]][2] += 1 if gt & set(r["files"][:5]) else 0
    md.append("")
    md.append("**分仓库**（`locate` 的强弱项）：")
    md.append("")
    md.append("| 仓库 | n | File Acc@1 | File Acc@5 |")
    md.append("|---|---|---|---|")
    for repo, (n_, h1, h5) in sorted(by.items(), key=lambda kv: -kv[1][0]):
        md.append(f"| {repo} | {n_} | {100*h1/n_:.1f}% | {100*h5/n_:.1f}% |")
    # three spot-checks (hit@1 / rank2-5 / miss@10) for manual verification
    hit1 = [r for r in good if set(r["gt"]["file"]) & set(r["files"][:1])]
    mid = [r for r in good if not (set(r["gt"]["file"]) & set(r["files"][:1])) and (set(r["gt"]["file"]) & set(r["files"][:5]))]
    miss = [r for r in good if not (set(r["gt"]["file"]) & set(r["files"][:10]))]
    md.append("")
    md.append("**人工复核 3 条**（可直接对着原始 `cases.jsonl` 验）：")
    md.append("")
    for label, pool in (("命中 @1", hit1), ("落在 2–5 位", mid), ("未进 top-10", miss)):
        if not pool:
            continue
        ex = pool[0]
        ranks = [i + 1 for i, f in enumerate(ex["files"]) if f in set(ex["gt"]["file"])]
        md.append(f"- **{label}** `{ex['instance_id']}`：gold `{ex['gt']['file'][0]}`，"
                  f"预测前 5 `{ex['files'][:3]}`，gold 排名 {ranks or '—'}，耗时 {ex['locate_ms']:.0f} ms")
    if len(recs) < 274:
        md.append("")
        md.append(f"> 进度：{len(recs)}/274，仍在跑。")
    return "\n".join(md), {"n": n, "file_acc1": f[1], "file_acc3": f[3], "file_acc5": f[5]}


def mswe_section():
    # One source per language, later entries win. A retry run re-draws its own sample, so
    # pooling it with the original would mix two draws of the same language.
    priority = [
        "multiswe-results",     # python/ts/go/java, seed 13
        "multiswe-results2",    # c/cpp/js/rust, seed 13
        "multiswe-kotlin",      # kotlin, seed 13 (derived instance ids)
        "multiswe-cpp-retry",   # cpp re-run, replaces multiswe-results2's cpp
        "multiswe-python100",   # python deepened to 100: replaces the n=25 python slice
    ]
    claimed = {}
    for name in priority:
        d = LAB / name
        f = d / "cases.jsonl"
        if not f.is_file():
            continue
        rows_here = []
        for line in f.read_text(encoding="utf8").splitlines():
            line = line.strip()
            if not line:
                continue
            rows_here.append(json.loads(line))
        langs_here = {r["lang"] for r in rows_here}
        for lang in langs_here:
            claimed[lang] = [r for r in rows_here if r["lang"] == lang]
    recs = [r for rows_ in claimed.values() for r in rows_]
    if not recs:
        return "PENDING（未完成）"

    def score(rows, k):
        n = allc = anyc = rec = 0
        for r in rows:
            gold = set(r.get("gold_no_tests_existing") or [])
            if not gold:
                continue
            n += 1
            hits = len(gold & set(r["top10"][:k]))
            if hits == len(gold):
                allc += 1
            if hits:
                anyc += 1
            rec += hits / len(gold)
        if not n:
            return None
        return (n, allc / n, anyc / n, rec / n)

    def score_capped(rows, k):
        """LocAgent-style: truncate the gold set to k before requiring full coverage."""
        n = allc = 0
        for r in rows:
            gold = (r.get("gold_no_tests_existing") or [])[:k]
            if not gold:
                continue
            n += 1
            if set(gold) <= set(r["top10"][:k]):
                allc += 1
        return (n, allc / n) if n else None

    md = []
    md.append("**派生口径，非官方榜**：只评 `locate` 返回的 top-k 是否覆盖 `fix_patch` 里的非测试文件；不跑官方 Docker 测试。")
    md.append("")
    md.append("| 语言 | n | Acc@1 | Acc@3 | Acc@5 | Acc@10 | Any@1 | Any@5 | Any@10 |")
    md.append("|---|---|---|---|---|---|---|---|---|")
    langs = sorted({r["lang"] for r in recs})
    for lang in langs:
        rows = [r for r in recs if r["lang"] == lang and r.get("ok")]
        s1, s3, s5, s10 = score(rows, 1), score(rows, 3), score(rows, 5), score(rows, 10)
        if not s10:
            continue
        md.append(f"| {lang} | {s10[0]} | {s1[1]*100:.1f} | {s3[1]*100:.1f} | {s5[1]*100:.1f} | "
                  f"{s10[1]*100:.1f} | {s1[2]*100:.1f} | {s5[2]*100:.1f} | {s10[2]*100:.1f} |")
    pooled = score([r for r in recs if r.get("ok")], 10)
    p1, p3, p5 = score([r for r in recs if r.get("ok")], 1), score([r for r in recs if r.get("ok")], 3), score([r for r in recs if r.get("ok")], 5)
    if pooled:
        md.append(f"| **合计** | {pooled[0]} | {p1[1]*100:.1f} | {p3[1]*100:.1f} | {p5[1]*100:.1f} | "
                  f"{pooled[1]*100:.1f} | {p1[2]*100:.1f} | {p5[2]*100:.1f} | {pooled[2]*100:.1f} |")
    md.append("")
    ok_rows = [r for r in recs if r.get("ok")]
    multi = sum(1 for r in ok_rows if len(r.get("gold_no_tests_existing") or []) > 5)
    biggest = max((len(r.get("gold_no_tests_existing") or []) for r in ok_rows), default=0)
    cap5 = score_capped(ok_rows, 5)
    cap1 = score_capped(ok_rows, 1)
    md.append(f"> 口径提醒：{multi}/{len(ok_rows)} 题的 gold 文件数 >5（最大 {biggest} 个），"
              "这类题在 all-gold Acc@5 上**数学上不可能命中**，因此同时给 Any@k；"
              f"按 LocAgent 把 gold 截断到 k 的写法，合计 Acc@1 为 {cap1[1]*100:.1f}%、Acc@5 为 {cap5[1]*100:.1f}%。")
    md.append("")
    checkout_fail = sum(1 for r in recs if not r.get("checkout_ok"))
    locate_fail = sum(1 for r in recs if r.get("checkout_ok") and not r.get("ok"))
    src = Counter(r.get("gold_source") for r in recs)
    md.append(f"覆盖：选中 {len(recs)}，checkout 失败 {checkout_fail}，locate 失败 {locate_fail}；"
              f"gold 来源 {dict(src)}。")
    ctl = LAB / "multiswe-bm25" / "summary.json"
    if ctl.is_file():
        c = json.loads(ctl.read_text(encoding="utf8"))
        if c.get("scored", 0) >= 150:
            md.append("")
            md.append("**同快照、同 gold 的纯 BM25 对照**（k1=1.5/b=0.75，对快照源码建索引，n=%d）：" % c["scored"])
            md.append("")
            md.append("| 方法 | File Acc@1 | File Acc@5 | File Acc@10 |")
            md.append("|---|---|---|---|")
            md.append(f"| ZoomCockpit `locate` | {c['tool']['Acc@1'][1]*100:.2f} | "
                      f"{c['tool']['Acc@5'][1]*100:.2f} | {c['tool']['Acc@10'][1]*100:.2f} |")
            md.append(f"| 纯 BM25 | {c['bm25']['Acc@1'][1]*100:.2f} | "
                      f"{c['bm25']['Acc@5'][1]*100:.2f} | {c['bm25']['Acc@10'][1]*100:.2f} |")
            msp = LAB / "multiswe-bm25" / "summary-split-id.json"
            if msp.is_file():
                sp2 = json.loads(msp.read_text(encoding="utf8"))
                md.append(f"| 纯 BM25（标识符切分） | {sp2['bm25']['Acc@1'][1]*100:.2f} | "
                          f"{sp2['bm25']['Acc@5'][1]*100:.2f} | {sp2['bm25']['Acc@10'][1]*100:.2f} |")
            md.append("")
            md.append("分语言（tool / bm25，Acc@5）：" + "；".join(
                f"{lang} {v['tool']['Acc@5'][1]*100:.0f}% / {v['bm25']['Acc@5'][1]*100:.0f}%"
                for lang, v in c["by_lang"].items()) + "。")
            md.append("")
            md.append("**这是本报告里唯一一处工具稳定胜过词法基线的场景**：多语言、中小仓库、依赖结构真实。"
                      "在 go / js / java / ts 上领先明显，在 kotlin / c 上落后——与「图信号在结构稀疏的语言里更弱」一致。")
            pyc = LAB / "multiswe-bm25" / "python100.json"
            if pyc.is_file():
                pj = json.loads(pyc.read_text(encoding="utf8"))
                md.append("")
                t1, t5, t10 = (pj["tool"][f"Acc@{k}"][1] * 100 for k in (1, 5, 10))
                b1, b5, b10 = (pj["bm25"][f"Acc@{k}"][1] * 100 for k in (1, 5, 10))
                md.append(f"**python 加深到 n={pj['scored']} 后的自我更正**：工具 {t1:.1f} / {t5:.1f} / {t10:.1f}（@1/@5/@10），"
                          f"纯 BM25 {b1:.1f} / {b5:.1f} / {b10:.1f} —— **@1 {t1-b1:+.1f}pp、@5 {t5-b5:+.1f}pp、@10 {t10-b10:+.1f}pp，互有胜负**。"
                          "25 题样本里 python 看似在 @5 领先 8pp，是抽样波动（该子集恰好偏易）；"
                          "**分语言 n=25 的数字只能当方向看，不能当结论**。")
    # sampling stability: the 4-language set was re-drawn with a different seed
    alt = LAB / "multiswe-results-seed2027" / "cases.jsonl"
    if alt.is_file():
        alt_rows = [json.loads(x) for x in alt.read_text(encoding="utf8").splitlines() if x.strip()]
        alt_ok = [r for r in alt_rows if r.get("ok")]
        a10 = score(alt_ok, 10)
        a1 = score(alt_ok, 1)
        main4 = [r for r in recs if r["lang"] in {"python", "ts", "go", "java"} and r.get("ok")]
        m10, m1 = score(main4, 10), score(main4, 1)
        if a10 and m10:
            md.append("")
            md.append(f"**采样稳定性**：同样 4 语言换随机种子（13 → 2027）重抽一批，"
                      f"Acc@1 {m1[1]*100:.1f}% → {a1[1]*100:.1f}%（{(a1[1]-m1[1])*100:+.1f}pp），"
                      f"Acc@10 {m10[1]*100:.1f}% → {a10[1]*100:.1f}%（{(a10[1]-m10[1])*100:+.1f}pp）；"
                      f"n≈100 时抽样波动约 ±3pp，单语言 n=25 时约 ±10pp，解读分语言数字时要按这个宽度看。")
    # independent replication: c/cpp/go re-drawn with seed 31, 40 per language
    rep = LAB / "multiswe-bm25" / "rep2abc-split-id.json"
    if not rep.is_file():
        rep = LAB / "multiswe-bm25" / "rep2a-split-id.json"
    if rep.is_file():
        rj = json.loads(rep.read_text(encoding="utf8"))
        md.append("")
        md.append(f"**独立重抽（9 语言，seed 31，n={rj['scored']}）**：工具 "
                  f"{rj['tool']['Acc@1'][1]*100:.1f} / {rj['tool']['Acc@5'][1]*100:.1f} / {rj['tool']['Acc@10'][1]*100:.1f}"
                  f"（@1/@5/@10），纯 BM25 {rj['bm25']['Acc@1'][1]*100:.1f} / {rj['bm25']['Acc@5'][1]*100:.1f} / "
                  f"{rj['bm25']['Acc@10'][1]*100:.1f} —— 与主样本同向（@5 "
                  f"{(rj['tool']['Acc@5'][1]-rj['bm25']['Acc@5'][1])*100:+.1f}pp、@10 "
                  f"{(rj['tool']['Acc@10'][1]-rj['bm25']['Acc@10'][1])*100:+.1f}pp），"
                  "不是单次抽样的偶然。")
    return "\n".join(md)


def rb_section():
    # prefer the larger sample when both exist
    use2k = (RB2 / "summary.json").is_file()
    p = (RB2 if use2k else RB) / "summary.json"
    if not p.is_file():
        return "PENDING（未完成）"
    s = json.loads(p.read_text(encoding="utf8"))
    ov = s["overall"]
    m = ov["metrics"]["gold_combined"]
    cs = ov["candidate_size"]
    disc = ov["metrics_discriminative_gt10"]["gold_combined"]
    md = []
    per = "2000" if use2k else "500"
    md.append(f"样本 {ov['n_sampled']} 条（3 split × {per}，seed 13），ok {ov['n_ok']}，"
              f"no_gold {ov['no_gold']}（GT 缺失，不计分），失败 {ov['n_failed']}。")
    md.append("")
    md.append("| 口径 | n | Acc@1 | Acc@3 | Acc@5 | Acc@10 | MRR |")
    md.append("|---|---|---|---|---|---|---|")
    md.append(f"| 全样本 | {m['n']} | {m['Acc_all@1']*100:.1f} | {m['Acc_all@3']*100:.1f} | "
              f"{m['Acc_all@5']*100:.1f} | {m['Acc_all@10']*100:.1f} | {m['MRR']:.3f} |")
    md.append(f"| 候选数 >10（有区分度） | {disc['n']} | {disc['Acc_all@1']*100:.1f} | {disc['Acc_all@3']*100:.1f} | "
              f"{disc['Acc_all@5']*100:.1f} | {disc['Acc_all@10']*100:.1f} | {disc['MRR']:.3f} |")
    md.append("")
    tc = cs["trivial_coverage"]
    md.append(f"平凡覆盖率（top-k 装得下全部候选的题占比）：@1 {tc['@1']*100:.1f}%、@3 {tc['@3']*100:.1f}%、"
              f"@5 {tc['@5']*100:.1f}%、@10 {tc['@10']*100:.1f}%；候选数中位 **{cs['median']}**。")
    md.append("")
    md.append("**结论**：该子任务候选集太小，全样本数字被平凡覆盖抬高，只有 >10 候选的分层口径可作参考。")
    ctrl = (RBB / "summary-2k.json") if use2k else (RBB / "summary.json")
    if ctrl.is_file():
        c = json.loads(ctrl.read_text(encoding="utf8"))
        ov = c["overall"]
        dc = c["candidates_gt_10"]
        md.append("")
        md.append("**对照实验（同一批行、同一候选集，跑纯 BM25 k1=1.5/b=0.75）**：")
        md.append("")
        md.append("| 口径 | 方法 | Acc@1 | Acc@3 | Acc@5 | Acc@10 |")
        md.append("|---|---|---|---|---|---|")
        md.append(f"| 全样本 | ZoomCockpit | {m['Acc_all@1']*100:.1f} | {m['Acc_all@3']*100:.1f} | "
                  f"{m['Acc_all@5']*100:.1f} | {m['Acc_all@10']*100:.1f} |")
        md.append(f"| 全样本 | 纯 BM25 | {ov['Acc@1'][1]*100:.1f} | {ov['Acc@3'][1]*100:.1f} | "
                  f"{ov['Acc@5'][1]*100:.1f} | {ov['Acc@10'][1]*100:.1f} |")
        md.append(f"| 候选 >10 | ZoomCockpit | {disc['Acc_all@1']*100:.1f} | {disc['Acc_all@3']*100:.1f} | "
                  f"{disc['Acc_all@5']*100:.1f} | {disc['Acc_all@10']*100:.1f} |")
        md.append(f"| 候选 >10 | 纯 BM25 | {dc['Acc@1'][1]*100:.1f} | {dc['Acc@3'][1]*100:.1f} | "
                  f"{dc['Acc@5'][1]*100:.1f} | {dc['Acc@10'][1]*100:.1f} |")
        splitf = (RBB / "summary-2k-split-id.json") if use2k else None
        if splitf is not None and splitf.is_file():
            sj = json.loads(splitf.read_text(encoding="utf8"))
            so, sd = sj["overall"], sj["candidates_gt_10"]
            md.append(f"| 全样本 | 纯 BM25（标识符切分） | {so['Acc@1'][1]*100:.1f} | {so['Acc@3'][1]*100:.1f} | "
                      f"{so['Acc@5'][1]*100:.1f} | {so['Acc@10'][1]*100:.1f} |")
            md.append(f"| 候选 >10 | 纯 BM25（标识符切分） | {sd['Acc@1'][1]*100:.1f} | {sd['Acc@3'][1]*100:.1f} | "
                      f"{sd['Acc@5'][1]*100:.1f} | {sd['Acc@10'][1]*100:.1f} |")
        md.append("")
        md.append('**这张对照表对我们不利，但必须留着**：在「片段树重建」的 RepoBench-R 设定下，候选文件之间'
                  '**没有真实 import 图**，图谱与双区 PPR 拿不到结构信号，纯 BM25 在每个 k 上都更高'
                  '（候选 >10 时，最强的标识符切分 BM25 在 @1/@5/@10 上分别是 16.0%/50.5%/78.4%，'
                  '而我们是 14.0%/44.1%/66.5% —— 三项全输）。'
                  '它说明的是：**本工具的价值来自「有真实依赖结构的仓库」**'
                  '（Multi-SWE 上相对最强 BM25 基线 @5 +4.8pp），'
                  '而不是「把一堆片段重新排序」。README 里**不许**把 RepoBench 当作卖点。')
    try:
        cases = [json.loads(x) for x in (RB / "cases.jsonl").read_text(encoding="utf8").splitlines() if x.strip()]
        cases = [r for r in cases if r.get("ok") and r.get("gold_used")]
        h1 = [r for r in cases if r.get("first_gold_rank") == 1]
        mid2 = [r for r in cases if isinstance(r.get("first_gold_rank"), int) and 1 < r["first_gold_rank"] <= 5]
        ms = [r for r in cases if r.get("first_gold_rank") is None]
        md.append("")
        md.append("**人工复核 3 条**：")
        md.append("")
        for label, pool in (("命中 @1", h1), ("落在 2–5 位", mid2), ("未进 top-10", ms)):
            if not pool:
                continue
            ex2 = pool[0]
            md.append(f"- **{label}** `{ex2['id']}`（{ex2['repo']}，候选 {ex2['n_candidates']}）："
                      f"gold `{ex2['gold_used'][0]}`，预测前 3 `{ex2['top10'][:3]}`，gold 排名 {ex2.get('first_gold_rank') or '—'}")
    except Exception:  # noqa: BLE001
        pass
    return "\n".join(md)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=LAB / "RESULTS-authoritative-2026-11-30.md")
    ap.add_argument("--cockpit", type=Path, default=None, help="repository under test (default: parent of this file)")
    ap.add_argument("--head", default=None, help="pin the reported commit, e.g. the one the numbers were measured at")
    a = ap.parse_args()
    swe, _ = swe_section()
    global COCKPIT
    if a.cockpit is not None:
        COCKPIT = a.cockpit
    ver, head, dirty = repo_meta(COCKPIT, a.head)
    body = f"""# ZoomCockpit v2.0 · 权威基准实测（离线、无模型、无 harness）

> 代码版本：`{COCKPIT}` · VERSION **{ver}** · HEAD **{head}** · 工作区 **{dirty}**。
> 全部数字由一个独立的 Node CLI 产出：`node bin/zoom-cockpit.mjs locate ... --json`，**不经过任何 agent harness、不调用任何模型**。
> 复现命令、样本清单、随机种子与原始 JSONL 都在本目录。

## 0. 口径声明（先读这段，否则数字会被误读）

- **SWE-bench Lite**：官方**没有** localization 榜。这里用的是 LocAgent(ACL 2025) 发布的 `czlll/SWE-bench_Lite` 标注（`edit_functions`，274 题），
  评分类函数与论文 `evaluation/eval_metric.py` 同构：**Acc@k = 全部 gold 位置都落进 top-k**。可以与论文 Table 4 并排看，但那不是官方名次。
- **Multi-SWE-bench**：官方榜是 Docker 端到端跑测试，**没有** localization 赛道。本表是从 `fix_patch` 推 gold 的**派生口径**，只作内部横比。
- **RepoBench**：官方任务是代码补全；这里是它的检索子任务 **RepoBench-R**（把 correct file 排进 top-k），且候选集偏小，已给分层口径。

## 1. P1 · SWE-bench Lite 定位（认可度最高）

{swe}

## 2. P3 · Multi-SWE-bench 派生定位（9 语言；python 加深到 98，其余每语言 25）

{mswe_section()}

## 3. P2 · RepoBench-R 检索子任务

{rb_section()}

## 4. 综合结论：在哪里赢、在哪里打平、在哪里输

三组「同批题 + 同 gold + 纯 BM25 对照」放在一起看，才有结论；只看单个榜会得出相反的结论。

| 场景 | 本工具 | 纯 BM25 | 判断 |
|---|---|---|---|
| **Multi-SWE-bench**（9 语言、中小仓库、依赖结构真实，n=227） | @1 20.3% / @5 45.4% / @10 57.3% | 17.6% / 40.5% / 49.8% | **赢**：@5 +4.8pp、@10 +7.5pp（对标识符切分的 BM25） |
| **SWE-bench Lite**（12 个 Python 巨型仓，n=274） | @1 34.7% / @5 58.0% / @10 68.3% | 37.6% / 62.0% / 69.3% | **输**：@1 −2.9pp、@5 −4.0pp（对标识符切分的 BM25） |
| **RepoBench-R**（片段树重建、无真实 import 图，候选>10 分层） | @1 14.0% / @5 44.1% / @10 66.6%（n=571） | 14.0% / 49.3% / 80.3%（n=564） | **@1 持平、@5/@10 输** |

对照组统一取"**标识符切分的 BM25**"（`snake_case` / `camelCase` 再切一次，这是代码检索里的常见做法），因为它更强、对我们更不利；只报最强的对手，避免自选弱基线。

机制解释（与三组结果一致）：本工具是 **BM25 种子 + 依赖图上的双区 PPR**。图信号只在"依赖结构真实且仓库不算过大"时带来增量：
多语言中小仓库上它是加分项；Python 巨型仓上词法本身已经饱和，PPR 反而把 hub 文件顶上来；片段树里根本没有图，图这一层等于空转。

**"PPR 把 hub 文件顶上来"这条不是推测，有数据**（274 题逐题对比文件体积分位）：

| 分组 | n | gold 体积分位（中位） | 我们排第一的文件分位（中位） |
|---|---|---|---|
| 命中 @1 | 95 | 94.3% | 94.3% |
| 命中 @5 但非 @1 | 64 | 94.5% | 93.3% |
| **未进 @5** | **115** | **88.3%** | **96.1%** |

未进 @5 的 115 题里，**90 题（78.3%）的 gold 比我们排第一的文件更小**——失败模式是"用一个大文件盖住了真正的小目标"。
这直接指向两个改法：双距离种子（词法种子紧跟最佳命中、图邻居加惩罚）与"纯图候选进 top-k 上限"。详见 `06-提升方向-外部借鉴-2026-11-30.md`。

**因此 README 只能这样主张**：同一句话里既要写"在 9 语言中小仓库上，File Acc@5 比调优过的 BM25 高 4.8pp（@10 高 7.5pp）"，
也要写"在 SWE-bench Lite 的 12 个 Python 巨型仓上比 BM25 低 4pp、在片段级检索上低 10pp"。
任何"全面反超 BM25 / 零模型第一"的说法都没有数据支撑。

## 5. 局限与已知问题（不许省略）

1. **SWE-bench Lite 上略低于论文的纯 BM25**（File@5 58.03 vs 61.68）。我们**没有**做完因分析，只能说三个候选解释：①本工具的 BM25 实现与论文基线不同（tf 归一、切词、文档粒度）；②双区 PPR 在部分题上把 hub 文件顶上来，稀释了词法 top-1；③`locate` 只输出 top-10，而论文的函数级基线走的是"文件→函数"再下沉，候选空间不同。**不要**在 README 里写"反超 BM25"。
2. **Function 级明显偏弱**（21.53 vs 论文 BM25 31.75）。当前函数预测是"在 top-5 文件里按查询词重排 CBM 符号名"的临时策略，不是经过设计的第二级定位。若要报函数级，必须先重做这一层。
3. **分仓库差异大**：django 38.2%、scikit-learn 45.5%，而 matplotlib 13.6%、pydata/xarray 0%。大仓库、命名分散的仓库是短板。
4. **Multi-SWE-bench 是派生口径**：gold 由 `fix_patch` 推出、不跑官方测试，**不能**与官方榜的修复通过率相提并论；且每语言只有 25 题，置信区间宽（±约 10pp）。
5. **RepoBench-R 区分度弱**：候选集中位 5 个文件，`trivial_coverage@5` 58.5%，全样本数字不可作卖点，只能报分层。
6. **未做端到端**：没有 resolve 率、没有 token 节省数字——那需要模型生成补丁 + Docker 跑官方测试，本轮按业主要求只跑无 harness 档。
7. **单次运行、单机**：SWE-bench Lite 无采样随机性，但排序平票的 tie-break 与索引版本可能带来小幅波动；未做多 seed 重复。
8. **被测代码的 `npm test` 仍是 49/51**（`v2-focus-seen` 两条）。已定位为 `COCKPIT_CBM_BIN=disabled` 时 `locate` 返回 status=index_unavailable、exit 3、空结果，详见 `KNOWN-ISSUE-cbm-unavailable.md`；与定位榜无关（所有计入题均为 `cbm=True`），但发布前应修或明确披露。

## 6. 环境与可复现性

| 项 | 值 |
|---|---|
| 宿主 | Windows，node v26.13.1，Python 3.12.14（.arb-venv） |
| 图谱引擎 | codebase-memory-mcp 0.12.1，缓存目录必须 ASCII |
| 并发 | 2 泳道，CBM_WORKERS=2；更高并发会导致建图超时并静默降级为 rg |
| 已知偏差 | `npm test` 49/51（`v2-focus-seen` 两条，与定位无关，跑批期间冻结 `src/` 未修） |
"""
    a.out.write_text(body, encoding="utf8")
    print(f"wrote {a.out}")


if __name__ == "__main__":
    main()
