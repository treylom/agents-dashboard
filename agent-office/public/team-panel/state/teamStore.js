/**
 * Team state store — vanilla JS pub/sub.
 * Mirrors what zustand would provide in React, minus hooks.
 */

const listeners = new Set();
const state = {
  teams: {},             // { team_id: { team_id, name, nodes: [...], ... } }
  activeTeamId: null,
  selectedRole: null,
  logs: {},              // { team_id: { role: [lines] } }
  wsConnection: null,
};

function notify() {
  for (const l of listeners) l(state);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState() {
  return state;
}

export function setActiveTeam(teamId) {
  state.activeTeamId = teamId;
  state.selectedRole = null;
  notify();
}

export function selectRole(role) {
  state.selectedRole = role;
  notify();
}

export async function loadTeam(teamId, apiBase = '') {
  const res = await fetch(`${apiBase}/api/teams/${teamId}`);
  if (!res.ok) return;
  const team = await res.json();
  state.teams[teamId] = team;
  state.activeTeamId = teamId;
  notify();
}

export function connect(apiBase = '') {
  if (state.wsConnection) return;
  const base = apiBase.replace(/^http/, 'ws') || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  const wsUrl = `${base}/ws/teams`;
  try {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'subscribe_all' }));
    ws.onmessage = (e) => {
      try {
        const evt = JSON.parse(e.data);
        reduce(evt);
      } catch {}
    };
    ws.onclose = () => {
      state.wsConnection = null;
      setTimeout(() => connect(apiBase), 2000);
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
    state.wsConnection = ws;
  } catch {
    state.wsConnection = null;
  }
}

function reduce(evt) {
  const tid = evt.team_id;
  if (!tid) return;

  switch (evt.type) {
    case 'team.spawned': {
      if (!state.teams[tid]) {
        state.teams[tid] = { team_id: tid, nodes: [] };
      }
      notify();
      return;
    }
    case 'worker.spawned': {
      const team = state.teams[tid] || { team_id: tid, nodes: [] };
      const exists = team.nodes.find(n => n.role === evt.role);
      if (!exists) {
        team.nodes = [
          ...team.nodes,
          {
            id: evt.role,
            role: evt.role,
            model: evt.model,
            parent_id: evt.parent_id || null,
            status: 'running',
            phase: 1,
            phase_name: 'PLAN',
          },
        ];
        state.teams[tid] = team;
        notify();
      }
      return;
    }
    case 'worker.phase_change':
    case 'worker.status_change': {
      const team = state.teams[tid];
      if (!team) return;
      team.nodes = team.nodes.map(n =>
        n.role === evt.role
          ? { ...n,
              ...(evt.phase != null ? { phase: evt.phase } : {}),
              ...(evt.phase_name ? { phase_name: evt.phase_name } : {}),
              ...(evt.codex_mode !== undefined ? { current_codex_mode: evt.codex_mode } : {}),
              ...(evt.status ? { status: evt.status } : {}),
            }
          : n
      );
      notify();
      return;
    }
    case 'worker.log': {
      const tlogs = state.logs[tid] || {};
      const rlogs = tlogs[evt.role] || [];
      rlogs.push({ ts: evt.at, msg: evt.line, level: evt.level });
      while (rlogs.length > 200) rlogs.shift();
      tlogs[evt.role] = rlogs;
      state.logs[tid] = tlogs;
      notify();
      return;
    }
    case 'team.completed': {
      const team = state.teams[tid];
      if (team) {
        team.completed_at = evt.at;
        notify();
      }
      return;
    }
    default:
      return;
  }
}
