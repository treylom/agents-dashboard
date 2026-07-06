#!/usr/bin/env python3
"""FastAPI server for the agents dashboard."""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import logging
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from collections.abc import AsyncIterator

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from collector import run_once
from collectors.pipelines import get_pipeline_board
from collectors.resources import get_resource_status


PROJECT_DIR = Path(__file__).resolve().parent
DEFAULT_STATE = PROJECT_DIR / "dashboard-state.json"
SAMPLE_STATE = PROJECT_DIR / "dashboard-state.sample.json"
PUBLIC_DIR = PROJECT_DIR / "public"
ASSETS_DIR = PROJECT_DIR / "assets"
DEMO_DATA = PUBLIC_DIR / "demo" / "office-demo.json"
DEFAULT_COLLECTOR_INTERVAL = 60.0
COLLECTOR_LOG = PROJECT_DIR / "artifacts" / "collector.log"
LOGGER = logging.getLogger("agents-dashboard")
SEND_PREFIX = "[dashboard]"
DEFAULT_CLAUDE_STATE_DIR = Path.home() / ".claude-state"
DEFAULT_TEAM_OS_DIR = PROJECT_DIR.parents[1] / "obsidian-ai-vault" / ".team-os"
DEFAULT_CONTROL_CACHE_MS = 30000
_CONTROL_CACHE: dict[str, object] = {"ts": 0.0, "payload": None}


DEFAULT_SEND_TARGETS = [
    {"id": "avengers", "label": "어벤져스 채널", "mention": ""},
    {"id": "karpathy", "label": "카파시", "mention": "<@1490867891707445410>"},
    {"id": "konan", "label": "코난", "mention": "<@1495779384605409291>"},
    {"id": "strange", "label": "스트레인지", "mention": "<@1495768674085371975>"},
    {"id": "geuljaegyeong", "label": "글재경", "mention": "<@1495797194823831713>"},
    {"id": "sonseokhee", "label": "손석희", "mention": "<@1504730228352614460>"},
    {"id": "aktofu", "label": "아크토푸", "mention": "<@1488520787525767380>"},
    {"id": "hassabis", "label": "허사비스", "mention": "<@1506577317387042816>"},
]


class SendPayload(BaseModel):
    target: str = Field(min_length=1, max_length=80)
    message: str = Field(min_length=1, max_length=1600)


def read_state(state_path: Path) -> dict:
    source = state_path if state_path.exists() else SAMPLE_STATE
    if not source.exists():
        return {"meta": {"schema_version": "missing"}, "works": [], "bots": []}
    return json.loads(source.read_text(encoding="utf-8"))


def env_positive_int(name: str, fallback: int) -> int:
    try:
        value = int(os.environ.get(name, ""))
    except ValueError:
        return fallback
    return value if value > 0 else fallback


def control_cache_ms() -> int:
    return env_positive_int("AGENTS_DASHBOARD_CONTROL_CACHE_MS", DEFAULT_CONTROL_CACHE_MS)


def control_state_dir() -> Path:
    return Path(os.environ.get("AGENTS_DASHBOARD_CLAUDE_STATE_DIR") or os.environ.get("CLAUDE_STATE_DIR") or DEFAULT_CLAUDE_STATE_DIR).expanduser()


def control_team_os_dir() -> Path:
    return Path(os.environ.get("AGENTS_DASHBOARD_TEAM_OS_DIR") or os.environ.get("TEAM_OS_DIR") or DEFAULT_TEAM_OS_DIR).expanduser()


def read_text_if_exists(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8") if path.exists() else None
    except OSError:
        return None


def first_readable_text(paths: list[Path]) -> tuple[Path | None, str | None]:
    for path in paths:
        text = read_text_if_exists(path)
        if text is not None:
            return path, text
    return None, None


def parse_control_timestamp(value: object) -> float | None:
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


def control_age_minutes(timestamp: float | None, now: float) -> int | None:
    if timestamp is None:
        return None
    return max(0, round((now - timestamp) / 60))


def normalize_doctor_lock_tools(lock: dict) -> list[dict]:
    raw = lock.get("tools") or lock.get("toolStatus") or lock.get("tool_status") or lock.get("statuses") or []
    if isinstance(raw, list):
        tools = []
        for index, item in enumerate(raw):
            if isinstance(item, dict):
                tools.append({
                    "name": str(item.get("name") or item.get("tool") or item.get("id") or f"tool-{index + 1}"),
                    "status": str(item.get("status") or item.get("state") or item.get("result") or "unknown").lower(),
                    "detail": str(item.get("detail") or item.get("message") or item.get("reason") or ""),
                })
        return tools
    if isinstance(raw, dict):
        tools = []
        for name, value in raw.items():
            if isinstance(value, dict):
                tools.append({
                    "name": str(name),
                    "status": str(value.get("status") or value.get("state") or value.get("result") or "unknown").lower(),
                    "detail": str(value.get("detail") or value.get("message") or value.get("reason") or ""),
                })
            else:
                tools.append({"name": str(name), "status": str(value or "unknown").lower(), "detail": ""})
        return tools
    return []


def get_doctor_lock_status(now: float | None = None) -> dict:
    now = now or time.time()
    source_path = control_state_dir() / "doctor-lock.json"
    text = read_text_if_exists(source_path)
    if text is None:
        return {
            "status": "unknown",
            "source": "unknown",
            "sourcePath": str(source_path),
            "generatedAt": None,
            "ageMinutes": None,
            "stale": False,
            "ttlMinutes": 40,
            "tools": [],
            "error": "doctor-lock.json missing",
        }

    try:
        lock = json.loads(text)
        timestamp = parse_control_timestamp(lock.get("generatedAt") or lock.get("generated_at") or lock.get("generated") or lock.get("timestamp") or lock.get("ts") or lock.get("updatedAt"))
        tools = normalize_doctor_lock_tools(lock)
        statuses = [tool["status"] for tool in tools]
        derived_status = "degraded" if any(re.search(r"fail|error|degraded|red", status) for status in statuses) else "unknown" if any(re.search(r"unknown|stale", status) for status in statuses) else "ok"
        status = str(lock.get("status") or lock.get("state") or derived_status).lower()
        age_minutes = control_age_minutes(timestamp, now)
        stale = age_minutes is not None and age_minutes > 40
        return {
            "status": "stale" if stale else status,
            "source": "file",
            "sourcePath": str(source_path),
            "generatedAt": datetime.fromtimestamp(timestamp).isoformat() if timestamp else None,
            "ageMinutes": age_minutes,
            "stale": stale,
            "ttlMinutes": 40,
            "tools": tools,
            "error": None,
        }
    except (json.JSONDecodeError, OSError, TypeError) as error:
        return {
            "status": "degraded",
            "source": "file",
            "sourcePath": str(source_path),
            "generatedAt": None,
            "ageMinutes": None,
            "stale": False,
            "ttlMinutes": 40,
            "tools": [],
            "error": str(error),
        }


def control_anomaly(type_: str, severity: str, label: str, detail: str, source: str = "unknown", ref: str = "") -> dict:
    return {"type": type_, "severity": severity, "label": label, "detail": detail, "source": source, "ref": ref}


def read_control_log_signals() -> dict:
    state_dir = control_state_dir()
    self_heal_path, self_heal_text = first_readable_text([
        state_dir / "self-heal.log",
        state_dir / "self-heal.jsonl",
        state_dir / "self-heal" / "events.log",
    ])
    send_failure_path, send_failure_text = first_readable_text([
        state_dir / "aktofu.log",
        state_dir / "kmsg.log",
        state_dir / "send-failures.log",
    ])
    anomalies = []
    if self_heal_text and re.search(r"fire\s*[:=]\s*true|self[-_ ]?heal.*(?:fire|trigger|restart)", self_heal_text, re.IGNORECASE):
        anomalies.append(control_anomaly(
            "self_heal",
            "warning",
            "self-heal fired",
            "self-heal log contains a fire/trigger signal",
            str(self_heal_path),
            "self-heal",
        ))
    if send_failure_text and re.search(r"\bFAIL\b|DELIVERY[^.\n]*(?:fail|failed)|send[^.\n]*(?:fail|failed)", send_failure_text, re.IGNORECASE):
        anomalies.append(control_anomaly(
            "send_failure",
            "critical",
            "send failure",
            "delivery failure marker found in send logs",
            str(send_failure_path),
            "delivery",
        ))
    return {
        "anomalies": anomalies,
        "sources": {
            "selfHeal": str(self_heal_path) if self_heal_path else "unknown",
            "sendFailures": str(send_failure_path) if send_failure_path else "unknown",
            "stall": "unknown",
        },
    }


def get_control_tower_status(fresh: bool = False) -> dict:
    now = time.time()
    cache_ms = control_cache_ms()
    cached_payload = _CONTROL_CACHE.get("payload")
    if not fresh and cached_payload and ((now * 1000) - float(_CONTROL_CACHE.get("ts") or 0)) < cache_ms:
        return cached_payload  # type: ignore[return-value]

    doctor_lock = get_doctor_lock_status(now)
    log_signals = read_control_log_signals()
    team_os_dir = control_team_os_dir()
    pipelines = get_pipeline_board(team_os_dir=team_os_dir)
    resources = get_resource_status(team_os_dir=team_os_dir, project_root=PROJECT_DIR, office_sessions={}, now=now)
    anomalies = list(log_signals["anomalies"])

    if doctor_lock["status"] == "unknown":
        anomalies.append(control_anomaly(
            "doctor_lock",
            "warning",
            "doctor-lock unknown",
            doctor_lock.get("error") or "doctor-lock source is unavailable",
            doctor_lock.get("sourcePath") or "unknown",
            "doctor-lock",
        ))
    elif doctor_lock["status"] in {"degraded", "stale"} or doctor_lock.get("stale"):
        anomalies.append(control_anomaly(
            "doctor_lock",
            "critical" if doctor_lock["status"] == "degraded" else "warning",
            "doctor-lock stale" if doctor_lock.get("stale") else "doctor-lock degraded",
            doctor_lock.get("error") or f"doctor-lock status={doctor_lock['status']}",
            doctor_lock.get("sourcePath") or "unknown",
            "doctor-lock",
        ))

    for tool in doctor_lock.get("tools", []):
        status = str(tool.get("status") or "")
        if re.search(r"fail|error|degraded|unknown|stale|red", status):
            anomalies.append(control_anomaly(
                "doctor_tool",
                "critical" if re.search(r"fail|error|degraded|red", status) else "warning",
                f"{tool.get('name')} - {status}",
                tool.get("detail") or "doctor-lock tool status requires attention",
                doctor_lock.get("sourcePath") or "unknown",
                f"doctor-tool:{tool.get('name')}",
            ))

    payload = {
        "generatedAt": datetime.fromtimestamp(now).isoformat(),
        "cacheTtlMs": cache_ms,
        "anomalies": anomalies,
        "sources": {
            **log_signals["sources"],
            "doctorLock": "unknown" if doctor_lock["source"] == "unknown" else doctor_lock["sourcePath"],
            "pipelines": pipelines.get("source") or "unknown",
            "resources": resources.get("source") or "unknown",
        },
        "doctorLock": doctor_lock,
        "pipelines": pipelines,
        "resources": resources,
    }
    _CONTROL_CACHE.update({"ts": now * 1000, "payload": payload})
    return payload


def append_collector_log(message: str) -> None:
    COLLECTOR_LOG.parent.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().isoformat(timespec="seconds")
    with COLLECTOR_LOG.open("a", encoding="utf-8") as handle:
        handle.write(f"{timestamp} {message}\n")


def send_enabled() -> bool:
    return os.environ.get("DASHBOARD_SEND_ENABLED", "0") == "1"


def send_targets() -> list[dict]:
    raw = os.environ.get("DASHBOARD_SEND_TARGETS_JSON")
    if not raw:
        return DEFAULT_SEND_TARGETS
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        LOGGER.warning("invalid DASHBOARD_SEND_TARGETS_JSON; using defaults")
        return DEFAULT_SEND_TARGETS
    if not isinstance(parsed, list):
        return DEFAULT_SEND_TARGETS
    targets = []
    for item in parsed:
        if not isinstance(item, dict) or "id" not in item or "label" not in item:
            continue
        targets.append({
            "id": str(item["id"]),
            "label": str(item["label"]),
            "mention": str(item.get("mention", "")),
        })
    return targets or DEFAULT_SEND_TARGETS


def authenticated_user(_: Request) -> str:
    """Pluggable auth hook. R23 leaves the concrete auth method to the exposure layer."""
    return "local"


def relay_message(payload: SendPayload, user: str) -> dict:
    targets = send_targets()
    target = next((item for item in targets if item["id"] == payload.target), None)
    if not target:
        raise HTTPException(status_code=400, detail="unknown target")

    content = f"{SEND_PREFIX} {target.get('mention', '').strip()} {payload.message.strip()}".strip()
    if not send_enabled():
        return {"ok": True, "sent": False, "enabled": False, "preview": content, "user": user}

    webhook_url = os.environ.get("DASHBOARD_DISCORD_WEBHOOK_URL", "").strip()
    if not webhook_url:
        raise HTTPException(status_code=503, detail="send enabled but webhook missing")

    body = json.dumps({"content": content}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        webhook_url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            status = response.status
    except urllib.error.URLError as error:
        raise HTTPException(status_code=502, detail=f"discord relay failed: {error}") from error
    if status >= 400:
        raise HTTPException(status_code=502, detail=f"discord relay returned {status}")
    return {"ok": True, "sent": True, "enabled": True, "target": target["id"], "user": user}


async def collector_loop(state_path: Path, interval: float) -> None:
    while True:
        try:
            state = await asyncio.to_thread(run_once, state_path)
            append_collector_log(f"ok works={len(state.get('works', []))} bots={len(state.get('bots', []))}")
            LOGGER.info("collector wrote %s", state_path)
        except Exception as error:
            append_collector_log(f"error {type(error).__name__}: {error}")
            LOGGER.exception("collector refresh failed")
        await asyncio.sleep(interval)


def create_app(
    state_path: Path = DEFAULT_STATE,
    public_dir: Path = PUBLIC_DIR,
    collector_interval: float | None = DEFAULT_COLLECTOR_INTERVAL,
) -> FastAPI:
    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        task: asyncio.Task[None] | None = None
        if collector_interval and collector_interval > 0:
            task = asyncio.create_task(collector_loop(state_path, collector_interval))
        try:
            yield
        finally:
            if task:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(lifespan=lifespan)

    @app.get("/api/state")
    def get_state() -> JSONResponse:
        return JSONResponse(read_state(state_path))

    @app.get("/api/health")
    def get_health() -> JSONResponse:
        state = read_state(state_path)
        meta = state.get("meta", {})
        return JSONResponse(
            {
                "ok": True,
                "schema_version": meta.get("schema_version"),
                "last_collected_at": meta.get("collected_at"),
                "works": len(state.get("works", [])),
                "bots": len(state.get("bots", [])),
            }
        )

    @app.get("/api/send-config")
    def get_send_config() -> JSONResponse:
        return JSONResponse({"enabled": send_enabled(), "targets": send_targets(), "prefix": SEND_PREFIX})

    @app.post("/api/send")
    async def post_send(payload: SendPayload, request: Request) -> JSONResponse:
        user = authenticated_user(request)
        result = await asyncio.to_thread(relay_message, payload, user)
        return JSONResponse(result)

    @app.get("/api/control")
    def get_control(fresh: int = 0) -> JSONResponse:
        return JSONResponse(get_control_tower_status(fresh=fresh == 1))

    @app.get("/api/demo-data")
    def get_demo_data() -> JSONResponse:
        if not DEMO_DATA.exists():
            raise HTTPException(status_code=404, detail="demo data missing")
        return JSONResponse(json.loads(DEMO_DATA.read_text(encoding="utf-8")))

    if ASSETS_DIR.exists():
        app.mount("/assets", StaticFiles(directory=ASSETS_DIR), name="assets")

    if public_dir.exists():
        app.mount("/static", StaticFiles(directory=public_dir), name="static")

    @app.get("/{filename:path}")
    def public_or_spa(filename: str) -> Response:
        public_file = public_dir / filename
        if public_file.exists() and public_file.is_file():
            return FileResponse(public_file)
        index_path = public_dir / "index.html"
        if index_path.exists():
            return FileResponse(index_path)
        return JSONResponse({"ok": True, "state": "/api/state"})

    @app.get("/")
    def index() -> Response:
        index_path = public_dir / "index.html"
        if index_path.exists():
            return FileResponse(index_path)
        return JSONResponse({"ok": True, "state": "/api/state"})

    return app


app = create_app()


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the agents dashboard.")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--state", type=Path, default=DEFAULT_STATE)
    parser.add_argument("--public", type=Path, default=PUBLIC_DIR)
    parser.add_argument("--collector-interval", type=float, default=DEFAULT_COLLECTOR_INTERVAL)
    parser.add_argument("--no-collector", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO)
    interval = None if args.no_collector else args.collector_interval
    uvicorn.run(create_app(args.state, args.public, interval), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
