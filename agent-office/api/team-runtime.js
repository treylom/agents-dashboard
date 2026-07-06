/**
 * @fileoverview Team runtime state reader for the `.team-os` agent orchestration layer.
 *
 * Reads the `.team-os/runtime/{team_id}/` directory hierarchy to expose team, worker,
 * log, and file-touch state to API consumers.  Schema definitions for the JSON files
 * live in `.team-os/schemas/*.schema.json` (team.schema.json, worker.schema.json,
 * event.schema.json).
 *
 * @module team-runtime
 */
/**
 * team-runtime.js — reads .team-os/runtime/{team_id}/ state.
 * Schema: .team-os/schemas/{team,worker,event}.schema.json
 */
const fs = require('fs/promises');
const path = require('path');

const DEFAULT_ROOT = path.join(__dirname, '..', '..', '.team-os', 'runtime');

/**
 * Regular expression that valid team IDs and worker role names must satisfy.
 * Allows alphanumeric characters plus `.`, `_`, and `-`.
 *
 * @constant {RegExp}
 */
const ID_REGEX = /^[a-zA-Z0-9._-]+$/;

/**
 * Asserts that `id` matches {@link ID_REGEX}.
 *
 * @private
 * @param {string} id    - The identifier string to validate.
 * @param {string} field - Human-readable field name used in the error message.
 * @throws {Error} An error with `code === 'EINVAL'` when `id` is invalid.
 */
function assertId(id, field) {
  if (!ID_REGEX.test(id)) throw Object.assign(new Error(`invalid ${field}`), { code: 'EINVAL' });
}

/**
 * Returns the resolved absolute path to a team's runtime directory.
 *
 * @param {string} teamId          - Team identifier (must match {@link ID_REGEX}).
 * @param {string} [root]          - Override for the runtime root directory.
 * @returns {string} Absolute path `<root>/<teamId>`.
 * @throws {Error} `EINVAL` when `teamId` is invalid.
 */
function teamDir(teamId, root = DEFAULT_ROOT) {
  assertId(teamId, 'team_id');
  return path.join(root, teamId);
}

/**
 * Reads and parses the `team.json` manifest for a given team.
 *
 * @param {string} teamId          - Team identifier (must match {@link ID_REGEX}).
 * @param {string} [root]          - Override for the runtime root directory.
 * @returns {Promise<object>} Parsed team manifest object.
 * @throws {Error} `EINVAL` when `teamId` is invalid.
 * @throws {Error} `ENOENT` when `team.json` does not exist for the given team.
 */
async function readTeam(teamId, root = DEFAULT_ROOT) {
  const file = path.join(teamDir(teamId, root), 'team.json');
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

/**
 * Reads and parses the worker state file (`workers/<role>.json`) for a given team member.
 *
 * @param {string} teamId          - Team identifier (must match {@link ID_REGEX}).
 * @param {string} role            - Worker role name (must match {@link ID_REGEX}).
 * @param {string} [root]          - Override for the runtime root directory.
 * @returns {Promise<object>} Parsed worker state object.
 * @throws {Error} `EINVAL` when `teamId` or `role` is invalid.
 * @throws {Error} `ENOENT` when the worker's JSON file does not exist.
 */
async function readWorker(teamId, role, root = DEFAULT_ROOT) {
  assertId(role, 'role');
  const file = path.join(teamDir(teamId, root), 'workers', `${role}.json`);
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

/**
 * Reads the structured log file for a worker and returns the last `tail` lines.
 * Each line is expected to be a JSON object; non-JSON lines are wrapped as
 * `{ ts: null, level: 'info', msg: <line> }`.  Missing log files are treated as
 * empty — this function never throws for `ENOENT`.
 *
 * @param {string} teamId          - Team identifier (must match {@link ID_REGEX}).
 * @param {string} role            - Worker role name (must match {@link ID_REGEX}).
 * @param {number} [tail=50]       - Maximum number of tail log lines to return.
 * @param {string} [root]          - Override for the runtime root directory.
 * @returns {Promise<{lines: Array<{ts: string|null, level: string, msg: string}>}>}
 *   Object with a `lines` array of parsed log entries (empty when file is missing).
 * @throws {Error} Any error other than `ENOENT` is re-thrown.
 */
async function readLogs(teamId, role, tail = 50, root = DEFAULT_ROOT) {
  assertId(role, 'role');
  const file = path.join(teamDir(teamId, root), 'logs', `${role}.log`);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const all = raw.trim().split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return { ts: null, level: 'info', msg: l }; }
    });
    return { lines: all.slice(-tail) };
  } catch (e) {
    if (e.code === 'ENOENT') return { lines: [] };
    throw e;
  }
}

/**
 * Reads `files/touched.jsonl` and returns entries whose `role` field matches the
 * given worker role.  Missing files are treated as empty — this function never
 * throws for `ENOENT`.
 *
 * @param {string} teamId          - Team identifier (must match {@link ID_REGEX}).
 * @param {string} role            - Worker role name used to filter touch records.
 * @param {string} [root]          - Override for the runtime root directory.
 * @returns {Promise<{files: Array<object>}>}
 *   Object with a `files` array of touch-record objects (empty when file is missing).
 * @throws {Error} Any error other than `ENOENT` is re-thrown.
 */
async function readFiles(teamId, role, root = DEFAULT_ROOT) {
  assertId(role, 'role');
  const file = path.join(teamDir(teamId, root), 'files', 'touched.jsonl');
  try {
    const raw = await fs.readFile(file, 'utf8');
    const all = raw.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { files: all.filter((f) => f.role === role) };
  } catch (e) {
    if (e.code === 'ENOENT') return { files: [] };
    throw e;
  }
}

/**
 * Scans the runtime root and partitions all teams into active (no `completed_at`)
 * and recent (has `completed_at`, capped at 10, newest-first).  Directories whose
 * names do not match {@link ID_REGEX} or whose `team.json` cannot be parsed are
 * silently skipped.
 *
 * @param {string} [root]          - Override for the runtime root directory.
 * @returns {Promise<{active: Array<object>, recent: Array<object>}>}
 *   `active` — all running teams sorted by `created_at` descending.
 *   `recent` — up to 10 completed teams sorted by `completed_at` descending.
 * @throws {Error} Any error other than `ENOENT` on the root directory is re-thrown.
 */
async function listActive(root = DEFAULT_ROOT) {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const active = [], recent = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (!ID_REGEX.test(e.name)) continue;
      try {
        const t = await readTeam(e.name, root);
        if (t.completed_at) recent.push(t); else active.push(t);
      } catch {}
    }
    recent.sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''));
    active.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return { active, recent: recent.slice(0, 10) };
  } catch (e) {
    if (e.code === 'ENOENT') return { active: [], recent: [] };
    throw e;
  }
}

module.exports = { readTeam, readWorker, readLogs, readFiles, listActive, teamDir, ID_REGEX };
