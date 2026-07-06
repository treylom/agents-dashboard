#!/usr/bin/env python3
"""Sync dashboard mirror files and push only when dashboard-state hash changes."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import tempfile
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / "dashboard-state.json"
MIRROR = ROOT / "mirror"
ARTIFACTS = ROOT / "artifacts"
HASH_FILE = ARTIFACTS / "mirror-state.sha256"
PUSH_STATE = ARTIFACTS / "mirror-push.json"
DATA_PUSH_STATE = ARTIFACTS / "mirror-data-push.json"
PUBLIC_FILES = ["index.html", "app.js", "pixel-office.js", "styles.css"]
MIRROR_ROOT_FILES = ["README.md"]
PUBLIC_DIRS = ["demo"]
PUBLIC_ASSET_DIRS = ["agent-sprites", "iso-office-v1"]
CONTROL_SNAPSHOT = "control-snapshot.json"
DATA_BRANCH_METADATA = "data-branch-metadata.json"
PRIVATE_PATH_KEYS = {"progress_path", "manifest_path"}
PRIVATE_ROOTS = ["/" + "/".join(parts) for parts in (("Users", "tofu_mac"), ("home", "tofu"))]
PRIVATE_PATH_PATTERN = re.compile(r"(?:" + "|".join(re.escape(root) for root in PRIVATE_ROOTS) + r")(?:/[^\s`\"')]+)?")
PRIVATE_PERSON_LABEL = "\uc7ac\uacbd\ub2d8"
DEFAULT_REMOTE_URL = "https://github.com/treylom/agents-dashboard-mirror.git"
AGENT_OFFICE_PIXEL_ENV = "AGENT_OFFICE_PIXEL_OFFICE_JS"
AGENT_OFFICE_ROOT_ENV = "AGENT_OFFICE_ROOT"
SOURCE_GUARD_SURFACES = [
    {"canonical": Path("public/pixel-office.js"), "consumer": Path("public/pixel-office.js")},
    {"canonical": Path("public/app.js"), "consumer": None},
    {"canonical": Path("server.py"), "consumer": None},
    {"canonical": Path("collectors"), "consumer": None},
    {"canonical": Path("config"), "consumer": None},
    {"canonical": Path("agent-office/server.js"), "consumer": Path("server.js")},
    {"canonical": Path("agent-office/collectors"), "consumer": Path("collectors")},
    {"canonical": Path("agent-office/api"), "consumer": Path("api")},
    {"canonical": Path("agent-office/lib"), "consumer": Path("lib")},
    {"canonical": Path("agent-office/public/app.js"), "consumer": Path("public/app.js")},
    {"canonical": Path("agent-office/public/demo"), "consumer": Path("public/demo")},
    {"canonical": Path("agent-office/tests"), "consumer": Path("tests")},
]
GUARD_IGNORE_NAMES = {"__pycache__", ".DS_Store"}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def agent_office_root() -> Path:
    override = os.environ.get(AGENT_OFFICE_ROOT_ENV)
    if override:
        return Path(override).expanduser()
    return ROOT.parents[1] / "obsidian-ai-vault" / "agent-office"


def agent_office_pixel_path() -> Path:
    override = os.environ.get(AGENT_OFFICE_PIXEL_ENV)
    if override:
        return Path(override).expanduser()
    return agent_office_root() / "public" / "pixel-office.js"


def guard_pixel_office_sync() -> None:
    canonical = ROOT / "public" / "pixel-office.js"
    consumer = agent_office_pixel_path()
    if not canonical.exists():
        raise SystemExit(f"missing canonical pixel-office renderer: {canonical}")
    if not consumer.exists():
        raise SystemExit(f"missing agent-office pixel-office copy: {consumer}")
    canonical_hash = sha256(canonical)
    consumer_hash = sha256(consumer)
    if canonical_hash != consumer_hash:
        raise SystemExit(
            "pixel-office sync guard failed: "
            f"canonical public/pixel-office.js sha={canonical_hash} "
            f"!= agent-office copy sha={consumer_hash}; "
            "run `python3 scripts/sync_pixel_office.py` before pushing the mirror"
        )


def iter_guard_files(root: Path):
    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        if any(part in GUARD_IGNORE_NAMES for part in path.parts):
            continue
        yield path


def digest_path(path: Path) -> str:
    if path.is_file():
        return f"file:{sha256(path)}"
    if path.is_dir():
        digest = hashlib.sha256()
        for child in iter_guard_files(path):
            digest.update(child.relative_to(path).as_posix().encode("utf-8"))
            digest.update(b"\0")
            digest.update(child.read_bytes())
            digest.update(b"\0")
        return f"dir:{digest.hexdigest()}"
    raise FileNotFoundError(path)


def guard_source_sync() -> None:
    failures = []
    consumer_root = agent_office_root()
    for item in SOURCE_GUARD_SURFACES:
        canonical = ROOT / item["canonical"]
        consumer = item["consumer"]
        if not canonical.exists():
            failures.append(f"missing canonical source surface: {item['canonical']}")
            continue
        if consumer is None:
            continue
        consumer_path = consumer_root / consumer
        if not consumer_path.exists():
            failures.append(f"missing agent-office consumer surface: {consumer}")
            continue
        canonical_digest = digest_path(canonical)
        consumer_digest = digest_path(consumer_path)
        if canonical_digest != consumer_digest:
            failures.append(
                f"{item['canonical']} != agent-office/{consumer} "
                f"({canonical_digest} != {consumer_digest})"
            )
    if failures:
        raise SystemExit("source sync guard failed:\n" + "\n".join(failures))


def read_last_hash() -> str:
    if not HASH_FILE.exists():
        return ""
    return HASH_FILE.read_text(encoding="utf-8").strip()


def write_last_hash(value: str) -> None:
    ARTIFACTS.mkdir(exist_ok=True)
    HASH_FILE.write_text(f"{value}\n", encoding="utf-8")


def push_state() -> dict:
    if not PUSH_STATE.exists():
        return {}
    return json.loads(PUSH_STATE.read_text(encoding="utf-8"))


def data_push_state() -> dict:
    if not DATA_PUSH_STATE.exists():
        return {}
    return json.loads(DATA_PUSH_STATE.read_text(encoding="utf-8"))


def write_push_state(data: dict) -> None:
    ARTIFACTS.mkdir(exist_ok=True)
    PUSH_STATE.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_data_push_state(data: dict) -> None:
    ARTIFACTS.mkdir(exist_ok=True)
    DATA_PUSH_STATE.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def sync_static() -> None:
    MIRROR.mkdir(exist_ok=True)
    for filename in PUBLIC_FILES:
        shutil.copy2(ROOT / "public" / filename, MIRROR / filename)
    for filename in MIRROR_ROOT_FILES:
        source = ROOT / filename
        if source.exists():
            shutil.copy2(source, MIRROR / filename)
    for dirname in PUBLIC_DIRS:
        source = ROOT / "public" / dirname
        destination = MIRROR / dirname
        if destination.exists():
            shutil.rmtree(destination)
        if source.exists():
            shutil.copytree(source, destination)
            sanitize_asset_text_files(destination)

    asset_dir = MIRROR / "assets"
    asset_dir.mkdir(exist_ok=True)
    for stale in asset_dir.glob("*.png"):
        stale.unlink()
    for asset in (ROOT / "assets").glob("*.png"):
        shutil.copy2(asset, asset_dir / asset.name)
    for dirname in PUBLIC_ASSET_DIRS:
        source = ROOT / "assets" / dirname
        destination = asset_dir / dirname
        if destination.exists():
            shutil.rmtree(destination)
        if source.exists():
            shutil.copytree(source, destination)
            sanitize_asset_text_files(destination)

    write_sanitized_state(MIRROR / "state.json")
    write_control_snapshot(MIRROR / CONTROL_SNAPSHOT)
    write_mirror_vercel_config(MIRROR / "vercel.json")


def sanitize_asset_text_files(root: Path) -> None:
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in {".json", ".txt", ".tsv", ".md"}:
            continue
        text = path.read_text(encoding="utf-8")
        sanitized = PRIVATE_PATH_PATTERN.sub("[local-path]", text)
        if sanitized != text:
            path.write_text(sanitized, encoding="utf-8")


def sanitize_state(value):
    if isinstance(value, dict):
        return {key: sanitize_state(item) for key, item in value.items() if key not in PRIVATE_PATH_KEYS}
    if isinstance(value, list):
        return [sanitize_state(item) for item in value]
    if isinstance(value, str):
        scrubbed = PRIVATE_PATH_PATTERN.sub("[local-path]", value)
        return scrubbed.replace(PRIVATE_PERSON_LABEL, "operator")
    return value


def write_sanitized_state(destination: Path) -> None:
    raw = json.loads(STATE.read_text(encoding="utf-8"))
    sanitized = sanitize_state(raw)
    destination.write_text(json.dumps(sanitized, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_control_snapshot(destination: Path) -> None:
    root = str(ROOT)
    if root not in sys.path:
        sys.path.insert(0, root)
    import server

    snapshot = sanitize_state(server.get_control_tower_status(fresh=True))
    snapshot["snapshot"] = True
    destination.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_data_branch_metadata(destination: Path, state_hash: str) -> None:
    payload = {
        "branch": "data",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "stateSha256": state_hash,
        "files": ["state.json", CONTROL_SNAPSHOT, "vercel.json"],
        "vercelDeployment": False,
    }
    destination.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def write_data_branch_payload(destination: Path, state_hash: str) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    write_sanitized_state(destination / "state.json")
    write_control_snapshot(destination / CONTROL_SNAPSHOT)
    write_mirror_vercel_config(destination / "vercel.json")
    write_data_branch_metadata(destination / DATA_BRANCH_METADATA, state_hash)


def write_mirror_vercel_config(destination: Path) -> None:
    config = {
        "$schema": "https://openapi.vercel.sh/vercel.json",
        "cleanUrls": True,
        "git": {
            "deploymentEnabled": {
                "data": False,
            },
        },
        "headers": [
            {
                "source": "/state.json",
                "headers": [{"key": "Cache-Control", "value": "no-store"}],
            },
            {
                "source": "/control-snapshot.json",
                "headers": [{"key": "Cache-Control", "value": "no-store"}],
            },
        ],
        "rewrites": [
            {"source": "/office", "destination": "/index.html"},
            {"source": "/events", "destination": "/index.html"},
            {"source": "/demo", "destination": "/index.html"},
            {"source": "/board", "destination": "/index.html"},
            {"source": "/workload", "destination": "/index.html"},
            {"source": "/control", "destination": "/index.html"},
            {"source": "/task/:path*", "destination": "/index.html"},
            {"source": "/fullscreen/:path*", "destination": "/index.html"},
        ],
    }
    destination.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def copy_tree_to_repo(repo: Path) -> None:
    if not repo.exists():
        raise SystemExit(f"mirror repo path does not exist: {repo}")
    for child in MIRROR.iterdir():
        destination = repo / child.name
        if child.is_dir():
            if destination.exists():
                shutil.rmtree(destination)
            shutil.copytree(child, destination)
        else:
            shutil.copy2(child, destination)


def git(repo: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", "-C", str(repo), *args], check=True, text=True, capture_output=True)


def mirror_remote_url(repo: Path, fallback: str) -> str:
    if (repo / ".git").exists():
        result = git(repo, "config", "--get", "remote.origin.url")
        remote = result.stdout.strip()
        if remote:
            return remote
    return fallback


def remote_branch_exists(remote_url: str, branch: str) -> bool:
    result = subprocess.run(
        ["git", "ls-remote", "--heads", remote_url, branch],
        check=True,
        text=True,
        capture_output=True,
    )
    return bool(result.stdout.strip())


def init_data_branch_checkout(remote_url: str, branch: str, destination: Path) -> None:
    if remote_branch_exists(remote_url, branch):
        subprocess.run(["git", "clone", "--depth", "1", "--branch", branch, remote_url, str(destination)], check=True)
        return
    subprocess.run(["git", "init", str(destination)], check=True, text=True, capture_output=True)
    git(destination, "remote", "add", "origin", remote_url)
    git(destination, "checkout", "-b", branch)


def commit_and_push(repo: Path, state_hash: str) -> str:
    if not (repo / ".git").exists():
        return "synced-no-git"
    git(repo, "add", ".")
    status = git(repo, "status", "--porcelain").stdout.strip()
    if not status:
        return "no-git-diff"
    git(repo, "commit", "-m", f"Update dashboard mirror {state_hash[:12]}")
    git(repo, "push")
    return "pushed"


def commit_and_push_data_branch(repo: Path, remote_url: str, branch: str, state_hash: str) -> str:
    with tempfile.TemporaryDirectory(prefix="agents-dashboard-data-") as tmp:
        checkout = Path(tmp)
        init_data_branch_checkout(remote_url, branch, checkout)
        write_data_branch_payload(checkout, state_hash)
        git(checkout, "add", "state.json", CONTROL_SNAPSHOT, "vercel.json", DATA_BRANCH_METADATA)
        status = git(checkout, "status", "--porcelain").stdout.strip()
        if not status:
            return "no-data-diff"
        git(checkout, "commit", "-m", f"Update dashboard data {state_hash[:12]}")
        git(checkout, "push", "origin", f"HEAD:{branch}")
        return "pushed-data"


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync and optionally push the Vercel dashboard mirror.")
    parser.add_argument("--repo", type=Path, default=None, help="Private mirror repo working tree. Defaults to mirror/ itself.")
    parser.add_argument("--remote-url", default=DEFAULT_REMOTE_URL, help="Private mirror remote URL for cloned repo setup.")
    parser.add_argument("--data-only", action="store_true", help="Push only state/control snapshots to the non-production data branch.")
    parser.add_argument("--data-branch", default="data", help="Branch used for raw state/control snapshots.")
    parser.add_argument("--min-interval", type=int, default=120, help="Minimum seconds between push attempts.")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--print-remote", action="store_true")
    args = parser.parse_args()

    if args.print_remote:
        print(args.remote_url)
        return

    if not STATE.exists():
        raise SystemExit(f"missing state file: {STATE}")

    guard_source_sync()

    current_hash = sha256(STATE)
    if args.data_only:
        repo = args.repo or MIRROR
        now = int(time.time())
        last_push = int(data_push_state().get("last_push_at", 0))
        if not args.force and last_push and now - last_push < args.min_interval:
            print(f"defer-data state_sha={current_hash} next_allowed_in={args.min_interval - (now - last_push)}s")
            return
        remote_url = mirror_remote_url(repo, args.remote_url)
        result = commit_and_push_data_branch(repo, remote_url, args.data_branch, current_hash)
        write_data_push_state({"last_push_at": now, "state_sha256": current_hash, "result": result, "branch": args.data_branch})
        print(f"{result} branch={args.data_branch} state_sha={current_hash}")
        return

    if not args.force and current_hash == read_last_hash():
        print(f"nochange state_sha={current_hash}")
        return

    now = int(time.time())
    last_push = int(push_state().get("last_push_at", 0))
    if not args.force and last_push and now - last_push < args.min_interval:
        print(f"defer state_sha={current_hash} next_allowed_in={args.min_interval - (now - last_push)}s")
        return

    sync_static()
    repo = args.repo or MIRROR
    result = "synced"
    if repo != MIRROR:
        copy_tree_to_repo(repo)
        result = commit_and_push(repo, current_hash)
    elif (MIRROR / ".git").exists():
        result = commit_and_push(MIRROR, current_hash)

    write_last_hash(current_hash)
    write_push_state({"last_push_at": now, "state_sha256": current_hash, "result": result})
    print(f"{result} state_sha={current_hash}")


if __name__ == "__main__":
    main()
