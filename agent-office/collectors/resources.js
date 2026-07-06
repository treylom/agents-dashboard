const fs = require('fs');
const path = require('path');

function kstDate(now = Date.now()) {
  return new Date(now + (9 * 60 * 60 * 1000)).toISOString().slice(0, 10);
}

function safeRead(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'unknown';
  const gb = bytes / (1024 ** 3);
  return `${gb.toFixed(gb >= 10 ? 0 : 1)} GB`;
}

function statusFromPercent(percent, warningAt = 80, criticalAt = 92) {
  if (!Number.isFinite(percent)) return 'unknown';
  if (percent >= criticalAt) return 'degraded';
  if (percent >= warningAt) return 'warning';
  return 'ok';
}

function readDiskItem(rootPath = process.cwd()) {
  try {
    const stats = fs.statfsSync(rootPath);
    const total = stats.blocks * stats.bsize;
    const free = stats.bavail * stats.bsize;
    const usedPercent = total > 0 ? Math.round(((total - free) / total) * 100) : null;
    return {
      id: 'disk',
      label: 'Disk',
      value: `${formatBytes(free)} free`,
      percent: usedPercent,
      status: statusFromPercent(usedPercent),
      source: 'statfs',
    };
  } catch (error) {
    return {
      id: 'disk',
      label: 'Disk',
      value: 'unknown',
      percent: null,
      status: 'unknown',
      source: 'unknown',
      detail: error.message,
    };
  }
}

function vercelLogCandidates(options = {}) {
  return [
    process.env.AGENT_OFFICE_VERCEL_PUSH_LOG,
    options.teamOsDir && path.join(options.teamOsDir, 'pipelines', 'mirror-push.log'),
    options.teamOsDir && path.join(options.teamOsDir, 'control-pipelines', 'mirror-push.log'),
  ].filter(Boolean);
}

function readVercelPushItem(options = {}) {
  const today = kstDate(options.now);
  for (const filePath of vercelLogCandidates(options)) {
    const text = safeRead(filePath);
    if (text === null) continue;
    const count = text.split('\n').filter(line => (
      line.includes(today) && /push|deploy|vercel|success|skip|fail/i.test(line)
    )).length;
    const percent = Math.min(100, Math.round((count / 100) * 100));
    return {
      id: 'vercel-pushes',
      label: 'Vercel pushes today',
      value: `${count}/100`,
      percent,
      status: count >= 95 ? 'degraded' : count >= 80 ? 'warning' : 'ok',
      source: filePath,
    };
  }

  return {
    id: 'vercel-pushes',
    label: 'Vercel pushes today',
    value: 'unknown',
    percent: null,
    status: 'unknown',
    source: 'unknown',
  };
}

function readBotGaugeItem(officeSessions = {}) {
  const sessionValues = Object.values(officeSessions || {});
  const bots = new Set(sessionValues.map(session => session && session.bot).filter(Boolean));
  const active = bots.size;
  const roster = Number.parseInt(process.env.AGENT_OFFICE_BOT_ROSTER_COUNT || '7', 10);
  const total = Number.isFinite(roster) && roster > 0 ? roster : Math.max(active, 1);
  return {
    id: 'bot-gauge',
    label: 'Bot gauge',
    value: `${active}/${total}`,
    percent: Math.min(100, Math.round((active / total) * 100)),
    status: active > 0 ? 'ok' : 'unknown',
    source: 'office_state.sessions',
  };
}

function aggregateStatus(items) {
  if (items.some(item => item.status === 'degraded')) return 'degraded';
  if (items.some(item => item.status === 'warning')) return 'warning';
  if (items.every(item => item.status === 'unknown')) return 'unknown';
  return 'ok';
}

function getResourceStatus(options = {}) {
  const items = [
    readBotGaugeItem(options.officeSessions),
    readVercelPushItem(options),
    readDiskItem(options.projectRoot),
  ];
  return {
    status: aggregateStatus(items),
    source: 'collectors/resources.js',
    items,
  };
}

module.exports = { getResourceStatus, kstDate };
