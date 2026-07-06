# Agents Dashboard

Live dashboard for agent work state, office activity, board views, workload, and control snapshots.

## Install

```bash
npm install
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm run serve
```

Open `http://127.0.0.1:8787/office` for the office view, or `http://127.0.0.1:8787/demo` for a portable demo snapshot.

## Demo Mode

The `/demo` route fetches sanitized sample data from `/api/demo-data`. If the API is unavailable, the browser falls back to `public/demo/office-demo.json`, so a fresh local install can still preview the office, event stream, board, workload, and replay controls without private state.

## Collector Structure

- `collectors/pipelines.py` and `collectors/resources.py` feed the Python control surface used by `server.py`.
- `agent-office/collectors/*.js` contains the runtime office hook and meeting-room adapters used by the office server.
- The old Python hook duplicates were removed because no runtime code imported them; the JS adapters are the active implementation.
- The bot roster single source is `config/bot-roster.json`. Office code loads that root roster first, with a local fallback only for standalone consumer copies.

## Test Commands

```bash
npm test
npm run test:mirror
```

`npm test` is fresh-clone safe after completing the Install steps above (Node dependencies plus the Python virtualenv), and checks only tracked source, sample data, and documentation contracts. `npm run test:mirror` checks generated mirror files after `scripts/push_mirror.py` has produced or synced the `mirror/` tree.

## Public Build Notes

- UI language policy: keep operator-facing dashboard labels in Korean, and use neutral role labels such as `operator` or `운영자` instead of person-specific names.
- Data freshness policy: production `main` carries bundled snapshots on the main deployment cadence, currently about 15 minutes. The `data` branch ticker can publish sanitized `state.json` and `control-snapshot.json` every 90 seconds; browser raw fetch activates when the mirror repository is public/readable, with bundled snapshots as fallback.
- Local paths and private machine roots must be scrubbed from public artifacts before mirror push.
