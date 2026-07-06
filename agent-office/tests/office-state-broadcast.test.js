const { expect } = require('chai');
const fs = require('fs/promises');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { loadBotRoster, normalizeClaudeHookPayload } = require('../collectors/claude-code');
const { getActiveMeetingRooms } = require('../collectors/meeting-watchdog');
const botRoster = loadBotRoster();

const repoRoot = path.resolve(__dirname, '..');
const fixtureCwd = path.join('/workspace', 'ai-second-brain');

function waitForServer(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 8000);
    child.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('Agent Office Dashboard')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      if (text.includes('Error: Port') || text.includes('Server error')) {
        clearTimeout(timer);
        reject(new Error(text));
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited before ready: ${code}`));
    });
  });
}

function openSSE(port) {
  const events = [];
  let buffer = '';
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const req = http.get({ hostname: '127.0.0.1', port, path: '/events' }, (res) => {
    res.setEncoding('utf8');
    resolveReady();
    res.on('data', (chunk) => {
      buffer += chunk;
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        const line = part.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        events.push(JSON.parse(line.slice(6)));
      }
    });
  });
  req.on('error', rejectReady);

  return {
    close: () => req.destroy(),
    events,
    ready,
    waitForEvent: (predicate, timeoutMs = 4000) => new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        const event = events.find(predicate);
        if (event) {
          clearInterval(timer);
          resolve(event);
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          reject(new Error(`missing SSE predicate; got ${JSON.stringify(events)}`));
        }
      }, 25);
    }),
    waitForType: (type, timeoutMs = 4000) => new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        const event = events.find((e) => e.type === type);
        if (event) {
          clearInterval(timer);
          resolve(event);
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          reject(new Error(`missing SSE type ${type}; got ${JSON.stringify(events)}`));
        }
      }, 25);
    }),
  };
}

function postJson(port, pathname, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathname,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

function getJson(port, pathname) {
  return new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port, path: pathname }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(body || '{}') });
        } catch (error) {
          reject(error);
        }
      });
    }).on('error', reject);
  });
}

function kstDate(now = Date.now()) {
  return new Date(now + (9 * 60 * 60 * 1000)).toISOString().slice(0, 10);
}

describe('office_state mapping broadcast', function () {
  this.timeout(12000);

  let child;
  let tmpRoot;
  let port;
  let meetingManifest;

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-office-state-'));
    await fs.mkdir(path.join(tmpRoot, '.claude'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, '.claude-state'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, '.team-os'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, '.team-os', 'pipelines'), { recursive: true });
    meetingManifest = path.join(tmpRoot, '.claude-state', 'meeting-watchdog-1234567890.yaml');
    await fs.writeFile(meetingManifest, [
      'thread_id: 1234567890',
      'topic_slug: live-dashboard',
      'status: active',
      'tasks_total: 1',
      'tasks_done: 0',
    ].join('\n'));
    port = 39000 + Math.floor(Math.random() * 1000);
    child = spawn(process.execPath, ['server.js'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOME: tmpRoot,
        AGENT_OFFICE_ROOT: tmpRoot,
        AGENT_OFFICE_PORT: String(port),
        CLAUDE_STATE_DIR: path.join(tmpRoot, '.claude-state'),
        AGENT_OFFICE_CONTROL_CACHE_MS: '1',
        AGENT_OFFICE_OFFICE_TICK_MS: '50',
        AGENT_OFFICE_OFFICE_WORK_MS: '100',
        AGENT_OFFICE_OFFICE_TALK_MS: '100',
        AGENT_OFFICE_OFFICE_PROMPT_MS: '50',
        AGENT_OFFICE_OFFICE_SLEEP_MS: '200',
        AGENT_OFFICE_TMUX_ALIVE_CWDS: '/workspace/alive',
        AGENT_OFFICE_EVENTS_DIR: path.join(tmpRoot, 'office-events'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForServer(child);
  });

  after(() => {
    if (child && !child.killed) child.kill('SIGTERM');
  });

  it('emits office_state while preserving hook_activity for desk tools', async () => {
    const sse = openSSE(port);
    await sse.ready;
    const status = await postJson(port, '/hooks/event', {
      hook_event_name: 'PostToolUse',
      session_id: 'phase-a-test',
      tool_name: 'Bash',
      cwd: fixtureCwd,
    });

    expect(status).to.equal(200);
    const hookActivity = await sse.waitForType('hook_activity');
    const officeState = await sse.waitForType('office_state');
    sse.close();

    expect(hookActivity.data).to.include({
      session_id: 'phase-a-test',
      tool_name: 'Bash',
      toolCount: 1,
    });
    expect(officeState.data).to.include({
      session_id: 'phase-a-test',
      bot: 'konan',
      state: 'work',
      zone: 'desk',
    });
  });

  it('replays current office_state snapshot to late SSE clients', async () => {
    const status = await postJson(port, '/hooks/event', {
      hook_event_name: 'PostToolUse',
      session_id: 'phase-a-late-client',
      tool_name: 'Bash',
      cwd: fixtureCwd,
    });

    expect(status).to.equal(200);

    const lateSse = openSSE(port);
    await lateSse.ready;
    const snapshot = await lateSse.waitForEvent((event) => (
      event.type === 'office_state' &&
      event.data.session_id === 'phase-a-late-client' &&
      event.data.hook_event_name === 'OfficeStateSnapshot'
    ));
    lateSse.close();

    expect(snapshot.data).to.include({
      session_id: 'phase-a-late-client',
      bot: 'konan',
      state: 'work',
      zone: 'desk',
    });
  });

  it('maps discord activity in active meeting watchdog YAML files to meet zone', async () => {
    const sse = openSSE(port);
    await sse.ready;
    const status = await postJson(port, '/hooks/event', {
      hook_event_name: 'PostToolUse',
      session_id: 'phase-a-meet',
      tool_name: 'mcp__discord__reply',
      chat_id: '1234567890',
      cwd: fixtureCwd,
    });

    expect(status).to.equal(200);
    const officeState = await sse.waitForEvent((event) => (
      event.type === 'office_state' && event.data.session_id === 'phase-a-meet'
    ));

    expect(officeState.data).to.include({
      session_id: 'phase-a-meet',
      state: 'talk',
      zone: 'meet',
    });
    expect(officeState.data.meeting_room).to.include({
      id: '1234567890',
      thread_id: '1234567890',
      label: 'live-dashboard',
    });
    expect(officeState.data.active_meeting_rooms).to.have.length(1);

    await fs.writeFile(meetingManifest, [
      'thread_id: 1234567890',
      'topic_slug: live-dashboard',
      'status: terminated',
      'tasks_total: 1',
      'tasks_done: 1',
    ].join('\n'));

    const released = await sse.waitForEvent((event) => (
      event.type === 'office_state' &&
      event.data.session_id === 'phase-a-meet' &&
      event.data.hook_event_name === 'OfficeStateTick' &&
      event.data.zone === 'desk'
    ), 1500);
    sse.close();
    expect(released.data.meeting_room).to.equal(null);
    expect(released.data.active_meeting_rooms).to.deep.equal([]);
  });

  it('re-evaluates stale sessions on a tick and only enters sleep while tmux is alive', async () => {
    const aliveSse = openSSE(port);
    await aliveSse.ready;
    const aliveStatus = await postJson(port, '/hooks/event', {
      hook_event_name: 'PostToolUse',
      session_id: 'phase-a-sleep-alive',
      tool_name: 'Bash',
      cwd: '/workspace/alive',
    });

    expect(aliveStatus).to.equal(200);
    const sleeping = await aliveSse.waitForEvent((event) => (
      event.type === 'office_state' &&
      event.data.session_id === 'phase-a-sleep-alive' &&
      event.data.state === 'sleep'
    ), 1500);
    aliveSse.close();
    expect(sleeping.data.zone).to.equal('desk');

    const missingSse = openSSE(port);
    await missingSse.ready;
    const missingStatus = await postJson(port, '/hooks/event', {
      hook_event_name: 'PostToolUse',
      session_id: 'phase-a-sleep-missing',
      tool_name: 'Bash',
      cwd: '/workspace/missing',
    });

    expect(missingStatus).to.equal(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    missingSse.close();
    const missingSleep = missingSse.events.find((event) => (
      event.type === 'office_state' &&
      event.data.session_id === 'phase-a-sleep-missing' &&
      event.data.state === 'sleep'
    ));
    expect(missingSleep).to.equal(undefined);
  });

  it('includes a deduped office highlight event ring on office_state payloads', async () => {
    const sse = openSSE(port);
    await sse.ready;

    const duplicatePayload = {
      hook_event_name: 'TaskCompleted',
      session_id: 'phase-b-highlight-dedupe',
      cwd: fixtureCwd,
      ref: 'completion-dedupe',
      message: 'Phase B 완료 보고',
    };
    expect(await postJson(port, '/hooks/event', duplicatePayload)).to.equal(200);
    expect(await postJson(port, '/hooks/event', duplicatePayload)).to.equal(200);

    for (let i = 0; i < 52; i += 1) {
      expect(await postJson(port, '/hooks/event', {
        hook_event_name: 'TaskCompleted',
        session_id: `phase-b-highlight-${i}`,
        cwd: fixtureCwd,
        ref: `completion-${i}`,
        message: `Phase B 완료 보고 ${i}`,
      })).to.equal(200);
    }

    const officeState = await sse.waitForEvent((event) => (
      event.type === 'office_state' &&
      Array.isArray(event.data.events) &&
      event.data.events.length === 50 &&
      event.data.events.some((item) => item.ref === 'completion:completion-51')
    ));
    sse.close();

    const completionEvents = officeState.data.events.filter((event) => event.type === 'completion_report');
    expect(completionEvents).to.have.length(50);
    expect(completionEvents.filter((event) => event.ref === 'completion:completion-dedupe')).to.have.length.at.most(1);
    expect(sse.events.filter((event) => (
      event.type === 'office_event' &&
      event.data.type === 'completion_report' &&
      event.data.ref === 'completion:completion-dedupe'
    ))).to.have.length(1);
  });

  it('persists office highlight events and state snapshots for daily replay', async () => {
    const nowDate = kstDate();
    const sse = openSSE(port);
    await sse.ready;

    expect(await postJson(port, '/hooks/event', {
      hook_event_name: 'TaskCompleted',
      session_id: 'phase-c-replay',
      cwd: fixtureCwd,
      ref: 'phase-c-replay-complete',
      message: 'Phase C 완료 보고',
    })).to.equal(200);

    await sse.waitForEvent((event) => (
      event.type === 'office_state' &&
      event.data.session_id === 'phase-c-replay' &&
      Array.isArray(event.data.events)
    ));
    sse.close();

    const replay = await getJson(port, `/api/office-replay?date=${nowDate}`);
    expect(replay.status).to.equal(200);
    expect(replay.body.date).to.equal(nowDate);
    expect(replay.body.events.some((event) => (
      event.type === 'completion_report' &&
      event.ref === 'completion:phase-c-replay-complete'
    ))).to.equal(true);
    expect(replay.body.snapshots.some((snapshot) => (
      snapshot.session_id === 'phase-c-replay' &&
      snapshot.bot === 'konan'
    ))).to.equal(true);
    expect(replay.body.timeline.some((row) => row.kind === 'event')).to.equal(true);
    expect(replay.body.timeline.some((row) => row.kind === 'snapshot')).to.equal(true);

    const logPath = path.join(tmpRoot, 'office-events', nowDate, 'events-log.jsonl');
    const logContent = await fs.readFile(logPath, 'utf8');
    expect(logContent).to.include('"kind":"event"');
    expect(logContent).to.include('"kind":"snapshot"');
  });

  it('serves a read-only control tower payload with explicit unknown/degraded signals', async () => {
    const stateDir = path.join(tmpRoot, '.claude-state');
    const staleGeneratedAt = new Date(Date.now() - (45 * 60 * 1000)).toISOString();
    await fs.writeFile(path.join(stateDir, 'doctor-lock.json'), JSON.stringify({
      generatedAt: staleGeneratedAt,
      tools: {
        doctor: { status: 'ok' },
        dispatch: { status: 'degraded', detail: 'delivery backlog' },
      },
    }));
    await fs.writeFile(path.join(stateDir, 'self-heal.log'), 'fire=True reason=watchdog-restart\n');

    const control = await getJson(port, '/api/control?fresh=1');
    expect(control.status).to.equal(200);
    expect(control.body.cacheTtlMs).to.equal(1);
    expect(control.body.doctorLock.status).to.equal('stale');
    expect(control.body.doctorLock.stale).to.equal(true);
    expect(control.body.doctorLock.tools.some((tool) => (
      tool.name === 'dispatch' && tool.status === 'degraded'
    ))).to.equal(true);
    expect(control.body.anomalies.some((item) => item.type === 'self_heal')).to.equal(true);
    expect(control.body.anomalies.some((item) => item.type === 'doctor_lock')).to.equal(true);
    expect(control.body.sources.pipelines).to.equal('unknown');
    expect(control.body.pipelines.status).to.equal('unknown');
  });

  it('adds a five-row pipeline board from read-only pipeline state files', async () => {
    const pipelineDir = path.join(tmpRoot, '.team-os', 'pipelines');
    await fs.writeFile(path.join(pipelineDir, 'ak-noon.json'), JSON.stringify({
      lastRun: '2026-07-06T02:00:00.000Z',
      result: 'success',
      nextSlot: '12:00 KST',
      recent: ['success', 'skip', 'failed'],
    }));
    await fs.writeFile(path.join(pipelineDir, 'mirror-push.log'), [
      '2026-07-06T00:00:00.000Z success',
      '2026-07-06T00:15:00.000Z success',
      '2026-07-06T00:30:00.000Z skip',
    ].join('\n'));

    const control = await getJson(port, '/api/control?fresh=1');
    expect(control.status).to.equal(200);
    expect(control.body.pipelines.status).to.equal('ok');
    expect(control.body.pipelines.rows).to.have.length(5);
    const akNoon = control.body.pipelines.rows.find(row => row.id === 'ak-noon');
    expect(akNoon).to.include({ result: 'success', nextSlot: '12:00 KST', spark: '●◌×' });
    expect(akNoon.source).to.include('ak-noon.json');
    const mirror = control.body.pipelines.rows.find(row => row.id === 'mirror-push');
    expect(mirror.result).to.equal('skip');
    expect(mirror.spark).to.equal('●●◌');
    const missing = control.body.pipelines.rows.find(row => row.id === 'morning-brief');
    expect(missing).to.include({ result: 'unknown', source: 'unknown' });
  });

  it('adds quota/resource items to the control tower payload', async () => {
    const mirrorLog = path.join(tmpRoot, '.team-os', 'pipelines', 'mirror-push.log');
    const today = kstDate();
    await fs.writeFile(mirrorLog, [
      `${today}T00:00:00.000Z vercel deploy success`,
      `${today}T00:15:00.000Z mirror push success`,
    ].join('\n'));
    expect(await postJson(port, '/hooks/event', {
      hook_event_name: 'PostToolUse',
      session_id: 'phase-d-resource-gauge',
      tool_name: 'Bash',
      cwd: fixtureCwd,
    })).to.equal(200);

    const control = await getJson(port, '/api/control?fresh=1');
    expect(control.status).to.equal(200);
    expect(control.body.resources.status).to.not.equal('unknown');
    const items = control.body.resources.items;
    expect(items.map(item => item.id)).to.include.members(['bot-gauge', 'vercel-pushes', 'disk']);
    const pushes = items.find(item => item.id === 'vercel-pushes');
    expect(pushes.value).to.equal('2/100');
    expect(pushes.status).to.equal('ok');
    expect(pushes.source).to.include('mirror-push.log');
    const bots = items.find(item => item.id === 'bot-gauge');
    expect(bots.value).to.match(/\d+\/7/);
  });

  it('keeps Phase E collector adapters and sanitized demo data contract', async () => {
    const collected = normalizeClaudeHookPayload({
      hook_event_name: 'PostToolUse',
      session_id: 'phase-e-collector',
      tool_name: 'mcp__discord__reply',
      cwd: '/workspace/.discord-bots/sonseokhee',
    });
    expect(collected).to.include({
      sessionId: 'phase-e-collector',
      signal: 'TALK',
      bot: 'sonseokhee',
    });
    expect(botRoster.map(entry => entry.slug)).to.include.members([
      'karpathy',
      'konan',
      'strange',
      'geuljaegyeong',
      'hassabis',
      'aktofu',
      'sonseokhee',
    ]);

    const stateDir = path.join(tmpRoot, '.claude-state');
    await fs.writeFile(path.join(stateDir, 'meeting-watchdog-7777777777.yaml'), [
      'thread_id: 7777777777',
      'topic_slug: phase-e-demo',
      'status: active',
      'blocked_on: none',
    ].join('\n'));
    await fs.writeFile(path.join(stateDir, 'meeting-watchdog-8888888888.yaml'), [
      'thread_id: 8888888888',
      'topic_slug: blocked-room',
      'status: active',
      'blocked_on: user_push_go',
    ].join('\n'));

    const rooms = getActiveMeetingRooms({ stateDir });
    expect(rooms.map(room => room.id)).to.include('7777777777');
    expect(rooms.map(room => room.id)).to.not.include('8888888888');

    const demoPath = path.join(repoRoot, 'public', 'demo', 'office-demo.json');
    const demo = JSON.parse(await fs.readFile(demoPath, 'utf8'));
    const demoText = JSON.stringify(demo);
    expect(demo.schema_version).to.equal(1);
    expect(demo.name).to.equal('agent-office-demo');
    expect(demo.km_workflow.progress.agents).to.have.length.at.least(6);
    expect(demo.office_state.sessions).to.have.length.at.least(3);
    expect(demo.replay.timeline).to.have.length.at.least(2);
    expect(demoText).to.not.match(/\/Users\/|tofu_mac|obsidian-ai-vault|sk-[A-Za-z0-9]|ghp_|xox[baprs]-/);

    const apiDemo = await getJson(port, '/api/demo-data');
    expect(apiDemo.status).to.equal(200);
    expect(apiDemo.body.name).to.equal('agent-office-demo');
  });

  it('has a browser-side office_state SSE handler', async () => {
    const source = await fs.readFile(path.join(repoRoot, 'public', 'app.js'), 'utf8');
    expect(source).to.match(/msg\.type === 'office_state'/);
    expect(source).to.match(/function applyOfficeStateUpdate\(/);
    expect(source).to.match(/existing\.meetingRoom = data\.meeting_room/);
    expect(source).to.match(/lastKmWorkflow\.officeRooms = data\.active_meeting_rooms/);
    expect(source).to.match(/lastKmWorkflow\.officeEvents = Array\.isArray\(data\.events\)/);
    expect(source).to.match(/PixelOffice\.updateAgents\(lastKmWorkflow\)/);
    expect(source).to.match(/if \(officeReplayState\.active\) return/);
    expect(source).to.match(/initOfficeReplayControls\(\)/);
  });

  it('preserves browser-side office_state agents across status re-renders', async () => {
    const source = await fs.readFile(path.join(repoRoot, 'public', 'app.js'), 'utf8');
    expect(source).to.match(/function reGraftOfficeStateAgents\(km\)/);
    expect(source).to.match(/previousAgents\.filter\(\(agent\) => agent && agent\._office\)/);
    expect(source).to.match(/km = reGraftOfficeStateAgents\(km\)/);
    expect(source).to.match(/km = reGraftOfficeStateAgents\(null\)/);
    expect(source).to.match(/existing\._office = true/);
    expect(source).to.match(/target\.meetingRoom = source\.meetingRoom/);
  });

  it('has a browser-side control tower tab and API renderer', async () => {
    const html = await fs.readFile(path.join(repoRoot, 'public', 'index.html'), 'utf8');
    const source = await fs.readFile(path.join(repoRoot, 'public', 'app.js'), 'utf8');
    const css = await fs.readFile(path.join(repoRoot, 'public', 'style.css'), 'utf8');
    expect(html).to.include('data-mode="control"');
    expect(html).to.include('id="control-container"');
    expect(source).to.match(/async function fetchControlStatus/);
    expect(source).to.include("fetch(`/api/control");
    expect(source).to.match(/function renderControlStatus/);
    expect(source).to.match(/function renderPipelineRows/);
    expect(source).to.match(/function renderResourceItems/);
    expect(source).to.match(/mode === 'control'/);
    expect(html).to.include('office-replay-seek');
    expect(html).to.include('office-replay-jump');
    expect(source).to.match(/function seekOfficeReplay/);
    expect(source).to.match(/function jumpOfficeReplayToTimestamp/);
    expect(css).to.include('.control-container');
    expect(css).to.include('.control-anomaly-strip');
    expect(css).to.include('.control-pipeline-table');
    expect(css).to.include('.control-resource-meter');
    expect(css).to.include('.office-replay-seek');
  });
});
