#!/usr/bin/env python3
"""Sync the approved registry on main and deploy only the public site to Pages."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

from benchmarks import CATALOG, COVERAGE, ENGINE, REPORT, ROOT

CARDS = ["assets/fuego-social.jpg", "assets/fuego-social.png"]
PUBLIC = CARDS + ["index.html", "styles.css", "app.js", "theme.js", "_headers", "data/catalog.json", "benchmarks/v1.json"]
PUBLIC += sorted("assets/" + p.name for p in (ROOT / "assets").iterdir()
                 if p.suffix in {".woff2", ".svg", ".webp"} or p.name.endswith("-LICENSE.txt"))


def command(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def run(*args, **kwargs):
    subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def current():
    return command("gh", "api", ENGINE + "/commits?sha=main&path=bench/results/v1.json&per_page=1",
                   "--jq", ".[0].sha")


def matches_live():
    for path in ("data/catalog.json", "benchmarks/v1.json", "index.html", "theme.js", "app.js", "styles.css", *CARDS):
        url = "https://enfuego.dev/" + ("" if path == "index.html" else path)
        content = subprocess.check_output(["curl", "-fsSL", "--max-time", "20", "--retry", "2", url])
        if content != (ROOT / path).read_bytes():
            return False
    return True


def deploy(head):
    with tempfile.TemporaryDirectory(prefix=".release-", dir=ROOT) as directory:
        for name in PUBLIC:
            path = Path(directory) / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(subprocess.check_output(["git", "show", head + ":" + name], cwd=ROOT))
        run("wrangler", "pages", "deploy", directory, "--project-name=enfuego", "--branch=main",
            "--commit-hash=" + head, "--commit-message=Publish verified Fuego site",
            env={**os.environ, "WRANGLER_SEND_METRICS": "false"})
    for _ in range(10):
        if matches_live():
            print("Verified production files against", head)
            return
        time.sleep(3)
    raise SystemExit("Pages deployment has not reached the live domain")


def release(force):
    if command("git", "branch", "--show-current") != "main" or command("git", "status", "--porcelain"):
        raise SystemExit("Expected clean main branch")
    if command("git", "rev-parse", "HEAD") != command("git", "ls-remote", "origin", "refs/heads/main").split()[0]:
        raise SystemExit("Local and remote main differ")
    revision = current()
    changed = json.loads(CATALOG.read_text()).get("engineReport") != revision
    if not force and not changed and matches_live():
        print("Production matches official report", revision)
        return
    run(sys.executable, "-B", "tools/benchmarks.py", "--pull", revision)
    run(sys.executable, "-B", "tools/benchmarks.py", "--check")
    run(sys.executable, "-B", "tools/test_benchmarks.py")
    for script in ("theme.js", "app.js"):
        run("node", "--check", script)
    if not shutil.which("wrangler"):
        raise SystemExit("Wrangler is required for publication")
    if current() != revision:
        raise SystemExit("Registry changed while validating")
    if changed:
        run("git", "add", str(REPORT), str(CATALOG), str(COVERAGE))
        run("git", "commit", "-m", "Hestia: sync official Fuego results " + revision[:10], "--", str(REPORT), str(CATALOG), str(COVERAGE))
        run("git", "push", "origin", "main")
    head = command("git", "rev-parse", "HEAD")
    if command("git", "status", "--porcelain") or head != command("git", "ls-remote", "origin", "refs/heads/main").split()[0]:
        raise SystemExit("Checkout changed or push not confirmed")
    deploy(head)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="Deploy even if the site matches")
    args = parser.parse_args()
    with (ROOT / ".git" / "fuego-release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release(args.force)
