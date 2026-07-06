# Phase E Build Log

## 2026-07-06 Package Readiness

- Fresh-clone tests no longer depend on the untracked `mirror/` tree. `npm test` verifies tracked source and public package contracts; `npm run test:mirror` verifies generated mirror files after mirror sync.
- Python duplicate collectors removed: `collectors/claude_code.py` and `collectors/meeting_watchdog.py` had no imports. Runtime office activity and meeting-room collection are implemented in `agent-office/collectors/*.js`; Python control collectors remain in `collectors/pipelines.py` and `collectors/resources.py`.
- Roster single source is root config/bot-roster.json. The office collector loads that root file first and only falls back to a local roster when copied into a standalone consumer tree.
- Demo mode is exposed at `/demo`, loads `/api/demo-data`, and falls back to `public/demo/office-demo.json` for fresh installs without live state.
