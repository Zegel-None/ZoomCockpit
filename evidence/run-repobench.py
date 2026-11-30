"""Evaluate ZoomCockpit on RepoBench-R (cross-file snippet retrieval, zero model).

RepoBench-R = the retrieval/ranking sub-task of RepoBench: given `import_statement` +
`cropped_code` (the code before the gap) as the query, rank the candidate files listed in
the row's `context` and measure whether the file(s) containing the answer land in top-k.

Skeleton (node-inline API calls, env wiring, eval_level semantics) mirrors run-locbench.py.

Gold is computed two independent ways and reported separately (never silently zeroed):
  (a) index gold : the path of context[gold_snippet_index]           (dataset label)
  (b) text  gold : candidate snippets that literally contain next_line (fallback)

Run:
  python run-repobench.py --cockpit <repo> --cbm <codebase-memory-mcp.exe> \
      --index-cache <dir> --output-dir <dir> --per-split 500 --seed 13
Smoke:
  python run-repobench.py ... --per-split 7 --output-dir repobench-results-smoke

Two codebase-memory-mcp (0.12.1) quirks are handled explicitly, because both otherwise
degrade into an "index_unavailable" run that scores a silent 0.0 everywhere:
  * CBM_CACHE_DIR must be ASCII  -> --index-cache/%TEMP% are validated, and a 2-file probe
    tree is indexed and located before any row is scored (preflight in summary.json).
  * the engine double-unescapes the JSON `repo_path`, so a path segment like `\repo` turns
    into CR and `\temp` into TAB -> temp trees live in `_tree` / `_rt` (leading underscore
    is never an escape sequence).
"""
import argparse
import json
import os
from pathlib import Path
import random
import re
import shutil
import subprocess as sp
import sys
import tempfile
import time
from collections import Counter, OrderedDict
from statistics import median

import pyarrow.parquet as pq

LAB = Path(__file__).resolve().parent

HF_REPO = "tianyang/repobench_python_v1.1"
SPLITS = ("in_file", "cross_file_first", "cross_file_random")
K_LIST = (1, 3, 5, 10)
NEEDED_COLS = (
    "repo_name", "file_path", "context", "import_statement",
    "cropped_code", "next_line", "gold_snippet_index", "level", "token_num",
)

# One node process handles a batch of rows: it rewrites the per-split temp tree for each row
# (so the index only ever sees that row's candidates) and then calls `locate`.
NODE_REPOBENCH = r"""
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const zc = await import(pathToFileURL(process.argv[1]).href);
const { dispatchCockpitCommand, closeAllCbmHandles } = zc;

const req = JSON.parse(readFileSync(0, 'utf8'));
const { repoDir, jobs, k, budget, marker } = req;
mkdirSync(repoDir, { recursive: true });

const wipe = () => {
  for (const ent of readdirSync(repoDir)) rmSync(join(repoDir, ent), { recursive: true, force: true });
};

const out = [];
for (const job of jobs) {
  const tWrite0 = performance.now();
  wipe();
  for (const f of job.files) {
    const abs = join(repoDir, f.path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, f.text, 'utf8');
  }
  // Size/mtime marker: guarantees a fresh cache fingerprint even if two rows write identical trees.
  writeFileSync(join(repoDir, '.zc-job-marker.json'), JSON.stringify({ marker, id: job.id }), 'utf8');
  const writeMs = performance.now() - tWrite0;

  const t0 = performance.now();
  let res = null;
  let error = null;
  try {
    res = dispatchCockpitCommand(['locate', '--compact', '--k', String(k), '--budget', String(budget), '--', job.query], repoDir);
  } catch (e) {
    error = String((e && e.message) || e);
  }
  const locateMs = performance.now() - t0;

  let files = [];
  let mode = null;
  let status = null;
  let confidence = null;
  let total = null;
  if (res && res.stdout) {
    try {
      const body = JSON.parse(res.stdout);
      mode = body.mode || null;
      status = body.status || null;
      confidence = body.confidence || null;
      total = typeof body.total === 'number' ? body.total : null;
      files = (body.results || []).map((r) => r.file).filter(Boolean);
    } catch {
      error = error || 'unparseable_stdout';
    }
  }
  out.push({
    id: job.id,
    write_ms: Number(writeMs.toFixed(2)),
    locate_ms: Number(locateMs.toFixed(2)),
    exit_code: res ? res.exitCode : null,
    mode,
    status,
    confidence,
    total,
    files,
    error,
    stderr: res && res.stderr ? String(res.stderr).slice(0, 600) : '',
  });
}
closeAllCbmHandles();
console.log(JSON.stringify({ ok: true, results: out }));
"""

WIN_RESERVED = {
    "CON", "PRN", "AUX", "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}


# ---------------------------------------------------------------- dataset access
def parquet_files(retries: int = 4):
    """Resolve every parquet file in the HF dataset (names carry content hashes)."""
    from huggingface_hub import HfApi

    last = None
    for attempt in range(retries):
        try:
            files = HfApi().list_repo_files(HF_REPO, repo_type="dataset")
            pq_files = sorted(f for f in files if f.startswith("data/") and f.endswith(".parquet"))
            if pq_files:
                return pq_files
            last = RuntimeError("no parquet files listed")
        except Exception as exc:  # SSL hiccups are expected on this link
            last = exc
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"cannot list {HF_REPO}: {last}")


def download(path: str, retries: int = 4) -> Path:
    from huggingface_hub import hf_hub_download

    last = None
    for attempt in range(retries):
        try:
            return Path(hf_hub_download(HF_REPO, path, repo_type="dataset"))
        except Exception as exc:
            last = exc
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"download failed for {path}: {last}")


def split_files(split: str, all_files):
    return [f for f in all_files if Path(f).name.startswith(split + "-")]


def count_rows(paths) -> int:
    return sum(pq.ParquetFile(p).metadata.num_rows for p in paths)


def pick_rows(paths, wanted, cols=NEEDED_COLS):
    """Fetch only the sampled row offsets, streaming batches instead of materialising a split."""
    wanted = set(wanted)
    got = {}
    base = 0
    for p in paths:
        pf = pq.ParquetFile(p)
        cur = base
        for batch in pf.iter_batches(batch_size=512, columns=list(cols)):
            n = batch.num_rows
            local = [i - cur for i in sorted(wanted) if cur <= i < cur + n]
            if local:
                rows = batch.take(local)
                for off, row in zip(local, rows.to_pylist()):
                    got[cur + off] = row
            cur += n
        base += pf.metadata.num_rows
    return got


# ---------------------------------------------------------------- row -> task
def clean_rel_path(raw: str, max_len: int = 220):
    """Map a RepoBench candidate path onto a Windows-safe repo-relative path."""
    p = str(raw or "").replace("\\", "/").strip()
    while p.startswith("./"):
        p = p[2:]
    p = p.lstrip("/")
    parts = [x for x in p.split("/") if x not in ("", ".")]
    if not parts or any(x == ".." for x in parts):
        return None
    safe = []
    for x in parts:
        y = re.sub(r'[<>:"|?*\x00-\x1f]', "_", x).strip()
        if y in ("", ".", ".."):
            return None
        stem, dot, ext = y.partition(".")
        if not dot and stem.upper() in WIN_RESERVED:
            y = y + "_"
        safe.append(y)
    out = "/".join(safe)
    if len(out) > max_len:
        return None
    return out


def build_job(row, k: int, budget: int, query_max_chars: int):
    """Turn one dataset row into {query, files[]} plus the candidate bookkeeping we need."""
    ctx = row.get("context") or []
    groups = OrderedDict()
    invalid = 0
    collisions = 0
    gold_idx = row.get("gold_snippet_index")
    for pos, entry in enumerate(ctx):
        path = entry.get("path") or ""
        snippet = entry.get("snippet") or ""
        safe = clean_rel_path(path)
        if safe is None:
            invalid += 1
            continue
        bucket = groups.get(safe)
        if bucket is None:
            groups[safe] = {"raw": str(path).replace("\\", "/"), "snips": [snippet], "positions": [pos]}
        else:
            if bucket["raw"] != str(path).replace("\\", "/"):
                collisions += 1
            if snippet not in bucket["snips"]:
                bucket["snips"].append(snippet)
            bucket["positions"].append(pos)

    files = []
    for safe, bucket in groups.items():
        text = "\n\n".join(bucket["snips"])
        if not text.endswith("\n"):
            text += "\n"
        files.append({"path": safe, "text": text})

    query = f"{row.get('import_statement') or ''}\n{row.get('cropped_code') or ''}".strip()
    truncated = False
    if query_max_chars > 0 and len(query) > query_max_chars:
        query = query[-query_max_chars:]
        truncated = True

    raw_to_safe = {b["raw"]: s for s, b in groups.items()}
    gold_index_raw = None
    if isinstance(gold_idx, int) and 0 <= gold_idx < len(ctx):
        gold_index_raw = str(ctx[gold_idx].get("path") or "").replace("\\", "/")
    return {
        "files": files,
        "query": query,
        "query_truncated": truncated,
        "invalid_paths": invalid,
        "path_collisions": collisions,
        "safe_by_raw": raw_to_safe,
        "gold_index_raw": gold_index_raw,
        "cand_raw": [str(e.get("path") or "").replace("\\", "/") for e in ctx],
    }


def gold_sets(row, job, min_nextline_chars: int):
    """(a) index gold and (b) text gold at file-path level, using raw RepoBench paths."""
    next_line = (row.get("next_line") or "").strip()
    ctx = row.get("context") or []
    safe_by_raw = job["safe_by_raw"]

    gold_index = set()
    raw = job["gold_index_raw"]
    if raw is not None and raw in safe_by_raw:
        gold_index.add(raw)

    gold_text = set()
    if next_line:
        for entry in ctx:
            path = str(entry.get("path") or "").replace("\\", "/")
            snippet = entry.get("snippet") or ""
            if next_line in snippet and path in safe_by_raw:
                gold_text.add(path)

    gold_text_strict = set(gold_text) if len(next_line) >= min_nextline_chars else set()
    return gold_index, gold_text, gold_text_strict, next_line


# ---------------------------------------------------------------- scoring
def rank_metrics(records, pred_key, gold_key, k_list=K_LIST):
    """Acc@k is reported two ways: all-gold coverage and any-gold hit. Also Recall@k and MRR."""
    rows = [r for r in records if r[gold_key]]
    n = len(rows)
    if n == 0:
        return {"n": 0}
    out = {"n": n}
    for k in k_list:
        acc_all = 0.0
        acc_any = 0.0
        rec = 0.0
        for r in rows:
            gold = set(r[gold_key])
            preds = r[pred_key][:k]
            hits = gold & set(preds)
            if hits:
                acc_any += 1.0
            if len(hits) == len(gold):
                acc_all += 1.0
            rec += len(hits) / len(gold)
        out[f"Acc_all@{k}"] = round(acc_all / n, 4)
        out[f"Acc_any@{k}"] = round(acc_any / n, 4)
        out[f"Recall@{k}"] = round(rec / n, 4)
    mrr = 0.0
    for r in rows:
        gold = set(r[gold_key])
        for rank, p in enumerate(r[pred_key], 1):
            if p in gold:
                mrr += 1.0 / rank
                break
    out["MRR"] = round(mrr / n, 4)
    return out


def run_batch(cockpit: Path, node_env, jobs, repo_dir: Path, k: int, budget: int,
              batch_timeout: int, marker: str, attempt_label: str):
    payload = json.dumps({
        "repoDir": str(repo_dir), "jobs": jobs, "k": k, "budget": budget, "marker": marker,
    }, ensure_ascii=True)
    try:
        proc = sp.run(
            ["node", "--input-type=module", "-e", NODE_REPOBENCH, str(cockpit / "src/index.mjs")],
            input=payload,
            encoding="utf8",
            capture_output=True,
            timeout=batch_timeout,
            env=node_env,
        )
    except sp.TimeoutExpired:
        err = f"batch_timeout after {batch_timeout}s"
        return {j["id"]: {"ok": False, "error": err} for j in jobs}
    except Exception as exc:
        err = f"spawn_failed: {exc}"
        return {j["id"]: {"ok": False, "error": err} for j in jobs}

    if proc.returncode != 0 or not proc.stdout.strip():
        tail = (proc.stderr or proc.stdout or "").strip()[-800:]
        err = f"node_exit_{proc.returncode}: {tail}"
        return {j["id"]: {"ok": False, "error": err} for j in jobs}
    try:
        body = json.loads(proc.stdout)
    except Exception:
        lines = [ln for ln in proc.stdout.strip().splitlines() if ln.strip()]
        try:
            body = json.loads(lines[-1])
        except Exception:
            tail = proc.stdout.strip()[-800:]
            return {j["id"]: {"ok": False, "error": f"bad_json: {tail}"} for j in jobs}

    by_id = {}
    for r in body.get("results", []):
        by_id[str(r["id"])] = {
            "ok": r.get("error") is None,
            "error": r.get("error"),
            "files": r.get("files") or [],
            "locate_ms": r.get("locate_ms"),
            "write_ms": r.get("write_ms"),
            "mode": r.get("mode"),
            "status": r.get("status"),
            "confidence": r.get("confidence"),
            "total": r.get("total"),
            "exit_code": r.get("exit_code"),
            "stderr": r.get("stderr") or "",
        }
    for j in jobs:
        by_id.setdefault(str(j["id"]), {"ok": False, "error": "missing_from_node_output"})
    return by_id


def run_preflight(cockpit: Path, base_env, tmp_root: Path, k: int, budget: int, timeout: int):
    """Prove the CBM graph path actually works before scoring anything.

    The engine double-unescapes the JSON `repo_path` argument, so any path segment that turns
    into an escape sequence (e.g. `\\repo` -> CR) silently yields `index_unavailable` and an
    all-zero scorecard. Never let that pass as a real result.
    """
    repo_dir = tmp_root / "_probe"
    rt_dir = tmp_root / "_rt"
    src = repo_dir / "_probe_src"
    src.mkdir(parents=True, exist_ok=True)
    rt_dir.mkdir(parents=True, exist_ok=True)
    (src / "alpha.py").write_text(
        "def alpha_engine_probe(value):\n    return value + 1\n", encoding="utf8")
    (src / "beta.py").write_text(
        "from _probe_src.alpha import alpha_engine_probe\n\n"
        "def beta_engine_probe():\n    return alpha_engine_probe(2)\n", encoding="utf8")
    env = {**base_env, "CBM_RUNTIME_DIR": str(rt_dir)}
    jobs = [{
        "id": "preflight",
        "query": "where is alpha_engine_probe defined and who calls it",
        "files": [
            {"path": "_probe_src/alpha.py", "text": (src / "alpha.py").read_text(encoding="utf8")},
            {"path": "_probe_src/beta.py", "text": (src / "beta.py").read_text(encoding="utf8")},
        ],
    }]
    res = run_batch(cockpit, env, jobs, repo_dir, k, budget, timeout, "preflight", "preflight")
    r = res.get("preflight", {})
    return {
        "ok": bool(r.get("ok")) and r.get("status") != "index_unavailable",
        "status": r.get("status"),
        "mode": r.get("mode"),
        "files": r.get("files") or [],
        "locate_ms": r.get("locate_ms"),
        "error": r.get("error"),
        "repo_dir": str(repo_dir),
    }


# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser(description="ZoomCockpit on RepoBench-R (retrieval)")
    ap.add_argument("--cockpit", type=Path, required=True, help="ZoomCockpit repo root")
    ap.add_argument("--cbm", type=Path, required=True, help="codebase-memory-mcp binary")
    ap.add_argument("--index-cache", type=Path, required=True, help="COCKPIT_CBM_CACHE_DIR")
    ap.add_argument("--output-dir", type=Path, required=True)
    ap.add_argument("--per-split", type=int, default=500)
    ap.add_argument("--seed", type=int, default=13)
    ap.add_argument("--splits", default=",".join(SPLITS))
    ap.add_argument("--k", type=int, default=10, help="locate depth; must cover max(k_list)=10")
    ap.add_argument("--budget", type=int, default=4000)
    ap.add_argument("--batch", type=int, default=25, help="rows per node invocation")
    ap.add_argument("--batch-timeout", type=int, default=900, help="seconds per node invocation")
    ap.add_argument("--query-max-chars", type=int, default=12000,
                    help="tail-preserving cap on the locate query (0 = no cap)")
    ap.add_argument("--min-nextline-chars", type=int, default=12,
                    help="min next_line length for the strict text-gold diagnostic")
    ap.add_argument("--keep-temp", action="store_true")
    args = ap.parse_args()

    splits = [s.strip() for s in args.splits.split(",") if s.strip()]
    unknown = [s for s in splits if s not in SPLITS]
    if unknown:
        raise SystemExit(f"unknown split(s): {unknown}; choose from {SPLITS}")
    if not (args.cockpit / "src/index.mjs").is_file():
        raise SystemExit(f"--cockpit does not look like a ZoomCockpit repo: {args.cockpit}")
    if args.k < max(K_LIST):
        raise SystemExit(f"--k {args.k} is smaller than the largest reported cut (Acc@{max(K_LIST)})")
    # codebase-memory-mcp cannot open its settings when CBM_CACHE_DIR is non-ASCII
    # ("could not load saved runtime settings", exit 1), which silently empties the index
    # and turns every metric into 0.0. Fail before spending network time.
    for label, path in (("--index-cache", args.index_cache), ("%TEMP%", Path(tempfile.gettempdir()))):
        if not str(Path(path).resolve()).isascii():
            raise SystemExit(
                f"{label} must be an ASCII path for codebase-memory-mcp: {path}\n"
                "The graph engine refuses a non-ASCII CBM_CACHE_DIR (exit 1, 'could not load "
                "saved runtime settings'), so `locate` would report index_unavailable and every "
                "metric would be a fake 0.0. Use e.g. %TEMP%\\zc-repobench-idx."
            )

    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.index_cache.mkdir(parents=True, exist_ok=True)

    print(f"[1/5] resolving parquet for {HF_REPO}", flush=True)
    allf = parquet_files()
    per_split_paths = {}
    for split in splits:
        files = split_files(split, allf)
        if not files:
            raise SystemExit(f"no parquet file for split {split}")
        per_split_paths[split] = [download(f) for f in files]
        print(f"      {split}: {len(files)} file(s), rows={count_rows(per_split_paths[split])}", flush=True)

    total_rows = {s: count_rows(p) for s, p in per_split_paths.items()}

    print(f"[2/5] sampling {args.per_split}/split with seed={args.seed}", flush=True)
    rnd = random.Random(args.seed)
    picks = {}
    for split in splits:
        n = total_rows[split]
        take = min(args.per_split, n)
        picks[split] = sorted(rnd.sample(range(n), take))

    rows_by_split = {}
    for split in splits:
        rows_by_split[split] = pick_rows(per_split_paths[split], picks[split])
        if len(rows_by_split[split]) != len(picks[split]):
            raise SystemExit(f"{split}: fetched {len(rows_by_split[split])} of {len(picks[split])} rows")

    with (args.output_dir / "sample.jsonl").open("w", encoding="utf8", newline="\n") as fh:
        for split in splits:
            for idx in picks[split]:
                r = rows_by_split[split][idx]
                fh.write(json.dumps({
                    "split": split,
                    "row_index": idx,
                    "repo_name": r.get("repo_name"),
                    "file_path": r.get("file_path"),
                    "gold_snippet_index": r.get("gold_snippet_index"),
                    "ctx_len": len(r.get("context") or []),
                    "next_line": r.get("next_line"),
                    "level": r.get("level"),
                    "token_num": r.get("token_num"),
                }, ensure_ascii=True) + "\n")

    node_env = {
        **os.environ,
        "COCKPIT_CBM_BIN": str(args.cbm.resolve()),
        "COCKPIT_CBM_CACHE_DIR": str(args.index_cache.resolve()),
        "CBM_WORKERS": "4",
        "NO_COLOR": "1",
    }

    print("[3/5] CBM preflight", flush=True)
    probe_root = Path(tempfile.mkdtemp(prefix="zc-rb-probe-"))
    try:
        pre = run_preflight(args.cockpit, node_env, probe_root, args.k, args.budget,
                            max(120, args.batch_timeout // 4))
    finally:
        if not args.keep_temp:
            shutil.rmtree(probe_root, ignore_errors=True)
    print(f"      preflight ok={pre['ok']} status={pre['status']} mode={pre['mode']} "
          f"files={len(pre['files'])} locate_ms={pre['locate_ms']}", flush=True)
    if not pre["ok"]:
        raise SystemExit(
            "CBM preflight failed: `locate` cannot build a graph for a synthetic tree "
            f"(status={pre['status']}, error={pre['error']}).\n"
            "Check: COCKPIT_CBM_BIN points at codebase-memory-mcp, and the temp path has no "
            "segment that double-unescapes into a control char (\\repo -> CR, \\temp -> TAB). "
            "Refusing to write an all-zero scorecard."
        )

    cases = []
    split_meta = {}
    t_run0 = time.monotonic()

    for split in splits:
        print(f"[4/5] {split}: building temp tree + locating {len(picks[split])} rows", flush=True)
        tmp_root = Path(tempfile.mkdtemp(prefix=f"zc-rb-{split}-"))
        # `_tree` / `_rt`: a leading underscore is never a JSON escape sequence.
        repo_dir = tmp_root / "_tree"
        rt_dir = tmp_root / "_rt"
        repo_dir.mkdir(parents=True, exist_ok=True)
        rt_dir.mkdir(parents=True, exist_ok=True)
        env = {**node_env, "CBM_RUNTIME_DIR": str(rt_dir)}

        cases_here = []
        t_split0 = time.monotonic()
        try:
            for start in range(0, len(picks[split]), max(1, args.batch)):
                chunk = picks[split][start:start + max(1, args.batch)]
                jobs = []
                job_ctx = {}
                for idx in chunk:
                    row = rows_by_split[split][idx]
                    case_id = f"{split}:{idx}"
                    job = build_job(row, args.k, args.budget, args.query_max_chars)
                    job_ctx[case_id] = (row, job)
                    jobs.append({"id": case_id, "query": job["query"], "files": job["files"]})

                ready = [j for j in jobs if j["files"]]
                skipped = [j["id"] for j in jobs if not j["files"]]
                results = {}
                if ready:
                    results = run_batch(args.cockpit, env, ready, repo_dir, args.k, args.budget,
                                        args.batch_timeout, f"{split}-{start}", split)
                for jid in skipped:
                    results[jid] = {"ok": False, "error": "no_writable_candidates", "files": [],
                                    "locate_ms": None, "write_ms": None, "mode": None,
                                    "status": None, "exit_code": None, "stderr": ""}

                for j in jobs:
                    jid = j["id"]
                    row, job = job_ctx[jid]
                    res = results.get(jid, {"ok": False, "error": "no_result"})
                    n_ctx = len(row.get("context") or [])
                    n_unique = len({str(e.get('path') or '').replace('\\', '/')
                                    for e in (row.get("context") or [])})
                    gold_index, gold_text, gold_strict, next_line = gold_sets(
                        row, job, args.min_nextline_chars)

                    safe_set = {f["path"] for f in job["files"]}
                    # safe path -> raw dataset path (first occurrence wins, mirrors build_job)
                    raw_by_safe = dict(_group_of(row))

                    ranked = []
                    dropped = 0
                    for f in res.get("files") or []:
                        norm = str(f).replace("\\", "/").lstrip("./")
                        if norm not in safe_set:
                            dropped += 1
                            continue
                        raw = raw_by_safe.get(norm, norm)
                        if raw not in ranked:
                            ranked.append(raw)

                    gold_used = sorted(gold_index) if gold_index else sorted(gold_text)
                    source = "index" if gold_index else ("text" if gold_text else "none")

                    hits = {}
                    for k in K_LIST:
                        preds = ranked[:k]
                        hits[f"any@{k}"] = len(set(gold_used) & set(preds)) > 0 if gold_used else None
                        hits[f"all@{k}"] = (set(gold_used) <= set(preds)) if gold_used else None
                    first_rank = None
                    for rank, p in enumerate(ranked, 1):
                        if p in set(gold_used):
                            first_rank = rank
                            break

                    status = res.get("status")
                    if res.get("error"):
                        ok, err = False, res.get("error")
                    elif status == "index_unavailable":
                        ok, err = False, "index_unavailable"
                    elif status == "ok" or status == "no_candidates":
                        ok, err = True, None
                    else:
                        ok, err = False, f"unexpected_status:{status}"
                    cases_here.append({
                        "id": jid,
                        "split": split,
                        "repo": row.get("repo_name"),
                        "file_path": row.get("file_path"),
                        "level": row.get("level"),
                        "token_num": row.get("token_num"),
                        "next_line": next_line[:200],
                        "gold_snippet_index": row.get("gold_snippet_index"),
                        "n_ctx": n_ctx,
                        "n_candidates": n_unique,
                        "n_written": len(job["files"]),
                        "invalid_paths": job["invalid_paths"],
                        "path_collisions": job["path_collisions"],
                        "query_chars": len(job["query"]),
                        "query_truncated": job["query_truncated"],
                        "mode": res.get("mode"),
                        # clCompactResults omits `mode` on the graph path; only the rg fallback sets it
                        "retrieval_path": res.get("mode") or ("graph" if status == "ok" else None),
                        "status": status,
                        "confidence": res.get("confidence"),
                        "total_after_budget": res.get("total"),
                        "exit_code": res.get("exit_code"),
                        "write_ms": res.get("write_ms"),
                        "locate_ms": res.get("locate_ms"),
                        "top10": ranked,
                        "dropped_out_of_candidate_set": dropped,
                        "gold_index": sorted(gold_index),
                        "gold_text": sorted(gold_text),
                        "gold_text_strict": sorted(gold_strict),
                        "gold_source": source,
                        "gold_used": gold_used,
                        "first_gold_rank": first_rank,
                        "hits": hits,
                        "ok": ok,
                        "error": err,
                        "stderr": (res.get("stderr") or "")[:300],
                    })

                done = len(cases_here)
                last = cases_here[-1] if cases_here else {}
                print(f"      {done}/{len(picks[split])} ok={sum(1 for c in cases_here if c['ok'])} "
                      f"last_loc={last.get('locate_ms')}ms mode={last.get('mode')}", flush=True)
        finally:
            if args.keep_temp:
                print(f"      temp tree kept: {tmp_root}", flush=True)
            else:
                shutil.rmtree(tmp_root, ignore_errors=True)

        split_elapsed = time.monotonic() - t_split0
        cases.extend(cases_here)
        split_meta[split] = {"elapsed_s": round(split_elapsed, 2)}

    elapsed = time.monotonic() - t_run0

    with (args.output_dir / "cases.jsonl").open("w", encoding="utf8", newline="\n") as fh:
        for c in cases:
            fh.write(json.dumps(c, ensure_ascii=True) + "\n")

    def block(recs):
        return {
            "gold_index": rank_metrics(recs, "top10", "gold_index"),
            "gold_text": rank_metrics(recs, "top10", "gold_text"),
            "gold_text_strict": rank_metrics(recs, "top10", "gold_text_strict"),
            "gold_combined": rank_metrics(recs, "top10", "gold_used"),
        }

    def cand_stats(recs):
        """RepoBench context sets are small: when len(candidates) <= k, Acc@k is free."""
        sizes = sorted(c["n_candidates"] for c in recs)
        if not sizes:
            return {}
        n = len(sizes)
        return {
            "min": sizes[0],
            "median": sizes[n // 2],
            "max": sizes[-1],
            # share of cases where top-k can hold every candidate, so Acc@k is 1.0 for any ranker
            "trivial_coverage": {f"@{k}": round(sum(1 for x in sizes if x <= k) / n, 4) for k in K_LIST},
            "cases_gt_5": sum(1 for x in sizes if x > 5),
            "cases_gt_10": sum(1 for x in sizes if x > 10),
        }

    summary = {
        "benchmark": "RepoBench-R (tianyang/repobench_python_v1.1, python v1.1)",
        "task": "candidate-file retrieval: query=import_statement+cropped_code, rank context paths, k=1/3/5/10",
        "gold_definitions": {
            "gold_index": "path of context[gold_snippet_index]; dataset label (snippet the next line reuses)",
            "gold_text": "candidates whose snippet literally contains next_line (fallback)",
            "gold_text_strict": f"gold_text restricted to next_line length >= {args.min_nextline_chars}",
            "gold_combined": "gold_index when non-empty, else gold_text (headline)",
        },
        "sampled": {"per_split": args.per_split, "seed": args.seed,
                    "splits": splits, "row_totals": total_rows, "picked": {s: len(p) for s, p in picks.items()}},
        "evaluated": len(cases),
        "elapsed_s": round(elapsed, 1),
        "cockpit": str(args.cockpit.resolve()),
        "cbm": str(args.cbm.resolve()),
        "index_cache": str(args.index_cache.resolve()),
        "preflight": {k: v for k, v in pre.items() if k != "repo_dir"},
        "splits": {},
        "overall": {},
    }

    for split in splits:
        recs = [c for c in cases if c["split"] == split]
        if not recs:
            continue
        ok_recs = [c for c in recs if c["ok"]]
        src = Counter(c["gold_source"] for c in recs)
        fault = Counter(c["error"] for c in recs if not c["ok"])
        modes = Counter(str(c["mode"]) for c in recs)
        split_gold = Counter()
        for c in recs:
            split_gold[f"idx_usable={bool(c['gold_index'])}|text_usable={bool(c['gold_text'])}"] += 1
        loc_ms = [c["locate_ms"] for c in ok_recs if c["locate_ms"] is not None]
        summary["splits"][split] = {
            "n_sampled": len(recs),
            "n_ok": len(ok_recs),
            "n_failed": len(recs) - len(ok_recs),
            "failures": dict(fault),
            "no_gold": sum(1 for c in ok_recs if c["gold_source"] == "none"),
            "gold_source": dict(src),
            "gold_usable": dict(split_gold),
            "modes": dict(modes),
            "retrieval_paths": dict(Counter(str(c.get("retrieval_path")) for c in ok_recs)),
            # confidence=low means locate itself clamped the list to <=5 entries, so k=10 is not real
            "low_confidence": sum(1 for c in ok_recs if c.get("confidence") == "low"),
            "no_candidates": sum(1 for c in ok_recs if c.get("status") == "no_candidates"),
            "empty_after_filter": sum(1 for c in ok_recs
                                      if not c["top10"] and c.get("status") == "ok"),
            "median_locate_ms": round(median(loc_ms), 1) if loc_ms else None,
            "median_write_ms": round(median([c["write_ms"] for c in ok_recs
                                             if c["write_ms"] is not None]), 1) if ok_recs else None,
            "elapsed_s": split_meta.get(split, {}).get("elapsed_s"),
            "metrics": block(ok_recs),
            "candidate_size": cand_stats(ok_recs),
            # only rows with more candidates than the cut can actually discriminate
            "metrics_discriminative_gt10": block([c for c in ok_recs if c["n_candidates"] > 10]),
        }

    summary["overall"] = {
        "n_sampled": len(cases),
        "n_ok": sum(1 for c in cases if c["ok"]),
        "n_failed": sum(1 for c in cases if not c["ok"]),
        "no_gold": sum(1 for c in cases if c["ok"] and c["gold_source"] == "none"),
        "low_confidence": sum(1 for c in cases if c.get("confidence") == "low"),
        "failures": dict(Counter(c["error"] for c in cases if not c["ok"])),
        "median_locate_ms": round(median([c["locate_ms"] for c in cases
                                          if c["ok"] and c["locate_ms"] is not None]), 1)
        if any(c["locate_ms"] is not None for c in cases) else None,
        "elapsed_s": round(elapsed, 1),
        "metrics": block([c for c in cases if c["ok"]]),
        "candidate_size": cand_stats([c for c in cases if c["ok"]]),
        "metrics_discriminative_gt10": block([c for c in cases
                                              if c["ok"] and c["n_candidates"] > 10]),
    }

    (args.output_dir / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf8")
    print(f"[5/5] wrote {args.output_dir / 'cases.jsonl'} and summary.json", flush=True)
    print(json.dumps({k: summary[k] for k in ("evaluated", "elapsed_s", "overall")}, indent=2)[:4000],
          flush=True)


def _group_of(row):
    """safe path -> raw dataset path, mirroring build_job's grouping order."""
    groups = OrderedDict()
    for entry in row.get("context") or []:
        raw = str(entry.get("path") or "").replace("\\", "/")
        safe = clean_rel_path(entry.get("path") or "")
        if safe is None:
            continue
        groups.setdefault(safe, raw)
    return list(groups.items())


if __name__ == "__main__":
    raise SystemExit(main())
