"""Prepare Bench4BL *legacy* subjects (AspectJ / JDT / PDE / SWT / ZXing) as tasks.jsonl.

Legacy layout (no bugs.txt / answers.txt):
  bugrepo/repository.xml   -> <bug id="..." fixdate="..."><buginformation><summary/><description/></buginformation>
                              <fixedFiles><file>org.aspectj/modules/weaver/src/.../X.java</file></fixedFiles></bug>
  gitrepo/                 -> project git clone

Gold = <fixedFiles><file> paths, resolved against the git tree (legacy paths carry a
       project prefix such as `org.aspectj/modules/`, which the tree does not have).
Base = last commit strictly before the bug's `fixdate` (documented in the results file).
"""
import argparse
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path


def git(repo: Path, *args: str) -> str:
    r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, encoding="utf8", errors="replace")
    return r.stdout.strip() if r.returncode == 0 else ""


def exists(repo: Path, commit: str, path: str) -> bool:
    r = subprocess.run(["git", "-C", str(repo), "cat-file", "-e", f"{commit}:{path}"], capture_output=True)
    return r.returncode == 0


def resolve(repo: Path, commit: str, path: str) -> str | None:
    path = path.lstrip("./")
    parts = path.split("/")
    for i in range(len(parts)):
        cand = "/".join(parts[i:])
        if cand and exists(repo, commit, cand):
            return cand
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--subjects-root", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--only", default="")
    args = ap.parse_args()

    wanted = {s.strip().upper() for s in args.only.split(",") if s.strip()}
    dirs = [d for d in sorted(args.subjects_root.iterdir()) if d.is_dir()]
    if wanted:
        dirs = [d for d in dirs if d.name.upper() in wanted]

    rows, stats = [], []
    for sub in dirs:
        xml = sub / "bugrepo" / "repository.xml"
        gitrepo = sub / "gitrepo"
        if not xml.is_file() or not (gitrepo / ".git").exists():
            stats.append((sub.name, 0, 0, "no repository.xml / gitrepo"))
            continue
        bugs = ET.parse(xml).getroot().findall(".//bug")
        found = 0
        head = git(gitrepo, "rev-parse", "HEAD")
        for b in bugs:
            bid = b.get("id")
            fixdate = (b.get("fixdate") or "").replace(" ", "T")
            if not bid or not fixdate:
                continue
            base = git(gitrepo, "rev-list", "-1", f"--before={fixdate}", head)
            if not base:
                continue
            gold, missing = [], 0
            for f in b.findall(".//fixedFiles/file"):
                raw = (f.text or "").strip()
                if not raw:
                    continue
                got = resolve(gitrepo, base, raw)
                if got:
                    gold.append(got)
                else:
                    missing += 1
            gold = sorted(set(gold))
            if not gold:
                continue
            summary = (b.findtext(".//summary") or "").strip().strip('"')
            desc = (b.findtext(".//description") or "").strip()
            rows.append({
                "instance_id": f"b4bl-legacy-{sub.name}-{bid}",
                "repo": f"bench4bl/{sub.name}",
                "base_commit": base,
                "local_git": str(gitrepo),
                "problem_statement": (summary + "\n\n" + desc)[:8000],
                "gold_files": gold,
                "lang": "java",
                "subject": sub.name,
                "legacy_unresolved": missing,
            })
            found += 1
        stats.append((sub.name, len(bugs), found, "legacy"))

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text("\n".join(json.dumps(r, ensure_ascii=True) for r in rows) + "\n", encoding="utf8", newline="\n")
    print(f"bench4bl-legacy: {len(rows)} tasks -> {args.out}")
    for name, bugs, found, note in stats:
        print(f"  {name:<12} bugs={bugs:<5} mapped={found:<5} {note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
