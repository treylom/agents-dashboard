#!/usr/bin/env python3
"""Validate dashboard-state.json schema-ish invariants."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any


ACTIVE_VALUES = {"active", "in-progress", "running", "진행", "진행중"}
LINK_KEYS = {
    "doc",
    "doc_link",
    "doc_path",
    "doc_url",
    "thread",
    "thread_link",
    "thread_url",
}
PATH_KEYS = {"doc_path", "path", "meeting_path", "meeting_dir"}


def is_active(work: dict[str, Any]) -> bool:
    if work.get("active") is True:
        return True
    for key in ("polarity", "status", "state"):
        value = work.get(key)
        if isinstance(value, str) and value.lower() in ACTIVE_VALUES:
            return True
    return False


def resolve_path(raw_path: str, state_file: Path) -> Path:
    path = Path(raw_path).expanduser()
    if path.is_absolute():
        return path
    return (state_file.parent / path).resolve()


def outcome_exists(work: dict[str, Any], state_file: Path) -> bool:
    for key in PATH_KEYS:
        raw_path = work.get(key)
        if not isinstance(raw_path, str) or not raw_path.strip():
            continue
        path = resolve_path(raw_path, state_file)
        if path.is_dir() and (path / "03-outcome.md").exists():
            return True
        if path.is_file() and path.name == "03-outcome.md":
            return True
        if path.name == "03-outcome.md" and path.exists():
            return True
    return False


def validate_link_values(value: Any, path: str, errors: list[str]) -> None:
    if isinstance(value, dict):
        for key, child in value.items():
            child_path = f"{path}.{key}"
            if key in LINK_KEYS and child is not None and not isinstance(child, str):
                errors.append(f"{child_path} must be a string when present")
            validate_link_values(child, child_path, errors)
        return
    if isinstance(value, list):
        for index, child in enumerate(value):
            validate_link_values(child, f"{path}[{index}]", errors)


def validate_work(work: Any, index: int, state_file: Path, errors: list[str]) -> str | None:
    if not isinstance(work, dict):
        errors.append(f"works[{index}] must be an object")
        return None

    work_id = work.get("id")
    if not isinstance(work_id, str) or not work_id.strip():
        errors.append(f"works[{index}].id must be a non-empty string")
        return None

    if not isinstance(work.get("title"), str) or not work["title"].strip():
        errors.append(f"works[{index}].title must be a non-empty string")

    stage = work.get("stage")
    if not isinstance(stage, str) or not stage.strip():
        errors.append(f"works[{index}].stage must be a non-empty string")

    if not isinstance(work.get("estimated"), bool):
        errors.append(f"works[{index}].estimated must be a boolean")

    has_explicit_stage = bool(
        work.get("explicit_stage")
        or work.get("stage_explicit")
        or work.get("stage_source") == "explicit"
        or work.get("polarity") == "done"
        or bool(work.get("blocked_on"))
        or work.get("watchdog", {}).get("blocked_on")
        or outcome_exists(work, state_file)
    )
    if not has_explicit_stage and work.get("estimated") is not True:
        errors.append(f"works[{index}] non-explicit stage must have estimated=true")

    if outcome_exists(work, state_file) and is_active(work):
        errors.append(f"works[{index}] has 03-outcome.md but is still active")

    workflow = work.get("workflow")
    if workflow is not None and not isinstance(workflow, list):
        errors.append(f"works[{index}].workflow must be a list when present")

    participants = work.get("participants")
    if participants is not None and not isinstance(participants, list):
        errors.append(f"works[{index}].participants must be a list when present")

    return work_id


def validate_bot(bot: Any, index: int, work_ids: set[str], errors: list[str]) -> None:
    if not isinstance(bot, dict):
        errors.append(f"bots[{index}] must be an object")
        return

    bot_id = bot.get("id")
    if not isinstance(bot_id, str) or not bot_id.strip():
        errors.append(f"bots[{index}].id must be a non-empty string")

    active_work_ids = bot.get("active_work_ids")
    if active_work_ids is None:
        return
    if not isinstance(active_work_ids, list):
        errors.append(f"bots[{index}].active_work_ids must be a list when present")
        return
    for item_index, work_id in enumerate(active_work_ids):
        if not isinstance(work_id, str) or not work_id.strip():
            errors.append(f"bots[{index}].active_work_ids[{item_index}] must be a non-empty string")
        elif work_id not in work_ids:
            errors.append(f"bots[{index}].active_work_ids[{item_index}] references unknown work id {work_id!r}")


def validate_state(data: Any, state_file: Path) -> list[str]:
    errors: list[str] = []
    if not isinstance(data, dict):
        return ["state root must be an object"]

    works = data.get("works")
    if not isinstance(works, list) or not works:
        errors.append("works must be a non-empty list")
        works = []

    bots = data.get("bots")
    if not isinstance(bots, list):
        errors.append("bots must be a list")
        bots = []

    seen: set[str] = set()
    work_ids: set[str] = set()
    for index, work in enumerate(works):
        work_id = validate_work(work, index, state_file, errors)
        if work_id is None:
            continue
        if work_id in seen:
            errors.append(f"duplicate work id {work_id!r}")
        seen.add(work_id)
        work_ids.add(work_id)

    for index, bot in enumerate(bots):
        validate_bot(bot, index, work_ids, errors)

    validate_link_values(data, "state", errors)
    return errors


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "state_file",
        nargs="?",
        default="dashboard-state.json",
        help="Path to dashboard-state.json (default: dashboard-state.json)",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    state_file = Path(args.state_file)
    try:
        data = json.loads(state_file.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"ERROR: state file not found: {state_file}", file=sys.stderr)
        return 2
    except json.JSONDecodeError as exc:
        print(f"ERROR: invalid JSON in {state_file}: {exc}", file=sys.stderr)
        return 2

    errors = validate_state(data, state_file.resolve())
    if errors:
        print(f"FAIL {state_file}")
        for error in errors:
            print(f"- {error}")
        return 1

    print(f"OK {state_file}")
    print(f"works={len(data['works'])} bots={len(data['bots'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
