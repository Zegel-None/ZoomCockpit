"""Derived file-level localization scoring for Multi-SWE-bench.

The official Multi-SWE-bench leaderboard runs end-to-end tests.  It has no
localization track; this script deliberately computes a *derived* file-level
locate score (all-gold Acc@k, any-gold Acc@k, Recall@k) and must be reported as
such.  It never runs project tests.

The harness follows run-locbench.py:
  * snapshots come from codeload tar.gz archives (never git clone);
  * `locate` is called through one inline Node module per snapshot;
  * CBM paths live in COCKPIT_CBM_BIN / COCKPIT_CBM_CACHE_DIR /
    CBM_RUNTIME_DIR / CBM_WORKERS.
"""
import argparse
import ast
from collections import Counter, defaultdict
import io
import itertools
import json
import os
from pathlib import Path
import random
import re
import shlex
import shutil
from statistics import median
import subprocess as sp
import sys
import tarfile
import tempfile
from time import monotonic, sleep

import requests
from huggingface_hub import hf_hub_download

LAB = Path(__file__).resolve().parent
DATASET = "ByteDance-Seed/Multi-SWE-bench"

BENCHMARK_NOTE = (
    "派生定位口径：只评 locate 返回的 top-k 文件是否覆盖 fix_patch 中的改动文件，"
    "不跑官方端到端测试，也不等同于 Multi-SWE-bench 官方榜的修复通过率。"
    "官方榜没有 localization 赛道。"
)

# Curated per-language sources.  Rows are frozen dataset facts verified against
# the Hugging Face files (2026-11-30).  Files above --max-jsonl-mb are never
# touched, which excludes ts/mui (715MB), go/cli (160MB), js/svelte (503MB).
# Two entries exceed the 30MB preference but are the smallest that can supply
# --per-lang 25 (python is a single aggregate file; ts needs vuejs).
CATALOG = {
    "python": [
        {"file": "python/multi_swe_bench_python.jsonl", "size_mb": 31.42, "rows": 500, "repo": None},
    ],
    "ts": [
        {"file": "ts/darkreader__darkreader_dataset.jsonl", "size_mb": 0.04, "rows": 2, "repo": "darkreader/darkreader"},
        {"file": "ts/vuejs__core_dataset.jsonl", "size_mb": 73.66, "rows": 48, "repo": "vuejs/core"},
    ],
    "go": [
        {"file": "go/grpc__grpc-go_dataset.jsonl", "size_mb": 0.86, "rows": 16, "repo": "grpc/grpc-go"},
        {"file": "go/zeromicro__go-zero_dataset.jsonl", "size_mb": 3.44, "rows": 15, "repo": "zeromicro/go-zero"},
    ],
    "java": [
        {"file": "java/google__gson_dataset.jsonl", "size_mb": 0.12, "rows": 5, "repo": "google/gson"},
        {"file": "java/googlecontainertools__jib_dataset.jsonl", "size_mb": 0.14, "rows": 5, "repo": "googlecontainertools/jib"},
        {"file": "java/mockito__mockito_dataset.jsonl", "size_mb": 0.26, "rows": 6, "repo": "mockito/mockito"},
        {"file": "java/fasterxml__jackson-dataformat-xml_dataset.jsonl", "size_mb": 0.28, "rows": 5, "repo": "fasterxml/jackson-dataformat-xml"},
        {"file": "java/apache__dubbo_dataset.jsonl", "size_mb": 0.38, "rows": 3, "repo": "apache/dubbo"},
        {"file": "java/fasterxml__jackson-core_dataset.jsonl", "size_mb": 0.97, "rows": 18, "repo": "fasterxml/jackson-core"},
        {"file": "java/alibaba__fastjson2_dataset.jsonl", "size_mb": 3.66, "rows": 10, "repo": "alibaba/fastjson2"},
    ],
    # --- extension round (2026-11-30): the remaining five languages, same derived protocol.
    # `rows` is a size-based estimate only; the runner counts real rows after download and
    # records any shortfall in summary.json instead of silently shrinking the sample.
    "rust": [
        {"file": "rust/clap-rs__clap_dataset.jsonl", "size_mb": 27.5, "rows": 460, "repo": "clap-rs/clap"},
        {"file": "rust/nushell__nushell_dataset.jsonl", "size_mb": 4.3, "rows": 72, "repo": "nushell/nushell"},
        {"file": "rust/tokio-rs__tokio_dataset.jsonl", "size_mb": 2.2, "rows": 37, "repo": "tokio-rs/tokio"},
        {"file": "rust/tokio-rs__tracing_dataset.jsonl", "size_mb": 2.1, "rows": 35, "repo": "tokio-rs/tracing"},
        {"file": "rust/BurntSushi__ripgrep_dataset.jsonl", "size_mb": 1.5, "rows": 25, "repo": "BurntSushi/ripgrep"},
    ],
    "c": [
        {"file": "c/ponylang__ponyc_dataset.jsonl", "size_mb": 25.2, "rows": 420, "repo": "ponylang/ponyc"},
        {"file": "c/facebook__zstd_dataset.jsonl", "size_mb": 0.6, "rows": 10, "repo": "facebook/zstd"},
        {"file": "c/jqlang__jq_dataset.jsonl", "size_mb": 0.1, "rows": 2, "repo": "jqlang/jq"},
    ],
    "cpp": [
        {"file": "cpp/nlohmann__json_dataset.jsonl", "size_mb": 3.8, "rows": 64, "repo": "nlohmann/json"},
        {"file": "cpp/simdjson__simdjson_dataset.jsonl", "size_mb": 1.4, "rows": 24, "repo": "simdjson/simdjson"},
        {"file": "cpp/catchorg__Catch2_dataset.jsonl", "size_mb": 0.7, "rows": 12, "repo": "catchorg/Catch2"},
        {"file": "cpp/fmtlib__fmt_dataset.jsonl", "size_mb": 0.4, "rows": 7, "repo": "fmtlib/fmt"},
    ],
    "js": [
        {"file": "js/anuraghazra__github-readme-stats_dataset.jsonl", "size_mb": 1.0, "rows": 17, "repo": "anuraghazra/github-readme-stats"},
        {"file": "js/expressjs__express_dataset.jsonl", "size_mb": 0.9, "rows": 15, "repo": "expressjs/express"},
        {"file": "js/iamkun__dayjs_dataset.jsonl", "size_mb": 0.9, "rows": 15, "repo": "iamkun/dayjs"},
        {"file": "js/axios__axios_dataset.jsonl", "size_mb": 0.1, "rows": 2, "repo": "axios/axios"},
    ],
    "kotlin": [
        {"file": "kotlin/detekt__detekt_dataset.jsonl", "size_mb": 65.7, "rows": 1100, "repo": "detekt/detekt"},
        {"file": "kotlin/pinterest__ktlint_dataset.jsonl", "size_mb": 67.2, "rows": 1120, "repo": "pinterest/ktlint"},
        {"file": "kotlin/oss-review-toolkit__ort_dataset.jsonl", "size_mb": 11.7, "rows": 195, "repo": "oss-review-toolkit/ort"},
        {"file": "kotlin/Kotlin__dataframe_dataset.jsonl", "size_mb": 3.2, "rows": 53, "repo": "Kotlin/dataframe"},
        {"file": "kotlin/ankidroid__Anki-Android_dataset.jsonl", "size_mb": 2.3, "rows": 38, "repo": "ankidroid/Anki-Android"},
        {"file": "kotlin/square__okhttp_dataset.jsonl", "size_mb": 0.8, "rows": 13, "repo": "square/okhttp"},
    ],
}

# GitHub API `size` at planning time (KB, converted to MB) for the python
# aggregate's repos.  It is only a coarse "checkout weight" proxy used to keep
# the python sample on small repos; it never affects scoring.
PYTHON_REPO_HINT_MB = {
    "django/django": 120.0,
    "sympy/sympy": 198.1,
    "sphinx-doc/sphinx": 109.7,
    "matplotlib/matplotlib": 493.6,
    "scikit-learn/scikit-learn": 188.4,
    "astropy/astropy": 190.6,
    "pydata/xarray": 57.2,
    "pytest-dev/pytest": 43.2,
    "pylint-dev/pylint": 42.4,
    "psf/requests": 13.6,
    "mwaskom/seaborn": 54.6,
    "pallets/flask": 12.2,
}

NODE_LOCATE = r"""
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const zc = await import(pathToFileURL(process.argv[1]).href);
const {
  dispatchCockpitCommandAsync,
  openCbmGraphHandle,
  closeAllCbmHandles,
  checkLocalModelsStatus,
} = zc;

const req = JSON.parse(readFileSync(0, 'utf8'));
const { repoDir, instances, indexTimeoutMs = 300000, mode = 'auto' } = req;

let handle = null;
let coldIndexMs = 0;
let cbmError = null;
const tCold = performance.now();
try {
  handle = openCbmGraphHandle(repoDir, { timeoutMs: Number(indexTimeoutMs) });
} catch (err) {
  cbmError = String(err && err.stack ? err.stack : err);
}
coldIndexMs = performance.now() - tCold;

let totalProdFiles = 0;
if (handle) {
  try {
    const row = handle.db.prepare(
      "SELECT COUNT(DISTINCT file_path) AS n FROM nodes WHERE project = ? AND label = 'File' AND file_path != ''"
    ).get(handle.project);
    totalProdFiles = Number(row && row.n ? row.n : 0);
  } catch (err) {
    cbmError = String(err && err.message ? err.message : err);
  }
}

const out = [];
for (const inst of instances) {
  const t0 = performance.now();
  try {
    const argv = ['locate', '--compact', '--k', '10', '--budget', '4000'];
    if (mode === 'zero-model') argv.push('--zero-model');
    else if (mode === 'no-rerank') argv.push('--no-rerank');
    argv.push('--', String(inst.query || ''));
    const loc = await dispatchCockpitCommandAsync(argv, repoDir);
    const locateMs = performance.now() - t0;
    let files = [];
    let status = null;
    let emptyReason = null;
    let reranked = false;
    let semanticModel = null;
    let rerankModel = null;
    let total = null;
    let parseError = null;
    if (loc && loc.stdout) {
      try {
        const body = JSON.parse(loc.stdout);
        status = body.status ?? null;
        emptyReason = body.emptyReason ?? null;
        reranked = Boolean(body.reranked);
        semanticModel = body.semanticModel || null;
        rerankModel = body.rerankModel || null;
        total = body.total ?? null;
        files = (body.results || [])
          .map((r) => String(r.file || '').replace(/\\/g, '/'))
          .filter(Boolean)
          .slice(0, 10);
      } catch (err) {
        parseError = String(err && err.message ? err.message : err);
      }
    }
    out.push({
      instance_id: inst.instance_id,
      ok: Boolean(loc && loc.exitCode === 0 && !parseError),
      exit_code: loc ? loc.exitCode : null,
      status,
      empty_reason: emptyReason,
      reranked,
      semantic_model: semanticModel,
      rerank_model: rerankModel,
      total,
      locate_ms: Number(locateMs.toFixed(2)),
      files,
      parse_error: parseError,
      stderr: loc && loc.stderr ? String(loc.stderr).slice(0, 2000) : null,
    });
  } catch (err) {
    out.push({
      instance_id: inst.instance_id,
      ok: false,
      exit_code: null,
      status: null,
      empty_reason: null,
      reranked: false,
      semantic_model: null,
      rerank_model: null,
      total: null,
      locate_ms: Number((performance.now() - t0).toFixed(2)),
      files: [],
      parse_error: null,
      error: String(err && err.stack ? err.stack : err),
    });
  }
}

const modelsReady = mode === 'zero-model' ? false : Boolean(checkLocalModelsStatus?.()?.ready);
try { closeAllCbmHandles(); } catch {}
console.log(JSON.stringify({
  cbm_available: Boolean(handle),
  local_models_ready: modelsReady,
  cold_index_ms: Number(coldIndexMs.toFixed(2)),
  cbm_error: cbmError,
  total_prod_files: totalProdFiles,
  results: out,
}));
"""


# ---------------------------------------------------------------------------
# Generic helpers
# ---------------------------------------------------------------------------


def iter_jsonl(path: Path):
    with path.open("r", encoding="utf8", errors="replace") as fh:
        for lineno, line in enumerate(fh, 1):
            line = line.strip()
            if not line:
                continue
            try:
                yield json.loads(line)
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"{path}:{lineno}: invalid JSON ({exc})") from exc


def dir_size(path: Path):
    total = 0
    count = 0
    if not path.exists():
        return total, count
    for root, _dirs, names in os.walk(path):
        for name in names:
            try:
                total += (Path(root) / name).stat().st_size
                count += 1
            except OSError:
                continue
    return total, count


def median_or_none(values):
    values = list(values)
    return round(median(values), 2) if values else None


def mean_or_none(values):
    values = list(values)
    return round(sum(values) / len(values), 2) if values else None


def dedupe(items):
    seen = set()
    out = []
    for item in items:
        if item and item not in seen:
            seen.add(item)
            out.append(item)
    return out


def is_ascii_path(path) -> bool:
    return all(ord(ch) < 128 for ch in str(path))


def cbm_escape_risks(path):
    """CBM unescapes the JSON repo_path once more; `\\r`/`\\n`/`\\t` can truncate it."""
    # JSON escapes are case-sensitive: `\Temp` is safe, `\repos` is not.
    text = str(path)
    return [seq for seq in ("\\r", "\\n", "\\t") if seq in text]


# ---------------------------------------------------------------------------
# Dataset rows, queries, gold patches
# ---------------------------------------------------------------------------


def build_query(row: dict) -> str:
    """Multi-SWE python rows carry problem_statement; other language files do not."""
    query = str(row.get("problem_statement") or "").strip()
    if query:
        return query
    parts = []
    for key in ("title", "body"):
        value = str(row.get(key) or "").strip()
        if value:
            parts.append(value)
    return "\n\n".join(parts).strip()


def row_meta(row: dict, lang: str, source_file: str):
    org = str(row.get("org") or "").strip()
    repo = str(row.get("repo") or "").strip()
    if not repo:
        return None
    slug = repo if "/" in repo else (f"{org}/{repo}" if org else repo)
    instance_id = str(row.get("instance_id") or "").strip()
    instance_id_source = "instance_id"
    if not instance_id:
        # kotlin/js rows carry no instance_id; the dataset convention elsewhere is
        # "<org>__<repo>-<number>", so derive it and record where it came from.
        number = row.get("number")
        if slug and number is not None:
            instance_id = f"{slug.replace('/', '__')}-{number}"
            instance_id_source = "derived:org__repo-number"
    commit = row.get("base_commit")
    commit_source = "base_commit"
    if not commit:
        base = row.get("base")
        if isinstance(base, dict):
            commit = base.get("sha")
            commit_source = "base.sha"
    commit = str(commit or "").strip()
    patch = str(row.get("fix_patch") or row.get("patch") or "")
    query = build_query(row)
    if not (instance_id and commit and patch and query):
        return None
    return {
        "lang": lang,
        "repo": slug,
        "instance_id": instance_id,
        "base_commit": commit,
        "commit_source": commit_source,
        "instance_id_source": instance_id_source,
        "source_file": source_file,
        "number": row.get("number"),
        "query_chars": len(query),
        "has_problem_statement": bool(str(row.get("problem_statement") or "").strip()),
    }


_DIFF_GIT_RE = re.compile(r"^diff --git (.+)$")


def _clean_diff_path(raw: str) -> str:
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == '"' and raw[-1] == '"':
        try:
            raw = ast.literal_eval(raw)
        except Exception:
            raw = raw[1:-1]
    if raw.startswith("a/") or raw.startswith("b/"):
        raw = raw[2:]
    return raw.replace("\\", "/").strip()


def _split_diff_git(rest: str):
    rest = rest.strip()
    if rest.startswith('"'):
        try:
            tokens = shlex.split(rest)
        except ValueError:
            tokens = []
        if len(tokens) >= 2:
            return tokens[0], tokens[1]
    marker = rest.find(" b/")
    if marker > 0:
        return rest[:marker], rest[marker + 1:]
    return None, None


def parse_gold_files(patch: str):
    """Return unique changed files plus parse provenance.

    `diff --git a/X b/X` is the primary source.  For a rename (a/old b/new)
    the base snapshot contains the old path, so that is the one a localizer
    could return; this is recorded as a rename.  A `+++ b/...` fallback covers
    patches whose diff headers were rewritten.
    """
    files = []
    source = "none"
    renames = 0
    for line in patch.splitlines():
        hit = _DIFF_GIT_RE.match(line.rstrip())
        if not hit:
            continue
        source = "diff --git"
        a_raw, b_raw = _split_diff_git(hit.group(1))
        if not a_raw or not b_raw:
            continue
        a = _clean_diff_path(a_raw)
        b = _clean_diff_path(b_raw)
        if a in ("/dev/null", "dev/null"):
            a = ""
        if b in ("/dev/null", "dev/null"):
            b = ""
        if a and b and a != b:
            renames += 1
        files.append(a or b)
    if not files:
        for line in patch.splitlines():
            if line.startswith("+++ "):
                path = _clean_diff_path(line[4:])
                if path and path not in ("/dev/null", "dev/null"):
                    files.append(path)
                    source = "+++"
    return {"files": dedupe(files), "source": source, "renames": renames}


TEST_DIRS = {"test", "tests", "__tests__", "testing", "testdata", "e2e", "spec", "specs"}


def is_test_file(path: str, lang: str) -> bool:
    norm = path.replace("\\", "/").strip().lower()
    parts = [part for part in norm.split("/") if part]
    raw_name = path.replace("\\", "/").rstrip("/").split("/")[-1]
    if any(part in TEST_DIRS for part in parts[:-1]):
        return True
    name = parts[-1] if parts else norm
    if name in {"conftest.py", "pytest.ini", "tox.ini"}:
        return True
    if re.match(r"^test_.*\.py$", name) or re.match(r".*_test\.py$", name):
        return True
    if name.endswith("_test.go"):
        return True
    if re.search(r"(?:Test|Tests|IT)\.java$", raw_name):
        return True
    if re.search(r"(?:^|[._-])(?:test|tests|spec)\.(?:ts|tsx|js|jsx|mjs|cjs)$", name):
        return True
    if name.endswith("_test.rs") or name == "tests.rs":
        return True
    if re.search(r"(?:Test|Tests|Spec)\.kt$", raw_name):
        return True
    if re.search(r"(?:^|_)(?:test|tests)\.(?:c|cc|cpp|cxx|h|hpp)$", name):
        return True
    if name.endswith(".snap"):
        return True
    return False


# ---------------------------------------------------------------------------
# Hugging Face download
# ---------------------------------------------------------------------------


def download_jsonl(filename: str, hf_cache: Path):
    hf_cache.mkdir(parents=True, exist_ok=True)
    local_path = hf_cache / filename
    if local_path.is_file() and local_path.stat().st_size > 0:
        # Warm-run fast path: never let a Hub metadata check stall a reproducible
        # rerun when the jsonl is already on disk.
        return local_path, 0.0
    os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "180")
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    last_err = None
    started = monotonic()
    for attempt in range(4):
        try:
            path = hf_hub_download(
                DATASET,
                filename,
                repo_type="dataset",
                local_dir=str(hf_cache),
            )
            return Path(path), round((monotonic() - started) * 1000, 1)
        except Exception as exc:  # network / SSL jitter is expected
            last_err = exc
            sleep(2 * (attempt + 1))
    raise RuntimeError(f"hf_hub_download failed for {filename}: {last_err}")


# ---------------------------------------------------------------------------
# GitHub snapshot checkout (same codeload route as run-locbench.py)
# ---------------------------------------------------------------------------


WINDOWS_INVALID = set('<>:"|?*')
WINDOWS_RESERVED = {
    "CON", "PRN", "AUX", "NUL",
    *{f"COM{i}" for i in range(1, 10)},
    *{f"LPT{i}" for i in range(1, 10)},
}
MAX_WINDOWS_PATH = 240


def ensure_repo_checkout(repos_dir: Path, repo: str, commit: str, stats: dict) -> Path:
    import time

    slug = repo.replace("/", "__")
    work_dir = repos_dir / f"{slug}--{commit[:12]}"
    marker = work_dir / ".multiswe.ready"
    if marker.is_file():
        stats.update({"cached": True, "download_ms": 0.0, "extract_ms": 0.0})
        return work_dir
    if work_dir.exists():
        shutil.rmtree(work_dir, ignore_errors=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    url = f"https://codeload.github.com/{repo}/tar.gz/{commit}"
    last_err = None
    data = None
    dl_started = monotonic()
    for attempt in range(3):
        try:
            resp = requests.get(
                url,
                timeout=180,
                headers={"User-Agent": "zc-multiswe/1.0"},
            )
            resp.raise_for_status()
            data = resp.content
            break
        except Exception as exc:
            last_err = exc
            time.sleep(2 * (attempt + 1))
    stats["download_ms"] = round((monotonic() - dl_started) * 1000, 1)
    if data is None:
        raise RuntimeError(f"download failed for {url}: {last_err}")

    skipped_counts = Counter()
    skipped_examples = []

    def skip(reason, rel="", detail=""):
        skipped_counts[reason] += 1
        if len(skipped_examples) < 20:
            skipped_examples.append({"path": rel, "reason": reason, "detail": str(detail)[:300]})

    files_written = 0
    bytes_written = 0
    extract_started = monotonic()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tf:
        members = tf.getmembers()
        prefix = None
        for member in members:
            first = member.name.split("/", 1)[0]
            if first and member.name.startswith(first + "/"):
                prefix = first + "/"
                break
        for member in members:
            if member.issym() or member.islnk():
                skip("symlink", member.name, "link member not extracted")
                continue
            name = member.name
            if prefix and name.startswith(prefix):
                rel = name[len(prefix):]
            elif "/" in name:
                rel = name.split("/", 1)[1]
            else:
                continue
            rel = rel.rstrip("/")
            if not rel:
                continue
            if "\\" in rel or any(ord(ch) < 32 for ch in rel):
                skip("invalid_char", rel, "backslash or control character")
                continue
            parts = [part for part in rel.split("/") if part not in ("", ".")]
            if not parts or any(part == ".." for part in parts):
                skip("unsafe_path", rel, "empty or parent traversal")
                continue
            bad_part = None
            for part in parts:
                if any(ch in WINDOWS_INVALID for ch in part):
                    bad_part = part
                    break
                if part.rstrip(" .") != part:
                    bad_part = part
                    break
                stem = part.split(".", 1)[0].upper()
                if stem in WINDOWS_RESERVED:
                    bad_part = part
                    break
            if bad_part is not None:
                skip("invalid_char", rel, f"Windows-invalid component: {bad_part!r}")
                continue
            dest = work_dir.joinpath(*parts)
            if len(str(dest)) > MAX_WINDOWS_PATH:
                skip("too_long", rel, f"absolute path length {len(str(dest))} > {MAX_WINDOWS_PATH}")
                continue
            try:
                if member.isdir():
                    dest.mkdir(parents=True, exist_ok=True)
                    continue
                if not member.isfile():
                    skip("unsupported_member", rel, "not a regular file")
                    continue
                dest.parent.mkdir(parents=True, exist_ok=True)
                src = tf.extractfile(member)
                if src is None:
                    skip("extractfile_none", rel)
                    continue
                payload = src.read()
                dest.write_bytes(payload)
                files_written += 1
                bytes_written += len(payload)
            except OSError as exc:
                skip("write_error", rel, exc)
    stats["extract_ms"] = round((monotonic() - extract_started) * 1000, 1)
    stats["files_extracted"] = files_written
    stats["bytes_extracted"] = bytes_written
    stats["skipped_counts"] = dict(skipped_counts)
    stats["skipped_examples"] = skipped_examples
    marker.write_text(commit + "\n", encoding="utf8")
    return work_dir


# ---------------------------------------------------------------------------
# Sampling
# ---------------------------------------------------------------------------


def choose_entry_combo(entries, per_lang: int, max_repos: int):
    best = None
    min_repos = 2 if per_lang >= 10 else 1
    for size in range(min_repos, max_repos + 1):
        for combo in itertools.combinations(entries, size):
            rows = sum(int(item.get("rows") or 0) for item in combo)
            if rows < per_lang:
                continue
            key = (sum(float(item["size_mb"]) for item in combo), size, tuple(item["file"] for item in combo))
            if best is None or key < best[0]:
                best = (key, list(combo))
    if best:
        return best[1]
    return sorted(entries, key=lambda item: item["size_mb"])[:max_repos]


def choose_python_repos(metas, per_lang: int, max_repos: int):
    counts = Counter(meta["repo"] for meta in metas)
    repos = sorted(counts)
    best = None
    min_repos = 2 if per_lang >= 10 else 1
    for size in range(min_repos, max_repos + 1):
        for combo in itertools.combinations(repos, size):
            total = sum(counts[repo] for repo in combo)
            if total < per_lang:
                continue
            weight = sum(PYTHON_REPO_HINT_MB.get(repo, 100.0) for repo in combo)
            key = (weight, size, total, tuple(combo))
            if best is None or key < best[0]:
                best = (key, list(combo))
    if best:
        return best[1]
    return [repo for repo, _ in counts.most_common(max_repos)]


def stratified_pick(rows, per_lang: int, rng: random.Random):
    by_repo = defaultdict(list)
    for row in rows:
        by_repo[row["repo"]].append(row)
    repos = sorted(by_repo)
    for repo in repos:
        rng.shuffle(by_repo[repo])
    picked = {repo: [] for repo in repos}
    remaining = min(per_lang, len(rows))
    while remaining > 0:
        progressed = False
        for repo in repos:
            if remaining == 0:
                break
            pool = by_repo[repo]
            if len(picked[repo]) < len(pool):
                picked[repo].append(pool[len(picked[repo])])
                remaining -= 1
                progressed = True
        if not progressed:
            break
    selected = [row for repo in repos for row in picked[repo]]
    return selected, {repo: len(picked[repo]) for repo in repos}


def plan_language(lang: str, args, rng: random.Random, log):
    entries = [dict(item) for item in CATALOG[lang] if item["size_mb"] <= args.max_jsonl_mb]
    if not entries:
        raise RuntimeError(f"{lang}: every catalog file exceeds --max-jsonl-mb={args.max_jsonl_mb}")

    if len(entries) == 1 and entries[0]["repo"] is None:
        entry = entries[0]
        path, download_ms = download_jsonl(entry["file"], args.hf_cache)
        log(f"[{lang}] scanned metadata from {entry['file']} (download {download_ms} ms)")
        metas = []
        for row in iter_jsonl(path):
            meta = row_meta(row, lang, entry["file"])
            if meta:
                metas.append(meta)
        if not metas:
            raise RuntimeError(f"{lang}: no eligible rows in {entry['file']}")
        repos = choose_python_repos(metas, args.per_lang, args.max_repos_per_lang)
        rows = [meta for meta in metas if meta["repo"] in repos]
        selected, per_repo = stratified_pick(rows, args.per_lang, rng)
        return {
            "samples": selected,
            "source_entries": [entry],
            "source_downloads": [{"file": entry["file"], "download_ms": download_ms}],
            "repos": [
                {
                    "repo": repo,
                    "file": entry["file"],
                    "size_mb": entry["size_mb"],
                    "eligible_rows": sum(1 for meta in metas if meta["repo"] == repo),
                    "sampled": per_repo.get(repo, 0),
                }
                for repo in repos
            ],
        }

    selected_entries = choose_entry_combo(entries, args.per_lang, args.max_repos_per_lang)
    scanned = {}
    downloads = []
    while True:
        for entry in selected_entries:
            if entry["file"] in scanned:
                continue
            path, download_ms = download_jsonl(entry["file"], args.hf_cache)
            rows = []
            for row in iter_jsonl(path):
                meta = row_meta(row, lang, entry["file"])
                if meta:
                    rows.append(meta)
            scanned[entry["file"]] = rows
            downloads.append({"file": entry["file"], "download_ms": download_ms})
            log(f"[{lang}] scanned {entry['file']} ({len(rows)} eligible rows)")
        rows = [meta for entry in selected_entries for meta in scanned[entry["file"]]]
        if len(rows) >= args.per_lang or len(selected_entries) >= args.max_repos_per_lang:
            break
        remaining = [entry for entry in entries if entry not in selected_entries]
        if not remaining:
            break
        next_entry = sorted(remaining, key=lambda item: item["size_mb"])[0]
        selected_entries.append(next_entry)
        log(f"[{lang}] adding {next_entry['file']} to reach --per-lang={args.per_lang}")

    selected, per_repo = stratified_pick(rows, args.per_lang, rng)
    return {
        "samples": selected,
        "source_entries": selected_entries,
        "source_downloads": downloads,
        "repos": [
            {
                "repo": entry["repo"],
                "file": entry["file"],
                "size_mb": entry["size_mb"],
                "eligible_rows": len(scanned[entry["file"]]),
                "sampled": per_repo.get(entry["repo"], 0),
            }
            for entry in selected_entries
        ],
    }


# ---------------------------------------------------------------------------
# Locate execution
# ---------------------------------------------------------------------------


def run_locate_group(args, work_dir: Path, payload_instances):
    runtime_dir = Path(tempfile.mkdtemp(prefix="zc-mswe-rt-"))
    env = dict(os.environ)
    env.pop("CBM_CACHE_DIR", None)
    env.update(
        {
            "COCKPIT_CBM_BIN": str(args.cbm.resolve()),
            "COCKPIT_CBM_CACHE_DIR": str(args.index_cache.resolve()),
            "CBM_RUNTIME_DIR": str(runtime_dir),
            "CBM_WORKERS": str(args.cbm_workers),
            "NO_COLOR": "1",
        }
    )
    if args.mode == "zero-model":
        env["COCKPIT_LOCAL_MODELS"] = "0"
    payload = {
        "repoDir": str(work_dir),
        "mode": args.mode,
        "instances": payload_instances,
        "indexTimeoutMs": max(1, args.index_timeout_s) * 1000,
    }
    started = monotonic()
    try:
        proc = sp.run(
            ["node", "--input-type=module", "-e", NODE_LOCATE, str(args.cockpit.resolve() / "src/index.mjs")],
            input=json.dumps(payload, ensure_ascii=True),
            encoding="utf8",
            capture_output=True,
            timeout=args.timeout_s,
            env=env,
        )
    except sp.TimeoutExpired as exc:
        raise RuntimeError(f"node locate timed out after {args.timeout_s}s") from exc
    finally:
        if not args.keep_runtime:
            shutil.rmtree(runtime_dir, ignore_errors=True)
    wall_ms = round((monotonic() - started) * 1000, 1)
    if proc.returncode != 0:
        raise RuntimeError(
            f"node exited {proc.returncode}: {(proc.stderr or proc.stdout or '')[-2000:]}"
        )
    text = (proc.stdout or "").strip()
    parsed = None
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        for line in reversed(text.splitlines()):
            try:
                parsed = json.loads(line)
                break
            except json.JSONDecodeError:
                continue
    if parsed is None:
        raise RuntimeError(f"node produced no JSON; stdout tail: {text[-1000:]!r}")
    parsed["node_wall_ms"] = wall_ms
    return parsed


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------


def metric_block(records, ks):
    n = len(records)
    out = {"n": n}
    if n == 0:
        return out
    for k in ks:
        all_hit = 0
        any_hit = 0
        recall_sum = 0.0
        for record in records:
            gold = set(record["gold"])
            preds = set(record["pred"][:k])
            hits = len(gold & preds)
            if gold and gold <= preds:
                all_hit += 1
            if gold and hits:
                any_hit += 1
            recall_sum += hits / len(gold) if gold else 0.0
        out[f"Acc@{k}"] = round(all_hit / n, 4)
        out[f"AnyAcc@{k}"] = round(any_hit / n, 4)
        out[f"Recall@{k}"] = round(recall_sum / n, 4)
    return out


def records_for_metrics(cases):
    records = []
    for case in cases:
        if case["ok"] and case["gold_no_tests_existing"]:
            records.append({"pred": case["top10"], "gold": case["gold_no_tests_existing"]})
    return records


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--cockpit", type=Path, required=True, help="ZoomCockpit repository root")
    parser.add_argument("--cbm", type=Path, required=True, help="codebase-memory-mcp binary")
    parser.add_argument(
        "--repos-dir",
        type=Path,
        required=True,
        help="ASCII snapshot root; avoid segments starting with r/n/t (CBM JSON double-unescape)",
    )
    parser.add_argument("--index-cache", type=Path, required=True, help="COCKPIT_CBM_CACHE_DIR (keep on a fast local disk)")
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--langs", default="python,ts,go,java")
    parser.add_argument("--per-lang", type=int, default=25)
    parser.add_argument("--seed", type=int, default=13)
    parser.add_argument("--max-repos-per-lang", type=int, default=3)
    parser.add_argument("--max-jsonl-mb", type=float, default=80.0)
    parser.add_argument("--max-query-chars", type=int, default=8000)
    parser.add_argument("--ks", default="1,3,5,10")
    parser.add_argument("--cbm-workers", type=int, default=4)
    parser.add_argument("--index-timeout-s", type=int, default=300)
    parser.add_argument("--timeout-s", type=int, default=900)
    parser.add_argument("--keep-runtime", action="store_true", help="keep CBM runtime dirs (debug)")
    parser.add_argument("--plan-only", action="store_true", help="write sample.jsonl/plan.json and exit before checkouts")
    parser.add_argument("--hf-cache", type=Path, default=None)
    parser.add_argument(
        "--mode",
        choices=("auto", "full", "no-rerank", "zero-model"),
        default="auto",
        help="Execution mode: full (require ONNX dual models), auto, no-rerank, or zero-model",
    )
    parser.add_argument("--require-models", action="store_true", help="Fail fast if local ONNX dual models are not ready")
    args = parser.parse_args(argv)
    args.langs = [lang.strip().lower() for lang in args.langs.split(",") if lang.strip()]
    unknown = [lang for lang in args.langs if lang not in CATALOG]
    if unknown:
        parser.error(f"unsupported --langs entries: {unknown}; choose from {sorted(CATALOG)}")
    if args.per_lang <= 0:
        parser.error("--per-lang must be positive")
    args.ks = sorted({int(item) for item in args.ks.split(",") if item.strip()})
    if not args.ks or max(args.ks) > 10:
        parser.error("--ks must be a comma list within 1..10")
    if args.hf_cache is None:
        args.hf_cache = args.repos_dir.parent / "hf-cache"
    for name in ("index_cache", "repos_dir"):
        path = getattr(args, name)
        if not is_ascii_path(path):
            parser.error(
                f"--{name.replace('_', '-')} must be an ASCII path: codebase-memory-mcp "
                f"fails with exit 1 and empty indexes on non-ASCII CBM paths (got {path!r})"
            )
        risks = cbm_escape_risks(path)
        if risks:
            parser.error(
                f"--{name.replace('_', '-')} contains {risks}; codebase-memory-mcp may "
                f"unescape the JSON repo_path twice and truncate the path. Rename the "
                f"segment so it does not start with r/n/t (for example _snap instead of repos)."
            )
    return args


def main(argv=None):
    args = parse_args(argv)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    args.repos_dir.mkdir(parents=True, exist_ok=True)
    args.index_cache.mkdir(parents=True, exist_ok=True)
    args.hf_cache.mkdir(parents=True, exist_ok=True)
    if not is_ascii_path(tempfile.gettempdir()):
        raise SystemExit(
            "CBM_RUNTIME_DIR must live under an ASCII temp directory; "
            f"tempfile.gettempdir()={tempfile.gettempdir()!r}"
        )
    if cbm_escape_risks(tempfile.gettempdir()):
        raise SystemExit(
            "CBM_RUNTIME_DIR temp path contains a JSON escape sequence (\\r, \\n or \\t); "
            f"tempfile.gettempdir()={tempfile.gettempdir()!r}"
        )

    def log(message):
        print(message, flush=True)

    log(f"Multi-SWE-bench derived localization | mode={args.mode} langs={args.langs} per_lang={args.per_lang} seed={args.seed}")
    log(f"cockpit={args.cockpit}")
    log(f"repos={args.repos_dir} index_cache={args.index_cache} hf={args.hf_cache}")

    if not args.plan_only:
        pf_proc = sp.run(
            ["node", str(args.cockpit.resolve() / "bin" / "zoom-cockpit.mjs"), "setup", "--check", "--json"],
            capture_output=True,
            text=True,
            encoding="utf8",
            env={**os.environ, "COCKPIT_CBM_BIN": str(args.cbm.resolve())},
        )
        try:
            pf_json = json.loads(pf_proc.stdout or "{}")
        except json.JSONDecodeError:
            pf_json = {}
        smoke_ok = True if pf_json.get("smokeTest") is None else bool(pf_json["smokeTest"].get("ok"))
        models_ready = bool(pf_json.get("modelsReady")) and smoke_ok
        log(
            f"=== ZoomCockpit v3.0 Multi-SWE Preflight === mode={args.mode} | "
            f"cbm_installed={pf_json.get('installed')} | onnx_models_ready={models_ready} | smoke={pf_json.get('smokeTest')}"
        )
        if not args.cbm.is_file():
            raise SystemExit(f"FATAL: CBM binary not found at {args.cbm}. Run: node bin/zoom-cockpit.mjs setup")
        if (args.require_models or args.mode == "full") and not models_ready:
            raise SystemExit(
                f"FATAL: --mode {args.mode} / --require-models requested, but local ONNX dual models are NOT ready.\n"
                f"Fix: run `npm install && node bin/zoom-cockpit.mjs setup`."
            )

    rng = random.Random(args.seed)
    plans = {}
    samples = []
    for lang in args.langs:
        plan = plan_language(lang, args, rng, log)
        plans[lang] = plan
        samples.extend(plan["samples"])
        log(f"[{lang}] selected {len(plan['samples'])}/{args.per_lang} instances from "
            f"{len(plan['repos'])} repos: {[item['repo'] for item in plan['repos']]}")

    samples.sort(key=lambda row: (row["lang"], row["repo"], row["instance_id"]))
    with (args.output_dir / "sample.jsonl").open("w", encoding="utf8", newline="\n") as fh:
        for row in samples:
            fh.write(json.dumps({
                "lang": row["lang"],
                "repo": row["repo"],
                "instance_id": row["instance_id"],
                "base_commit": row["base_commit"],
                "source_file": row["source_file"],
                "number": row["number"],
            }, ensure_ascii=True) + "\n")

    if args.plan_only:
        plan_doc = {
            "benchmark": "Multi-SWE-bench derived localization",
            "per_lang": args.per_lang,
            "seed": args.seed,
            "selected_total": len(samples),
            "by_lang": {
                lang: {
                    "selected": len(plans[lang]["samples"]),
                    "shortfall": max(0, args.per_lang - len(plans[lang]["samples"])),
                    "repos": plans[lang]["repos"],
                    "instance_ids": [row["instance_id"] for row in plans[lang]["samples"]],
                }
                for lang in args.langs
            },
        }
        (args.output_dir / "plan.json").write_text(
            json.dumps(plan_doc, indent=2, ensure_ascii=False) + "\n",
            encoding="utf8",
        )
        print(json.dumps(plan_doc, indent=2, ensure_ascii=False), flush=True)
        return 0

    wanted = {row["instance_id"]: row for row in samples}
    full_rows = {}
    source_files = dedupe(entry["file"] for plan in plans.values() for entry in plan["source_entries"])
    log(f"fetching full rows for {len(wanted)} sampled instances from {len(source_files)} jsonl files")
    for filename in source_files:
        path = args.hf_cache / filename
        if not path.is_file():
            path, _ = download_jsonl(filename, args.hf_cache)
        lang_guess = filename.split("/")[0]
        for row in iter_jsonl(path):
            instance_id = str(row.get("instance_id") or "")
            if not instance_id:
                # kotlin/js rows have no instance_id; rebuild the derived id so the
                # second pass can find them by the same key the sampler used
                meta = row_meta(row, lang_guess, filename)
                instance_id = meta["instance_id"] if meta else ""
            if instance_id in wanted and instance_id not in full_rows:
                full_rows[instance_id] = row

    missing_rows = [row["instance_id"] for row in samples if row["instance_id"] not in full_rows]
    if missing_rows:
        log(f"WARNING: {len(missing_rows)} sampled rows not found in jsonl: {missing_rows[:5]}")

    for row in samples:
        row["_full_row"] = full_rows.get(row["instance_id"], {})
        row["gold_parse"] = parse_gold_files(str(full_rows.get(row["instance_id"], {}).get("fix_patch")
                                                or full_rows.get(row["instance_id"], {}).get("patch")
                                                or ""))

    groups = defaultdict(list)
    for row in samples:
        if row["instance_id"] in full_rows:
            groups[(row["lang"], row["repo"], row["base_commit"])].append(row)

    cases = []
    repo_runs = []
    failures = Counter()
    skip_totals = Counter()
    skip_examples = []
    locate_fail_examples = []
    checkout_fail_examples = []

    for (lang, repo, commit), rows in sorted(groups.items()):
        log(f"[{len(cases) + len(rows)}/{len(samples)}] {lang} {repo}@{commit[:8]} "
            f"({len(rows)} instance{'s' if len(rows) != 1 else ''})")
        stats = {"cached": False, "download_ms": 0.0, "extract_ms": 0.0}
        repo_run = {
            "lang": lang,
            "repo": repo,
            "commit": commit,
            "instances": len(rows),
        }
        try:
            work_dir = ensure_repo_checkout(args.repos_dir, repo, commit, stats)
        except Exception as exc:
            failures["checkout_failed"] += len(rows)
            checkout_fail_examples.append({"repo": repo, "commit": commit, "error": str(exc)[:500]})
            repo_run.update({"checkout_ok": False, "error": str(exc)[:1000]})
            repo_runs.append(repo_run)
            for row in rows:
                cases.append(base_case(row, args, None, checkout_ok=False, error=f"checkout: {exc}"))
            continue

        checkout_bytes, checkout_files = dir_size(work_dir)
        repo_run.update({
            "checkout_ok": True,
            "checkout_cached": bool(stats.get("cached")),
            "download_ms": stats.get("download_ms", 0.0),
            "extract_ms": stats.get("extract_ms", 0.0),
            "files_extracted": stats.get("files_extracted", checkout_files),
            "bytes_extracted": stats.get("bytes_extracted", checkout_bytes),
            "checkout_mb": round(checkout_bytes / 1_000_000, 2),
            "skipped_counts": stats.get("skipped_counts", {}),
            "skipped_examples": stats.get("skipped_examples", []),
        })
        for reason, count in (stats.get("skipped_counts") or {}).items():
            skip_totals[reason] += count
        for example in stats.get("skipped_examples") or []:
            if len(skip_examples) < 20:
                skip_examples.append({"repo": repo, "commit": commit, **example})

        payload_instances = []
        for row in rows:
            query = build_query(full_rows[row["instance_id"]])
            original_chars = len(query)
            truncated = original_chars > args.max_query_chars
            payload_instances.append({
                "instance_id": row["instance_id"],
                "query": query[: args.max_query_chars],
                "query_chars": original_chars,
                "truncated": truncated,
            })
        try:
            result = run_locate_group(args, work_dir, payload_instances)
            repo_run.update({
                "cbm_available": bool(result.get("cbm_available")),
                "cbm_error": result.get("cbm_error"),
                "cold_index_ms": result.get("cold_index_ms"),
                "total_prod_files": result.get("total_prod_files"),
                "node_wall_ms": result.get("node_wall_ms"),
                "locate_ok": sum(1 for item in result.get("results", []) if item.get("ok")),
                "locate_fail": sum(1 for item in result.get("results", []) if not item.get("ok")),
            })
        except Exception as exc:
            failures["locate_group_failed"] += len(rows)
            result = {"results": [], "cbm_available": False, "cold_index_ms": None}
            repo_run.update({"locate_group_error": str(exc)[:1000], "cbm_available": False})
            for row in rows:
                if len(locate_fail_examples) < 10:
                    locate_fail_examples.append({"repo": repo, "commit": commit, "error": str(exc)[:500]})
        repo_runs.append(repo_run)

        by_id = {item.get("instance_id"): item for item in result.get("results", [])}
        for row in rows:
            case = base_case(row, args, work_dir, checkout_ok=True)
            case.update({
                "checkout_cached": bool(stats.get("cached")),
                "group_download_ms": stats.get("download_ms", 0.0),
                "group_extract_ms": stats.get("extract_ms", 0.0),
                "cold_index_ms": result.get("cold_index_ms"),
                "cbm_available": bool(result.get("cbm_available")),
                "local_models_ready": bool(result.get("local_models_ready")),
                "group_instances": len(rows),
            })
            found = by_id.get(row["instance_id"])
            if found is None:
                case.update({"ok": False, "error": "missing locate result", "top10": []})
                failures["locate_failed"] += 1
            else:
                case.update({
                    "ok": bool(found.get("ok")),
                    "exit_code": found.get("exit_code"),
                    "status": found.get("status"),
                    "empty_reason": found.get("empty_reason"),
                    "reranked": bool(found.get("reranked")),
                    "semantic_model": found.get("semantic_model"),
                    "rerank_model": found.get("rerank_model"),
                    "locate_total": found.get("total"),
                    "locate_ms": found.get("locate_ms"),
                    "top10": found.get("files", [])[:10],
                    "error": found.get("error") or found.get("parse_error"),
                    "stderr": found.get("stderr"),
                })
                if not case["ok"]:
                    failures["locate_failed"] += 1
                    if len(locate_fail_examples) < 10:
                        locate_fail_examples.append({
                            "repo": repo,
                            "instance_id": row["instance_id"],
                            "error": str(case.get("error") or case.get("status"))[:500],
                        })
            if len(case["gold_no_tests_raw"]) == 0:
                failures["gold_empty_after_test_exclusion"] += 1
            if case["gold_no_tests_raw"] and not case["gold_no_tests_existing"]:
                failures["gold_all_missing_in_checkout"] += 1
            failures["gold_files_missing_in_checkout"] += len(case["gold_missing_no_tests"])
            if case.get("query_truncated"):
                failures["query_truncated"] += 1
            cases.append(case)

    for row in samples:
        if row["instance_id"] not in full_rows:
            failures["jsonl_row_missing"] += 1

    with (args.output_dir / "cases.jsonl").open("w", encoding="utf8", newline="\n") as fh:
        for case in cases:
            fh.write(json.dumps(case, ensure_ascii=True) + "\n")
    with (args.output_dir / "gold_files.jsonl").open("w", encoding="utf8", newline="\n") as fh:
        for case in cases:
            fh.write(json.dumps({
                "lang": case["lang"],
                "repo": case["repo"],
                "instance_id": case["instance_id"],
                "gold_raw": case["gold_raw"],
                "gold_no_tests_existing": case["gold_no_tests_existing"],
                "gold_with_tests_existing": case["gold_with_tests_existing"],
            }, ensure_ascii=True) + "\n")
    with (args.output_dir / "repo_runs.jsonl").open("w", encoding="utf8", newline="\n") as fh:
        for run in repo_runs:
            fh.write(json.dumps(run, ensure_ascii=True) + "\n")

    by_lang_cases = defaultdict(list)
    for case in cases:
        by_lang_cases[case["lang"]].append(case)
    by_lang_runs = defaultdict(list)
    for run in repo_runs:
        by_lang_runs[run["lang"]].append(run)

    metrics_by_lang = {}
    for lang in args.langs:
        lang_cases = by_lang_cases.get(lang, [])
        metrics_by_lang[lang] = {
            "requested": args.per_lang,
            "selected": len(plans[lang]["samples"]),
            "cases": len(lang_cases),
            "scored": sum(1 for case in lang_cases if case["ok"] and case["gold_no_tests_existing"]),
            "metrics": metric_block(records_for_metrics(lang_cases), args.ks),
        }

    all_records = records_for_metrics(cases)
    metric_all = metric_block(all_records, args.ks)

    timing = {
        "instances": len(cases),
        "snapshots": len(repo_runs),
        "cached_checkouts": sum(1 for run in repo_runs if run.get("checkout_cached")),
        "totals_ms": {
            "download": round(sum(run.get("download_ms", 0) for run in repo_runs), 1),
            "extract": round(sum(run.get("extract_ms", 0) for run in repo_runs), 1),
            "cold_index": round(sum(run.get("cold_index_ms") or 0 for run in repo_runs), 1),
            "locate": round(sum(case.get("locate_ms") or 0 for case in cases), 1),
            "node_wall": round(sum(run.get("node_wall_ms") or 0 for run in repo_runs), 1),
        },
        "per_instance_ms": {},
        "per_snapshot_median_ms": {
            "download": median_or_none(run.get("download_ms", 0) for run in repo_runs),
            "extract": median_or_none(run.get("extract_ms", 0) for run in repo_runs),
            "cold_index": median_or_none(run.get("cold_index_ms") or 0 for run in repo_runs),
            "node_wall": median_or_none(run.get("node_wall_ms") or 0 for run in repo_runs),
            "locate": median_or_none(case.get("locate_ms") or 0 for case in cases),
        },
        "per_lang": {
            lang: {
                "median_locate_ms": median_or_none(case.get("locate_ms") or 0 for case in by_lang_cases.get(lang, [])),
                "mean_locate_ms": mean_or_none(case.get("locate_ms") or 0 for case in by_lang_cases.get(lang, [])),
                "median_cold_index_ms": median_or_none(run.get("cold_index_ms") or 0 for run in by_lang_runs.get(lang, [])),
                "median_checkout_ms": median_or_none(
                    (run.get("download_ms", 0) or 0) + (run.get("extract_ms", 0) or 0)
                    for run in by_lang_runs.get(lang, [])
                ),
            }
            for lang in args.langs
        },
    }
    if cases:
        timing["per_instance_ms"] = {
            key: round(value / len(cases), 1)
            for key, value in timing["totals_ms"].items()
        }

    hf_bytes, hf_files = dir_size(args.hf_cache)
    repos_bytes, repos_files = dir_size(args.repos_dir)
    index_bytes, index_files = dir_size(args.index_cache)
    disk = {
        "hf_cache_mb": round(hf_bytes / 1_000_000, 2),
        "hf_cache_files": hf_files,
        "repos_dir_mb": round(repos_bytes / 1_000_000, 2),
        "repos_dir_files": repos_files,
        "index_cache_mb": round(index_bytes / 1_000_000, 2),
        "index_cache_files": index_files,
    }
    if cases:
        disk["projected_100_cases_mb"] = {
            "repos": round(repos_bytes / len(cases) * 100 / 1_000_000, 1),
            "index": round(index_bytes / len(cases) * 100 / 1_000_000, 1),
            "hf": round(hf_bytes / 1_000_000, 1),
        }

    gold_examples = []
    for row in samples[:8]:
        parsed = row["gold_parse"]
        gold_examples.append({
            "lang": row["lang"],
            "repo": row["repo"],
            "instance_id": row["instance_id"],
            "source": parsed["source"],
            "renames": parsed["renames"],
            "files": parsed["files"][:8],
        })

    summary = {
        "benchmark": {
            "name": "Multi-SWE-bench",
            "dataset": DATASET,
            "metric": "derived file-level localization (locate top-k)",
            "note": BENCHMARK_NOTE,
        },
        "config": {
            "langs": args.langs,
            "per_lang": args.per_lang,
            "seed": args.seed,
            "max_repos_per_lang": args.max_repos_per_lang,
            "max_jsonl_mb": args.max_jsonl_mb,
            "max_query_chars": args.max_query_chars,
            "ks": args.ks,
            "cockpit": str(args.cockpit),
            "cbm": str(args.cbm),
            "repos_dir": str(args.repos_dir),
            "index_cache": str(args.index_cache),
            "hf_cache": str(args.hf_cache),
            "output_dir": str(args.output_dir),
        },
        "sample": {
            "requested_total": args.per_lang * len(args.langs),
            "selected_total": len(samples),
            "cases_total": len(cases),
            "by_lang": {
                lang: {
                    "requested": args.per_lang,
                    "selected": len(plans[lang]["samples"]),
                    "shortfall": max(0, args.per_lang - len(plans[lang]["samples"])),
                    "repos": plans[lang]["repos"],
                }
                for lang in args.langs
            },
            "source_downloads": [item for plan in plans.values() for item in plan["source_downloads"]],
        },
        "gold_parse": {
            "instances_with_diff_git": sum(1 for row in samples if row["gold_parse"]["source"] == "diff --git"),
            "instances_with_fallback_plusplus": sum(1 for row in samples if row["gold_parse"]["source"] == "+++"),
            "instances_without_gold": sum(1 for row in samples if not row["gold_parse"]["files"]),
            "renames": sum(row["gold_parse"]["renames"] for row in samples),
            "examples": gold_examples,
        },
        "coverage": {
            "mode": args.mode,
            "selected": len(samples),
            "cases": len(cases),
            "checkouts_ok": sum(1 for run in repo_runs if run.get("checkout_ok")),
            "locate_ok": sum(1 for case in cases if case["ok"]),
            "scored": len(all_records),
            "cbm_ready_snapshots": sum(1 for run in repo_runs if run.get("cbm_available")),
            "local_models_ready_cases": sum(1 for case in cases if case.get("local_models_ready")),
            "semantic_recall_cases": sum(1 for case in cases if case.get("semantic_model")),
            "reranked_cases": sum(1 for case in cases if case.get("reranked")),
            "empty_reasons": dict(Counter(case.get("empty_reason") or "unknown" for case in cases if not case["ok"])),
        },
        "timing": timing,
        "disk": disk,
        "metrics": {
            "overall": metric_all,
            "by_lang": metrics_by_lang,
        },
        "failures": {
            "checkout_failed": failures.get("checkout_failed", 0),
            "locate_group_failed": failures.get("locate_group_failed", 0),
            "locate_failed": failures.get("locate_failed", 0),
            "gold_empty_after_test_exclusion": failures.get("gold_empty_after_test_exclusion", 0),
            "gold_all_missing_in_checkout": failures.get("gold_all_missing_in_checkout", 0),
            "gold_files_missing_in_checkout": failures.get("gold_files_missing_in_checkout", 0),
            "jsonl_row_missing": failures.get("jsonl_row_missing", 0),
            "query_truncated": failures.get("query_truncated", 0),
            "windows_path_skips": dict(skip_totals),
            "checkout_examples": checkout_fail_examples[:10],
            "locate_examples": locate_fail_examples[:10],
            "skipped_path_examples": skip_examples[:20],
        },
        "repos": repo_runs,
    }
    (args.output_dir / "summary.json").write_text(
        json.dumps(summary, indent=2, ensure_ascii=False) + "\n",
        encoding="utf8",
    )
    print(json.dumps(summary, indent=2, ensure_ascii=False), flush=True)
    return 0


def base_case(row, args, work_dir, checkout_ok: bool, error=None):
    full_row = row.get("_full_row") or {}
    patch = str(full_row.get("fix_patch") or full_row.get("patch") or "")
    gold_raw = row["gold_parse"]["files"]
    gold_no_tests = [path for path in gold_raw if not is_test_file(path, row["lang"])]
    if work_dir is not None and checkout_ok:
        gold_with_tests_existing = existing_paths(work_dir, gold_raw)
        gold_no_tests_existing = existing_paths(work_dir, gold_no_tests)
    else:
        gold_with_tests_existing = []
        gold_no_tests_existing = []
    gold_missing = [path for path in gold_no_tests if path not in set(gold_no_tests_existing)]
    query = build_query(full_row)
    case = {
        "lang": row["lang"],
        "repo": row["repo"],
        "instance_id": row["instance_id"],
        "base_commit": row["base_commit"],
        "commit_source": row["commit_source"],
        "source_file": row["source_file"],
        "checkout_ok": checkout_ok,
        "ok": False,
        "error": error,
        "top10": [],
        "locate_ms": None,
        "query_chars": len(query),
        "query_truncated": len(query) > args.max_query_chars,
        "patch_field": "fix_patch" if full_row.get("fix_patch") else ("patch" if full_row.get("patch") else None),
        "patch_chars": len(patch),
        "gold_source": row["gold_parse"]["source"],
        "gold_renames": row["gold_parse"]["renames"],
        "gold_raw": gold_raw,
        "gold_no_tests_raw": gold_no_tests,
        "gold_no_tests_existing": gold_no_tests_existing,
        "gold_with_tests_existing": gold_with_tests_existing,
        "gold_missing_no_tests": gold_missing,
    }
    return case


def existing_paths(work_dir: Path, paths):
    out = []
    for path in paths:
        rel = path.replace("\\", "/")
        if rel.startswith("./"):
            rel = rel[2:]
        parts = [part for part in rel.split("/") if part not in ("", ".")]
        if not parts or any(part == ".." for part in parts):
            continue
        try:
            if work_dir.joinpath(*parts).is_file():
                out.append("/".join(parts))
        except OSError:
            continue
    return dedupe(out)


if __name__ == "__main__":
    raise SystemExit(main())
