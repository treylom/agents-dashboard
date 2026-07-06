#!/usr/bin/env python3
"""Copy the canonical Pixel Office renderer into the local 3747 agent-office app."""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CANONICAL = ROOT / "public" / "pixel-office.js"
TARGET_ENV = "AGENT_OFFICE_PIXEL_OFFICE_JS"
DEFAULT_TARGET = ROOT.parents[1] / "obsidian-ai-vault" / "agent-office" / "public" / "pixel-office.js"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def target_path(value: str | None) -> Path:
    if value:
        return Path(value).expanduser()
    return Path(os.environ.get(TARGET_ENV, DEFAULT_TARGET)).expanduser()


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync public/pixel-office.js to agent-office.")
    parser.add_argument("--target", default=None, help=f"Target pixel-office.js path. Defaults to ${TARGET_ENV} or local agent-office.")
    parser.add_argument("--check", action="store_true", help="Only verify that source and target hashes match.")
    args = parser.parse_args()

    target = target_path(args.target)
    if not CANONICAL.exists():
        raise SystemExit(f"missing canonical file: {CANONICAL}")

    if args.check:
        if not target.exists():
            raise SystemExit(f"missing target file: {target}")
        source_hash = sha256(CANONICAL)
        target_hash = sha256(target)
        if source_hash != target_hash:
            raise SystemExit(f"out-of-sync source_sha={source_hash} target_sha={target_hash} target={target}")
        print(f"synced source_sha={source_hash} target={target}")
        return

    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(CANONICAL, target)
    source_hash = sha256(CANONICAL)
    target_hash = sha256(target)
    if source_hash != target_hash:
        raise SystemExit(f"sync failed source_sha={source_hash} target_sha={target_hash} target={target}")
    print(f"copied source_sha={source_hash} target={target}")


if __name__ == "__main__":
    main()
