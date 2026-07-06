/**
 * @fileoverview WebSocket server + chokidar file watcher for team-runtime.
 *
 * Attaches to a `ws.WebSocketServer` instance and watches the `.team-os/runtime`
 * directory for JSON/log changes, broadcasting structured events to subscribed clients.
 *
 * Supported inbound message types (client → server):
 *   - `subscribe`     — subscribe to events for a specific team_id
 *   - `unsubscribe`   — unsubscribe from a specific team_id
 *   - `subscribe_all` — receive events for all teams
 *
 * Supported outbound event types (server → client):
 *   - `subscription.ready`  — acknowledgement that a subscribe request is active
 *   - `team.spawned`        — team.json created/updated (not completed)
 *   - `team.completed`      — team.json updated with completed_at
 *   - `worker.phase_change` — worker JSON updated (phase/phase_name changed)
 *   - `worker.status_change`— worker JSON updated (status changed)
 *   - `worker.log`          — batched log lines from a worker's .log file
 *
 * @module team-websocket
 */
const chokidar = require('chokidar');
const fs = require('fs/promises');
const path = require('path');
const runtime = require('./team-runtime');

const DEFAULT_ROOT = path.join(__dirname, '..', '..', '.team-os', 'runtime');
const LOG_BATCH_MS = 100;

/**
 * Attaches team-runtime event broadcasting to an existing WebSocketServer.
 *
 * Registers connection/message handlers on `wss`, starts a chokidar watcher
 * on the runtime root directory, and returns control handles so the caller can
 * emit events manually or shut everything down cleanly.
 *
 * @param {import('ws').WebSocketServer} wss - ws module WebSocketServer instance to attach to.
 * @param {Object} [options]
 * @param {string} [options.runtimeRoot] - Absolute path to the team-runtime directory.
 *   Defaults to `<repo-root>/.team-os/runtime`.
 * @param {number} [options.logBatchMs=100] - Interval in milliseconds for flushing
 *   batched worker log lines as `worker.log` events.
 * @param {number} [options.teamScanMs=1000] - Fallback interval for scanning
 *   team manifests so clients still receive `team.spawned` if the filesystem
 *   watcher misses the first add event.
 * @returns {{ watcher: import('chokidar').FSWatcher, ready: Promise<void>, emit: Function, close: Function }}
 *   - `watcher`: the chokidar FSWatcher instance (for external lifecycle management).
 *   - `ready`: resolves after chokidar has completed its initial scan.
 *   - `emit(teamId, event)`: broadcast a structured event object to all subscribers of `teamId`.
 *   - `close()`: stops the batch timer and closes the file watcher; returns a Promise.
 */
function setupTeamsWebSocket(wss, { runtimeRoot, logBatchMs = LOG_BATCH_MS, teamScanMs = 1000 } = {}) {
  const root = runtimeRoot || DEFAULT_ROOT;
  const subs = new Map();      // team_id -> Set<ws>
  const subsAll = new Set();   // ws subscribed to all teams
  const teamManifestVersions = new Map(); // team_id -> completed_at marker

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (msg.type === 'subscribe' && msg.team_id) {
        if (!runtime.ID_REGEX.test(msg.team_id)) return;
        if (!subs.has(msg.team_id)) subs.set(msg.team_id, new Set());
        subs.get(msg.team_id).add(ws);
        sendControl(ws, { type: 'subscription.ready', scope: 'team', team_id: msg.team_id });
      } else if (msg.type === 'unsubscribe' && msg.team_id) {
        subs.get(msg.team_id)?.delete(ws);
      } else if (msg.type === 'subscribe_all') {
        subsAll.add(ws);
        sendControl(ws, { type: 'subscription.ready', scope: 'all' });
      }
    });
    ws.on('close', () => {
      for (const set of subs.values()) set.delete(ws);
      subsAll.delete(ws);
    });
    ws.on('error', () => {
      for (const set of subs.values()) set.delete(ws);
      subsAll.delete(ws);
    });
  });

  function sendControl(ws, event) {
    if (ws.readyState === 1) ws.send(JSON.stringify(event));
  }

  /**
   * Broadcasts a serialised event to all WebSocket clients subscribed to `teamId`
   * and to any clients subscribed via `subscribe_all`.
   *
   * @param {string} teamId - Team identifier used to route to targeted subscribers.
   * @param {Object} event  - Structured event object; will be JSON-serialised before sending.
   */
  function emit(teamId, event) {
    const msg = JSON.stringify(event);
    const team = subs.get(teamId);
    if (team) for (const ws of team) if (ws.readyState === 1) ws.send(msg);
    for (const ws of subsAll) if (ws.readyState === 1) ws.send(msg);
  }

  // === log line batching ===
  const logBuffer = new Map();  // "teamId:role" -> [lines]
  const batchTimer = setInterval(() => {
    for (const [key, lines] of logBuffer.entries()) {
      if (!lines || lines.length === 0) continue;
      const [teamId, role] = key.split(':');
      for (const l of lines) {
        emit(teamId, {
          type: 'worker.log',
          team_id: teamId,
          role,
          line: l.msg || '',
          level: l.level || 'info',
          at: l.ts || new Date().toISOString(),
        });
      }
      logBuffer.set(key, []);
    }
  }, logBatchMs);

  const teamScanTimer = teamScanMs > 0 ? setInterval(() => {
    scanTeamManifests();
  }, teamScanMs) : null;
  if (teamScanTimer?.unref) teamScanTimer.unref();

  // === file watcher ===
  const watcher = chokidar.watch(root, {
    ignoreInitial: true,
    persistent: true,
    depth: 4,
    awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 20 },
  });
  const ready = new Promise((resolve) => watcher.once('ready', resolve));

  watcher.on('add', (p) => handlePath(p));
  watcher.on('change', (p) => handlePath(p));
  watcher.on('error', () => { /* swallow; chokidar may emit on teardown */ });

  /**
   * Handles a chokidar `add`/`change` event for a file under the runtime root.
   *
   * Dispatches to the appropriate emit call based on which file changed:
   * - `<teamId>/team.json`          → `team.spawned` or `team.completed`
   * - `<teamId>/workers/<role>.json` → `worker.phase_change` + `worker.status_change`
   * - `<teamId>/logs/<role>.log`     → buffers last-5 lines for `worker.log` batch flush
   *
   * @param {string} p - Absolute file path reported by chokidar.
   * @returns {Promise<void>}
   */
  async function handlePath(p) {
    const rel = path.relative(root, p);
    const parts = rel.split(path.sep);
    const teamId = parts[0];
    if (!teamId || !runtime.ID_REGEX.test(teamId)) return;

    if (parts[1] === 'team.json') {
      try {
        const team = await runtime.readTeam(teamId, root);
        const nextVersion = teamManifestVersion(team);
        if (teamManifestVersions.get(teamId) === nextVersion) return;
        rememberTeamManifest(teamId, team);
        emit(teamId, {
          type: team.completed_at ? 'team.completed' : 'team.spawned',
          team_id: teamId,
          at: new Date().toISOString(),
        });
      } catch {}
    } else if (parts[1] === 'workers' && parts[2]) {
      const role = parts[2].replace(/\.json$/, '');
      if (!runtime.ID_REGEX.test(role)) return;
      try {
        const w = await runtime.readWorker(teamId, role, root);
        emit(teamId, {
          type: 'worker.phase_change',
          team_id: teamId,
          role,
          phase: w.phase,
          phase_name: w.phase_name,
          codex_mode: w.current_codex_mode || null,
          at: w.last_heartbeat || new Date().toISOString(),
        });
        emit(teamId, {
          type: 'worker.status_change',
          team_id: teamId,
          role,
          status: w.status,
          at: w.last_heartbeat || new Date().toISOString(),
        });
      } catch {}
    } else if (parts[1] === 'logs' && parts[2]) {
      const role = parts[2].replace(/\.log$/, '');
      if (!runtime.ID_REGEX.test(role)) return;
      try {
        const raw = await fs.readFile(p, 'utf8');
        const lines = raw.trim().split('\n').slice(-5).filter(Boolean).map((l) => {
          try { return JSON.parse(l); } catch { return { ts: null, level: 'info', msg: l }; }
        });
        const key = `${teamId}:${role}`;
        const buf = logBuffer.get(key) || [];
        for (const l of lines) buf.push(l);
        logBuffer.set(key, buf);
      } catch {}
    }
  }

  function rememberTeamManifest(teamId, team) {
    const version = teamManifestVersion(team);
    teamManifestVersions.set(teamId, version);
    return version;
  }

  function teamManifestVersion(team) {
    return team && team.completed_at ? String(team.completed_at) : 'active';
  }

  async function scanTeamManifests() {
    let entries;
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch {
      return;
    }

    await Promise.all(entries
      .filter((entry) => entry.isDirectory() && runtime.ID_REGEX.test(entry.name))
      .map(async (entry) => {
        try {
          const team = await runtime.readTeam(entry.name, root);
          const nextVersion = teamManifestVersion(team);
          if (teamManifestVersions.get(entry.name) === nextVersion) return;
          rememberTeamManifest(entry.name, team);
          emit(entry.name, {
            type: team.completed_at ? 'team.completed' : 'team.spawned',
            team_id: entry.name,
            at: new Date().toISOString(),
          });
        } catch {
          // A team directory may exist before team.json is complete.
        }
      }));
  }

  /**
   * Stops the log-batch interval timer and closes the chokidar file watcher.
   *
   * @returns {Promise<void>} Resolves when the watcher has fully closed.
   */
  function close() {
    clearInterval(batchTimer);
    if (teamScanTimer) clearInterval(teamScanTimer);
    return watcher.close();
  }

  return { watcher, ready, emit, close };
}

module.exports = { setupTeamsWebSocket };
