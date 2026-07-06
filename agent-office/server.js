const fs = require('fs');
const express = require('express');
const path = require('path');
const os = require('os');
const chokidar = require('chokidar');
const { PROJECT_ROOT, CLAUDE_DIR, CLAUDE_HOME, TEAM_OS_DIR, MCP_CONFIG, SETTINGS_FILE, PORT, isWSL } = require('./config');
const { getAgents, getSkills, getCommands } = require('./lib/scanner');
const { getTeamOSStatus, getKMWorkflow, clearArtifacts } = require('./lib/team-os-parser');
const { discoverTeamsCached, getTeamDetail, getTeamHomes, invalidateCache } = require('./lib/team-discovery');
const { getMCPServers, getSettings } = require('./lib/settings-parser');
const { bootstrapTeamOS } = require('./lib/team-os-bootstrap');
const { teamToKanbanState, extractDependencies } = require('./lib/kanban-state');
const { execFile, execFileSync } = require('child_process');
const { createServer } = require('http');
const { WebSocketServer } = require('ws');
const { teamsRouter } = require('./api/teams');
const { setupTeamsWebSocket } = require('./api/team-websocket');
const { normalizeClaudeHookPayload, resolveBotFromCwd } = require('./collectors/claude-code');
const {
  getActiveMeetingRooms: getCollectorMeetingRooms,
  isMeetingRoomStillActive,
  resolveOfficeMeetingRoom,
} = require('./collectors/meeting-watchdog');
const { getPipelineBoard } = require('./collectors/pipelines');
const { getResourceStatus } = require('./collectors/resources');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- /api/teams/* (VoltAgent Team Panel, see docs/plans/2026-04-14-tofu-at-codex-fusion-*.md) ---
app.use('/api/teams', teamsRouter());

// --- SSE ---
const clients = new Set();

app.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  clients.add(res);
  replayOfficeStateSnapshot(res);
  req.on('close', () => clients.delete(res));
});

function broadcast(type, data) {
  const msg = `data: ${JSON.stringify({ type, data, ts: Date.now() })}\n\n`;
  for (const client of clients) {
    try { client.write(msg); }
    catch { clients.delete(client); }
  }
}

// --- Session suppress flag ---
// When user clicks Clear, suppress native team data until a new team change is detected
let _nativeSuppressed = false;

// --- API ---
function mergeProgressOverlay(km) {
  if (Object.keys(_progressOverlay).length === 0) return km;

  // Bootstrap progress structure if missing
  if (!km) km = {};
  if (!km.progress) km.progress = {};
  if (!km.progress.agents) km.progress.agents = [];

  const now = Date.now();
  for (const agent of km.progress.agents) {
    const cleanName = (agent.agent || '').replace(/^@/, '');
    const overlay = _progressOverlay[cleanName] || _progressOverlay[`@${cleanName}`];
    if (overlay && (now - overlay.ts) < 600000) { // 10-minute TTL
      // Overlay always wins (explicit API push is authoritative over inferred data)
      agent.progress = overlay.progress;
      if (overlay.task) agent.task = overlay.task;
      if (overlay.note) agent.note = overlay.note;
      agent.updated = new Date(overlay.ts).toISOString();
    }
  }

  // Inject overlay-only agents not present in the agents array
  const existingNames = new Set(km.progress.agents.map(a => (a.agent || '').replace(/^@/, '')));
  for (const [key, overlay] of Object.entries(_progressOverlay)) {
    const cleanName = key.replace(/^@/, '');
    if (!existingNames.has(cleanName) && (now - overlay.ts) < 600000) {
      km.progress.agents.push({
        agent: cleanName,
        progress: overlay.progress,
        task: overlay.task || '',
        note: overlay.note || '',
        updated: new Date(overlay.ts).toISOString(),
      });
    }
  }

  return km;
}

function getFullStatus() {
  return {
    project: PROJECT_ROOT,
    agents: getAgents(),
    skills: getSkills(),
    commands: getCommands(),
    mcpServers: getMCPServers(),
    teamOS: getTeamOSStatus(),
    kmWorkflow: mergeProgressOverlay(getKMWorkflow({ suppressNative: _nativeSuppressed })),
    settings: getSettings(),
    timestamp: new Date().toISOString(),
  };
}

app.get('/api/status', (_req, res) => res.json(getFullStatus()));
app.get('/api/control', (req, res) => {
  try {
    res.json(getControlTowerStatus({ fresh: req.query.fresh === '1' }));
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
app.get('/api/office-replay', (req, res) => {
  const date = String(req.query.date || officeReplayDate());
  try {
    res.json(readOfficeReplayDate(date));
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message });
  }
});
app.get('/api/office-replay/dates', (_req, res) => {
  try {
    res.json({ dates: listOfficeReplayDates() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
app.get('/api/agents', (_req, res) => res.json(getAgents()));
app.get('/api/skills', (_req, res) => res.json(getSkills()));
app.get('/api/commands', (_req, res) => res.json(getCommands()));
app.get('/api/mcp', (_req, res) => res.json(getMCPServers()));
app.get('/api/team-os', (_req, res) => res.json(getTeamOSStatus()));
app.get('/api/demo-data', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'demo', 'office-demo.json'));
});
app.get('/api/km-workflow', (_req, res) => {
  res.json(mergeProgressOverlay(getKMWorkflow({ suppressNative: _nativeSuppressed })));
});

// --- Native Team APIs ---
app.get('/api/teams/discover', (_req, res) => {
  const teams = discoverTeamsCached();
  res.json(teams.map(t => ({
    name: t.name, platform: t.platform, distro: t.distro,
    memberCount: t.memberCount, hasInboxes: t.hasInboxes,
    description: t.config?.description || '',
    mtime: new Date(t.mtime).toISOString(),
  })));
});

app.get('/api/teams/:name/live', (req, res) => {
  const detail = getTeamDetail(req.params.name);
  if (!detail) return res.status(404).json({ error: 'Team not found' });
  // Strip large config data, return summary
  const { config, inboxes, tasks, ...meta } = detail;
  const members = (config?.members || []).map(m => ({
    name: m.name, agentType: m.agentType, model: m.model,
    isActive: m.isActive, backendType: m.backendType || '',
    tmuxPaneId: m.tmuxPaneId || '',
  }));
  const inboxSummary = {};
  for (const [name, msgs] of Object.entries(inboxes || {})) {
    inboxSummary[name] = { count: msgs.length, lastTimestamp: msgs.length > 0 ? msgs[msgs.length - 1].timestamp : null };
  }
  res.json({ ...meta, members, inboxSummary, taskCount: (tasks || []).length });
});
app.get('/api/settings', (_req, res) => res.json(getSettings()));

app.post('/api/team-os/bootstrap', (req, res) => {
  try {
    const repair = req.query.repair === 'true';
    const report = bootstrapTeamOS(PROJECT_ROOT, { repair });
    broadcast('team_os_updated', { event: 'bootstrap', file: 'team-os' });
    res.json(report);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/session/clear', (_req, res) => {
  try {
    const cleared = clearArtifacts();
    _progressOverlay = {}; // Clear progress overlay on session clear
    _hookActivity = {};   // Clear hook activity on session clear
    _nativeSuppressed = true; // Suppress native data until new team activity
    invalidateCache();
    broadcast('team_os_updated', { event: 'session_clear', file: 'artifacts' });
    res.json({ success: true, cleared, nativeSuppressed: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Real-time Progress API (overlay) ---
let _progressOverlay = {};

app.post('/api/progress', (req, res) => {
  res.set('Content-Type', 'application/json; charset=utf-8');
  const { agent, progress, task, note } = req.body;
  if (!agent) return res.status(400).json({ error: 'agent required' });

  // Auto-unsuppress: progress push means active work is happening
  if (_nativeSuppressed) {
    _nativeSuppressed = false;
  }

  _progressOverlay[agent] = {
    agent,
    progress: parseInt(progress) || 0,
    task: task || '',
    note: note || '',
    ts: Date.now(),
  };
  broadcast('progress_push', _progressOverlay[agent]);

  // Auto-expire after 10 minutes
  setTimeout(() => { delete _progressOverlay[agent]; }, 600000);

  res.json({ success: true });
});

app.get('/api/progress/overlay', (_req, res) => {
  res.json(_progressOverlay);
});

// Batch: set all agents to Done (100%)
app.post('/api/progress/done', (_req, res) => {
  for (const key of Object.keys(_progressOverlay)) {
    _progressOverlay[key].progress = 100;
    _progressOverlay[key].task = 'completed';
    _progressOverlay[key].note = 'all done';
    _progressOverlay[key].ts = Date.now();
  }
  broadcast('progress_push', { batch: true, allDone: true });
  res.json({ success: true, count: Object.keys(_progressOverlay).length });
});

// --- Kanban API ---
let _kanbanManualLinks = [];

function resolveKanbanArtifactPath(filename) {
  const artifactPath = path.join(TEAM_OS_DIR, 'artifacts', filename);
  if (fs.existsSync(artifactPath)) return artifactPath;
  const rootPath = path.join(PROJECT_ROOT, filename);
  if (fs.existsSync(rootPath)) return rootPath;
  return null;
}

function readKanbanArtifact(filename) {
  const filePath = resolveKanbanArtifactPath(filename);
  if (!filePath) return '';
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return '';
  }
}

function dedupeKanbanDependencies(dependencies) {
  const seen = new Set();
  return dependencies.filter((dep) => {
    if (!dep?.from || !dep?.to) return false;
    const key = `${dep.from}->${dep.to}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getActiveKanbanTeam() {
  const teams = discoverTeamsCached();
  if (!teams.length) return null;
  return getTeamDetail(teams[0].name);
}

function buildKanbanPayload() {
  const teamDetail = getActiveKanbanTeam();
  const planContent = readKanbanArtifact('TEAM_PLAN.md');
  const autoDependencies = extractDependencies(planContent);
  const dependencies = dedupeKanbanDependencies(autoDependencies.concat(_kanbanManualLinks));

  if (!teamDetail) {
    return {
      state: {
        cards: [],
        columns: { queued: [], working: [], review: [], done: [] },
      },
      dependencies,
    };
  }

  return {
    state: teamToKanbanState(teamDetail, _progressOverlay),
    dependencies,
  };
}

function getKanbanCard(cardId) {
  const payload = buildKanbanPayload();
  return payload.state.cards.find((card) => card.id === cardId) || null;
}

function appendInboxMessage(inboxPath, message) {
  const existing = fs.existsSync(inboxPath)
    ? JSON.parse(fs.readFileSync(inboxPath, 'utf-8') || '[]')
    : [];
  const next = Array.isArray(existing) ? existing : [];
  next.push(message);
  fs.writeFileSync(inboxPath, JSON.stringify(next, null, 2), 'utf-8');
}

app.get('/api/kanban/state', (_req, res) => {
  res.json(buildKanbanPayload());
});

app.get('/api/kanban/spawn-prompt/:agentName', (req, res) => {
  const safeName = String(req.params.agentName || '').trim();
  if (!safeName) return res.status(400).json({ error: 'agentName required' });

  const directPath = path.join(TEAM_OS_DIR, 'spawn-prompts', `${safeName}.md`);
  const fallbackPath = path.join(TEAM_OS_DIR, 'spawn-prompts', `${safeName.toLowerCase().replace(/\s+/g, '-')}.md`);
  const promptPath = fs.existsSync(directPath) ? directPath : fallbackPath;
  const prompt = fs.existsSync(promptPath) ? fs.readFileSync(promptPath, 'utf-8') : null;
  res.json({ prompt });
});

app.post('/api/kanban/move', (req, res) => {
  const { cardId, toColumn } = req.body || {};
  const card = getKanbanCard(cardId);
  if (!card || !toColumn) return res.status(400).json({ error: 'Invalid move' });

  const progressByColumn = { queued: 0, working: 50, review: 85, done: 100 };
  _progressOverlay[card.agent] = {
    agent: card.agent,
    progress: progressByColumn[toColumn] ?? card.progress,
    task: card.task,
    note: card.note,
    ts: Date.now(),
  };

  broadcast('kanban_update', {
    cards: [{
      id: card.id,
      column: toColumn,
      progress: _progressOverlay[card.agent].progress,
      updatedAt: _progressOverlay[card.agent].ts,
    }],
  });
  res.json({ success: true });
});

app.post('/api/kanban/message', (req, res) => {
  const { cardId, message } = req.body || {};
  const card = getKanbanCard(cardId);
  if (!card || !message) return res.status(400).json({ error: 'Invalid message' });

  const timestamp = new Date().toISOString();
  appendInboxMessage(card.inboxPath, {
    from: 'team-lead',
    text: String(message),
    timestamp,
    read: false,
  });

  broadcast('kanban_update', {
    cards: [{ id: card.id, note: String(message), updatedAt: timestamp }],
  });
  res.json({ success: true });
});

app.post('/api/kanban/stop', (req, res) => {
  const { cardId, tmuxPaneId } = req.body || {};
  const card = getKanbanCard(cardId);
  if (!card) return res.status(400).json({ error: 'Invalid stop request' });

  const timestamp = new Date().toISOString();
  appendInboxMessage(card.inboxPath, {
    from: 'team-lead',
    text: JSON.stringify({ type: 'shutdown_request', reason: 'Stopped from kanban dashboard' }),
    timestamp,
    read: false,
  });

  const finish = () => {
    broadcast('kanban_update', {
      cards: [{ id: card.id, note: 'Stop requested', updatedAt: timestamp }],
    });
    res.json({ success: true });
  };

  if (!tmuxPaneId) {
    finish();
    return;
  }

  execFile('tmux', ['kill-pane', '-t', tmuxPaneId], () => finish());
});

app.post('/api/kanban/link', (req, res) => {
  const { fromCardId, toCardId } = req.body;
  if (!fromCardId || !toCardId || fromCardId === toCardId) return res.status(400).json({ error: 'Invalid link' });
  if (!_kanbanManualLinks.some(l => l.from === fromCardId && l.to === toCardId)) {
    _kanbanManualLinks.push({ from: fromCardId, to: toCardId, type: 'blocks' });
  }
  broadcast('kanban_update', { type: 'link', fromCardId, toCardId });
  res.json({ success: true });
});

app.delete('/api/kanban/link', (req, res) => {
  const { fromCardId, toCardId } = req.body;
  _kanbanManualLinks = _kanbanManualLinks.filter(l => !(l.from === fromCardId && l.to === toCardId));
  broadcast('kanban_update', { type: 'unlink', fromCardId, toCardId });
  res.json({ success: true });
});

// --- Claude Code HTTP Hooks Receiver ---
// R26 collector-interface target: split this direct Claude hook state into a
// ClaudeHookCollector plus a future CodexTmuxCollector that both emit the same
// normalized activity shape. Keep the existing hook_activity payload stable.
let _hookActivity = {}; // session_id → { lastSeen, toolCount, lastTool }
let _officeSessions = {}; // session_id → derived office_state cache
let _officeEvents = []; // newest first; derived highlight event ring
let _officeEventDedupe = new Map(); // `${type}:${ref}` → last emitted ms
let _officeActiveRoomIds = new Set();
let _officeRoomEventsInitialized = false;
let _officeStalledSessions = new Map();
const OFFICE_EVENTS_ROOT = process.env.AGENT_OFFICE_EVENTS_DIR || path.join(TEAM_OS_DIR, 'office-events');

function envPositiveInt(name, fallback) {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const OFFICE_STATE_WINDOWS_MS = {
  work: envPositiveInt('AGENT_OFFICE_OFFICE_WORK_MS', 90000),
  talk: envPositiveInt('AGENT_OFFICE_OFFICE_TALK_MS', 60000),
  promptTalk: envPositiveInt('AGENT_OFFICE_OFFICE_PROMPT_MS', 30000),
  sleep: envPositiveInt('AGENT_OFFICE_OFFICE_SLEEP_MS', 15 * 60 * 1000),
};
const OFFICE_STATE_TICK_MS = envPositiveInt('AGENT_OFFICE_OFFICE_TICK_MS', 30000);
const OFFICE_STATE_TTL_MS = OFFICE_STATE_WINDOWS_MS.sleep + Math.max(OFFICE_STATE_TICK_MS * 4, 60000);
const OFFICE_EVENT_RING_LIMIT = 50;
const OFFICE_EVENT_DEDUPE_MS = 5 * 60 * 1000;
const CONTROL_CACHE_MS = envPositiveInt('AGENT_OFFICE_CONTROL_CACHE_MS', 30000);
const CLAUDE_STATE_DIR = process.env.CLAUDE_STATE_DIR || path.join(os.homedir(), '.claude-state');
let _controlCache = { ts: 0, payload: null };

const OFFICE_HIGHLIGHT_TYPES = new Set([
  'meeting_start',
  'meeting_end',
  'completion_report',
  'needs_input',
  'stall',
  'recovery',
  'large_commit',
]);

function getActiveMeetingRooms() {
  return getCollectorMeetingRooms({ stateDir: CLAUDE_STATE_DIR });
}

function officeEventsSnapshot() {
  return _officeEvents.slice(0, OFFICE_EVENT_RING_LIMIT);
}

function officeReplayDate(now = Date.now()) {
  return new Date(now + (9 * 60 * 60 * 1000)).toISOString().slice(0, 10);
}

function isOfficeReplayDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
}

function officeReplayLogPath(date) {
  if (!isOfficeReplayDate(date)) throw new Error('Invalid replay date');
  return path.join(OFFICE_EVENTS_ROOT, date, 'events-log.jsonl');
}

function appendOfficeReplayRecord(record, now = Date.now()) {
  try {
    const date = officeReplayDate(now);
    const filePath = officeReplayLogPath(date);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify({ ...record, date })}\n`, 'utf8');
  } catch (error) {
    console.warn('[office-replay] append failed:', error.message);
  }
}

function readOfficeReplayDate(date) {
  if (!isOfficeReplayDate(date)) {
    const error = new Error('Invalid replay date');
    error.statusCode = 400;
    throw error;
  }
  const filePath = officeReplayLogPath(date);
  if (!fs.existsSync(filePath)) return { date, events: [], snapshots: [], timeline: [] };
  const rows = fs.readFileSync(filePath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
  const events = rows.filter((row) => row.kind === 'event').map((row) => row.event).filter(Boolean);
  const snapshots = rows.filter((row) => row.kind === 'snapshot').map((row) => row.snapshot).filter(Boolean);
  const timeline = rows
    .filter((row) => row.kind === 'event' || row.kind === 'snapshot')
    .sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return { date, events, snapshots, timeline };
}

function listOfficeReplayDates() {
  if (!fs.existsSync(OFFICE_EVENTS_ROOT)) return [];
  return fs.readdirSync(OFFICE_EVENTS_ROOT)
    .filter((entry) => isOfficeReplayDate(entry) && fs.existsSync(path.join(OFFICE_EVENTS_ROOT, entry, 'events-log.jsonl')))
    .sort()
    .reverse();
}

function controlAnomaly(type, severity, label, detail, source = 'unknown', ref = '') {
  return { type, severity, label, detail, source, ref };
}

function readTextIfExists(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function firstReadableText(paths) {
  for (const filePath of paths) {
    const text = readTextIfExists(filePath);
    if (text !== null) return { filePath, text };
  }
  return { filePath: null, text: null };
}

function parseControlTimestamp(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function controlAgeMinutes(ts, now) {
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.round((now - ts) / 60000));
}

function normalizeDoctorLockTools(lock) {
  const raw = lock.tools || lock.toolStatus || lock.tool_status || lock.statuses || [];
  if (Array.isArray(raw)) {
    return raw.map((item, index) => ({
      name: String(item.name || item.tool || item.id || `tool-${index + 1}`),
      status: String(item.status || item.state || item.result || 'unknown').toLowerCase(),
      detail: String(item.detail || item.message || item.reason || ''),
    }));
  }

  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([name, value]) => {
      if (value && typeof value === 'object') {
        return {
          name,
          status: String(value.status || value.state || value.result || 'unknown').toLowerCase(),
          detail: String(value.detail || value.message || value.reason || ''),
        };
      }
      return { name, status: String(value || 'unknown').toLowerCase(), detail: '' };
    });
  }

  return [];
}

function getDoctorLockStatus(now = Date.now()) {
  const sourcePath = path.join(CLAUDE_STATE_DIR, 'doctor-lock.json');
  const text = readTextIfExists(sourcePath);
  if (text === null) {
    return {
      status: 'unknown',
      source: 'unknown',
      sourcePath,
      generatedAt: null,
      ageMinutes: null,
      stale: false,
      ttlMinutes: 40,
      tools: [],
      error: 'doctor-lock.json missing',
    };
  }

  try {
    const lock = JSON.parse(text);
    const ts = parseControlTimestamp(lock.generatedAt || lock.generated_at || lock.generated || lock.timestamp || lock.ts || lock.updatedAt);
    const tools = normalizeDoctorLockTools(lock);
    const toolStatuses = tools.map(tool => tool.status);
    const derivedStatus = toolStatuses.some(status => /fail|error|degraded|red/.test(status))
      ? 'degraded'
      : toolStatuses.some(status => /unknown|stale/.test(status))
        ? 'unknown'
        : 'ok';
    const status = String(lock.status || lock.state || derivedStatus).toLowerCase();
    const ageMinutes = controlAgeMinutes(ts, now);
    const stale = ageMinutes !== null && ageMinutes > 40;

    return {
      status: stale ? 'stale' : status,
      source: 'file',
      sourcePath,
      generatedAt: ts ? new Date(ts).toISOString() : null,
      ageMinutes,
      stale,
      ttlMinutes: 40,
      tools,
      error: null,
    };
  } catch (error) {
    return {
      status: 'degraded',
      source: 'file',
      sourcePath,
      generatedAt: null,
      ageMinutes: null,
      stale: false,
      ttlMinutes: 40,
      tools: [],
      error: error.message,
    };
  }
}

function readControlLogSignals(now = Date.now()) {
  const selfHealCandidates = [
    path.join(CLAUDE_STATE_DIR, 'self-heal.log'),
    path.join(CLAUDE_STATE_DIR, 'self-heal.jsonl'),
    path.join(CLAUDE_STATE_DIR, 'self-heal', 'events.log'),
  ];
  const sendFailureCandidates = [
    path.join(CLAUDE_STATE_DIR, 'aktofu.log'),
    path.join(CLAUDE_STATE_DIR, 'kmsg.log'),
    path.join(CLAUDE_STATE_DIR, 'send-failures.log'),
  ];

  const selfHeal = firstReadableText(selfHealCandidates);
  const sendFailure = firstReadableText(sendFailureCandidates);
  const anomalies = [];

  if (selfHeal.text && /fire\s*[:=]\s*true|self[-_ ]?heal.*(?:fire|trigger|restart)/i.test(selfHeal.text)) {
    anomalies.push(controlAnomaly(
      'self_heal',
      'warning',
      'self-heal fired',
      'self-heal log contains a fire/trigger signal',
      selfHeal.filePath,
      'self-heal',
    ));
  }

  if (sendFailure.text && /\bFAIL\b|DELIVERY[^.\n]*(?:fail|failed)|send[^.\n]*(?:fail|failed)/i.test(sendFailure.text)) {
    anomalies.push(controlAnomaly(
      'send_failure',
      'critical',
      'send failure',
      'delivery failure marker found in send logs',
      sendFailure.filePath,
      'delivery',
    ));
  }

  for (const [sessionId, lastSeen] of _officeStalledSessions.entries()) {
    anomalies.push(controlAnomaly(
      'stall',
      'warning',
      `stall · ${sessionId}`,
      `office state stall recorded ${controlAgeMinutes(lastSeen, now)}m ago`,
      'office_state.events',
      sessionId,
    ));
  }

  return {
    anomalies,
    sources: {
      selfHeal: selfHeal.filePath || 'unknown',
      sendFailures: sendFailure.filePath || 'unknown',
      stall: 'office_state.events',
    },
  };
}

function getControlTowerStatus(options = {}) {
  const now = Date.now();
  if (!options.fresh && _controlCache.payload && (now - _controlCache.ts) < CONTROL_CACHE_MS) {
    return _controlCache.payload;
  }

  const doctorLock = getDoctorLockStatus(now);
  const logSignals = readControlLogSignals(now);
  const pipelines = getPipelineBoard({ teamOsDir: TEAM_OS_DIR, projectRoot: PROJECT_ROOT });
  const resources = getResourceStatus({ teamOsDir: TEAM_OS_DIR, projectRoot: PROJECT_ROOT, officeSessions: _officeSessions, now });
  const anomalies = [...logSignals.anomalies];

  if (doctorLock.status === 'unknown') {
    anomalies.push(controlAnomaly(
      'doctor_lock',
      'warning',
      'doctor-lock unknown',
      doctorLock.error || 'doctor-lock source is unavailable',
      doctorLock.sourcePath || 'unknown',
      'doctor-lock',
    ));
  } else if (doctorLock.status === 'degraded' || doctorLock.status === 'stale' || doctorLock.stale) {
    anomalies.push(controlAnomaly(
      'doctor_lock',
      doctorLock.status === 'degraded' ? 'critical' : 'warning',
      doctorLock.stale ? 'doctor-lock stale' : 'doctor-lock degraded',
      doctorLock.error || `doctor-lock status=${doctorLock.status}`,
      doctorLock.sourcePath,
      'doctor-lock',
    ));
  }

  for (const tool of doctorLock.tools) {
    if (/fail|error|degraded|unknown|stale|red/.test(tool.status)) {
      anomalies.push(controlAnomaly(
        'doctor_tool',
        /fail|error|degraded|red/.test(tool.status) ? 'critical' : 'warning',
        `${tool.name} · ${tool.status}`,
        tool.detail || 'doctor-lock tool status requires attention',
        doctorLock.sourcePath,
        `doctor-tool:${tool.name}`,
      ));
    }
  }

  const payload = {
    generatedAt: new Date(now).toISOString(),
    cacheTtlMs: CONTROL_CACHE_MS,
    anomalies,
    sources: {
      ...logSignals.sources,
      doctorLock: doctorLock.source === 'unknown' ? 'unknown' : doctorLock.sourcePath,
      pipelines: pipelines.source || 'unknown',
      resources: resources.source || 'unknown',
    },
    doctorLock,
    pipelines,
    resources,
  };

  _controlCache = { ts: now, payload };
  return payload;
}

function compactOfficeEventText(value, fallback = '') {
  return String(value || fallback || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function pruneOfficeEventDedupe(now) {
  for (const [key, lastSeen] of _officeEventDedupe.entries()) {
    if ((now - lastSeen) > OFFICE_EVENT_DEDUPE_MS) _officeEventDedupe.delete(key);
  }
}

function pushOfficeEvent(input, now = Date.now()) {
  const type = String(input.type || '').trim();
  if (!OFFICE_HIGHLIGHT_TYPES.has(type)) return null;
  const ref = compactOfficeEventText(input.ref, `${type}:${input.bot || ''}:${input.label || ''}`) || type;
  const dedupeKey = `${type}:${ref}`;
  pruneOfficeEventDedupe(now);
  const lastSeen = _officeEventDedupe.get(dedupeKey);
  if (lastSeen && (now - lastSeen) < OFFICE_EVENT_DEDUPE_MS) return null;

  const event = {
    ts: now,
    type,
    bot: compactOfficeEventText(input.bot),
    label: compactOfficeEventText(input.label, type),
    ref,
  };
  _officeEventDedupe.set(dedupeKey, now);
  _officeEvents.unshift(event);
  _officeEvents = _officeEvents.slice(0, OFFICE_EVENT_RING_LIMIT);
  appendOfficeReplayRecord({ kind: 'event', ts: now, event }, now);
  broadcast('office_event', event);
  return event;
}

function refreshMeetingRoomHighlightEvents(activeMeetingRooms = getActiveMeetingRooms(), now = Date.now()) {
  const nextIds = new Set(activeMeetingRooms.map(room => String(room.id || room.thread_id || room.label)));
  const previousIds = _officeActiveRoomIds;
  const shouldEmitStarts = !_officeRoomEventsInitialized || previousIds.size > 0;

  for (const room of activeMeetingRooms) {
    const roomId = String(room.id || room.thread_id || room.label);
    if (!previousIds.has(roomId) && shouldEmitStarts) {
      pushOfficeEvent({
        type: 'meeting_start',
        bot: '',
        label: `회의 시작 · ${room.label || roomId}`,
        ref: `meeting:${roomId}`,
      }, now);
    }
  }

  if (_officeRoomEventsInitialized) {
    for (const roomId of previousIds) {
      if (!nextIds.has(roomId)) {
        pushOfficeEvent({
          type: 'meeting_end',
          bot: '',
          label: `회의 종료 · ${roomId}`,
          ref: `meeting:${roomId}`,
        }, now);
      }
    }
  }

  _officeActiveRoomIds = nextIds;
  _officeRoomEventsInitialized = true;
}

function hookPayloadText(payload) {
  const parts = [];
  for (const key of ['message', 'prompt', 'note', 'summary', 'result', 'error', 'reason', 'status']) {
    if (payload[key]) parts.push(String(payload[key]));
  }
  try {
    parts.push(JSON.stringify(payload));
  } catch { /* ignore cyclic payloads */ }
  return parts.join(' ');
}

function changedFileCount(payload, text) {
  for (const key of ['changed_files', 'files_changed', 'file_count', 'changedFiles', 'filesChanged']) {
    const value = Number.parseInt(payload[key], 10);
    if (Number.isFinite(value)) return value;
  }
  const match = /(\d{2,4})\s*(?:files?|파일|장|개)/i.exec(text);
  return match ? Number.parseInt(match[1], 10) : 0;
}

function recordOfficeHighlightEvent(payload, activity, sessionId, now) {
  const eventName = payload.hook_event_name || '';
  const text = hookPayloadText(payload);
  const bot = activity?.bot || resolveBotFromCwd(payload.cwd);
  const refBase = compactOfficeEventText(payload.ref || payload.task_id || payload.message_id || sessionId || bot || eventName);

  if (eventName === 'TaskCompleted') {
    pushOfficeEvent({
      type: 'completion_report',
      bot,
      label: compactOfficeEventText(payload.message || payload.summary || '완료 보고'),
      ref: `completion:${refBase}`,
    }, now);
  }

  if (eventName === 'TeammateIdle') {
    _officeStalledSessions.set(sessionId, now);
    pushOfficeEvent({
      type: 'stall',
      bot,
      label: compactOfficeEventText(payload.reason || payload.message || 'stall 감지'),
      ref: `stall:${refBase}`,
    }, now);
  }

  if (_officeStalledSessions.has(sessionId) && ['PostToolUse', 'PreToolUse', 'UserPromptSubmit'].includes(eventName)) {
    _officeStalledSessions.delete(sessionId);
    pushOfficeEvent({
      type: 'recovery',
      bot,
      label: compactOfficeEventText(payload.tool_name || payload.message || '복구'),
      ref: `recovery:${refBase}`,
    }, now);
  }

  if (/needs_input|(?:operator|운영자)\s*대기|(?:operator|운영자).*(대기|확인|승인|입력)|대기.*(?:operator|운영자)/i.test(text)) {
    pushOfficeEvent({
      type: 'needs_input',
      bot,
      label: compactOfficeEventText(payload.message || payload.note || '운영자 대기'),
      ref: `needs-input:${refBase}`,
    }, now);
  }

  const filesChanged = changedFileCount(payload, text);
  if (filesChanged >= 30 || /대형\s*커밋|large\s*commit/i.test(text)) {
    pushOfficeEvent({
      type: 'large_commit',
      bot,
      label: compactOfficeEventText(payload.message || `${filesChanged || 30}+ files changed`),
      ref: `large-commit:${payload.commit || payload.sha || refBase}`,
    }, now);
  }
}

function normalizeFsPath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/\/$/, '');
}

function configuredAliveCwds() {
  const raw = process.env.AGENT_OFFICE_TMUX_ALIVE_CWDS || '';
  return raw.split(/[,:;]/).map(normalizeFsPath).filter(Boolean);
}

function hasConfiguredAliveCwd(cwd) {
  const configured = configuredAliveCwds();
  if (configured.length === 0) return null;
  const normalized = normalizeFsPath(cwd);
  return configured.some(entry => entry === normalized);
}

function hasLiveTmuxPaneForCwd(cwd) {
  const configured = hasConfiguredAliveCwd(cwd);
  if (configured !== null) return configured;

  const normalized = normalizeFsPath(cwd);
  if (!normalized) return false;

  try {
    const output = execFileSync('tmux', ['list-panes', '-a', '-F', '#{pane_current_path}'], {
      encoding: 'utf8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return output.split('\n').map(normalizeFsPath).some(paneCwd => paneCwd === normalized);
  } catch {
    return false;
  }
}

function hasLiveTmuxPaneTarget(target) {
  if (!target) return false;
  try {
    execFileSync('tmux', ['display-message', '-p', '-t', String(target), '#{pane_id}'], {
      encoding: 'utf8',
      timeout: 1000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

function isOfficeRuntimeAlive(activity) {
  if (hasLiveTmuxPaneTarget(activity.tmuxPaneId)) return true;
  return hasLiveTmuxPaneForCwd(activity.cwd);
}

function deriveOfficeState(activity, now) {
  if (activity.lastTalkAt && (now - activity.lastTalkAt) < OFFICE_STATE_WINDOWS_MS.talk) return 'talk';
  if (activity.lastPromptAt && (now - activity.lastPromptAt) < OFFICE_STATE_WINDOWS_MS.promptTalk) return 'talk';
  if (activity.lastDeskAt && (now - activity.lastDeskAt) < OFFICE_STATE_WINDOWS_MS.work) return 'work';
  if (activity.lastSeen && (now - activity.lastSeen) >= OFFICE_STATE_WINDOWS_MS.sleep && isOfficeRuntimeAlive(activity)) return 'sleep';
  return 'idle';
}

function broadcastOfficeState(sessionId, activity, now, payload = {}) {
  const activeMeetingRooms = getActiveMeetingRooms();
  refreshMeetingRoomHighlightEvents(activeMeetingRooms, now);
  const officeState = {
    session_id: sessionId,
    bot: activity.bot,
    state: activity.state,
    zone: activity.zone,
    meeting_room: activity.meetingRoom || null,
    active_meeting_rooms: activeMeetingRooms,
    events: officeEventsSnapshot(),
    hook_event_name: payload.hook_event_name || '',
    tool_name: payload.tool_name || '',
    cwd: activity.cwd || payload.cwd || '',
    ts: now,
  };
  appendOfficeReplayRecord({ kind: 'snapshot', ts: now, snapshot: officeState }, now);
  broadcast('office_state', officeState);
}

function replayOfficeStateSnapshot(client, now = Date.now()) {
  const activeMeetingRooms = getActiveMeetingRooms();
  refreshMeetingRoomHighlightEvents(activeMeetingRooms, now);
  for (const [sessionId, activity] of Object.entries(_officeSessions)) {
    try {
      client.write(`data: ${JSON.stringify({
        type: 'office_state',
        data: {
          session_id: sessionId,
          bot: activity.bot,
          state: activity.state,
          zone: activity.zone,
          meeting_room: activity.meetingRoom || null,
          active_meeting_rooms: activeMeetingRooms,
          events: officeEventsSnapshot(),
          hook_event_name: 'OfficeStateSnapshot',
          tool_name: '',
          cwd: activity.cwd || '',
          ts: now,
        },
        ts: now,
      })}\n\n`);
    } catch {
      clients.delete(client);
      break;
    }
  }
}

function scheduleOfficeSessionTtl(sessionId, activity) {
  if (activity._ttl) clearTimeout(activity._ttl);
  activity._ttl = setTimeout(() => { delete _officeSessions[sessionId]; }, OFFICE_STATE_TTL_MS);
}

function reassessOfficeStates(now) {
  const activeMeetingRooms = getActiveMeetingRooms();
  for (const [sessionId, activity] of Object.entries(_officeSessions)) {
    const nextState = deriveOfficeState(activity, now);
    let nextZone = nextState === 'sleep' ? 'desk' : activity.zone;
    let nextMeetingRoom = activity.meetingRoom || null;
    if (nextZone === 'meet' && !isMeetingRoomStillActive(nextMeetingRoom, activeMeetingRooms)) {
      nextZone = 'desk';
      nextMeetingRoom = null;
    }
    if (nextZone !== 'meet') nextMeetingRoom = null;
    if (
      nextState === activity.state &&
      nextZone === activity.zone &&
      JSON.stringify(nextMeetingRoom) === JSON.stringify(activity.meetingRoom || null)
    ) continue;
    activity.state = nextState;
    activity.zone = nextZone;
    activity.meetingRoom = nextMeetingRoom;
    broadcastOfficeState(sessionId, activity, now, { hook_event_name: 'OfficeStateTick' });
  }
}

const officeStateTick = setInterval(() => reassessOfficeStates(Date.now()), OFFICE_STATE_TICK_MS);
if (officeStateTick.unref) officeStateTick.unref();

// R26 collector-interface target: this currently accepts raw Claude hook
// payloads. A future collector adapter should normalize Claude hooks and Codex
// tmux polling into this shape before state derivation.
function recordOfficeState(payload, now) {
  const collected = normalizeClaudeHookPayload(payload);
  if (!collected) return;

  const { sessionId, signal } = collected;

  if (!_officeSessions[sessionId]) {
    _officeSessions[sessionId] = {
      bot: collected.bot,
      lastSeen: now,
      lastDeskAt: 0,
      lastTalkAt: 0,
      lastPromptAt: 0,
      cwd: collected.cwd,
      tmuxPaneId: collected.tmuxPaneId,
      state: 'idle',
      zone: 'desk',
      meetingRoom: null,
      _ttl: null,
    };
  }

  const activity = _officeSessions[sessionId];
  activity.lastSeen = now;
  activity.bot = collected.bot || activity.bot;
  activity.cwd = collected.cwd || activity.cwd;
  activity.tmuxPaneId = collected.tmuxPaneId || activity.tmuxPaneId;

  if (signal === 'DESK') activity.lastDeskAt = now;
  if (signal === 'TALK') activity.lastTalkAt = now;
  if (collected.hookEventName === 'UserPromptSubmit') activity.lastPromptAt = now;
  if (collected.hookEventName === 'Stop') {
    activity.lastDeskAt = 0;
    activity.lastTalkAt = 0;
    activity.lastPromptAt = 0;
  }

  const meetingRoom = resolveOfficeMeetingRoom(signal, collected, { stateDir: CLAUDE_STATE_DIR });
  activity.state = deriveOfficeState(activity, now);
  activity.zone = meetingRoom ? 'meet' : (signal === 'TALK' ? 'talk' : 'desk');
  activity.meetingRoom = meetingRoom;

  scheduleOfficeSessionTtl(sessionId, activity);
  recordOfficeHighlightEvent(payload, activity, sessionId, now);
  broadcastOfficeState(sessionId, activity, now, payload);
}

// Claude hook collector entrypoint. Do not add Codex/tmux polling here; the
// future collector interface should feed recordOfficeState through an adapter.
app.post('/hooks/event', (req, res) => {
  const { hook_event_name, session_id, tool_name } = req.body;
  const now = Date.now();

  switch (hook_event_name) {
    case 'PostToolUse': {
      if (!_hookActivity[session_id]) {
        _hookActivity[session_id] = { lastSeen: now, toolCount: 0, lastTool: '', _ttl: null };
      }
      const activity = _hookActivity[session_id];
      activity.lastSeen = now;
      activity.toolCount++;
      activity.lastTool = tool_name || '';
      // Reset TTL on each activity (auto-expire after 10 minutes of inactivity)
      if (activity._ttl) clearTimeout(activity._ttl);
      activity._ttl = setTimeout(() => { delete _hookActivity[session_id]; }, 600000);
      broadcast('hook_activity', { session_id, tool_name, toolCount: activity.toolCount, ts: now });
      break;
    }

    case 'SubagentStart': {
      broadcast('hook_lifecycle', { event: 'agent_start', session_id, ...req.body, ts: now });
      break;
    }

    case 'SubagentStop': {
      broadcast('hook_lifecycle', { event: 'agent_stop', session_id, ...req.body, ts: now });
      break;
    }

    case 'TeammateIdle': {
      broadcast('hook_lifecycle', { event: 'teammate_idle', session_id, ...req.body, ts: now });
      break;
    }

    case 'TaskCompleted': {
      broadcast('hook_lifecycle', { event: 'task_completed', session_id, ...req.body, ts: now });
      break;
    }

    case 'Stop': {
      broadcast('hook_lifecycle', { event: 'session_stop', session_id, ts: now });
      delete _hookActivity[session_id];
      break;
    }

    default:
      broadcast('hook_event', { event: hook_event_name, session_id, ts: now });
  }

  recordOfficeState(req.body, now);
  res.json({ ok: true });
});

app.get('/hooks/activity', (_req, res) => {
  const sanitized = Object.fromEntries(
    Object.entries(_hookActivity).map(([sessionId, activity]) => [
      sessionId,
      {
        lastSeen: activity.lastSeen,
        toolCount: activity.toolCount,
        lastTool: activity.lastTool,
      },
    ])
  );
  res.json(sanitized);
});

// --- Browser Recovery API ---
app.post('/api/open-browser', (_req, res) => {
  const { exec } = require('child_process');
  const url = `http://localhost:${PORT}`;

  function tryOpen(cmds, i) {
    if (i >= cmds.length) return;
    exec(cmds[i], { timeout: 5000 }, (err) => { if (err) tryOpen(cmds, i + 1); });
  }

  const cmds = process.platform === 'win32'
    ? [`start "" "${url}"`]
    : process.platform === 'darwin'
    ? [`open "${url}"`]
    : isWSL()
    ? [`cmd.exe /c start "${url}"`, `explorer.exe "${url}"`, `wslview "${url}"`, `xdg-open "${url}"`]
    : [`xdg-open "${url}"`, `wslview "${url}"`];

  tryOpen(cmds, 0);
  res.json({ success: true, url });
});

// --- Artifacts API ---
const ARTIFACTS_DIR = path.join(TEAM_OS_DIR, 'artifacts');
const ALLOWED_ARTIFACTS = [
  'TEAM_PLAN.md', 'TEAM_BULLETIN.md', 'TEAM_FINDINGS.md',
  'TEAM_PROGRESS.md', 'MEMORY.md',
  'team_plan.md', 'team_bulletin.md', 'team_findings.md',
  'team_progress.md',
  'agents_memory.md',
];

function isAllowedArtifact(filename) {
  return ALLOWED_ARTIFACTS.includes(filename);
}

app.get('/api/artifacts', (_req, res) => {
  try {
    if (!fs.existsSync(ARTIFACTS_DIR)) return res.json([]);
    const files = fs.readdirSync(ARTIFACTS_DIR)
      .filter(f => f.endsWith('.md'))
      .map(f => {
        const stat = fs.statSync(path.join(ARTIFACTS_DIR, f));
        return { name: f, size: stat.size, lastModified: stat.mtime.toISOString() };
      });
    res.json(files);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/artifacts/:filename', (req, res) => {
  const { filename } = req.params;
  if (!isAllowedArtifact(filename)) return res.status(403).json({ error: 'Not allowed' });
  const filePath = path.join(ARTIFACTS_DIR, filename);
  try {
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
    const content = fs.readFileSync(filePath, 'utf-8');
    const stat = fs.statSync(filePath);
    res.json({ filename, content, lastModified: stat.mtime.toISOString() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.put('/api/artifacts/:filename', (req, res) => {
  const { filename } = req.params;
  if (!isAllowedArtifact(filename)) return res.status(403).json({ error: 'Not allowed' });
  const filePath = path.join(ARTIFACTS_DIR, filename);
  try {
    if (!fs.existsSync(ARTIFACTS_DIR)) fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    fs.writeFileSync(filePath, req.body.content || '', 'utf-8');
    broadcast('team_os_updated', { event: 'change', file: filename });
    res.json({ success: true, filename });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Reports API (Results Tab) ---
const REPORTS_DIR = path.join(TEAM_OS_DIR, 'reports');

app.get('/api/reports', (_req, res) => {
  try {
    if (!fs.existsSync(REPORTS_DIR)) return res.json([]);
    const files = fs.readdirSync(REPORTS_DIR)
      .filter(f => f.endsWith('.json') && f !== '_pending.json')
      .map(f => {
        const filePath = path.join(REPORTS_DIR, f);
        try {
          const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
          return {
            id: f.replace('.json', ''),
            filename: f,
            timestamp: data.timestamp || null,
            teamName: data.teamName || '',
            subject: data.subject || '',
            complexity: data.complexity || '',
            duration: data.duration || '',
            sourceCommand: data.sourceCommand || '',
          };
        } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    res.json(files);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/reports/:id', (req, res) => {
  try {
    if (req.params.id === '_pending') return res.status(404).json({ error: 'Report not found' });
    const filePath = path.join(REPORTS_DIR, `${req.params.id}.json`);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Report not found' });
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/reports', (req, res) => {
  try {
    if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });
    const report = req.body;

    // Validate report body (guards against empty/corrupted payloads on Windows)
    if (!report || typeof report !== 'object' || Object.keys(report).length === 0) {
      return res.status(400).json({ error: 'Empty or invalid report body. Ensure Content-Type is application/json and body is valid JSON.' });
    }

    // Ensure valid ISO 8601 UTC timestamp
    if (!report.timestamp || isNaN(new Date(report.timestamp).getTime())) {
      report.timestamp = new Date().toISOString();
    }
    const id = report.id || `${new Date().toISOString().replace(/[:.]/g, '-')}-${(report.teamName || 'unknown').slice(0, 40)}`;
    report.id = id;
    const filePath = path.join(REPORTS_DIR, `${id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(report, null, 2), 'utf-8');
    broadcast('reports_updated', { event: 'new_report', file: `${id}.json` });
    res.json({ success: true, id });
  } catch (e) {
    console.error('[reports] POST error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// --- Metrics API ---
app.get('/api/metrics', (_req, res) => {
  try {
    const memoryPath = path.join(ARTIFACTS_DIR, 'MEMORY.md');
    if (!fs.existsSync(memoryPath)) return res.json({ agents: [], totalSessions: 0 });
    const content = fs.readFileSync(memoryPath, 'utf-8');
    const sections = content.split(/^## /m).filter(Boolean);
    const agentMap = {};
    for (const section of sections) {
      const agentMatches = section.match(/@([\w-]+)/g) || [];
      for (const match of agentMatches) {
        const name = match.slice(1);
        if (!agentMap[name]) agentMap[name] = { name, taskCount: 0 };
        agentMap[name].taskCount++;
      }
    }
    res.json({ agents: Object.values(agentMap), totalSessions: sections.length });
  } catch (e) {
    res.json({ agents: [], totalSessions: 0 });
  }
});

// --- Global error middleware (must be after all routes, before listen) ---
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).json({ error: err.message });
});

// --- File watcher (cross-platform) ---
let debounceTimer = null;
const TEAM_ROOT_GLOB = path.join(PROJECT_ROOT, 'TEAM_*.md');

// CLAUDE_DIR already covers PROJECT_ROOT/.claude/ with depth:3
// On Windows, WSL UNC paths cannot be watched — WSL team data fetched on-demand via 2s cache TTL
const allWatchPaths = [CLAUDE_DIR, TEAM_OS_DIR, MCP_CONFIG, SETTINGS_FILE, TEAM_ROOT_GLOB];

// Watch CLAUDE_HOME teams/ and tasks/ for native team changes.
// Critical when CLAUDE_HOME !== CLAUDE_DIR (common in WSL, Docker, global installs).
// Claude Code always creates teams in $HOME/.claude/teams/, so we must watch there.
if (CLAUDE_HOME !== CLAUDE_DIR) {
  for (const sub of ['teams', 'tasks']) {
    const p = path.join(CLAUDE_HOME, sub);
    try {
      if (fs.existsSync(p) && !allWatchPaths.some(w => p.startsWith(String(w)))) {
        allWatchPaths.push(p);
      }
    } catch { /* skip if inaccessible */ }
  }
}

const watcher = chokidar.watch(allWatchPaths, { ignoreInitial: true, depth: 3 });

watcher.on('error', (err) => {
  // Silently handle watch errors (e.g. UNC paths, permission issues)
  if (err.code !== 'EISDIR' && err.code !== 'EPERM') {
    console.error('  Watcher error:', err.message);
  }
});

watcher.on('all', (event, filePath) => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    // Invalidate team cache on any teams/ change
    if (filePath.includes(path.join('.claude', 'teams')) || filePath.includes('inboxes')) {
      invalidateCache();
      // New team activity detected — unsuppress native data
      if (_nativeSuppressed && (event === 'add' || event === 'change')) {
        _nativeSuppressed = false;
      }
    }

    // Detect team deletion (config.json removed = team deleted)
    if (event === 'unlink' && filePath.endsWith('config.json') && filePath.includes('teams')) {
      invalidateCache();
      // Auto-clear stale artifacts when last team is deleted
      const remaining = discoverTeamsCached();
      if (remaining.length === 0) {
        try { clearArtifacts(); } catch { /* ignore */ }
      }
    }

    let type = 'unknown';
    if (filePath.includes('agents')) type = 'agents';
    else if (filePath.includes('skills')) type = 'skills';
    else if (filePath.includes('commands')) type = 'commands';
    else if (filePath.includes('reports')) type = 'reports';
    else if (filePath.includes('.team-os') || /TEAM_\w+\.md$/.test(filePath)) type = 'team_os';
    else if (filePath.includes(path.join('.claude', 'teams')) || filePath.includes('inboxes')) type = 'team_os';
    else if (filePath.includes('.mcp.json')) type = 'mcp';
    else if (filePath.includes('settings')) type = 'settings';
    broadcast(`${type}_updated`, { event, file: path.basename(filePath) });
  }, 200);
});

// --- Start ---
const httpServer = createServer(app);

// WebSocket: /ws/teams (team runtime events)
const teamsWSS = new WebSocketServer({ server: httpServer, path: '/ws/teams' });
const teamsWS = setupTeamsWebSocket(teamsWSS);

const server = httpServer.listen(PORT, () => {
  console.log(`\n  Agent Office Dashboard`);
  console.log(`  http://localhost:${PORT}\n`);
  console.log(`  Project: ${PROJECT_ROOT}`);
  console.log(`  Watching: .claude/, .team-os/, .mcp.json`);
  console.log(`  WebSocket: ws://localhost:${PORT}/ws/teams\n`);

  // SSE heartbeat every 30s — cleans up dead connections
  setInterval(() => {
    for (const client of clients) {
      try { client.write(':keepalive\n\n'); }
      catch { clients.delete(client); }
    }
  }, 30000);

  // 20-second periodic refresh broadcast (supplements file-watcher SSE)
  setInterval(() => {
    if (clients.size > 0) broadcast('periodic_refresh', { reason: 'scheduled' });
  }, 20000);

  if (process.argv.includes('--open')) {
    const { exec } = require('child_process');
    const url = `http://localhost:${PORT}`;

    function tryOpen(cmds, i) {
      if (i >= cmds.length) { console.log(`  Open ${url} in your browser manually.`); return; }
      exec(cmds[i], { timeout: 5000 }, (err) => { if (err) tryOpen(cmds, i + 1); });
    }

    const cmds = process.platform === 'win32'
      ? [`start "" "${url}"`]
      : process.platform === 'darwin'
      ? [`open "${url}"`]
      : isWSL()
      ? [`cmd.exe /c start "${url}"`, `explorer.exe "${url}"`, `wslview "${url}"`, `xdg-open "${url}"`]
      : [`xdg-open "${url}"`];

    tryOpen(cmds, 0);
  }
}).on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Error: Port ${PORT} already in use.`);
    console.error(`  Set AGENT_OFFICE_PORT env var to use a different port.\n`);
  } else {
    console.error(`\n  Server error: ${err.message}\n`);
  }
  process.exit(1);
});
