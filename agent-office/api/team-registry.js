/**
 * team-registry.js — reads .team-os/registry.yaml (single-file format).
 * Plan originally assumed registry/*.yaml dir — adapted to actual single-file layout.
 */
const fs = require('fs/promises');
const path = require('path');
const yaml = require('js-yaml');

const REGISTRY_FILE = path.join(__dirname, '..', '..', '.team-os', 'registry.yaml');

async function listTemplates() {
  try {
    const raw = await fs.readFile(REGISTRY_FILE, 'utf8');
    const doc = yaml.load(raw);
    if (!doc) return [];
    if (Array.isArray(doc.teams)) return doc.teams;
    if (Array.isArray(doc)) return doc;
    return [];
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

module.exports = { listTemplates };
