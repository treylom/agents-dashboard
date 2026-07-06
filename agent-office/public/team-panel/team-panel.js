/**
 * TeamPanel — top-level assembly of org-chart + detail-panel + selector.
 *
 * Usage:
 *   import { mountTeamPanel } from './team-panel/team-panel.js';
 *   mountTeamPanel(document.getElementById('team-panel-root'));
 */

import { subscribe, getState, loadTeam, selectRole, connect, setActiveTeam } from './state/teamStore.js';
import { renderOrgChart } from './org-chart.js';
import { renderDetailPanel } from './detail-panel.js';
import { renderTeamSelector } from './team-selector.js';

const API_BASE = '';  // same origin

// Inject stylesheet once (vanilla HTML environment — no bundler)
function ensureStylesLoaded() {
  if (document.getElementById('team-panel-styles')) return;
  const link = document.createElement('link');
  link.id = 'team-panel-styles';
  link.rel = 'stylesheet';
  link.href = '/team-panel/styles/org-chart.css';
  document.head.appendChild(link);
}

export function mountTeamPanel(root, { apiBase = API_BASE } = {}) {
  ensureStylesLoaded();
  root.classList.add('team-panel');
  root.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'team-panel-header';
  root.appendChild(header);

  const selectorMount = document.createElement('div');
  header.appendChild(selectorMount);

  const countLabel = document.createElement('span');
  countLabel.className = 'team-panel-count';
  header.appendChild(countLabel);

  const orgMount = document.createElement('div');
  root.appendChild(orgMount);

  const detailMount = document.createElement('div');
  root.appendChild(detailMount);

  async function refreshSelector() {
    const { counts } = await renderTeamSelector(selectorMount, {
      apiBase,
      selectedId: getState().activeTeamId,
      onSelect: (teamId) => loadTeam(teamId, apiBase),
    });
    countLabel.textContent = `${counts.active} active · ${counts.recent} recent`;
  }

  function render() {
    const s = getState();
    const activeTeam = s.activeTeamId ? s.teams[s.activeTeamId] : null;

    if (!activeTeam || !activeTeam.nodes || activeTeam.nodes.length === 0) {
      orgMount.innerHTML = '';
      const empty = document.createElement('div');
      empty.className = 'team-panel-empty';
      empty.innerHTML = `No team selected. Run <code>/tofu-at</code> or <code>/tofu-at-codex</code> to spawn.`;
      orgMount.appendChild(empty);
      detailMount.innerHTML = '';
      return;
    }

    renderOrgChart(orgMount, activeTeam.nodes, {
      onSelectNode: (node) => selectRole(node.role),
    });

    if (s.selectedRole) {
      renderDetailPanel(detailMount, {
        teamId: s.activeTeamId,
        role: s.selectedRole,
        apiBase,
      });
    } else {
      detailMount.innerHTML = '';
    }
  }

  subscribe(render);
  connect(apiBase);
  refreshSelector();
  render();

  // Auto-refresh selector every 5s so newly spawned teams appear without page reload.
  // Non-destructive: existing selection preserved via selectedId arg.
  const selectorTimer = setInterval(refreshSelector, 5000);

  return {
    refresh: refreshSelector,
    setActiveTeam,
    destroy: () => clearInterval(selectorTimer),
  };
}
