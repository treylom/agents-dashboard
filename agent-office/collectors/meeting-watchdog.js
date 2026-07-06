const fs = require('fs');
const os = require('os');
const path = require('path');

function getStateDir(options = {}) {
  return options.stateDir || process.env.CLAUDE_STATE_DIR || path.join(os.homedir(), '.claude-state');
}

function readManifestScalar(text, key) {
  const match = new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(text);
  if (!match) return '';
  return match[1].replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '');
}

function slugMeetingLabel(value, fallback) {
  const base = String(value || fallback || 'meeting')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return base || 'meeting';
}

function getActiveMeetingRooms(options = {}) {
  const rooms = [];
  const dir = getStateDir(options);
  try {
    for (const file of fs.readdirSync(dir).sort()) {
      const match = /^meeting-watchdog-(\d+)\.yaml$/.exec(file);
      if (!match) continue;

      const text = fs.readFileSync(path.join(dir, file), 'utf8');
      if (!/^status:\s*active\b/m.test(text)) continue;

      const blockedOn = readManifestScalar(text, 'blocked_on');
      if (blockedOn && !['none', 'null', 'false', '0'].includes(blockedOn.toLowerCase())) continue;

      const explicitThread = readManifestScalar(text, 'thread_id');
      const threadId = explicitThread || match[1];
      const labelSource = readManifestScalar(text, 'topic_slug') ||
        readManifestScalar(text, 'slug') ||
        `meeting-${threadId.slice(-6)}`;

      rooms.push({
        id: match[1],
        thread_id: threadId,
        label: slugMeetingLabel(labelSource, `meeting-${match[1].slice(-6)}`),
        manifest_file: file,
      });
    }
  } catch {
    // Meeting watchdog is optional.
  }
  return rooms;
}

function resolveOfficeMeetingRoom(signal, payload = {}, options = {}) {
  if (signal !== 'TALK') return null;
  const activeRooms = getActiveMeetingRooms(options);
  const ids = [payload.chat_id, payload.thread_id, payload.parent_chat_id].filter(Boolean).map(String);
  return activeRooms.find(room => ids.includes(String(room.id)) || ids.includes(String(room.thread_id))) || null;
}

function isMeetingRoomStillActive(room, activeRooms = getActiveMeetingRooms()) {
  if (!room) return false;
  return activeRooms.some(active => (
    String(active.id) === String(room.id) ||
    String(active.thread_id) === String(room.thread_id)
  ));
}

module.exports = {
  getActiveMeetingRooms,
  isMeetingRoomStillActive,
  readManifestScalar,
  resolveOfficeMeetingRoom,
  slugMeetingLabel,
};
