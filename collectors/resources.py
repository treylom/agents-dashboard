"""Read-only resource and quota collector for the Control view."""

from __future__ import annotations

import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo


def kst_date(now: float | None = None) -> str:
    timestamp = datetime.now(tz=ZoneInfo("Asia/Seoul")) if now is None else datetime.fromtimestamp(now, ZoneInfo("Asia/Seoul"))
    return timestamp.strftime("%Y-%m-%d")


def safe_read(path: Path | None) -> str | None:
    if path is None:
        return None
    try:
        return path.read_text(encoding="utf-8") if path.exists() else None
    except OSError:
        return None


def format_bytes(value: int | float | None) -> str:
    if value is None:
        return "unknown"
    gb = float(value) / (1024 ** 3)
    return f"{gb:.0f} GB" if gb >= 10 else f"{gb:.1f} GB"


def status_from_percent(percent: int | None, warning_at: int = 80, critical_at: int = 92) -> str:
    if percent is None:
        return "unknown"
    if percent >= critical_at:
        return "degraded"
    if percent >= warning_at:
        return "warning"
    return "ok"


def read_disk_item(root_path: Path) -> dict:
    try:
        stats = os.statvfs(root_path)
        total = stats.f_blocks * stats.f_frsize
        free = stats.f_bavail * stats.f_frsize
        used_percent = round(((total - free) / total) * 100) if total > 0 else None
        return {
            "id": "disk",
            "label": "Disk",
            "value": f"{format_bytes(free)} free",
            "percent": used_percent,
            "status": status_from_percent(used_percent),
            "source": "statvfs",
        }
    except OSError as error:
        return {
            "id": "disk",
            "label": "Disk",
            "value": "unknown",
            "percent": None,
            "status": "unknown",
            "source": "unknown",
            "detail": str(error),
        }


def vercel_log_candidates(team_os_dir: Path | None = None) -> list[Path]:
    candidates = []
    env_path = os.environ.get("AGENTS_DASHBOARD_VERCEL_PUSH_LOG") or os.environ.get("AGENT_OFFICE_VERCEL_PUSH_LOG")
    if env_path:
        candidates.append(Path(env_path).expanduser())
    if team_os_dir:
        candidates.append(team_os_dir / "pipelines" / "mirror-push.log")
        candidates.append(team_os_dir / "control-pipelines" / "mirror-push.log")
    return candidates


def read_vercel_push_item(team_os_dir: Path | None = None, now: float | None = None) -> dict:
    today = kst_date(now)
    for path in vercel_log_candidates(team_os_dir):
        text = safe_read(path)
        if text is None:
            continue
        count = sum(1 for line in text.splitlines() if today in line and any(token in line.lower() for token in ("push", "deploy", "vercel", "success", "skip", "fail")))
        percent = min(100, round((count / 100) * 100))
        return {
            "id": "vercel-pushes",
            "label": "Vercel pushes today",
            "value": f"{count}/100",
            "percent": percent,
            "status": "degraded" if count >= 95 else "warning" if count >= 80 else "ok",
            "source": str(path),
        }
    return {
        "id": "vercel-pushes",
        "label": "Vercel pushes today",
        "value": "unknown",
        "percent": None,
        "status": "unknown",
        "source": "unknown",
    }


def read_bot_gauge_item(office_sessions: dict | None = None) -> dict:
    sessions = office_sessions or {}
    bots = {session.get("bot") for session in sessions.values() if isinstance(session, dict) and session.get("bot")}
    active = len(bots)
    try:
        roster = int(os.environ.get("AGENTS_DASHBOARD_BOT_ROSTER_COUNT") or os.environ.get("AGENT_OFFICE_BOT_ROSTER_COUNT") or "7")
    except ValueError:
        roster = 7
    total = roster if roster > 0 else max(active, 1)
    return {
        "id": "bot-gauge",
        "label": "Bot gauge",
        "value": f"{active}/{total}",
        "percent": min(100, round((active / total) * 100)) if total else 0,
        "status": "ok" if active > 0 else "unknown",
        "source": "office_state.sessions",
    }


def aggregate_status(items: list[dict]) -> str:
    statuses = [item.get("status") for item in items]
    if "degraded" in statuses:
        return "degraded"
    if "warning" in statuses:
        return "warning"
    if statuses and all(status == "unknown" for status in statuses):
        return "unknown"
    return "ok"


def get_resource_status(team_os_dir: Path | None = None, project_root: Path | None = None, office_sessions: dict | None = None, now: float | None = None) -> dict:
    items = [
        read_bot_gauge_item(office_sessions),
        read_vercel_push_item(team_os_dir, now),
        read_disk_item(project_root or Path.cwd()),
    ]
    return {
        "status": aggregate_status(items),
        "source": "collectors/resources.py",
        "items": items,
    }
