const fs = require('fs');
const path = require('path');
const { CLAUDE_DIR, PROJECT_ROOT } = require('../config');

function scanDirectory(dirPath, ext = '.md') {
  if (!fs.existsSync(dirPath)) return [];
  try {
    return fs.readdirSync(dirPath)
      .filter(f => f.endsWith(ext) && !f.startsWith('CHANGELOG') && !f.startsWith('BUGS'))
      .map(f => {
        const fullPath = path.join(dirPath, f);
        const stat = fs.statSync(fullPath);
        const content = fs.readFileSync(fullPath, 'utf-8');
        const frontmatter = extractFrontmatter(content);
        return {
          name: f.replace(ext, ''),
          file: f,
          path: fullPath,
          size: stat.size,
          modified: stat.mtime.toISOString(),
          description: frontmatter.description || extractFirstLine(content),
          tags: frontmatter.tags || [],
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

function extractFrontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return {};
  const result = {};
  match[1].split('\n').forEach(line => {
    const [key, ...val] = line.split(':');
    if (key && val.length) result[key.trim()] = val.join(':').trim();
  });
  return result;
}

function extractFirstLine(content) {
  const lines = content.split('\n').filter(l => l.trim() && !l.startsWith('---') && !l.startsWith('#'));
  return (lines[0] || '').slice(0, 120);
}

function getAgents() {
  const claudeAgents = scanDirectory(path.join(CLAUDE_DIR, 'agents'));
  const agyAgents = scanDirectory(path.join(PROJECT_ROOT, 'agent-agy', 'agents'));
  
  const map = new Map();
  claudeAgents.forEach(a => map.set(a.name, a));
  agyAgents.forEach(a => map.set(a.name, a));
  
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function getSkills() {
  const claudeSkills = scanDirectory(path.join(CLAUDE_DIR, 'skills'));
  const agySkills = scanDirectory(path.join(PROJECT_ROOT, 'agent-agy', 'skills'));
  
  const map = new Map();
  claudeSkills.forEach(s => map.set(s.name, s));
  agySkills.forEach(s => map.set(s.name, s));
  
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function getCommands() {
  const claudeCommands = scanDirectory(path.join(CLAUDE_DIR, 'commands'));
  const agyCommands = scanDirectory(path.join(PROJECT_ROOT, 'agent-agy', 'commands'));
  
  // Merge and deduplicate by name, agy wins
  const map = new Map();
  claudeCommands.forEach(c => map.set(c.name, c));
  agyCommands.forEach(c => map.set(c.name, c));
  
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { scanDirectory, getAgents, getSkills, getCommands };
