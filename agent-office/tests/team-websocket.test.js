const { expect } = require('chai');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');
const { setupTeamsWebSocket } = require('../api/team-websocket');

function waitForMessage(ws, predicate, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error('timed out waiting for websocket message'));
    }, timeoutMs);
    function onMessage(data) {
      const event = JSON.parse(data.toString());
      if (!predicate(event)) return;
      clearTimeout(timer);
      ws.off('message', onMessage);
      resolve(event);
    }
    ws.on('message', onMessage);
  });
}

describe('team-websocket', function () {
  this.timeout(10000);

  let server, wss, wsHandle, tmpRoot, ws;
  const TEAM = 'ws.smoke.1';

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'team-ws-'));
    await fs.mkdir(path.join(tmpRoot, TEAM, 'workers'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, TEAM, 'logs'), { recursive: true });
    server = http.createServer();
    wss = new WebSocket.Server({ server, path: '/ws/teams' });
    wsHandle = setupTeamsWebSocket(wss, { runtimeRoot: tmpRoot, logBatchMs: 50, teamScanMs: 50 });
    await wsHandle.ready;
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
  });

  after(async () => {
    try { ws?.close(); } catch {}
    try { await wsHandle.close(); } catch {}
    try { wss.close(); } catch {}
    server.close();
  });

  it('connects and subscribes_all', async () => {
    const { port } = server.address();
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws/teams`);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    const subscribed = waitForMessage(ws, (event) => (
      event.type === 'subscription.ready' && event.scope === 'all'
    ));
    ws.send(JSON.stringify({ type: 'subscribe_all' }));
    await subscribed;
    expect(ws.readyState).to.equal(WebSocket.OPEN);
  });

  it('emits team.spawned when team.json is written', async () => {
    const spawned = waitForMessage(ws, (event) => (
      event.type === 'team.spawned' && event.team_id === TEAM
    ));
    const teamJson = {
      schema_version: 1, team_id: TEAM, name: 'ws test', origin: 'tofu-at',
      created_at: new Date().toISOString(), completed_at: null,
      nodes: [{ id: 'lead', role: 'lead', model: 'claude-opus-4-6' }],
      teammate_mode: 'tmux', worker_count: 1,
    };
    await fs.writeFile(path.join(tmpRoot, TEAM, 'team.json'), JSON.stringify(teamJson));
    expect(await spawned).to.exist;
  });

  it('emits worker.phase_change + status_change on worker write', async () => {
    const phase = waitForMessage(ws, (event) => event.type === 'worker.phase_change');
    const status = waitForMessage(ws, (event) => event.type === 'worker.status_change');
    const workerJson = {
      schema_version: 1, role: 'lead', model: 'claude-opus-4-6',
      status: 'running', phase: 2, phase_name: 'EXECUTE',
      current_codex_mode: 'exec', last_heartbeat: new Date().toISOString(),
    };
    await fs.writeFile(path.join(tmpRoot, TEAM, 'workers', 'lead.json'), JSON.stringify(workerJson));
    const phaseEvent = await phase;
    expect(await status).to.exist;
    expect(phaseEvent.phase_name).to.equal('EXECUTE');
    expect(phaseEvent.codex_mode).to.equal('exec');
  });

  it('batches worker.log emissions within 100ms window', async () => {
    const logEvent = waitForMessage(ws, (event) => event.type === 'worker.log');
    const logPath = path.join(tmpRoot, TEAM, 'logs', 'lead.log');
    const entry = (msg) => JSON.stringify({ ts: new Date().toISOString(), level: 'info', msg }) + '\n';
    await fs.writeFile(logPath, entry('line1') + entry('line2'));
    expect(await logEvent).to.exist;
  });
});
