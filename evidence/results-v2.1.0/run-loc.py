"""Evaluate ZoomCockpit on SWE-bench Lite localization — zero model, paper-comparable protocol.

Ground truth: `czlll/SWE-bench_Lite` (the LocAgent release used by the ACL 2025 Loc-Bench paper),
field `edit_functions` = ["path/file.py:Class.method", ...]. 274 instances (LocAgent already
removed 26 instances whose GT is missing).

Metric definitions copied from LocAgent `evaluation/eval_metric.py`:
  file     : `path` of each edit_function, deduped;              Acc@1,3,5
  module   : f"{path}:{symbol.split('.')[0]}";                    Acc@5,10
  function : f"{path}:{symbol}" (strip trailing '.__init__');     Acc@5,10
  Acc@k    = every gold location is inside the first k predictions (all-gold), i.e. the paper's
             `relevant == total_relevant` rule. We additionally report `Acc@k_any` (>=1 hit)
             and `Recall@k` so the table is hard to misread.

Predictions: `locate --compact --k 10 --budget 4000 -- <problem_statement>` (all defaults);
function/module predictions are ranked inside the top-5 predicted files by query-term match on
CBM symbol names, exactly like run-locbench.py does for Loc-Bench.

Usage:
  python run-swe-lite.py --cockpit <repo> --cbm <bin> --repos-dir <D:dir> \
      --index-cache <%TEMP%dir> --output-dir <dir> [--limit N] [--offset N] [--keep-checkouts]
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

NODE_SWELITE = r"""
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const zc = await import(pathToFileURL(process.argv[1]).href);
const {
  dispatchCockpitCommand, openCbmGraphHandle, closeAllCbmHandles, tokenizeRankQuery, isRankSourceFile,
} = zc;

const req = JSON.parse(readFileSync(0, 'utf8'));
const { repoDir, instances } = req;

const tCold0 = performance.now();
const handle = openCbmGraphHandle(repoDir);
const coldIndexMs = performance.now() - tCold0;

// file -> symbol list from the CBM graph (same shape as run-locbench.py)
const fileNodes = new Map();
let allProdFiles = [];
if (handle) {
  allProdFiles = handle.db.prepare(
    "SELECT DISTINCT file_path FROM nodes WHERE project = ? AND label = 'File' AND file_path != '' ORDER BY file_path ASC"
  ).all(handle.project).map((r) => String(r.file_path).replace(/\\/g, '/').replace(/^\.\//, '')).filter(isRankSourceFile);
  const symRows = handle.db.prepare(
    "SELECT file_path, name, label, qualified_name, start_line, end_line FROM nodes WHERE project = ? AND label IN ('Function','Method','Class') ORDER BY file_path ASC, start_line ASC"
  ).all(handle.project);
  for (const r of symRows) {
    const f = String(r.file_path || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!f) continue;
    let bucket = fileNodes.get(f);
    if (!bucket) { bucket = []; fileNodes.set(f, bucket); }
    bucket.push({
      name: r.name, label: r.label, qn: r.qualified_name || '',
      startLine: Number(r.start_line || 0), endLine: Number(r.end_line || 0),
    });
  }
}

function normSym(filePath, node, fileAllNodes) {
  const sym = String(node.name || '');
  if (sym === '__init__') {
    const cls = fileAllNodes.find((c) => c.label === 'Class' && c.startLine <= node.startLine && c.endLine >= node.endLine);
    return cls ? filePath + ':' + cls.name : filePath + ':' + sym;
  }
  if (node.label === 'Method') {
    const cls = fileAllNodes.find((c) => c.label === 'Class' && c.startLine <= node.startLine && c.endLine >= node.endLine);
    if (cls) return filePath + ':' + cls.name + '.' + sym;
    const q = String(node.qn || '').split('.');
    if (q.length >= 2) return filePath + ':' + q[q.length - 2] + '.' + sym;
  }
  return filePath + ':' + sym;
}

function rankSymbols(query, topFiles) {
  const terms = tokenizeRankQuery(query);
  const scored = [];
  for (let fi = 0; fi < topFiles.length; fi++) {
    const f = topFiles[fi];
    const nodes = fileNodes.get(f) || [];
    const filePrior = 1 / (1 + fi * 0.5);
    for (const node of nodes) {
      if (node.label === 'Class') continue;
      const idStr = normSym(f, node, nodes);
      const lowSym = node.name.toLowerCase();
      const lowId = idStr.toLowerCase();
      let termScore = 0;
      for (const { term, weight } of terms) {
        if (lowSym.includes(term)) termScore += 3.0 * weight;
        else if (lowId.includes(term)) termScore += 1.5 * weight;
      }
      scored.push({ id: idStr, score: filePrior * 2.0 + termScore });
    }
  }
  const best = new Map();
  for (const s of scored) if (!best.has(s.id) || s.score > best.get(s.id)) best.set(s.id, s.score);
  return [...best.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 15).map(([id]) => id);
}

function ftsRankFiles(query) {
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

const out = [];
for (const inst of instances) {
  const q = String(inst.problem_statement || '').trim();
  const t0 = performance.now();
  let loc = { stdout: '', exitCode: 1, stderr: '' };
  try {
    loc = dispatchCockpitCommand(['locate', '--compact', '--k', '10', '--budget', '4000', '--', q], repoDir) || loc;
  } catch (err) {
    loc = { stdout: '', exitCode: 1, stderr: String((err && err.message) || err) };
  }
  const elapsed = performance.now() - t0;
  let files = [];
  let tokens = null;
  if (loc.stdout) {
    try {
      const body = JSON.parse(loc.stdout);
      files = (body.results || []).map((r) => String(r.file || '').replace(/\\/g, '/')).filter(Boolean);
      tokens = body.tokens ?? null;
    } catch { files = []; }
  }
  const funcs = files.length
    ? (typeof zc.rankRepositoryFunctions === 'function'
        ? zc.rankRepositoryFunctions(repoDir, q, files.slice(0, 5), { handle, limit: 15 })
        : rankSymbols(q, files.slice(0, 5)))
    : [];
  out.push({
    instance_id: inst.instance_id,
    locate_ms: Number(elapsed.toFixed(1)),
    ok: files.length > 0,
    files, funcs, tokens,
    fts_files: ftsRankFiles(q),
    stderr: files.length ? null : String(loc.stderr || '').slice(0, 300),
  });
}

closeAllCbmHandles();
console.log(JSON.stringify({ cbm_available: Boolean(handle), cold_index_ms: Number(coldIndexMs.toFixed(1)), prod_files: allProdFiles.length, results: out }));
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
    args = p.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.repos_dir.mkdir(parents=True, exist_ok=True)
    args.index_cache.mkdir(parents=True, exist_ok=True)
    cases_name = "cases.jsonl" if args.shards <= 1 else f"cases.shard{args.shard}.jsonl"
    cases_path = args.output_dir / cases_name

    env = {
        **os.environ,
        "COCKPIT_CBM_BIN": str(args.cbm.resolve()),
        "COCKPIT_CBM_CACHE_DIR": str(args.index_cache.resolve()),
        "COCKPIT_CBM_TIMEOUT_MS": os.environ.get("COCKPIT_CBM_TIMEOUT_MS", "300000"),
    }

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
        # chunked runs: the limit applies to the *pending* slice, otherwise every chunk
        # would re-select the same already-finished prefix and make no progress
        rows = rows[: args.limit]
    print(f"pending {len(rows)} instances / {len(set(r['repo'] for r in rows))} repos (already done {len(done)})", flush=True)

    groups = defaultdict(list)
    for r in rows:
        groups[(r["repo"], r["base_commit"])].append(r)
    group_items = sorted(groups.items())
    if args.shards > 1:
        group_items = [g for i, g in enumerate(group_items) if i % args.shards == args.shard]
    print(f"shard {args.shard}/{args.shards}: {len(group_items)} groups", flush=True)

    errors = []
    for idx, ((repo, commit), insts) in enumerate(group_items, start=1):
        work_dir = None
        try:
            t0 = monotonic()
            work_dir = ensure_repo_checkout(args.repos_dir, repo, commit, insts[0].get("local_git"))
            checkout_s = round(monotonic() - t0, 1)
            payload = {
                "repoDir": str(work_dir),
                "instances": [{"instance_id": r["instance_id"], "problem_statement": r["problem_statement"]} for r in insts],
            }
            import subprocess as sp

            rt_dir = Path(tempfile.mkdtemp(prefix="zc-swelite-rt-"))
            try:
                proc = sp.run(
                    ["node", "--input-type=module", "-e", NODE_SWELITE, str(args.cockpit / "src" / "index.mjs")],
                    input=json.dumps(payload, ensure_ascii=True),
                    encoding="utf8",
                    capture_output=True,
                    timeout=900,
                    env={**env, "CBM_RUNTIME_DIR": str(rt_dir), "CBM_WORKERS": str(args.cbm_workers)},
                )
            finally:
                shutil.rmtree(rt_dir, ignore_errors=True)
            if proc.returncode != 0:
                raise RuntimeError(f"node exit {proc.returncode}: {(proc.stderr or '')[-400:]}")
            res = json.loads(proc.stdout)
            by_id = {r["instance_id"]: r for r in insts}
            with cases_path.open("a", encoding="utf8", newline="\n") as fh:
                for item in res["results"]:
                    src = by_id[item["instance_id"]]
                    gt = {"file": set(src.get("gold_files") or []), "module": set(), "function": set()}
                    rec = {
                        "instance_id": item["instance_id"],
                        "repo": repo,
                        "commit": commit[:12],
                        "checkout_s": checkout_s,
                        "cold_index_ms": res["cold_index_ms"],
                        "cbm_available": res["cbm_available"],
                        "prod_files": res.get("prod_files"),
                        "locate_ms": item["locate_ms"],
                        "ok": item["ok"],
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
            print(f"[{idx}/{len(group_items)}] {repo}@{commit[:8]} n={len(insts)} ok={ok} cbm={res['cbm_available']} cold={res['cold_index_ms']}ms checkout={checkout_s}s", flush=True)
        except Exception as exc:  # noqa: BLE001
            msg = f"{repo}@{commit[:12]}: {exc}"
            errors.append(msg)
            print(f"ERROR {msg}", flush=True)
        finally:
            if work_dir is not None and not args.keep_checkouts:
                shutil.rmtree(work_dir, ignore_errors=True)
            if args.clear_index_cache:
                # each worktree has a unique index DB; keeping it would fill the temp drive
                shutil.rmtree(args.index_cache, ignore_errors=True)
                args.index_cache.mkdir(parents=True, exist_ok=True)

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
            "pred": "locate --compact --k 10 --budget 4000; funcs ranked inside top-5 files",
            "acc": "Acc@k = all gold locations inside top-k (LocAgent eval_metric.py rule); *_any and Recall also reported",
        },
        "instances_recorded": len(records),
        "instances_scored": len(scored),
        "instances_failed": sum(1 for r in records if not r["ok"]),
        "instances_no_gt": sum(1 for r in records if not r["gt"]["file"]),
        "errors": errors,
        "cbm_ready": sum(1 for r in records if r["cbm_available"]),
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
