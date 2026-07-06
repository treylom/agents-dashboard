/**
 * @fileoverview Express router for /api/teams/*.
 *
 * Mount example:
 * ```js
 * app.use('/api/teams', teamsRouter({ runtimeRoot }))
 * ```
 *
 * Endpoints (7 total):
 * - GET  /active                          — list all active teams
 * - GET  /registry                        — list available team templates
 * - GET  /:teamId                         — get a single team's state
 * - GET  /:teamId/workers/:role           — get a single worker's state
 * - GET  /:teamId/workers/:role/logs      — tail worker log lines
 * - GET  /:teamId/workers/:role/files     — list worker output files
 * - POST /:teamId/focus                   — focus a team (planned v2)
 */
const express = require('express');
const runtime = require('./team-runtime');
const registry = require('./team-registry');

/**
 * @constant {RegExp} VALID_ID
 * Allowlist pattern for team IDs and role names.
 * Permits alphanumeric characters plus `.`, `_`, and `-`.
 */
const VALID_ID = /^[a-zA-Z0-9._-]+$/;

/**
 * Creates and returns an Express router that handles all /api/teams/* endpoints.
 *
 * @param {Object} [options={}] - Configuration options.
 * @param {string} [options.runtimeRoot] - Override the default runtime root directory
 *   used by team-runtime helpers to locate team state files.
 * @returns {express.Router} Configured Express router instance.
 */
function teamsRouter({ runtimeRoot } = {}) {
  const router = express.Router();
  const rootArg = runtimeRoot || undefined;

  /**
   * GET /active
   * Returns a list of all currently active teams.
   *
   * @response 200 {Array<Object>} Array of active team state objects.
   * @response 500 {Object} { error: string }
   */
  router.get('/active', async (_req, res) => {
    try {
      res.json(await runtime.listActive(rootArg));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  /**
   * GET /registry
   * Returns the list of available team templates from the registry.
   *
   * @response 200 {Object} { templates: Array<Object> }
   * @response 500 {Object} { error: string }
   */
  router.get('/registry', async (_req, res) => {
    try {
      res.json({ templates: await registry.listTemplates() });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  /**
   * GET /:teamId
   * Returns the full state object for a single team.
   *
   * @param {string} teamId - Team identifier (must match VALID_ID pattern).
   * @response 200 {Object} Team state object.
   * @response 400 {Object} { error: 'invalid team_id' } — teamId fails validation.
   * @response 404 {Object} { error: 'team not found' } — team directory absent.
   * @response 500 {Object} { error: string }
   */
  router.get('/:teamId', async (req, res) => {
    if (!VALID_ID.test(req.params.teamId)) {
      return res.status(400).json({ error: 'invalid team_id' });
    }
    try {
      const team = await runtime.readTeam(req.params.teamId, rootArg);
      // Enrich nodes with live worker state (status/phase/current_codex_mode).
      // Needed so clients selecting mid-flight teams don't miss state set before subscription.
      if (Array.isArray(team.nodes)) {
        await Promise.all(team.nodes.map(async (n) => {
          if (!n.role || !VALID_ID.test(n.role)) return;
          try {
            const w = await runtime.readWorker(req.params.teamId, n.role, rootArg);
            n.status = w.status;
            n.phase = w.phase;
            n.phase_name = w.phase_name;
            n.current_codex_mode = w.current_codex_mode || null;
            n.last_heartbeat = w.last_heartbeat;
          } catch { /* worker state not yet present — leave node as-is */ }
        }));
      }
      res.json(team);
    } catch (e) {
      if (e.code === 'ENOENT') return res.status(404).json({ error: 'team not found' });
      if (e.code === 'EINVAL') return res.status(400).json({ error: e.message });
      res.status(500).json({ error: e.message });
    }
  });

  /**
   * GET /:teamId/workers/:role
   * Returns the state object for a single worker within a team.
   *
   * @param {string} teamId - Team identifier (must match VALID_ID pattern).
   * @param {string} role   - Worker role name (must match VALID_ID pattern).
   * @response 200 {Object} Worker state object.
   * @response 400 {Object} { error: 'invalid id' } — teamId or role fails validation.
   * @response 404 {Object} { error: 'worker not found' } — worker state file absent.
   * @response 500 {Object} { error: string }
   */
  router.get('/:teamId/workers/:role', async (req, res) => {
    if (!VALID_ID.test(req.params.teamId) || !VALID_ID.test(req.params.role)) {
      return res.status(400).json({ error: 'invalid id' });
    }
    try {
      res.json(await runtime.readWorker(req.params.teamId, req.params.role, rootArg));
    } catch (e) {
      if (e.code === 'ENOENT') return res.status(404).json({ error: 'worker not found' });
      if (e.code === 'EINVAL') return res.status(400).json({ error: e.message });
      res.status(500).json({ error: e.message });
    }
  });

  /**
   * GET /:teamId/workers/:role/logs
   * Returns the last N lines of a worker's log file.
   *
   * @param {string} teamId         - Team identifier (must match VALID_ID pattern).
   * @param {string} role           - Worker role name (must match VALID_ID pattern).
   * @param {number} [query.tail=50] - Number of lines to return (max 1000).
   * @response 200 {Object} { team_id, role, lines: string[], ...logMeta }
   * @response 400 {Object} { error: string } — invalid id or EINVAL from runtime.
   * @response 500 {Object} { error: string }
   */
  router.get('/:teamId/workers/:role/logs', async (req, res) => {
    if (!VALID_ID.test(req.params.teamId) || !VALID_ID.test(req.params.role)) {
      return res.status(400).json({ error: 'invalid id' });
    }
    try {
      const tail = Math.min(parseInt(req.query.tail || '50', 10) || 50, 1000);
      const logs = await runtime.readLogs(req.params.teamId, req.params.role, tail, rootArg);
      res.json({ team_id: req.params.teamId, role: req.params.role, ...logs });
    } catch (e) {
      if (e.code === 'EINVAL') return res.status(400).json({ error: e.message });
      res.status(500).json({ error: e.message });
    }
  });

  /**
   * GET /:teamId/workers/:role/files
   * Returns the list of output files produced by a worker.
   *
   * @param {string} teamId - Team identifier (must match VALID_ID pattern).
   * @param {string} role   - Worker role name (must match VALID_ID pattern).
   * @response 200 {Object} { team_id, role, files: string[], ...fileMeta }
   * @response 400 {Object} { error: string } — invalid id or EINVAL from runtime.
   * @response 500 {Object} { error: string }
   */
  router.get('/:teamId/workers/:role/files', async (req, res) => {
    if (!VALID_ID.test(req.params.teamId) || !VALID_ID.test(req.params.role)) {
      return res.status(400).json({ error: 'invalid id' });
    }
    try {
      const files = await runtime.readFiles(req.params.teamId, req.params.role, rootArg);
      res.json({ team_id: req.params.teamId, role: req.params.role, ...files });
    } catch (e) {
      if (e.code === 'EINVAL') return res.status(400).json({ error: e.message });
      res.status(500).json({ error: e.message });
    }
  });

  /**
   * POST /:teamId/focus
   * Sets the focus state for a team. Currently returns 501 (planned for v2).
   *
   * @param {string} teamId - Team identifier (must match VALID_ID pattern).
   * @response 400 {Object} { error: 'invalid team_id' } — teamId fails validation.
   * @response 501 {Object} { error: 'focus endpoint planned for v2' }
   */
  router.post('/:teamId/focus', express.json(), (req, res) => {
    if (!VALID_ID.test(req.params.teamId)) {
      return res.status(400).json({ error: 'invalid team_id' });
    }
    res.status(501).json({ error: 'focus endpoint planned for v2' });
  });

  return router;
}

module.exports = { teamsRouter };
