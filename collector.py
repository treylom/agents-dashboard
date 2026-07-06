#!/usr/bin/env python3
"""Collect live meeting/dashboard state from vault progress logs and watchdog manifests."""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import yaml


PROJECT_DIR = Path(__file__).resolve().parent
MEETINGS_DIR = Path.home() / "obsidian-ai-vault/AI_Second_Brain/meetings"
STATE_DIR = Path.home() / ".claude-state"
DEFAULT_OUT = PROJECT_DIR / "dashboard-state.json"
RECENT_ACTIVITY_MINUTES = 120
# D3(카파시 dispatch 2026-07-03 — agent-office 실조작 감사): active-meeting 참여만으로
# "waiting" 판정하면 회의 밖 상시작업(hermes 파이프라인·문안 검토 등)이 전부 부재중으로 뜬다.
# active/done 불문 전 회의의 마지막 라인 작성자+파일 mtime 을 2차 신호로 반영해 보정.
RECENT_GLOBAL_ACTIVITY_MINUTES = 45
HIGHLIGHT_EVENT_LIMIT = 50
HIGHLIGHT_EVENT_DEDUPE_MINUTES = 5

# 3차 신호(카파시 2026-07-03 추가 요청): 봇 tmux 세션의 session_activity — 회의 파일에
# 안 남는 터미널 실작업(상시 파이프라인 등)까지 커버. 같은 맥미니라 비용 0(subprocess만).
BOT_TMUX_SESSIONS = {
    "karpathy": "karpathy",
    "konan": "konan",
    "strange": "strange",
    "geuljaegyeong": "gjk",
    "aktofu": "aktofu",
    "sonseokhee": "sonseokhee",
    "hassabis": "hs",
}


def tmux_session_activity_minutes(session: str) -> int | None:
    try:
        result = subprocess.run(
            ["/opt/homebrew/bin/tmux", "display-message", "-p", "-t", session, "#{session_activity}"],
            capture_output=True, text=True, timeout=3,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    try:
        activity_epoch = int(result.stdout.strip())
    except ValueError:
        return None
    return int((time.time() - activity_epoch) / 60)


def tmux_last_seen_minutes() -> dict[str, int]:
    seen: dict[str, int] = {}
    for bot_id, session in BOT_TMUX_SESSIONS.items():
        minutes = tmux_session_activity_minutes(session)
        if minutes is not None:
            seen[bot_id] = minutes
    return seen

EVENT_RE = re.compile(
    r"^-?\s*\[(\d{2}:\d{2}(?::\d{2})?)(?:\s*KST)?\]\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.*)$"
)

STAGE_HINTS = [
    ("blocked", ["blocked", "막힘", "대기 게이트", "승인 대기"]),
    ("검수중", ["검수", "검증 중", "리뷰", "verify", "green"]),
    ("대기", ["대기(", "done-waiting", "완주 대기", "대기 전환", "대기 계속", "대기 유지", "hook 종료", "hook 재독", "confirm 확인"]),
    ("완료", ["03-outcome", "회의 종료", "outcome 작성", "완료"]),
    ("구현중", ["착수", "실행", "진행", "생성 중", "구현", "dispatch", "go"]),
    ("계획중", ["spec", "계획", "설계", "인터뷰"]),
]

BOT_ALIASES = {
    "konan": "konan",
    "conan": "konan",
    "코난": "konan",
    "명탐정코난": "konan",
    "karpathy": "karpathy",
    "카파시": "karpathy",
    "andrej": "karpathy",
    "sonseokhee": "sonseokhee",
    "son": "sonseokhee",
    "손석희": "sonseokhee",
    "strange": "strange",
    "doctorstrange": "strange",
    "닥터스트레인지": "strange",
    "스트레인지": "strange",
    "geuljaegyeong": "geuljaegyeong",
    "jaegyeong": "geuljaegyeong",
    "gjk": "geuljaegyeong",
    "글재경": "geuljaegyeong",
    "재경": "geuljaegyeong",
    "aktofu": "aktofu",
    "ak-tofu": "aktofu",
    "ak_tofu": "aktofu",
    "아크토푸": "aktofu",
    "hassabis": "hassabis",
    "허사비스": "hassabis",
}


def normalize_bot(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return "unknown"
    name = re.sub(r"\([^)]*\)", "", raw.split(":", 1)[0]).strip()
    key = re.sub(r"[\s._-]+", "", name.lower())
    return BOT_ALIASES.get(key, BOT_ALIASES.get(name.lower(), name.lower()))


def infer_stage(status: str, note: str, outcome_exists: bool) -> tuple[str, bool]:
    if outcome_exists:
        return "완료", False
    joined = f"{status} {note}".lower()
    for stage, keywords in STAGE_HINTS:
        if any(keyword.lower() in joined for keyword in keywords):
            return stage, True
    return "구현중", False


def read_events(progress_path: Path) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for line in progress_path.read_text(encoding="utf-8", errors="replace").splitlines():
        match = EVENT_RE.match(line.strip())
        if not match:
            continue
        ts, bot, status, note = match.groups()
        bot_id = normalize_bot(bot)
        events.append(
            {
                "ts": ts,
                "bot": bot_id,
                "bot_raw": bot.strip(),
                "status": status.strip(),
                "note": note.strip()[:240],
            }
        )
    return events


def parse_meeting(meeting_dir: Path) -> dict[str, Any] | None:
    progress_path = meeting_dir / "02-progress.md"
    if not progress_path.exists():
        return None
    events = read_events(progress_path)
    if not events:
        return None

    last = events[-1]
    outcome_exists = (meeting_dir / "03-outcome.md").exists()
    stage, matched = infer_stage(last["status"], last["note"], outcome_exists)
    mtime = progress_path.stat().st_mtime
    activity_age_minutes = int((time.time() - mtime) / 60)
    stale = (time.time() - mtime) > 6 * 3600

    return {
        "id": meeting_dir.name,
        "title": meeting_dir.name.split("-", 3)[-1] if meeting_dir.name.count("-") >= 3 else meeting_dir.name,
        "polarity": "done" if outcome_exists else "active",
        "stage": stage,
        "estimated": not outcome_exists,
        "stage_matched_hint": matched,
        "progress": {"events_today": len(events)},
        "participants": sorted({event["bot"] for event in events}),
        "last_activity": last["ts"],
        "last_bot": last["bot"],
        "last_note": last["note"],
        "activity_age_minutes": activity_age_minutes,
        "stale": stale,
        "progress_path": str(progress_path),
        "workflow": events[-8:],
    }


def event_minutes(event: dict[str, Any]) -> int | None:
    ts = str(event.get("ts") or "")
    match = re.match(r"^(\d{2}):(\d{2})", ts)
    if not match:
        return None
    return int(match.group(1)) * 60 + int(match.group(2))


def recent_active_participants(work: dict[str, Any]) -> set[str]:
    if work.get("polarity") != "active":
        return set()
    if int(work.get("activity_age_minutes") or 0) > RECENT_ACTIVITY_MINUTES:
        return set()

    workflow = work.get("workflow") or []
    latest = max((event_minutes(event) for event in workflow), default=None)
    if latest is None:
        return set(work.get("participants") or [])

    recent: set[str] = set()
    for event in workflow:
        minutes = event_minutes(event)
        if minutes is None:
            continue
        delta = (latest - minutes) % (24 * 60)
        if delta <= RECENT_ACTIVITY_MINUTES:
            recent.add(normalize_bot(event.get("bot")))
    return recent


def work_event_datetime(work: dict[str, Any], event: dict[str, Any]) -> datetime | None:
    try:
        base_date = datetime.strptime(str(work.get("id", ""))[:10], "%Y-%m-%d")
    except ValueError:
        return None
    match = re.match(r"^(\d{2}):(\d{2})(?::(\d{2}))?", str(event.get("ts") or ""))
    if not match:
        return None
    hour, minute, second = match.groups()
    return base_date.replace(hour=int(hour), minute=int(minute), second=int(second or 0))


def compact_event_label(value: Any, fallback: str = "") -> str:
    text = re.sub(r"\s+", " ", str(value or fallback or "")).strip()
    return text[:160]


def event_ref(work: dict[str, Any], event: dict[str, Any], event_type: str, suffix: str = "") -> str:
    bits = [event_type, str(work.get("id") or "work"), str(event.get("ts") or "")]
    if suffix:
        bits.append(suffix)
    return ":".join(bits)


def highlight_candidates_for_work(work: dict[str, Any]) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    workflow = list(work.get("workflow") or [])
    if not workflow:
        return candidates

    is_meeting = len(work.get("participants") or []) >= 2 or "meeting" in str(work.get("id") or "").lower()
    last_event = workflow[-1]
    last_dt = work_event_datetime(work, last_event) or datetime.fromtimestamp(time.time())
    work_title = str(work.get("title") or work.get("id") or "work")

    if is_meeting and work.get("polarity") == "active":
        candidates.append({
            "ts": last_dt.isoformat(timespec="seconds"),
            "type": "meeting_start",
            "bot": last_event.get("bot") or "",
            "label": compact_event_label(f"회의 시작 · {work_title}"),
            "ref": f"meeting:{work.get('id')}",
        })
    elif is_meeting and work.get("polarity") == "done":
        candidates.append({
            "ts": last_dt.isoformat(timespec="seconds"),
            "type": "meeting_end",
            "bot": last_event.get("bot") or "",
            "label": compact_event_label(f"회의 종료 · {work_title}"),
            "ref": f"meeting:{work.get('id')}",
        })

    for event in workflow:
        dt = work_event_datetime(work, event)
        if not dt:
            continue
        status = str(event.get("status") or "")
        note = str(event.get("note") or "")
        text = f"{status} {note}"
        bot = normalize_bot(event.get("bot"))

        if re.search(r"(완료|완료 확인|completion|green|마감|종결)", text, re.IGNORECASE):
            candidates.append({
                "ts": dt.isoformat(timespec="seconds"),
                "type": "completion_report",
                "bot": bot,
                "label": compact_event_label(note or status or "완료 보고"),
                "ref": event_ref(work, event, "completion", bot),
            })

        if re.search(r"((?:operator|운영자).*(대기|확인|승인|입력)|needs_input|대기.*(?:operator|운영자))", text, re.IGNORECASE):
            candidates.append({
                "ts": dt.isoformat(timespec="seconds"),
                "type": "needs_input",
                "bot": bot,
                "label": compact_event_label(note or "운영자 대기"),
                "ref": event_ref(work, event, "needs-input", bot),
            })

        if re.search(r"(stall|stale|blocked|블로커|막힘|미진입|응답 없음|정지)", text, re.IGNORECASE):
            candidates.append({
                "ts": dt.isoformat(timespec="seconds"),
                "type": "stall",
                "bot": bot,
                "label": compact_event_label(note or status or "stall"),
                "ref": event_ref(work, event, "stall", bot),
            })

        if re.search(r"(복구|해소|recovery|회복|green)", text, re.IGNORECASE) and re.search(r"(stall|blocked|막힘|정지|미진입|red|fail)", text, re.IGNORECASE):
            candidates.append({
                "ts": dt.isoformat(timespec="seconds"),
                "type": "recovery",
                "bot": bot,
                "label": compact_event_label(note or status or "복구"),
                "ref": event_ref(work, event, "recovery", bot),
            })

        large_count = re.search(r"(\d{2,4})\s*(?:files?|파일|개)", text, re.IGNORECASE)
        if re.search(r"(대형\s*커밋|large\s*commit)", text, re.IGNORECASE) or (large_count and int(large_count.group(1)) >= 30):
            candidates.append({
                "ts": dt.isoformat(timespec="seconds"),
                "type": "large_commit",
                "bot": bot,
                "label": compact_event_label(note or status or "대형 커밋"),
                "ref": event_ref(work, event, "large-commit", bot),
            })

    return candidates


def dedupe_highlight_events(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    sorted_events = sorted(events, key=lambda item: item.get("ts") or "", reverse=True)
    kept: list[dict[str, Any]] = []
    seen: dict[tuple[str, str], datetime] = {}

    for event in sorted_events:
        key = (str(event.get("type") or ""), str(event.get("ref") or ""))
        try:
            event_time = datetime.fromisoformat(str(event.get("ts")))
        except ValueError:
            event_time = datetime.fromtimestamp(0)
        last = seen.get(key)
        if last and abs((last - event_time).total_seconds()) <= HIGHLIGHT_EVENT_DEDUPE_MINUTES * 60:
            continue
        seen[key] = event_time
        kept.append(event)
        if len(kept) >= HIGHLIGHT_EVENT_LIMIT:
            break
    return kept


def collect_highlight_events(works: list[dict[str, Any]]) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    for work in works:
        candidates.extend(highlight_candidates_for_work(work))
    return dedupe_highlight_events(candidates)


def discord_link(thread_id: Any) -> str | None:
    if thread_id in (None, ""):
        return None
    guild_id = os.environ.get("DISCORD_GUILD_ID", "@me")
    return f"https://discord.com/channels/{guild_id}/{thread_id}"


def parse_participants(value: Any) -> list[str]:
    if value in (None, "", "null"):
        return []
    if isinstance(value, list):
        return sorted({normalize_bot(item) for item in value})
    return sorted({normalize_bot(part.strip()) for part in str(value).split(",") if part.strip()})


def load_watchdogs() -> dict[str, dict[str, Any]]:
    manifests: dict[str, dict[str, Any]] = {}
    for path in sorted(STATE_DIR.glob("meeting-watchdog-*.yaml")):
        try:
            data = yaml.safe_load(path.read_text(encoding="utf-8", errors="replace")) or {}
        except yaml.YAMLError:
            continue
        if not isinstance(data, dict):
            continue
        progress_path = data.get("progress_path")
        if not progress_path:
            continue
        manifest = {
            "manifest_path": str(path),
            "blocked_on": data.get("blocked_on"),
            "done_participants": parse_participants(data.get("done_participants")),
            "tasks_total": data.get("tasks_total"),
            "tasks_done": data.get("tasks_done"),
            "status": data.get("status"),
            "goal": data.get("goal"),
            "thread_id": str(data["thread_id"]) if data.get("thread_id") is not None else None,
            "progress_path": str(Path(str(progress_path)).expanduser()),
        }
        manifest["discord_url"] = discord_link(manifest["thread_id"])
        manifests[manifest["progress_path"]] = manifest
    return manifests


def merge_watchdog(work: dict[str, Any], watchdog: dict[str, Any] | None) -> None:
    if not watchdog:
        return
    work["watchdog"] = watchdog
    for key in (
        "blocked_on",
        "done_participants",
        "tasks_total",
        "tasks_done",
        "status",
        "goal",
        "thread_id",
        "discord_url",
    ):
        work[key] = watchdog.get(key)
    if watchdog.get("status") == "blocked" or watchdog.get("blocked_on"):
        work["stage"] = "blocked"
        work["polarity"] = "active"
        work["estimated"] = False


def collect_state() -> dict[str, Any]:
    watchdogs = load_watchdogs()
    cutoff = datetime.now() - timedelta(days=3)
    works: list[dict[str, Any]] = []

    for meeting_dir in sorted(MEETINGS_DIR.iterdir()):
        if not meeting_dir.is_dir():
            continue
        try:
            meeting_date = datetime.strptime(meeting_dir.name[:10], "%Y-%m-%d")
        except ValueError:
            continue
        if meeting_date < cutoff:
            continue
        work = parse_meeting(meeting_dir)
        if not work:
            continue
        merge_watchdog(work, watchdogs.get(work["progress_path"]))
        works.append(work)

    bots: dict[str, dict[str, Any]] = {}
    # D3 2차 신호: 회의 polarity 무관 전수 스캔 — 봇별 "가장 최근 라인을 쓴 회의"의 mtime 나이.
    # done 회의라도 그 회의의 마지막 작성자가 방금 썼다면(예: 완료 직후 보고) 그 순간엔 awake였다는 뜻.
    global_last_seen_minutes: dict[str, int] = {}
    for work in works:
        bot_id = work.get("last_bot")
        if not bot_id:
            continue
        age = work.get("activity_age_minutes")
        if age is None:
            continue
        prev = global_last_seen_minutes.get(bot_id)
        if prev is None or age < prev:
            global_last_seen_minutes[bot_id] = age

    tmux_seen = tmux_last_seen_minutes()

    for work in works:
        recent_participants = recent_active_participants(work)
        for bot_id in work["participants"]:
            bot = bots.setdefault(bot_id, {"id": bot_id, "active_work_ids": [], "done_work_ids": []})
            if work["polarity"] == "active" and bot_id in recent_participants:
                bot["active_work_ids"].append(work["id"])
            else:
                bot["done_work_ids"].append(work["id"])
        for bot_id in work.get("done_participants") or []:
            bot = bots.setdefault(bot_id, {"id": bot_id, "active_work_ids": [], "done_work_ids": []})
            if work["id"] not in bot["done_work_ids"]:
                bot["done_work_ids"].append(work["id"])

    # tmux 신호는 회의 참여 여부와 무관 — 세션 있는 모든 봇을 bots dict 에 우선 등록
    for bot_id in BOT_TMUX_SESSIONS:
        bots.setdefault(bot_id, {"id": bot_id, "active_work_ids": [], "done_work_ids": []})

    for bot in bots.values():
        active_count = len(bot["active_work_ids"])
        global_age = global_last_seen_minutes.get(bot["id"])
        tmux_age = tmux_seen.get(bot["id"])
        recently_active_globally = global_age is not None and global_age <= RECENT_GLOBAL_ACTIVITY_MINUTES
        recently_active_tmux = tmux_age is not None and tmux_age <= RECENT_GLOBAL_ACTIVITY_MINUTES
        bot["status"] = "active" if (active_count or recently_active_globally or recently_active_tmux) else "waiting"
        bot["status_estimated"] = active_count == 0 and (recently_active_globally or recently_active_tmux)
        bot["status_signal"] = (
            "meeting" if active_count else
            "tmux" if recently_active_tmux else
            "vault_recent" if recently_active_globally else
            "none"
        )
        bot["multitask"] = active_count >= 2

    return {
        "meta": {
            "collected_at": datetime.now().isoformat(timespec="seconds"),
            "schema_version": "p1-1",
            "proof_class": "live",
            "source": "meetings/02-progress + meeting-watchdog manifests",
        },
        "works": works,
        "bots": sorted(bots.values(), key=lambda item: item["id"]),
        "office_state": {
            "events": collect_highlight_events(works),
        },
    }


def write_atomic(state: dict[str, Any], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_name(f".{out_path.name}.tmp")
    tmp_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, out_path)


def run_once(out_path: Path) -> dict[str, Any]:
    state = collect_state()
    write_atomic(state, out_path)
    return state


def main() -> None:
    parser = argparse.ArgumentParser(description="Collect agents dashboard state.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="collect once and exit")
    mode.add_argument("--daemon", action="store_true", help="collect repeatedly")
    parser.add_argument("--interval", type=float, default=10.0, help="daemon interval in seconds")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output dashboard-state.json path")
    args = parser.parse_args()

    if args.daemon:
        while True:
            state = run_once(args.out)
            print(f"works={len(state['works'])} bots={len(state['bots'])} -> {args.out}", flush=True)
            time.sleep(args.interval)
        return

    state = run_once(args.out)
    print(f"works={len(state['works'])} bots={len(state['bots'])} -> {args.out}")


if __name__ == "__main__":
    main()
