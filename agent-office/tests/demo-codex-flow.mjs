#!/usr/bin/env node
/**
 * demo-codex-flow.mjs — live simulator for Team Panel Codex bus visualization.
 *
 * Creates a fixture team under .team-os/runtime/demo.codex-flow.<ts>/ and
 * cycles each worker's current_codex_mode over time so the dashboard shows
 * animated edges worker → Codex bus in real-time.
 *
 * Run while agent-office is up:
 *   node agent-office/tests/demo-codex-flow.mjs
 *
 * Then open http://localhost:3747 → Teams tab → pick the demo team.
 */
import { mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..', '.team-os', 'runtime');
const TEAM_ID = `demo.codex-flow.${Date.now()}`;
const TEAM_DIR = resolve(ROOT, TEAM_ID);

const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const workers = [
  { role: 'worker-runtime',   model: 'claude-sonnet-4-6' },
  { role: 'worker-routes',    model: 'claude-sonnet-4-6' },
  { role: 'worker-websocket', model: 'claude-sonnet-4-6' },
];

async function writeTeam() {
  await mkdir(resolve(TEAM_DIR, 'workers'), { recursive: true });
  await mkdir(resolve(TEAM_DIR, 'logs'), { recursive: true });
  const team = {
    schema_version: 1,
    team_id: TEAM_ID,
    name: 'Codex flow demo (live)',
    origin: 'tofu-at',
    created_at: now(),
    completed_at: null,
    nodes: [
      { id: 'lead', role: 'lead', model: 'claude-opus-4-6' },
      ...workers.map((w) => ({ id: w.role, parent_id: 'lead', role: w.role, model: w.model })),
      { id: 'da', parent_id: 'lead', role: 'da', model: 'gpt-5.4' },
    ],
    teammate_mode: 'tmux',
    worker_count: workers.length,
  };
  await writeFile(resolve(TEAM_DIR, 'team.json'), JSON.stringify(team, null, 2));
}

async function writeWorker(role, state) {
  const payload = {
    schema_version: 1,
    role,
    model: workers.find((w) => w.role === role)?.model || 'claude-sonnet-4-6',
    status: state.status || 'running',
    phase: state.phase ?? 2,
    phase_name: state.phase_name || 'EXECUTE',
    current_codex_mode: state.codex || null,
    last_heartbeat: now(),
  };
  await writeFile(resolve(TEAM_DIR, 'workers', `${role}.json`), JSON.stringify(payload, null, 2));
}

async function writeLog(role, msg, level = 'info') {
  const line = JSON.stringify({ ts: now(), level, msg }) + '\n';
  await appendFile(resolve(TEAM_DIR, 'logs', `${role}.log`), line);
}

async function markComplete() {
  const team = JSON.parse(await (await import('node:fs/promises')).readFile(resolve(TEAM_DIR, 'team.json'), 'utf8'));
  team.completed_at = now();
  await writeFile(resolve(TEAM_DIR, 'team.json'), JSON.stringify(team, null, 2));
}

async function main() {
  console.log(`[demo] creating ${TEAM_ID}`);
  await writeTeam();

  // Phase 1 PLAN — all workers plan quickly
  for (const w of workers) {
    await writeWorker(w.role, { phase: 1, phase_name: 'PLAN' });
    await writeLog(w.role, 'Phase 1 PLAN start');
  }
  await sleep(1500);

  // Phase 2 EXECUTE — all 3 start simultaneously so user sees 3 concurrent edges
  console.log('[demo] phase 2: all 3 workers in exec simultaneously');
  for (const w of workers) {
    await writeWorker(w.role, { phase: 2, codex: 'exec' });
    await writeLog(w.role, 'codex exec --full-auto started');
  }
  // Long window to inspect the 3 simultaneous emerald edges
  await sleep(10000);

  // Now diverge: runtime finishes exec, routes goes to review, websocket to rescue — all overlap
  console.log('[demo] diverge: runtime→VERIFY, routes→review, websocket→rescue (all overlap)');
  await writeWorker('worker-runtime', { phase: 3, phase_name: 'VERIFY', codex: null });
  await writeLog('worker-runtime', 'exec output applied, entering VERIFY');

  await writeWorker('worker-routes', { phase: 2, codex: 'review' });
  await writeLog('worker-routes', 'regression suspected, invoking adversarial-review');

  await writeWorker('worker-websocket', { phase: 2, codex: 'rescue' });
  await writeLog('worker-websocket', 'stuck on WebSocket timing, calling codex:rescue');

  // Long window to inspect the simultaneous purple (review) + amber (rescue)
  await sleep(8000);

  // Now routes finishes review, websocket still in rescue
  console.log('[demo] routes done review, websocket still rescuing');
  await writeWorker('worker-routes', { phase: 3, phase_name: 'VERIFY', codex: null });
  await writeLog('worker-routes', 'review concerns resolved, entering VERIFY');
  await sleep(5000);

  // All complete
  console.log('[demo] all VERIFY complete');
  for (const w of workers) {
    await writeWorker(w.role, { phase: 3, phase_name: 'VERIFY', codex: null, status: 'completed' });
    await writeLog(w.role, 'VERIFY passed, Phase 3 done');
  }
  await sleep(1000);

  // DA sweep
  console.log('[demo] DA sweep (xhigh)');
  await writeFile(resolve(TEAM_DIR, 'workers', 'da.json'), JSON.stringify({
    schema_version: 1,
    role: 'da',
    model: 'gpt-5.4',
    status: 'running',
    phase: null,
    phase_name: null,
    current_codex_mode: null,
    last_heartbeat: now(),
  }, null, 2));
  await sleep(2000);

  await markComplete();
  console.log(`[demo] complete: ${TEAM_ID}`);
  console.log('[demo] team remains in runtime dir. To clean: rm -rf', TEAM_DIR);
}

main().catch((err) => { console.error(err); process.exit(1); });
