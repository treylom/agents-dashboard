const fs = require('fs');
const path = require('path');

const OFFICE_DESK_TOOLS = new Set([
  'Bash',
  'Edit',
  'Write',
  'Read',
  'Grep',
  'Glob',
  'NotebookEdit',
  'Workflow',
  'Agent',
]);

const OFFICE_TALK_TOOLS = new Set(['AskUserQuestion']);
const OFFICE_TALK_PREFIXES = ['mcp__plugin_discord_discord__', 'mcp__discord__'];

function loadBotRoster() {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'config', 'bot-roster.json'),
    path.resolve(__dirname, '..', 'config', 'bot-roster.json'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return require(candidate);
  }
  return [];
}

const BOT_ROSTER = loadBotRoster();

function isDeskTool(toolName) {
  if (!toolName) return true;
  return OFFICE_DESK_TOOLS.has(toolName) || toolName.startsWith('Task');
}

function isTalkTool(toolName) {
  if (!toolName) return false;
  return OFFICE_TALK_TOOLS.has(toolName) || OFFICE_TALK_PREFIXES.some(prefix => toolName.startsWith(prefix));
}

function classifyOfficeSignal(payload = {}) {
  const event = payload.hook_event_name || '';
  const toolName = payload.tool_name || '';

  if (event === 'Notification' || event === 'PreCompact') return null;
  if (event === 'UserPromptSubmit') return 'TALK';
  if (event === 'SessionStart' || event === 'Stop') return 'IDLE';
  if (event === 'PreToolUse' || event === 'PostToolUse') {
    if (isTalkTool(toolName)) return 'TALK';
    if (isDeskTool(toolName)) return 'DESK';
    return 'DESK';
  }
  if (event === 'SubagentStart' || event === 'SubagentStop' || event === 'TaskCompleted' || event === 'TeammateIdle') {
    return 'DESK';
  }
  return null;
}

function matchesRosterEntry(normalizedCwd, entry) {
  const includes = Array.isArray(entry.cwdIncludes) ? entry.cwdIncludes : [];
  const endsWith = Array.isArray(entry.cwdEndsWith) ? entry.cwdEndsWith : [];
  return includes.some(fragment => normalizedCwd.includes(fragment)) ||
    endsWith.some(fragment => normalizedCwd.endsWith(fragment));
}

function resolveBotFromCwd(cwd, roster = BOT_ROSTER) {
  const normalized = String(cwd || '').replace(/\\/g, '/').replace(/\/$/, '');
  for (const entry of roster || []) {
    if (entry && entry.slug && matchesRosterEntry(normalized, entry)) return entry.slug;
  }
  return 'guest';
}

function normalizeClaudeHookPayload(payload = {}) {
  const sessionId = payload.session_id || payload.sessionId;
  const signal = classifyOfficeSignal(payload);
  if (!sessionId || !signal) return null;

  return {
    sessionId: String(sessionId),
    signal,
    bot: resolveBotFromCwd(payload.cwd),
    cwd: String(payload.cwd || ''),
    tmuxPaneId: String(payload.tmux_pane_id || payload.tmuxPaneId || payload.pane_id || ''),
    hookEventName: String(payload.hook_event_name || ''),
    toolName: String(payload.tool_name || ''),
    chat_id: payload.chat_id,
    thread_id: payload.thread_id,
    parent_chat_id: payload.parent_chat_id,
    raw: payload,
  };
}

module.exports = {
  classifyOfficeSignal,
  isDeskTool,
  isTalkTool,
  loadBotRoster,
  normalizeClaudeHookPayload,
  resolveBotFromCwd,
};
