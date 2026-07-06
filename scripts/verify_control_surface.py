#!/usr/bin/env python3
"""Verify the canonical dashboard owns the D/E control and portability surface."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PRIVATE_PATTERNS = ("/Users/", "tofu_mac", "obsidian-ai-vault", "sk-", "ghp_", "xoxb-")


def load_module(name: str, path: Path):
    root = str(ROOT)
    if root not in sys.path:
        sys.path.insert(0, root)
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise AssertionError(f"cannot load module {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def assert_frontend_contract() -> None:
    index = (ROOT / "public" / "index.html").read_text(encoding="utf-8")
    app = (ROOT / "public" / "app.js").read_text(encoding="utf-8")
    css = (ROOT / "public" / "styles.css").read_text(encoding="utf-8")

    assert 'href="/control"' in index, "Control route link missing"
    assert "renderControl" in app, "Control renderer missing"
    assert "fetchControlStatus" in app, "Control API fetcher missing"
    assert ".control-container" in css, "Control CSS missing"
    assert ".control-pipeline-table" in css, "Pipeline board CSS missing"


def assert_demo_contract() -> None:
    demo_path = ROOT / "public" / "demo" / "office-demo.json"
    assert demo_path.exists(), "sanitized demo data missing"
    demo = json.loads(demo_path.read_text(encoding="utf-8"))
    text = json.dumps(demo, ensure_ascii=False)
    assert demo["schema_version"] == 1
    assert demo["name"] == "agent-office-demo"
    assert len(demo["km_workflow"]["progress"]["agents"]) >= 6
    assert len(demo["office_state"]["sessions"]) >= 3
    assert len(demo["replay"]["timeline"]) >= 2
    assert not any(pattern in text for pattern in PRIVATE_PATTERNS), "demo data leaks private material"


def assert_collector_config_contract() -> None:
    roster_path = ROOT / "config" / "bot-roster.json"
    assert roster_path.exists(), "bot roster missing"
    roster = json.loads(roster_path.read_text(encoding="utf-8"))
    slugs = {entry["slug"] for entry in roster}
    assert {"karpathy", "konan", "strange", "geuljaegyeong", "hassabis", "aktofu", "sonseokhee"}.issubset(slugs)

    collectors = ROOT / "collectors"
    for name in ("pipelines.py", "resources.py"):
        assert (collectors / name).exists(), f"collector missing: {name}"
    for name in ("claude_code.py", "meeting_watchdog.py"):
        duplicate = collectors / name
        assert not duplicate.exists(), f"unused Python duplicate collector must be removed: {name}"

    office_collectors = ROOT / "agent-office" / "collectors"
    for name in ("claude-code.js", "meeting-watchdog.js"):
        assert (office_collectors / name).exists(), f"office JS collector missing: {name}"

    roster_duplicate = ROOT / "agent-office" / "config" / "bot-roster.json"
    assert not roster_duplicate.exists(), "agent-office roster duplicate must be removed"
    office_claude = (office_collectors / "claude-code.js").read_text(encoding="utf-8")
    assert "loadBotRoster" in office_claude and "bot-roster.json" in office_claude, "office collector must use shared roster loader"


def assert_control_api_contract() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        tmp_root = Path(tmp)
        state_dir = tmp_root / ".claude-state"
        team_os_dir = tmp_root / ".team-os"
        pipeline_dir = team_os_dir / "pipelines"
        state_dir.mkdir(parents=True)
        pipeline_dir.mkdir(parents=True)

        os.environ["AGENTS_DASHBOARD_CLAUDE_STATE_DIR"] = str(state_dir)
        os.environ["AGENTS_DASHBOARD_TEAM_OS_DIR"] = str(team_os_dir)
        os.environ["AGENTS_DASHBOARD_CONTROL_CACHE_MS"] = "1"
        os.environ["AGENTS_DASHBOARD_VERCEL_PUSH_LOG"] = str(pipeline_dir / "mirror-push.log")

        (state_dir / "doctor-lock.json").write_text(json.dumps({
            "generatedAt": "2026-07-06T00:00:00+09:00",
            "tools": {
                "doctor": {"status": "ok"},
                "dispatch": {"status": "degraded", "detail": "delivery backlog"},
            },
        }), encoding="utf-8")
        (state_dir / "self-heal.log").write_text("fire=True reason=watchdog-restart\n", encoding="utf-8")
        (pipeline_dir / "ak-noon.json").write_text(json.dumps({
            "lastRun": "2026-07-06T02:00:00+09:00",
            "result": "success",
            "nextSlot": "12:00 KST",
            "recent": ["success", "skip", "failed"],
        }), encoding="utf-8")
        (pipeline_dir / "mirror-push.log").write_text(
            "2026-07-06T00:00:00+09:00 vercel deploy success\n"
            "2026-07-06T00:15:00+09:00 mirror push success\n",
            encoding="utf-8",
        )

        server = load_module("dashboard_server_verify", ROOT / "server.py")
        app = server.create_app(
            state_path=tmp_root / "missing-state.json",
            public_dir=ROOT / "public",
            collector_interval=None,
        )
        paths = {getattr(route, "path", "") for route in app.routes}
        assert "/api/control" in paths, "/api/control route missing"

        payload = server.get_control_tower_status(fresh=True)
        assert payload["cacheTtlMs"] == 1
        assert payload["doctorLock"]["status"] in {"degraded", "stale"}
        assert any(tool["name"] == "dispatch" and tool["status"] == "degraded" for tool in payload["doctorLock"]["tools"])
        assert any(item["type"] == "self_heal" for item in payload["anomalies"])
        assert payload["pipelines"]["status"] == "ok"
        assert len(payload["pipelines"]["rows"]) == 5
        assert payload["resources"]["status"] != "unknown"
        assert {item["id"] for item in payload["resources"]["items"]} >= {"bot-gauge", "vercel-pushes", "disk"}


def assert_diff_guard_contract() -> None:
    push_mirror = load_module("push_mirror_verify", ROOT / "scripts" / "push_mirror.py")
    surfaces = {str(item["canonical"]) for item in push_mirror.SOURCE_GUARD_SURFACES}
    expected = {
        "public/pixel-office.js",
        "public/app.js",
        "server.py",
        "collectors",
        "config",
    }
    assert expected.issubset(surfaces), f"diff guard missing surfaces: {expected - surfaces}"


def main() -> None:
    assert_frontend_contract()
    assert_demo_contract()
    assert_collector_config_contract()
    assert_control_api_contract()
    assert_diff_guard_contract()
    print("OK control surface: frontend api collectors demo guard")


if __name__ == "__main__":
    main()
