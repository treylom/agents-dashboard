/**
 * NodeCard — renders a single team member as a card.
 * Pure DOM, no framework.
 */

export function renderNodeCard(node, { onClick } = {}) {
  const card = document.createElement('div');
  const family = (node.model || '').startsWith('claude') ? 'claude' : 'codex';

  card.className = 'node-card';
  card.dataset.status = node.status || 'pending';
  card.dataset.role = node.role || '';
  card.dataset.modelFamily = family;

  const roleLabel = document.createElement('div');
  roleLabel.className = 'role-label';
  roleLabel.textContent = node.role || '';

  const modelLine = document.createElement('div');
  modelLine.className = 'model-line';
  const dot = document.createElement('span');
  dot.className = `status-dot ${node.status || 'waiting'}`;
  modelLine.appendChild(dot);
  modelLine.appendChild(document.createTextNode(`${node.model || 'unknown'} · ${node.status || 'pending'}`));

  card.appendChild(roleLabel);
  card.appendChild(modelLine);

  if (node.phase) {
    const phaseLine = document.createElement('div');
    phaseLine.className = 'phase-line';
    phaseLine.textContent = `Phase ${node.phase} ${node.phase_name || ''}`;
    card.appendChild(phaseLine);
  }

  const badgeRow = document.createElement('div');
  const modelBadge = document.createElement('span');
  modelBadge.className = `badge model-${family}`;
  modelBadge.textContent = family;
  badgeRow.appendChild(modelBadge);

  if (node.current_codex_mode) {
    const codexBadge = document.createElement('span');
    codexBadge.className = 'badge codex-mode';
    codexBadge.textContent = `codex/${node.current_codex_mode}`;
    badgeRow.appendChild(codexBadge);
  }
  card.appendChild(badgeRow);

  if (onClick) {
    card.addEventListener('click', () => onClick(node));
  }

  return card;
}
