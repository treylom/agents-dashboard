const fs = require('fs');
const path = require('path');

const PIPELINE_DEFS = [
  { id: 'ak-noon', label: 'AK noon', nextSlot: '12:00 KST' },
  { id: 'ak-evening', label: 'AK evening', nextSlot: '18:30 KST' },
  { id: 'community-v2', label: 'community-v2', nextSlot: '06:30/18:30 KST' },
  { id: 'mirror-push', label: 'mirror push', nextSlot: 'every 900s' },
  { id: 'morning-brief', label: 'morning brief', nextSlot: '08:30 KST' },
];

function safeRead(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function candidatePaths(def, options = {}) {
  const roots = [
    options.pipelineStateDir,
    options.teamOsDir && path.join(options.teamOsDir, 'pipelines'),
    options.teamOsDir && path.join(options.teamOsDir, 'control-pipelines'),
  ].filter(Boolean);

  const files = [];
  for (const root of roots) {
    files.push(path.join(root, `${def.id}.json`));
    files.push(path.join(root, `${def.id}.log`));
  }
  return files;
}

function parseStatusToken(value) {
  const text = String(value || '').toLowerCase();
  if (/success|ok|green|passed|complete|done/.test(text)) return 'success';
  if (/skip|skipped|noop|no-op/.test(text)) return 'skip';
  if (/fail|failed|error|red|blocked/.test(text)) return 'failed';
  return 'unknown';
}

function parseTimestamp(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function formatKst(ts) {
  if (!Number.isFinite(ts)) return 'unknown';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts)).replace(',', '');
}

function sparkSymbol(result) {
  if (result === 'success') return '●';
  if (result === 'skip') return '◌';
  if (result === 'failed') return '×';
  return '·';
}

function normalizeRecent(values, fallback) {
  const recent = Array.isArray(values) ? values : [];
  const statuses = recent.map(parseStatusToken).filter(Boolean).slice(-3);
  while (statuses.length < 3) statuses.unshift(fallback || 'unknown');
  return statuses.slice(-3);
}

function parseJsonState(text) {
  try {
    const data = JSON.parse(text);
    const ts = parseTimestamp(
      data.lastRun || data.last_run || data.lastRunAt || data.completedAt ||
      data.completed_at || data.timestamp || data.ts,
    );
    const result = parseStatusToken(data.result || data.status || data.state || data.outcome);
    return {
      ts,
      result,
      nextSlot: data.nextSlot || data.next_slot || data.next || '',
      recent: normalizeRecent(data.recent || data.history || data.last3, result),
    };
  } catch {
    return null;
  }
}

function parseLogState(text) {
  const lines = String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
  if (!lines.length) return null;
  const tail = lines.slice(-20);
  const statusLines = tail.map(parseStatusToken).filter(status => status !== 'unknown');
  const lastStatus = statusLines.at(-1) || 'unknown';
  const lastLine = tail.at(-1) || '';
  const timestampMatch = lastLine.match(/\d{4}-\d{2}-\d{2}[T ][0-9:.+-]+Z?/);
  return {
    ts: timestampMatch ? parseTimestamp(timestampMatch[0]) : null,
    result: lastStatus,
    nextSlot: '',
    recent: normalizeRecent(statusLines, lastStatus),
  };
}

function readPipeline(def, options = {}) {
  for (const filePath of candidatePaths(def, options)) {
    const text = safeRead(filePath);
    if (text === null) continue;
    const parsed = filePath.endsWith('.json') ? parseJsonState(text) : parseLogState(text);
    if (!parsed) continue;
    const result = parsed.result || 'unknown';
    const recent = parsed.recent || normalizeRecent([], result);
    return {
      id: def.id,
      label: def.label,
      lastRun: formatKst(parsed.ts),
      result,
      nextSlot: parsed.nextSlot || def.nextSlot,
      spark: recent.map(sparkSymbol).join(''),
      source: filePath,
    };
  }

  return {
    id: def.id,
    label: def.label,
    lastRun: 'unknown',
    result: 'unknown',
    nextSlot: def.nextSlot,
    spark: '···',
    source: 'unknown',
  };
}

function getPipelineBoard(options = {}) {
  const pipelineStateDir = process.env.AGENT_OFFICE_PIPELINE_STATE_DIR || options.pipelineStateDir;
  const rows = PIPELINE_DEFS.map(def => readPipeline(def, { ...options, pipelineStateDir }));
  const known = rows.filter(row => row.source !== 'unknown').length;
  return {
    status: known > 0 ? 'ok' : 'unknown',
    source: known > 0 ? 'collectors/pipelines.js' : 'unknown',
    rows,
  };
}

module.exports = { getPipelineBoard, PIPELINE_DEFS };
