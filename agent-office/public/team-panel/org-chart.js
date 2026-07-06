/**
 * OrgChart — vertical tree layout using d3-hierarchy.
 * Renders nodes inside <foreignObject> so NodeCard DOM remains styleable via CSS.
 *
 * v1.1 — adds a floating "Codex" bus node on the right side.
 * Any worker with `current_codex_mode` set (exec|rescue|review) emits an animated
 * edge to the Codex node, color-coded by mode.
 */
import { hierarchy, tree } from 'https://cdn.jsdelivr.net/npm/d3-hierarchy@3.1.2/+esm';
import { linkVertical } from 'https://cdn.jsdelivr.net/npm/d3-shape@3.2.0/+esm';
import { renderNodeCard } from './node-card.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function curvedPath(x1, y1, x2, y2) {
  const mx = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
}

export function renderOrgChart(container, nodes, { onSelectNode } = {}) {
  container.innerHTML = '';
  container.className = 'org-chart-canvas';

  if (!nodes || nodes.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'team-panel-empty';
    empty.textContent = 'No team nodes yet.';
    container.appendChild(empty);
    return;
  }

  const root = nodes.find(n => !n.parent_id) || nodes[0];
  const rootHierarchy = hierarchy(root, n =>
    nodes.filter(x => x.parent_id === n.id)
  );
  const treeLayout = tree().nodeSize([240, 160]);
  const laidOut = treeLayout(rootHierarchy);

  const descendants = laidOut.descendants();
  const xs = descendants.map(d => d.x);
  const ys = descendants.map(d => d.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);

  // Layout canvas — add room on the right for the Codex bus node.
  const CODEX_X_OFFSET = 280;   // px to the right of maxX
  const width  = (maxX - minX) + 320 + CODEX_X_OFFSET + 120;
  const height = maxY + 200;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.display = 'block';
  svg.style.margin = '40px auto';

  const g = document.createElementNS(SVG_NS, 'g');
  const tx = (width / 2) - ((maxX + minX) / 2) - (CODEX_X_OFFSET / 2);
  g.setAttribute('transform', `translate(${tx}, 40)`);
  svg.appendChild(g);

  const linkGen = linkVertical().x(d => d.x).y(d => d.y);

  // === Hierarchy edges (Lead → Workers → DA) ===
  for (const link of laidOut.links()) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', linkGen(link));
    const isActive = link.source.data.status === 'running';
    const isDA = link.target.data.role === 'da';
    path.setAttribute('class', `org-edge${isActive ? ' active' : ''}${isDA ? ' da' : ''}`);
    g.appendChild(path);
  }

  // === Codex bus floating node (always visible on the right) ===
  const codexX = maxX + CODEX_X_OFFSET;
  const codexY = (maxY / 2);

  // Detect any active codex workers to decide bus node status
  const activeWorkers = descendants.filter(d =>
    d.data.current_codex_mode && ['exec', 'rescue', 'review'].includes(d.data.current_codex_mode)
  );
  const busActive = activeWorkers.length > 0;

  // === Codex live-link edges: worker.current_codex_mode → Codex bus ===
  for (const d of activeWorkers) {
    const mode = d.data.current_codex_mode;   // exec | rescue | review
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', curvedPath(d.x + 110, d.y + 30, codexX - 70, codexY));
    path.setAttribute('class', `codex-edge active mode-${mode}`);
    g.appendChild(path);

    // Edge label (mode name)
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', String((d.x + 110 + codexX - 70) / 2));
    label.setAttribute('y', String((d.y + 30 + codexY) / 2 - 4));
    label.setAttribute('class', `codex-edge-label mode-${mode}`);
    label.textContent = `codex/${mode}`;
    g.appendChild(label);
  }

  // Codex bus node (always rendered)
  const codexFo = document.createElementNS(SVG_NS, 'foreignObject');
  codexFo.setAttribute('x', String(codexX - 80));
  codexFo.setAttribute('y', String(codexY - 50));
  codexFo.setAttribute('width', '160');
  codexFo.setAttribute('height', '110');
  codexFo.style.overflow = 'visible';

  const codexCard = document.createElement('div');
  codexCard.className = `codex-bus-card${busActive ? ' active' : ''}`;
  codexCard.innerHTML = `
    <div class="role-label">codex</div>
    <div class="model-line">
      <span class="status-dot ${busActive ? 'running' : 'idle'}"></span>
      GPT-5.4 · ${busActive ? `${activeWorkers.length} active` : 'idle'}
    </div>
    <div class="phase-line">exec / rescue / review</div>
  `;
  codexFo.appendChild(codexCard);
  g.appendChild(codexFo);

  // === Team nodes via foreignObject ===
  for (const d of descendants) {
    const fo = document.createElementNS(SVG_NS, 'foreignObject');
    fo.setAttribute('x', String(d.x - 110));
    fo.setAttribute('y', String(d.y - 40));
    fo.setAttribute('width', '220');
    fo.setAttribute('height', '140');
    fo.style.overflow = 'visible';

    const card = renderNodeCard(d.data, { onClick: onSelectNode });
    fo.appendChild(card);
    g.appendChild(fo);
  }

  container.appendChild(svg);
}
