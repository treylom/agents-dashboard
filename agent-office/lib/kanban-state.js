const fs = require('fs');
const path = require('path');
const { PROJECT_ROOT, TEAM_OS_DIR } = require('../config');
const { inferAgentStatus } = require('./inbox-parser');

const ARTIFACTS_DIR = path.join(TEAM_OS_DIR, 'artifacts');

function resolveArtifactPath(filename) {
  const artifactPath = path.join(ARTIFACTS_DIR, filename);
  if (fs.existsSync(artifactPath)) return artifactPath;

  const rootPath = path.join(PROJECT_ROOT, filename);
  if (fs.existsSync(rootPath)) return rootPath;

  return null;
}

function safeRead(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  try { return fs.readFileSync(filePath, 'utf-8'); }
  catch { return ''; }
}

function parseMarkdownTable(content, sectionHeader, { withHeaders = false } = {}) {
  const headerIdx = content.indexOf(sectionHeader);
  if (headerIdx === -1) return withHeaders ? { headers: [], rows: [] } : [];

  const lines = content.slice(headerIdx + sectionHeader.length).split('\n');
  const rows = [];
  let headers = [];
  let headerSkipped = false;
  let separatorSkipped = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) {
      if (headerSkipped && separatorSkipped && rows.length > 0) break;
      if (trimmed === '' || trimmed === '---') continue;
      if (headerSkipped && separatorSkipped) break;
      continue;
    }

    if (!headerSkipped) {
      headers = trimmed.split('|').slice(1, -1).map(cell => cell.trim().toLowerCase());
      headerSkipped = true;
      continue;
    }

    if (!separatorSkipped && /^[\s|:\-]+$/.test(trimmed)) {
      separatorSkipped = true;
      continue;
    }

    rows.push(trimmed.split('|').slice(1, -1).map(cell => cell.trim()));
  }

  return withHeaders ? { headers, rows } : rows;
}

function normalizeName(value) {
  return String(value || '').trim().replace(/^@/, '').toLowerCase();
}

function toCardId(agentName) {
  return `card-${agentName}`;
}

function parseProgress(value) {
  const match = String(value || '').match(/(\d+)%?/);
  if (!match) return null;
  const parsed = parseInt(match[1], 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.min(100, parsed));
}

function parseTimestamp(value) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function truncateNote(value, max = 160) {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function splitAssignees(value) {
  return String(value || '')
    .split(/[,&/]/)
    .map(part => normalizeName(part))
    .filter(Boolean);
}

function readPlanSteps() {
  const content = safeRead(resolveArtifactPath('TEAM_PLAN.md'));
  const stepsTable = parseMarkdownTable(content, '## Steps', { withHeaders: true });
  const headers = stepsTable.headers;
  const rows = stepsTable.rows;

  const idIdx = headers.findIndex(h => /^(id|#|no\.?)/i.test(h));
  const stepIdx = headers.findIndex(h => /^(step|task|name)$/i.test(h));
  const assigneeIdx = headers.findIndex(h => /assign|^agent$|^who$/i.test(h));
  const dependencyIdx = headers.findIndex(h => /dep|depend|after/i.test(h));

  return rows.map(row => ({
    id: (idIdx >= 0 ? row[idIdx] : row[0]) || '',
    step: (stepIdx >= 0 ? row[stepIdx] : row[1]) || '',
    assignee: (assigneeIdx >= 0 ? row[assigneeIdx] : row[2]) || '',
    dependency: (dependencyIdx >= 0 ? row[dependencyIdx] : row[3]) || '',
  })).filter(step => step.step);
}

function readProgressRows() {
  const content = safeRead(resolveArtifactPath('TEAM_PROGRESS.md'));
  const rows = parseMarkdownTable(content, '## Status Board');

  return rows.map(row => ({
    agent: (row[0] || '').trim(),
    task: (row[1] || '').trim(),
    progress: parseProgress(row[2]),
    updated: (row[3] || '').trim(),
    note: (row[4] || '').trim(),
  })).filter(row => row.agent);
}

function findStepTask(steps, memberName) {
  const normalized = normalizeName(memberName);
  const match = steps.find(step => splitAssignees(step.assignee).includes(normalized));
  return match ? match.step : '';
}

function findProgressRow(rows, memberName) {
  const normalized = normalizeName(memberName);
  return rows.find(row => normalizeName(row.agent) === normalized) || null;
}

function findOverlay(progressData, memberName) {
  const normalized = normalizeName(memberName);
  const entry = progressData?.[memberName]
    || progressData?.[`@${memberName}`]
    || Object.values(progressData || {}).find(item => normalizeName(item?.agent) === normalized);

  if (!entry) return null;
  const progress = parseProgress(entry.progress);
  return { ...entry, progress };
}

function getAgentMessages(teamDetail, memberName) {
  const inboxes = teamDetail?.inboxes || {};
  const received = inboxes[memberName] || inboxes[`@${memberName}`] || [];
  const leadInbox = inboxes['team-lead'] || [];
  const sentToLead = leadInbox.filter(message => normalizeName(message.from) === normalizeName(memberName));

  return [...received, ...sentToLead].sort((a, b) => {
    const left = parseTimestamp(a.timestamp) || 0;
    const right = parseTimestamp(b.timestamp) || 0;
    return left - right;
  });
}

function progressToColumn(progress) {
  if (progress >= 100) return 'done';
  if (progress >= 80) return 'review';
  if (progress >= 1) return 'working';
  return 'queued';
}

function teamToKanbanState(teamDetail, progressData = {}) {
  const members = teamDetail?.config?.members || [];
  const steps = readPlanSteps();
  const progressRows = readProgressRows();
  const state = {
    columns: { queued: [], working: [], review: [], done: [] },
    cards: [],
  };

  for (const member of members) {
    const overlay = findOverlay(progressData, member.name);
    const progressRow = findProgressRow(progressRows, member.name);
    const inferred = inferAgentStatus(member.name, teamDetail?.inboxes || {});
    const messages = getAgentMessages(teamDetail, member.name);
    const firstMessage = messages[0] || null;
    const lastMessage = messages[messages.length - 1] || null;

    let progress = overlay?.progress;
    if (progress == null) progress = progressRow?.progress;
    if (progress == null) progress = inferred?.progress;
    if (progress == null) progress = member.isActive ? 50 : 0;

    progress = Math.max(0, Math.min(100, progress));
    const column = progressToColumn(progress);
    const updatedAt = overlay?.ts || parseTimestamp(progressRow?.updated) || parseTimestamp(lastMessage?.timestamp) || parseTimestamp(firstMessage?.timestamp) || null;
    const startedAt = parseTimestamp(firstMessage?.timestamp) || updatedAt;

    const card = {
      id: toCardId(member.name),
      agent: member.name,
      model: member.model || '',
      task: overlay?.task || progressRow?.task || findStepTask(steps, member.name) || inferred?.task || '',
      column,
      progress,
      note: truncateNote(overlay?.note || progressRow?.note || lastMessage?.text || inferred?.findings || ''),
      startedAt,
      updatedAt,
      tmuxPaneId: member.tmuxPaneId || null,
      inboxPath: path.join(teamDetail.teamsDir, teamDetail.name, 'inboxes', `${member.name}.json`),
    };

    state.cards.push(card);
    state.columns[column].push(card.id);
  }

  return state;
}

function extractDependencies(planContent) {
  const stepsTable = parseMarkdownTable(planContent || '', '## Steps', { withHeaders: true });
  const headers = stepsTable.headers;
  const rows = stepsTable.rows;

  const idIdx = headers.findIndex(h => /^(id|#|no\.?)/i.test(h));
  const assigneeIdx = headers.findIndex(h => /assign|^agent$|^who$/i.test(h));
  const dependencyIdx = headers.findIndex(h => /dep|depend|after/i.test(h));

  const steps = rows.map(row => ({
    id: String((idIdx >= 0 ? row[idIdx] : row[0]) || '').trim(),
    assignee: String((assigneeIdx >= 0 ? row[assigneeIdx] : row[2]) || '').trim(),
    dependency: String((dependencyIdx >= 0 ? row[dependencyIdx] : row[3]) || '').trim(),
  })).filter(step => step.id && step.assignee);

  const byId = new Map(steps.map(step => [step.id, step]));
  const seen = new Set();
  const edges = [];

  for (const step of steps) {
    const refs = step.dependency.match(/\d+/g) || [];
    for (const ref of refs) {
      const upstream = byId.get(ref);
      if (!upstream) continue;

      for (const fromAssignee of splitAssignees(upstream.assignee)) {
        for (const toAssignee of splitAssignees(step.assignee)) {
          if (!fromAssignee || !toAssignee || fromAssignee === toAssignee) continue;
          const edgeKey = `${fromAssignee}->${toAssignee}`;
          if (seen.has(edgeKey)) continue;
          seen.add(edgeKey);
          edges.push({
            from: toCardId(fromAssignee),
            to: toCardId(toAssignee),
            type: 'blocks',
          });
        }
      }
    }
  }

  return edges;
}

module.exports = { teamToKanbanState, extractDependencies };
