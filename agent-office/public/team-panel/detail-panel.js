/**
 * DetailPanel — renders worker meta, log tail, files touched.
 * Refetches data when (teamId, role) changes.
 */

export async function renderDetailPanel(container, { teamId, role, apiBase = '' }) {
  container.innerHTML = '';
  if (!teamId || !role) return;

  const loading = document.createElement('div');
  loading.className = 'detail-panel';
  loading.textContent = 'Loading…';
  container.appendChild(loading);

  let meta = null, logLines = [], files = [];
  try {
    const [team, logs, fileData] = await Promise.all([
      fetch(`${apiBase}/api/teams/${teamId}`).then(r => r.ok ? r.json() : null),
      fetch(`${apiBase}/api/teams/${teamId}/workers/${role}/logs?tail=50`).then(r => r.ok ? r.json() : { lines: [] }),
      fetch(`${apiBase}/api/teams/${teamId}/workers/${role}/files`).then(r => r.ok ? r.json() : { files: [] }),
    ]);
    meta = team?.nodes?.find(n => n.role === role) || null;
    logLines = logs.lines || [];
    files = fileData.files || [];
  } catch (e) {
    loading.textContent = `Error: ${e.message}`;
    return;
  }

  container.innerHTML = '';
  const panel = document.createElement('div');
  panel.className = 'detail-panel';

  const heading = document.createElement('h2');
  heading.textContent = role;
  panel.appendChild(heading);

  const metaLine = document.createElement('div');
  metaLine.className = 'meta';
  if (meta) {
    metaLine.textContent = `${meta.model || '?'} · Phase ${meta.phase ?? '-'} ${meta.phase_name ?? ''} · ${meta.status ?? '-'}`;
  } else {
    metaLine.textContent = 'Worker metadata unavailable.';
  }
  panel.appendChild(metaLine);

  // Log tail
  const logHeading = document.createElement('h3');
  logHeading.textContent = 'Log tail';
  panel.appendChild(logHeading);

  const logTail = document.createElement('div');
  logTail.className = 'log-tail';
  if (logLines.length === 0) {
    logTail.textContent = '(no log entries)';
  } else {
    for (const l of logLines) {
      const row = document.createElement('div');
      const ts = document.createElement('span');
      ts.className = 'ts';
      ts.textContent = l.ts || '';
      row.appendChild(ts);
      row.appendChild(document.createTextNode(l.msg || ''));
      logTail.appendChild(row);
    }
  }
  panel.appendChild(logTail);

  // Files
  const filesHeading = document.createElement('h3');
  filesHeading.textContent = 'Files touched';
  panel.appendChild(filesHeading);

  const filesList = document.createElement('div');
  filesList.className = 'files-list';
  if (files.length === 0) {
    filesList.textContent = '(no files touched)';
  } else {
    for (const f of files) {
      const row = document.createElement('div');
      row.appendChild(document.createTextNode(`${f.path} `));
      if (f.status === 'new') {
        const span = document.createElement('span');
        span.className = 'new';
        span.textContent = `NEW (+${f.added ?? 0})`;
        row.appendChild(span);
      } else {
        const added = document.createElement('span');
        added.className = 'added';
        added.textContent = `+${f.added ?? 0}`;
        row.appendChild(added);
        row.appendChild(document.createTextNode(' '));
        const removed = document.createElement('span');
        removed.className = 'removed';
        removed.textContent = `-${f.removed ?? 0}`;
        row.appendChild(removed);
      }
      filesList.appendChild(row);
    }
  }
  panel.appendChild(filesList);

  container.appendChild(panel);
}
