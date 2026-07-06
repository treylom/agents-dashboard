// === Pixel Office v1.1 — Stardew Valley-style Agent Visualization (Scaled Up) ===
// Canonical renderer source: sync to agent-office via scripts/sync_pixel_office.py.

const PixelOffice = (() => {
  // --- Config ---
  const PIXEL = 1;
  const CANVAS_W = 1672;
  const CANVAS_H = 941;

  // --- Stardew Valley Color Palette ---
  const PALETTE = {
    wall:       '#d4b896',
    wallDark:   '#c4a47a',
    floor:      '#c4a882',
    floorDark:  '#b89b76',
    carpet:     '#3b5998',
    carpetLt:   '#4a6ab0',
    desk:       '#8B6914',
    deskDark:   '#6B4F0A',
    monitor:    '#1a1a2e',
    monitorOn:  '#22d3ee',
    monitorDim: '#0e4f5c',
    chair:      '#4a4a4a',
    chairDark:  '#3a3a3a',
    bookshelf:  '#6B4423',
    bookshelfDk:'#4a2e15',
    plant:      '#34d399',
    plantDark:  '#22a67a',
    pot:        '#a0522d',
    skin:       '#f5c6a0',
    skinDark:   '#e0a878',
    whiteboard: '#e8e8e8',
    whiteboardBd: '#999',
    clockFace:  '#eeeecc',
    clockHand:  '#333',
    cooler:     '#88bbdd',
    coolerDk:   '#6699bb',
    waterDrop:  '#aaddff',
    // Book colors
    bookRed:    '#c0392b',
    bookBlue:   '#2980b9',
    bookGreen:  '#27ae60',
    bookYellow: '#f1c40f',
    bookPurple: '#8e44ad',
    // Lead / Boss
    mahogany:   '#5c3d11',
    mahoganyDk: '#3d2808',
    gold:       '#ffd700',
    goldDark:   '#daa520',
    bossChair:  '#2a2a2a',
    bossChairDk:'#1a1a1a',
    // Extra decorations
    frameWood:  '#8B7355',
    glass:      '#87ceeb',
    curtainDk:  '#6d3a15',
    curtainLt:  '#a0522d',
    fluorescent:'rgba(255,255,240,0.08)',
    coffee:     '#3e2723',
    coffeeLt:   '#5d4037',
    door:       '#654321',
    doorGlass:  '#a8c8d8',
    doorHandle: '#c0c0c0',
    moldingDk:  '#9a7b5a',
    herringbone1:'#c9a87c',
    herringbone2:'#b89468',
    herringbone3:'#d4b896',
    // Time overlays
    morning:    'rgba(255,200,100,0.1)',
    afternoon:  'rgba(255,255,255,0)',
    evening:    'rgba(255,150,50,0.15)',
    night:      'rgba(20,20,60,0.3)',
  };

  // CJK-safe font stack (Korean/Japanese/Chinese support)
  const PX_FONT = "'JetBrains Mono', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif, monospace";

  // Same ICON_COLORS as app.js
  const ICON_COLORS = ['#22d3ee','#34d399','#a78bfa','#fbbf24','#f472b6','#60a5fa','#f97316','#e879f9'];

  const ISO_OFFICE_MANIFEST_URL = '/assets/iso-office-v1/manifest.json';
  const SPRITE_ATLAS_STATES = ['idle', 'walk', 'work', 'talk', 'sleep'];
  const ISO_BACKGROUND_THEMES = {
    warm: 'office-warm-zones-01.png',
    dark: 'office-dark-zones-01.png',
  };
  const ISO_BOT_SLUGS = ['karpathy', 'konan', 'strange', 'gjk', 'aktofu', 'sonseokhee', 'hassabis'];
  const ISO_DESK_ANCHORS = {
    karpathy: { x: 548, y: 455 },
    konan: { x: 735, y: 535 },
    strange: { x: 920, y: 585 },
    gjk: { x: 610, y: 690 },
    aktofu: { x: 375, y: 555 },
    sonseokhee: { x: 835, y: 700 },
    hassabis: { x: 985, y: 455 },
  };
  const ISO_DEMO_ANCHORS = {
    'demo-0': { x: 460, y: 825 },
    'demo-1': { x: 575, y: 865 },
    'demo-2': { x: 705, y: 835 },
    'demo-3': { x: 835, y: 870 },
    'demo-4': { x: 965, y: 835 },
    'demo-5': { x: 1095, y: 875 },
  };
  const ISO_MEETING_ROOM_ANCHORS = [
    {
      clock: '12',
      x: 835,
      y: 210,
      w: 360,
      h: 180,
      labelY: 178,
      seats: [
        { x: 760, y: 352 },
        { x: 835, y: 382 },
        { x: 910, y: 352 },
        { x: 835, y: 300 },
      ],
    },
    {
      clock: '2',
      x: 1235,
      y: 340,
      w: 350,
      h: 190,
      labelY: 308,
      seats: [
        { x: 1158, y: 490 },
        { x: 1235, y: 522 },
        { x: 1312, y: 490 },
        { x: 1235, y: 434 },
      ],
    },
    {
      clock: '5',
      x: 1245,
      y: 710,
      w: 430,
      h: 230,
      labelY: 676,
      seats: [
        { x: 1140, y: 858 },
        { x: 1248, y: 895 },
        { x: 1362, y: 858 },
        { x: 1248, y: 798 },
      ],
    },
  ];
  const ISO_LARGE_OFFICE_ANCHOR = {
    id: 'large-office-5',
    clock: '5',
    x: 1245,
    y: 730,
    w: 520,
    h: 285,
    desks: [
      { x: 1070, y: 720 },
      { x: 1170, y: 760 },
      { x: 1350, y: 760 },
      { x: 1450, y: 720 },
    ],
    props: [
      { type: 'plant', x: 1022, y: 620 },
      { type: 'screen', x: 1490, y: 638 },
      { type: 'lamp', x: 1110, y: 895 },
    ],
  };
  const DEFAULT_MEETING_ROOMS = [
    { id: 'meeting-room-a', label: 'meeting room A', persistent: true, clock: '12' },
    { id: 'meeting-room-b', label: 'meeting room B', persistent: true, clock: '2' },
    { id: 'meeting-room-c', label: 'meeting room C', persistent: true, clock: '5', zone: 'large-office-5' },
  ];
  const ISO_AMBIENT_ANCHORS = [
    { id: 'bookshelf', x: 620, y: 360 },
    { id: 'plant', x: 515, y: 295 },
    { id: 'lounge', x: 1015, y: 510 },
    { id: 'coffee', x: 430, y: 610 },
    { id: 'window', x: 765, y: 340 },
    { id: 'sofa', x: 1015, y: 725 },
  ];

  function simpleHash(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  // --- State ---
  let canvas, ctx;
  let agents = [];
  let meetingRooms = [];
  let bulletinEntries = [];
  let highlightEvents = [];
  let timeOfDay = 'auto';
  let animFrame = 0;
  let isActive = false;
  let rafId = null;
  let hoveredAgent = -1;
  let focusedBotSlug = '';
  let motionClock = 0;
  const motionStates = new Map();
  let isoAssets = {
    loadState: 'idle',
    manifest: null,
    backgrounds: {},
    sprites: {},
    error: null,
  };

  // --- Desk positions (computed) ---
  let deskPositions = [];

  // --- Init ---
  function init(canvasEl) {
    canvas = canvasEl;
    ctx = canvas.getContext('2d');
    canvas.width = CANVAS_W * PIXEL;
    canvas.height = CANVAS_H * PIXEL;
    ctx.imageSmoothingEnabled = true;

    canvas.addEventListener('click', handleClick);
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mouseleave', () => { hoveredAgent = -1; });

    loadIsoAssets();
  }

  // --- Pixel drawing helpers ---
  function px(x, y, w, h) {
    ctx.fillRect(x * PIXEL, y * PIXEL, (w || 1) * PIXEL, (h || 1) * PIXEL);
  }

  function setColor(c) {
    ctx.fillStyle = c;
  }

  // --- Data update ---
  function updateAgents(kmData) {
    if (!kmData) {
      // Team deleted or no data → clear all cached state
      agents = [];
      bulletinEntries = [];
      highlightEvents = [];
      deskPositions = [];
      meetingRooms = [];
      motionStates.clear();
      updateLegend();
      return;
    }
    let progressAgents = kmData.progress?.agents || [];
    const planTeam = kmData.plan?.team || [];
    const allBulletinEntries = kmData.bulletin?.entries || [];
    highlightEvents = normalizeHighlightEvents(kmData.officeEvents || kmData.office_state?.events || []);

    // Fallback: progress가 비어있으면 plan.team에서 에이전트 생성
    if (!progressAgents.length && planTeam.length) {
      progressAgents = planTeam.map(m => {
        const cleanName = (m.name || '').replace(/^@/, '');
        const recentEntry = allBulletinEntries.find(e =>
          e.agent && cleanName && e.agent.toLowerCase().includes(cleanName.toLowerCase())
        );
        const isCompleted = recentEntry && (recentEntry.status || '').toLowerCase() === 'completed';
        const isActive = recentEntry && !isCompleted;
        return {
          agent: m.name || '',
          task: recentEntry?.task || m.role || '',
          progress: isCompleted ? 100 : (isActive ? 50 : 0),
          updated: recentEntry?.time || '',
          note: recentEntry?.status || m.status || 'pending',
        };
      });
    }

    const newAgents = progressAgents.map((a, i) => {
      const meta = planTeam.find(t => t.name === a.agent) || {};
      const hash = simpleHash(a.agent || 'agent');
      const color = ICON_COLORS[hash % ICON_COLORS.length];
      const status = detectStatus(a);
      const roleLower = (meta.role || '').toLowerCase();
      const nameLower = (a.agent || '').toLowerCase();
      const modelLower = (meta.model || '').toLowerCase();
      const isLead = roleLower.includes('lead') || roleLower.includes('총괄') ||
                     nameLower.includes('lead') || nameLower.includes('main') ||
                     modelLower.includes('opus');

      // Detect roleType for character accessories
      // Check both roleLower (subagent_type) AND nameLower (actual role name)
      // DA must be detected BEFORE isLead (DA on opus gets isLead=true)
      const combined = roleLower + ' ' + nameLower;
      let roleType = 'worker';
      if (combined.includes('devil') || combined.includes('advocate')) roleType = 'da';
      else if (isLead) roleType = 'lead';
      else if (combined.includes('analyst') || combined.includes('분석')) roleType = 'analyst';
      else if (combined.includes('research') || combined.includes('explore')) roleType = 'researcher';
      else if (combined.includes('writer') || combined.includes('content')) roleType = 'writer';
      else if (combined.includes('coder') || combined.includes('developer')) roleType = 'coder';
      else if (combined.includes('review') || combined.includes('qa')) roleType = 'reviewer';

      return {
        name: a.agent || `Agent ${i}`,
        task: a.task || '',
        progress: parseInt(a.progress) || 0,
        status,
        color,
        role: meta.role || '',
        model: meta.model || '',
        isLead,
        roleType,
        botSlug: detectBotSlug(a.agent || '', i),
        officeState: normalizeOfficeState(a.officeState || a.office_state || a.state),
        officeZone: normalizeOfficeZone(a.officeZone || a.zone),
        meetingRoom: normalizeMeetingRoom(a.meetingRoom || a.meeting_room),
        idx: i,
      };
    });

    agents = newAgents;
    meetingRooms = collectMeetingRooms(kmData.officeRooms || kmData.activeMeetingRooms || [], agents);
    updateRoomAudit();
    pruneMotionStates(newAgents);

    // Capture bulletin entries for work log display
    bulletinEntries = allBulletinEntries.slice(0, 8).map(e => ({
      agent: e.agent || '',
      text: e.findings || e.task || '',
      time: e.time || '',
    }));

    computeDeskPositions();
    updateLegend();
  }

  function detectStatus(a) {
    const p = parseInt(a.progress) || 0;
    const note = (a.note || '').toLowerCase();
    if (p >= 100 || note.includes('complete') || note.includes('done')) return 'completed';
    // 80-99%: wrapping up (results sent, shutdown pending, etc.)
    if (p >= 80) return 'wrapping-up';
    if (p > 0 || note.includes('progress') || note.includes('working') || note.includes('idle') || note.includes('active')) return 'active';
    return 'idle';
  }

  function normalizeOfficeState(state) {
    const normalized = String(state || '').toLowerCase();
    return SPRITE_ATLAS_STATES.includes(normalized) ? normalized : '';
  }

  function normalizeOfficeZone(zone) {
    const normalized = String(zone || '').toLowerCase();
    return normalized === 'meet' || normalized === 'talk' || normalized === 'desk' ? normalized : 'desk';
  }

  function normalizeMeetingRoom(room) {
    if (!room) return null;
    if (typeof room === 'string') return { id: room, label: pureSlugLabel(room) };
    const id = String(room.id || room.thread_id || room.label || '').trim();
    if (!id) return null;
    return {
      id,
      thread_id: String(room.thread_id || room.id || id),
      label: pureSlugLabel(room.label || `meeting-${id.slice(-6)}`),
      manifest_file: room.manifest_file || '',
    };
  }

  function pureSlugLabel(value) {
    const raw = String(value || 'meeting').replace(/^@/, '').toLowerCase();
    return raw
      .replace(/[^a-z0-9가-힣_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'meeting';
  }

  function collectMeetingRooms(sourceRooms, sourceAgents) {
    const byId = new Map();
    DEFAULT_MEETING_ROOMS.map(normalizeMeetingRoom).filter(Boolean).forEach(room => {
      byId.set(room.id, { ...room, persistent: true, active: false });
    });
    (sourceRooms || []).map(normalizeMeetingRoom).filter(Boolean).forEach(room => {
      room.active = true;
      byId.set(room.id, room);
    });
    (sourceAgents || []).forEach(agent => {
      if (agent.officeZone !== 'meet') return;
      const room = normalizeMeetingRoom(agent.meetingRoom || `meeting-${agent.botSlug}`);
      if (room) byId.set(room.id, { ...room, active: true });
    });
    return ensureMeetingRooms(Array.from(byId.values()));
  }

  function ensureMeetingRooms(rooms) {
    return rooms.slice(0, ISO_MEETING_ROOM_ANCHORS.length).map(room => ({
      ...room,
      active: Boolean(room.active),
    }));
  }

  function updateRoomAudit() {
    window.__isoOfficeRoomAudit = {
      largeOffice: ISO_LARGE_OFFICE_ANCHOR,
      rooms: meetingRooms.map((room, index) => {
        const anchor = ISO_MEETING_ROOM_ANCHORS[index % ISO_MEETING_ROOM_ANCHORS.length];
        return {
          id: room.id,
          label: room.label,
          active: Boolean(room.active),
          clock: anchor.clock,
          x: anchor.x,
          y: anchor.y,
          width: anchor.w,
          height: anchor.h,
          zone: room.zone || '',
        };
      }),
    };
  }

  function detectBotSlug(name, index) {
    const normalized = String(name || '').replace(/^@/, '').toLowerCase();
    if (normalized.includes('karpathy') || normalized.includes('카파시')) return 'karpathy';
    if (normalized.includes('konan') || normalized.includes('코난')) return 'konan';
    if (normalized.includes('strange') || normalized.includes('스트레인지')) return 'strange';
    if (normalized.includes('gjk') || normalized.includes('글재경') || normalized.includes('재경')) return 'gjk';
    if (normalized.includes('ak-tofu') || normalized.includes('aktofu') || normalized.includes('tofu')) return 'aktofu';
    if (normalized.includes('sonseokhee') || normalized.includes('손석희')) return 'sonseokhee';
    if (normalized.includes('hassabis') || normalized.includes('허사비스') || normalized === 'hs') return 'hassabis';
    return `demo-${index % Object.keys(ISO_DEMO_ANCHORS).length}`;
  }

  function loadIsoAssets() {
    if (isoAssets.loadState !== 'idle') return;
    if (typeof fetch !== 'function' || typeof Image === 'undefined') {
      isoAssets.loadState = 'error';
      isoAssets.error = new Error('Isometric office loader requires browser fetch and Image');
      return;
    }

    isoAssets.loadState = 'loading';
    fetch(ISO_OFFICE_MANIFEST_URL, { cache: 'force-cache' })
      .then(response => {
        if (!response.ok) throw new Error(`Isometric office manifest HTTP ${response.status}`);
        return response.json();
      })
      .then(manifest => {
        const backgroundEntries = Object.entries(manifest.backgrounds || {});
        const spriteEntries = Object.entries(manifest.characters || {});
        const loads = [
          ...backgroundEntries.map(([theme, assetPath]) => (
            loadImage(resolveIsoAssetUrl(assetPath)).then(image => ({ type: 'background', key: theme, image }))
          )),
          ...spriteEntries.map(([slug, assetPath]) => (
            loadImage(resolveIsoAssetUrl(assetPath)).then(image => ({ type: 'sprite', key: slug, image }))
          )),
        ];
        return Promise.all(loads).then(images => ({ manifest, images }));
      })
      .then(({ manifest, images }) => {
        const backgrounds = {};
        const sprites = {};
        images.forEach(item => {
          if (item.type === 'background') backgrounds[item.key] = item.image;
          if (item.type === 'sprite') sprites[item.key] = item.image;
        });
        isoAssets = { loadState: 'ready', manifest, backgrounds, sprites, error: null };
      })
      .catch(error => {
        isoAssets = { loadState: 'error', manifest: null, backgrounds: {}, sprites: {}, error };
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[PixelOffice] isometric asset load failed:', error.message);
        }
      });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Image failed to load: ${src}`));
      image.src = src;
    });
  }

  function resolveIsoAssetUrl(assetPath) {
    return new URL(assetPath, window.location.origin + ISO_OFFICE_MANIFEST_URL).pathname;
  }

  function getAgentSpriteState(agent) {
    if (agent.officeZone === 'meet' && (agent.officeState === 'talk' || agent.officeState === 'work')) {
      return 'talk';
    }
    if (agent.officeState) return agent.officeState;
    if (agent.status === 'active') return 'work';
    if (agent.status === 'wrapping-up') return 'talk';
    if (agent.status === 'completed') return 'idle';
    return 'idle';
  }

  // --- Team zone data for multi-team rendering ---
  let teamZones = []; // { name, startX, endX, y, agents[] }

  // --- Desk layout computation (scaled, with team zone support) ---
  function computeDeskPositions() {
    deskPositions = [];
    teamZones = [];
    const roomSeatCounts = {};
    agents.forEach((agent, i) => {
      if (agent.officeZone === 'meet') {
        const room = normalizeMeetingRoom(agent.meetingRoom) ||
          meetingRooms[0] ||
          normalizeMeetingRoom(`meeting-${agent.botSlug}`);
        const roomIdx = Math.max(0, meetingRooms.findIndex(item => item.id === room.id));
        const anchor = ISO_MEETING_ROOM_ANCHORS[roomIdx % ISO_MEETING_ROOM_ANCHORS.length];
        const seatIdx = roomSeatCounts[room.id] || 0;
        roomSeatCounts[room.id] = seatIdx + 1;
        deskPositions[i] = { ...anchor.seats[seatIdx % anchor.seats.length] };
        return;
      }
      const anchor = ISO_DESK_ANCHORS[agent.botSlug] ||
        ISO_DEMO_ANCHORS[agent.botSlug] ||
        ISO_DEMO_ANCHORS[`demo-${i % Object.keys(ISO_DEMO_ANCHORS).length}`];
      deskPositions[i] = { ...anchor };
    });
  }

  // --- Legend ---
  function updateLegend() {
    const el = document.getElementById('pixel-office-legend');
    if (!el) return;
    el.innerHTML = agents.map(a => {
      const dot = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${a.color};margin-right:4px"></span>`;
      return `<span>${dot}${escHtml(a.name)}</span>`;
    }).join('');
  }

  function escHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // --- Main render loop ---
  function render() {
    if (!isActive) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    motionClock = performance.now() / 1000;

    drawIsoBackground();
    drawLargeOfficeArea();
    drawMeetingRoomOverlays();
    drawDeskGlows();
    drawIsoAgents();
    drawMeetingRoomLabels();
    drawHighlightEffects();
    drawTitle();

    if (agents.length === 0) drawEmptyState();

    animFrame++;
    rafId = requestAnimationFrame(render);
  }

  function getIsoThemeForKstHour(hour) {
    return hour >= 6 && hour < 18 ? 'warm' : 'dark';
  }

  function getKstHour(now) {
    const hourText = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      hour: '2-digit',
      hour12: false,
    }).format(now || new Date());
    return Number(hourText) % 24;
  }

  function getActiveIsoTheme() {
    if (timeOfDay === 'auto') return getIsoThemeForKstHour(getKstHour());
    if (timeOfDay === 'morning' || timeOfDay === 'afternoon') return 'warm';
    if (timeOfDay === 'evening' || timeOfDay === 'night') return 'dark';
    return ISO_BACKGROUND_THEMES[timeOfDay] ? timeOfDay : 'warm';
  }

  function drawIsoBackground() {
    const theme = getActiveIsoTheme();
    const background = isoAssets.backgrounds[theme];
    if (isoAssets.loadState === 'ready' && background) {
      ctx.drawImage(background, 0, 0, canvas.width, canvas.height);
      return;
    }

    ctx.fillStyle = theme === 'dark' ? '#141820' : '#2d261f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `600 26px ${PX_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('Agent Office', canvas.width / 2, canvas.height / 2);
    ctx.restore();
  }

  function drawIsoAgents() {
    updateAmbientWalks();
    agents
      .map((agent, i) => ({ agent, pos: deskPositions[i] }))
      .filter(item => item.pos)
      .map(item => ({ ...item, motion: resolveAgentMotion(item.agent, item.pos) }))
      .sort((a, b) => a.motion.pos.y - b.motion.pos.y)
      .forEach(({ agent, pos }) => {
        const motion = resolveAgentMotion(agent, pos);
        drawIsoCharacter(motion.pos, agent, motion);
      });
  }

  function drawMeetingRoomOverlays() {
    if (!meetingRooms.length) return;

    meetingRooms.forEach((room, index) => {
      const anchor = ISO_MEETING_ROOM_ANCHORS[index % ISO_MEETING_ROOM_ANCHORS.length];
      const left = anchor.x - anchor.w / 2;
      const top = anchor.y - anchor.h / 2;

      ctx.save();
      ctx.fillStyle = room.active ? 'rgba(14, 165, 233, 0.18)' : 'rgba(148, 163, 184, 0.10)';
      roundRect(left, top, anchor.w, anchor.h, 22);
      ctx.fill();
      ctx.strokeStyle = room.active ? 'rgba(186, 230, 253, 0.78)' : 'rgba(203, 213, 225, 0.34)';
      ctx.lineWidth = room.active ? 3 : 2;
      ctx.stroke();

      ctx.fillStyle = room.active ? 'rgba(15, 23, 42, 0.60)' : 'rgba(15, 23, 42, 0.42)';
      roundRect(anchor.x - 92, anchor.y - 28, 184, 56, 16);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    });
  }

  function drawLargeOfficeArea() {
    const office = ISO_LARGE_OFFICE_ANCHOR;
    const left = office.x - office.w / 2;
    const top = office.y - office.h / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(20, 83, 45, 0.14)';
    roundRect(left, top, office.w, office.h, 28);
    ctx.fill();
    ctx.strokeStyle = 'rgba(134, 239, 172, 0.42)';
    ctx.lineWidth = 2;
    ctx.stroke();

    office.desks.forEach((desk, index) => {
      ctx.fillStyle = index % 2 ? 'rgba(71, 85, 105, 0.70)' : 'rgba(51, 65, 85, 0.74)';
      roundRect(desk.x - 38, desk.y - 18, 76, 36, 9);
      ctx.fill();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.20)';
      ctx.stroke();
      ctx.fillStyle = 'rgba(125, 249, 255, 0.22)';
      roundRect(desk.x - 16, desk.y - 32, 32, 18, 5);
      ctx.fill();
    });

    office.props.forEach(prop => {
      if (prop.type === 'plant') {
        ctx.fillStyle = 'rgba(74, 222, 128, 0.58)';
        ctx.beginPath();
        ctx.ellipse(prop.x, prop.y, 18, 28, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(21, 128, 61, 0.55)';
        roundRect(prop.x - 14, prop.y + 18, 28, 22, 6);
        ctx.fill();
      } else if (prop.type === 'screen') {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.80)';
        roundRect(prop.x - 42, prop.y - 28, 84, 56, 10);
        ctx.fill();
        ctx.strokeStyle = 'rgba(125, 249, 255, 0.45)';
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.58)';
        ctx.beginPath();
        ctx.ellipse(prop.x, prop.y, 16, 16, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    ctx.fillStyle = 'rgba(226, 232, 240, 0.82)';
    ctx.font = `700 20px ${PX_FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('large office · 5', left + 22, top + 34);
    ctx.restore();
  }

  function drawMeetingRoomLabels() {
    if (!meetingRooms.length) return;

    meetingRooms.forEach((room, index) => {
      const anchor = ISO_MEETING_ROOM_ANCHORS[index % ISO_MEETING_ROOM_ANCHORS.length];
      const left = anchor.x - anchor.w / 2;
      const top = anchor.y - anchor.h / 2;
      const label = String(room.label || room.id || 'meeting');
      const displayLabel = label.length > 24 ? `${label.slice(0, 21)}...` : label;

      ctx.save();
      ctx.font = `700 22px ${PX_FONT}`;
      const metrics = ctx.measureText(displayLabel);
      const labelW = Math.min(anchor.w - 32, metrics.width + 34);
      const labelH = 36;
      const labelX = left + 18;
      const labelY = Math.max(18, top - 18);
      ctx.fillStyle = room.active ? 'rgba(15, 23, 42, 0.92)' : 'rgba(15, 23, 42, 0.74)';
      roundRect(labelX, labelY, labelW, labelH, 11);
      ctx.fill();
      ctx.strokeStyle = room.active ? 'rgba(186, 230, 253, 0.78)' : 'rgba(203, 213, 225, 0.36)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(248, 250, 252, 0.98)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel, labelX + 16, labelY + labelH / 2);
      ctx.restore();
    });
  }

  function drawHighlightEffects() {
    if (!highlightEvents.length) return;
    const now = Date.now();
    highlightEvents.slice(0, 20).forEach(event => {
      const age = now - event.time;
      if (age > 10 * 60 * 1000) return;
      if (event.type === 'meeting_start' || event.type === 'meeting_end') {
        drawRoomHighlight(event, age);
        return;
      }
      drawAgentEventBadge(event, age);
    });
  }

  function drawRoomHighlight(event, age) {
    if (!meetingRooms.length) return;
    const index = meetingRooms.findIndex(room => (
      String(event.ref || '').includes(String(room.id)) ||
      String(event.ref || '').includes(String(room.thread_id || '')) ||
      String(event.label || '').includes(String(room.label || ''))
    ));
    const anchor = ISO_MEETING_ROOM_ANCHORS[(index >= 0 ? index : 0) % ISO_MEETING_ROOM_ANCHORS.length];
    const pulse = (Math.sin(motionClock * 4.2) + 1) / 2;
    const alpha = event.type === 'meeting_end' ? 0.16 : 0.18 + pulse * 0.18;

    ctx.save();
    ctx.fillStyle = `rgba(125, 249, 255, ${alpha})`;
    ctx.shadowColor = 'rgba(125, 249, 255, 0.65)';
    ctx.shadowBlur = 22 + pulse * 18;
    roundRect(anchor.x - anchor.w / 2 - 8, anchor.y - anchor.h / 2 - 8, anchor.w + 16, anchor.h + 16, 26);
    ctx.fill();
    ctx.strokeStyle = event.type === 'meeting_end' ? 'rgba(74, 222, 128, 0.72)' : 'rgba(125, 249, 255, 0.9)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  }

  function drawAgentEventBadge(event, age) {
    if (!event.bot) return;
    const targetSlug = detectBotSlug(event.bot || '', 0);
    const index = agents.findIndex(agent => agent.botSlug === targetSlug || agentKey(agent) === event.bot);
    if (index < 0) return;
    const agent = agents[index];
    const motion = motionStates.get(agentKey(agent));
    const pos = motion?.lastPos || deskPositions[index];
    if (!pos) return;

    const pulse = (Math.sin(motionClock * 5.4) + 1) / 2;
    const icon = highlightIcon(event.type);
    const tone = highlightTone(event.type);
    const y = pos.y - 212 - pulse * 8;
    ctx.save();
    ctx.font = `900 28px ${PX_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = tone.fill;
    ctx.shadowColor = tone.shadow;
    ctx.shadowBlur = 14 + pulse * 10;
    ctx.beginPath();
    ctx.arc(pos.x + 54, y, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = tone.stroke;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#06100c';
    ctx.fillText(icon, pos.x + 54, y + 1);
    ctx.restore();
  }

  function highlightIcon(type) {
    if (type === 'needs_input') return '🔒';
    if (type === 'stall') return '!';
    if (type === 'recovery') return '↻';
    if (type === 'large_commit') return '▦';
    return '✓';
  }

  function highlightTone(type) {
    if (type === 'needs_input' || type === 'stall') {
      return { fill: 'rgba(251, 191, 36, 0.94)', stroke: 'rgba(255, 255, 255, 0.78)', shadow: 'rgba(251, 191, 36, 0.7)' };
    }
    if (type === 'large_commit') {
      return { fill: 'rgba(125, 249, 255, 0.94)', stroke: 'rgba(255, 255, 255, 0.72)', shadow: 'rgba(125, 249, 255, 0.62)' };
    }
    return { fill: 'rgba(74, 222, 128, 0.94)', stroke: 'rgba(255, 255, 255, 0.72)', shadow: 'rgba(74, 222, 128, 0.62)' };
  }

  function drawIsoCharacter(pos, agent, motion = null) {
    const state = motion?.spriteState || getAgentSpriteState(agent);
    const sprite = isoAssets.sprites[`char-${agent.botSlug}-${state}-01`] ||
      isoAssets.sprites[`char-${agent.botSlug}-idle-01`];
    const size = agent.botSlug === 'aktofu' ? 230 : 220;
    const bob = motion?.bob ?? (state === 'walk' ? Math.sin(animFrame * 0.16) * 4 : 0);
    const x = pos.x - size / 2;
    const y = pos.y - size * 0.82 + bob;
    const flip = motion?.flip || 1;

    ctx.save();
    if (agent.botSlug === focusedBotSlug) {
      drawFocusRing(pos, agent);
    }
    if (flip < 0) {
      ctx.translate(pos.x, 0);
      ctx.scale(-1, 1);
      ctx.translate(-pos.x, 0);
    }
    if (sprite) {
      ctx.drawImage(sprite, x, y, size, size);
    } else {
      ctx.fillStyle = agent.color || '#22d3ee';
      ctx.beginPath();
      ctx.arc(pos.x, pos.y - 80, 34, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    drawAgentLabel(agent, pos.x, y - 8);
  }

  function drawDeskGlows() {
    agents.forEach((agent, index) => {
      const pos = deskPositions[index];
      if (!pos || getAgentSpriteState(agent) !== 'work' || agent.officeZone === 'meet') return;
      const pulse = (Math.sin(motionClock * 3.2 + agentSeed(agent) * 0.01) + 1) / 2;
      ctx.save();
      ctx.fillStyle = `rgba(34, 211, 238, ${0.10 + pulse * 0.18})`;
      ctx.shadowColor = 'rgba(34, 211, 238, 0.48)';
      ctx.shadowBlur = 18 + pulse * 18;
      ctx.beginPath();
      ctx.ellipse(pos.x - 18, pos.y - 92, 70, 22, -0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  function updateAmbientWalks() {
    let walkingCount = Array.from(motionStates.values()).filter(state => state.walkPlan).length;
    agents.forEach((agent, index) => {
      const motion = ensureMotionState(agent, index);
      const base = deskPositions[index];
      if (!base) return;
      const state = getAgentSpriteState(agent);
      const ambientEligible = agent.officeZone !== 'meet' && state === 'idle';
      if (!ambientEligible) {
        motion.walkPlan = null;
        return;
      }
      if (motion.walkPlan && motionClock >= motion.walkPlan.endAt) {
        motion.walkPlan = null;
        motion.nextWalkAt = motionClock + ambientDelay(agent, 60, 180);
        return;
      }
      if (!motion.walkPlan && walkingCount < 2 && motionClock >= motion.nextWalkAt) {
        const target = ISO_AMBIENT_ANCHORS[(agentSeed(agent) + Math.floor(motionClock / 11)) % ISO_AMBIENT_ANCHORS.length];
        const travel = 5 + (agentSeed(agent) % 4);
        const dwell = 3 + (agentSeed(agent) % 6);
        motion.walkPlan = {
          from: { ...base },
          target,
          startAt: motionClock,
          arriveAt: motionClock + travel,
          leaveAt: motionClock + travel + dwell,
          endAt: motionClock + travel * 2 + dwell,
        };
        walkingCount += 1;
      }
    });
  }

  function resolveAgentMotion(agent, basePos) {
    const motion = ensureMotionState(agent, agent.idx || 0);
    const state = getAgentSpriteState(agent);
    let pos = { ...basePos };
    let spriteState = state;

    updateZoneTransition(agent, motion, basePos);
    if (motion.transitionPlan) {
      const plan = motion.transitionPlan;
      const t = (motionClock - plan.startAt) / Math.max(0.1, plan.endAt - plan.startAt);
      if (t >= 1) {
        motion.transitionPlan = null;
      } else {
        pos = waypointPosition(plan.from, plan.to, easeInOut(t), motion.phase);
        spriteState = 'walk';
      }
    }

    if (!motion.transitionPlan && agent.officeZone === 'meet') {
      spriteState = 'walk';
      if (state === 'talk' || state === 'work' || state === 'idle') spriteState = 'talk';
    } else if (!motion.transitionPlan && motion.walkPlan && state === 'idle') {
      pos = ambientPosition(motion.walkPlan, basePos);
      spriteState = 'walk';
    }

    const phase = motionClock * (state === 'work' ? 4.8 : 2.1) + motion.phase;
    const idleBob = Math.sin(phase) * (state === 'work' ? 3.2 : 2.0);
    const walkBob = Math.sin(motionClock * 8.2 + motion.phase) * 4.6;
    const bob = spriteState === 'walk' ? walkBob : idleBob;

    if (motionClock >= motion.nextFlipAt && state === 'idle') {
      motion.flip *= -1;
      motion.nextFlipAt = motionClock + ambientDelay(agent, 30, 60);
    }

    motion.lastPos = { ...pos };
    return { pos, spriteState, bob, flip: motion.flip };
  }

  function updateZoneTransition(agent, motion, basePos) {
    const zone = agent.officeZone || 'desk';
    if (!motion.lastZone) {
      motion.lastZone = zone;
      if (zone === 'meet') {
        const from = ISO_DESK_ANCHORS[agent.botSlug] || basePos;
        motion.transitionPlan = { from, to: { ...basePos }, startAt: motionClock, endAt: motionClock + 9 };
      }
      return;
    }
    if (motion.lastZone === zone) return;
    const from = motion.lastPos || ISO_DESK_ANCHORS[agent.botSlug] || basePos;
    motion.lastZone = zone;
    motion.transitionPlan = { from: { ...from }, to: { ...basePos }, startAt: motionClock, endAt: motionClock + 9 };
  }

  function ambientPosition(plan, fallback) {
    if (!plan) return fallback;
    if (motionClock <= plan.arriveAt) {
      const t = easeInOut((motionClock - plan.startAt) / Math.max(0.1, plan.arriveAt - plan.startAt));
      return waypointPosition(plan.from, plan.target, t, 0);
    }
    if (motionClock <= plan.leaveAt) {
      const linger = Math.sin((motionClock - plan.arriveAt) * 1.2) * 3;
      return { x: plan.target.x, y: plan.target.y + linger };
    }
    const t = easeInOut((motionClock - plan.leaveAt) / Math.max(0.1, plan.endAt - plan.leaveAt));
    return waypointPosition(plan.target, plan.from, t, 0);
  }

  function waypointPosition(from, to, t, phase) {
    const clamped = Math.max(0, Math.min(1, t));
    const lift = Math.sin(clamped * Math.PI) * 34;
    const sideStep = Math.sin(clamped * Math.PI * 2 + phase) * 18;
    return {
      x: from.x + (to.x - from.x) * clamped + sideStep,
      y: from.y + (to.y - from.y) * clamped - lift,
    };
  }

  function ensureMotionState(agent, index) {
    const key = agentKey(agent);
    if (!motionStates.has(key)) {
      const seed = agentSeed(agent) + index * 97;
      motionStates.set(key, {
        phase: seed % 628,
        flip: seed % 2 ? -1 : 1,
        nextFlipAt: motionClock + 30 + (seed % 31),
        nextWalkAt: motionClock + 8 + (seed % 28),
        walkPlan: null,
        transitionPlan: null,
        lastZone: '',
        lastPos: null,
      });
    }
    return motionStates.get(key);
  }

  function pruneMotionStates(sourceAgents) {
    const keys = new Set(sourceAgents.map(agentKey));
    Array.from(motionStates.keys()).forEach(key => {
      if (!keys.has(key)) motionStates.delete(key);
    });
  }

  function agentKey(agent) {
    return String(agent.name || agent.botSlug || agent.idx || 'agent');
  }

  function agentSeed(agent) {
    return simpleHash(agentKey(agent));
  }

  function ambientDelay(agent, min, max) {
    const spread = Math.max(1, max - min);
    return min + (agentSeed(agent) % spread);
  }

  function easeInOut(value) {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
  }

  function drawFocusRing(pos, agent) {
    ctx.save();
    ctx.fillStyle = 'rgba(34, 211, 238, 0.16)';
    ctx.strokeStyle = 'rgba(125, 249, 255, 0.92)';
    ctx.lineWidth = 5;
    ctx.shadowColor = 'rgba(34, 211, 238, 0.55)';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.ellipse(pos.x, pos.y + 8, agent.botSlug === 'aktofu' ? 88 : 78, 32, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawAgentLabel(agent, x, y) {
    const label = getPureAgentLabel(agent);
    ctx.save();
    ctx.font = `700 22px ${PX_FONT}`;
    const metrics = ctx.measureText(label);
    const padX = 12;
    const padY = 7;
    const w = metrics.width + padX * 2;
    const h = 34;
    const left = x - w / 2;
    const top = y - h;
    ctx.fillStyle = 'rgba(10, 15, 26, 0.72)';
    roundRect(left, top, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, top + h / 2 + padY * 0.1);
    ctx.restore();
  }

  function getPureAgentLabel(agent) {
    const rawName = String(agent.name || '').trim();
    const source = rawName.replace(/^@/, '').toLowerCase();
    const knownSlug = ISO_BOT_SLUGS.find(slug => source.includes(slug));
    if (knownSlug) return knownSlug;
    const fallback = rawName || String(agent.botSlug || 'agent');
    return fallback.replace(/[^a-zA-Z0-9가-힣@_.-]/g, '').slice(0, 28) || 'agent';
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // --- Office background ---
  function drawOffice() {
    // Wall with panel pattern
    for (let x = 0; x < CANVAS_W; x++) {
      const panelIdx = Math.floor(x / 40);
      const isLight = panelIdx % 2 === 0;
      setColor(isLight ? PALETTE.wall : PALETTE.wallDark);
      px(x, 0, 1, 70);
    }
    // Wall molding (2px wood trim)
    setColor(PALETTE.moldingDk);
    px(0, 70, CANVAS_W, 2);
    setColor(PALETTE.wall);
    px(0, 70, CANVAS_W, 1);

    // Floor with herringbone pattern
    for (let y = 72; y < CANVAS_H; y++) {
      for (let x = 0; x < CANVAS_W; x++) {
        const blockX = Math.floor(x / 6);
        const blockY = Math.floor((y - 72) / 3);
        const isDiag = (blockX + blockY) % 3;
        if (isDiag === 0) setColor(PALETTE.herringbone1);
        else if (isDiag === 1) setColor(PALETTE.herringbone2);
        else setColor(PALETTE.herringbone3);
        px(x, y, 1, 1);
      }
    }

    // Carpet (center) with diamond pattern
    const carpetX = 110, carpetW = 160, carpetY = 95, carpetH = 100;
    for (let y = carpetY; y < carpetY + carpetH && y < CANVAS_H; y++) {
      setColor(y % 3 === 0 ? PALETTE.carpetLt : PALETTE.carpet);
      px(carpetX, y, carpetW, 1);
    }
    // Diamond pattern on carpet
    for (let dy = 0; dy < carpetH; dy += 10) {
      for (let dx = 0; dx < carpetW; dx += 10) {
        const cx = carpetX + dx + 5;
        const cy = carpetY + dy + 5;
        if (cy < carpetY + carpetH && cx < carpetX + carpetW) {
          setColor('rgba(255,255,255,0.04)');
          px(cx, cy, 1, 1);
          px(cx - 1, cy + 1, 1, 1);
          px(cx + 1, cy + 1, 1, 1);
          px(cx, cy + 2, 1, 1);
        }
      }
    }
    // Carpet border
    setColor('#2d4373');
    px(carpetX, carpetY, carpetW, 1);
    px(carpetX, carpetY + carpetH - 1, carpetW, 1);
    px(carpetX, carpetY, 1, carpetH);
    px(carpetX + carpetW - 1, carpetY, 1, carpetH);
    // Inner carpet border (decorative)
    setColor('#3d5393');
    px(carpetX + 2, carpetY + 2, carpetW - 4, 1);
    px(carpetX + 2, carpetY + carpetH - 3, carpetW - 4, 1);
    px(carpetX + 2, carpetY + 2, 1, carpetH - 4);
    px(carpetX + carpetW - 3, carpetY + 2, 1, carpetH - 4);
  }

  // --- Decorations ---
  function drawDecorations() {
    // === WALL LAYOUT (X: 0→380, Y: 0→~65) ===
    // [Whiteboard 8-118] [Clock 120] [Window 132-152] ... [WorkLog 175-315] [Frames 320-355] [Door 362]

    // Whiteboard (team goal) — large, left wall
    drawWhiteboard(8, 8);

    // Clock (small, between whiteboard and window)
    drawClock(120, 12);

    // Window (compact, left-center wall)
    drawWindow(132, 14);

    // Large work log monitor (center-right wall, narrower to avoid door)
    drawWorkLogMonitor(175, 4);

    // Picture frames (between work log and door)
    drawPictureFrame(322, 12);
    drawPictureFrame(342, 20);

    // Bookshelves on left wall (below whiteboard)
    drawBookshelf(8, 70);
    drawBookshelf(22, 70);

    // Door (far right wall — clear of work log)
    drawDoor(CANVAS_W - 18, 36);

    // Fluorescent lights (ceiling)
    drawFluorescentLight(80, 0);
    drawFluorescentLight(220, 0);

    // Plants (upgraded)
    drawPlant(5, 200);
    drawPlant(370, 200);
    drawPlant(5, 165);
    drawPlant(370, 165);

    // Water cooler + Coffee machine
    drawCooler(55, 185);
    drawCoffeeMachine(65, 185);
  }

  function drawBookshelf(x, y) {
    // Frame
    setColor(PALETTE.bookshelf);
    px(x, y, 10, 14);
    setColor(PALETTE.bookshelfDk);
    px(x, y, 10, 1);
    px(x, y + 5, 10, 1);
    px(x, y + 10, 10, 1);
    // Books row 1
    const colors1 = [PALETTE.bookRed, PALETTE.bookBlue, PALETTE.bookGreen, PALETTE.bookYellow, PALETTE.bookPurple];
    for (let i = 0; i < 5; i++) {
      setColor(colors1[i]);
      px(x + 1 + i * 2, y + 1, 1, 4);
    }
    // Books row 2
    const colors2 = [PALETTE.bookPurple, PALETTE.bookRed, PALETTE.bookBlue, PALETTE.bookGreen, PALETTE.bookYellow];
    for (let i = 0; i < 5; i++) {
      setColor(colors2[i]);
      px(x + 1 + i * 2, y + 6, 1, 4);
    }
    // Books row 3
    const colors3 = [PALETTE.bookYellow, PALETTE.bookPurple, PALETTE.bookRed, PALETTE.bookBlue, PALETTE.bookGreen];
    for (let i = 0; i < 5; i++) {
      setColor(colors3[i]);
      px(x + 1 + i * 2, y + 11, 1, 2);
    }
  }

  function drawWhiteboard(x, y) {
    const w = 108;
    const h = 58;
    // Border
    setColor(PALETTE.whiteboardBd);
    px(x, y, w, h);
    // White surface
    setColor(PALETTE.whiteboard);
    px(x + 1, y + 1, w - 2, h - 2);

    ctx.save();
    // Title — large and bold
    ctx.font = `bold ${PIXEL * 4.5}px ${PX_FONT}`;
    ctx.fillStyle = '#1a1a2e';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('TEAM GOAL', (x + 4) * PIXEL, (y + 2) * PIXEL);

    // Divider line (thicker)
    setColor('#bbb');
    px(x + 3, y + 12, w - 6, 1);

    // Agent summary — bigger
    ctx.font = `bold ${PIXEL * 3.2}px ${PX_FONT}`;
    ctx.fillStyle = '#444';
    const goalText = agents.length > 0 ? `${agents.length} agents assigned` : 'Waiting for team...';
    ctx.fillText(goalText, (x + 4) * PIXEL, (y + 15) * PIXEL);

    // Status counts — bigger and bolder (wrapping-up counts as active)
    const activeN = agents.filter(a => a.status === 'active' || a.status === 'wrapping-up').length;
    const doneN = agents.filter(a => a.status === 'completed').length;
    const idleN = agents.filter(a => a.status === 'idle').length;
    ctx.font = `bold ${PIXEL * 3}px ${PX_FONT}`;
    ctx.fillStyle = PALETTE.monitorOn;
    ctx.fillText(`Active: ${activeN}`, (x + 4) * PIXEL, (y + 23) * PIXEL);
    ctx.fillStyle = '#34d399';
    ctx.fillText(`Done: ${doneN}`, (x + 38) * PIXEL, (y + 23) * PIXEL);
    ctx.fillStyle = '#64748b';
    ctx.fillText(`Idle: ${idleN}`, (x + 65) * PIXEL, (y + 23) * PIXEL);

    // Per-agent status list (up to 6) — bigger
    ctx.font = `bold ${PIXEL * 2.5}px ${PX_FONT}`;
    agents.slice(0, 6).forEach((a, i) => {
      const row = Math.floor(i / 2);
      const col = i % 2;
      const ax = (x + 4 + col * 50) * PIXEL;
      const ay = (y + 31 + row * 7) * PIXEL;
      const statusDot = a.status === 'active' ? '\u25CF' : a.status === 'completed' ? '\u2713' : '\u25CB';
      ctx.fillStyle = a.color || '#94a3b8';
      ctx.fillText(`${statusDot} ${truncStr(a.name, 10)}`, ax, ay);
    });

    ctx.restore();
  }

  // --- Large Work Log Monitor (center-right wall) ---
  function drawWorkLogMonitor(x, y) {
    const w = 140;
    const h = 60;

    // Monitor frame (dark)
    setColor('#1a1a2e');
    px(x, y, w, h);
    // Screen bezel
    setColor('#111');
    px(x, y, w, 1);
    px(x, y + h - 1, w, 1);
    px(x, y, 1, h);
    px(x + w - 1, y, 1, h);
    // Screen background (dark blue-grey)
    setColor('#0f172a');
    px(x + 1, y + 1, w - 2, h - 2);

    // Header bar
    setColor('#1e293b');
    px(x + 1, y + 1, w - 2, 6);
    // Header text
    ctx.save();
    ctx.font = `bold ${PIXEL * 3}px ${PX_FONT}`;
    ctx.fillStyle = PALETTE.monitorOn;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('WORK LOG', (x + 4) * PIXEL, (y + 2) * PIXEL);
    // Live dot (animated)
    const liveDot = Math.floor(animFrame / 30) % 2;
    if (liveDot) {
      setColor('#22d3ee');
      px(x + w - 8, y + 3, 4, 2);
    }

    // Entry count badge
    ctx.font = `${PIXEL * 2}px ${PX_FONT}`;
    ctx.fillStyle = '#475569';
    ctx.fillText(`${bulletinEntries.length} entries`, (x + w - 40) * PIXEL, (y + 2) * PIXEL);

    // Monitor stand
    setColor('#333');
    px(x + Math.floor(w / 2) - 6, y + h, 12, 2);
    px(x + Math.floor(w / 2) - 8, y + h + 2, 16, 1);

    // Work log entries
    ctx.font = `${PIXEL * 2.5}px ${PX_FONT}`;
    const maxEntries = 8;
    const entryH = 6.5;

    if (bulletinEntries.length === 0) {
      ctx.fillStyle = '#475569';
      ctx.font = `${PIXEL * 2.8}px ${PX_FONT}`;
      ctx.fillText('Waiting for activity...', (x + 4) * PIXEL, (y + 12) * PIXEL);
    } else {
      bulletinEntries.slice(0, maxEntries).forEach((entry, i) => {
        const ey = y + 9 + i * entryH;
        // Agent name color
        const agentHash = simpleHash(entry.agent || '');
        const agentColor = ICON_COLORS[agentHash % ICON_COLORS.length];

        // Separator line
        if (i > 0) {
          setColor('#1e293b');
          px(x + 3, ey - 1, w - 6, 1);
        }

        // Agent name
        ctx.fillStyle = agentColor;
        const agentName = truncStr(entry.agent, 14);
        ctx.fillText(agentName, (x + 4) * PIXEL, (ey + 1) * PIXEL);

        // Log text
        ctx.fillStyle = '#94a3b8';
        const logText = truncStr(entry.text, 50);
        const nameWidth = agentName.length * PIXEL * 1.2 + PIXEL * 3;
        ctx.fillText(logText, (x + 4) * PIXEL + nameWidth, (ey + 1) * PIXEL);
      });
    }

    // Scrolling indicator if more entries
    if (bulletinEntries.length > maxEntries) {
      ctx.fillStyle = '#475569';
      ctx.font = `${PIXEL * 2}px ${PX_FONT}`;
      ctx.fillText(`+${bulletinEntries.length - maxEntries} more`, (x + 4) * PIXEL, (y + h - 5) * PIXEL);
    }

    ctx.restore();
  }

  function drawClock(x, y) {
    setColor(PALETTE.clockFace);
    px(x, y, 6, 6);
    setColor('#666');
    px(x, y, 6, 1);
    px(x, y + 5, 6, 1);
    px(x, y, 1, 6);
    px(x + 5, y, 1, 6);
    // Hands (animated)
    setColor(PALETTE.clockHand);
    px(x + 3, y + 3, 1, 1); // center
    const tick = Math.floor(animFrame / 30) % 4;
    if (tick === 0) px(x + 3, y + 1, 1, 1);
    else if (tick === 1) px(x + 4, y + 3, 1, 1);
    else if (tick === 2) px(x + 3, y + 4, 1, 1);
    else px(x + 1, y + 3, 1, 1);
  }

  function drawPlant(x, y) {
    // Pot
    setColor(PALETTE.pot);
    px(x, y + 4, 5, 4);
    px(x + 1, y + 3, 3, 1);
    // Leaves (animated sway)
    const sway = Math.floor(animFrame / 40) % 2;
    setColor(PALETTE.plant);
    px(x + 1, y, 3, 3);
    if (sway === 0) {
      px(x, y, 1, 2);
      px(x + 4, y + 1, 1, 2);
    } else {
      px(x + 4, y, 1, 2);
      px(x, y + 1, 1, 2);
    }
    setColor(PALETTE.plantDark);
    px(x + 2, y + 1, 1, 2);
  }

  function drawCooler(x, y) {
    setColor(PALETTE.coolerDk);
    px(x, y, 5, 9);
    setColor(PALETTE.cooler);
    px(x + 1, y + 1, 3, 4);
    // Water drop animation
    if (Math.floor(animFrame / 90) % 3 === 0) {
      setColor(PALETTE.waterDrop);
      const dropY = y + 5 + (Math.floor(animFrame / 10) % 3);
      if (dropY < y + 9) px(x + 2, dropY, 1, 1);
    }
  }

  function drawWindow(x, y) {
    const w = 22, h = 38;
    // Window frame
    setColor(PALETTE.frameWood);
    px(x, y, w, h);
    // Glass
    const skyColor = timeOfDay === 'night' ? '#1a1a3e' :
                     timeOfDay === 'evening' ? '#e87d3e' :
                     timeOfDay === 'morning' ? '#87ceeb' : '#a8d8ea';
    setColor(skyColor);
    px(x + 2, y + 2, w - 4, h - 4);
    // Window cross
    setColor(PALETTE.frameWood);
    px(x + Math.floor(w / 2) - 1, y, 2, h);
    px(x, y + Math.floor(h / 2) - 1, w, 2);
    // Curtains
    setColor(PALETTE.curtainDk);
    px(x - 3, y, 3, h);
    px(x + w, y, 3, h);
    setColor(PALETTE.curtainLt);
    px(x - 2, y, 1, h);
    px(x + w + 1, y, 1, h);

    // Scenery (time-dependent)
    if (timeOfDay === 'night') {
      // Moon
      setColor('#ffffcc');
      px(x + 5, y + 5, 3, 3);
      // Stars
      setColor('rgba(255,255,200,0.7)');
      px(x + 18, y + 8, 1, 1);
      px(x + 10, y + 15, 1, 1);
      px(x + 22, y + 20, 1, 1);
    } else if (timeOfDay === 'morning' || timeOfDay === 'afternoon') {
      // Sun hint
      setColor('rgba(255,220,100,0.5)');
      px(x + 20, y + 5, 4, 4);
      // Clouds
      setColor('rgba(255,255,255,0.4)');
      px(x + 5, y + 10, 6, 2);
      px(x + 15, y + 18, 5, 2);
    } else if (timeOfDay === 'evening') {
      // Sunset colors
      setColor('rgba(255,100,50,0.4)');
      px(x + 2, y + h - 15, w - 4, 10);
    }
  }

  function drawPictureFrame(x, y) {
    // Frame
    setColor(PALETTE.frameWood);
    px(x, y, 14, 12);
    // Inner (mini landscape)
    setColor('#5b8c5a');  // green hills
    px(x + 1, y + 1, 12, 10);
    setColor('#87ceeb');  // sky
    px(x + 1, y + 1, 12, 5);
    setColor('#f4d03f');  // sun
    px(x + 9, y + 2, 2, 2);
    setColor('#2e7d32');  // tree
    px(x + 3, y + 5, 2, 3);
    px(x + 4, y + 4, 1, 1);
  }

  function drawDoor(x, y) {
    const dw = 14, dh = 34;
    // Door frame
    setColor(PALETTE.frameWood);
    px(x - 1, y - 1, dw + 2, dh + 1);
    // Door body
    setColor(PALETTE.door);
    px(x, y, dw, dh);
    // Door panel detail
    setColor(darkenColor(PALETTE.door, 0.85));
    px(x + 2, y + 3, dw - 4, 12);
    px(x + 2, y + 18, dw - 4, 12);
    // Glass window
    setColor(PALETTE.doorGlass);
    px(x + 3, y + 4, dw - 6, 6);
    // Handle
    setColor(PALETTE.doorHandle);
    px(x + dw - 3, y + 16, 1, 3);
  }

  function drawFluorescentLight(x, y) {
    // Light fixture
    setColor('#888');
    px(x, y, 40, 2);
    // Light tube
    setColor('#e8e8e0');
    px(x + 2, y + 2, 36, 1);
    // Glow effect (subtle)
    ctx.fillStyle = PALETTE.fluorescent;
    ctx.fillRect((x + 2) * PIXEL, (y + 3) * PIXEL, 36 * PIXEL, 12 * PIXEL);
  }

  function drawCoffeeMachine(x, y) {
    // Body
    setColor(PALETTE.coffee);
    px(x, y, 6, 8);
    // Top
    setColor(PALETTE.coffeeLt);
    px(x, y, 6, 2);
    // Cup slot
    setColor('#111');
    px(x + 1, y + 4, 4, 2);
    // Red light
    const blink = Math.floor(animFrame / 45) % 2;
    if (blink) {
      setColor('#ff4444');
      px(x + 5, y + 1, 1, 1);
    }
  }

  // --- Desks (scaled up) ---
  function drawDesks() {
    agents.forEach((agent, i) => {
      if (i >= deskPositions.length) return;
      const pos = deskPositions[i];
      drawDesk(pos.x, pos.y, agent.status, agent.color, agent.isLead);
    });
  }

  function drawDesk(x, y, status, color, isLead) {
    if (isLead) {
      // Boss chair (larger, darker)
      setColor(PALETTE.bossChairDk);
      px(x + 9, y + 14, 14, 3);
      setColor(PALETTE.bossChair);
      px(x + 10, y + 6, 12, 8);
      // Chair back (tall)
      setColor(PALETTE.bossChairDk);
      px(x + 10, y + 4, 12, 2);
      // Chair arms
      setColor(PALETTE.bossChairDk);
      px(x + 8, y + 8, 2, 5);
      px(x + 22, y + 8, 2, 5);

      // Mahogany desk (wider)
      setColor(PALETTE.mahogany);
      px(x - 2, y + 17, 36, 5);
      // Desk legs
      setColor(PALETTE.mahoganyDk);
      px(x - 1, y + 22, 3, 4);
      px(x + 30, y + 22, 3, 4);
      // Desk front panel
      setColor(PALETTE.mahoganyDk);
      px(x - 2, y + 22, 36, 1);
      // Gold trim on desk
      setColor(PALETTE.goldDark);
      px(x - 2, y + 17, 36, 1);

      // Ultra-wide monitor
      drawMonitor(x + 6, y + 9, status, true);
    } else {
      // Regular chair
      setColor(PALETTE.chairDark);
      px(x + 8, y + 14, 8, 2);
      setColor(PALETTE.chair);
      px(x + 9, y + 8, 6, 6);
      setColor(PALETTE.chairDark);
      px(x + 9, y + 7, 6, 1);

      // Regular desk
      setColor(PALETTE.desk);
      px(x, y + 16, 24, 4);
      setColor(PALETTE.deskDark);
      px(x + 1, y + 20, 3, 4);
      px(x + 20, y + 20, 3, 4);
      setColor(PALETTE.deskDark);
      px(x, y + 20, 24, 1);

      // Regular monitor
      drawMonitor(x + 8, y + 10, status, false);
    }
  }

  function drawMonitor(x, y, status, isWide) {
    const mw = isWide ? 20 : 8;
    const mh = isWide ? 6 : 5;
    // Monitor body
    setColor('#222');
    px(x, y, mw, mh);
    // Screen
    const isOn = status === 'active';
    const flicker = Math.floor(animFrame / 15) % 2;

    if (isOn) {
      setColor(flicker ? PALETTE.monitorOn : PALETTE.monitorDim);
    } else if (status === 'completed') {
      setColor('#34d399');
    } else {
      setColor('#333');
    }
    px(x + 1, y + 1, mw - 2, mh - 2);
    // Monitor stand
    setColor('#444');
    if (isWide) {
      px(x + Math.floor(mw / 2) - 2, y + mh, 4, 1);
    } else {
      px(x + 3, y + mh, 2, 1);
    }
  }

  // --- Agent characters (scaled up: 6 wide x 10 tall) ---
  function drawAgentCharacters() {
    agents.forEach((agent, i) => {
      if (i >= deskPositions.length) return;
      const pos = deskPositions[i];
      const charX = pos.x + 9;
      const charY = pos.y - 4;
      if (drawSpriteCharacter(pos, agent, animFrame)) return;
      drawCharacter(charX, charY, agent.color, agent.status, animFrame, agent.isLead, agent.roleType);
    });
  }

  function drawSpriteCharacter(pos, agent, frame) {
    return false;
  }

  function drawCharacter(x, y, color, status, frame, isLead, roleType) {
    // DA special: override body color to dark reddish
    const bodyColor = roleType === 'da' ? '#8b2252' : color;
    if (isLead) {
      // Larger head (5x5)
      setColor(PALETTE.skin);
      px(x, y - 1, 4, 1);     // top of head wider
      px(x - 1, y, 6, 3);     // face wider
      px(x, y + 3, 4, 1);     // chin
      // Eyes
      setColor('#333');
      px(x, y + 1, 1, 1);
      px(x + 3, y + 1, 1, 1);
      // Mouth
      setColor(PALETTE.skinDark);
      px(x + 1, y + 3, 2, 1);

      // Crown (gold)
      setColor(PALETTE.gold);
      px(x - 1, y - 3, 6, 1);
      px(x - 1, y - 4, 1, 1);
      px(x + 1, y - 4, 1, 1);
      px(x + 4, y - 4, 1, 1);
      setColor(PALETTE.goldDark);
      px(x, y - 4, 1, 1);
      px(x + 2, y - 4, 1, 1);
      px(x + 3, y - 4, 1, 1);

      // Body (larger, 7x5)
      setColor(color);
      px(x - 2, y + 4, 8, 5);

      // Tie (gold)
      setColor(PALETTE.gold);
      px(x + 1, y + 4, 2, 1);
      setColor(PALETTE.goldDark);
      px(x + 1, y + 5, 2, 2);
      px(x + 1, y + 7, 1, 1);

      // Arms (animation based on status)
      const typing = status === 'active';
      const completed = status === 'completed';
      const armFrame = Math.floor(frame / 15) % 2;

      if (completed) {
        setColor(PALETTE.skin);
        px(x - 3, y + 2, 1, 2);
        px(x + 6, y + 2, 1, 2);
      } else if (typing) {
        setColor(PALETTE.skin);
        if (armFrame === 0) {
          px(x - 3, y + 5, 1, 2);
          px(x + 6, y + 6, 1, 2);
        } else {
          px(x - 3, y + 6, 1, 2);
          px(x + 6, y + 5, 1, 2);
        }
      } else {
        setColor(PALETTE.skin);
        px(x - 3, y + 8, 1, 1);
        px(x + 6, y + 8, 1, 1);
      }

      // Legs (seated)
      setColor(darkenColor(color, 0.7));
      px(x - 1, y + 9, 3, 2);
      px(x + 2, y + 9, 3, 2);
    } else {
      // Original worker character (unchanged)
      // Head (skin) - 4 wide x 4 tall
      setColor(PALETTE.skin);
      px(x + 1, y, 2, 1);
      px(x, y + 1, 4, 2);
      px(x + 1, y + 3, 2, 1);
      // Eyes
      setColor('#333');
      px(x + 1, y + 2, 1, 1);
      px(x + 2, y + 2, 1, 1);
      // Mouth hint
      setColor(PALETTE.skinDark);
      px(x + 1, y + 3, 2, 1);

      // Body (agent color or DA override)
      setColor(bodyColor);
      px(x - 1, y + 4, 6, 4);

      // Arms
      const typing = status === 'active';
      const completed = status === 'completed';
      const armFrame = Math.floor(frame / 15) % 2;

      if (completed) {
        setColor(PALETTE.skin);
        px(x - 2, y + 2, 1, 2);
        px(x + 5, y + 2, 1, 2);
      } else if (typing) {
        setColor(PALETTE.skin);
        if (armFrame === 0) {
          px(x - 2, y + 5, 1, 2);
          px(x + 5, y + 6, 1, 2);
        } else {
          px(x - 2, y + 6, 1, 2);
          px(x + 5, y + 5, 1, 2);
        }
      } else {
        setColor(PALETTE.skin);
        px(x - 2, y + 7, 1, 1);
        px(x + 5, y + 7, 1, 1);
      }

      // Legs (seated)
      setColor(darkenColor(bodyColor, 0.7));
      px(x, y + 8, 2, 2);
      px(x + 2, y + 8, 2, 2);

      // --- Role-specific accessories ---
      if (roleType === 'da') {
        // Devil horns (red) on head sides
        setColor('#cc3333');
        px(x - 1, y - 1, 1, 2);  // left horn
        px(x + 4, y - 1, 1, 2);  // right horn
        px(x - 1, y - 2, 1, 1);  // left horn tip
        px(x + 4, y - 2, 1, 1);  // right horn tip
      } else if (roleType === 'analyst') {
        // Blue glasses
        setColor('#4488ff');
        px(x, y + 1, 2, 1);      // left lens frame
        px(x + 2, y + 1, 2, 1);  // right lens frame
        px(x + 2, y + 2, 0, 1);  // bridge
      } else if (roleType === 'researcher') {
        // Brown book under arm
        setColor('#8B4513');
        px(x - 2, y + 5, 1, 3);  // book spine
        setColor('#A0522D');
        px(x - 3, y + 5, 1, 3);  // book cover
      } else if (roleType === 'writer') {
        // Gold-tipped pen
        setColor('#333');
        px(x + 5, y + 4, 1, 2);  // pen stem
        setColor('#ffd700');
        px(x + 5, y + 3, 1, 1);  // gold tip
      } else if (roleType === 'coder') {
        // Headphones
        setColor('#555');
        px(x - 1, y + 1, 1, 1);  // left earpiece
        px(x + 4, y + 1, 1, 1);  // right earpiece
        setColor('#444');
        px(x, y - 1, 4, 1);      // headband
      } else if (roleType === 'reviewer') {
        // Clipboard
        setColor('#ddd');
        px(x + 5, y + 4, 2, 3);  // board
        setColor('#888');
        px(x + 5, y + 3, 2, 1);  // clip
      }
    }
  }

  function darkenColor(hex, factor) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgb(${Math.floor(r * factor)},${Math.floor(g * factor)},${Math.floor(b * factor)})`;
  }

  // --- Status bubbles (ENHANCED — all content inside card, no character overlap) ---
  function drawStatusBubbles() {
    agents.forEach((agent, i) => {
      if (i >= deskPositions.length) return;
      const pos = deskPositions[i];
      const bx = pos.x + 12;
      // Card positioned close above character (charY = pos.y - 4)
      const cardTop = pos.y - 24;
      const cardH = 18;  // compact: name + task + progress bar all inside
      const isHovered = hoveredAgent === i;

      // === Hover highlight ===
      if (isHovered) {
        ctx.save();
        ctx.strokeStyle = agent.isLead ? PALETTE.gold : PALETTE.monitorOn;
        ctx.lineWidth = 2;
        ctx.shadowColor = agent.isLead ? PALETTE.gold : PALETTE.monitorOn;
        ctx.shadowBlur = 10;
        ctx.strokeRect((pos.x - 5) * PIXEL, (cardTop - 1) * PIXEL, 34 * PIXEL, (cardH + 2) * PIXEL);
        ctx.restore();
      }

      ctx.save();

      // --- Card background (contains ALL info) ---
      const cX = (pos.x - 4) * PIXEL;
      const cY = cardTop * PIXEL;
      const cW = 32 * PIXEL;
      const cH = cardH * PIXEL;
      ctx.fillStyle = isHovered ? 'rgba(0,0,0,0.78)' : 'rgba(0,0,0,0.62)';
      ctx.fillRect(cX, cY, cW, cH);
      ctx.strokeStyle = isHovered ? (agent.isLead ? PALETTE.gold : PALETTE.monitorOn) : 'rgba(255,255,255,0.1)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cX, cY, cW, cH);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      // Row 1: Name (top of card, +1px padding)
      const nameText = agent.isLead ? `★ ${truncStr(agent.name, 14)}` : truncStr(agent.name, 16);
      ctx.font = agent.isLead ? `bold ${PIXEL * 3.8}px ${PX_FONT}` : `bold ${PIXEL * 3.5}px ${PX_FONT}`;
      ctx.fillStyle = agent.isLead ? PALETTE.gold : '#e2e8f0';
      if (agent.isLead) { ctx.shadowColor = PALETTE.gold; ctx.shadowBlur = 6; }
      ctx.fillText(nameText, bx * PIXEL, (cardTop + 1) * PIXEL);
      ctx.shadowBlur = 0;

      // Row 2: Model (below name, instead of task)
      if (agent.model) {
        ctx.font = `bold ${PIXEL * 2.8}px ${PX_FONT}`;
        ctx.fillStyle = isHovered ? '#a5b4fc' : '#818cf8';
        ctx.fillText(truncStr(agent.model, 22), bx * PIXEL, (cardTop + 5.5) * PIXEL);
      }

      // Row 3: Progress bar + percentage (inside card bottom)
      const barW = 20;
      const barX = pos.x;
      const barY = cardTop + 10;
      // Track
      setColor('#1e293b');
      px(barX, barY, barW, 2);
      // Fill — color changes at wrapping-up threshold
      const fillW = Math.max(1, Math.floor(barW * agent.progress / 100));
      const barColor = agent.progress >= 100 ? '#34d399' : agent.progress >= 80 ? '#fbbf24' : PALETTE.monitorOn;
      setColor(barColor);
      px(barX, barY, fillW, 2);
      // Percentage (right of bar, inside card) — granular label
      const pctLabel = agent.progress >= 100 ? 'Done' : agent.progress >= 80 ? 'Wrap' : `${agent.progress}%`;
      ctx.font = `bold ${PIXEL * 2.2}px ${PX_FONT}`;
      ctx.fillStyle = barColor;
      ctx.textAlign = 'left';
      ctx.fillText(pctLabel, (barX + barW + 1) * PIXEL, (barY) * PIXEL);

      // Row 4: Task snippet (smallest, bottom of card)
      if (agent.task) {
        ctx.font = `${PIXEL * 1.8}px ${PX_FONT}`;
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.fillText(truncStr(agent.task, 20), bx * PIXEL, (cardTop + 13.5) * PIXEL);
      }

      ctx.restore();

      // --- Typing dots BELOW card (above character head) ---
      if (agent.status === 'active' || agent.status === 'wrapping-up') {
        const dotPhase = Math.floor(animFrame / 18) % 4;
        ctx.save();
        ctx.font = `bold ${PIXEL * 2.5}px ${PX_FONT}`;
        ctx.fillStyle = PALETTE.monitorOn;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const dots = '●'.repeat(dotPhase + 1) + '○'.repeat(3 - dotPhase);
        ctx.fillText(dots, bx * PIXEL, (cardTop + cardH + 1) * PIXEL);
        ctx.restore();
      }

      // --- Hover hint BELOW card ---
      if (isHovered) {
        ctx.save();
        ctx.font = `${PIXEL * 2}px ${PX_FONT}`;
        ctx.fillStyle = PALETTE.monitorOn;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('▸ Click for log', bx * PIXEL, (cardTop + cardH + (agent.status === 'active' ? 4 : 1)) * PIXEL);
        ctx.restore();
      }
    });
  }

  function truncStr(str, max) {
    return str && str.length > max ? str.slice(0, max - 1) + '..' : (str || '');
  }

  // --- Time overlay ---
  function drawTimeOverlay() {
    const overlayColor = PALETTE[timeOfDay] || PALETTE.afternoon;
    if (overlayColor === 'rgba(255,255,255,0)') return;

    ctx.fillStyle = overlayColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Night: stars
    if (timeOfDay === 'night') {
      ctx.fillStyle = 'rgba(255,255,200,0.5)';
      const stars = [[15,5],[45,8],[120,3],[200,7],[85,2],[170,10],[30,12],[210,4],[150,6],[60,10]];
      stars.forEach(([sx, sy]) => {
        const twinkle = Math.sin(animFrame * 0.05 + sx) > 0.3;
        if (twinkle) px(sx, sy, 1, 1);
      });
    }

    // Morning: warm glow from right
    if (timeOfDay === 'morning') {
      const grad = ctx.createLinearGradient(canvas.width * 0.7, 0, canvas.width, canvas.height * 0.5);
      grad.addColorStop(0, 'rgba(255,220,150,0.12)');
      grad.addColorStop(1, 'rgba(255,220,150,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  // --- Title ---
  function drawTitle() {
    ctx.save();
    ctx.font = `bold 28px ${PX_FONT}`;
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Agent Office', 26, 22);
    ctx.restore();
  }

  // --- Empty state ---
  function drawEmptyState() {
    ctx.save();
    ctx.font = `600 34px ${PX_FONT}`;
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No active team', CANVAS_W / 2, CANVAS_H / 2 + 15);
    ctx.font = `500 22px ${PX_FONT}`;
    ctx.fillText('Start a team workflow to see agents here', CANVAS_W / 2, CANVAS_H / 2 + 50);
    ctx.restore();
  }

  // --- Click interaction (scaled hitbox) ---
  function handleClick(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = (CANVAS_W * PIXEL) / rect.width;
    const scaleY = (CANVAS_H * PIXEL) / rect.height;
    const cx = (e.clientX - rect.left) * scaleX / PIXEL;
    const cy = (e.clientY - rect.top) * scaleY / PIXEL;

    for (let i = 0; i < agents.length && i < deskPositions.length; i++) {
      const pos = deskPositions[i];
      if (cx >= pos.x - 110 && cx <= pos.x + 110 && cy >= pos.y - 190 && cy <= pos.y + 25) {
        if (typeof showAgentModal === 'function') {
          showAgentModal(agents[i].idx);
        }
        return;
      }
    }
  }

  function handleMouseMove(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = (CANVAS_W * PIXEL) / rect.width;
    const scaleY = (CANVAS_H * PIXEL) / rect.height;
    const cx = (e.clientX - rect.left) * scaleX / PIXEL;
    const cy = (e.clientY - rect.top) * scaleY / PIXEL;

    let found = -1;
    for (let i = 0; i < agents.length && i < deskPositions.length; i++) {
      const pos = deskPositions[i];
      if (cx >= pos.x - 110 && cx <= pos.x + 110 && cy >= pos.y - 190 && cy <= pos.y + 25) {
        found = i;
        break;
      }
    }
    if (hoveredAgent !== found) {
      hoveredAgent = found;
      canvas.style.cursor = found >= 0 ? 'pointer' : 'default';
    }
  }

  // --- Time of day ---
  function setTimeOfDay(time) {
    timeOfDay = time || 'auto';
  }

  function setFocus(botSlug) {
    focusedBotSlug = String(botSlug || '').replace(/^@/, '').toLowerCase();
  }

  function setHighlightEvents(events) {
    highlightEvents = normalizeHighlightEvents(events || []);
  }

  function normalizeHighlightEvents(events) {
    if (!Array.isArray(events)) return [];
    return events
      .filter(event => event && event.type)
      .slice(0, 50)
      .map(event => {
        const parsed = typeof event.ts === 'number' ? event.ts : Date.parse(event.ts || '');
        return {
          type: String(event.type || ''),
          bot: String(event.bot || ''),
          label: String(event.label || event.type || ''),
          ref: String(event.ref || ''),
          time: Number.isFinite(parsed) ? parsed : Date.now(),
        };
      });
  }

  // --- Start/Stop ---
  function start() {
    if (isActive) return;
    isActive = true;
    animFrame = 0;
    render();
  }

  function stop() {
    isActive = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  // --- Public API ---
  return { init, updateAgents, setTimeOfDay, setFocus, setHighlightEvents, start, stop };
})();
