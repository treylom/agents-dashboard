/**
 * TeamSelector — dropdown listing active + recent teams.
 */

export async function renderTeamSelector(container, { apiBase = '', onSelect, selectedId }) {
  container.innerHTML = '';

  let teams = { active: [], recent: [] };
  try {
    const res = await fetch(`${apiBase}/api/teams/active`);
    if (res.ok) teams = await res.json();
  } catch {}

  const select = document.createElement('select');
  select.className = 'team-panel-selector';

  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Select team…';
  select.appendChild(placeholder);

  if (teams.active.length) {
    const og = document.createElement('optgroup');
    og.label = 'Active';
    for (const t of teams.active) {
      const o = document.createElement('option');
      o.value = t.team_id;
      o.textContent = `${t.name || t.team_id} (${t.team_id})`;
      if (selectedId && t.team_id === selectedId) o.selected = true;
      og.appendChild(o);
    }
    select.appendChild(og);
  }
  if (teams.recent.length) {
    const og = document.createElement('optgroup');
    og.label = 'Recent';
    for (const t of teams.recent) {
      const o = document.createElement('option');
      o.value = t.team_id;
      o.textContent = `${t.name || t.team_id} (${t.team_id})`;
      og.appendChild(o);
    }
    select.appendChild(og);
  }

  select.addEventListener('change', () => {
    if (onSelect && select.value) onSelect(select.value);
  });

  container.appendChild(select);
  return { counts: { active: teams.active.length, recent: teams.recent.length } };
}
