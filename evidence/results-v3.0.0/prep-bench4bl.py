"""Prepare Bench4BL subjects (already downloaded .tar) as tasks.jsonl.

Each subject tar contains:
  bugs.txt / sources.txt / versions.txt / answers.txt  (metadata)
  bugrepo/bugs/<PREFIX>-<id>.xml                       (JIRA RSS export: title + description)
  gitrepo/                                             (full git clone of the project)

Gold is reconstructed exactly the way Bench4BL's authors did it:
  bug id -> fix commit (git log --grep "<PREFIX>-<id>") -> files changed by that commit
  base_commit = fix_commit^
Test files and release-notes files are excluded (same convention as our other runners).
"""
import argparse
import json
import re
import subprocess
from pathlib import Path

TEST_PAT = re.compile(r"(^|/)(tests?|__tests__|spec|specs)/|(^|/)(test_|test-)[^/]*$|[._-](test|spec)\.[a-z]+$|Test\.java$|Tests\.java$")
META_PAT = re.compile(r"(^|/)(changes\.xml|CHANGES?[^/]*|HISTORY[^/]*|RELEASE[-_]?NOTES[^/]*|NOTICE[^/]*|LICENSE[^/]*|README[^/]*)$", re.I)


def read_bug_ids(subject: Path) -> list[int]:
    t = (subject / "bugs.txt").read_text(encoding="utf8", errors="replace")
    m = re.search(r'"all"\s*:\s*\[([^\]]*)\]', t)
    return [int(x) for x in re.findall(r"\d+", m.group(1))] if m else []


def bug_prefixes(subject: Path) -> dict[int, str]:
    out = {}
    for f in (subject / "bugrepo" / "bugs").glob("*.xml"):
        stem = f.stem
        if "-" not in stem:
            continue
        prefix, _, num = stem.rpartition("-")
        if num.isdigit():
            out.setdefault(int(num), prefix)
    return out


def bug_text(subject: Path, prefix: str, bug_id: int) -> str:
    f = subject / "bugrepo" / "bugs" / f"{prefix}-{bug_id}.xml"
    if not f.is_file():
        return ""
    import xml.etree.ElementTree as ET
    try:
        root = ET.fromstring(f.read_text(encoding="utf8", errors="replace"))
    except Exception:  # noqa: BLE001
        return ""
    item = root.find(".//item")
    node = item if item is not None else root
    title = (node.findtext("title") or "").strip()
    desc = (node.findtext("description") or "").strip()
    comments = []
    for c in node.iter("comment"):
        if c.text and c.text.strip():
            comments.append(c.text.strip())
    body = " ".join([desc] + comments)
    body = re.sub(r"\s+", " ", body)
    return (title + "\n\n" + body)[:6000]


def git(repo: Path, *args: str) -> str:
    r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, encoding="utf8", errors="replace")
    return r.stdout.strip() if r.returncode == 0 else ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--subjects-root", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--only", default="", help="comma separated subject names")
    ap.add_argument("--limit-per-subject", type=int, default=0)
    args = ap.parse_args()

    wanted = {s.strip().upper() for s in args.only.split(",") if s.strip()}
    dirs = [d for d in sorted(args.subjects_root.iterdir()) if d.is_dir()]
    if wanted:
        dirs = [d for d in dirs if d.name.upper() in wanted]

    rows, stats = [], []
    for sub in dirs:
        gitrepo = sub / "gitrepo"
        if not (gitrepo / ".git").exists():
            stats.append((sub.name, 0, 0, "no gitrepo"))
            continue
        prefixes = bug_prefixes(sub)
        ids = read_bug_ids(sub)
        found = 0
        for bid in ids:
            prefix = prefixes.get(bid) or ""
            if not prefix:
                continue
            sha = git(gitrepo, "log", "--all", "--format=%H", "--grep", f"{prefix}-{bid}", "-1")
            if not sha:
                continue
            files = [f for f in git(gitrepo, "show", "--name-only", "--format=", sha).splitlines() if f.strip()]
            gold = sorted({f for f in files if not TEST_PAT.search(f) and not META_PAT.search(f)})
            if not gold:
                continue
            parent = git(gitrepo, "rev-parse", f"{sha}^")
            if not parent:
                continue
            rows.append({
                "instance_id": f"b4bl-{sub.name}-{bid}",
                "repo": f"bench4bl/{sub.name}",
                "base_commit": parent,
                "local_git": str(gitrepo),
                "problem_statement": bug_text(sub, prefix, bid) or f"{prefix}-{bid}",
                "gold_files": gold,
                "lang": "java",
                "subject": sub.name,
                "fix_commit": sha[:12],
            })
            found += 1
            if args.limit_per_subject and found >= args.limit_per_subject:
                break
        stats.append((sub.name, len(ids), found, f"{len(set(prefixes.values()))} prefixes"))

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("\n".join(json.dumps(r, ensure_ascii=True) for r in rows) + "\n", encoding="utf8", newline="\n")
    print(f"bench4bl: {len(rows)} tasks -> {args.out}")
    for name, ids, found, prefix in stats:
        print(f"  {name:<16} bugs={ids:<4} mapped={found:<4} prefix={prefix}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
