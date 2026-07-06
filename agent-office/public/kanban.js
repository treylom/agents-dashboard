(() => {
  const COLUMN_META = {
    queued: { label: 'Queued', color: '#fbbf24' },
    working: { label: 'Working', color: '#22c55e' },
    review: { label: 'Review', color: '#3b82f6' },
    done: { label: 'Done', color: '#6b7280' },
  };

  const COLUMN_ORDER = ['queued', 'working', 'review', 'done'];

  const state = {
    active: false,
    cards: [],
    dependencies: [],
    selectedCardId: null,
    detailTab: 'info',
    spawnPromptByAgent: {},
    sortables: [],
    pollTimer: null,
    elapsedTimer: null,
    overlayFrame: null,
    resizeCleanup: null,
    boardScrollHandler: null,
    windowResizeHandler: null,
    linkMode: false,
    linkSource: null,
    escapeHandler: null,
    overlayClickHandler: null,
  };

  function esc(value) {
    const text = value == null ? '' : String(value);
    if (typeof window.escHtml === 'function') return window.escHtml(text);
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clampProgress(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.max(0, Math.min(100, Math.round(num)));
  }

  function normalizeColumn(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (COLUMN_META[raw]) return raw;
    if (raw === 'pending' || raw === 'idle' || raw === 'waiting') return 'queued';
    if (raw === 'active' || raw === 'in_progress' || raw === 'running' || raw === 'working') return 'working';
    if (raw === 'complete' || raw === 'completed' || raw === 'review') return 'review';
    if (raw === 'done' || raw === 'closed' || raw === 'resolved') return 'done';
    return 'queued';
  }

  function parseTimestamp(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number') return value;
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }

  function timeAgo(timestamp) {
    if (!timestamp) return '—';
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ${minutes % 60}m`;
    const days = Math.floor(hours / 24);
    return `${days}d ${hours % 24}h`;
  }

  function columnClass(column) {
    return `is-${column}`;
  }

  function getBoardEl() {
    return document.getElementById('kanban-board');
  }

  function getContainerEl() {
    return document.getElementById('kanban-container');
  }

  function getOverlayEl() {
    return document.getElementById('kanban-svg-overlay');
  }

  function getDetailEl() {
    return document.getElementById('kanban-detail-panel');
  }

  function ensureKanbanStyles() {
    if (document.querySelector('link[data-kanban-styles]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'kanban.css';
    link.setAttribute('data-kanban-styles', 'true');
    document.head.appendChild(link);
  }

  function groupCards(cards) {
    const grouped = {
      queued: [],
      working: [],
      review: [],
      done: [],
    };
    cards.forEach((card) => {
      const key = normalizeColumn(card.column);
      grouped[key].push(card);
    });
    return grouped;
  }

  function normalizeLogEntry(entry) {
    if (entry == null) return null;
    if (typeof entry === 'string') {
      return { text: entry, time: null };
    }
    return {
      text: entry.text || entry.note || entry.message || entry.task || '',
      time: entry.time || entry.timestamp || entry.updatedAt || null,
    };
  }

  function normalizeCard(card, fallbackColumn) {
    if (!card) return null;
    const id = card.id || card.cardId || card.agentId || card.agent || card.name || `card-${Math.random().toString(36).slice(2, 9)}`;
    const activityLog = Array.isArray(card.activityLog)
      ? card.activityLog.map(normalizeLogEntry).filter(Boolean)
      : [];

    return {
      id: String(id),
      agent: card.agent || card.name || card.title || 'Unknown Agent',
      model: card.model || card.modelName || card.badge || '',
      task: card.task || card.description || card.subject || card.title || '',
      column: normalizeColumn(card.column || card.status || fallbackColumn),
      progress: clampProgress(card.progress ?? card.percent ?? card.percentComplete ?? 0),
      note: card.note || card.activity || card.lastUpdate || card.summary || '',
      startedAt: parseTimestamp(card.startedAt || card.createdAt || card.startTime || card.started),
      updatedAt: parseTimestamp(card.updatedAt || card.lastUpdated || card.timestamp || card.modifiedAt) || Date.now(),
      tmuxPaneId: card.tmuxPaneId || card.tmuxPane || card.paneId || '',
      inboxPath: card.inboxPath || card.inbox || '',
      activityLog,
      raw: card,
    };
  }

  function normalizeDependency(dep) {
    if (!dep) return null;
    const from = dep.fromCardId || dep.from || dep.sourceCardId || dep.source || dep.dependsOn;
    const to = dep.toCardId || dep.to || dep.targetCardId || dep.target || dep.cardId;
    if (!from || !to) return null;

    const status = String(dep.status || dep.state || '').toLowerCase();
    const active = dep.active === true || status === 'active' || status === 'working';
    const waiting = dep.waiting === true || status === 'waiting' || status === 'queued' || !active;

    return {
      from: String(from),
      to: String(to),
      active: !!active,
      waiting: !!waiting,
    };
  }

  function normalizeState(payload) {
    const root = payload && typeof payload === 'object' ? (payload.state || payload) : {};
    let cards = [];

    if (Array.isArray(root.cards)) {
      cards = root.cards.map((card) => normalizeCard(card)).filter(Boolean);
    } else if (root.columns && typeof root.columns === 'object') {
      COLUMN_ORDER.forEach((column) => {
        const columnCards = Array.isArray(root.columns[column]) ? root.columns[column] : [];
        columnCards.forEach((card) => {
          const normalized = normalizeCard(card, column);
          if (normalized) cards.push(normalized);
        });
      });
    }

    const activityLogByCard = root.activityLogByCard && typeof root.activityLogByCard === 'object'
      ? root.activityLogByCard
      : {};

    cards = cards.map((card) => {
      const extraLog = Array.isArray(activityLogByCard[card.id])
        ? activityLogByCard[card.id].map(normalizeLogEntry).filter(Boolean)
        : [];
      if (!extraLog.length) return card;
      return { ...card, activityLog: extraLog.concat(card.activityLog || []) };
    });

    const rawDependencies = Array.isArray(root.dependencies)
      ? root.dependencies
      : (Array.isArray(payload?.dependencies) ? payload.dependencies : []);

    const dependencies = rawDependencies
      .map(normalizeDependency)
      .filter(Boolean);

    return {
      cards,
      dependencies,
    };
  }

  async function getJson(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) {
      const message = await response.text();
      throw new Error(message || `Request failed: ${response.status}`);
    }
    return response.json();
  }

  async function postJson(url, body) {
    return getJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async function deleteJson(url, body) {
    return getJson(url, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function showToast(msg, type) {
    const el = document.createElement('div');
    el.className = 'kanban-toast ' + (type || 'info');
    el.textContent = msg;
    (document.getElementById('kanban-container') || document.body).appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => el.remove(), 3000);
  }

  function updateColumnCounts() {
    COLUMN_ORDER.forEach((column) => {
      const body = document.querySelector(`.kanban-column-body[data-column="${column}"]`);
      const badge = document.querySelector(`.kanban-column-count[data-column-count="${column}"]`);
      if (!body || !badge) return;
      badge.textContent = String(body.querySelectorAll('.kanban-card').length);
    });
  }

  function cleanNote(raw) {
    if (!raw) return '';
    const s = String(raw).trim();
    // Strip raw JSON idle_notification messages
    if (s.startsWith('{') && s.includes('"type"')) {
      try {
        const obj = JSON.parse(s);
        if (obj.summary) return obj.summary.replace(/^\[to [^\]]+\]\s*/, '');
        if (obj.idleReason) return obj.idleReason === 'available' ? 'Idle' : obj.idleReason;
        return '';
      } catch { return s.length > 80 ? s.slice(0, 80) + '…' : s; }
    }
    return s.length > 80 ? s.slice(0, 80) + '…' : s;
  }

  function cardTemplate(card) {
    const meta = COLUMN_META[card.column] || COLUMN_META.queued;
    const note = cleanNote(card.note);
    const startedAt = card.startedAt || card.updatedAt;
    const pct = clampProgress(card.progress);
    const isLinkSource = state.linkMode && state.linkSource === card.id;

    return `
      <article
        class="kanban-card ${columnClass(card.column)}${isLinkSource ? ' kanban-link-source' : ''}"
        data-card-id="${esc(card.id)}"
        data-column="${esc(card.column)}"
        style="--kanban-accent:${meta.color};"
      >
        <div class="kanban-card-header">
          <div class="kanban-card-icon">${typeof window.generateAgentIcon === 'function' ? window.generateAgentIcon(card.agent, 36) : esc(card.agent.slice(0, 2).toUpperCase())}</div>
          <div class="kanban-card-title-wrap">
            <span class="status-dot" style="background:${meta.color}"></span>
            <span class="kanban-card-name">${esc(card.agent)}</span>
          </div>
        </div>
        <div class="kanban-card-task" title="${esc(card.task)}">${esc(card.task || 'Waiting for task…')}</div>
        ${note ? `<div class="kanban-card-note">${esc(note)}</div>` : ''}
        <div class="kanban-card-footer">
          <span class="kanban-card-progress-label">${pct}%</span>
          <span class="kanban-card-elapsed" data-started-at="${startedAt || ''}">${esc(timeAgo(startedAt))}</span>
        </div>
        <div class="progress-bar"><div class="progress-bar-fill" style="width:${pct}%"></div></div>
        <div class="kanban-card-actions">
          <button class="kanban-action-btn" data-action="resume" data-card-id="${esc(card.id)}" title="Resume">▶</button>
          <button class="kanban-action-btn" data-action="stop" data-card-id="${esc(card.id)}" data-pane="${esc(card.tmuxPaneId || '')}" title="Stop">⏹</button>
          <button class="kanban-action-btn" data-action="message" data-card-id="${esc(card.id)}" title="Message">💬</button>
        </div>
      </article>
    `;
  }

  function renderBoard() {
    const board = getBoardEl();
    if (!board) return;

    const grouped = groupCards(state.cards);
    const linkBanner = state.linkMode
      ? `<div class="kanban-link-banner">
           <span>🔗 <strong>Link Mode</strong>: ${state.linkSource ? '대상 카드를 클릭하세요 (화살표 연결)' : '소스 카드를 먼저 클릭하세요'}</span>
           <button class="kanban-link-cancel" id="kanban-link-cancel">✕ 취소</button>
         </div>`
      : '';
    board.innerHTML = `
      <button class="kanban-link-btn${state.linkMode ? ' active' : ''}" id="kanban-link-toggle">🔗 Link Mode</button>
      ${linkBanner}
      ${COLUMN_ORDER.map((column) => {
        const meta = COLUMN_META[column];
        const cards = grouped[column];
        return `
          <section class="kanban-column ${columnClass(column)}" data-column-section="${column}" style="--kanban-accent:${meta.color};">
            <header class="kanban-column-header">
              <div class="kanban-column-title-wrap">
                <span class="kanban-column-title">${meta.label}</span>
                <span class="kanban-column-count" data-column-count="${column}">${cards.length}</span>
              </div>
            </header>
            <div class="kanban-column-body" data-column="${column}">
              ${cards.length ? cards.map(cardTemplate).join('') : '<div class="kanban-empty">No cards</div>'}
            </div>
          </section>
        `;
      }).join('')}
    `;

    bindCardEvents();
    bindLinkModeEvents();
    initSortables();
    renderDetailPanel();
    updateElapsedTimes();
    scheduleOverlayUpdate();
  }

  function getCardById(cardId) {
    return state.cards.find((card) => card.id === cardId) || null;
  }

  function selectCard(cardId) {
    state.selectedCardId = cardId;
    state.detailTab = 'info';
    document.querySelectorAll('.kanban-card').forEach((cardEl) => {
      cardEl.classList.toggle('selected', cardEl.dataset.cardId === cardId);
    });
    renderDetailPanel();
    scheduleOverlayUpdate();
  }

  function exitLinkMode() {
    state.linkMode = false;
    state.linkSource = null;
    renderBoard();
  }

  async function handleLinkClick(cardId) {
    if (!state.linkMode) {
      selectCard(cardId);
      return;
    }

    if (!state.linkSource) {
      state.linkSource = cardId;
      renderBoard();
      return;
    }

    if (state.linkSource === cardId) {
      state.linkSource = null;
      renderBoard();
      return;
    }

    const fromCardId = state.linkSource;
    try {
      await postJson('/api/kanban/link', { fromCardId, toCardId: cardId });
      showToast('Link created', 'success');
      exitLinkMode();
      await refresh();
    } catch (error) {
      showToast(`Link failed: ${error.message}`, 'error');
    }
  }

  function closeDetailPanel() {
    state.selectedCardId = null;
    const detail = getDetailEl();
    if (detail) {
      detail.style.display = 'none';
      detail.innerHTML = '';
    }
    document.querySelectorAll('.kanban-card.selected').forEach((cardEl) => cardEl.classList.remove('selected'));
  }

  function bindCardEvents() {
    document.querySelectorAll('.kanban-card').forEach((cardEl) => {
      cardEl.addEventListener('click', async (event) => {
        const actionBtn = event.target.closest('.kanban-action-btn');
        if (actionBtn) {
          event.stopPropagation();
          const action = actionBtn.dataset.action;
          const cardId = actionBtn.dataset.cardId;
          if (action === 'resume') {
            try {
              await postJson('/api/kanban/message', { cardId, message: 'Resume: please continue' });
              showToast('Message sent', 'success');
              await refresh();
            } catch (error) {
              showToast(`Message failed: ${error.message}`, 'error');
            }
            return;
          }
          if (action === 'stop') {
            const tmuxPaneId = actionBtn.dataset.pane || '';
            if (!tmuxPaneId) return;
            try {
              await postJson('/api/kanban/stop', { cardId, tmuxPaneId });
              showToast('Agent stopped', 'success');
              await refresh();
            } catch (error) {
              showToast(`Stop failed: ${error.message}`, 'error');
            }
            return;
          }
          if (action === 'message') {
            selectCard(cardId);
            return;
          }
        }

        await handleLinkClick(cardEl.dataset.cardId);
      });
    });
  }

  function bindLinkModeEvents() {
    const toggleBtn = document.getElementById('kanban-link-toggle');
    const overlay = getOverlayEl();

    if (toggleBtn) {
      toggleBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        state.linkMode = !state.linkMode;
        state.linkSource = null;
        renderBoard();
      });
    }

    const cancelBtn = document.getElementById('kanban-link-cancel');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        exitLinkMode();
      });
    }

    // Add link-mode class to board for CSS targeting
    const board = getBoardEl();
    if (board) {
      board.classList.toggle('link-mode-active', state.linkMode);
    }

    if (state.escapeHandler) {
      document.removeEventListener('keydown', state.escapeHandler);
    }
    state.escapeHandler = (event) => {
      if (event.key === 'Escape' && state.linkMode) {
        exitLinkMode();
      }
    };
    document.addEventListener('keydown', state.escapeHandler);

    if (overlay) {
      if (state.overlayClickHandler) overlay.removeEventListener('click', state.overlayClickHandler);
      state.overlayClickHandler = async (event) => {
        const path = event.target.closest('path.kanban-dependency-line');
        if (!path) return;
        const fromCardId = path.dataset.fromCardId;
        const toCardId = path.dataset.toCardId;
        if (!fromCardId || !toCardId) return;
        if (!window.confirm('Delete this link?')) return;
        try {
          await deleteJson('/api/kanban/link', { fromCardId, toCardId });
          showToast('Link deleted', 'success');
          await refresh();
        } catch (error) {
          showToast(`Delete failed: ${error.message}`, 'error');
        }
      };
      overlay.addEventListener('click', state.overlayClickHandler);
    }
  }

  function logTemplate(log) {
    const time = parseTimestamp(log.time);
    return `
      <div class="kanban-log-item">
        <div class="kanban-log-time">${esc(time ? new Date(time).toLocaleString() : 'Recent')}</div>
        <div class="kanban-log-text">${esc(cleanNote(log.text) || 'No details')}</div>
      </div>
    `;
  }

  function getSpawnPromptState(agentName) {
    return state.spawnPromptByAgent[agentName] || { loading: false, prompt: undefined, error: '' };
  }

  async function ensureSpawnPrompt(agentName) {
    if (!agentName) return;
    const current = getSpawnPromptState(agentName);
    if (current.loading || current.prompt !== undefined || current.error) return;

    state.spawnPromptByAgent[agentName] = { loading: true, prompt: undefined, error: '' };
    renderDetailPanel();

    try {
      const payload = await getJson(`/api/kanban/spawn-prompt/${encodeURIComponent(agentName)}`);
      state.spawnPromptByAgent[agentName] = {
        loading: false,
        prompt: typeof payload.prompt === 'string' ? payload.prompt : null,
        error: '',
      };
    } catch (error) {
      state.spawnPromptByAgent[agentName] = { loading: false, prompt: null, error: error.message || 'Failed to load spawn prompt' };
    }

    if (state.selectedCardId) renderDetailPanel();
  }

  function spawnPromptTemplate(card) {
    const promptState = getSpawnPromptState(card.agent);
    if (promptState.loading) {
      return '<div class="kanban-spawn-prompt-empty">Loading spawn prompt…</div>';
    }
    if (promptState.error) {
      return `<div class="kanban-spawn-prompt-empty">${esc(promptState.error)}</div>`;
    }
    if (!promptState.prompt) {
      return '<div class="kanban-spawn-prompt-empty">No spawn prompt available</div>';
    }
    return `
      <div class="kanban-spawn-prompt">
        <pre>${esc(promptState.prompt)}</pre>
      </div>
    `;
  }

  function detailInfoTemplate(card, meta) {
    const startedAt = card.startedAt || card.updatedAt;
    const note = cleanNote(card.note);
    const logs = (card.activityLog || []).length
      ? card.activityLog.map(logTemplate).join('')
      : '<div class="kanban-log-empty">No activity log yet.</div>';

    return `
      <div class="kanban-detail-meta-grid">
        <div class="kanban-detail-meta-item"><span>Task</span><strong>${esc(card.task || 'No task description')}</strong></div>
        <div class="kanban-detail-meta-item"><span>Column</span><strong>${esc(meta.label)}</strong></div>
        <div class="kanban-detail-meta-item"><span>Progress</span><strong>${card.progress}%</strong></div>
        <div class="kanban-detail-meta-item"><span>Elapsed</span><strong class="kanban-detail-elapsed" data-started-at="${startedAt || ''}">${esc(timeAgo(startedAt))}</strong></div>
      </div>
      ${note ? `<div class="kanban-detail-note">${esc(note)}</div>` : ''}
      <div class="kanban-detail-log">${logs}</div>
    `;
  }

  function renderDetailBody(card, meta) {
    if (state.detailTab === 'spawn') {
      ensureSpawnPrompt(card.agent).catch((error) => console.error('Spawn prompt fetch failed:', error));
      return spawnPromptTemplate(card);
    }
    return detailInfoTemplate(card, meta);
  }

  function bindDetailActions(card) {
    const detail = getDetailEl();
    if (!detail) return;

    const closeBtn = detail.querySelector('[data-kanban-close]');
    const sendForm = detail.querySelector('[data-kanban-send-form]');
    const stopBtn = detail.querySelector('[data-kanban-stop]');
    const handle = detail.querySelector('.kanban-detail-resize-handle');
    const statusEl = detail.querySelector('.kanban-detail-status');

    if (closeBtn) {
      closeBtn.addEventListener('click', closeDetailPanel);
    }

    detail.querySelectorAll('[data-detail-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const nextTab = tabBtn.dataset.detailTab === 'spawn' ? 'spawn' : 'info';
        if (state.detailTab === nextTab) return;
        state.detailTab = nextTab;
        renderDetailPanel();
      });
    });

    if (sendForm) {
      sendForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const input = detail.querySelector('[data-kanban-message]');
        const message = input ? input.value.trim() : '';
        if (!message) return;
        if (statusEl) statusEl.textContent = 'Sending…';
        try {
          await postJson('/api/kanban/message', { cardId: card.id, message });
          if (input) input.value = '';
          if (statusEl) statusEl.textContent = 'Message sent';
          await refresh();
        } catch (error) {
          if (statusEl) statusEl.textContent = `Send failed: ${error.message}`;
        }
      });
    }

    if (stopBtn) {
      stopBtn.addEventListener('click', async () => {
        if (statusEl) statusEl.textContent = 'Stopping…';
        try {
          await postJson('/api/kanban/stop', { cardId: card.id, tmuxPaneId: card.tmuxPaneId });
          if (statusEl) statusEl.textContent = 'Stop requested';
          await refresh();
        } catch (error) {
          if (statusEl) statusEl.textContent = `Stop failed: ${error.message}`;
        }
      });
    }

    if (handle) bindResizeHandle(handle, detail);
  }

  function renderDetailPanel() {
    const detail = getDetailEl();
    if (!detail) return;

    const card = getCardById(state.selectedCardId);
    if (!card) {
      detail.style.display = 'none';
      detail.innerHTML = '';
      return;
    }

    const meta = COLUMN_META[card.column] || COLUMN_META.queued;

    detail.style.display = 'flex';
    detail.innerHTML = `
      <div class="kanban-detail-resize-handle" title="Resize panel"></div>
      <div class="kanban-detail-shell">
        <div class="kanban-detail-left">
          <div class="kanban-detail-header">
            <div class="kanban-detail-agent">
              <div class="kanban-detail-icon">${typeof window.generateAgentIcon === 'function' ? window.generateAgentIcon(card.agent, 36) : esc(card.agent.slice(0, 2).toUpperCase())}</div>
              <div class="kanban-detail-agent-copy">
                <div class="kanban-detail-title-row">
                  <span class="status-dot" style="background:${meta.color}"></span>
                  <span class="kanban-detail-title">${esc(card.agent)}</span>
                  ${card.model ? `<span class="kanban-model-badge">${esc(card.model)}</span>` : ''}
                </div>
                <div class="kanban-detail-subtitle">${esc(meta.label)} · ${card.progress}% complete</div>
              </div>
            </div>
            <button class="kanban-detail-close" type="button" data-kanban-close>Close</button>
          </div>
          <div class="kanban-detail-tabs" role="tablist" aria-label="Detail tabs">
            <button type="button" class="kanban-detail-tab ${state.detailTab === 'info' ? 'active' : ''}" data-detail-tab="info" role="tab" aria-selected="${state.detailTab === 'info'}">Info</button>
            <button type="button" class="kanban-detail-tab ${state.detailTab === 'spawn' ? 'active' : ''}" data-detail-tab="spawn" role="tab" aria-selected="${state.detailTab === 'spawn'}">Spawn Prompt</button>
          </div>
          <div class="kanban-detail-tab-panel">
            ${renderDetailBody(card, meta)}
          </div>
        </div>
        <div class="kanban-detail-right">
          <form class="kanban-detail-form" data-kanban-send-form>
            <label class="kanban-detail-label" for="kanban-message-input">Message</label>
            <textarea id="kanban-message-input" class="kanban-detail-input" data-kanban-message placeholder="Send a message to this agent"></textarea>
            <div class="kanban-detail-actions">
              <button type="submit" class="kanban-action-btn primary">Send</button>
              <button type="button" class="kanban-action-btn danger" data-kanban-stop ${card.tmuxPaneId ? '' : 'disabled'}>Stop</button>
            </div>
            <div class="kanban-detail-status" aria-live="polite"></div>
          </form>
        </div>
      </div>
    `;

    bindDetailActions(card);
  }

  function bindResizeHandle(handle, panel) {
    if (state.resizeCleanup) {
      state.resizeCleanup();
      state.resizeCleanup = null;
    }

    let startY = 0;
    let startHeight = 0;

    const onMove = (event) => {
      const delta = startY - event.clientY;
      const nextHeight = Math.min(window.innerHeight * 0.5, Math.max(200, startHeight + delta));
      panel.style.height = `${nextHeight}px`;
      scheduleOverlayUpdate();
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    const onDown = (event) => {
      startY = event.clientY;
      startHeight = panel.offsetHeight;
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    };

    handle.addEventListener('mousedown', onDown);
    state.resizeCleanup = () => {
      handle.removeEventListener('mousedown', onDown);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }

  function updateElapsedTimes() {
    document.querySelectorAll('.kanban-card-elapsed[data-started-at], .kanban-detail-elapsed[data-started-at]').forEach((el) => {
      const timestamp = Number(el.dataset.startedAt || 0);
      el.textContent = timeAgo(timestamp);
    });
  }

  function scheduleOverlayUpdate() {
    if (!state.active) return;
    if (state.overlayFrame) cancelAnimationFrame(state.overlayFrame);
    state.overlayFrame = requestAnimationFrame(() => {
      state.overlayFrame = null;
      updateOverlay();
    });
  }

  function updateOverlay() {
    const overlay = getOverlayEl();
    const container = getContainerEl();
    const board = getBoardEl();
    if (!overlay || !container || !board) return;

    const containerRect = container.getBoundingClientRect();
    overlay.setAttribute('width', String(Math.round(containerRect.width)));
    overlay.setAttribute('height', String(Math.round(containerRect.height)));
    overlay.setAttribute('viewBox', `0 0 ${Math.round(containerRect.width)} ${Math.round(containerRect.height)}`);

    const defs = `
      <defs>
        <filter id="kanban-arrow-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feDropShadow dx="0" dy="0" stdDeviation="3" flood-color="#0f172a" flood-opacity="0.8"></feDropShadow>
          <feDropShadow dx="0" dy="0" stdDeviation="1.6" flood-color="#ffffff" flood-opacity="0.18"></feDropShadow>
        </filter>
        <marker id="kanban-arrow-active" markerWidth="16" markerHeight="16" refX="13" refY="8" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M 0 0 L 16 8 L 0 16 z" fill="#4ade80"></path>
        </marker>
        <marker id="kanban-arrow-waiting" markerWidth="16" markerHeight="16" refX="13" refY="8" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M 0 0 L 16 8 L 0 16 z" fill="#94a3b8"></path>
        </marker>
      </defs>
    `;

    const paths = state.dependencies.map((dep) => {
      const fromEl = board.querySelector(`.kanban-card[data-card-id="${CSS.escape(dep.from)}"]`);
      const toEl = board.querySelector(`.kanban-card[data-card-id="${CSS.escape(dep.to)}"]`);
      if (!fromEl || !toEl) return '';

      const fromRect = fromEl.getBoundingClientRect();
      const toRect = toEl.getBoundingClientRect();
      const startX = fromRect.right - containerRect.left + 6;
      const startY = fromRect.top + fromRect.height / 2 - containerRect.top;
      const endX = toRect.left - containerRect.left - 6;
      const endY = toRect.top + toRect.height / 2 - containerRect.top;
      const offset = Math.max(72, Math.abs(endX - startX) * 0.45);
      const path = `M ${startX} ${startY} C ${startX + offset} ${startY}, ${endX - offset} ${endY}, ${endX} ${endY}`;
      const waiting = dep.waiting && !dep.active;
      const stroke = waiting ? '#94a3b8' : '#4ade80';
      const dash = waiting ? 'stroke-dasharray="10 7"' : '';
      const marker = waiting ? 'url(#kanban-arrow-waiting)' : 'url(#kanban-arrow-active)';
      return `<path class="kanban-dependency-line ${waiting ? 'waiting' : 'active'}" data-from-card-id="${esc(dep.from)}" data-to-card-id="${esc(dep.to)}" d="${path}" stroke="${stroke}" ${dash} marker-end="${marker}" filter="url(#kanban-arrow-glow)"></path>`;
    }).join('');

    overlay.innerHTML = defs + paths;
    overlay.style.top = '0px';
    overlay.style.left = '0px';
  }

  async function onCardMoved(cardId, fromColumn, toColumn) {
    if (fromColumn === toColumn) return;
    const card = getCardById(cardId);
    if (card) card.column = toColumn;
    updateColumnCounts();
    scheduleOverlayUpdate();
    renderDetailPanel();

    try {
      await postJson('/api/kanban/move', { cardId, fromColumn, toColumn });
    } catch (error) {
      console.error('Kanban move failed:', error);
      await refresh();
    }
  }

  function clearSortables() {
    state.sortables.forEach((sortable) => sortable.destroy());
    state.sortables = [];
  }

  function initSortables() {
    clearSortables();
    if (typeof window.Sortable === 'undefined') return;

    document.querySelectorAll('.kanban-column-body').forEach((columnBody) => {
      const sortable = window.Sortable.create(columnBody, {
        group: 'agent-office-kanban',
        animation: 180,
        ghostClass: 'sortable-ghost',
        chosenClass: 'dragging',
        dragClass: 'dragging',
        onStart(event) {
          event.item.classList.add('dragging');
          scheduleOverlayUpdate();
        },
        onEnd(event) {
          event.item.classList.remove('dragging');
          const cardId = event.item.dataset.cardId;
          const fromColumn = event.from.dataset.column;
          const toColumn = event.to.dataset.column;
          const destinationEmpty = event.to.querySelector('.kanban-empty');
          if (destinationEmpty) destinationEmpty.remove();
          if (!event.from.querySelector('.kanban-card')) {
            event.from.innerHTML = '<div class="kanban-empty">No cards</div>';
          }
          onCardMoved(cardId, fromColumn, toColumn);
        },
        onChange() {
          scheduleOverlayUpdate();
        },
      });
      state.sortables.push(sortable);
    });
  }

  function applyState(nextState) {
    state.cards = nextState.cards || [];
    state.dependencies = nextState.dependencies || [];

    if (state.selectedCardId && !getCardById(state.selectedCardId)) {
      state.selectedCardId = null;
    }

    renderBoard();
  }

  async function refresh() {
    const payload = await getJson('/api/kanban/state');
    applyState(normalizeState(payload));
  }

  function mergePartialState(data) {
    let changed = false;

    if (Array.isArray(data.cards)) {
      data.cards.map((card) => normalizeCard(card)).filter(Boolean).forEach((nextCard) => {
        const index = state.cards.findIndex((card) => card.id === nextCard.id);
        if (index >= 0) state.cards[index] = { ...state.cards[index], ...nextCard };
        else state.cards.push(nextCard);
        changed = true;
      });
    }

    if (data.columns && typeof data.columns === 'object') {
      Object.entries(data.columns).forEach(([column, columnCards]) => {
        if (!Array.isArray(columnCards)) return;
        const normalizedColumn = normalizeColumn(column);
        const normalizedCards = columnCards.map((card) => normalizeCard(card, normalizedColumn)).filter(Boolean);
        const incomingIds = new Set(normalizedCards.map((card) => card.id));
        state.cards = state.cards.filter((card) => card.column !== normalizedColumn || incomingIds.has(card.id));
        normalizedCards.forEach((nextCard) => {
          const index = state.cards.findIndex((card) => card.id === nextCard.id);
          if (index >= 0) state.cards[index] = { ...state.cards[index], ...nextCard, column: normalizedColumn };
          else state.cards.push(nextCard);
        });
        changed = true;
      });
    }

    if (Array.isArray(data.dependencies)) {
      state.dependencies = data.dependencies.map(normalizeDependency).filter(Boolean);
      changed = true;
    }

    if (changed) {
      renderBoard();
    }
    return changed;
  }

  function patchCardFromEvent(data) {
    const cardId = String(data.cardId || data.id || '');
    if (!cardId) return false;
    const card = getCardById(cardId);
    if (!card) return false;

    if (data.column || data.status) card.column = normalizeColumn(data.column || data.status);
    if (data.progress != null) card.progress = clampProgress(data.progress);
    if (data.note != null) card.note = data.note;
    if (data.task != null) card.task = data.task;
    if (data.updatedAt || data.timestamp) card.updatedAt = parseTimestamp(data.updatedAt || data.timestamp) || Date.now();
    if (data.startedAt) card.startedAt = parseTimestamp(data.startedAt);
    if (data.model != null) card.model = data.model;
    if (Array.isArray(data.activityLog)) {
      card.activityLog = data.activityLog.map(normalizeLogEntry).filter(Boolean);
    }
    renderBoard();
    return true;
  }

  function attachBoardListeners() {
    const board = getBoardEl();
    if (!board) return;

    state.boardScrollHandler = () => scheduleOverlayUpdate();
    state.windowResizeHandler = () => scheduleOverlayUpdate();
    board.addEventListener('scroll', state.boardScrollHandler, { passive: true });
    window.addEventListener('resize', state.windowResizeHandler);
  }

  function detachBoardListeners() {
    const board = getBoardEl();
    if (board && state.boardScrollHandler) {
      board.removeEventListener('scroll', state.boardScrollHandler);
    }
    if (state.windowResizeHandler) {
      window.removeEventListener('resize', state.windowResizeHandler);
    }
    state.boardScrollHandler = null;
    state.windowResizeHandler = null;
  }

  async function init() {
    if (state.active) return;
    ensureKanbanStyles();
    state.active = true;
    attachBoardListeners();
    state.elapsedTimer = window.setInterval(updateElapsedTimes, 1000);
    state.pollTimer = window.setInterval(() => {
      refresh().catch((error) => console.error('Kanban auto-refresh failed:', error));
    }, 15000);
    try {
      await refresh();
    } catch (error) {
      destroy();
      throw error;
    }
  }

  function destroy() {
    state.active = false;
    clearSortables();
    detachBoardListeners();
    closeDetailPanel();
    if (state.pollTimer) window.clearInterval(state.pollTimer);
    if (state.elapsedTimer) window.clearInterval(state.elapsedTimer);
    if (state.overlayFrame) window.cancelAnimationFrame(state.overlayFrame);
    if (state.resizeCleanup) state.resizeCleanup();
    if (state.escapeHandler) document.removeEventListener('keydown', state.escapeHandler);
    const overlay = getOverlayEl();
    if (overlay && state.overlayClickHandler) overlay.removeEventListener('click', state.overlayClickHandler);
    state.pollTimer = null;
    state.elapsedTimer = null;
    state.overlayFrame = null;
    state.resizeCleanup = null;
    state.escapeHandler = null;
    state.overlayClickHandler = null;
  }

  async function handleSSE(data) {
    if (!state.active) return;
    try {
      if (data && data.fullState === true) {
        applyState(normalizeState(data));
        return;
      }
      if (data && mergePartialState(data)) {
        return;
      }
      if (data && patchCardFromEvent(data)) {
        return;
      }
      await refresh();
    } catch (error) {
      console.error('Kanban SSE handling failed:', error);
    }
  }

  window.kanbanModule = {
    init,
    destroy,
    handleSSE,
    refresh,
  };
})();
