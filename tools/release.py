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

import cloud
from benchmarks import CATALOG, COVERAGE, ENGINE, REPORT, ROOT, team_eligible

CARDS = ["assets/fuego-social.jpg", "assets/fuego-social.png"]
PUBLIC = CARDS + ["index.html", "styles.css", "proof.css", "proof.js", "recommendation.css", "recommendation.js", "app.js", "theme.js", "_headers", "data/catalog.json", "benchmarks/v1.json"]
PUBLIC += sorted("assets/" + p.name for p in (ROOT / "assets").iterdir()
                 if p.suffix in {".woff2", ".svg", ".webp"} or p.name.endswith("-LICENSE.txt"))


def command(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def run(*args, **kwargs):
    subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def current():
    def latest(path):
        return command("gh", "api", ENGINE + f"/commits?sha=main&path={path}&per_page=1",
                       "--jq", '.[0].sha // ""')
    return latest("bench/results/v1.json"), latest(cloud.REGISTRY)


def cloud_update(revision, existing):
    """Reject bad cloud evidence independently so approved Spark updates still ship."""
    if not revision:
        return None, None
    try:
        return cloud.compile_cloud(revision), None
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError, subprocess.CalledProcessError) as error:
        return existing, f"Cloud update rejected at {revision}: {error}"


def team_sizes(measurements):
    return {size: result for size, result in measurements.items()
            if team_eligible(result)}


def keep_sweep(source):
    """Keep the original evidence link and digest only if at least one size has Team coverage."""
    source["measurements"] = team_sizes(source["measurements"])
    return bool(source["measurements"])


def filter_catalog(data):
    data.pop("inProgress", None)
    ready = set()
    for section in ("benchmarks", "variants"):
        if section not in data:
            continue
        data[section] = {key: run for key, run in data[section].items() if run["status"] == "ready"}
        for key, run in data[section].items():
            ready.add(run.get("profile", key))
            shared = team_sizes(run.pop("shared", {}))
            if shared:
                run["shared"] = shared
            else:
                run["references"] = [ref for ref in run["references"]
                                     if not ref["url"].endswith("/concurrency_sweep.json")]
                run.get("hashes", {}).pop("shared", None)
                run.pop("sharedAt", None)
            scores = {size: score for size, score in run.pop("teamV2", {}).items() if size in shared}
            if scores:
                run["teamV2"] = scores

    launches, published, models = set(), set(), set()
    for tier in data["tiers"]:
        picks = []
        for pick in tier["picks"]:
            launches.add(pick["launch"])
            result = pick["result"]
            if isinstance(result, dict):
                pick["result"] = {link: key for link, key in result.items() if key in ready}
                if not pick["result"]:
                    continue
            elif result not in ready:
                continue
            picks.append(pick)
            published.add(pick["launch"])
            models.add(pick["model"])
        tier["picks"] = picks
    for key in launches - published:
        del data["install"][key]
    data["models"] = {key: model for key, model in data["models"].items() if key in models}


def public_content(path, content):
    """Only distribute evidence and installation instructions for released setups."""
    if path == "benchmarks/v1.json":
        data = json.loads(content)
        ready = {k for k, state in data.get("status", {}).items() if state == "ready"}
        for section in ("status", "speed", "quality"):
            data[section] = {k: v for k, v in data.get(section, {}).items() if k in ready}
        if "concurrency_sweep" in data:
            data["concurrency_sweep"] = {k: v for k, v in data["concurrency_sweep"].items()
                                         if k in ready and keep_sweep(v)}
        models = {run["model"] for run in data["speed"].values()}
        if "variants" in data:
            data["variants"] = {k: v for k, v in data["variants"].items() if v["status"] == "ready"}
            for variant in data["variants"].values():
                models.add(variant["speed"]["model"])
                if "concurrency_sweep" in variant and not keep_sweep(variant["concurrency_sweep"]):
                    del variant["concurrency_sweep"]
        data["references"] = {k: v for k, v in data.get("references", {}).items() if k in models or k in ready}
    elif path == "data/catalog.json":
        data = json.loads(content)
        filter_catalog(data)
    else:
        return content
    return (json.dumps(data, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode()


def matches_live():
    for path in ("data/catalog.json", "benchmarks/v1.json", "index.html", "theme.js", "app.js", "styles.css", "proof.css", "proof.js", "recommendation.css", "recommendation.js", *CARDS):
        url = "https://enfuego.dev/" + ("" if path == "index.html" else path)
        content = subprocess.check_output(["curl", "-fsSL", "--max-time", "20", "--retry", "2", url])
        if content != public_content(path, (ROOT / path).read_bytes()):
            return False
    return True


def deploy(head):
    with tempfile.TemporaryDirectory(prefix=".release-", dir=ROOT) as directory:
        for name in PUBLIC:
            path = Path(directory) / name
            path.parent.mkdir(exist_ok=True)
            content = subprocess.check_output(["git", "show", head + ":" + name], cwd=ROOT)
            path.write_bytes(public_content(name, content))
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
    revision, cloud_revision = current()
    catalog = json.loads(CATALOG.read_text())
    existing = catalog.get("cloud")
    changed = (catalog.get("engineReport"), (existing or {}).get("revision", "")) != (revision, cloud_revision)
    if not force and not changed and matches_live():
        print("Production matches official report", revision)
        return
    layer, rejection = cloud_update(cloud_revision, existing)
    if rejection and catalog.get("engineReport") == revision and not force and matches_live():
        raise SystemExit(rejection)
    run(sys.executable, "-B", "tools/benchmarks.py", "--pull", revision)
    if layer != existing:
        catalog = json.loads(CATALOG.read_text())
        if layer is None:
            catalog.pop("cloud", None)
        else:
            catalog["cloud"] = layer
        tmp = CATALOG.with_suffix(".tmp")
        tmp.write_text(json.dumps(catalog, indent=2, ensure_ascii=False, allow_nan=False) + "\n")
        tmp.replace(CATALOG)
    run(sys.executable, "-B", "tools/benchmarks.py", "--check")
    run(sys.executable, "-B", "tools/test_benchmarks.py")
    for script in ("theme.js", "proof.js", "recommendation.js", "app.js"):
        run("node", "--check", script)
    if not shutil.which("wrangler"):
        raise SystemExit("Wrangler is required for publication")
    if current() != (revision, cloud_revision):
        raise SystemExit("Registry changed while validating")
    if command("git", "status", "--porcelain", "--", str(REPORT), str(CATALOG), str(COVERAGE)):
        run("git", "add", str(REPORT), str(CATALOG), str(COVERAGE))
        run("git", "commit", "-m", "Hestia: sync official Fuego results " + revision[:10], "--", str(REPORT), str(CATALOG), str(COVERAGE))
        run("git", "push", "origin", "main")
    head = command("git", "rev-parse", "HEAD")
    if command("git", "status", "--porcelain") or head != command("git", "ls-remote", "origin", "refs/heads/main").split()[0]:
        raise SystemExit("Checkout changed or push not confirmed")
    deploy(head)
    if rejection:
        raise SystemExit(rejection)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="Deploy even if the site matches")
    args = parser.parse_args()
    with (ROOT / ".git" / "fuego-release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release(args.force)
