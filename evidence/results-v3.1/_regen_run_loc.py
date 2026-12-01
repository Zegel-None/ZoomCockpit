"""Regenerate run-loc.py (dataset-agnostic) from the repo's CURRENT run-swe-lite.py.

Run after every ZoomCockpit upgrade so the generic runner inherits whatever the
official SWE-bench runner gained (async worker, --mode, --require-models, ...).
"""
import pathlib
import sys

REPO = pathlib.Path(r"C:\AI\bench\repo")
H = pathlib.Path(r"C:\AI\bench\harness")

src = (REPO / "evidence" / "run-swe-lite.py").read_text(encoding="utf8")

repl = [
    # 1) data source: parquet -> tasks.jsonl
    (
        '    p.add_argument("--parquet", type=Path, default=LAB / "swe-lite-data" / "czlll-localization-gt.parquet")',
        '    p.add_argument("--tasks", type=Path, required=True, help="tasks.jsonl from prep-*.py")\n'
        '    p.add_argument("--dataset-name", default="custom-localization")',
    ),
    (
        "    rows = pq.read_table(args.parquet).to_pylist()",
        "    rows = []\n"
        "    for _line in args.tasks.read_text(encoding=\"utf8\").splitlines():\n"
        "        if _line.strip():\n"
        "            rows.append(json.loads(_line))",
    ),
    # 2) gold: edit_functions -> explicit gold_files
    (
        "                    gt = gt_from_edit_functions(src)",
        '                    gt = {"file": set(src.get("gold_files") or []), "module": set(), "function": set()}',
    ),
    # 3) drop the patch-derived crosscheck (no patch field in generic tasks)
    (
        '                        "gt": {**gt, "patch_file": gt_from_patch(src.get("patch", ""))["file"]},',
        '                        "gt": {k: sorted(v) for k, v in gt.items()},\n'
        '                        "lang": src.get("lang"),',
    ),
    (
        '            "gt": "czlll/SWE-bench_Lite edit_functions (LocAgent relabel, 274 instances)",',
        '            "gt": args.dataset_name,',
    ),
]

for old, new in repl:
    if old not in src:
        print(f"MISS: {old[:80]!r}", file=sys.stderr)
        raise SystemExit(1)
    src = src.replace(old, new, 1)

# remove the crosscheck block if present
needle = '        "crosscheck_patch_derived_gold": {"file": eval_level(scored, "files", "patch_file", (1, 3, 5))},\n'
if needle in src:
    src = src.replace(needle, "", 1)

header = (
    '"""Generic localization runner (auto-generated from evidence/run-swe-lite.py).\n\n'
    "Reads tasks.jsonl produced by prep-*.py; everything else — async worker, CBM indexing,\n"
    "--mode/--require-models, Acc@k/Recall/MRR scoring — is inherited from the official\n"
    "SWE-bench runner, so upgrades carry over.\n"
    '"""\n'
)
# replace the original module docstring
lines = src.splitlines(keepends=True)
if lines and lines[0].startswith('"""'):
    end = 1
    while end < len(lines) and '"""' not in lines[end]:
        end += 1
    src = header + "".join(lines[end + 1:])

out = H / "run-loc.py"
out.write_text(src, encoding="utf8", newline="\n")
print(f"wrote {out} ({len(src.splitlines())} lines)")
