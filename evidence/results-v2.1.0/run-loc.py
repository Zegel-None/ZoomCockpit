"""Evaluate ZoomCockpit v3.0 on localization benchmarks (Full Neuro-Symbolic or Zero-Model ablation).

Supports both paper-comparable modes:
  --mode full       : Require CBM + local ONNX dual models (Stage 2B Static Embeddings + Stage 4 Cross-Encoder Reranker); fails fast if models are missing.
  --mode auto       : Use local ONNX dual models automatically if installed, else Zero-Model fallback (prints loud preflight banner).
  --mode no-rerank  : Keep Stage 2B Static Embeddings enabled, disable Stage 4 Cross-Encoder Reranker (ablation).
  --mode zero-model : Force pure lexical + AST graph + CJK lexicon mode (0 neural inference, ablation).

Predictions: `locate --compact --k 10 --budget 4000 [--no-rerank|--zero-model] -- <problem_statement>`;
function/module predictions are ranked inside the top-5 predicted files via calibrated `rankRepositoryFunctions`.
"""
import argparse
import json
import os
import re
import shutil
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median
from time import monotonic

import pyarrow.parquet as pq

LAB = Path(__file__).resolve().parent

NODE_SWELITE_WORKER = r"""
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const zc = await import(pathToFileURL(process.argv[1]).href);
const {
  dispatchCockpitCommandAsync,
  openCbmGraphHandle,
  closeAllCbmHandles,
  tokenizeRankQuery,
  isRankSourceFile,
  isRankConfigOrDocFile,
  checkLocalModelsStatus,
  verifyLocalModelsSmokeTest,
} = zc;

function ftsRankFiles(handle, query) {
  if (!handle) return [];
  const terms = tokenizeRankQuery(query);
  const scores = new Map();
  const stmt = handle.db.prepare(
    "SELECT n.file_path FROM nodes_fts f JOIN nodes n ON n.id = f.rowid WHERE nodes_fts MATCH ? AND n.project = ? AND n.label != 'Section' AND n.file_path != '' ORDER BY bm25(nodes_fts) ASC LIMIT 400"
  );
  for (const { term, weight } of terms) {
    if (!/^[a-z0-9_]+$/i.test(term)) continue;
    let rows = [];
    try { rows = stmt.all(term, handle.project); } catch { rows = []; }
    const seen = new Set();
    let idx = 0;
    for (const r of rows) {
      const f = String(r.file_path || '').replace(/\\/g, '/').replace(/^\.\//, '');
      if (!f || seen.has(f)) continue;
      seen.add(f);
      scores.set(f, (scores.get(f) || 0) + (1 / (1 + idx)) * weight);
      idx++;
    }
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([f]) => f);
}

async function handlePreflight(req) {
  const st = checkLocalModelsStatus();
  let smoke = null;
  if (st.ready && req.mode !== 'zero-model' && typeof verifyLocalModelsSmokeTest === 'function') {
    smoke = await verifyLocalModelsSmokeTest();
  }
  return {
    local_models_status: st,
    smoke_test: smoke,
  };
}

async function handleRepoGroup(req) {
  const { repoDir, instances, mode = 'auto' } = req;
  const tCold0 = performance.now();
  const handle = openCbmGraphHandle(repoDir);
  const coldIndexMs = performance.now() - tCold0;

  let allProdFiles = [];
  if (handle) {
    allProdFiles = handle.db.prepare(
      "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND label = 'File' AND file_path != '' ORDER BY file_path ASC"
    ).all(handle.project).map((r) => String(r.file_path).replace(/\\/g, '/').replace(/^\.\//, '')).filter(
      (f) => isRankSourceFile(f) || (typeof isRankConfigOrDocFile === 'function' && isRankConfigOrDocFile(f))
    );
  }

  const out = [];
  try {
    for (const inst of instances) {
      const q = String(inst.problem_statement || '').trim();
      const t0 = performance.now();
      let loc = { stdout: '', exitCode: 1, stderr: '' };
      try {
        const argv = ['locate', '--compact', '--k', '10', '--budget', '4000'];
        if (mode === 'zero-model') argv.push('--zero-model');
        else if (mode === 'no-rerank') argv.push('--no-rerank');
        argv.push('--', q);
        loc = (await dispatchCockpitCommandAsync(argv, repoDir)) || loc;
      } catch (err) {
        loc = { stdout: '', exitCode: 1, stderr: String((err && err.message) || err) };
      }
      const elapsed = performance.now() - t0;
      let files = [];
      let tokens = null;
      let status = null;
      let emptyReason = null;
      let reranked = false;
      let semanticModel = null;
      let rerankModel = null;
      if (loc.stdout) {
        try {
          const body = JSON.parse(loc.stdout);
          status = body.status ?? null;
          emptyReason = body.emptyReason ?? null;
          files = (body.results || []).map((r) => String(r.file || '').replace(/\\/g, '/')).filter(Boolean);
          tokens = body.tokens ?? null;
          reranked = Boolean(body.reranked);
          semanticModel = body.semanticModel || null;
          rerankModel = body.rerankModel || null;
        } catch { files = []; }
      }
      const funcs = files.length && typeof zc.rankRepositoryFunctions === 'function'
        ? zc.rankRepositoryFunctions(repoDir, q, files.slice(0, 5), { handle, limit: 15 })
        : [];
      out.push({
        instance_id: inst.instance_id,
        locate_ms: Number(elapsed.toFixed(1)),
        ok: files.length > 0,
        status,
        empty_reason: emptyReason,
        reranked,
        semantic_model: semanticModel,
        rerank_model: rerankModel,
        files,
        funcs,
        tokens,
        fts_files: ftsRankFiles(handle, q),
        stderr: files.length ? null : String(loc.stderr || '').slice(0, 300),
      });
    }
  } finally {
    // Release SQLite/WAL handles on repoDir so Windows worktree cleanup succeeds cleanly
    closeAllCbmHandles();
    if (typeof zc.clearSqliteFtsCacheDir === 'function' && req.clearRepoFts) {
      zc.clearSqliteFtsCacheDir();
    }
  }

  return {
    cbm_available: Boolean(handle),
    local_models_ready: mode === 'zero-model' ? false : Boolean(checkLocalModelsStatus?.()?.ready),
    cold_index_ms: Number(coldIndexMs.toFixed(1)),
    prod_files: allProdFiles.length,
    results: out,
  };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch (err) {
    process.stdout.write(JSON.stringify({ error: `invalid_json:${err.message}` }) + '\n');
    continue;
  }
  if (req.cmd === 'shutdown') break;
  if (req.cmd === 'preflight') {
    try {
      const pf = await handlePreflight(req);
      process.stdout.write(JSON.stringify(pf) + '\n');
    } catch (err) {
      process.stdout.write(JSON.stringify({ error: String((err && err.stack) || err) }) + '\n');
    }
    continue;
  }
  try {
    const res = await handleRepoGroup(req);
    process.stdout.write(JSON.stringify(res) + '\n');
  } catch (err) {
    closeAllCbmHandles();
    process.stdout.write(JSON.stringify({ error: String((err && err.stack) || err) }) + '\n');
  }
}
"""

TEST_FILE_RE = re.compile(
    r"(^|/)(tests?|testing|__tests__)/"
    r"|(^|/)test_[^/]+$"
    r"|_test\.(py|go|rs|js|ts|mjs)$"
    r"|(^|/)tests?\.(py|js|ts)$"
    r"|Test[^/]*\.(java|kt)$"
    r"|\.(test|spec)\.[jt]sx?$",
    re.IGNORECASE,
)


def parse_list(val):
    if isinstance(val, list):
        return val
    if isinstance(val, str):
        try:
            import ast

            return ast.literal_eval(val)
        except Exception:  # noqa: BLE001
            return []
    return []


def ensure_repo_checkout(repos_dir: Path, repo: str, commit: str, local_git: str | None = None) -> Path:
    import io
    import tarfile
    import time

    import requests

    slug = repo.replace("/", "__")
    work_dir = repos_dir / f"{slug}--{commit[:12]}"
    marker = work_dir / ".swelite.ready"
    if marker.is_file():
        return work_dir
    if work_dir.exists():
        shutil.rmtree(work_dir, ignore_errors=True)
    work_dir.mkdir(parents=True, exist_ok=True)
    if local_git:
        import io as _io
        import subprocess as _sp
        import tarfile as _tf
        arch = _sp.run(["git", "-C", local_git, "archive", "--format=tar", commit], capture_output=True)
        if arch.returncode != 0:
            raise RuntimeError(f"git archive failed in {local_git}@{commit}: {arch.stderr[-300:]!r}")
        with _tf.open(fileobj=_io.BytesIO(arch.stdout), mode="r:") as tf:
            for member in tf.getmembers():
                if not member.isfile():
                    continue
                rel = member.name
                if rel.startswith("/") or ".." in Path(rel).parts:
                    continue
                dest = work_dir / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                src_f = tf.extractfile(member)
                if src_f is not None:
                    dest.write_bytes(src_f.read())
        marker.write_text(commit + "\n", encoding="utf8")
        return work_dir
    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    data = None
    last_err = None
    for attempt in range(4):
        try:
            resp = requests.get(url, timeout=180)
            resp.raise_for_status()
            data = resp.content
            break
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(3 * (attempt + 1))
    if data is None:
        raise RuntimeError(f"download failed {url}: {last_err}")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        prefix = None
        for member in tf.getmembers():
            if member.isdir() and "/" not in member.name.rstrip("/") and prefix is None:
                prefix = member.name.rstrip("/") + "/"
            if member.issym() or member.islnk():
                continue
            name = member.name
            rel = name[len(prefix):] if prefix and name.startswith(prefix) else (name.split("/", 1)[1] if "/" in name else "")
            if not rel or rel.startswith("/") or ".." in Path(rel).parts:
                continue
            if any(any(ch in part for ch in '\\:<>"|?*') for part in Path(rel).parts):
                continue
            dest = work_dir / rel
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                dest.parent.mkdir(parents=True, exist_ok=True)
                src = tf.extractfile(member)
                if src is not None:
                    dest.write_bytes(src.read())
    marker.write_text(commit + "\n", encoding="utf8")
    return work_dir


def gt_from_edit_functions(inst: dict):
    files, modules, funcs = [], [], []
    for ef in parse_list(inst.get("edit_functions")):
        if ":" not in ef:
            continue
        path, sym = ef.split(":", 1)
        if path not in files:
            files.append(path)
        mod = f"{path}:{sym.split('.')[0]}"
        if mod not in modules:
            modules.append(mod)
        norm = sym[: -len(".__init__")] if sym.endswith(".__init__") else sym
        fid = f"{path}:{norm}"
        if fid not in funcs:
            funcs.append(fid)
    return {"file": files, "module": modules, "function": funcs}


def gt_from_patch(patch: str):
    files = []
    for m in re.finditer(r"(?m)^diff --git a/(\S+) b/(\S+)", patch or ""):
        if m.group(1) not in files:
            files.append(m.group(1))
    return {"file": [f for f in files if not TEST_FILE_RE.search(f)], "file_with_tests": files}


def funcs_to_modules(func_preds):
    mods = []
    for pf in func_preds:
        if ":" not in pf:
            continue
        fn, sym = pf.split(":", 1)
        m = f"{fn}:{sym.split('.')[0]}"
        if m not in mods:
            mods.append(m)
    return mods


def eval_level(records, pred_key, gt_key, k_list):
    n = len(records)
    if n == 0:
        return {}
    out = {"n": n}
    for k in k_list:
        all_hit = any_hit = 0.0
        rec = 0.0
        for r in records:
            gt = set(r["gt"][gt_key])
            hits = len(gt & set(r[pred_key][:k]))
            if gt and hits == len(gt):
                all_hit += 1.0
            if hits > 0:
                any_hit += 1.0
            rec += (hits / len(gt)) if gt else 0.0
        out[f"Acc@{k}"] = round(all_hit / n, 4)
        out[f"Acc@{k}_any"] = round(any_hit / n, 4)
        out[f"Recall@{k}"] = round(rec / n, 4)
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--cockpit", type=Path, required=True)
    p.add_argument("--cbm", type=Path, required=True)
    p.add_argument("--tasks", type=Path, required=True, help="tasks.jsonl produced by prep-*.py")
    p.add_argument("--dataset-name", default="custom-localization")
    p.add_argument("--repos-dir", type=Path, required=True)
    p.add_argument("--index-cache", type=Path, required=True)
    p.add_argument("--output-dir", type=Path, required=True)
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--offset", type=int, default=0)
    p.add_argument("--shard", type=int, default=0)
    p.add_argument("--shards", type=int, default=1)
    p.add_argument("--cbm-workers", type=int, default=2)
    p.add_argument("--keep-checkouts", action="store_true")
    p.add_argument("--clear-index-cache", action="store_true")
    p.add_argument(
        "--mode",
        choices=("auto", "full", "no-rerank", "zero-model"),
        default="auto",
        help="Execution mode: full (require ONNX dual models), auto, no-rerank, or zero-model (pure lexical+graph)",
    )
    p.add_argument("--require-models", action="store_true", help="Fail fast at startup if local ONNX dual models are not ready")
    p.add_argument("--no-rerank", action="store_true", help="Alias for --mode no-rerank")
    args = p.parse_args()

    active_mode = "no-rerank" if (args.no_rerank and args.mode == "auto") else args.mode
    require_models = bool(args.require_models or active_mode == "full")

    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.repos_dir.mkdir(parents=True, exist_ok=True)
    args.index_cache.mkdir(parents=True, exist_ok=True)
    cases_name = "cases.jsonl" if args.shards <= 1 else f"cases.shard{args.shard}.jsonl"
    cases_path = args.output_dir / cases_name

    rt_dir = Path(tempfile.mkdtemp(prefix=f"zc-v3-rt-s{args.shard}-"))
    env = {
        **os.environ,
        "COCKPIT_CBM_BIN": str(args.cbm.resolve()),
        "COCKPIT_CBM_CACHE_DIR": str(args.index_cache.resolve()),
        "COCKPIT_CBM_TIMEOUT_MS": os.environ.get("COCKPIT_CBM_TIMEOUT_MS", "300000"),
        "CBM_RUNTIME_DIR": str(rt_dir),
        "CBM_WORKERS": str(args.cbm_workers),
    }
    if active_mode == "zero-model":
        env["COCKPIT_LOCAL_MODELS"] = "0"

    rows = []
    for line in args.tasks.read_text(encoding="utf8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    rows.sort(key=lambda r: (r["repo"], r["base_commit"], r["instance_id"]))
    rows = rows[args.offset:]

    done = set()
    for prev in args.output_dir.glob("cases*.jsonl"):
        for line in prev.read_text(encoding="utf8").splitlines():
            try:
                done.add(json.loads(line)["instance_id"])
            except Exception:  # noqa: BLE001
                pass
    rows = [r for r in rows if r["instance_id"] not in done]
    if args.limit:
        rows = rows[: args.limit]
    print(f"pending {len(rows)} instances / {len(set(r['repo'] for r in rows))} repos (already done {len(done)})", flush=True)

    groups = defaultdict(list)
    for r in rows:
        groups[(r["repo"], r["base_commit"])].append(r)
    group_items = sorted(groups.items())
    if args.shards > 1:
        group_items = [g for i, g in enumerate(group_items) if i % args.shards == args.shard]
    print(f"shard {args.shard}/{args.shards}: {len(group_items)} groups", flush=True)

    import subprocess as sp

    def start_warm_worker():
        return sp.Popen(
            ["node", "--input-type=module", "-e", NODE_SWELITE_WORKER, str((args.cockpit / "src" / "index.mjs").resolve())],
            stdin=sp.PIPE,
            stdout=sp.PIPE,
            stderr=sp.PIPE,
            text=True,
            encoding="utf8",
            bufsize=1,
            env=env,
        )

    worker = start_warm_worker()
    preflight_info = {}
    errors = []
    try:
        assert worker.stdin is not None and worker.stdout is not None
        worker.stdin.write(json.dumps({"cmd": "preflight", "mode": active_mode}) + "\n")
        worker.stdin.flush()
        pf_line = worker.stdout.readline()
        if pf_line:
            preflight_info = json.loads(pf_line)
        models_st = preflight_info.get("local_models_status") or {}
        smoke_st = preflight_info.get("smoke_test")
        models_ready = bool(models_st.get("ready")) and (smoke_st is None or bool(smoke_st.get("ok")))
        print(
            f"=== ZoomCockpit v3.0 Preflight === mode={active_mode} | cbm={args.cbm.is_file()} | "
            f"onnx_models_ready={models_ready} | models_dir={models_st.get('modelsDir')} | smoke={smoke_st}",
            flush=True,
        )
        if not args.cbm.is_file():
            raise SystemExit(f"FATAL: CBM binary not found at {args.cbm}. Run: node bin/zoom-cockpit.mjs setup")
        if require_models and not models_ready:
            raise SystemExit(
                f"FATAL: --mode {active_mode} / --require-models requested, but local ONNX dual models are NOT ready "
                f"(status={models_st}, smoke={smoke_st}).\n"
                f"Fix: run `npm install && node bin/zoom-cockpit.mjs setup` and verify with `node bin/zoom-cockpit.mjs setup --check --json`."
            )

        for idx, ((repo, commit), insts) in enumerate(group_items, start=1):
            work_dir = None
            try:
                t0 = monotonic()
                work_dir = ensure_repo_checkout(args.repos_dir, repo, commit, insts[0].get("local_git"))
                checkout_s = round(monotonic() - t0, 1)
                payload = {
                    "repoDir": str(work_dir),
                    "mode": active_mode,
                    "clearRepoFts": bool(args.clear_index_cache),
                    "instances": [{"instance_id": r["instance_id"], "problem_statement": r["problem_statement"]} for r in insts],
                }
                if worker is None or worker.poll() is not None:
                    worker = start_warm_worker()
                assert worker.stdin is not None and worker.stdout is not None
                worker.stdin.write(json.dumps(payload, ensure_ascii=True) + "\n")
                worker.stdin.flush()
                raw_line = worker.stdout.readline()
                if not raw_line:
                    err_tail = (worker.stderr.read() if worker.stderr else "")[-400:]
                    worker = start_warm_worker()
                    raise RuntimeError(f"warm worker EOF: {err_tail}")
                res = json.loads(raw_line)
                if "error" in res:
                    raise RuntimeError(res["error"])
                by_id = {r["instance_id"]: r for r in insts}
                with cases_path.open("a", encoding="utf8", newline="\n") as fh:
                    for item in res["results"]:
                        src = by_id[item["instance_id"]]
                        if src.get("edit_functions"):
                            parsed_gt = gt_from_edit_functions(src)
                            gt = {k: set(v) for k, v in parsed_gt.items()}
                        else:
                            gt = {
                                "file": set(src.get("gold_files") or []),
                                "module": set(src.get("gold_modules") or []),
                                "function": set(src.get("gold_funcs") or []),
                            }
                        rec = {
                            "instance_id": item["instance_id"],
                            "repo": repo,
                            "commit": commit[:12],
                            "checkout_s": checkout_s,
                            "cold_index_ms": res["cold_index_ms"],
                            "cbm_available": res["cbm_available"],
                            "local_models_ready": res.get("local_models_ready", False),
                            "prod_files": res.get("prod_files"),
                            "locate_ms": item["locate_ms"],
                            "ok": item["ok"],
                            "status": item.get("status"),
                            "empty_reason": item.get("empty_reason"),
                            "reranked": item.get("reranked", False),
                            "semantic_model": item.get("semantic_model"),
                            "rerank_model": item.get("rerank_model"),
                            "files": item["files"],
                            "funcs": item["funcs"],
                            "modules": funcs_to_modules(item["funcs"]),
                            "fts_files": item["fts_files"],
                            "tokens": item["tokens"],
                            "gt": {k: sorted(v) for k, v in gt.items()},
                            "lang": src.get("lang"),
                            "stderr": item.get("stderr"),
                        }
                        fh.write(json.dumps(rec, ensure_ascii=True) + "\n")
                    fh.flush()
                ok = sum(1 for r in res["results"] if r["ok"])
                rr_n = sum(1 for r in res["results"] if r.get("reranked"))
                print(
                    f"[{idx}/{len(group_items)}] {repo}@{commit[:8]} n={len(insts)} ok={ok} "
                    f"cbm={res['cbm_available']} onnx={res.get('local_models_ready')} reranked={rr_n}/{len(insts)} "
                    f"cold={res['cold_index_ms']}ms checkout={checkout_s}s",
                    flush=True,
                )
            except Exception as exc:  # noqa: BLE001
                msg = f"{repo}@{commit[:12]}: {exc}"
                errors.append(msg)
                print(f"ERROR {msg}", flush=True)
            finally:
                if work_dir is not None and not args.keep_checkouts:
                    shutil.rmtree(work_dir, ignore_errors=True)
                if args.clear_index_cache:
                    shutil.rmtree(args.index_cache, ignore_errors=True)
                    args.index_cache.mkdir(parents=True, exist_ok=True)
    finally:
        if worker is not None and worker.poll() is None:
            try:
                if worker.stdin:
                    worker.stdin.write(json.dumps({"cmd": "shutdown"}) + "\n")
                    worker.stdin.flush()
                worker.wait(timeout=5)
            except Exception:  # noqa: BLE001
                worker.kill()
        shutil.rmtree(rt_dir, ignore_errors=True)

    records = []
    seen_ids = set()
    for prev in sorted(args.output_dir.glob("cases*.jsonl")):
        for line in prev.read_text(encoding="utf8").splitlines():
            try:
                rec = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            if rec["instance_id"] in seen_ids:
                continue
            seen_ids.add(rec["instance_id"])
            records.append(rec)
    scored = [r for r in records if r["ok"] and r["gt"]["file"]]
    summary = {
        "protocol": {
            "gt": args.dataset_name,
            "mode": active_mode,
            "pred": "locate --compact --k 10 --budget 4000; funcs ranked inside top-5 files",
            "acc": "Acc@k = all gold locations inside top-k (LocAgent eval_metric.py rule); *_any and Recall also reported",
        },
        "instances_recorded": len(records),
        "instances_scored": len(scored),
        "instances_failed": sum(1 for r in records if not r["ok"]),
        "instances_no_gt": sum(1 for r in records if not r["gt"]["file"]),
        "empty_reasons": dict(Counter(r.get("empty_reason") or "unknown" for r in records if not r["ok"])),
        "errors": errors,
        "cbm_ready": sum(1 for r in records if r["cbm_available"]),
        "local_models_ready": sum(1 for r in records if r.get("local_models_ready")),
        "semantic_recall_applied": sum(1 for r in records if r.get("semantic_model")),
        "reranked_applied": sum(1 for r in records if r.get("reranked")),
        "median_locate_ms": round(median(r["locate_ms"] for r in records), 1) if records else None,
        "median_checkout_s": round(median(r["checkout_s"] for r in records), 1) if records else None,
        "median_cold_index_ms": round(median(r["cold_index_ms"] for r in records), 1) if records else None,
        "median_prod_files": round(median(r["prod_files"] for r in records if r.get("prod_files")), 0) if records else None,
        "repos": dict(Counter(r["repo"] for r in records)),
        "zoom_locate": {
            "file": eval_level(scored, "files", "file", (1, 3, 5)),
            "module": eval_level(scored, "modules", "module", (5, 10)),
            "function": eval_level(scored, "funcs", "function", (5, 10)),
        },
        "cbm_fts_baseline": {"file": eval_level(scored, "fts_files", "file", (1, 3, 5))},
    }
    (args.output_dir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    raise SystemExit(main())
