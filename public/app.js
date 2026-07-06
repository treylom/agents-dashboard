(function () {
  "use strict";

  const REFRESH_SECONDS = 10;
  const RAW_DATA_BRANCH_BASE = "https://raw.githubusercontent.com/treylom/agents-dashboard-mirror/data";
  const routeLinks = Array.from(document.querySelectorAll("[data-route]"));
  const viewRoot = document.getElementById("viewRoot");
  const summaryStats = document.getElementById("summaryStats");
  const countdownEl = document.getElementById("countdown");
  const sourceName = document.getElementById("sourceName");
  const sourceAge = document.getElementById("sourceAge");
  const sourceHint = document.getElementById("sourceHint");
  const freshnessDots = document.getElementById("freshnessDots");
  const refreshDot = document.getElementById("refreshDot");
  const themeToggle = document.getElementById("themeToggle");
  const relayForm = document.getElementById("relayForm");
  const relayTarget = document.getElementById("relayTarget");
  const relayMessage = document.getElementById("relayMessage");
  const topbarActions = document.querySelector(".topbar-actions");
  const topbarActionsToggle = document.querySelector("[data-topbar-actions-toggle]");
  const relayActionsPanel = document.getElementById("relayActionsPanel");

  const state = {
    data: null,
    route: parseRoute(location.pathname),
    secondsLeft: REFRESH_SECONDS,
    signatures: new Map(),
    resizeObserver: null,
    boardSort: "status",
    boardBot: "all",
    sendConfig: { enabled: false, targets: [] },
    control: { data: null, loading: false, fetchedAt: 0 },
    demo: { data: null, loading: false, error: "", loadedAt: 0, source: "" },
    officeReplay: {
      frameId: 0,
      resizeObserver: null,
      spriteImages: new Map(),
      active: false,
      paused: true,
      timeline: [],
      index: 0,
      speed: 1,
      timer: null,
      events: [],
      date: "",
      source: "live",
    },
    officeFocus: { botId: "", workId: "" },
    officeDrawer: { open: false, botId: "", workId: "", source: "" },
    officeFeedCollapsed: localStorage.getItem("agents-office-event-feed") === "collapsed",
    officeFeedPosition: loadOfficeFeedPosition(),
    officeFeedDrag: null,
    topbarActionsCollapsed: localStorage.getItem("agents-topbar-actions-collapsed") !== "expanded",
  };

  const OFFICE_REPLAY_STATES = ["idle", "walk", "work", "talk", "sleep"];
  const OFFICE_ATLAS_CONTRACT = {
    src: "../assets/agent-sprites/manifest.json",
    directory: "../assets/agent-sprites",
    states: OFFICE_REPLAY_STATES,
    columns: 4,
    frameWidth: 48,
    frameHeight: 64,
  };

  const botNames = {
    karpathy: "카파시",
    konan: "코난",
    "코난": "코난",
    sonseokhee: "손석희",
    strange: "스트레인지",
    "글재경": "글재경",
    geuljaegyeong: "글재경",
    aktofu: "아크토푸",
    hassabis: "허사비스",
    "허사비스": "허사비스",
  };

  const avatarNames = {
    karpathy: "karpathy",
    konan: "konan",
    "코난": "konan",
    sonseokhee: "sonseokhee",
    strange: "strange",
    "글재경": "geuljaegyeong",
    geuljaegyeong: "geuljaegyeong",
    aktofu: "aktofu",
    hassabis: "hassabis",
    "허사비스": "hassabis",
  };

  const defaultSendTargets = [
    { id: "avengers", label: "어벤져스 채널" },
    { id: "karpathy", label: "카파시" },
    { id: "konan", label: "코난" },
    { id: "strange", label: "스트레인지" },
    { id: "geuljaegyeong", label: "글재경" },
    { id: "sonseokhee", label: "손석희" },
    { id: "aktofu", label: "아크토푸" },
    { id: "hassabis", label: "허사비스" },
  ];

  initTheme();
  initRelay();
  initTopbarActions();
  bindRouting();
  window.showAgentModal = openOfficeAgentDrawerByIndex;
  renderShellLoading();
  refresh();
  setInterval(tick, 1000);

  function initTheme() {
    const saved = localStorage.getItem("agents-dashboard-theme") || "dark";
    document.documentElement.dataset.theme = saved === "warm" ? "warm" : "dark";
    themeToggle.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "warm" ? "dark" : "warm";
      document.documentElement.dataset.theme = next;
      localStorage.setItem("agents-dashboard-theme", next);
      scheduleConnectors();
    });
  }

  async function initRelay() {
    if (!relayForm || !relayTarget || !relayMessage) return;
    relayForm.addEventListener("submit", submitRelay);
    relayTarget.addEventListener("change", updateRelayPlaceholder);
    try {
      const response = await fetch("/api/send-config", { cache: "no-store" });
      if (!response.ok) throw new Error("send config unavailable");
      state.sendConfig = await response.json();
    } catch (_) {
      state.sendConfig = { enabled: false, targets: [] };
    }
    renderRelayTargets();
  }

  function initTopbarActions() {
    if (!topbarActions || !topbarActionsToggle) return;
    topbarActionsToggle.addEventListener("click", toggleTopbarActions);
    applyTopbarActionsState();
  }

  function renderRelayTargets() {
    const selected = relayTarget.value;
    const targets = relayTargets();
    relayTarget.innerHTML = targets.map((target) => `<option value="${escapeHtml(target.id)}">${escapeHtml(target.label)}</option>`).join("");
    if (targets.some((target) => target.id === selected)) relayTarget.value = selected;
    relayForm.dataset.enabled = state.sendConfig.enabled ? "true" : "false";
    relayForm.title = state.sendConfig.enabled ? "Discord relay enabled" : "Relay dry-run: DASHBOARD_SEND_ENABLED=0";
    updateRelayPlaceholder();
  }

  function relayTargets() {
    const targets = Array.isArray(state.sendConfig.targets) ? state.sendConfig.targets.filter((target) => target?.id && target?.label) : [];
    return targets.length ? targets : defaultSendTargets;
  }

  function updateRelayPlaceholder() {
    if (!relayTarget || !relayMessage) return;
    const target = relayTargets().find((item) => item.id === relayTarget.value);
    relayMessage.placeholder = target ? `Message to ${target.label}` : "Send message";
  }

  function openRelayTarget(targetId) {
    if (!relayForm || !relayTarget || !relayMessage || !targetId) return;
    expandTopbarActions();
    const targets = relayTargets();
    if (!targets.some((target) => target.id === targetId)) {
      const option = document.createElement("option");
      option.value = targetId;
      option.textContent = displayBot(targetId);
      relayTarget.appendChild(option);
    }
    relayTarget.value = targetId;
    updateRelayPlaceholder();
    relayForm.classList.add("relay-active");
    window.setTimeout(() => relayForm.classList.remove("relay-active"), 1200);
    relayMessage.focus({ preventScroll: true });
  }

  async function submitRelay(event) {
    event.preventDefault();
    const message = relayMessage.value.trim();
    if (!message) return;
    const button = relayForm.querySelector("button");
    const original = button.textContent;
    button.disabled = true;
    button.textContent = "Sending";
    try {
      const response = await fetch("/api/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: relayTarget.value, message }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.detail || "relay failed");
      relayMessage.value = "";
      button.textContent = result.sent ? "Sent" : "Preview";
    } catch (error) {
      button.textContent = "Error";
      relayForm.title = error.message;
    } finally {
      setTimeout(() => {
        button.disabled = false;
        button.textContent = original;
      }, 1200);
    }
  }

  function toggleTopbarActions() {
    state.topbarActionsCollapsed = !state.topbarActionsCollapsed;
    localStorage.setItem("agents-topbar-actions-collapsed", state.topbarActionsCollapsed ? "collapsed" : "expanded");
    applyTopbarActionsState();
  }

  function expandTopbarActions() {
    if (!isMobileTopbarActions()) return;
    state.topbarActionsCollapsed = false;
    localStorage.setItem("agents-topbar-actions-collapsed", "expanded");
    applyTopbarActionsState();
  }

  function applyTopbarActionsState() {
    if (!topbarActions || !topbarActionsToggle || !relayActionsPanel) return;
    const collapsed = isMobileTopbarActions() && state.topbarActionsCollapsed;
    topbarActions.classList.toggle("collapsed", collapsed);
    topbarActionsToggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
    relayActionsPanel.hidden = collapsed;
  }

  function bindRouting() {
    document.body.addEventListener("click", (event) => {
      const relayLauncher = event.target.closest("[data-relay-target]");
      if (relayLauncher) {
        event.preventDefault();
        event.stopPropagation();
        openRelayTarget(relayLauncher.dataset.relayTarget);
        return;
      }

      const link = event.target.closest("[data-route]");
      if (link) {
        const url = new URL(link.href, location.origin);
        if (url.origin !== location.origin) return;
        event.preventDefault();
        navigate(url.pathname);
        return;
      }

      const card = event.target.closest("[data-work-route]");
      if (!card || event.target.closest("button, a")) return;
      event.preventDefault();
      focusOfficeFromWork(card.dataset.workId || routeWorkId(card.dataset.workRoute));
    });

    document.body.addEventListener("click", (event) => {
      const drawerClose = event.target.closest("[data-close-work-drawer]");
      if (drawerClose) {
        state.officeDrawer = { open: false, botId: "", workId: "", source: "" };
        renderOfficeDrawer();
        return;
      }

      const drawerBoard = event.target.closest("[data-board-focus-work]");
      if (drawerBoard) {
        const work = getWorks().find((item) => item.id === drawerBoard.dataset.boardFocusWork);
        const botId = primaryBotForWork(work);
        if (botId) state.boardBot = botId;
        state.signatures.delete("view");
        navigate("/board");
        return;
      }

      const feedToggle = event.target.closest("[data-office-feed-toggle]");
      if (feedToggle) {
        state.officeFeedCollapsed = !state.officeFeedCollapsed;
        localStorage.setItem("agents-office-event-feed", state.officeFeedCollapsed ? "collapsed" : "expanded");
        renderOfficeEventFeed();
        return;
      }

      const feedEvent = event.target.closest("[data-office-event-index]");
      if (feedEvent) {
        handleOfficeEventClick(Number(feedEvent.dataset.officeEventIndex));
        return;
      }

      const demoRefresh = event.target.closest("[data-demo-refresh]");
      if (demoRefresh) {
        state.demo.data = null;
        state.demo.error = "";
        state.signatures.delete("view");
        renderDemo();
        loadDemoData(true).catch(() => renderDemo());
        return;
      }

      const demoOpen = event.target.closest("[data-demo-open-office]");
      if (demoOpen) {
        event.preventDefault();
        openDemoOffice();
        return;
      }

      const sortButton = event.target.closest("[data-board-sort]");
      if (sortButton) {
        state.boardSort = sortButton.dataset.boardSort;
        state.signatures.delete("view");
        render();
        return;
      }
      const botButton = event.target.closest("[data-board-bot]");
      if (botButton) {
        state.boardBot = botButton.dataset.boardBot;
        state.signatures.delete("view");
        render();
      }
    });

    document.body.addEventListener("pointerdown", (event) => {
      const feedDrag = event.target.closest("[data-office-feed-drag]");
      if (!feedDrag) return;
      event.preventDefault();
      startOfficeFeedDrag(event, feedDrag.closest(".office-event-feed-host"));
    });

    document.body.addEventListener("keydown", (event) => {
      if (!["Enter", " "].includes(event.key)) return;
      const relayLauncher = event.target.closest("[data-relay-target]");
      if (relayLauncher) {
        event.preventDefault();
        openRelayTarget(relayLauncher.dataset.relayTarget);
        return;
      }
      const card = event.target.closest("[data-work-route]");
      if (!card) return;
      event.preventDefault();
      focusOfficeFromWork(card.dataset.workId || routeWorkId(card.dataset.workRoute));
    });

    window.addEventListener("popstate", () => {
      state.route = parseRoute(location.pathname);
      render();
    });
    window.addEventListener("pointermove", moveOfficeFeedDrag, { passive: false });
    window.addEventListener("pointerup", endOfficeFeedDrag);
    window.addEventListener("resize", () => {
      const host = document.getElementById("officeEventFeed");
      if (host) applyOfficeFeedPosition(host);
      applyTopbarActionsState();
    });
  }

  function navigate(path) {
    history.pushState({}, "", path);
    state.route = parseRoute(path);
    render();
  }

  function parseRoute(path) {
    const parts = path.split("/").filter(Boolean);
    if (parts[0] === "fullscreen" && ["office", "board", "workload"].includes(parts[1])) {
      return { view: parts[1], fullscreen: true };
    }
    if (parts[0] === "task" && parts[1]) return { view: "task", id: decodeURIComponent(parts.slice(1).join("/")) };
    if (["office", "events", "demo", "board", "workload", "control"].includes(parts[0])) return { view: parts[0] };
    return { view: "office" };
  }

  async function refresh() {
    refreshDot.classList.remove("stale", "offline");
    try {
      const response = await fetch("/api/state", { cache: "no-store" });
      if (!response.ok) throw new Error("api unavailable");
      state.data = await response.json();
    } catch (error) {
      try {
        const remote = await fetch(remoteDataSnapshotUrl("state.json"), { cache: "no-store" });
        if (!remote.ok) throw new Error(`data branch state ${remote.status}`);
        state.data = await remote.json();
        state.data.meta = { ...(state.data.meta || {}), snapshot_source: "dataBranch" };
        refreshDot.classList.add("stale");
      } catch (remoteError) {
        try {
          const fallback = await fetch(stateSnapshotUrl(), { cache: "no-store" });
          if (!fallback.ok) throw new Error(`bundled state ${fallback.status}`);
          state.data = await fallback.json();
          state.data.meta = { ...(state.data.meta || {}), snapshot_source: "bundled" };
          refreshDot.classList.add("stale");
        } catch (fallbackError) {
          try {
            const sample = await fetch("../dashboard-state.sample.json", { cache: "no-store" });
            state.data = await sample.json();
            state.data.meta = { ...(state.data.meta || {}), snapshot_source: "sample" };
            refreshDot.classList.add("stale");
          } catch (sampleError) {
            refreshDot.classList.add("offline");
          }
        }
      }
    }
    state.secondsLeft = REFRESH_SECONDS;
    render();
  }

  function tick() {
    state.secondsLeft -= 1;
    if (state.secondsLeft <= 0) {
      refresh();
      return;
    }
    countdownEl.textContent = `${state.secondsLeft}s`;
  }

  function renderShellLoading() {
    summaryStats.innerHTML = statMarkup("Active", "-", "loading") + statMarkup("Waiting", "-", "loading") + statMarkup("Done", "-", "loading") + statMarkup("Events", "-", "loading");
    viewRoot.innerHTML = '<div class="empty-state">Loading dashboard state.</div>';
  }

  function render() {
    if (!state.data) return;
    countdownEl.textContent = `${state.secondsLeft}s`;
    routeLinks.forEach((link) => link.classList.toggle("active", parseRoute(new URL(link.href, location.origin).pathname).view === state.route.view));
    renderSummary();
    renderFreshness();

    const viewSig = `${state.route.view}:${state.route.id || ""}:${state.officeFocus.botId}:${state.officeFocus.workId}:${state.officeDrawer.open}:${state.officeDrawer.workId}:${stateSnapshotSignature()}`;
    if (state.signatures.get("view") === viewSig && state.route.view !== "task") return;
    state.signatures.set("view", viewSig);

    if (state.route.view === "control") {
      stopOfficeCanvasReplay();
      state.signatures.delete("view");
      renderControl();
      return;
    }
    if (state.route.view !== "office") stopOfficeCanvasReplay();
    if (state.route.view === "events") renderEvents();
    else if (state.route.view === "demo") renderDemo();
    else if (state.route.view === "board") renderBoard();
    else if (state.route.view === "workload") renderWorkload();
    else if (state.route.view === "task") renderTask(state.route.id);
    else renderOffice();
  }

  async function fetchControlStatus(force = false) {
    if (state.control.loading) return;
    if (!force && state.control.data && Date.now() - state.control.fetchedAt < 30000) return;
    state.control.loading = true;
    try {
      const response = await fetch(`/api/control${force ? "?fresh=1" : ""}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`control api ${response.status}`);
      state.control.data = await response.json();
      state.control.fetchedAt = Date.now();
    } catch (error) {
      try {
        const snapshot = await fetch(remoteDataSnapshotUrl("control-snapshot.json"), { cache: "no-store" });
        if (!snapshot.ok) throw new Error(`data branch control snapshot ${snapshot.status}`);
        state.control.data = await snapshot.json();
        state.control.data.snapshot = true;
        state.control.data.snapshotSource = "dataBranch";
        state.control.data.snapshotReason = error.message;
        state.control.fetchedAt = Date.now();
      } catch (remoteError) {
        try {
          const snapshot = await fetch(controlSnapshotUrl(), { cache: "no-store" });
          if (!snapshot.ok) throw new Error(`bundled control snapshot ${snapshot.status}`);
          state.control.data = await snapshot.json();
          state.control.data.snapshot = true;
          state.control.data.snapshotSource = "bundled";
          state.control.data.snapshotReason = error.message;
          state.control.fetchedAt = Date.now();
        } catch (snapshotError) {
          state.control.data = {
            generatedAt: new Date().toISOString(),
            snapshot: true,
            snapshotSource: "unavailable",
            snapshotReason: snapshotError.message,
            anomalies: [],
            doctorLock: { status: "unknown", tools: [], sourcePath: "unknown" },
            pipelines: { status: "unknown", rows: [] },
            resources: { status: "unknown", items: [] },
            sources: { browser: "control snapshot unavailable" },
          };
        }
      }
    } finally {
      state.control.loading = false;
      if (state.route.view === "control") renderControlStatus(state.control.data);
    }
  }

  function renderControl() {
    viewRoot.innerHTML = `
      <div class="view-head">
        <div><span class="eyebrow">read-only</span><h1>Control Tower</h1><p>Doctor-lock, repeated pipelines, push quota, disk, and anomaly signals from local source files.</p></div>
        <button type="button" class="control-refresh" data-control-refresh>${state.control.loading ? "Refreshing" : "Refresh"}</button>
      </div>
      <section class="control-container" aria-label="Control tower">
        <div class="control-anomaly-strip" id="controlAnomalyStrip"></div>
        <div class="control-grid">
          <article class="control-card control-card-wide" id="controlDoctorCard"></article>
          <article class="control-card control-card-wide" id="controlPipelineCard"></article>
          <article class="control-card" id="controlResourceCard"></article>
          <article class="control-card" id="controlSourceCard"></article>
        </div>
      </section>
    `;
    const refreshButton = viewRoot.querySelector("[data-control-refresh]");
    refreshButton?.addEventListener("click", () => fetchControlStatus(true));
    renderControlStatus(state.control.data);
    fetchControlStatus();
  }

  function renderControlStatus(data) {
    const strip = document.getElementById("controlAnomalyStrip");
    const doctorCard = document.getElementById("controlDoctorCard");
    const pipelineCard = document.getElementById("controlPipelineCard");
    const resourceCard = document.getElementById("controlResourceCard");
    const sourceCard = document.getElementById("controlSourceCard");
    if (!strip || !doctorCard || !pipelineCard || !resourceCard || !sourceCard) return;
    if (!data) {
      strip.innerHTML = '<div class="control-empty">Loading control signals.</div>';
      return;
    }

    const anomalies = Array.isArray(data.anomalies) ? data.anomalies.slice() : [];
    anomalies.sort((left, right) => controlSeverityRank(right.severity) - controlSeverityRank(left.severity));
    if (!anomalies.length) {
      strip.className = "control-anomaly-strip control-anomaly-ok";
      strip.innerHTML = `<span>${escapeHtml(controlSnapshotLabel(data))}</span>`;
    } else {
      strip.className = "control-anomaly-strip";
      strip.innerHTML = anomalies.slice(0, 8).map((item) => `
        <div class="control-anomaly control-${escapeHtml(item.severity || "warning")}">
          <span class="control-anomaly-type">${escapeHtml(item.type || "signal")}</span>
          <strong>${escapeHtml(item.label || "")}</strong>
          <span>${escapeHtml(item.detail || "")}</span>
        </div>
      `).join("");
    }

    const doctor = data.doctorLock || {};
    const doctorClass = controlBadgeClass(doctor.status);
    const tools = Array.isArray(doctor.tools) ? doctor.tools : [];
    doctorCard.className = `control-card control-card-wide control-doctor-${doctorClass}`;
    doctorCard.innerHTML = `
      <div class="control-card-header">
        <h2>Doctor Lock</h2>
        <span class="control-status-pill ${doctorClass}">${escapeHtml(doctor.status || "unknown")}</span>
      </div>
      <div class="control-kv">
        <span>Generated</span><strong>${escapeHtml(doctor.generatedAt ? formatCollectedTime(doctor.generatedAt) : "unknown")}</strong>
        <span>Age</span><strong>${doctor.ageMinutes ?? "unknown"}m</strong>
        <span>Source</span><strong>${escapeHtml(doctor.sourcePath || "unknown")}</strong>
      </div>
      ${doctor.stale ? '<div class="control-stale-note">lock stale - older than 40m</div>' : ""}
      ${doctor.error ? `<div class="control-error-note">${escapeHtml(doctor.error)}</div>` : ""}
      <div class="control-tool-list">
        ${tools.length ? tools.map((tool) => `
          <div class="control-tool-row">
            <span>${escapeHtml(tool.name || "tool")}</span>
            <span class="control-status-pill ${controlBadgeClass(tool.status)}">${escapeHtml(tool.status || "unknown")}</span>
            <small>${escapeHtml(tool.detail || "")}</small>
          </div>
        `).join("") : '<div class="control-empty">tool status source unknown</div>'}
      </div>
    `;

    pipelineCard.innerHTML = `
      <div class="control-card-header">
        <h2>Pipeline Board</h2>
        <span class="control-status-pill ${controlBadgeClass(data.pipelines?.status)}">${escapeHtml(data.pipelines?.status || "unknown")}</span>
      </div>
      ${renderPipelineRows(data.pipelines?.rows)}
    `;

    resourceCard.innerHTML = `
      <div class="control-card-header">
        <h2>Quota & Resources</h2>
        <span class="control-status-pill ${controlBadgeClass(data.resources?.status)}">${escapeHtml(data.resources?.status || "unknown")}</span>
      </div>
      ${renderResourceItems(data.resources?.items)}
    `;

    const sources = data.sources || {};
    const sourceRows = Object.entries(sources).map(([key, value]) => `
      <div class="control-source-row"><span>${escapeHtml(key)}</span><strong>${escapeHtml(value || "unknown")}</strong></div>
    `).join("");
    sourceCard.innerHTML = `
      <div class="control-card-header">
        <h2>Sources</h2>
        <span class="control-status-pill ${Object.values(sources).some((value) => value === "unknown") ? "unknown" : "ok"}">read-only</span>
      </div>
      <div class="control-source-list">${sourceRows || '<div class="control-empty">no sources reported</div>'}</div>
    `;
  }

  function renderPipelineRows(rows) {
    const items = Array.isArray(rows) ? rows : [];
    if (!items.length) return '<div class="control-empty">pipeline source unknown</div>';
    return `
      <div class="control-pipeline-table">
        <div class="control-pipeline-head">Loop</div>
        <div class="control-pipeline-head">Last</div>
        <div class="control-pipeline-head">Result</div>
        <div class="control-pipeline-head">Next</div>
        <div class="control-pipeline-head">3</div>
        ${items.map((row) => `
          <div class="control-pipeline-name">${escapeHtml(row.label || row.id || "pipeline")}</div>
          <div>${escapeHtml(row.lastRun || "unknown")}</div>
          <div><span class="control-status-pill ${controlBadgeClass(row.result)}">${escapeHtml(row.result || "unknown")}</span></div>
          <div>${escapeHtml(row.nextSlot || "unknown")}</div>
          <div class="control-spark">${escapeHtml(row.spark || "...")}</div>
        `).join("")}
      </div>
    `;
  }

  function renderResourceItems(items) {
    const resources = Array.isArray(items) ? items : [];
    if (!resources.length) return '<div class="control-empty">resource source unknown</div>';
    return resources.map((item) => {
      const pct = Number.isFinite(item.percent) ? Math.max(0, Math.min(100, item.percent)) : 0;
      return `
        <div class="control-resource-item">
          <div class="control-resource-top">
            <strong>${escapeHtml(item.label || item.id || "resource")}</strong>
            <span>${escapeHtml(item.value || "unknown")}</span>
          </div>
          <div class="control-resource-meter">
            <span class="${controlBadgeClass(item.status)}" style="width:${pct}%"></span>
          </div>
          <div class="control-resource-source">${escapeHtml(item.source || "unknown")}</div>
        </div>
      `;
    }).join("");
  }

  function controlSeverityRank(severity) {
    if (severity === "critical") return 3;
    if (severity === "warning") return 2;
    if (severity === "info") return 1;
    return 0;
  }

  function controlBadgeClass(status) {
    if (["ok", "success", "passed"].includes(status)) return "ok";
    if (["degraded", "failed", "critical", "error"].includes(status)) return "degraded";
    if (["warning", "stale", "skip"].includes(status)) return "warning";
    return "unknown";
  }

  function renderSummary() {
    const works = getWorks();
    const bots = getBots();
    const active = works.filter((work) => work.polarity === "active").length;
    const waiting = works.filter((work) => isWaiting(work)).length;
    const done = works.filter((work) => work.polarity === "done" || work.stage === "완료").length;
    const events = works.reduce((sum, work) => sum + Number(work.progress?.events_today || 0), 0);
    const sig = `${active}:${waiting}:${done}:${events}:${bots.length}`;
    if (state.signatures.get("summary") === sig) return;
    state.signatures.set("summary", sig);
    summaryStats.innerHTML = [
      statMarkup("Active works", active, `${bots.filter((bot) => bot.status === "active").length} agents awake`),
      statMarkup("Waiting", waiting, "coffee zone"),
      statMarkup("Done", done, "completed cards"),
      statMarkup("Events today", events, "workflow entries"),
    ].join("");
  }

  function renderFreshness() {
    const meta = state.data.meta || {};
    const works = getWorks();
    const age = collectionAge(meta.collected_at);
    sourceName.textContent = `${meta.source || "unknown"} · ${formatCollected(meta.collected_at)}`;
    sourceAge.textContent = age.label;
    sourceAge.classList.toggle("stale", age.stale);
    sourceHint.textContent = freshnessHint(meta.collected_at);
    const sig = works.map((work) => `${work.id}:${work.stale}`).join("|");
    if (state.signatures.get("freshness") === sig) return;
    state.signatures.set("freshness", sig);
    freshnessDots.innerHTML = works.map((work) => `<span class="fresh-dot ${work.stale ? "stale" : ""}" title="${escapeHtml(work.title)}"></span>`).join("");
  }

  function renderOffice() {
    const bots = getBots();
    const works = getWorks();
    const meetingRooms = meetingRoomWorks(works);
    const activeBots = bots.filter((bot) => bot.status !== "offline");
    const snapshotText = state.data?.meta?.collected_at ? `snapshot ${formatCollectedTime(state.data.meta.collected_at)} KST` : "snapshot";
    viewRoot.innerHTML = `
      <div class="view-head">
        <div><span class="eyebrow">isometric office mirror</span><h1>Live agent office</h1><p>Static Vercel mirror renders the latest pushed snapshot; live SSE motion remains local-only.</p></div>
      </div>
      ${officeReplayControlsMarkup()}
      <div class="office-scene office-v2-scene iso-office-scene" data-office-version="iso-office-v1" data-meeting-rooms="${meetingRooms.length}">
        <canvas
          class="office-canvas iso-office-canvas"
          data-office-canvas
          data-atlas-src="/assets/iso-office-v1/manifest.json"
          data-atlas-mode="iso-office-v1"
          data-sprite-count="${bots.length}"
          data-atlas-states="${escapeHtml(OFFICE_ATLAS_CONTRACT.states.join(","))}"
          width="1672"
          height="941"
          aria-label="Isometric agent office canvas"
        ></canvas>
        <div class="iso-office-status" aria-label="Mirror snapshot summary">
          <span>${escapeHtml(snapshotText)}</span>
          <span>${activeBots.length} active bots</span>
          <span>${meetingRooms.length} meeting rooms</span>
        </div>
        <div id="pixel-office-legend" class="iso-office-legend" aria-label="Rendered agents"></div>
        <div id="officeWorkDrawer" class="office-work-drawer-host"></div>
        <div id="officeEventFeed" class="office-event-feed-host"></div>
      </div>
    `;
    setupIsometricOfficeMirror(bots, works);
    renderOfficeDrawer();
    renderOfficeEventFeed();
    initOfficeReplayControls();
  }

  function officeReplayControlsMarkup() {
    const template = document.getElementById("officeReplayControlsTemplate");
    return template ? template.innerHTML : "";
  }

  function setupIsometricOfficeMirror(bots, works) {
    const canvas = document.querySelector("[data-office-canvas]");
    if (!canvas || typeof PixelOffice === "undefined") return;
    try {
      PixelOffice.stop();
      PixelOffice.init(canvas);
      PixelOffice.setTimeOfDay("auto");
      PixelOffice.updateAgents(dashboardToKmWorkflow(bots, works));
      if (typeof PixelOffice.setHighlightEvents === "function") PixelOffice.setHighlightEvents(getOfficeEvents());
      if (typeof PixelOffice.setFocus === "function") PixelOffice.setFocus(isoSlugForBot(state.officeFocus.botId));
      PixelOffice.start();
      window.__isoOfficeMirrorAudit = {
        mode: "iso-office-v1",
        bots: bots.length,
        rooms: meetingRoomWorks(works).length,
        focusBot: state.officeFocus.botId,
        focusWork: state.officeFocus.workId,
        canvas: { width: canvas.width, height: canvas.height },
      };
    } catch (error) {
      window.__isoOfficeMirrorAudit = { mode: "iso-office-v1", error: error.message };
      setupOfficeCanvasReplay(bots, works);
    }
  }

  function dashboardToKmWorkflow(bots, works) {
    const officeRooms = meetingRoomWorks(works).map(meetingRoomFromWork);
    return {
      plan: {
        team: bots.map((bot) => ({
          name: bot.id,
          role: bot.status_signal || bot.status || "agent",
          status: bot.status || "unknown",
        })),
      },
      progress: {
        agents: bots.map((bot) => {
          const activeWorks = works.filter((work) => bot.active_work_ids?.includes(work.id));
          const primaryWork = activeWorks[0];
          const meetingWork = meetingWorkForBot(bot, works);
          return {
            agent: bot.id,
            task: primaryWork?.title || activitySignalLabel(bot),
            progress: bot.status === "offline" ? 0 : progressForBot(bot, activeWorks),
            note: bot.status_signal || bot.status || "",
            officeState: officeReplayState(bot),
            officeZone: meetingWork ? "meet" : bot.status === "offline" ? "sleep" : "desk",
            meetingRoom: meetingWork ? meetingRoomFromWork(meetingWork) : null,
          };
        }),
      },
      bulletin: {
        entries: works.flatMap((work) => recentEvents(work, 2).map((event) => ({
          agent: event.bot || (work.participants || [])[0] || "",
          task: work.title || work.id,
          findings: event.status || work.last_note || "",
          time: event.ts || work.last_activity || "",
        }))).slice(0, 8),
      },
      officeRooms,
      officeEvents: getOfficeEvents(),
    };
  }

  function progressForBot(bot, activeWorks) {
    if (bot.status === "offline") return 0;
    if (!activeWorks.length) return bot.status === "active" ? 36 : 12;
    return Math.min(92, Math.max(36, activeWorks.reduce((sum, work) => sum + progressPercent(work), 0) / activeWorks.length));
  }

  function meetingWorkForBot(bot, works = getWorks()) {
    return works.find((work) => bot.active_work_ids?.includes(work.id) && isMeetingWork(work));
  }

  function meetingRoomWorks(works = getWorks()) {
    return works.filter((work) => stageClass(work) !== "done" && isMeetingWork(work)).slice(0, 3);
  }

  function isMeetingWork(work) {
    const participants = Array.isArray(work.participants) ? work.participants.length : 0;
    const text = `${work.title || ""} ${work.stage || ""} ${work.last_note || ""}`.toLowerCase();
    return participants > 1 || /회의|검수|review|판정|승인|gate|dispatch|시연|회귀|확인/.test(text);
  }

  function meetingRoomFromWork(work) {
    const id = normalizeRoomId(work.id || work.title || "meeting");
    return {
      id,
      thread_id: id,
      label: id,
    };
  }

  function normalizeRoomId(value) {
    const slug = String(value || "meeting")
      .toLowerCase()
      .replace(/[^a-z0-9가-힣_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(-18);
    return slug.startsWith("meeting-") ? slug : `meeting-${slug || "room"}`;
  }

  function agentMarkup(bot) {
    const zone = officeZone(bot);
    const replayState = officeReplayState(bot);
    const works = getWorks().filter((work) => bot.active_work_ids?.includes(work.id));
    const primaryWork = works[0];
    return `
      <article class="agent-card agent-sprite relay-launcher" data-zone="${zone}" data-status="${escapeHtml(bot.status || "unknown")}" data-replay-state="${replayState}" data-relay-target="${escapeHtml(bot.id)}" role="button" tabindex="0" aria-label="Message ${escapeHtml(displayBot(bot.id))}">
        <div class="avatar-wrap">
          ${avatarImageMarkup(bot.id, "agent-avatar", bot.status)}
          ${bot.multitask ? '<span class="ghost" title="multitasking ghost"></span>' : ""}
        </div>
        <div class="agent-name"><span>${escapeHtml(displayBot(bot.id))}</span>${bot.multitask ? '<span class="badge">겸무</span>' : ""}</div>
        <div class="agent-meta">${escapeHtml(agentMeta(bot, works, zone))}</div>
        ${primaryWork ? `<div class="speech-bubble">${escapeHtml(primaryWork.title)}</div>` : ""}
      </article>
    `;
  }

  function meetingTableMarkup(work, botById) {
    const participants = (work.participants || []).slice(0, 6);
    return `
      <article class="meeting-table-card" data-work-id="${escapeHtml(work.id)}">
        <div class="meeting-table-top">
          <strong>${escapeHtml(work.title || work.id)}</strong>
          <span class="stage-badge ${stageClass(work)}">${escapeHtml(work.stage || "active")}</span>
        </div>
        <p>${escapeHtml(work.last_note || "No recent note.")}</p>
        <div class="meeting-participants">${participants.map((id) => avatarImageMarkup(id, "meeting-avatar", botById.get(id)?.status || "waiting")).join("")}</div>
      </article>
    `;
  }

  function doneBoardItemMarkup(work) {
    return `
      <a class="done-board-item" href="/task/${encodeURIComponent(work.id)}" data-route>
        <span>${escapeHtml(work.title || work.id)}</span>
        <small>${escapeHtml(work.last_activity || "")}</small>
      </a>
    `;
  }

  function officeZone(bot) {
    if (bot.status === "offline") return "sleep";
    if (meetingWorkForBot(bot)) return "meet";
    if (bot.status === "active" || bot.active_work_ids?.length) return "desk";
    return "coffee";
  }

  function officeReplayState(bot) {
    if (bot.status === "offline") return "sleep";
    const activeWorks = getWorks().filter((work) => bot.active_work_ids?.includes(work.id));
    if (bot.multitask || activeWorks.length > 1) return "walk";
    const meetingLike = activeWorks.some((work) => {
      const participants = Array.isArray(work.participants) ? work.participants.length : 0;
      const text = `${work.title || ""} ${work.stage || ""} ${work.last_note || ""}`;
      return participants > 1 || /회의|검수|review|판정|승인|gate|dispatch/i.test(text);
    });
    if (meetingLike) return "talk";
    if (bot.status === "active" || activeWorks.length) return "work";
    return "idle";
  }

  function setupOfficeCanvasReplay(bots, works) {
    stopOfficeCanvasReplay();
    const scene = document.querySelector(".office-v2-scene");
    const canvas = document.querySelector("[data-office-canvas]");
    if (!scene || !canvas) return;

    const context = canvas.getContext("2d");
    if (!context) return;

    const replayAgents = bots.map((bot, index) => ({
      id: bot.id,
      label: displayBot(bot.id),
      state: officeReplayState(bot),
      status: bot.status || "unknown",
      index,
      seed: hashString(bot.id || String(index)),
      zone: officeZone(bot),
      activeCount: Array.isArray(bot.active_work_ids) ? bot.active_work_ids.length : 0,
      spriteSrc: officeSpriteSrc(bot.id),
      spriteImage: loadOfficeSprite(officeSpriteSrc(bot.id)),
    }));
    replayAgents.forEach((agent) => {
      agent.spriteImage.addEventListener("load", () => updateOfficeSpriteAudit(replayAgents), { once: true });
      agent.spriteImage.addEventListener("error", () => updateOfficeSpriteAudit(replayAgents), { once: true });
    });
    updateOfficeSpriteAudit(replayAgents);

    const resizeCanvas = () => {
      const dpr = Math.max(window.devicePixelRatio || 1, 1);
      const width = Math.max(Math.round(scene.clientWidth), 320);
      const height = Math.max(Math.round(scene.clientHeight), 520);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (timestamp) => {
      resizeCanvas();
      drawOfficeReplay(context, canvas.clientWidth, canvas.clientHeight, replayAgents, works, timestamp);
      updateOfficeSpriteAudit(replayAgents);
      state.officeReplay.frameId = requestAnimationFrame(drawFrame);
    };

    state.officeReplay.resizeObserver = new ResizeObserver(resizeCanvas);
    state.officeReplay.resizeObserver.observe(scene);
    resizeCanvas();
    state.officeReplay.frameId = requestAnimationFrame(drawFrame);
  }

  function stopOfficeCanvasReplay() {
    if (state.officeReplay.frameId) {
      cancelAnimationFrame(state.officeReplay.frameId);
      state.officeReplay.frameId = 0;
    }
    if (state.officeReplay.resizeObserver) {
      state.officeReplay.resizeObserver.disconnect();
      state.officeReplay.resizeObserver = null;
    }
  }

  function drawOfficeReplay(context, width, height, agents, works, timestamp) {
    context.clearRect(0, 0, width, height);
    drawOfficeReplayFloor(context, width, height, works);
    agents.forEach((agent) => drawReplayAgent(context, replayAgentPosition(agent, width, height, timestamp), agent, timestamp));
  }

  function officeSpriteSrc(botId) {
    return `${OFFICE_ATLAS_CONTRACT.directory}/${avatarKey(botId)}-atlas.png`;
  }

  function loadOfficeSprite(src) {
    if (!state.officeReplay.spriteImages) state.officeReplay.spriteImages = new Map();
    if (state.officeReplay.spriteImages.has(src)) return state.officeReplay.spriteImages.get(src);
    const image = new Image();
    image.decoding = "async";
    image.src = src;
    state.officeReplay.spriteImages.set(src, image);
    return image;
  }

  function updateOfficeSpriteAudit(agents) {
    window.__officeSpriteAudit = agents.map((agent) => ({
      id: agent.id,
      src: agent.spriteSrc,
      loaded: Boolean(agent.spriteImage?.complete && agent.spriteImage.naturalWidth),
      width: agent.spriteImage?.naturalWidth || 0,
      height: agent.spriteImage?.naturalHeight || 0,
      state: agent.state,
    }));
  }

  function drawOfficeReplayFloor(context, width, height, works) {
    const accent = cssVar("--accent", "#00d992");
    const muted = cssVar("--muted", "#8b949e");
    const surface = cssVar("--surface-2", "#121417");
    context.save();
    context.globalAlpha = 0.72;
    context.lineWidth = 1;
    context.strokeStyle = colorWithAlpha(accent, 0.28);
    replayZoneCenters(width, height).forEach((zone) => {
      context.beginPath();
      context.roundRect(zone.x - zone.w / 2, zone.y - zone.h / 2, zone.w, zone.h, 22);
      context.fillStyle = colorWithAlpha(surface, 0.28);
      context.fill();
      context.stroke();
    });
    context.globalAlpha = 0.54;
    context.strokeStyle = colorWithAlpha(muted, 0.34);
    context.setLineDash([8, 12]);
    const centers = replayZoneCenters(width, height);
    for (let index = 0; index < centers.length - 1; index += 1) {
      context.beginPath();
      context.moveTo(centers[index].x, centers[index].y);
      context.lineTo(centers[index + 1].x, centers[index + 1].y);
      context.stroke();
    }
    context.setLineDash([]);
    context.globalAlpha = 0.78;
    context.fillStyle = colorWithAlpha(accent, 0.18);
    works.slice(0, 4).forEach((work, index) => {
      const x = width * (0.38 + index * 0.075);
      const y = height * 0.31;
      context.beginPath();
      context.ellipse(x, y, 48, 22, 0, 0, Math.PI * 2);
      context.fill();
    });
    context.restore();
  }

  function drawReplayAgent(context, position, agent, timestamp) {
    const accent = cssVar("--accent", "#00d992");
    const warn = cssVar("--warn", "#ffba00");
    const muted = cssVar("--muted", "#8b949e");
    const stateRow = OFFICE_REPLAY_STATES.indexOf(agent.state);
    const color = agent.state === "sleep" ? muted : agent.state === "idle" ? warn : accent;
    const bob = Math.sin(timestamp / 360 + agent.seed) * (agent.state === "sleep" ? 1 : 4);
    const x = position.x;
    const y = position.y + bob;
    if (agent.spriteImage?.complete && agent.spriteImage.naturalWidth && stateRow >= 0) {
      drawSpriteReplayAgent(context, agent, x, y, stateRow, color, timestamp);
      return;
    }
    drawFallbackReplayAgent(context, agent, x, y, stateRow, color);
  }

  function drawSpriteReplayAgent(context, agent, x, y, stateRow, color, timestamp) {
    const frameWidth = OFFICE_ATLAS_CONTRACT.frameWidth;
    const frameHeight = OFFICE_ATLAS_CONTRACT.frameHeight;
    const frameDuration = agent.state === "idle" || agent.state === "sleep" ? 260 : 150;
    const frameIndex = Math.abs(Math.floor(timestamp / frameDuration + agent.seed)) % OFFICE_ATLAS_CONTRACT.columns;
    const sourceX = frameIndex * frameWidth;
    const sourceY = stateRow * frameHeight;
    context.save();
    context.fillStyle = colorWithAlpha(color, 0.28);
    context.beginPath();
    context.ellipse(x, y + 19, 23, 7, 0, 0, Math.PI * 2);
    context.fill();
    context.shadowColor = "rgba(0, 0, 0, 0.34)";
    context.shadowBlur = 12;
    context.drawImage(agent.spriteImage, sourceX, sourceY, frameWidth, frameHeight, x - frameWidth / 2, y - frameHeight + 21, frameWidth, frameHeight);
    context.shadowBlur = 0;
    drawReplayAgentLabel(context, agent, x, y, color);
    context.restore();
  }

  function drawFallbackReplayAgent(context, agent, x, y, stateRow, color) {
    context.save();
    context.shadowColor = "rgba(0, 0, 0, 0.34)";
    context.shadowBlur = 14;
    context.fillStyle = colorWithAlpha(color, agent.state === "sleep" ? 0.42 : 0.82);
    context.strokeStyle = colorWithAlpha(color, 0.96);
    context.lineWidth = 2;
    context.beginPath();
    context.roundRect(x - 16, y - 28, 32, 42, 7);
    context.fill();
    context.stroke();
    context.shadowBlur = 0;
    context.fillStyle = "rgba(255, 255, 255, 0.88)";
    context.font = "800 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    context.textAlign = "center";
    context.fillText(String(stateRow + 1), x, y - 8);
    drawReplayAgentLabel(context, agent, x, y, color);
    context.restore();
  }

  function drawReplayAgentLabel(context, agent, x, y, color) {
    context.fillStyle = cssVar("--text", "#f3f4f6");
    context.font = "800 10px system-ui, sans-serif";
    context.fillText(agent.label.slice(0, 5), x, y + 30);
    context.fillStyle = colorWithAlpha(color, 0.34);
    context.beginPath();
    context.ellipse(x, y + 18, 22, 6, 0, 0, Math.PI * 2);
    context.fill();
  }

  function replayAgentPosition(agent, width, height, timestamp) {
    const points = {
      idle: { x: width * 0.16, y: height * 0.28 },
      walk: { x: width * 0.45, y: height * 0.50 },
      work: { x: width * 0.50, y: height * 0.68 },
      talk: { x: width * 0.50, y: height * 0.30 },
      sleep: { x: width * 0.17, y: height * 0.67 },
    };
    const spread = agentOffset(agent.index, agentsPerRow(width), agent.seed);
    if (agent.state === "walk") {
      const loop = (Math.sin(timestamp / 1300 + agent.seed) + 1) / 2;
      const from = points.work;
      const to = agent.activeCount > 1 ? points.talk : points.idle;
      return {
        x: lerp(from.x, to.x, loop) + spread.x,
        y: lerp(from.y, to.y, loop) + spread.y,
      };
    }
    const point = points[agent.state] || points.idle;
    return { x: point.x + spread.x, y: point.y + spread.y };
  }

  function replayZoneCenters(width, height) {
    return [
      { x: width * 0.16, y: height * 0.28, w: 160, h: 120 },
      { x: width * 0.50, y: height * 0.30, w: 320, h: 140 },
      { x: width * 0.50, y: height * 0.68, w: 360, h: 180 },
      { x: width * 0.17, y: height * 0.67, w: 160, h: 140 },
      { x: width * 0.83, y: height * 0.44, w: 220, h: 240 },
    ];
  }

  function agentOffset(index, columns, seed) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      x: (column - (columns - 1) / 2) * 54 + Math.sin(seed) * 8,
      y: row * 52 + Math.cos(seed) * 7,
    };
  }

  function agentsPerRow(width) {
    return Math.max(2, Math.min(4, Math.floor(width / 420) + 1));
  }

  function lerp(from, to, t) {
    return from + (to - from) * t;
  }

  function hashString(value) {
    return Array.from(String(value)).reduce((sum, char) => ((sum << 5) - sum + char.charCodeAt(0)) | 0, 0);
  }

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function colorWithAlpha(color, alpha) {
    if (color.startsWith("#") && [4, 7].includes(color.length)) {
      const hex = color.length === 4 ? color.slice(1).split("").map((part) => part + part).join("") : color.slice(1);
      const value = Number.parseInt(hex, 16);
      const red = (value >> 16) & 255;
      const green = (value >> 8) & 255;
      const blue = value & 255;
      return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
    }
    return color;
  }

  function agentMeta(bot, works, zone) {
    const status = bot.status || "unknown";
    if (works.length) return `${status} · ${works.map((work) => work.title).join(", ")}`;
    if (status === "active") return `${status} · ${activitySignalLabel(bot)}`;
    if (zone === "sleep") return `${status} · sleeping`;
    return `${status} · waiting`;
  }

  function renderBoard() {
    const works = sortedBoardWorks();
    viewRoot.innerHTML = `
      <div class="view-head">
        <div><span class="eyebrow">board</span><h1>Work board</h1><p>Cards show stage, status, progress, participants, and recent events. ${escapeHtml(snapshotUpdatedAt())}</p></div>
      </div>
      ${boardControlsMarkup()}
      <div class="board-grid">${works.map(workCardMarkup).join("")}</div>
    `;
  }

  function renderEvents() {
    const events = allDashboardEvents();
    viewRoot.innerHTML = `
      <div class="view-head">
        <div><span class="eyebrow">events</span><h1>Event stream</h1><p>Highlight and workflow events outside the office canvas. ${escapeHtml(snapshotUpdatedAt())}</p></div>
      </div>
      <section class="events-view" aria-label="Dashboard event stream">
        <div class="events-toolbar">
          <strong>${events.length} events</strong>
          <span>source: office highlights + work cards</span>
        </div>
        <div class="events-list">
          ${events.length ? events.map(eventStreamItemMarkup).join("") : '<p class="empty-state">No events in this snapshot.</p>'}
        </div>
      </section>
    `;
  }

  function renderDemo() {
    if (!state.demo.data && !state.demo.loading && !state.demo.error) {
      loadDemoData(false).catch(() => renderDemo());
    }
    const demo = state.demo.data;
    const agents = demoAgents(demo);
    const events = demoEvents(demo);
    viewRoot.innerHTML = `
      <div class="view-head">
        <div><span class="eyebrow">demo mode</span><h1>Portable demo snapshot</h1><p>Fresh installs can load sanitized office data through /api/demo-data, with a static JSON fallback.</p></div>
      </div>
      <section class="demo-view" aria-label="Portable demo mode">
        <div class="demo-toolbar">
          <strong>${state.demo.loading ? "loading demo data" : demo ? `${agents.length} agents · ${events.length} events` : "demo unavailable"}</strong>
          <span>${escapeHtml(state.demo.source || "waiting for /api/demo-data")}</span>
          <button type="button" data-demo-refresh>Refresh</button>
          <button type="button" data-demo-open-office ${demo ? "" : "disabled"}>Open Office</button>
        </div>
        ${state.demo.error ? `<p class="demo-error">${escapeHtml(state.demo.error)}</p>` : ""}
        ${demo ? `
          <div class="demo-grid">
            ${agents.map((agent) => `
              <article class="demo-agent">
                <span class="chip">${avatarImageMarkup(demoBotId(agent.agent), "chip-avatar", demoAgentStatus(agent))}${escapeHtml(displayBot(demoBotId(agent.agent)))}</span>
                <strong>${escapeHtml(agent.task || "Demo task")}</strong>
                <span>${escapeHtml(agent.note || "active")} · ${Math.round(Number(agent.progress || 0))}%</span>
                <div class="progress-track"><div class="progress-fill" style="width:${Math.max(0, Math.min(100, Number(agent.progress || 0)))}%"></div></div>
              </article>
            `).join("")}
          </div>
          <div class="events-list demo-events">
            ${events.slice(0, 6).map(eventStreamItemMarkup).join("")}
          </div>
        ` : !state.demo.loading ? '<p class="empty-state">Demo data is not loaded.</p>' : '<p class="empty-state">Loading demo data.</p>'}
      </section>
    `;
  }

  async function loadDemoData(force = false) {
    if (state.demo.loading) return state.demo.data;
    if (state.demo.data && !force) return state.demo.data;
    state.demo.loading = true;
    state.demo.error = "";
    state.demo.source = "/api/demo-data";
    try {
      let response = await fetch("/api/demo-data", { cache: "no-store" });
      if (!response.ok) {
        response = await fetch(`/demo/office-demo.json?t=${Date.now()}`, { cache: "no-store" });
        state.demo.source = "/demo/office-demo.json fallback";
      }
      if (!response.ok) throw new Error(`demo data unavailable: ${response.status}`);
      state.demo.data = await response.json();
      state.demo.loadedAt = Date.now();
    } catch (error) {
      state.demo.error = error.message || "demo data unavailable";
      state.demo.data = null;
    } finally {
      state.demo.loading = false;
      state.signatures.delete("view");
      if (state.route.view === "demo") render();
    }
    return state.demo.data;
  }

  async function openDemoOffice() {
    const demo = state.demo.data || await loadDemoData(false);
    if (!demo) return;
    state.data = demoDashboardState(demo);
    state.officeReplay.events = demoEvents(demo);
    state.officeReplay.active = false;
    state.officeReplay.source = "demo";
    state.signatures.clear();
    navigate("/office");
  }

  function demoDashboardState(demo) {
    const agents = demoAgents(demo);
    const works = agents.map((agent, index) => {
      const botId = demoBotId(agent.agent);
      const progress = Math.max(0, Math.min(100, Number(agent.progress || 0)));
      const workId = `demo-${botId}`;
      return {
        id: workId,
        title: agent.task || `${displayBot(botId)} demo work`,
        stage: progress >= 100 ? "완료" : agent.officeZone === "meet" ? "meeting" : "active",
        polarity: progress >= 100 ? "done" : "active",
        participants: [botId],
        last_note: agent.note || "demo snapshot",
        last_activity: demo.generated_at || "",
        progress: {
          children_total: 100,
          children_done: Math.round(progress),
          events_today: Math.max(1, Math.round(progress)),
        },
        workflow: [{
          bot: botId,
          status: agent.note || "demo",
          ts: demo.generated_at || "",
        }],
        sort_index: index,
      };
    });
    const bots = agents.map((agent) => {
      const botId = demoBotId(agent.agent);
      const progress = Number(agent.progress || 0);
      return {
        id: botId,
        label: displayBot(botId),
        status: progress >= 100 ? "idle" : "active",
        status_signal: agent.note || agent.officeState || "demo",
        active_work_ids: progress >= 100 ? [] : [`demo-${botId}`],
        multitask: false,
        last_seen: demo.generated_at || "",
      };
    });
    return {
      meta: {
        source: "demo",
        snapshot_source: state.demo.source || "/api/demo-data",
        collected_at: demo.generated_at || new Date().toISOString(),
      },
      works,
      bots,
      office_state: {
        ...(demo.office_state || {}),
        events: demoEvents(demo),
      },
    };
  }

  function demoAgents(demo) {
    return Array.isArray(demo?.km_workflow?.progress?.agents) ? demo.km_workflow.progress.agents : [];
  }

  function demoEvents(demo) {
    const raw = Array.isArray(demo?.km_workflow?.officeEvents)
      ? demo.km_workflow.officeEvents
      : Array.isArray(demo?.office_state?.events) ? demo.office_state.events : [];
    return raw.map((event) => ({
      ...event,
      bot: demoBotId(event.bot || ""),
      label: event.label || event.type || "demo event",
      workTitle: event.workTitle || "Demo office",
    }));
  }

  function demoBotId(botId) {
    if (botId === "gjk" || botId === "글재경") return "geuljaegyeong";
    return botId || "";
  }

  function demoAgentStatus(agent) {
    if (Number(agent.progress || 0) >= 100) return "idle";
    return agent.officeState === "idle" ? "idle" : "active";
  }

  function eventStreamItemMarkup(event) {
    const botLabel = displayBot(event.bot || "");
    return `
      <article class="event-stream-item ${officeEventTone(event.type)}">
        <span class="office-event-icon">${officeEventIcon(event.type)}</span>
        <div>
          <div class="event-stream-top">
            <strong>${escapeHtml(event.label || event.status || event.type || "event")}</strong>
            <span>${escapeHtml(eventAgeLabel(event.ts) || event.ts || "")}</span>
          </div>
          <p>${escapeHtml([botLabel, event.workTitle, event.ref].filter(Boolean).join(" · "))}</p>
        </div>
      </article>
    `;
  }

  function workCardMarkup(work) {
    const percent = progressPercent(work);
    const events = recentEvents(work, 2);
    const blocked = blockedInfo(work);
    const dependency = dependencyInfo(work, blocked);
    const botId = primaryBotForWork(work);
    return `
      <article
        class="work-card ${workToneClass(work)} ${stageClass(work) === "done" ? "done-card" : ""}"
        data-work-route="/task/${encodeURIComponent(work.id)}"
        data-work-id="${escapeHtml(work.id)}"
        data-office-focus-bot="${escapeHtml(botId || "")}"
        data-blocked-kind="${escapeHtml(blocked.kind || "")}"
        tabindex="0"
        role="link"
        aria-label="Focus ${escapeHtml(botId ? displayBot(botId) : work.title)} in the office"
      >
        <header>
          <h2><a href="/task/${encodeURIComponent(work.id)}" data-route>${escapeHtml(work.title)}</a></h2>
          <span class="stage-badge ${stageClass(work)}">${escapeHtml(work.stage || "unknown")}</span>
        </header>
        <div class="card-status-row">
          ${progressPillMarkup(work, percent)}
          ${dependency ? dependencyLockMarkup(dependency) : ""}
        </div>
        <div class="chips">
          ${work.estimated ? '<span class="badge">estimated</span>' : ""}
          ${work.stale ? '<span class="badge">stale</span>' : ""}
          ${blocked.blocked ? blockedBadgeMarkup(blocked) : ""}
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
        ${sparklineMarkup(work)}
        ${boardFlowMarkup(events)}
        <div class="chips">${(work.participants || []).map(participantChip).join("")}</div>
        <p class="note">${escapeHtml(work.last_note || "No recent note.")}</p>
        <div class="recent-events">${events.map(eventMarkup).join("")}</div>
      </article>
    `;
  }

  function routeWorkId(route) {
    const match = String(route || "").match(/^\/task\/(.+)$/);
    return match ? decodeURIComponent(match[1]) : "";
  }

  function focusOfficeFromWork(workId) {
    const work = getWorks().find((item) => item.id === workId);
    const botId = primaryBotForWork(work);
    if (!work || !botId) {
      if (workId) navigate(`/task/${encodeURIComponent(workId)}`);
      return;
    }
    state.officeFocus = { botId, workId: work.id };
    state.officeDrawer = { open: true, botId, workId: work.id, source: "card" };
    state.signatures.delete("view");
    navigate("/office");
  }

  function openOfficeAgentDrawerByIndex(index) {
    const bot = getBots()[Number(index)];
    if (bot) openOfficeAgentDrawer(bot.id, "character");
  }

  function openOfficeAgentDrawer(botId, source = "character") {
    const work = primaryWorkForBot(botId);
    state.officeFocus = { botId, workId: work?.id || "" };
    state.officeDrawer = { open: true, botId, workId: work?.id || "", source };
    if (typeof PixelOffice !== "undefined" && typeof PixelOffice.setFocus === "function") {
      PixelOffice.setFocus(isoSlugForBot(botId));
    }
    if (state.route.view !== "office") {
      state.signatures.delete("view");
      navigate("/office");
      return;
    }
    renderOfficeDrawer();
    const scene = document.querySelector(".iso-office-scene");
    if (scene) scene.dataset.focusBot = isoSlugForBot(botId);
    if (window.__isoOfficeMirrorAudit) {
      window.__isoOfficeMirrorAudit.focusBot = botId;
      window.__isoOfficeMirrorAudit.focusWork = work?.id || "";
      window.__isoOfficeMirrorAudit.drawerOpen = true;
    }
  }

  function renderOfficeDrawer() {
    const host = document.getElementById("officeWorkDrawer");
    if (!host) return;
    if (!state.officeDrawer.open) {
      host.innerHTML = "";
      return;
    }
    const bot = getBots().find((item) => item.id === state.officeDrawer.botId);
    const work = getWorks().find((item) => item.id === state.officeDrawer.workId) || primaryWorkForBot(state.officeDrawer.botId);
    const blocked = blockedInfo(work);
    const dependency = dependencyInfo(work, blocked);
    const percent = work ? progressPercent(work) : 0;
    host.innerHTML = `
      <aside class="office-work-drawer" data-office-drawer="true" aria-label="Focused bot work drawer">
        <div class="drawer-topline">
          <span class="eyebrow">${escapeHtml(state.officeDrawer.source === "card" ? "card focus" : "character focus")}</span>
          <button type="button" data-close-work-drawer aria-label="Close drawer">Close</button>
        </div>
        <header>
          <div class="drawer-agent">${avatarImageMarkup(bot?.id || state.officeDrawer.botId, "drawer-avatar", bot?.status)}<strong>${escapeHtml(displayBot(bot?.id || state.officeDrawer.botId))}</strong></div>
          ${work ? `<span class="stage-badge ${stageClass(work)}">${escapeHtml(work.stage || "active")}</span>` : ""}
        </header>
        ${work ? `
          <h2>${escapeHtml(work.title || work.id)}</h2>
          <div class="card-status-row">
            ${progressPillMarkup(work, percent)}
            ${dependency ? dependencyLockMarkup(dependency) : ""}
            ${blocked.blocked ? blockedBadgeMarkup(blocked) : ""}
          </div>
          <p>${escapeHtml(work.last_note || "No recent note.")}</p>
          <button type="button" class="drawer-board-button" data-board-focus-work="${escapeHtml(work.id)}">Show card on board</button>
        ` : '<p>No active working card for this bot.</p>'}
      </aside>
    `;
  }

  function renderOfficeEventFeed() {
    const host = document.getElementById("officeEventFeed");
    if (!host) return;
    const events = getOfficeEvents().slice(0, 20);
    const collapsed = state.officeFeedCollapsed;
    host.innerHTML = `
      <aside class="office-event-feed ${collapsed ? "collapsed" : ""}" aria-label="Office highlight event feed">
        <div class="office-event-feed-header">
          <button type="button" class="office-event-feed-toggle" data-office-feed-toggle aria-expanded="${collapsed ? "false" : "true"}">
            <span>Events</span>
            <strong>${events.length}</strong>
          </button>
          <button type="button" class="office-event-feed-drag" data-office-feed-drag aria-label="Move event panel" title="Move">Move</button>
        </div>
        ${collapsed ? "" : `
          <div class="office-event-list">
            ${events.length ? events.map((event, index) => officeEventMarkup(event, index)).join("") : '<p class="office-event-empty">No highlights yet.</p>'}
          </div>
        `}
      </aside>
    `;
    applyOfficeFeedPosition(host);
  }

  function officeEventMarkup(event, index) {
    return `
      <button type="button" class="office-event-item ${officeEventTone(event.type)}" data-office-event-index="${index}">
        <span class="office-event-icon">${officeEventIcon(event.type)}</span>
        <span class="office-event-copy">
          <strong>${escapeHtml(event.label || event.type || "event")}</strong>
          <small>${escapeHtml([displayBot(event.bot), eventAgeLabel(event.ts)].filter(Boolean).join(" · "))}</small>
        </span>
      </button>
    `;
  }

  function handleOfficeEventClick(index) {
    const event = getOfficeEvents()[index];
    if (!event) return;
    const ref = String(event.ref || "");
    const meetingId = ref.replace(/^meeting:/, "");
    const work = getWorks().find((item) => (
      item.id === ref ||
      item.id === meetingId ||
      ref.includes(item.id) ||
      String(item.thread_id || "").includes(meetingId)
    ));
    if (work) {
      focusOfficeFromWork(work.id);
      return;
    }
    if (event.bot && getBots().some((bot) => bot.id === event.bot)) {
      openOfficeAgentDrawer(event.bot, "event");
    }
  }

  function renderOfficeReplayStatus(message) {
    const statusEl = document.getElementById("office-replay-status");
    const seekEl = document.getElementById("office-replay-seek");
    const positionEl = document.getElementById("office-replay-position");
    const total = state.officeReplay.timeline.length;
    const current = Math.min(state.officeReplay.index, total);
    const mode = state.officeReplay.active ? (state.officeReplay.paused ? "paused" : `x${state.officeReplay.speed}`) : "live";
    if (statusEl) statusEl.textContent = message || `${mode} · ${current}/${total}`;
    if (seekEl) {
      seekEl.max = String(Math.max(0, total - 1));
      seekEl.value = String(Math.max(0, Math.min(total - 1, current - 1)));
      seekEl.disabled = !state.officeReplay.active || total === 0;
    }
    if (positionEl) positionEl.textContent = `${current}/${total}`;
  }

  function clearOfficeReplayTimer() {
    if (state.officeReplay.timer) {
      clearTimeout(state.officeReplay.timer);
      state.officeReplay.timer = null;
    }
  }

  function applyOfficeReplayEvent(event) {
    if (!event || !event.type) return;
    state.officeReplay.events.unshift(event);
    state.officeReplay.events = state.officeReplay.events.slice(0, 50);
    updateOfficeReplayVisuals();
    renderOfficeEventFeed();
  }

  function applyOfficeReplaySnapshot(snapshot) {
    if (!snapshot) return;
    updateOfficeReplayVisuals(snapshot);
  }

  function applyOfficeReplayRecord(record) {
    if (!record) return;
    if (record.kind === "event" && record.event) {
      applyOfficeReplayEvent(record.event);
      return;
    }
    if (record.kind === "snapshot" && record.snapshot) {
      applyOfficeReplaySnapshot(record.snapshot);
    }
  }

  function resetOfficeReplayWorkflow() {
    state.officeReplay.events = [];
    updateOfficeReplayVisuals();
    renderOfficeEventFeed();
  }

  function updateOfficeReplayVisuals(snapshot = null) {
    if (typeof PixelOffice === "undefined" || typeof PixelOffice.updateAgents !== "function") return;
    const workflow = dashboardToKmWorkflow(getBots(), getWorks());
    if (snapshot?.bot) {
      if (!workflow.progress) workflow.progress = { agents: [] };
      if (!Array.isArray(workflow.progress.agents)) workflow.progress.agents = [];
      const cleanBot = String(snapshot.bot || "").replace(/^@/, "");
      let agent = workflow.progress.agents.find((item) => String(item.agent || "").replace(/^@/, "") === cleanBot);
      if (!agent) {
        agent = { agent: cleanBot, progress: 0, task: "", note: "" };
        workflow.progress.agents.push(agent);
      }
      agent.officeState = snapshot.state || agent.officeState || "idle";
      agent.officeZone = snapshot.zone === "meet" ? "meet" : snapshot.zone || agent.officeZone || "desk";
      agent.meetingRoom = snapshot.meeting_room || snapshot.meetingRoom || agent.meetingRoom || null;
      agent.task = snapshot.tool_name || agent.task || "";
      agent.note = snapshot.state || agent.note || "";
      if (Array.isArray(snapshot.active_meeting_rooms) || Array.isArray(snapshot.activeMeetingRooms)) {
        workflow.officeRooms = snapshot.active_meeting_rooms || snapshot.activeMeetingRooms;
      }
    }
    workflow.officeEvents = getOfficeEvents();
    PixelOffice.updateAgents(workflow);
    if (typeof PixelOffice.setHighlightEvents === "function") PixelOffice.setHighlightEvents(workflow.officeEvents);
    if (window.__isoOfficeMirrorAudit) {
      window.__isoOfficeMirrorAudit.replay = {
        active: state.officeReplay.active,
        index: state.officeReplay.index,
        total: state.officeReplay.timeline.length,
        source: state.officeReplay.source,
      };
    }
  }

  function seekOfficeReplay(index) {
    const total = state.officeReplay.timeline.length;
    if (!state.officeReplay.active || !total) return;
    const target = Math.max(0, Math.min(total - 1, Number(index) || 0));
    clearOfficeReplayTimer();
    state.officeReplay.index = target + 1;
    state.officeReplay.paused = true;
    resetOfficeReplayWorkflow();
    for (let i = 0; i <= target; i += 1) {
      applyOfficeReplayRecord(state.officeReplay.timeline[i]);
    }
    const record = state.officeReplay.timeline[target];
    const tsLabel = record?.ts ? formatCollectedTime(record.ts) : "시각 없음";
    renderOfficeReplayStatus(`jumped · ${tsLabel} KST`);
  }

  function jumpOfficeReplayToTimestamp(value) {
    if (!value || !state.officeReplay.timeline.length) return;
    const targetTs = Date.parse(value);
    if (!Number.isFinite(targetTs)) return;
    const index = state.officeReplay.timeline.findIndex((record) => Number(record.ts || 0) >= targetTs);
    seekOfficeReplay(index >= 0 ? index : state.officeReplay.timeline.length - 1);
  }

  function nextOfficeReplayDelay() {
    const current = state.officeReplay.timeline[state.officeReplay.index - 1];
    const next = state.officeReplay.timeline[state.officeReplay.index];
    if (!current || !next) return 550;
    const delta = Math.max(0, Number(next.ts || 0) - Number(current.ts || 0));
    return Math.min(2000, Math.max(120, delta / state.officeReplay.speed));
  }

  function stepOfficeReplay() {
    clearOfficeReplayTimer();
    if (!state.officeReplay.active || state.officeReplay.paused) {
      renderOfficeReplayStatus();
      return;
    }
    if (state.officeReplay.index >= state.officeReplay.timeline.length) {
      state.officeReplay.paused = true;
      renderOfficeReplayStatus("replay complete · live snapshot paused");
      return;
    }
    const record = state.officeReplay.timeline[state.officeReplay.index];
    state.officeReplay.index += 1;
    applyOfficeReplayRecord(record);
    renderOfficeReplayStatus();
    state.officeReplay.timer = setTimeout(stepOfficeReplay, nextOfficeReplayDelay());
  }

  async function loadOfficeReplayDate(date) {
    const replayDate = date || kstDateInputValue();
    let payload;
    let source = "api";
    try {
      const response = await fetch(`/api/office-replay?date=${encodeURIComponent(replayDate)}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`Replay load failed: ${response.status}`);
      payload = await response.json();
    } catch (_) {
      const fallback = await fetch(`/demo/office-demo.json?t=${Date.now()}`, { cache: "no-store" });
      if (!fallback.ok) throw new Error(`Replay fallback failed: ${fallback.status}`);
      const demo = await fallback.json();
      payload = demo.replay || { date: replayDate, timeline: [] };
      source = "demo";
    }
    state.officeReplay.active = true;
    state.officeReplay.paused = true;
    state.officeReplay.date = payload.date || replayDate;
    state.officeReplay.timeline = Array.isArray(payload.timeline) ? payload.timeline : [];
    state.officeReplay.index = 0;
    state.officeReplay.source = source;
    clearOfficeReplayTimer();
    resetOfficeReplayWorkflow();
    if (state.officeReplay.timeline.length) {
      state.officeReplay.index = 1;
      applyOfficeReplayRecord(state.officeReplay.timeline[0]);
    }
    renderOfficeReplayStatus(`loaded ${state.officeReplay.timeline.length} records · ${source}`);
  }

  function stopOfficeReplay() {
    clearOfficeReplayTimer();
    state.officeReplay.active = false;
    state.officeReplay.paused = true;
    state.officeReplay.timeline = [];
    state.officeReplay.index = 0;
    state.officeReplay.events = [];
    state.officeReplay.source = "live";
    updateOfficeReplayVisuals();
    renderOfficeEventFeed();
    renderOfficeReplayStatus("live mode");
  }

  function initOfficeReplayControls() {
    const dateInput = document.getElementById("office-replay-date");
    const loadBtn = document.getElementById("office-replay-load");
    const playBtn = document.getElementById("office-replay-play");
    const pauseBtn = document.getElementById("office-replay-pause");
    const stopBtn = document.getElementById("office-replay-live");
    const seekEl = document.getElementById("office-replay-seek");
    const jumpInput = document.getElementById("office-replay-jump");
    const jumpBtn = document.getElementById("office-replay-jump-btn");
    if (!dateInput || !loadBtn) return;
    dateInput.value = state.officeReplay.date || kstDateInputValue();
    loadBtn.onclick = async () => {
      try {
        await loadOfficeReplayDate(dateInput.value);
      } catch (error) {
        renderOfficeReplayStatus(error.message);
      }
    };
    playBtn.onclick = () => {
      if (!state.officeReplay.active) return;
      state.officeReplay.paused = false;
      stepOfficeReplay();
    };
    pauseBtn.onclick = () => {
      state.officeReplay.paused = true;
      clearOfficeReplayTimer();
      renderOfficeReplayStatus();
    };
    stopBtn.onclick = stopOfficeReplay;
    seekEl.oninput = () => seekOfficeReplay(Number(seekEl.value));
    jumpBtn.onclick = () => jumpOfficeReplayToTimestamp(jumpInput?.value);
    document.querySelectorAll("[data-replay-speed]").forEach((btn) => {
      btn.onclick = () => {
        state.officeReplay.speed = Number(btn.dataset.replaySpeed) || 1;
        document.querySelectorAll("[data-replay-speed]").forEach((item) => item.classList.remove("replay-btn-active"));
        btn.classList.add("replay-btn-active");
        if (state.officeReplay.active && !state.officeReplay.paused) stepOfficeReplay();
        else renderOfficeReplayStatus();
      };
    });
    renderOfficeReplayStatus(state.officeReplay.active ? undefined : "live mode");
  }

  function officeEventIcon(type) {
    const map = {
      meeting_start: "🏛",
      meeting_end: "✓",
      completion_report: "✓",
      needs_input: "🔒",
      stall: "!",
      recovery: "↻",
      large_commit: "▦",
    };
    return map[type] || "•";
  }

  function officeEventTone(type) {
    if (type === "needs_input" || type === "stall") return "attention";
    if (type === "completion_report" || type === "recovery" || type === "meeting_end") return "success";
    if (type === "meeting_start") return "meeting";
    return "neutral";
  }

  function primaryBotForWork(work) {
    if (!work) return "";
    const participants = Array.isArray(work.participants) ? work.participants : [];
    const direct = getBots().find((bot) => Array.isArray(bot.active_work_ids) && bot.active_work_ids.includes(work.id));
    if (direct) return direct.id;
    const activeParticipant = participants.find((id) => getBots().some((bot) => bot.id === id && bot.status === "active"));
    return activeParticipant || participants[0] || "";
  }

  function primaryWorkForBot(botId) {
    if (!botId) return null;
    const bot = getBots().find((item) => item.id === botId);
    const works = getWorks();
    const active = Array.isArray(bot?.active_work_ids)
      ? works.find((work) => bot.active_work_ids.includes(work.id) && stageClass(work) !== "done")
      : null;
    if (active) return active;
    return works.find((work) => (work.participants || []).includes(botId) && stageClass(work) !== "done") ||
      works.find((work) => (work.participants || []).includes(botId)) ||
      null;
  }

  function isoSlugForBot(botId) {
    const map = {
      geuljaegyeong: "gjk",
      "글재경": "gjk",
      gjk: "gjk",
      "코난": "konan",
      aktofu: "aktofu",
      "ak-tofu": "aktofu",
      sonseokhee: "sonseokhee",
      karpathy: "karpathy",
      strange: "strange",
    };
    return map[botId] || avatarKey(botId);
  }

  function blockedInfo(work) {
    if (!work) return { blocked: false, kind: "", label: "", reason: "" };
    const text = `${work.title || ""} ${work.stage || ""} ${work.last_note || ""}`.toLowerCase();
    const blocked = stageClass(work) === "waiting" || /blocked|막힘|차단|대기/.test(text);
    if (!blocked || stageClass(work) === "done") return { blocked: false, kind: "", label: "", reason: "" };
    let kind = "dependency";
    if (/operator|운영자|needs_input|input|확인|승인|결정|게이트|대기/.test(text)) kind = "needs_input";
    else if (/권한|credential|token|secret|api|capability|모델/.test(text)) kind = "capability";
    else if (/timeout|rate limit|flake|재시도|deploy|vercel|network|일시|지연/.test(text)) kind = "transient";
    else if (/blocked_on|의존|dependency|선행|부모/.test(text)) kind = "dependency";
    const labels = {
      dependency: "dependency",
      needs_input: "운영자 대기",
      capability: "capability",
      transient: "transient",
    };
    return { blocked: true, kind, label: labels[kind], reason: work.last_note || work.stage || "" };
  }

  function dependencyInfo(work, blocked) {
    if (!work || stageClass(work) === "done") return null;
    const dependencies = Array.isArray(work.dependencies) ? work.dependencies.filter(Boolean) : [];
    if (dependencies.length) {
      const done = dependencies.filter((item) => item.done || item.status === "done").length;
      return { label: `dependencies ${done}/${dependencies.length}`, kind: "dependency" };
    }
    const note = String(work.last_note || "");
    const match = note.match(/blocked_on:\s*([^.;。]+)/i);
    if (match) return { label: match[1].trim().slice(0, 32), kind: "dependency" };
    if (blocked?.blocked) return { label: blocked.label, kind: blocked.kind };
    return null;
  }

  function progressPillMarkup(work, percent) {
    const progress = work?.progress || {};
    const total = Number(progress.children_total || progress.total_children || progress.total || 0);
    const done = Number(progress.children_done || progress.done_children || progress.done || 0);
    const label = total > 0 ? `${done}/${total}` : `${percent}%`;
    return `<span class="progress-pill" title="Progress">${escapeHtml(label)}</span>`;
  }

  function dependencyLockMarkup(dependency) {
    return `<span class="dependency-lock ${escapeHtml(dependency.kind || "dependency")}" title="${escapeHtml(dependency.label)}"><span class="lock-icon" aria-hidden="true"></span>${escapeHtml(dependency.label)}</span>`;
  }

  function blockedBadgeMarkup(blocked) {
    return `<span class="blocked-kind ${escapeHtml(blocked.kind)}" title="${escapeHtml(blocked.reason)}">${escapeHtml(blocked.label)}</span>`;
  }

  function boardFlowMarkup(events) {
    if (!events.length) return "";
    return `<div class="mini-flow" aria-hidden="true">${events
      .slice()
      .reverse()
      .map((event, index) => `
        <span class="mini-flow-step">
          <span>${escapeHtml(event.ts || "")}</span>
          ${index < events.length - 1 ? '<span class="mini-flow-arrow">↓</span>' : ""}
        </span>
      `)
      .join("")}</div>`;
  }

  function boardControlsMarkup() {
    const bots = Array.from(new Set(getWorks().flatMap((work) => work.participants || []))).sort((left, right) => displayBot(left).localeCompare(displayBot(right), "ko"));
    return `
      <div class="board-controls" aria-label="Board controls">
        <div class="segmented-control" role="group" aria-label="Sort works">
          ${boardSortButton("status", "상태별")}
          ${boardSortButton("recent", "시간순")}
        </div>
        <div class="bot-filter" role="group" aria-label="Filter by bot">
          ${boardBotButton("all", "전체")}
          ${bots.map((bot) => boardBotButton(bot, displayBot(bot))).join("")}
        </div>
      </div>
    `;
  }

  function boardSortButton(value, label) {
    return `<button class="${state.boardSort === value ? "active" : ""}" type="button" data-board-sort="${value}">${label}</button>`;
  }

  function boardBotButton(value, label) {
    return `<button class="${state.boardBot === value ? "active" : ""}" type="button" data-board-bot="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
  }

  function renderWorkload() {
    const bots = getBots();
    const max = Math.max(1, ...bots.map((bot) => bot.active_work_ids?.length || 0));
    viewRoot.innerHTML = `
      <div class="view-head">
        <div><span class="eyebrow">workload</span><h1>Load strips</h1><p>Each strip is proportional to assigned active work and highlights multitasking agents. ${escapeHtml(snapshotUpdatedAt())}</p></div>
      </div>
      <div class="workload-grid">${bots.map((bot) => workloadRow(bot, max)).join("")}</div>
    `;
  }

  function workloadRow(bot, max) {
    const count = bot.active_work_ids?.length || 0;
    const width = Math.max(7, Math.round((count / max) * 100));
    const works = getWorks().filter((work) => bot.active_work_ids?.includes(work.id));
    const labels = works.length ? works.map((work) => work.title).join(" · ") : bot.status === "active" ? activitySignalLabel(bot) : "waiting";
    return `
      <article class="workload-row relay-launcher" data-relay-target="${escapeHtml(bot.id)}" role="button" tabindex="0" aria-label="Message ${escapeHtml(displayBot(bot.id))}">
        <div class="chip">${avatarImageMarkup(bot.id, "chip-avatar", bot.status)}${escapeHtml(displayBot(bot.id))}${bot.multitask ? '<span class="badge">겸무</span>' : ""}</div>
        <div class="workload-main">
          <div class="workload-strip">${works.map((work) => `<span class="strip-segment" style="width:${width / Math.max(1, works.length)}%" title="${escapeHtml(work.title)}"></span>`).join("")}</div>
          <div class="workload-label">${escapeHtml(labels)}</div>
        </div>
        <strong>${count}</strong>
      </article>
    `;
  }

  function activitySignalLabel(bot) {
    if (bot.status_signal === "meeting") return "meeting active";
    if (bot.status_signal === "tmux") return "tmux recent";
    if (bot.status_signal === "vault_recent") return "vault recent";
    return bot.status_estimated ? "recent activity" : "active";
  }

  function renderTask(id) {
    const work = getWorks().find((item) => item.id === id);
    if (!work) {
      viewRoot.innerHTML = `<div class="empty-state">Task not found: ${escapeHtml(id)}</div>`;
      return;
    }
    viewRoot.innerHTML = `
      <article class="task-panel">
        <header>
          <div><span class="eyebrow">task</span><h1>${escapeHtml(work.title)}</h1></div>
          <span class="stage-badge ${stageClass(work)}">${escapeHtml(work.stage || "unknown")}</span>
        </header>
        <div class="chips" style="margin-top:12px">
          ${work.estimated ? '<span class="badge">estimated</span>' : ""}
          ${(work.participants || []).map(participantChip).join("")}
        </div>
        <p class="note" style="-webkit-line-clamp:unset">${escapeHtml(work.last_note || "")}</p>
        ${workflowMarkup(work)}
      </article>
    `;
    setupWorkflowConnectors();
  }

  function workflowMarkup(work) {
    const bands = groupWorkflow(work.workflow || []);
    if (!bands.length) return '<div class="empty-state">No workflow events.</div>';
    return `
      <div class="workflow-wrap" id="workflowWrap">
        <svg class="connector-layer" id="connectorLayer" aria-hidden="true"></svg>
        ${bands.map((band, index) => `
          <section class="workflow-band ${bandToneClass(band.label)}" data-band="${index}">
            <div class="band-title"><span>${escapeHtml(band.label)}</span><span>${band.events.length} events</span></div>
            <div class="band-events">${band.events.map((event, eventIndex) => workflowEventMarkup(event, `${index}-${eventIndex}`, band.label)).join("")}</div>
          </section>
        `).join("")}
      </div>
    `;
  }

  function groupWorkflow(events) {
    const order = ["계획", "구현", "검수", "blocked", "완료"];
    const grouped = order.map((label) => ({ label, events: [] }));
    events.forEach((event, orderIndex) => {
      const label = inferEventBand(event);
      const band = grouped.find((item) => item.label === label) || grouped[1];
      band.events.push({ ...event, _workflowOrder: orderIndex });
    });
    return grouped.filter((band) => band.events.length > 0);
  }

  function inferEventBand(event) {
    const text = `${event.status || ""} ${event.note || ""}`.toLowerCase();
    if (/blocked|막힘|차단/.test(text)) return "blocked";
    if (/완료|done|green|push|마감|종결/.test(text)) return "완료";
    if (/검수|검증|review|확인|승인/.test(text)) return "검수";
    if (/착수|구현|실행|진행|dispatch|생성|반영|수정|패치|go/.test(text)) return "구현";
    return "계획";
  }

  function workflowEventMarkup(event, key, bandLabel) {
    const order = Number.isFinite(Number(event._workflowOrder)) ? Number(event._workflowOrder) + 1 : "";
    return `
      <article class="workflow-event ${bandToneClass(bandLabel)}" data-event="${key}" data-event-order="${escapeHtml(String(event._workflowOrder ?? ""))}" data-event-time="${escapeHtml(event.ts || "")}">
        <span class="flow-index">${escapeHtml(String(order))}</span>
        <span class="eyebrow">${escapeHtml(event.ts || "")} · ${escapeHtml(displayBot(event.bot || ""))}</span>
        <strong>${escapeHtml(event.status || "event")}</strong>
        <p>${escapeHtml(event.note || "")}</p>
      </article>
    `;
  }

  function setupWorkflowConnectors() {
    if (state.resizeObserver) state.resizeObserver.disconnect();
    const wrap = document.getElementById("workflowWrap");
    if (!wrap) return;
    state.resizeObserver = new ResizeObserver(scheduleConnectors);
    state.resizeObserver.observe(wrap);
    wrap.querySelectorAll(".band-events").forEach((scroller) => {
      scroller.addEventListener("scroll", scheduleConnectors, { passive: true });
      state.resizeObserver.observe(scroller);
    });
    scheduleConnectors();
  }

  function scheduleConnectors() {
    requestAnimationFrame(drawConnectors);
  }

  function drawConnectors() {
    const wrap = document.getElementById("workflowWrap");
    const svg = document.getElementById("connectorLayer");
    if (!wrap || !svg) return;
    const wrapRect = wrap.getBoundingClientRect();
    svg.setAttribute("viewBox", `0 0 ${wrapRect.width} ${wrapRect.height}`);
    svg.innerHTML = "";
  }

  function connectorPoints(from, to, wrapRect, eventRects, index) {
    const relativeRects = eventRects.map((rect) => ({
      left: rect.left - wrapRect.left,
      right: rect.right - wrapRect.left,
      top: rect.top - wrapRect.top,
      bottom: rect.bottom - wrapRect.top,
    }));
    const fromRect = toRelativeRect(from, wrapRect);
    const toRect = toRelativeRect(to, wrapRect);
    if (rowsOverlap(from, to)) {
      if (fromRect.right <= toRect.left) {
        const y = fromRect.top + (fromRect.bottom - fromRect.top) / 2;
        const laneX = (fromRect.right + toRect.left) / 2 + parallelOffset(index);
        return [
          { x: fromRect.right, y },
          { x: laneX, y },
          { x: toRect.left, y },
        ];
      }
      if (toRect.right <= fromRect.left) {
        const y = fromRect.top + (fromRect.bottom - fromRect.top) / 2;
        const laneX = (toRect.right + fromRect.left) / 2 + parallelOffset(index);
        return [
          { x: fromRect.left, y },
          { x: laneX, y },
          { x: toRect.right, y },
        ];
      }
    }

    const upward = toRect.bottom <= fromRect.top;
    const x1 = fromRect.left + (fromRect.right - fromRect.left) / 2;
    const y1 = upward ? fromRect.top : fromRect.bottom;
    const x2 = toRect.left + (toRect.right - toRect.left) / 2;
    const y2 = upward ? toRect.bottom : toRect.top;
    if (hasClearRowGap(fromRect, toRect, relativeRects)) {
      const midY = upward ? (fromRect.top + toRect.bottom) / 2 : (fromRect.bottom + toRect.top) / 2;
      return [
        { x: x1, y: y1 },
        { x: x1, y: midY },
        { x: x2, y: midY },
        { x: x2, y: y2 },
      ];
    }

    const laneX = connectorLaneX(fromRect, toRect, relativeRects, wrapRect.width, index);
    const fromLaneY = upward ? rowTop(from, eventRects) - wrapRect.top - 30 : rowBottom(from, eventRects) - wrapRect.top + 30;
    const toLaneY = upward ? rowBottom(to, eventRects) - wrapRect.top + 30 : rowTop(to, eventRects) - wrapRect.top - 30;
    return [
      { x: x1, y: y1 },
      { x: x1, y: fromLaneY },
      { x: laneX, y: fromLaneY },
      { x: laneX, y: toLaneY },
      { x: x2, y: toLaneY },
      { x: x2, y: y2 },
    ];
  }

  function toRelativeRect(rect, wrapRect) {
    return {
      left: rect.left - wrapRect.left,
      right: rect.right - wrapRect.left,
      top: rect.top - wrapRect.top,
      bottom: rect.bottom - wrapRect.top,
    };
  }

  function hasClearRowGap(fromRect, toRect, rects) {
    const gapTop = Math.min(fromRect.bottom, toRect.bottom);
    const gapBottom = Math.max(fromRect.top, toRect.top);
    return !rects.some((rect) => rect.top < gapBottom && rect.bottom > gapTop);
  }

  function connectorLaneX(fromRect, toRect, rects, wrapWidth, index) {
    if (fromRect.right <= toRect.left) return (fromRect.right + toRect.left) / 2 + parallelOffset(index);
    if (toRect.right <= fromRect.left) return (toRect.right + fromRect.left) / 2 + parallelOffset(index);
    const columns = rects
      .map((rect) => ({ left: rect.left, right: rect.right }))
      .sort((left, right) => left.left - right.left);
    const candidates = [];
    for (let columnIndex = 0; columnIndex < columns.length - 1; columnIndex += 1) {
      const gap = columns[columnIndex + 1].left - columns[columnIndex].right;
      if (gap >= 8) candidates.push((columns[columnIndex].right + columns[columnIndex + 1].left) / 2);
    }
    const midpoint = (fromRect.left + fromRect.right + toRect.left + toRect.right) / 4;
    if (candidates.length) {
      return candidates.reduce((best, candidate) => Math.abs(candidate - midpoint) < Math.abs(best - midpoint) ? candidate : best, candidates[0]) + parallelOffset(index);
    }
    const rightLane = Math.min(wrapWidth - 16, Math.max(fromRect.right, toRect.right) + 20);
    const leftLane = Math.max(16, Math.min(fromRect.left, toRect.left) - 20);
    return (Math.abs(rightLane - midpoint) <= Math.abs(leftLane - midpoint) ? rightLane : leftLane) + parallelOffset(index);
  }

  function rowTop(target, eventRects) {
    return Math.min(...eventRects.filter((rect) => rowsOverlap(rect, target)).map((rect) => rect.top));
  }

  function rowBottom(target, eventRects) {
    return Math.max(...eventRects.filter((rect) => rowsOverlap(rect, target)).map((rect) => rect.bottom));
  }

  function rowsOverlap(left, right) {
    return Math.max(left.top, right.top) < Math.min(left.bottom, right.bottom);
  }

  function parallelOffset(index) {
    return ((index % 3) - 1) * 4;
  }

  function statMarkup(label, value, note) {
    return `<article class="stat-card"><span class="eyebrow">${escapeHtml(label)}</span><div class="stat-value">${escapeHtml(String(value))}</div><div class="stat-note">${escapeHtml(note)}</div></article>`;
  }

  function eventMarkup(event) {
    return `<article class="event-card"><div class="event-line"><span>${escapeHtml(displayBot(event.bot || ""))}</span><span>${escapeHtml(event.ts || "")}</span></div><p>${escapeHtml(event.status || "")}</p></article>`;
  }

  function participantChip(name) {
    const bot = getBots().find((item) => item.id === name);
    return `<button type="button" class="chip participant-chip" data-relay-target="${escapeHtml(name)}" aria-label="Message ${escapeHtml(displayBot(name))}">${avatarImageMarkup(name, "chip-avatar", bot?.status)}${escapeHtml(displayBot(name))}</button>`;
  }

  function sparklineMarkup(work) {
    const workflow = work.workflow || [];
    const values = workflow.length ? workflow.map((_, index) => 8 + ((index * 17 + Number(work.progress?.events_today || 0)) % 26)) : [8, 18, 13, 25, 20];
    const max = Math.max(...values, 1);
    const step = 100 / Math.max(1, values.length - 1);
    const points = values.map((value, index) => `${Math.round(index * step)},${Math.round(34 - (value / max) * 28) + 2}`).join(" ");
    return `<svg class="sparkline" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}"></polyline></svg>`;
  }

  function getWorks() {
    return Array.isArray(state.data?.works) ? state.data.works : [];
  }

  function getBots() {
    return Array.isArray(state.data?.bots) ? state.data.bots : [];
  }

  function getOfficeEvents() {
    if (state.officeReplay.active) return state.officeReplay.events.filter((event) => event && event.type);
    return Array.isArray(state.data?.office_state?.events)
      ? state.data.office_state.events.filter((event) => event && event.type)
      : [];
  }

  function allDashboardEvents() {
    const officeEvents = getOfficeEvents().map((event) => ({
      ...event,
      type: event.type || "office",
      label: event.label || event.type || "office event",
      ts: event.ts || "",
      source: "office",
    }));
    const workflowEvents = getWorks().flatMap((work) => (work.workflow || []).map((event) => ({
      type: event.status || "workflow",
      label: event.status || work.title || work.id,
      status: event.status || "",
      bot: event.bot || (work.participants || [])[0] || "",
      ts: event.ts || work.last_activity || "",
      ref: work.id || "",
      workTitle: work.title || work.id || "",
      source: "workflow",
    })));
    return [...officeEvents, ...workflowEvents]
      .filter((event) => event.label || event.type)
      .sort((left, right) => eventSortTime(right.ts) - eventSortTime(left.ts))
      .slice(0, 120);
  }

  function eventSortTime(value) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
    const rank = timestampRank(value);
    return rank === Number.MAX_SAFE_INTEGER ? 0 : rank;
  }

  function sortedBoardWorks() {
    const works = getWorks().filter((work) => state.boardBot === "all" || (work.participants || []).includes(state.boardBot));
    return works.slice().sort((left, right) => {
      if (state.boardSort === "recent") return timestampRank(right.last_activity) - timestampRank(left.last_activity);
      const rankDelta = boardStatusRank(left) - boardStatusRank(right);
      if (rankDelta) return rankDelta;
      return timestampRank(right.last_activity) - timestampRank(left.last_activity);
    });
  }

  function boardStatusRank(work) {
    const stage = stageClass(work);
    if (stage === "active") return 0;
    if (stage === "waiting") return 1;
    return 2;
  }

  function recentEvents(work, count) {
    return (work.workflow || []).slice(-count).reverse();
  }

  function eventAgeLabel(value) {
    if (!value) return "";
    const eventTime = Date.parse(value);
    if (Number.isNaN(eventTime)) return String(value).slice(0, 16);
    const minutes = Math.max(0, Math.round((Date.now() - eventTime) / 60000));
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    return `${Math.round(minutes / 60)}h`;
  }

  function progressPercent(work) {
    const events = Number(work.progress?.events_today || 0);
    if (work.polarity === "done" || work.stage === "완료") return 100;
    if (isWaiting(work)) return Math.min(70, Math.max(18, events));
    return Math.min(96, Math.max(24, events));
  }

  function isWaiting(work) {
    return /대기|waiting|blocked/i.test(work.stage || "") || /대기|blocked/.test(work.last_note || "");
  }

  function stageClass(work) {
    if (work.polarity === "done" || work.stage === "완료") return "done";
    if (isWaiting(work)) return "waiting";
    return "active";
  }

  function workToneClass(work) {
    const text = `${work.stage || ""} ${work.last_note || ""}`.toLowerCase();
    if (/blocked|막힘|차단/.test(text)) return "tone-blocked";
    if (work.polarity === "done" || work.stage === "완료") return "tone-done";
    if (/검수|검증|review|확인|승인/.test(text)) return "tone-review";
    if (/대기|waiting/.test(text)) return "tone-waiting";
    return "tone-active";
  }

  function bandToneClass(label) {
    if (label === "계획") return "tone-plan";
    if (label === "구현") return "tone-active";
    if (label === "검수") return "tone-review";
    if (label === "blocked") return "tone-blocked";
    return "tone-done";
  }

  function displayBot(id) {
    return botNames[id] || id || "unknown";
  }

  function avatarKey(id) {
    return avatarNames[id] || String(id || "karpathy").toLowerCase();
  }

  function avatarSrc(id) {
    return `../assets/avatar-${avatarKey(id)}-profile.png`;
  }

  function avatarImageMarkup(id, className, status) {
    const label = displayBot(id);
    const initial = label.trim().charAt(0).toUpperCase() || "?";
    return `<span class="avatar-frame ${escapeHtml(className)} ${statusClass(status)}" data-initial="${escapeHtml(initial)}"><img src="${avatarSrc(id)}" alt="${escapeHtml(label)}" onerror="this.parentElement.classList.add('missing-avatar'); this.remove();"></span>`;
  }

  function statusClass(status) {
    if (status === "active") return "status-active";
    if (status === "offline") return "status-offline";
    return "status-waiting";
  }

  function timestampRank(value) {
    const match = String(value || "").match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!match) return Number.MAX_SAFE_INTEGER;
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] || 0);
  }

  function formatCollected(value) {
    if (!value) return "no timestamp";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString([], { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function formatCollectedTime(value) {
    if (!value) return "시각 없음";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "시각 오류";
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Seoul" });
  }

  function kstDateInputValue(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function freshnessHint(value) {
    return `마지막 갱신 ${formatCollectedTime(value)} KST · 미러 main 15분 스냅샷 · data 브랜치 90초(공개 후 raw 활성)`;
  }

  function stateSnapshotUrl() {
    return `/state.json?t=${Date.now()}`;
  }

  function controlSnapshotUrl() {
    return `/control-snapshot.json?t=${Date.now()}`;
  }

  function remoteDataSnapshotUrl(filename) {
    return `${RAW_DATA_BRANCH_BASE}/${encodeURIComponent(filename)}?t=${Date.now()}`;
  }

  function snapshotUpdatedAt() {
    return `snapshotUpdatedAt ${formatCollectedTime(state.data?.meta?.collected_at)} KST`;
  }

  function controlSnapshotLabel(data) {
    const prefix = data?.snapshot ? "스냅샷 기준" : "실시간 기준";
    return `${prefix} ${formatCollectedTime(data?.generatedAt)} KST`;
  }

  function collectionAge(value) {
    if (!value) return { label: "수집 시각 없음", stale: true };
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return { label: "수집 시각 오류", stale: true };
    const ageSeconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    const stale = ageSeconds > 300;
    if (ageSeconds < 60) return { label: `수집 ${ageSeconds}초 전`, stale };
    const ageMinutes = Math.floor(ageSeconds / 60);
    if (ageMinutes < 60) return { label: stale ? `수집 ${ageMinutes}분 전 · 수집 지연` : `수집 ${ageMinutes}분 전`, stale };
    const ageHours = Math.floor(ageMinutes / 60);
    return { label: `수집 ${ageHours}시간 전 · 수집 지연`, stale };
  }

  function stableSignature(value) {
    return JSON.stringify(value);
  }

  function stateSnapshotSignature() {
    const meta = state.data?.meta || {};
    return `${meta.collected_at || ""}:${stableSignature(state.data)}`;
  }

  function loadOfficeFeedPosition() {
    try {
      const parsed = JSON.parse(localStorage.getItem("agents-office-event-feed-position") || "null");
      if (!parsed || !Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
      return { x: parsed.x, y: parsed.y };
    } catch (_) {
      return null;
    }
  }

  function persistOfficeFeedPosition(position) {
    state.officeFeedPosition = position;
    localStorage.setItem("agents-office-event-feed-position", JSON.stringify(position));
  }

  function isMobileOfficeFeed() {
    return window.matchMedia("(max-width: 700px)").matches;
  }

  function isMobileTopbarActions() {
    return window.matchMedia("(max-width: 560px)").matches;
  }

  function applyOfficeFeedPosition(host) {
    if (!host) return;
    if (isMobileOfficeFeed() || !state.officeFeedPosition) {
      host.style.left = "";
      host.style.top = "";
      host.style.right = "";
      host.style.width = "";
      host.classList.remove("dragging");
      return;
    }
    const scene = host.offsetParent || host.parentElement;
    const sceneRect = scene?.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    const maxX = Math.max(10, (sceneRect?.width || window.innerWidth) - hostRect.width - 10);
    const maxY = Math.max(10, (sceneRect?.height || window.innerHeight) - hostRect.height - 10);
    const x = Math.min(Math.max(10, state.officeFeedPosition.x), maxX);
    const y = Math.min(Math.max(10, state.officeFeedPosition.y), maxY);
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    host.style.right = "auto";
    host.style.width = "min(330px, calc(100% - 20px))";
  }

  function startOfficeFeedDrag(event, host) {
    if (!host || isMobileOfficeFeed()) return;
    const scene = host.offsetParent || host.parentElement;
    const hostRect = host.getBoundingClientRect();
    const sceneRect = scene?.getBoundingClientRect();
    state.officeFeedDrag = {
      host,
      scene,
      startX: event.clientX,
      startY: event.clientY,
      originX: hostRect.left - (sceneRect?.left || 0),
      originY: hostRect.top - (sceneRect?.top || 0),
    };
    host.classList.add("dragging");
    event.target.setPointerCapture?.(event.pointerId);
  }

  function moveOfficeFeedDrag(event) {
    const drag = state.officeFeedDrag;
    if (!drag) return;
    event.preventDefault();
    const sceneRect = drag.scene?.getBoundingClientRect();
    const hostRect = drag.host.getBoundingClientRect();
    const maxX = Math.max(10, (sceneRect?.width || window.innerWidth) - hostRect.width - 10);
    const maxY = Math.max(10, (sceneRect?.height || window.innerHeight) - hostRect.height - 10);
    const x = Math.min(Math.max(10, drag.originX + event.clientX - drag.startX), maxX);
    const y = Math.min(Math.max(10, drag.originY + event.clientY - drag.startY), maxY);
    persistOfficeFeedPosition({ x, y });
    drag.host.style.left = `${x}px`;
    drag.host.style.top = `${y}px`;
    drag.host.style.right = "auto";
  }

  function endOfficeFeedDrag() {
    if (!state.officeFeedDrag) return;
    state.officeFeedDrag.host.classList.remove("dragging");
    state.officeFeedDrag = null;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();
