"""Read-only pipeline status collector for the Control view."""

from __future__ import annotations

import json
import os
import re
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


PIPELINE_DEFS = [
    {"id": "ak-noon", "label": "AK noon", "next_slot": "12:00 KST"},
    {"id": "ak-evening", "label": "AK evening", "next_slot": "18:30 KST"},
    {"id": "community-v2", "label": "community-v2", "next_slot": "06:30/18:30 KST"},
    {"id": "mirror-push", "label": "mirror push", "next_slot": "every 900s"},
    {"id": "morning-brief", "label": "morning brief", "next_slot": "08:30 KST"},
]


def safe_read(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8") if path.exists() else None
    except OSError:
        return None


def candidate_paths(definition: dict, team_os_dir: Path | None = None, pipeline_state_dir: Path | None = None) -> list[Path]:
    roots = []
    env_root = os.environ.get("AGENTS_DASHBOARD_PIPELINE_STATE_DIR")
    if env_root:
        roots.append(Path(env_root).expanduser())
    if pipeline_state_dir:
        roots.append(pipeline_state_dir)
    if team_os_dir:
        roots.append(team_os_dir / "pipelines")
        roots.append(team_os_dir / "control-pipelines")

    paths = []
    for root in roots:
        paths.append(root / f"{definition['id']}.json")
        paths.append(root / f"{definition['id']}.log")
    return paths


def parse_status_token(value: object) -> str:
    text = str(value or "").lower()
    if re.search(r"success|ok|green|passed|complete|done", text):
        return "success"
    if re.search(r"skip|skipped|noop|no-op", text):
        return "skip"
    if re.search(r"fail|failed|error|red|blocked", text):
        return "failed"
    return "unknown"


def parse_timestamp(value: object) -> float | None:
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        return float(value / 1000 if value > 1e12 else value)
    text = str(value)
    try:
        numeric = float(text)
        return numeric / 1000 if numeric > 1e12 else numeric
    except ValueError:
        pass
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def format_kst(timestamp: float | None) -> str:
    if timestamp is None:
        return "unknown"
    return datetime.fromtimestamp(timestamp, ZoneInfo("Asia/Seoul")).strftime("%m-%d %H:%M")


def spark_symbol(result: str) -> str:
    return {"success": "S", "skip": "-", "failed": "F"}.get(result, ".")


def normalize_recent(values: object, fallback: str) -> list[str]:
    recent = values if isinstance(values, list) else []
    statuses = [parse_status_token(value) for value in recent][-3:]
    while len(statuses) < 3:
        statuses.insert(0, fallback or "unknown")
    return statuses[-3:]


def parse_json_state(text: str) -> dict | None:
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return None
    timestamp = parse_timestamp(
        data.get("lastRun")
        or data.get("last_run")
        or data.get("lastRunAt")
        or data.get("completedAt")
        or data.get("completed_at")
        or data.get("timestamp")
        or data.get("ts")
    )
    result = parse_status_token(data.get("result") or data.get("status") or data.get("state") or data.get("outcome"))
    return {
        "timestamp": timestamp,
        "result": result,
        "next_slot": data.get("nextSlot") or data.get("next_slot") or data.get("next") or "",
        "recent": normalize_recent(data.get("recent") or data.get("history") or data.get("last3"), result),
    }


def parse_log_state(text: str) -> dict | None:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return None
    tail = lines[-20:]
    statuses = [status for status in (parse_status_token(line) for line in tail) if status != "unknown"]
    last_status = statuses[-1] if statuses else "unknown"
    match = re.search(r"\d{4}-\d{2}-\d{2}[T ][0-9:.+-]+Z?", tail[-1])
    return {
        "timestamp": parse_timestamp(match.group(0)) if match else None,
        "result": last_status,
        "next_slot": "",
        "recent": normalize_recent(statuses, last_status),
    }


def read_pipeline(definition: dict, team_os_dir: Path | None = None, pipeline_state_dir: Path | None = None) -> dict:
    for path in candidate_paths(definition, team_os_dir=team_os_dir, pipeline_state_dir=pipeline_state_dir):
        text = safe_read(path)
        if text is None:
            continue
        parsed = parse_json_state(text) if path.suffix == ".json" else parse_log_state(text)
        if not parsed:
            continue
        result = parsed["result"] or "unknown"
        recent = parsed.get("recent") or normalize_recent([], result)
        return {
            "id": definition["id"],
            "label": definition["label"],
            "lastRun": format_kst(parsed["timestamp"]),
            "result": result,
            "nextSlot": parsed["next_slot"] or definition["next_slot"],
            "spark": "".join(spark_symbol(item) for item in recent),
            "source": str(path),
        }
    return {
        "id": definition["id"],
        "label": definition["label"],
        "lastRun": "unknown",
        "result": "unknown",
        "nextSlot": definition["next_slot"],
        "spark": "...",
        "source": "unknown",
    }


def get_pipeline_board(team_os_dir: Path | None = None, pipeline_state_dir: Path | None = None) -> dict:
    rows = [read_pipeline(definition, team_os_dir=team_os_dir, pipeline_state_dir=pipeline_state_dir) for definition in PIPELINE_DEFS]
    known = sum(1 for row in rows if row["source"] != "unknown")
    return {
        "status": "ok" if known else "unknown",
        "source": "collectors/pipelines.py" if known else "unknown",
        "rows": rows,
    }
