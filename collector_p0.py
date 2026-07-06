#!/usr/bin/env python3
"""P0 상태모델 표본 검증 — 실제 회의 폴더 02-progress를 dashboard-state.json으로 파싱.

검증 목표(01-spec §5·§7 P0): 극성 3값(not-started/active/done) + 6단계(계획중/구현중/검수중/
blocked/대기/완료) 모델이 실데이터에서 성립하는가. 명시값 > 추정값(estimated=True 딱지) > 불명.
"""
import json, re, sys, time
from pathlib import Path
from datetime import datetime, timedelta

MEETINGS = Path.home() / "obsidian-ai-vault/AI_Second_Brain/meetings"
STATE_DIR = Path.home() / ".claude-state"

EVENT_RE = re.compile(r"^-?\s*\[(\d{2}:\d{2}(?::\d{2})?)(?:\s*KST)?\]\s*(\w[\w-]*)\s*\|\s*([^|]+?)\s*\|\s*(.*)$")

# 단계 추론 키워드(추정 경로 — 명시 stage 필드가 없으므로 P0에선 전부 estimated)
STAGE_HINTS = [
    ("blocked", ["blocked", "막힘", "대기 게이트", "승인 대기"]),
    ("검수중", ["검수", "검증 중", "리뷰", "verify"]),
    ("대기", ["대기(", "done-waiting", "완주 대기", "대기 전환", "대기 계속", "대기 유지"]),
    ("완료", ["03-outcome", "회의 종료", "outcome 작성"]),
    ("구현중", ["착수", "실행", "진행", "생성 중", "구현", "dispatch", "go"]),
    ("계획중", ["spec", "계획", "설계", "인터뷰"]),
]

def parse_meeting(d: Path):
    prog = d / "02-progress.md"
    if not prog.exists():
        return None
    events = []
    for line in prog.read_text(encoding="utf-8", errors="replace").splitlines():
        m = EVENT_RE.match(line.strip())
        if m:
            ts, bot, status, note = m.groups()
            events.append({"ts": ts, "bot": bot.lower(), "status": status.strip(), "note": note.strip()[:120]})
    if not events:
        return None
    last = events[-1]
    # 단계 추론(전부 추정 — 명시 필드 부재가 P0의 발견사항)
    stage, matched = "구현중", False
    joined = (last["status"] + " " + last["note"]).lower()
    for s, kws in STAGE_HINTS:
        if any(k.lower() in joined for k in kws):
            stage, matched = s, True
            break
    outcome_exists = (d / "03-outcome.md").exists()
    polarity = "done" if outcome_exists else "active"
    if outcome_exists:
        stage = "완료"
    mtime = prog.stat().st_mtime
    stale = (time.time() - mtime) > 6 * 3600
    return {
        "id": d.name,
        "title": d.name.split("-", 3)[-1] if d.name.count("-") >= 3 else d.name,
        "polarity": polarity,
        "stage": stage,
        "estimated": not outcome_exists,  # 03-outcome 외 전부 추론 경로 = 추정 딱지
        "stage_matched_hint": matched,
        "progress": {"events_today": len(events)},
        "participants": sorted({e["bot"] for e in events}),
        "last_activity": last["ts"],
        "last_note": last["note"],
        "stale": stale,
        "workflow": events[-8:],  # 드릴다운용 최근 이벤트
    }

def main():
    cutoff = datetime.now() - timedelta(days=3)
    works = []
    for d in sorted(MEETINGS.iterdir()):
        if not d.is_dir():
            continue
        try:
            dt = datetime.strptime(d.name[:10], "%Y-%m-%d")
        except ValueError:
            continue
        if dt < cutoff:
            continue
        w = parse_meeting(d)
        if w:
            works.append(w)
    bots = {}
    now_h = datetime.now().strftime("%H:%M")
    for w in works:
        for b in w["participants"]:
            bots.setdefault(b, {"id": b, "active_work_ids": []})
            if w["polarity"] == "active":
                bots[b]["active_work_ids"].append(w["id"])
    for b in bots.values():
        n = len(b["active_work_ids"])
        b["status"] = "active" if n else "waiting"
        b["multitask"] = n >= 2
    state = {
        "meta": {"collected_at": datetime.now().isoformat(timespec="seconds"), "schema_version": "p0-1",
                 "proof_class": "live", "source": "meetings/02-progress"},
        "works": works,
        "bots": sorted(bots.values(), key=lambda x: x["id"]),
    }
    out = Path.home() / "code/agents-dashboard/dashboard-state.sample.json"
    out.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"works={len(works)} bots={len(bots)} → {out}")
    for w in works:
        print(f"  {w['id']}: polarity={w['polarity']} stage={w['stage']}(est={w['estimated']},hint={w['stage_matched_hint']}) events={w['progress']['events_today']} last={w['last_activity']} participants={','.join(w['participants'])}")

if __name__ == "__main__":
    main()
