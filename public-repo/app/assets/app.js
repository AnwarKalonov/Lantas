/* Lantas ML Debugger - workspace front end.
   Vanilla JS, no build step, no dependencies. Talks only to the local server.
   The shell is an IDE: top bar, explorer, document tabs, breadcrumb, console panel, footer. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ tiny helpers
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const view = () => document.getElementById('view');
  const viewScroll = () => { const v = view(); return v ? v.scrollTop : 0; };
  const setViewScroll = (y) => { const v = view(); if (v) v.scrollTop = y || 0; };
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function num(value) {
    return value === null || value === undefined || value === '' ? NaN : Number(value);
  }

  function fmtNum(value, digits) {
    digits = digits || 4;
    if (value === null || value === undefined) return '–';
    if (typeof value === 'boolean') return String(value);
    const n = Number(value);
    if (!isFinite(n)) return Number.isNaN(n) ? 'nan' : (n > 0 ? 'inf' : '-inf');
    if (n === 0) return '0';
    const a = Math.abs(n);
    if (a >= 1e-3 && a < 1e6) return Number(n.toPrecision(digits)).toString();
    return n.toExponential(Math.max(1, digits - 1)).replace('e+', 'e');
  }

  function fmtTick(value) {
    const n = Number(value);
    if (!isFinite(n)) return '';
    const a = Math.abs(n);
    if (a === 0) return '0';
    if (a >= 1000) return Number(n.toPrecision(3)).toLocaleString('en-US');
    if (a >= 1) return Number(n.toPrecision(3)).toString();
    return Number(n.toPrecision(2)).toString();
  }

  function fmtInt(value) {
    const n = Number(value);
    if (!isFinite(n)) return '–';
    return Math.round(n).toLocaleString('en-US');
  }

  function fmtDur(seconds) {
    const s = Number(seconds);
    if (!isFinite(s) || s < 0) return '–';
    if (s < 1) return Math.round(s * 1000) + ' ms';
    if (s < 60) return s.toFixed(1) + ' s';
    if (s < 3600) return Math.floor(s / 60) + 'm ' + String(Math.round(s % 60)).padStart(2, '0') + 's';
    return Math.floor(s / 3600) + 'h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm';
  }

  function timeAgo(ts) {
    if (!ts) return '–';
    const diff = Date.now() / 1000 - Number(ts);
    if (diff < 45) return 'just now';
    if (diff < 3600) return Math.max(1, Math.round(diff / 60)) + 'm ago';
    if (diff < 86400) return Math.round(diff / 3600) + 'h ago';
    if (diff < 86400 * 7) return Math.round(diff / 86400) + 'd ago';
    return new Date(Number(ts) * 1000).toLocaleDateString();
  }

  function clock(ts) {
    if (!ts) return '–';
    return new Date(Number(ts) * 1000).toLocaleTimeString([], { hour12: false });
  }

  function basename(path) {
    if (!path) return '';
    const parts = String(path).split(/[\\/]/);
    return parts[parts.length - 1] || path;
  }

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function cssVar(name, fallback) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback || '';
    } catch (err) { return fallback || ''; }
  }

  function isEditable(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function seriesColor(i) { return cssVar('--chart-' + ((i % 6) + 1), '#d97757'); }

  // ------------------------------------------------------------------ api
  // Web build: the workspace reads recorded demo runs from ./data/*.json.
  // There is no local Python server here, so actions that need one explain
  // how to run the app on your computer instead.
  const STATIC_NOTE = 'This web demo shows recorded runs. Run "lantas-ml app" on your computer to start runs, apply fixes and use the assistant.';
  async function staticFile(name) {
    const res = await fetch('data/' + name, { cache: 'no-cache' });
    let data = null;
    try { data = await res.json(); } catch (err) { data = null; }
    if (!res.ok || data === null) throw new Error((data && data.error) || ('This demo has no data for ' + name));
    return data;
  }
  async function staticApi(path, opts) {
    opts = opts || {};
    const method = (opts.method || 'GET').toUpperCase();
    const clean = String(path).split('?')[0].replace(/\/+$/, '');
    if (method !== 'GET') {
      if (clean === '/api/chat' || clean === '/api/explain') {
        return { reply: STATIC_NOTE, mode: 'demo', model: 'web demo' };
      }
      if (clean === '/api/browse') throw new Error(STATIC_NOTE);
      throw new Error(STATIC_NOTE);
    }
    if (clean === '/api/overview') return staticFile('overview.json');
    if (clean === '/api/config') return staticFile('config.json');
    if (clean === '/api/demos') { const ov = await staticFile('overview.json'); return { demos: ov.demos || [] }; }
    const m = /^\/api\/runs\/([^/]+)(?:\/([a-z]+))?$/.exec(clean);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const action = m[2] || '';
      return staticFile('runs/' + encodeURIComponent(id) + (action ? '.' + action : '') + '.json');
    }
    throw new Error('Not available in this web demo.');
  }
  async function api(path, opts) {
    return staticApi(path, opts);
  }
  async function apiLocal(path, opts) {
    opts = opts || {};
    const init = { method: opts.method || 'GET', headers: {} };
    if (init.method !== 'GET') {
      init.headers['Content-Type'] = 'application/json';
      init.headers['X-Lantas'] = '1';
      init.body = JSON.stringify(opts.body || {});
    }
    const res = await fetch(path, init);
    let data = null;
    try { data = await res.json(); } catch (err) { data = null; }
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }

  // ------------------------------------------------------------------ icons (stroke 1.6, 24 box)
  const ICONS = {
    check: '<path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    alert: '<path d="M12 4l9.5 16h-19L12 4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4.5M12 17.2v.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    x: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 9l6 6M15 9l-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    info: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 11v5.5M12 7.6v.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    play: '<path d="M7.5 5.5l11 6.5-11 6.5v-13z" fill="currentColor"/>',
    pause: '<path d="M8.5 5.5v13M15.5 5.5v13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>',
    folder: '<path d="M3.5 7.5a2 2 0 012-2h4l2 2.2h7a2 2 0 012 2v7.8a2 2 0 01-2 2h-13a2 2 0 01-2-2V7.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    file: '<path d="M7 3.5h7l4 4v13H7v-17z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14 3.5v4h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    up: '<path d="M12 19V6M6 11.5L12 5.5l6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    close: '<path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 11-2.2-5.3M19.5 4.5v4h-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    spark: '<path d="M13 2.5L5.5 13.5H11l-1 8L18.5 10H13l0-7.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    send: '<path d="M12 19V6M6 12.5L12 6.5l6 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    chevron: '<path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    search: '<circle cx="11" cy="11" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M15.8 15.8 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    chart: '<path d="M4 19V5M4 19h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M7.5 15l3.5-4 3 2.4L18 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5 12 4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4 12.5L12 17l8-4.5M4 16.5L12 21l8-4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    terminal: '<path d="M4.5 6.5l5 5.5-5 5.5M12 17.5h7.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    code: '<path d="M9 6l-5 6 5 6M15 6l5 6-5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    chat: '<path d="M4 6h16v11H9l-5 3V6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M8.5 10.5h7M8.5 13.5h4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    list: '<path d="M8 7h12M8 12h12M8 17h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="4.2" cy="7" r="1" fill="currentColor"/><circle cx="4.2" cy="12" r="1" fill="currentColor"/><circle cx="4.2" cy="17" r="1" fill="currentColor"/>',
    sliders: '<path d="M4 7h10m4 0h2M4 17h2m4 0h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="16" cy="7" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="17" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
    copy: '<rect x="8" y="8" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5.5 15.5H5a1.5 1.5 0 01-1.5-1.5V5A1.5 1.5 0 015 3.5h9A1.5 1.5 0 0115.5 5v.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    gauge: '<path d="M4.5 16.5a8 8 0 1115 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 14l3.6-4.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="14.5" r="1.4" fill="currentColor"/>',
    target: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
    moon: '<path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.6 8.6 0 1 0 11.1 11.1Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    home: '<path d="M4.5 11.5L12 4.5l7.5 7M6.5 10v9.5h11V10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    external: '<path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    chevronLeft: '<path d="M14.5 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    chevronDown: '<path d="M6 9.5l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    history: '<path d="M4.5 12a7.5 7.5 0 107.5-7.5A7.4 7.4 0 006 7.9M6 4v4h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8.5V12l2.5 1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 14h17" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  };

  function icon(name, size, cls) {
    const px = size || 16;
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" width="' + px + '" height="' + px + '" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  // ------------------------------------------------------------------ toasts
  function toast(message, kind) {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.setAttribute('role', 'status');
    el.textContent = message;
    root.appendChild(el);
    while (root.children.length > 4) root.removeChild(root.firstChild);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, 3800);
  }

  // ------------------------------------------------------------------ state
  const state = {
    overview: null,
    current: { kind: null, id: null },
    tab: 'overview',
    run: null,
    lintData: null,
    verify: null,
    verifyRunning: false,
    verifyAfterId: null,
    output: null,
    es: null,
    poll: null,
    charts: [],
    chartPrefs: {},
    seenCharts: {},
    sparkAnim: new Set(),
    pids: {},
    findingsFilter: 'all',
    overviewFilter: 'all',
    overviewQuery: '',
    lint: { paths: '', findings: null, applied: [], skipped: [], busy: false },
    chat: {},
    assistantRun: null,
    settings: null,
    palette: { open: false, index: 0, items: [] },
    modalOpen: false,
    failedMessage: null,
    refreshing: false,
    tabs: [],
    closedTabs: [],
    dock: { tab: 'console', open: true, filter: '', levels: { logs: true, errors: true, warnings: true, info: true } },
    treeCollapsed: false,
    demoMenu: false,
  };

  function chatState(runId) {
    if (!state.chat[runId]) state.chat[runId] = { messages: [], pending: false };
    return state.chat[runId];
  }

  // ------------------------------------------------------------------ charts
  function setupCanvas(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(40, Math.round(canvas.clientWidth || (canvas.parentElement && canvas.parentElement.clientWidth) || 300));
    const h = Math.max(30, Math.round(canvas.clientHeight || (canvas.parentElement && canvas.parentElement.clientHeight) || 40));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function cleanPoints(points) {
    const out = [];
    (points || []).forEach((p) => {
      if (!p || p.length < 2) return;
      const x = num(p[0]), y = num(p[1]);
      if (isFinite(x) && isFinite(y)) out.push([x, y]);
    });
    return out;
  }

  function nearestIndex(pts, targetX) {
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid][0] <= targetX) lo = mid; else hi = mid;
    }
    if (hi < 0) return 0;
    if (lo >= pts.length) return pts.length - 1;
    return Math.abs(pts[lo][0] - targetX) <= Math.abs(pts[hi][0] - targetX) ? lo : hi;
  }

  function drawChart(canvas, series, opts) {
    const { ctx, w, h } = setupCanvas(canvas);
    opts = opts || {};
    ctx.clearRect(0, 0, w, h);
    const hidden = opts.hidden || {};
    const font = '11px ' + cssVar('--sans', 'system-ui, sans-serif');
    const mono = '10.5px ' + cssVar('--mono', 'monospace');
    const grid = cssVar('--grid', 'rgba(127,127,127,.1)');
    const ink3 = cssVar('--text-3', '#8d887c');

    const visible = [];
    (series || []).forEach((s) => {
      if (hidden[s.name]) return;
      const pts = cleanPoints(s.points);
      if (pts.length) visible.push({ name: s.name, color: s.color, dash: !!s.dash, pts: pts });
    });

    const padL = w < 420 ? 38 : 48, padR = 12, padT = 10, padB = 22;
    const plotW = Math.max(10, w - padL - padR), plotH = Math.max(10, h - padT - padB);

    if (!visible.length) {
      ctx.fillStyle = ink3; ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('No data', w / 2, h / 2);
      return { empty: true, hover: null };
    }

    let useLog = !!opts.log;
    if (useLog) {
      const anyPositive = visible.some((s) => s.pts.some((p) => p[1] > 0));
      if (!anyPositive) useLog = false;
    }
    const tx = (v) => (useLog ? Math.log10(v) : v);
    const fx = (t) => (useLog ? Math.pow(10, t) : t);

    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    visible.forEach((s) => s.pts.forEach((p) => {
      if (useLog && p[1] <= 0) return;
      const y = tx(p[1]);
      if (p[0] < xmin) xmin = p[0];
      if (p[0] > xmax) xmax = p[0];
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }));
    if (!isFinite(xmin)) return { empty: true, hover: null };
    if (xmax === xmin) { xmin -= 0.5; xmax += 0.5; }
    if (ymax === ymin) { const d = Math.abs(ymin) > 1e-12 ? Math.abs(ymin) * 0.08 : 1; ymin -= d; ymax += d; }
    const ypad = (ymax - ymin) * 0.08;
    ymin -= ypad; ymax += ypad;
    const X = (x) => padL + ((x - xmin) / (xmax - xmin)) * plotW;
    const Y = (t) => padT + (1 - (t - ymin) / (ymax - ymin)) * plotH;

    // grid + axis labels
    ctx.lineWidth = 1;
    ctx.font = font; ctx.fillStyle = ink3;
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (let i = 0; i <= 3; i++) {
      const t = ymin + ((ymax - ymin) * i) / 3;
      const py = Math.round(Y(t)) + 0.5;
      ctx.strokeStyle = grid;
      ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + plotW, py); ctx.stroke();
      ctx.fillText(fmtTick(fx(t)), padL - 7, py);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (let i = 0; i <= 3; i++) {
      const xv = xmin + ((xmax - xmin) * i) / 3;
      const px = X(xv);
      ctx.fillText(fmtTick(xv), clamp(px, padL + 8, padL + plotW - 8), padT + plotH + 7);
    }

    const progress = clamp(opts.progress === undefined ? 1 : opts.progress, 0, 1);
    const clipW = plotW * progress;

    ctx.save();
    ctx.beginPath(); ctx.rect(padL - 1, padT - 2, clipW + 2, plotH + 4); ctx.clip();

    // soft area under the first visible series
    const areaSeries = visible[0];
    if (opts.area !== false && visible.length <= 2) {
      const pts = areaSeries.pts.filter((p) => !(useLog && p[1] <= 0));
      if (pts.length > 1) {
        ctx.beginPath();
        pts.forEach((p, i) => { const px = X(p[0]), py = Y(tx(p[1])); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
        ctx.lineTo(X(pts[pts.length - 1][0]), padT + plotH);
        ctx.lineTo(X(pts[0][0]), padT + plotH);
        ctx.closePath();
        ctx.globalAlpha = 0.10;
        ctx.fillStyle = areaSeries.color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    visible.forEach((s) => {
      const pts = s.pts.filter((p) => !(useLog && p[1] <= 0));
      if (!pts.length) return;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash(s.dash ? [4, 4] : []);
      ctx.beginPath();
      // break the line at gaps larger than 5x the typical spacing (missing readings)
      let prevX = null;
      pts.forEach((p, i) => {
        const px = X(p[0]), py = Y(tx(p[1]));
        if (i === 0) ctx.moveTo(px, py);
        else if (s.pts.length > 2 && (px - prevX) > plotW * 0.4) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
        prevX = px;
      });
      ctx.stroke();
      ctx.setLineDash([]);
    });
    ctx.restore();

    // end dots once the draw-in has finished
    let hover = null;
    if (progress >= 1) {
      visible.forEach((s) => {
        const pts = s.pts.filter((p) => !(useLog && p[1] <= 0));
        if (!pts.length) return;
        const last = pts[pts.length - 1];
        ctx.beginPath();
        ctx.arc(X(last[0]), Y(tx(last[1])), 2.8, 0, Math.PI * 2);
        ctx.fillStyle = s.color; ctx.fill();
      });
      if (opts.hoverX !== null && opts.hoverX !== undefined) {
        const anchorSeries = visible.reduce((best, s) => {
          const pts = s.pts.filter((p) => !(useLog && p[1] <= 0));
          return pts.length > (best ? best.pts.length : 0) ? { s: s, pts: pts } : best;
        }, null);
        if (anchorSeries) {
          // convert hover pixel to data x through the plot mapping
          const xv = xmin + ((opts.hoverX - padL) / plotW) * (xmax - xmin);
          const idx = nearestIndex(anchorSeries.pts, xv);
          const at = anchorSeries.pts[idx][0];
          const hx = X(at);
          if (hx >= padL - 1 && hx <= padL + plotW + 1) {
            ctx.strokeStyle = cssVar('--line-strong', 'rgba(127,127,127,.3)');
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(Math.round(hx) + 0.5, padT); ctx.lineTo(Math.round(hx) + 0.5, padT + plotH); ctx.stroke();
            const rows = [];
            visible.forEach((s) => {
              const pts = s.pts.filter((p) => !(useLog && p[1] <= 0));
              if (!pts.length) return;
              const j = nearestIndex(pts, at);
              const p = pts[j];
              ctx.beginPath();
              ctx.arc(X(p[0]), Y(tx(p[1])), 3.6, 0, Math.PI * 2);
              ctx.fillStyle = cssVar('--surface', '#1e1c1a'); ctx.fill();
              ctx.lineWidth = 2; ctx.strokeStyle = s.color; ctx.stroke();
              rows.push({ name: s.name, color: s.color, value: p[1] });
            });
            hover = { px: hx, x: at, rows: rows };
          }
        }
      }
    }
    return { empty: false, hover: hover };
  }

  function chartPanel(def) {
    const key = def.key || def.title;
    if (!state.chartPrefs[key]) state.chartPrefs[key] = { hidden: {}, log: !!def.log };
    const prefs = state.chartPrefs[key];
    if (def.log && prefs.log === undefined) prefs.log = true;
    const animate = !state.seenCharts[key] && !REDUCED;
    state.seenCharts[key] = true;
    const id = state.charts.length;
    state.charts.push({ id: id, key: key, def: def, hidden: prefs.hidden, log: !!prefs.log || !!def.log, progress: animate ? 0 : 1, animate: animate, hoverX: null });
    const tools = [];
    if (def.loggable) tools.push('<button class="btn sm ghost" data-chart-log="' + id + '" type="button" title="Toggle logarithmic scale">log scale</button>');
    return '<div class="panel chart-panel" data-chart-panel="' + id + '">' +
      '<div class="panel-head"><div><div class="panel-title">' + esc(def.title) + '</div>' +
      (def.sub ? '<div class="panel-sub">' + esc(def.sub) + '</div>' : '') + '</div>' +
      '<div class="chart-tools">' + tools.join('') + '</div></div>' +
      '<div class="chart-box' + (def.tall ? ' tall' : '') + '" style="height:' + (def.height || 236) + 'px"><canvas data-chart-canvas="' + id + '"></canvas><div class="chart-tip"></div></div>' +
      '<div class="legend" data-chart-legend="' + id + '"></div></div>';
  }

  function paintChart(entry) {
    const panel = document.querySelector('[data-chart-panel="' + entry.id + '"]');
    if (!panel) return;
    const canvas = $('[data-chart-canvas]', panel);
    const tip = $('.chart-tip', panel);
    const legend = $('[data-chart-legend]', panel);
    if (!canvas) return;
    const info = drawChart(canvas, entry.def.series, {
      hidden: entry.hidden, log: entry.log, progress: entry.progress, hoverX: entry.hoverX,
      area: entry.def.area, loggable: entry.def.loggable,
    });
    if (tip) {
      if (info && info.hover) {
        const hover = info.hover;
        tip.innerHTML = '<div class="tt-x">step ' + esc(fmtNum(hover.x, 6)) + '</div>' +
          hover.rows.map((r) => '<div class="tt-row"><span class="tt-dot" style="background:' + r.color + '"></span>' + esc(r.name) + '<b>' + esc(fmtNum(r.value, 5)) + '</b></div>').join('');
        tip.classList.add('show');
        const boxW = canvas.clientWidth || 300;
        const tw = tip.offsetWidth || 140;
        tip.style.left = clamp(hover.px + 14, 6, Math.max(6, boxW - tw - 6)) + 'px';
      } else {
        tip.classList.remove('show');
      }
    }
    if (legend) {
      legend.innerHTML = (entry.def.series || []).map((s) =>
        '<button type="button" class="legend-item' + (entry.hidden[s.name] ? ' off' : '') + '" data-series="' + esc(s.name) + '">' +
        '<span class="swatch' + (s.dash ? ' dash' : '') + '" style="background:' + s.color + ';color:' + s.color + '"></span>' + esc(s.name) + '</button>').join('');
      legend.onclick = (ev) => {
        const btn = ev.target.closest('[data-series]');
        if (!btn) return;
        const name = btn.getAttribute('data-series');
        entry.hidden[name] = !entry.hidden[name];
        paintChart(entry);
      };
    }
    const logBtn = $('[data-chart-log]', panel);
    if (logBtn) {
      logBtn.classList.toggle('primary', !!entry.log);
      logBtn.onclick = () => { entry.log = !entry.log; paintChart(entry); };
    }
  }

  function hydrateCharts(root) {
    $$('[data-chart-panel]', root || document).forEach((panel) => {
      const idx = Number(panel.getAttribute('data-chart-panel'));
      const entry = state.charts[idx];
      if (!entry) return;
      const canvas = $('[data-chart-canvas]', panel);
      if (canvas) {
        canvas.addEventListener('mousemove', (ev) => {
          const rect = canvas.getBoundingClientRect();
          entry.hoverX = ev.clientX - rect.left;
          paintChart(entry);
        });
        canvas.addEventListener('mouseleave', () => { entry.hoverX = null; paintChart(entry); });
      }
      if (entry.animate && !REDUCED) {
        entry.animate = false;
        const started = performance.now();
        const step = (now) => {
          const t = clamp((now - started) / 520, 0, 1);
          entry.progress = 1 - Math.pow(1 - t, 3);
          if (!document.body.contains(panel)) return;
          paintChart(entry);
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      } else {
        entry.progress = 1;
        paintChart(entry);
      }
    });
  }

  function drawSpark(canvas, points, color, animate) {
    const pts = cleanPoints(points);
    const { ctx, w, h } = setupCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    if (pts.length < 2) return;
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    pts.forEach((p) => { if (p[0] < xmin) xmin = p[0]; if (p[0] > xmax) xmax = p[0]; if (p[1] < ymin) ymin = p[1]; if (p[1] > ymax) ymax = p[1]; });
    if (xmax === xmin) xmax = xmin + 1;
    if (ymax === ymin) { const d = Math.abs(ymin) > 1e-12 ? Math.abs(ymin) * 0.1 : 1; ymin -= d; ymax += d; }
    const padX = 3, padY = 5;
    const X = (x) => padX + ((x - xmin) / (xmax - xmin)) * (w - padX * 2);
    const Y = (y) => padY + (1 - (y - ymin) / (ymax - ymin)) * (h - padY * 2);
    const paint = (progress) => {
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, w * progress, h); ctx.clip();
      ctx.beginPath();
      pts.forEach((p, i) => { const px = X(p[0]), py = Y(p[1]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); });
      ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.stroke();
      ctx.lineTo(X(pts[pts.length - 1][0]), h); ctx.lineTo(X(pts[0][0]), h); ctx.closePath();
      ctx.globalAlpha = 0.12; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
      ctx.restore();
      if (progress >= 1) {
        const last = pts[pts.length - 1];
        ctx.beginPath(); ctx.arc(X(last[0]), Y(last[1]), 2.4, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
      }
    };
    if (animate && !REDUCED) {
      const started = performance.now();
      const step = (now) => {
        const t = clamp((now - started) / 620, 0, 1);
        if (!document.body.contains(canvas)) return;
        paint(1 - Math.pow(1 - t, 3));
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    } else {
      paint(1);
    }
  }

  // ------------------------------------------------------------------ shared render bits
  const STATUS_LABEL = { live: 'Live', paused: 'Paused', starting: 'Starting', finished: 'Finished', crashed: 'Crashed', stopped: 'Stopped', ended: 'Ended', unknown: 'Unknown' };

  function statusPill(status) {
    const s = status || 'unknown';
    return '<span class="pill ' + esc(s === 'starting' ? 'info' : s) + '"><span class="pdot"></span>' + esc(STATUS_LABEL[s] || s) + '</span>';
  }

  function verdictIcon(level, size) {
    if (level === 'ok') return icon('check', size || 16);
    if (level === 'info') return icon('info', size || 16);
    if (level === 'warning') return icon('alert', size || 16);
    return icon('x', size || 16);
  }

  function severities(findings) {
    const counts = { critical: 0, warning: 0, info: 0 };
    (findings || []).forEach((f) => { if (counts[f.severity] !== undefined) counts[f.severity] += 1; });
    return counts;
  }

  function primarySeries(run) {
    const entries = Object.entries((run && run.series) || {});
    const loss = entries.find(([, s]) => s.role && s.role.loss && !s.role.validation) || entries.find(([, s]) => s.role && s.role.loss);
    return loss || null;
  }

  function primaryMetric(run) {
    const entries = Object.entries((run && run.series) || {});
    const metrics = entries.filter(([, s]) => s.role && s.role.metric);
    return metrics.find(([, s]) => s.role.validation) || metrics[0] || null;
  }

  function emptyState(title, text, actionsHtml, cls) {
    return '<div class="panel"><div class="empty ' + (cls || '') + '"><span class="mark" aria-hidden="true"></span><h3>' + esc(title) + '</h3><p>' + text + '</p>' +
      (actionsHtml ? '<div class="row">' + actionsHtml + '</div>' : '') + '</div></div>';
  }

  function errorPanel(message) {
    return '<div class="panel"><div class="empty"><span class="mark" aria-hidden="true"></span><h3>Something went wrong</h3><p>' + esc(message) + '</p>' +
      '<div class="row"><button class="btn" type="button" data-go-home>Back to runs</button></div></div></div>';
  }

  function bindErrorPanel(root) {
    $$('[data-go-home]', root || document).forEach((btn) => btn.addEventListener('click', () => { location.hash = '#/'; }));
  }
  function ringSvg(score, grade, size, stroke, animate) {
    const s = clamp(Number(score) || 0, 0, 100);
    const r = 50 - stroke / 2;
    const c = 2 * Math.PI * r;
    const target = c * (1 - s / 100);
    const offset = animate && !REDUCED ? c : target;
    return '<svg class="ring" data-grade="' + esc(grade || 'watch') + '" viewBox="0 0 100 100" width="' + size + '" height="' + size + '" aria-hidden="true">' +
      '<circle class="ring-track" cx="50" cy="50" r="' + r + '" stroke-width="' + stroke + '"></circle>' +
      '<circle class="ring-fill" cx="50" cy="50" r="' + r + '" stroke-width="' + stroke + '" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + offset.toFixed(2) + '" data-offset="' + target.toFixed(2) + '" transform="rotate(-90 50 50)"></circle>' +
      '</svg>';
  }

  function settleRings(root) {
    requestAnimationFrame(() => {
      $$('.ring-fill[data-offset]', root || document).forEach((el) => {
        if (el.dataset.done) return;
        el.dataset.done = '1';
        requestAnimationFrame(() => { el.style.strokeDashoffset = el.getAttribute('data-offset'); });
      });
    });
  }

  function countUp(root) {
    $$('[data-count]', root || document).forEach((el) => {
      if (el.dataset.counted) return;
      el.dataset.counted = '1';
      const target = Number(el.getAttribute('data-count'));
      if (!isFinite(target) || REDUCED) { el.textContent = String(target); return; }
      const decimals = Number(el.getAttribute('data-decimals') || 0);
      const started = performance.now();
      const step = (now) => {
        const t = clamp((now - started) / 620, 0, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        el.textContent = (target * eased).toFixed(decimals);
        if (t < 1 && document.body.contains(el)) requestAnimationFrame(step);
        else if (document.body.contains(el)) el.textContent = target.toFixed(decimals);
      };
      requestAnimationFrame(step);
    });
  }

  function gradeColorVar(grade) {
    if (grade === 'healthy') return '--ok';
    if (grade === 'watch') return '--warn';
    if (grade === 'at-risk') return '--brand';
    return '--err';
  }

  function healthOf(run) {
    if (run && run.health && run.health.score !== undefined && run.health.score !== null) {
      return { score: run.health.score, grade: run.health.grade || 'watch', label: run.health.label || '', areas: run.health.areas || [] };
    }
    const counts = (run && run.severity_counts) || {};
    const total = (counts.critical || 0) + (counts.warning || 0) + (counts.info || 0);
    const score = clamp(Math.round(100 - (counts.critical || 0) * 24 - (counts.warning || 0) * 9 - (counts.info || 0) * 2), 0, 100);
    const grade = score >= 90 ? 'healthy' : score >= 70 ? 'watch' : score >= 45 ? 'at-risk' : 'failing';
    const label = { healthy: 'Healthy', watch: 'Minor issues', 'at-risk': 'Needs attention', failing: 'Failing' }[grade];
    return { score: total === 0 ? 100 : score, grade: grade, label: label, areas: [] };
  }

  // ------------------------------------------------------------------ shell: tabs, crumbs, explorer, dock
  const PAGE_META = {
    overview: { title: 'Runs', icon: 'chart', hash: '#/' },
    lint: { title: 'Lint', icon: 'code', hash: '#/lint' },
    assistant: { title: 'Assistant', icon: 'chat', hash: '#/assistant' },
    settings: { title: 'Settings', icon: 'sliders', hash: '#/settings' },
  };

  function docForRoute(r) {
    if (r.name === 'run') {
      const summary = ((state.overview && state.overview.runs) || []).find((x) => x.id === r.id);
      const title = (state.run && state.run.id === r.id && (state.run.script_name || state.run.id)) || (summary && (summary.script_name || summary.id)) || r.id;
      return { key: 'run:' + r.id, title: title, hash: '#/runs/' + encodeURIComponent(r.id), icon: 'file', closable: true };
    }
    const meta = PAGE_META[r.name] || PAGE_META.overview;
    const key = r.name === 'overview' ? 'overview' : r.name;
    return { key: key, title: meta.title, hash: meta.hash, icon: meta.icon, closable: r.name !== 'overview' };
  }

  function routeKey(r) { return docForRoute(r).key; }

  function openTab(doc) {
    if (!doc) return;
    const existing = state.tabs.find((t) => t.key === doc.key);
    if (existing) existing.title = doc.title;
    else state.tabs.push({ key: doc.key, title: doc.title, hash: doc.hash, icon: doc.icon, closable: doc.closable });
    renderTabs();
  }

  function syncTabTitle(key, title) {
    const tab = state.tabs.find((t) => t.key === key);
    if (tab && title && tab.title !== title) { tab.title = title; renderTabs(); }
  }

  function closeTab(key, ev) {
    if (ev) { ev.preventDefault(); ev.stopPropagation(); }
    const idx = state.tabs.findIndex((t) => t.key === key);
    if (idx === -1) return;
    const activeKey = routeKey(parseHash());
    const closed = state.tabs.splice(idx, 1)[0];
    state.closedTabs.push(closed);
    if (state.closedTabs.length > 12) state.closedTabs.shift();
    if (key === activeKey) {
      const next = state.tabs[idx] || state.tabs[idx - 1] || null;
      location.hash = next ? next.hash : PAGE_META.overview.hash;
    } else {
      renderTabs();
    }
  }

  function reopenTab() {
    const closed = state.closedTabs.pop();
    if (!closed) { toast('No closed tabs to reopen'); return; }
    openTab(closed);
    location.hash = closed.hash;
  }

  function renderTabs() {
    const bar = document.getElementById('doc-tabs');
    if (!bar) return;
    const active = routeKey(parseHash());
    bar.innerHTML = state.tabs.map((t) =>
      '<div class="file-tab' + (t.key === active ? ' active' : '') + '" role="presentation">' +
      '<button type="button" role="tab" class="tab-open" aria-selected="' + (t.key === active ? 'true' : 'false') + '" data-tab-open="' + esc(t.key) + '" title="' + esc(t.title) + '">' +
      icon(t.icon || 'file', 13, 'Doc') + '<span>' + esc(t.title) + '</span></button>' +
      '<button type="button" class="tab-close" data-tab-close="' + esc(t.key) + '" aria-label="Close ' + esc(t.title) + '">' + icon('close', 11, 'X') + '</button></div>').join('');
    $$('[data-tab-open]', bar).forEach((btn) => btn.addEventListener('click', () => {
      const tab = state.tabs.find((t) => t.key === btn.getAttribute('data-tab-open'));
      if (tab) location.hash = tab.hash;
    }));
    $$('[data-tab-close]', bar).forEach((btn) => btn.addEventListener('click', (ev) => closeTab(btn.getAttribute('data-tab-close'), ev)));
    const activeBtn = $('.file-tab.active', bar);
    if (activeBtn && activeBtn.scrollIntoView) activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function setActiveNav(kind) {
    const isExplorer = kind === 'overview' || kind === 'run';
    $$('#tree .tools [data-rail]').forEach((b) => {
      const name = b.getAttribute('data-rail');
      const on = (name === 'explorer' && isExplorer) || name === kind;
      b.classList.toggle('blue-glass', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function setCrumbs(parts, extraHtml) {
    const el = document.getElementById('crumbs');
    if (!el) return;
    el.innerHTML = '<button type="button" class="crumb-back" id="crumb-back" aria-label="Back to runs" title="Back to runs">' + icon('arrowLeft', 12, 'Back') + '</button>' +
      (parts || []).map((p, i) =>
        (i > 0 ? '<span class="crumb-sep">›</span>' : '') + (p.href
          ? '<a href="' + p.href + '">' + esc(p.label) + '</a>'
          : (p.icon ? icon(p.icon, 12, 'Doc') : '') + '<span class="crumb-here">' + esc(p.label) + '</span>')).join('') +
      '<span class="spacer"></span>' + (extraHtml || '') + '<span class="live-chip" id="live-chip"></span>';
    const back = document.getElementById('crumb-back');
    if (back) back.addEventListener('click', () => { if (parseHash().name === 'overview') history.back(); else location.hash = '#/'; });
  }

  async function loadOverview(force) {
    if (!state.overview || force) state.overview = await api('/api/overview');
    return state.overview;
  }

  function renderSidebar(overview) {
    if (!overview) return;
    const verEl = document.getElementById('foot-version');
    if (verEl) verEl.textContent = overview.version ? 'v' + overview.version : '';
    const runs = overview.runs || [];
    const activeId = state.current.kind === 'run' ? state.current.id : null;
    const runsBox = document.getElementById('tree-runs');
    if (runsBox) {
      runsBox.innerHTML = runs.length ? runs.slice(0, 40).map((r) => {
        const h = healthOf(r);
        return '<button type="button" class="file-link" data-open-run="' + esc(r.id) + '" aria-pressed="' + (r.id === activeId ? 'true' : 'false') + '" title="' + esc((r.script || r.id) + ' · score ' + h.score + ' · ' + (STATUS_LABEL[r.status] || r.status || '')) + '">' +
          icon('file', 13) + '<span class="f-name">' + esc(r.script_name || r.id) + '</span><span class="f-meta">' + esc(h.score) + '</span></button>';
      }).join('') : '<div class="tree-empty">No runs yet. Start a demo below, or run a training script.</div>';
    }
    const demosBox = document.getElementById('tree-demos');
    if (demosBox) {
      demosBox.innerHTML = (overview.demos || []).map((d) =>
        '<button type="button" class="file-link demo-link" data-demo="' + esc(d.name) + '" title="' + esc(d.blurb) + '">' + icon('play', 12) +
        '<span class="f-name">' + esc(d.name) + '</span></button>').join('');
    }
    const wsPath = document.getElementById('tree-home');
    if (wsPath) wsPath.textContent = overview.home || '';
    const project = document.getElementById('project');
    if (project) {
      $$('[data-open-run]', project).forEach((btn) => btn.addEventListener('click', () => {
        location.hash = '#/runs/' + encodeURIComponent(btn.getAttribute('data-open-run'));
      }));
      $$('.demo-link', project).forEach((btn) => btn.addEventListener('click', () => startDemo(btn)));
    }
    const root = document.getElementById('tree-body');
    if (root) {
      $$('.tree-group', root).forEach((g) => { g.hidden = state.treeCollapsed; });
      $$('[data-folder]', root).forEach((btn) => {
        btn.setAttribute('aria-expanded', state.treeCollapsed ? 'false' : 'true');
        if (btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('click', () => {
          state.treeCollapsed = !state.treeCollapsed;
          renderSidebar(state.overview);
        });
      });
    }
    const liveChip = document.getElementById('live-chip');
    if (liveChip) {
      const live = overview.live || 0;
      liveChip.innerHTML = live ? '<span class="crumb-pill live"><span class="live-dot"></span>' + live + ' live</span>' : '';
    }
  }

  function treeHtml() {
    return '<button type="button" class="project-folder" data-folder="root" aria-expanded="' + (state.treeCollapsed ? 'false' : 'true') + '">' +
        icon('chevronDown', 11) + '<span class="blue-folder"></span><span>Lantas ML</span></button>' +
      '<div class="tree-group" id="tree-runs" role="group" aria-label="Runs"></div>' +
      '<button type="button" class="imports-title" data-folder="demos" aria-expanded="' + (state.treeCollapsed ? 'false' : 'true') + '">' +
        icon('chevronDown', 11) + '<span>Demos</span><i></i></button>' +
      '<div class="tree-group" id="tree-demos" role="group" aria-label="Demos"></div>' +
      '<div class="imports-title"><span>Workspace</span><i></i></div>' +
      '<div class="tree-path" id="tree-home"></div>' +
      '<button type="button" class="import-button" id="tree-launch">' + icon('plus', 13) + '<span>Run a training script…</span></button>';
  }

  // ------------------------------------------------------------------ bottom panel (console / problems / tensors / terminal)
  function dockRun() {
    return state.current.kind === 'run' ? state.run : null;
  }

  function dockProblems() {
    const run = dockRun();
    const items = [];
    if (run) {
      (run.findings || []).forEach((f) => items.push({
        severity: f.severity || 'info', title: f.title || f.check || 'Finding', sub: f.message || '',
        tag: f.variable || (f.step !== null && f.step !== undefined ? 'step ' + fmtNum(f.step, 6) : ''),
        tab: 'findings',
      }));
      ((state.lintData && state.lintData.findings) || []).forEach((f) => items.push({
        severity: f.severity || 'info', title: f.rule || 'lint', sub: f.message || '', tag: 'lint' + (f.line ? ' ' + f.line : ''), tab: 'fixes',
      }));
    } else if (state.current.kind === 'lint' && state.lint) {
      (state.lint.findings || []).forEach((f) => items.push({
        severity: f.severity || 'info', title: f.rule || 'lint', sub: f.message || '', tag: basename(f.file || ''), tab: null,
      }));
    } else if (state.overview) {
      (state.overview.runs || []).forEach((r) => {
        const counts = r.severity_counts || {};
        if ((counts.critical || 0) + (counts.warning || 0) > 0) {
          items.push({
            severity: counts.critical ? 'critical' : 'warning',
            title: (r.script_name || r.id) + ' · ' + healthOf(r).score + '/100',
            sub: (r.verdict && r.verdict.title) || 'Needs attention',
            tag: 'run', tab: null, runId: r.id,
          });
        }
      });
    }
    return items;
  }

  function dockLogs() {
    const run = dockRun();
    if (!run) {
      const ov = state.overview || {};
      const runs = ov.runs || [];
      const now = Date.now() / 1000;
      const lines = [{ ts: now - 30, level: 'info', text: 'Workspace loaded · ' + (ov.home || '~/.lantas/ml') }];
      lines.push({ ts: now - 24, level: 'info', text: runs.length ? runs.length + ' run' + (runs.length === 1 ? '' : 's') + ' recorded · ' + (ov.live || 0) + ' live' : 'No runs yet — start a demo from the Explorer' });
      runs.slice(0, 6).forEach((r) => {
        const counts = r.severity_counts || {};
        const level = r.status === 'crashed' || r.has_crash || counts.critical ? 'errors' : counts.warning ? 'warnings' : 'logs';
        lines.push({ ts: Number(r.started) || now, level: level, text: (r.script_name || r.id) + ' · ' + (STATUS_LABEL[r.status] || r.status || '') + ' · health ' + healthOf(r).score + '/100', tag: 'run' });
      });
      if (state.current.kind === 'lint' && state.lint) {
        lines.push({ ts: now, level: 'info', text: 'mllint found ' + ((state.lint.findings || []).length) + ' finding(s) on this page', tag: 'lint' });
      }
      return lines.sort((a, b) => a.ts - b.ts);
    }
    const out = [];
    (run.events || []).forEach((ev) => {
      const ts = Number(ev.ts || ev.t) || Number(run.started) || Date.now() / 1000;
      if (ev.event === 'crash') out.push({ ts: ts, level: 'errors', text: 'Crash ' + (ev.type || '') + ': ' + (ev.message || ''), tag: 'event' });
      else if (ev.event === 'nonfinite') out.push({ ts: ts, level: 'warnings', text: 'Non-finite tripwire · ' + (ev.variable || '') + ' at step ' + fmtNum(ev.step, 6), tag: 'event' });
      else if (ev.event === 'finished') out.push({ ts: ts, level: 'info', text: 'Finished at step ' + fmtNum(ev.step, 6), tag: 'event' });
      else if (ev.event === 'stop_requested') out.push({ ts: ts, level: 'warnings', text: 'Stop requested', tag: 'event' });
      else if (ev.event === 'paused') out.push({ ts: ts, level: 'info', text: 'Sampling paused', tag: 'event' });
      else if (ev.event === 'resumed') out.push({ ts: ts, level: 'info', text: 'Sampling resumed', tag: 'event' });
      else if (ev.event === 'lifecycle' || ev.event === 'start') out.push({ ts: ts, level: 'info', text: 'Run started · ' + (run.script_name || run.id), tag: 'event' });
      else if (ev.event === 'where') out.push({ ts: ts, level: 'logs', text: 'Profile sample · ' + fmtInt(ev.samples) + ' stacks, ' + fmtDur(ev.seconds), tag: 'event' });
    });
    const raw = String(state.output || '').split(/\r?\n/).filter((line) => line.trim().length);
    if (raw.length) {
      const started = Number(run.started) || Date.now() / 1000;
      const dur = Number(run.duration) || 0;
      raw.forEach((line, i) => {
        let level = 'logs';
        if (/traceback|error|exception|\bnan\b|\binf\b/i.test(line)) level = 'errors';
        else if (/warn|mirror|suspicious|stale/i.test(line)) level = 'warnings';
        else if (/^lantas|^\[run\]|^running|^started|^finished|^done/i.test(line)) level = 'info';
        out.push({ ts: started + dur * ((i + 1) / (raw.length + 1)), level: level, text: line.replace(/\s+$/, ''), tag: 'stdout' });
      });
    }
    if (run.status === 'live' || run.status === 'starting') {
      const step = run.step !== null && run.step !== undefined ? fmtNum(run.step, 6) : '–';
      const loss = primarySeries(run);
      const pts = loss && loss[1] && loss[1].points ? loss[1].points : [];
      const lastLoss = pts.length ? fmtNum(pts[pts.length - 1][1], 4) : null;
      out.push({ ts: Date.now() / 1000, level: 'info', text: 'live · step ' + step + (lastLoss !== null ? ' · ' + loss[0] + ' ' + lastLoss : '') + (run.paused ? ' · paused' : ''), tag: 'live' });
    }
    out.sort((a, b) => a.ts - b.ts);
    return out.length ? out.slice(-140) : [{ ts: Number(run.started) || Date.now() / 1000, level: 'info', text: (run.script_name || run.id) + ' · ' + (STATUS_LABEL[run.status] || run.status || 'no output recorded'), tag: 'run' }];
  }

  function dockBodyHtml() {
    const dock = state.dock;
    const run = dockRun();
    if (dock.tab === 'problems') {
      const items = dockProblems();
      if (!items.length) return '<div class="dock-empty">No problems right now. Open a run to see its findings, or scan code on the Lint page.</div>';
      return '<div class="dock-list">' + items.slice(0, 90).map((it) => {
        const tag = it.tab ? ' data-dock-goto="' + esc(it.tab) + '"' : (it.runId ? ' data-dock-run="' + esc(it.runId) + '"' : '');
        return '<button type="button" class="dock-item ' + esc(it.severity) + '"' + tag + '><span class="d-dot" aria-hidden="true"></span>' +
          '<span class="d-body"><b>' + esc(it.title) + '</b><small>' + esc(it.sub) + '</small></span>' +
          (it.tag ? '<span class="d-kind">' + esc(it.tag) + '</span>' : '') + '</button>';
      }).join('') + '</div>';
    }
    if (dock.tab === 'tensors') {
      const tensors = (run && run.tensors) || [];
      if (!tensors.length) return '<div class="dock-empty">No tensors sampled for this view. Open a run with tensor probes or hooked PyTorch layers, then check Tensors again.</div>';
      return '<div class="dock-list">' + tensors.map((t) => {
        const s = t.stats || {};
        const bits = [];
        if (s.l2 !== undefined) bits.push('l2 ' + fmtNum(s.l2, 4));
        if (s.std !== undefined) bits.push('std ' + fmtNum(s.std, 4));
        if (s.zero_frac !== undefined) bits.push('zeros ' + Math.round(100 * s.zero_frac) + '%');
        if (s.nan) bits.push('nan ' + fmtInt(s.nan));
        if (s.inf) bits.push('inf ' + fmtInt(s.inf));
        return '<button type="button" class="dock-item info" data-dock-goto="layers"><span class="d-dot" aria-hidden="true"></span>' +
          '<span class="d-body"><b>' + esc(t.name) + '</b><small>' + esc(JSON.stringify(t.shape)) + (t.dtype ? ' · ' + esc(t.dtype) : '') + (bits.length ? ' · ' + esc(bits.join(' · ')) : '') + '</small></span>' +
          '<span class="d-kind">' + esc(t.role || 'tensor') + '</span></button>';
      }).join('') + '</div>';
    }
    if (dock.tab === 'terminal') {
      const text = run ? (state.output || '') : '';
      const hint = '# Run a script from Explorer or the play button. Its captured output appears here.\n$ lantas-ml app\n$ lantas-ml demo diverging --run\n$ lantas-ml lint .\n$ lantas-ml verify latest';
      return '<div class="dock-term-bar"><span>' + (run ? 'output.log · ' + esc(run.id) : 'terminal · lantas-ml') + '</span><span class="spacer"></span>' +
        (run && text ? '<button type="button" class="dock-copy" id="dock-copy">' + icon('copy', 11) + ' Copy</button>' : '') + '</div>' +
        '<pre class="dock-term" id="dock-term">' + esc(run ? (text || 'No captured output yet. Runs started from a terminal print to that terminal; runs started here write output.log.') : hint) + '</pre>';
    }
    const logs = dockLogs();
    const q = dock.filter.trim().toLowerCase();
    const levels = dock.levels;
    const shown = logs.filter((l) => levels[l.level] !== false && (!q || (l.text + ' ' + (l.tag || '')).toLowerCase().indexOf(q) !== -1));
    const chips = [['logs', 'Logs'], ['errors', 'Errors'], ['warnings', 'Warnings'], ['info', 'Info']].map((c) =>
      '<button type="button" data-dock-level="' + c[0] + '" aria-pressed="' + (levels[c[0]] !== false ? 'true' : 'false') + '"><i>✓</i>' + esc(c[1]) + '</button>').join('');
    return '<div class="filter"><label>' + icon('search', 12) + '<input id="dock-filter" type="text" placeholder="Filter console" autocomplete="off" spellcheck="false" value="' + esc(dock.filter) + '" aria-label="Filter console"></label>' +
      '<div class="levels">' + chips + '</div></div>' +
      '<div class="log-scroll" id="log-scroll" role="log" aria-label="Console output">' +
      (shown.length ? shown.map((l) => '<p class="log-line ' + esc(l.level) + '"><time>' + esc(clock(l.ts)) + '</time><span class="log-msg">' + esc(l.text) + '</span>' + (l.tag ? '<span class="log-tag">' + esc(l.tag) + '</span>' : '') + '</p>').join('')
        : '<div class="dock-empty">No log lines match this filter.</div>') + '</div>';
  }

  function renderDock() {
    const tabsEl = document.getElementById('dock-tabs');
    const out = document.getElementById('output');
    if (!tabsEl || !out) return;
    const active = document.activeElement;
    const typing = !!(active && active.id === 'dock-filter');
    let caret = null;
    if (typing) { try { caret = active.selectionStart; } catch (err) { caret = null; } }
    const dock = state.dock;
    const run = dockRun();
    const problems = dockProblems().length;
    const tensors = (run && run.tensors) ? run.tensors.length : 0;
    const tabList = [
      ['console', 'Console', 'terminal', null],
      ['problems', 'Problems', 'alert', problems],
      ['tensors', 'Tensors', 'layers', tensors],
      ['terminal', 'Terminal', 'code', null],
    ];
    tabsEl.innerHTML = tabList.map((t) =>
      '<button type="button" role="tab" data-dock-tab="' + t[0] + '" aria-pressed="' + (dock.tab === t[0] ? 'true' : 'false') + '" aria-selected="' + (dock.tab === t[0] ? 'true' : 'false') + '">' +
      icon(t[2], 13) + '<span>' + t[1] + '</span>' + (t[3] ? '<span class="panel-count">' + t[3] + '</span>' : '') + '</button>').join('');
    const ws = document.getElementById('workspace');
    if (ws) ws.classList.toggle('dock-closed', !dock.open);
    const toggle = document.getElementById('toggle-output');
    if (toggle) toggle.setAttribute('aria-expanded', dock.open ? 'true' : 'false');
    out.innerHTML = dock.open ? dockBodyHtml() : '';
    $$('[data-dock-tab]', tabsEl).forEach((btn) => btn.addEventListener('click', () => {
      state.dock.tab = btn.getAttribute('data-dock-tab');
      if (!state.dock.open) state.dock.open = true;
      renderDock();
    }));
    if (dock.open) {
      $$('[data-dock-level]', out).forEach((btn) => btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-dock-level');
        state.dock.levels[key] = state.dock.levels[key] === false;
        renderDock();
      }));
      const filter = document.getElementById('dock-filter');
      if (filter) filter.addEventListener('input', () => { state.dock.filter = filter.value; renderDock(); });
      if (typing && filter) { filter.focus(); if (caret !== null) { try { filter.setSelectionRange(caret, caret); } catch (err) { /* ignore */ } } }
      const scroll = document.getElementById('log-scroll');
      if (scroll && dock.tab === 'console') scroll.scrollTop = scroll.scrollHeight;
      $$('[data-dock-goto]', out).forEach((btn) => btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-dock-goto');
        if (run && RUN_TABS.indexOf(tab) !== -1) { switchRunTab(tab); return; }
        if (!run) { toast('Open a run to jump to ' + tab); }
      }));
      $$('[data-dock-run]', out).forEach((btn) => btn.addEventListener('click', () => { location.hash = '#/runs/' + encodeURIComponent(btn.getAttribute('data-dock-run')); }));
      out.querySelectorAll('.dock-item:not([data-dock-goto]):not([data-dock-run])').forEach((b) => { b.disabled = true; b.style.cursor = 'default'; });
      const copy = document.getElementById('dock-copy');
      if (copy) copy.addEventListener('click', () => copyText(state.output || ''));
    }
  }

  async function copyText(text) {
    if (!text) return;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (err) { ok = false; }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      document.body.removeChild(ta);
    }
    toast(ok ? 'Copied' : 'Could not copy automatically', ok ? '' : 'warn');
  }

  async function startDemo(btn) {
    const name = btn.getAttribute('data-demo') || btn.getAttribute('data-demo-inline');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await api('/api/run', { method: 'POST', body: { demo: name } });
      state.pids[res.id] = res.pid;
      toast('Started demo run: ' + name);
      document.body.classList.remove('side-open');
      if (location.hash === '#/runs/' + res.id) showRun(res.id, res.pid); else location.hash = '#/runs/' + res.id;
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  }

  // ------------------------------------------------------------------ overview page
  function overviewCounts(runs) {
    const flagged = runs.filter((r) => {
      const c = r.severity_counts || {};
      const h = healthOf(r);
      return (c.critical || 0) + (c.warning || 0) > 0 || h.grade === 'at-risk' || h.grade === 'failing' || r.has_crash;
    }).length;
    const live = runs.filter((r) => r.status === 'live' || r.status === 'starting').length;
    const clean = runs.filter((r) => {
      const c = r.severity_counts || {};
      return r.status !== 'live' && r.status !== 'starting' && !(c.critical || 0) && !(c.warning || 0) && !r.has_crash;
    }).length;
    const scores = runs.map((r) => healthOf(r).score).filter((s) => typeof s === 'number');
    const mean = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
    return { flagged: flagged, live: live, clean: clean, mean: mean, total: runs.length };
  }

  function statCard(label, valueHtml, sub, tone) {
    return '<div class="stat"><div class="label">' + esc(label) + '</div><div class="value ' + (tone || '') + '">' + valueHtml + '</div>' +
      (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>';
  }

  function overviewStatsHtml(overview) {
    const runs = overview.runs || [];
    const c = overviewCounts(runs);
    const meanTone = c.mean === null ? '' : c.mean >= 90 ? 'ok' : c.mean >= 70 ? 'warn' : 'err';
    return statCard('Runs recorded', '<span data-count="' + c.total + '">' + c.total + '</span>', c.clean + ' clean · ' + c.flagged + ' need attention') +
      statCard('Live now', '<span data-count="' + c.live + '">' + c.live + '</span>', c.live ? 'streaming in real time' : 'nothing training right now', c.live ? 'info' : '') +
      statCard('Needs attention', '<span data-count="' + c.flagged + '">' + c.flagged + '</span>', c.flagged ? 'runs with critical or warning findings' : 'all clear', c.flagged ? 'warn' : 'ok') +
      statCard('Mean health score', c.mean === null ? '–' : '<span data-count="' + c.mean + '">' + c.mean + '</span>', c.mean === null ? 'no scored runs yet' : 'across ' + c.total + ' run' + (c.total !== 1 ? 's' : ''), meanTone);
  }

  async function showOverview() {
    if (state.current.kind === 'run') closeStream();
    state.current = { kind: 'overview', id: null };
    setActiveNav('overview');
    openTab(docForRoute({ name: 'overview' }));
    setCrumbs([{ label: 'Lantas ML' }, { label: 'Runs', icon: 'chart' }]);
    view().innerHTML = '<div class="loading-line"><span class="spinner"></span> Loading runs…</div>';
    renderDock();
    let overview;
    try { overview = await loadOverview(true); } catch (err) { view().innerHTML = errorPanel(err.message); bindErrorPanel(view()); return; }
    if (state.current.kind !== 'overview') return;
    renderSidebar(overview);
    renderOverviewPage(overview, true);
  }

  function renderOverviewPage(overview, animate) {
    const demos = overview.demos || [];
    const demoIcons = { healthy: 'check', diverging: 'chart', silent_bug: 'target' };
    view().innerHTML = '<div class="page">' +
      '<div class="page-head"><div><div class="eyebrow">workspace / runs</div><h1>Training runs</h1>' +
      '<div class="page-sub">Every run Lantas ML Debugger has watched on this machine. Each one gets a health score, a ranked diagnosis and a fix you can verify.</div></div>' +
      '<div class="page-actions"><button class="btn" id="refresh-runs" type="button">' + icon('refresh', 14) + ' Refresh</button>' +
      '<button class="btn primary" id="new-run-btn-2" type="button">' + icon('plus', 14) + ' New run</button></div></div>' +
      '<div class="stat-grid" id="overview-stats">' + overviewStatsHtml(overview) + '</div>' +
      (demos.length ? '<div class="demo-strip">' + demos.map((d) =>
        '<button type="button" class="demo-card" data-demo-inline="' + esc(d.name) + '" title="' + esc(d.blurb) + '">' +
        '<span class="demo-icon">' + icon(demoIcons[d.name] || 'play', 15) + '</span>' +
        '<span class="demo-copy"><h3>Run the ' + esc(d.name) + ' demo</h3><p>' + esc(d.blurb) + '</p></span>' +
        '<span class="demo-go">' + icon('chevron', 15) + '</span></button>').join('') + '</div>' : '') +
      '<div id="overview-body"></div></div>';
    state.sparkAnim = new Set();
    renderOverviewBody(animate);
    const nb = document.getElementById('new-run-btn-2');
    if (nb) nb.addEventListener('click', openLauncher);
    const rf = document.getElementById('refresh-runs');
    if (rf) rf.addEventListener('click', async () => {
      rf.disabled = true;
      try { const ov = await loadOverview(true); renderSidebar(ov); if (state.current.kind === 'overview') renderOverviewPage(ov, true); } catch (err) { toast(err.message, 'error'); rf.disabled = false; }
    });
    $$('[data-demo-inline]', view()).forEach((btn) => btn.addEventListener('click', () => startDemo(btn)));
    countUp($('#overview-stats'));
    renderDock();
  }

  function filteredRuns() {
    const runs = (state.overview && state.overview.runs) || [];
    const q = state.overviewQuery.trim().toLowerCase();
    return runs.filter((r) => {
      const c = r.severity_counts || {};
      const h = healthOf(r);
      const flagged = (c.critical || 0) + (c.warning || 0) > 0 || h.grade === 'at-risk' || h.grade === 'failing' || r.has_crash;
      const live = r.status === 'live' || r.status === 'starting';
      if (state.overviewFilter === 'flagged' && !flagged) return false;
      if (state.overviewFilter === 'clean' && (flagged || live)) return false;
      if (state.overviewFilter === 'live' && !live) return false;
      if (q) {
        const hay = ((r.script_name || '') + ' ' + (r.script || '') + ' ' + (r.id || '') + ' ' + ((r.verdict && r.verdict.title) || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderOverviewBody(animateSpark) {
    const box = document.getElementById('overview-body');
    if (!box || !state.overview) return;
    const runs = state.overview.runs || [];
    const c = overviewCounts(runs);
    const visible = filteredRuns();
    const seg = (id, label, count) => '<button type="button" class="seg-btn' + (state.overviewFilter === id ? ' active' : '') + '" data-filter="' + id + '">' + esc(label) + '<span class="seg-count">' + count + '</span></button>';
    let html = '<div class="toolbar"><div class="segmented" role="tablist">' +
      seg('all', 'All', c.total) + seg('flagged', 'Needs attention', c.flagged) + seg('clean', 'Clean', c.clean) + seg('live', 'Live', c.live) + '</div>' +
      '<div class="search-field">' + icon('search', 14) + '<input id="run-search" type="text" placeholder="Filter by script or path" autocomplete="off" spellcheck="false" value="' + esc(state.overviewQuery) + '" aria-label="Filter runs"></div></div>';
    if (!runs.length) {
      html += emptyState('No runs yet', 'Run one of the demos above, or start your own training script. Lantas watches it live, explains what went wrong, and verifies the fix.',
        ['healthy', 'diverging', 'silent_bug'].map((n) => '<button class="btn" type="button" data-demo-inline="' + n + '">' + icon('play', 11) + ' Run ' + n + '</button>').join(''));
    } else if (!visible.length) {
      html += '<div class="panel"><div class="empty"><span class="mark" aria-hidden="true"></span><h3>No runs match</h3><p>Try another filter or clear the search.</p></div></div>';
    } else {
      html += '<div class="run-list">' + visible.map((r, i) => runCard(r, i)).join('') + '</div>';
    }
    box.innerHTML = html;
    $$('.seg-btn', box).forEach((btn) => btn.addEventListener('click', () => {
      state.overviewFilter = btn.getAttribute('data-filter');
      renderOverviewBody(false);
    }));
    const search = $('#run-search', box);
    if (search) search.addEventListener('input', () => {
      state.overviewQuery = search.value;
      renderOverviewBody(false);
      const again = $('#run-search');
      if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
    $$('[data-demo-inline]', box).forEach((btn) => btn.addEventListener('click', () => startDemo(btn)));
    $$('canvas.spark', box).forEach((canvas) => {
      const info = state.sparkInfo && state.sparkInfo[canvas.getAttribute('data-run')];
      if (!info) return;
      const animate = !state.sparkAnim.has(canvas.getAttribute('data-run'));
      state.sparkAnim.add(canvas.getAttribute('data-run'));
      drawSpark(canvas, info.points, info.color, animate && animateSpark !== false);
    });
    settleRings(box);
  }

  function runCard(r, index) {
    const counts = r.severity_counts || {};
    const h = healthOf(r);
    const grade = h.grade || 'watch';
    const color = cssVar(gradeColorVar(grade), '#8fb39b');
    state.sparkInfo = state.sparkInfo || {};
    state.sparkInfo[r.id] = { points: r.spark || [], color: color };
    let badges = '';
    if (counts.critical) badges += '<span class="count-badge critical">' + counts.critical + ' critical</span>';
    if (counts.warning) badges += '<span class="count-badge warning">' + counts.warning + ' warning' + (counts.warning !== 1 ? 's' : '') + '</span>';
    if (counts.info) badges += '<span class="count-badge info">' + counts.info + ' note' + (counts.info !== 1 ? 's' : '') + '</span>';
    if (!badges) badges = '<span class="count-badge ' + (r.has_crash ? 'critical' : 'ok') + '">' + (r.has_crash ? 'crashed' : 'clean') + '</span>';
    const status = r.status || 'unknown';
    const animateRing = !state.sparkAnim.has(r.id + ':ring');
    state.sparkAnim.add(r.id + ':ring');
    return '<a class="run-card reveal' + (index < 14 ? '' : ' no-stagger') + '" style="--i:' + index + '" href="#/runs/' + encodeURIComponent(r.id) + '" data-run-link="' + esc(r.id) + '">' +
      '<span class="rc-ring">' + ringSvg(h.score, grade, 44, 4, animateRing) + '<span>' + esc(h.score) + '</span></span>' +
      '<div class="rc-main"><div class="rc-name-row"><span class="rc-name">' + esc(r.script_name || r.id) + '</span>' + statusPill(status) + '</div>' +
      '<div class="rc-path">' + esc(r.script || r.id) + '</div>' +
      '<div class="rc-verdict">' + esc((r.verdict && r.verdict.title) || '') + (r.verdict && r.verdict.detail ? ' — ' + esc(r.verdict.detail) : '') + '</div></div>' +
      '<div class="rc-spark"><canvas class="spark" data-run="' + esc(r.id) + '" aria-hidden="true"></canvas></div>' +
      '<div class="rc-side"><div class="rc-badges">' + badges + '</div>' +
      '<div class="rc-meta">step ' + esc(fmtNum(r.step, 6)) + ' · ' + esc(fmtDur(r.duration)) + ' · ' + esc(timeAgo(r.started)) + '</div></div></a>';
  }

  function updateOverviewLive(overview) {
    renderSidebar(overview);
    if (state.current.kind !== 'overview') return;
    if (isEditable(document.activeElement)) return;
    const runsBox = document.getElementById('overview-body');
    if (!runsBox) { renderOverviewPage(overview, false); return; }
    const stats = document.getElementById('overview-stats');
    const prev = state.overview;
    state.overview = overview;
    const sig = (ov) => JSON.stringify((ov.runs || []).map((r) => [r.id, r.status, r.step, r.health && r.health.score, (r.severity_counts || {}).critical, (r.severity_counts || {}).warning, r.duration]));
    if (prev && sig(prev) === sig(overview)) return;
    if (stats) stats.innerHTML = overviewStatsHtml(overview);
    renderOverviewBody(false);
  }

  // ------------------------------------------------------------------ launcher modal
  function openLauncher() {
    const root = document.getElementById('modal-root');
    const overview = state.overview || { demos: [], default_dir: '' };
    state.modalOpen = true;
    closeDemoMenu();
    root.innerHTML =
      '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true" aria-label="Start a new run">' +
      '<div class="modal-head"><h2>Start a new run</h2><button class="icon-btn" type="button" data-close-modal aria-label="Close">' + icon('close', 18) + '</button></div>' +
      '<div class="modal-body">' +
      '<div class="field"><label for="launch-script">Training script</label>' +
      '<div class="row"><input class="grow" id="launch-script" type="text" placeholder="/path/to/train.py" autocomplete="off" spellcheck="false">' +
      '<button class="btn" id="launch-browse" type="button">' + icon('folder', 14) + ' Browse</button></div>' +
      '<div class="hint">Lantas runs the script with <code>auto_track()</code> injected in memory. The file on disk is never changed by running it.</div></div>' +
      '<div class="field"><label for="launch-args">Script arguments <span class="faint">(optional)</span></label>' +
      '<input id="launch-args" type="text" placeholder="--epochs 10 --lr 0.001" autocomplete="off" spellcheck="false"></div>' +
      '<div id="launch-browser"></div>' +
      '<div class="side-label" style="padding:14px 0 7px">Or run a demo</div>' +
      '<div class="quick-demos">' + (overview.demos || []).map((d) =>
        '<button type="button" class="btn sm" data-launch-demo="' + esc(d.name) + '" title="' + esc(d.blurb) + '">' + icon('play', 10) + ' ' + esc(d.name) + '</button>').join('') + '</div>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn ghost" type="button" data-close-modal>Cancel</button>' +
      '<button class="btn primary" id="launch-go" type="button">' + icon('play', 11) + ' Run with Lantas</button></div>' +
      '</div></div>';
    const close = () => { root.innerHTML = ''; state.modalOpen = false; document.removeEventListener('keydown', onKey); };
    const onKey = (ev) => { if (ev.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    $$('[data-close-modal]', root).forEach((el) => el.addEventListener('click', (ev) => { if (ev.target === el || el.tagName === 'BUTTON') close(); }));
    const input = $('#launch-script', root);
    input.focus();
    let browsePath = overview.default_dir || '';
    async function browse(path) {
      const box = $('#launch-browser', root);
      box.innerHTML = '<div class="browser"><div class="browser-path"><span>loading…</span></div></div>';
      let data;
      try { data = await api('/api/browse?path=' + encodeURIComponent(path || '')); } catch (err) { box.innerHTML = ''; toast(err.message, 'error'); return; }
      browsePath = data.path;
      let rows = '';
      if (data.parent) rows += '<button type="button" class="browser-row" data-browse-dir="' + esc(data.parent) + '">' + icon('up', 15) + ' ..</button>';
      rows += data.entries.map((e) => e.is_dir
        ? '<button type="button" class="browser-row" data-browse-dir="' + esc(e.path) + '">' + icon('folder', 15) + ' ' + esc(e.name) + '</button>'
        : '<button type="button" class="browser-row py" data-pick-file="' + esc(e.path) + '">' + icon('file', 15) + ' ' + esc(e.name) + '</button>').join('');
      if (!data.entries.length) rows += '<div class="browser-row faint" style="cursor:default">No folders or .py files here</div>';
      box.innerHTML = '<div class="browser"><div class="browser-path">' + icon('folder', 13) + '<span title="' + esc(data.path) + '">' + esc(data.path) + '</span></div>' + rows + '</div>';
      $$('[data-browse-dir]', box).forEach((b) => b.addEventListener('click', () => browse(b.getAttribute('data-browse-dir'))));
      $$('[data-pick-file]', box).forEach((b) => b.addEventListener('click', () => { input.value = b.getAttribute('data-pick-file'); input.focus(); }));
    }
    $('#launch-browse', root).addEventListener('click', () => browse(browsePath || input.value.trim()));
    $$('[data-launch-demo]', root).forEach((btn) => btn.addEventListener('click', async () => {
      const name = btn.getAttribute('data-launch-demo');
      btn.disabled = true;
      try {
        const res = await api('/api/run', { method: 'POST', body: { demo: name } });
        state.pids[res.id] = res.pid;
        close();
        toast('Started demo run: ' + name);
        if (location.hash === '#/runs/' + res.id) showRun(res.id, res.pid); else location.hash = '#/runs/' + res.id;
      } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
    }));
    const go = async () => {
      const script = input.value.trim();
      if (!script) { input.focus(); toast('Choose a training script first', 'warn'); return; }
      const btn = $('#launch-go', root);
      btn.disabled = true;
      try {
        const res = await api('/api/run', { method: 'POST', body: { script: script, args: $('#launch-args', root).value.trim() } });
        state.pids[res.id] = res.pid;
        close();
        toast('Started ' + basename(script));
        if (location.hash === '#/runs/' + res.id) showRun(res.id, res.pid); else location.hash = '#/runs/' + res.id;
      } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
    };
    $('#launch-go', root).addEventListener('click', go);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
  }

  // ------------------------------------------------------------------ command palette
  function paletteItems() {
    const items = [];
    const add = (kind, ico, title, sub, fn) => items.push({ kind: kind, ico: ico, title: title, sub: sub || '', run: fn });
    add('Page', 'chart', 'Runs', 'All training runs on this machine', () => { location.hash = '#/'; });
    add('Page', 'code', 'Lint', 'Static checks for training code', () => { location.hash = '#/lint'; });
    add('Page', 'chat', 'Assistant', 'Ask about any run', () => { location.hash = '#/assistant'; });
    add('Page', 'sliders', 'Settings', 'Detection, AI assistant and data', () => { location.hash = '#/settings'; });
    add('Action', 'plus', 'New run', 'Launch a training script or a demo', openLauncher);
    add('Action', 'home', 'Open Lantas home page', 'The public home page and docs', () => { location.href = '../lantasml.html'; });
    add('Action', 'refresh', 'Refresh runs', 'Reload the run list', async () => { try { const ov = await loadOverview(true); renderSidebar(ov); if (state.current.kind === 'overview') renderOverviewPage(ov, false); } catch (err) { toast(err.message, 'error'); } });
    ((state.overview && state.overview.demos) || []).forEach((d) => {
      add('Demo', 'play', 'Run the ' + d.name + ' demo', d.blurb, async () => {
        try {
          const res = await api('/api/run', { method: 'POST', body: { demo: d.name } });
          state.pids[res.id] = res.pid;
          toast('Started demo run: ' + d.name);
          if (location.hash === '#/runs/' + res.id) showRun(res.id, res.pid); else location.hash = '#/runs/' + res.id;
        } catch (err) { toast(err.message, 'error'); }
      });
    });
    if (state.current.kind === 'run' && state.run) {
      const id = state.run.id;
      add('Action', 'refresh', 'Re-run and verify', 'Check that the fix removed the findings', runVerify);
      add('Action', 'list', 'Open findings', 'Jump to the Findings tab', () => switchRunTab('findings'));
      add('Action', 'code', 'Open code and fixes', 'Jump to the Code & Fixes tab', () => switchRunTab('fixes'));
      add('Action', 'chat', 'Ask about this run', 'Jump to the Assistant tab for ' + (state.run.script_name || id), () => switchRunTab('assistant'));
    }
    ((state.overview && state.overview.runs) || []).forEach((r) => {
      const h = healthOf(r);
      add('Run', 'chart', r.script_name || r.id, (r.script || r.id) + ' · ' + (STATUS_LABEL[r.status] || r.status || '') + ' · score ' + h.score, () => { location.hash = '#/runs/' + encodeURIComponent(r.id); });
    });
    const q = (state.palette.query || '').trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => (it.title + ' ' + it.sub + ' ' + it.kind).toLowerCase().indexOf(q) !== -1);
  }

  function openPalette() {
    state.palette.open = true;
    state.palette.query = '';
    state.palette.index = 0;
    const root = document.getElementById('palette-root');
    root.innerHTML = '<div class="palette-backdrop" data-palette-close><div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">' +
      '<div class="palette-head">' + icon('search', 16) +
      '<input class="palette-input" id="palette-input" type="text" placeholder="Search runs, pages and actions…" autocomplete="off" spellcheck="false" aria-label="Search">' +
      '<kbd>Esc</kbd></div><div class="palette-list" id="palette-list"></div>' +
      '<div class="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> open</span><span><kbd>Esc</kbd> close</span></div></div></div>';
    const input = $('#palette-input', root);
    renderPalette();
    input.focus();
    input.addEventListener('input', () => { state.palette.query = input.value; state.palette.index = 0; renderPalette(); });
    $('[data-palette-close]', root).addEventListener('mousedown', (ev) => { if (ev.target === ev.currentTarget) closePalette(); });
  }

  function closePalette() {
    state.palette.open = false;
    const root = document.getElementById('palette-root');
    if (root) root.innerHTML = '';
  }

  function renderPalette() {
    const list = document.getElementById('palette-list');
    if (!list) return;
    const items = paletteItems();
    state.palette.items = items;
    if (state.palette.index >= items.length) state.palette.index = Math.max(0, items.length - 1);
    if (!items.length) { list.innerHTML = '<div class="palette-empty">Nothing matches that search.</div>'; return; }
    list.innerHTML = items.map((it, i) =>
      '<button type="button" class="palette-item' + (i === state.palette.index ? ' active' : '') + '" data-palette-index="' + i + '">' +
      '<span class="pi-ico">' + icon(it.ico, 13) + '</span>' +
      '<span class="pi-main">' + esc(it.title) + (it.sub ? '<div class="pi-sub">' + esc(it.sub) + '</div>' : '') + '</span>' +
      '<span class="pi-kind">' + esc(it.kind) + '</span></button>').join('');
    $$('[data-palette-index]', list).forEach((btn) => {
      btn.addEventListener('mousemove', () => {
        const idx = Number(btn.getAttribute('data-palette-index'));
        if (state.palette.index !== idx) { state.palette.index = idx; highlightPalette(); }
      });
      btn.addEventListener('click', () => runPaletteItem(Number(btn.getAttribute('data-palette-index'))));
    });
  }

  function highlightPalette() {
    const list = document.getElementById('palette-list');
    if (!list) return;
    $$('.palette-item', list).forEach((btn, i) => btn.classList.toggle('active', i === state.palette.index));
    const active = $('.palette-item.active', list);
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
  }

  function runPaletteItem(index) {
    const item = state.palette.items[index];
    if (!item) return;
    closePalette();
    try { item.run(); } catch (err) { toast(err.message, 'error'); }
  }

  // ------------------------------------------------------------------ run page
  const RUN_TABS = ['overview', 'findings', 'layers', 'fixes', 'output', 'assistant'];

  async function showRun(id, pidHint) {
    if (state.current.kind === 'run' && state.current.id === id && state.run) return;
    closeStream();
    const parsed = parseHash();
    state.tab = parsed.name === 'run' && parsed.id === id && RUN_TABS.indexOf(parsed.tab) !== -1 ? parsed.tab : 'overview';
    state.current = { kind: 'run', id: id };
    state.run = null; state.lintData = null; state.verify = null; state.verifyRunning = false; state.verifyAfterId = null;
    state.output = null; state.failedMessage = null; state.findingsFilter = 'all';
    state.charts = [];
    setActiveNav('run');
    openTab(docForRoute({ name: 'run', id: id }));
    setCrumbs([{ label: 'Lantas ML', href: '#/' }, { label: 'runs', href: '#/' }, { label: id, icon: 'file' }]);
    view().innerHTML = '<div class="loading-line"><span class="spinner"></span> Loading run…</div>';
    renderDock();
    let snap = null;
    let lastErr = null;
    try { snap = await api('/api/runs/' + encodeURIComponent(id)); } catch (err) {
      lastErr = err;
      if (pidHint || state.pids[id]) {
        for (let i = 0; i < 12 && !snap; i++) {
          await new Promise((r) => setTimeout(r, 250));
          try { snap = await api('/api/runs/' + encodeURIComponent(id)); } catch (err2) { lastErr = err2; if (err2.message.indexOf('not found') === -1) break; }
        }
      }
    }
    if (state.current.kind !== 'run' || state.current.id !== id) return;
    if (!snap) { view().innerHTML = errorPanel(lastErr ? lastErr.message : 'Run not found'); bindErrorPanel(view()); renderTabs(); return; }
    state.run = snap;
    chatState(snap.id);
    syncTabTitle('run:' + snap.id, snap.script_name || snap.id);
    setCrumbs([{ label: 'Lantas ML', href: '#/' }, { label: 'runs', href: '#/' }, { label: snap.script_name || snap.id, icon: 'file' }], statusPill(snap.paused && snap.status === 'live' ? 'paused' : snap.status));
    if (state.overview) renderSidebar(state.overview);
    renderRunPage();
    if (snap.status === 'live' || snap.status === 'starting') {
      attachStream(snap.id, pidHint || state.pids[snap.id]);
    } else {
      await loadRunExtras(snap.id);
      if (state.current.kind === 'run' && state.current.id === snap.id && state.run) {
        updateRunHeader();
        if (state.tab !== 'assistant') renderRunTab();
      }
    }
  }

  async function loadRunExtras(id) {
    try {
      const [lintData, verifyState, output] = await Promise.all([
        api('/api/runs/' + encodeURIComponent(id) + '/lint'),
        api('/api/runs/' + encodeURIComponent(id) + '/verify'),
        api('/api/runs/' + encodeURIComponent(id) + '/output'),
      ]);
      if (!state.run || state.run.id !== id) return;
      state.lintData = lintData;
      state.output = output.text || '';
      if (verifyState.status === 'done' && verifyState.result) {
        state.verify = verifyState.result;
        state.verifyRunning = false;
      } else if (verifyState.status === 'running') {
        state.verifyRunning = true;
        state.verifyAfterId = verifyState.after_id;
        startVerifyPoll(id);
      }
      renderDock();
    } catch (err) { /* extras are optional */ }
  }

  function closeStream() {
    if (state.es) { try { state.es.close(); } catch (err) { /* ignore */ } state.es = null; }
    if (state.poll) { clearInterval(state.poll); state.poll = null; }
  }

  function refreshRunLive(snap) {
    if (!state.run || state.run.id !== snap.id) return;
    state.run = snap;
    if (state.tab === 'assistant') { updateRunHeader(); renderDock(); return; }
    const y = viewScroll();
    updateRunHeader();
    if (state.tab !== 'output') renderRunTab();
    setViewScroll(y);
    renderDock();
  }

  function attachStream(id, pid) {
    closeStream();
    const url = '/api/runs/' + encodeURIComponent(id) + '/stream' + (pid ? '?pid=' + encodeURIComponent(pid) : '');
    const es = new EventSource(url);
    state.es = es;
    es.addEventListener('snapshot', (ev) => {
      if (!state.run || state.run.id !== id || state.current.id !== id) { es.close(); return; }
      let snap;
      try { snap = JSON.parse(ev.data); } catch (err) { return; }
      refreshRunLive(snap);
    });
    es.addEventListener('done', (ev) => {
      es.close();
      if (state.es === es) state.es = null;
      if (!state.run || state.run.id !== id || state.current.id !== id) return;
      let payload;
      try { payload = JSON.parse(ev.data); } catch (err) { return; }
      const y = viewScroll();
      state.run = payload.snapshot;
      state.lintData = { run: id, script: payload.snapshot.script, findings: payload.lints || [], fixes: payload.fixes || [] };
      state.verify = payload.verify || null;
      state.verifyRunning = false;
      state.output = payload.output || '';
      renderRunPage();
      setViewScroll(y);
      toast(state.run.status === 'crashed' ? 'Run crashed — see the report' : 'Run finished', state.run.status === 'crashed' ? 'error' : '');
      loadOverview(true).then((ov) => { renderSidebar(ov); }).catch(() => {});
    });
    es.addEventListener('failed', (ev) => {
      es.close();
      if (state.es === es) state.es = null;
      if (state.current.id !== id) return;
      let payload = {};
      try { payload = JSON.parse(ev.data); } catch (err) { /* ignore */ }
      state.failedMessage = payload.message || 'The run did not start.';
      state.output = payload.output || '';
      state.run = state.run || {
        id: id, script_name: id, status: 'crashed', findings: [], cleared_findings: [], series: {}, tensors: [], events: [], where: [], timeline: [],
        severity_counts: { critical: 0, warning: 0, info: 0 }, verdict: { level: 'crashed', title: 'The run did not start', detail: state.failedMessage },
      };
      renderRunPage();
    });
    es.onerror = () => { /* EventSource retries by itself; a gone run ends with 404 and closes. */ };
  }

  function startVerifyPoll(beforeId) {
    if (state.poll) clearInterval(state.poll);
    state.verifyRunning = true;
    state.poll = setInterval(async () => {
      if (!state.run || state.run.id !== beforeId) { clearInterval(state.poll); state.poll = null; return; }
      let st;
      try { st = await api('/api/runs/' + encodeURIComponent(beforeId) + '/verify'); } catch (err) { return; }
      if (st.status === 'done' && st.result) {
        clearInterval(state.poll); state.poll = null;
        state.verify = st.result; state.verifyRunning = false;
        updateRunHeader();
        if (state.tab === 'fixes' || state.tab === 'overview') renderRunTab();
        const v = st.result.verdict;
        toast('Verification: ' + String(v).replace('-', ' ') + ' — ' + st.result.headline,
          (v === 'RECOVERED' || v === 'CLEAR' || v === 'IMPROVED')
          ? 'ok' : (v === 'REGRESSED' ? 'error' : 'warn'));
      } else if (st.status === 'error') {
        clearInterval(state.poll); state.poll = null;
        state.verifyRunning = false;
        updateRunHeader();
        toast('Verification failed: ' + (st.error || 'unknown error'), 'error');
      }
    }, 650);
  }

  function runTabs(run) {
    const tabs = [
      ['overview', 'Overview', null],
      ['findings', 'Findings', (run.findings || []).length],
      ['layers', 'Layers', (run.tensors || []).length],
      ['fixes', 'Code & Fixes', state.lintData ? (state.lintData.findings || []).length : null],
      ['output', 'Output', null],
      ['assistant', 'Assistant', null],
    ];
    return '<div class="tabs" role="tablist">' + tabs.map((t) =>
      '<button type="button" class="tab' + (state.tab === t[0] ? ' active' : '') + '" data-tab="' + t[0] + '" role="tab" aria-selected="' + (state.tab === t[0] ? 'true' : 'false') + '">' + esc(t[1]) +
      (t[2] ? '<span class="count">' + t[2] + '</span>' : '') + '</button>').join('') + '</div>';
  }

  function diagnosisHtml(run) {
    const diag = run.diagnosis || null;
    const fallback = healthOf(run);
    const score = diag && diag.score !== undefined ? diag.score : fallback.score;
    const grade = diag && diag.grade ? diag.grade : fallback.grade;
    const label = diag && diag.label ? diag.label : fallback.label;
    const verdict = run.verdict || { level: 'info', title: '', detail: '' };
    const areas = (diag && diag.areas) || fallback.areas || [];
    const actions = (diag && diag.actions) || [];
    const causes = (diag && diag.causes) || [];
    let ringKey = 'ring:' + run.id + ':' + grade;
    let animate = !state.seenCharts[ringKey] && !REDUCED;
    if (!state.seenCharts[ringKey]) state.seenCharts[ringKey] = true;
    let plan = '';
    if (actions.length) {
      plan = '<div class="diag-plan"><div class="plan-title">Action plan, in order</div>' + actions.slice(0, 4).map((a) =>
        '<div class="plan-item' + (a.kind === 'verify' ? ' verify' : '') + '"><span class="plan-rank">' + esc(a.rank) + '</span><span>' + esc(a.text) +
        (a.kind && a.kind !== 'runtime' ? '<span class="plan-kind">' + esc(String(a.kind).replace('_', ' ')) + '</span>' : '') + '</span></div>').join('') + '</div>';
    } else {
      plan = '<div class="diag-plan"><div class="plan-title">Action plan</div><div class="diag-empty">' +
        (causes.length ? 'Review the root causes below.' : 'Nothing to fix. Keep watching, or re-run to confirm.') + '</div></div>';
    }
    return '<section class="diag" data-grade="' + esc(grade) + '" aria-label="Diagnosis">' +
      '<div class="diag-score">' +
        '<div class="diag-ring-wrap">' + ringSvg(score, grade, 116, 6.5, animate) +
        '<div class="diag-score-num"><b>' + esc(score) + '</b><span>/ 100</span></div></div>' +
        '<div class="diag-grade">' + esc(label) + '</div>' +
      '</div>' +
      '<div class="diag-body">' +
        '<div class="diag-verdict ' + esc(verdict.level || 'info') + '"><span class="v-ico">' + verdictIcon(verdict.level, 18) + '</span><div>' + esc(verdict.title || '') +
        (verdict.detail ? '<small>' + esc(verdict.detail) + '</small>' : '') + '</div></div>' +
        (diag && diag.summary ? '<div class="diag-summary">' + esc(diag.summary) + '</div>' : '') +
        (areas.length ? '<div class="areas">' + areas.map((a) =>
          '<div class="area"><span class="area-label">' + esc(a.label) + '</span><span class="area-score">' + esc(a.score) + '</span>' +
          '<div class="area-track"><div class="area-fill ' + esc(a.status || 'ok') + '" data-width="' + clamp(Number(a.score) || 0, 0, 100) + '" style="width:0%"></div></div></div>').join('') + '</div>' : '') +
      '</div>' +
      '<div class="diag-plan-col">' + plan + '</div>' +
      '</section>';
  }

  function findingList(items, colorVar) {
    return '<div class="verify-col"><h4 style="color:' + colorVar + '">' + esc(items.title) + ' (' + items.items.length + ')</h4>' +
      (items.items.length ? '<ul>' + items.items.slice(0, 8).map((f) => '<li><b>' + esc(f.title || f.check) + '</b> <span class="faint mono">' + esc(f.variable || '') + '</span></li>').join('') + '</ul>'
        : '<div class="muted" style="font-size:12px">none</div>') + '</div>';
  }

  function verifyPanelHtml(v) {
    const before = v.before || {}, after = v.after || {};
    const metrics = v.metrics || {};
    const change = metrics.loss_change || {};
    const verdictClass = String(v.verdict || '').replace(/\s+/g, '-');
    const val = (x) => (x === null || x === undefined ? '–' : fmtNum(x, 5));
    const side = (info, loss, label) =>
      '<div class="verify-side"><div class="vs-id">' + label.toLowerCase() + ' · ' + esc(info.id || '–') + '</div>' +
      '<div class="vs-line"><span class="muted">' + esc(STATUS_LABEL[info.status] || info.status || '') + ' · ' + esc(fmtInt(info.findings)) + ' finding(s) · ' + esc(fmtDur(info.duration)) + '</span>' +
      (info.id ? '<a href="#/runs/' + encodeURIComponent(info.id) + '">open</a>' : '') + '</div>' +
      '<div class="vs-line"><span class="muted">last loss</span><span class="vs-big">' + esc(val(loss)) + '</span></div></div>';
    const col = (title, items, color) => findingList({ title: title, items: items || [] }, color);
    const lossNote = (change.before_last !== undefined && change.after_last !== undefined && change.before_last !== null && change.after_last !== null)
      ? (metrics.loss_improved ? 'loss improved' : 'loss did not improve') : '';
    return '<div class="verify-panel ' + esc(verdictClass) + '">' +
      '<div class="verify-head"><span class="v-verdict">' + esc(String(v.verdict || '').replace('-', ' ')) + '</span><b>' + esc(v.headline || '') + '</b>' +
      '<span class="muted">' + esc(v.detail || '') + (lossNote ? ' · ' + esc(lossNote) : '') + '</span><span class="spacer"></span>' +
      (after.id ? '<a class="btn sm" href="#/runs/' + encodeURIComponent(after.id) + '">Open after run ' + icon('arrowRight', 13) + '</a>' : '') + '</div>' +
      '<div class="verify-cols">' + side(before, change.before_last, 'Before') +
      '<div class="verify-arrow">' + icon('arrowRight', 15) + '</div>' + side(after, change.after_last, 'After') + '</div>' +
      '<div class="verify-body">' + col('Resolved', v.resolved, 'var(--ok)') + col('Still present', v.persisted, 'var(--warn)') + col('New', v.new, 'var(--err)') + '</div></div>';
  }

  function headerHtml(run) {
    const counts = run.severity_counts || { critical: 0, warning: 0, info: 0 };
    const live = run.status === 'live' || run.status === 'starting';
    const script = run.script || run.script_name || run.id;
    let actions = '';
    if (live) {
      actions = (run.paused
        ? '<button class="btn primary" type="button" data-control="resume">' + icon('play', 11) + ' Resume</button>'
        : '<button class="btn" type="button" data-control="pause">' + icon('pause', 12) + ' Pause</button>') +
        '<button class="btn danger" type="button" data-control="stop">' + icon('stop', 11) + ' Stop</button>';
    } else {
      actions = '<button class="btn" type="button" id="run-verify-btn">' + icon('refresh', 14) + ' Re-run &amp; verify</button>' +
        '<button class="btn primary" type="button" id="run-ask-btn">' + icon('spark', 13) + ' Ask the assistant</button>';
    }
    const metaBits = [esc(script), esc(fmtDur(run.duration)), 'step ' + esc(fmtNum(run.step, 6)), esc(fmtInt(run.frames)) + ' frames'];
    if (counts.critical + counts.warning + counts.info > 0) {
      metaBits.push(counts.critical + ' critical / ' + counts.warning + ' warning / ' + counts.info + ' note');
    }
    let html = '<div class="run-top"><div class="run-title-wrap">' +
      '<a class="back-link" href="#/">' + icon('arrowLeft', 13) + ' All runs</a>' +
      '<div class="run-title"><h1>' + esc(run.script_name || run.id) + '</h1>' + statusPill(run.paused && run.status === 'live' ? 'paused' : run.status) +
      (run.parent ? '<span class="pill neutral">verification re-run</span>' : '') +
      '<span class="run-id">' + esc(run.id) + '</span></div>' +
      '<div class="run-meta">' + metaBits.join('<span class="dot-sep">·</span>') + '</div></div>' +
      '<div class="run-actions">' + actions + '</div></div>';
    html += diagnosisHtml(run);
    if (run.parent) {
      html += '<div class="verify-panel"><div class="verify-head" style="padding-bottom:12px">' + icon('refresh', 15) +
        '<span class="muted">This run re-ran the script to check a fix from</span> <a href="#/runs/' + encodeURIComponent(run.parent) + '"><b>' + esc(run.parent) + '</b></a>' +
        '<span class="muted">Open that run to see the before and after comparison.</span></div></div>';
    }
    if (state.verifyRunning) {
      html += '<div class="verify-panel verify-running"><div class="verify-head"><span class="spinner"></span><b>Verifying the fix…</b>' +
        '<span class="muted">re-running the script now' + (state.verifyAfterId ? ' as <span class="mono">' + esc(state.verifyAfterId) + '</span>' : '') + '</span></div></div>';
    } else if (state.verify) {
      html += verifyPanelHtml(state.verify);
    }
    html += runTabs(run);
    return html;
  }

  function settleBars(root) {
    requestAnimationFrame(() => {
      $$('.area-fill[data-width]', root || document).forEach((el) => {
        if (el.dataset.done) return;
        el.dataset.done = '1';
        requestAnimationFrame(() => { el.style.width = el.getAttribute('data-width') + '%'; });
      });
    });
  }

  function updateRunHeader() {
    const run = state.run;
    if (!run) return;
    const head = document.getElementById('run-head');
    if (!head) { renderRunPage(); return; }
    const y = viewScroll();
    head.innerHTML = headerHtml(run);
    bindRunHeader();
    settleRings(head); settleBars(head);
    const crumbPill = document.querySelector('#crumbs .pill');
    if (crumbPill) {
      const tmp = document.createElement('span');
      tmp.innerHTML = statusPill(run.paused && run.status === 'live' ? 'paused' : run.status);
      crumbPill.replaceWith(tmp.firstChild);
    }
    setViewScroll(y);
    renderDock();
  }

  async function fetchLintForRun(id) {
    try {
      const data = await api('/api/runs/' + encodeURIComponent(id) + '/lint');
      if (!state.run || state.run.id !== id) return;
      state.lintData = data;
      updateHeaderTabsOnly();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function fetchOutputForRun(id) {
    try {
      const data = await api('/api/runs/' + encodeURIComponent(id) + '/output');
      if (!state.run || state.run.id !== id) return;
      state.output = data.text || '';
    } catch (err) { state.output = ''; }
  }

  function updateHeaderTabsOnly() {
    const tabs = $('#run-head .tabs');
    if (tabs && state.run) {
      const tmp = document.createElement('div');
      tmp.innerHTML = runTabs(state.run);
      tabs.parentNode.replaceChild(tmp.firstChild, tabs);
      bindTabs();
    }
  }

  function switchRunTab(name) {
    if (RUN_TABS.indexOf(name) === -1 || !state.run) return;
    state.tab = name;
    try {
      const hash = '#/runs/' + encodeURIComponent(state.run.id) + (name === 'overview' ? '' : '/' + name);
      if (location.hash !== hash) history.replaceState({ lantas: 1 }, '', hash);
    } catch (err) { /* file:// or old browser */ }
    $$('#run-head [data-tab]').forEach((b) => {
      const on = b.getAttribute('data-tab') === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (name === 'fixes' && !state.lintData) {
      state.lintData = null;
      renderRunTab();
      fetchLintForRun(state.run.id).then(() => { if (state.tab === 'fixes' && state.current.id && state.run) renderRunTab(); });
      return;
    }
    if (name === 'output' && state.output === null) {
      fetchOutputForRun(state.run.id).then(() => { if (state.tab === 'output') renderRunTab(); });
    }
    renderRunTab();
  }

  function bindTabs() {
    $$('#run-head [data-tab]').forEach((btn) => btn.addEventListener('click', () => switchRunTab(btn.getAttribute('data-tab'))));
  }

  function bindRunHeader() {
    bindTabs();
    const verifyBtn = document.getElementById('run-verify-btn');
    if (verifyBtn) verifyBtn.addEventListener('click', runVerify);
    const askBtn = document.getElementById('run-ask-btn');
    if (askBtn) askBtn.addEventListener('click', () => switchRunTab('assistant'));
    $$('[data-goto-tab]', document.getElementById('run-head') || document).forEach((btn) => btn.addEventListener('click', () => switchRunTab(btn.getAttribute('data-goto-tab'))));
    $$('#run-head [data-control]').forEach((btn) => btn.addEventListener('click', async () => {
      const action = btn.getAttribute('data-control');
      btn.disabled = true;
      try {
        await api('/api/runs/' + encodeURIComponent(state.run.id) + '/control', { method: 'POST', body: { action: action } });
        toast(action === 'stop' ? 'Stop requested — the script stops at the next sample' : action === 'pause' ? 'Paused sampling' : 'Resumed sampling');
      } catch (err) { toast(err.message, 'error'); }
      btn.disabled = false;
    }));
  }

  async function runVerify() {
    if (!state.run) return;
    const btn = document.getElementById('run-verify-btn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Starting…'; }
    try {
      const res = await api('/api/verify', { method: 'POST', body: { run: state.run.id, force: true } });
      if (res.status === 'done' && res.result) {
        state.verify = res.result; state.verifyRunning = false;
        updateRunHeader();
        toast('Verification: ' + String(res.result.verdict).replace('-', ' '));
      } else {
        state.verifyRunning = true;
        state.verifyAfterId = res.after_id;
        state.verify = null;
        startVerifyPoll(state.run.id);
        updateRunHeader();
        toast('Re-running the script to verify…');
      }
    } catch (err) {
      toast(err.message, 'error');
      if (btn) { btn.disabled = false; btn.innerHTML = icon('refresh', 14) + ' Re-run &amp; verify'; }
    }
  }

  function renderRunPage() {
    const run = state.run;
    if (!run) return;
    state.charts = [];
    view().innerHTML = '<div class="page run-page"><div id="run-head">' + headerHtml(run) + '</div><section class="tab-body" id="tab-body"></section></div>';
    bindRunHeader();
    settleRings(view()); settleBars(view());
    renderRunTab();
    renderDock();
  }

  function renderRunTab() {
    const run = state.run;
    const body = document.getElementById('tab-body');
    if (!run || !body) return;
    state.charts = [];
    let html = '';
    if (state.tab === 'overview') html = tabOverview(run);
    else if (state.tab === 'findings') html = tabFindings(run);
    else if (state.tab === 'layers') html = tabLayers(run);
    else if (state.tab === 'fixes') html = tabFixes(run);
    else if (state.tab === 'output') html = tabOutput(run);
    else if (state.tab === 'assistant') {
      body.innerHTML = '';
      const panel = document.createElement('div');
      panel.className = 'tab-pane';
      body.appendChild(panel);
      const pending = state.pendingAsk;
      state.pendingAsk = null;
      mountChat(panel, run.id, run, pending);
      renderDock();
      return;
    }
    body.innerHTML = '<div class="tab-pane">' + html + '</div>';
    hydrateCharts(body);
    if (state.tab === 'overview') bindTabOverview(body);
    if (state.tab === 'findings') bindTabFindings(body);
    if (state.tab === 'layers') bindTabLayers(body);
    if (state.tab === 'fixes') bindTabFixes(body);
    if (state.tab === 'output') bindTabOutput(body);
    renderDock();
  }

  // ------------------------------------------------------------------ tab: overview
  function causesHtml(run) {
    const diag = run.diagnosis || {};
    const causes = diag.causes || [];
    if (!causes.length) {
      const crashed = run.status === 'crashed' || run.crash;
      if (crashed) return '';
      return '<div class="panel" style="margin-bottom:12px"><div class="empty ok" style="padding:30px 24px 32px"><span class="mark" aria-hidden="true"></span>' +
        '<h3>No root causes found</h3><p>Lantas checked loss shape, validation behaviour, metrics, learning rate, gradients and tensors. Nothing crossed a threshold.</p></div></div>';
    }
    return '<div class="section-title">Root causes <span class="faint" style="font-weight:400;margin-left:4px">ranked by impact and confidence</span></div>' +
      '<div class="causes">' + causes.map((c, i) => {
        const sev = ['critical', 'warning', 'info'].indexOf(c.severity) !== -1 ? c.severity : 'info';
        const conf = Math.round((Number(c.confidence) || 0) * 100);
        const fixBtn = c.id === 'code' && c.fixable
          ? '<button class="btn sm primary" type="button" data-goto-tab="fixes">Review ' + esc(c.fixable) + ' safe fix' + (c.fixable !== 1 ? 'es' : '') + '</button>' : '';
        return '<article class="cause" style="--i:' + i + '">' +
          '<div class="cause-rank" aria-hidden="true">' + (i + 1) + '</div>' +
          '<div class="cause-main"><div class="cause-head"><h3>' + esc(c.title || 'Cause') + '</h3>' +
          '<span class="sev-tag ' + sev + '">' + sev + '</span>' +
          '<span class="cause-conf" title="How sure the detector is">confidence ' + conf + '%</span>' +
          '<span class="cause-count">' + esc(c.count) + ' finding' + (c.count !== 1 ? 's' : '') + '</span></div>' +
          (c.headline ? '<p class="cause-msg">' + esc(c.headline) + '</p>' : '') +
          ((c.evidence && c.evidence.length) ? '<ul class="cause-evidence">' + c.evidence.slice(0, 4).map((line) => '<li>' + esc(line) + '</li>').join('') + '</ul>' : '') +
          (((c.why && c.why.length) || (c.actions && c.actions.length)) ? '<div class="cause-grid">' +
            ((c.why && c.why.length) ? '<div class="cause-col"><h4>Why this happens</h4><ul>' + c.why.slice(0, 4).map((line) => '<li>' + esc(line) + '</li>').join('') + '</ul></div>' : '') +
            ((c.actions && c.actions.length) ? '<div class="cause-col"><h4>Do this</h4><ol>' + c.actions.slice(0, 5).map((line) => '<li>' + esc(line) + '</li>').join('') + '</ol></div>' : '') + '</div>' : '') +
          (fixBtn ? '<div class="cause-foot">' + fixBtn + '</div>' : '') +
          '</div></article>';
      }).join('') + '</div>';
  }

  function seriesOpts(entries, colorOffset) {
    return entries.map(([name, info], i) => ({
      name: name, points: info.points || [], color: seriesColor(i + (colorOffset || 0)),
      dash: !!(info.role && info.role.validation),
    }));
  }

  function overviewChartsHtml(run) {
    const entries = Object.entries(run.series || {});
    if (!entries.length) {
      return '<div class="panel" style="margin-bottom:12px"><div class="panel-body muted" style="font-size:12.5px">No numeric series recorded yet. Log values such as <code>loss</code>, <code>val_loss</code>, <code>lr</code> or <code>grad_norm</code> and they appear here live.</div></div>';
    }
    const losses = entries.filter(([, s]) => s.role && s.role.loss).sort((a, b) => Number(!!(a[1].role && a[1].role.validation)) - Number(!!(b[1].role && b[1].role.validation)));
    const metrics = entries.filter(([, s]) => s.role && s.role.metric);
    const lrs = entries.filter(([, s]) => s.role && s.role.lr);
    const norms = entries.filter(([, s]) => s.role && s.role.norm);
    const known = new Set([].concat(losses, metrics, lrs, norms).map((e) => e[0]));
    const others = entries.filter(([n]) => !known.has(n)).slice(0, 5);
    let html = '';
    if (losses.length || metrics.length) {
      html += '<div class="chart-grid' + (losses.length && metrics.length ? '' : ' single') + '">';
      if (losses.length) html += chartPanel({ key: run.id + ':loss', title: 'Loss', sub: losses.length > 1 ? 'training and validation over time' : losses[0][0], series: seriesOpts(losses, 0), loggable: true, height: 264 });
      if (metrics.length) html += chartPanel({ key: run.id + ':metric', title: metrics.length > 1 ? 'Metrics' : metrics[0][0], sub: 'score over time', series: seriesOpts(metrics, 2).map((s, i) => Object.assign(s, { dash: false })), height: 264 });
      html += '</div>';
    }
    if (lrs.length || norms.length) {
      html += '<div class="chart-grid' + (lrs.length && norms.length ? '' : ' single') + '">';
      if (lrs.length) html += chartPanel({ key: run.id + ':lr', title: 'Learning rate', sub: 'value at each step', series: seriesOpts(lrs, 3).map((s) => Object.assign(s, { dash: false })), height: 216 });
      if (norms.length) html += chartPanel({ key: run.id + ':norm', title: norms.length > 1 ? 'Gradient and weight norms' : norms[0][0], sub: 'L2 norm over time', series: seriesOpts(norms, 4).map((s) => Object.assign(s, { dash: false })), loggable: true, height: 216 });
      html += '</div>';
    }
    if (others.length) {
      html += '<div class="chart-grid single">' + chartPanel({ key: run.id + ':other', title: 'Other tracked series', sub: others.map((e) => e[0]).slice(0, 4).join(', '), series: seriesOpts(others, 1), height: 216 }) + '</div>';
    }
    return html;
  }

  function eventText(ev) {
    if (!ev || typeof ev !== 'object') return esc(String(ev));
    if (ev.event === 'crash') return '<b>Crash</b> ' + esc(ev.type || '') + ': ' + esc(ev.message || '');
    if (ev.event === 'where') return 'Profile sample · ' + esc(fmtInt(ev.samples)) + ' stacks, ' + esc(fmtDur(ev.seconds));
    if (ev.event === 'finished') return '<b>Finished</b> at step ' + esc(fmtNum(ev.step, 6));
    if (ev.event === 'stop_requested') return 'Stop requested';
    if (ev.event === 'lifecycle' || ev.event === 'start') return '<b>Started</b> ' + esc(ev.event || '');
    if (ev.event === 'nonfinite') return '<b>Non-finite tripwire</b> ' + esc(ev.variable || '') + ' at step ' + esc(fmtNum(ev.step, 6));
    return esc(ev.event || ev.message || JSON.stringify(ev).slice(0, 120));
  }

  function tabOverview(run) {
    let html = '';
    if (state.failedMessage) {
      html += '<div class="crash-card"><h3>The run did not start</h3><p class="muted" style="margin-top:6px">' + esc(state.failedMessage) + '</p></div>';
      state.failedMessage = null;
    }
    if (run.crash) {
      const crash = run.crash;
      html += '<div class="crash-card"><div class="row between"><h3>' + esc(crash.type || 'Exception') + ': ' + esc(crash.message || '') + '</h3>' +
        '<button class="btn sm" type="button" data-goto-tab="output">Open output</button></div>' +
        (crash.file ? '<div class="crash-loc">' + esc(crash.file) + ':' + esc(crash.line) + (crash.function ? ' in ' + esc(crash.function) + '()' : '') + '</div>' : '') +
        (crash.code ? '<div class="crash-code">' + esc(crash.code) + '</div>' : '') + '</div>';
    }
    html += causesHtml(run);
    html += overviewChartsHtml(run);

    const where = run.where || [];
    const events = run.events || [];
    let lower = '';
    if (where.length) {
      lower += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Where the time goes</div>' +
        '<div class="panel-sub">Share of sampled stack time. A wait in your own loop is time the GPU spends idle.</div></div></div><div class="panel-body"><div class="where-list">' +
        where.slice(0, 6).map((w) => '<div class="where-row"><div style="min-width:0;display:flex;align-items:baseline"><span class="where-code" title="' + esc(w.code || '') + '">' + esc(w.code || w.inside || '?') + '</span>' +
          '<span class="where-loc">' + esc(basename(w.file || '')) + ':' + esc(w.line) + (w.inside ? ' · ' + esc(w.inside) : '') + '</span></div>' +
          '<span class="where-share">' + esc(Math.round((Number(w.share) || 0) * 100)) + '%</span>' +
          '<div class="where-track"><div class="where-fill" data-width="' + clamp(Math.round((Number(w.share) || 0) * 100), 0, 100) + '" style="width:' + clamp(Math.round((Number(w.share) || 0) * 100), 0, 100) + '%"></div></div></div>').join('') +
        '</div></div></div>';
    }
    const cost = run.cost || {};
    const overhead = (cost.percent_of_run !== undefined && cost.percent_of_run !== null) ? Number(cost.percent_of_run).toFixed(2) + '% (' + fmtInt(cost.samples || 0) + ' samples)' : '–';
    const facts = [
      ['Status', STATUS_LABEL[run.status] || run.status || '–'],
      ['Step', fmtNum(run.step, 6)],
      ['Duration', fmtDur(run.duration)],
      ['Frames read', fmtInt(run.frames) + (run.dropped ? ' (' + fmtInt(run.dropped) + ' dropped)' : '')],
      ['Sampling interval', run.interval ? Number(run.interval) + ' s' : '–'],
      ['Sensitivity', run.sensitivity === undefined || run.sensitivity === null ? '–' : String(run.sensitivity)],
      ['Lantas overhead', overhead],
      ['Series tracked', String(Object.keys(run.series || {}).length)],
    ];
    const factsHtml = '<div class="panel"><div class="panel-head"><div><div class="panel-title">This run</div><div class="panel-sub">What Lantas recorded while it watched</div></div></div><div class="panel-body"><dl class="kv">' +
      facts.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('') + '</dl></div></div>';
    html += '<div class="' + (where.length ? 'details-2' : 'chart-grid single') + '" style="margin-bottom:12px">' + lower + factsHtml + '</div>';

    if (events.length) {
      const recent = events.slice(-7).reverse();
      html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Recent events</div><div class="panel-sub">' + esc(events.length) + ' recorded · newest first</div></div></div>' +
        '<div class="panel-body tight">' + recent.map((ev) => '<div class="event-row"><span class="e-time">' + esc(clock(ev.ts || ev.t)) + '</span><span class="e-text">' + eventText(ev) + '</span></div>').join('') + '</div></div>';
    }
    return html;
  }

  function bindTabOverview(root) {
    $$('[data-goto-tab]', root).forEach((btn) => btn.addEventListener('click', () => switchRunTab(btn.getAttribute('data-goto-tab'))));
    $$('.where-fill[data-width]', root).forEach((el) => {
      el.style.width = '0%';
      requestAnimationFrame(() => requestAnimationFrame(() => { el.style.width = el.getAttribute('data-width') + '%'; }));
    });
  }

  // ------------------------------------------------------------------ tab: findings
  function findingCard(f, cleared, index) {
    const sev = ['critical', 'warning', 'info'].indexOf(f.severity) !== -1 ? f.severity : 'info';
    const values = f.values || {};
    const keys = Object.keys(values).slice(0, 8);
    const conf = typeof f.confidence === 'number' ? 'confidence ' + Math.round(f.confidence * 100) + '%' : '';
    const stepTxt = f.step !== null && f.step !== undefined ? 'step ' + fmtNum(f.step, 6) : '';
    let html = '<article class="finding ' + sev + (cleared ? ' cleared' : '') + '" style="--i:' + (index || 0) + '">' +
      '<div class="f-head"><span class="sev-tag ' + sev + '">' + sev + '</span>' +
      '<h3>' + esc(f.title || f.check || 'Finding') + '</h3>' +
      (f.variable ? '<span class="chip">' + esc(f.variable) + '</span>' : '') +
      (stepTxt ? '<span class="f-step">' + esc(stepTxt) + '</span>' : '') +
      (!cleared && conf ? '<span class="f-conf">' + esc(conf) + '</span>' : '') +
      (cleared ? '<span class="f-conf">no longer detected' + (f.cleared_step !== null && f.cleared_step !== undefined ? ' · step ' + fmtNum(f.cleared_step, 6) : '') + '</span>' : '') +
      '</div><p class="f-msg">' + esc(f.message || '') + '</p>';
    if (!cleared && keys.length) {
      html += '<div class="f-evidence">' + keys.map((k) => '<span class="ev"><span>' + esc(k) + '</span><b>' +
        esc(typeof values[k] === 'number' ? fmtNum(values[k], 5) : String(values[k])) + '</b></span>').join('') + '</div>';
    }
    if (!cleared && ((f.causes && f.causes.length) || (f.fixes && f.fixes.length))) {
      html += '<div class="f-cols">';
      if (f.causes && f.causes.length) html += '<div><h4>Likely causes</h4><ul>' + f.causes.slice(0, 4).map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul></div>';
      if (f.fixes && f.fixes.length) html += '<div><h4>Try this</h4><ol>' + f.fixes.slice(0, 4).map((c) => '<li>' + esc(c) + '</li>').join('') + '</ol></div>';
      html += '</div>';
    }
    return html + '</article>';
  }

  function tabFindings(run) {
    const active = run.findings || [];
    const cleared = run.cleared_findings || [];
    if (!active.length && !cleared.length) {
      return emptyState('No anomalies found', 'Lantas checked loss shape, validation behaviour, metrics, learning rate, gradients and tensors while this run trained. Nothing crossed a threshold.', '', 'ok');
    }
    const counts = severities(active);
    const filter = state.findingsFilter;
    let html = '';
    if (active.length) {
      const chips = [['all', 'All', active.length], ['critical', 'Critical', counts.critical], ['warning', 'Warnings', counts.warning], ['info', 'Notes', counts.info]];
      html += '<div class="filter-row"><div class="segmented" role="tablist">' + chips.map((c) =>
        '<button type="button" class="seg-btn' + (filter === c[0] ? ' active' : '') + '" data-fsev="' + c[0] + '">' + esc(c[1]) + '<span class="seg-count">' + c[2] + '</span></button>').join('') + '</div>' +
        '<button class="btn sm" type="button" data-ask-findings>' + icon('spark', 12) + ' Explain these</button></div>';
      const shown = active.filter((f) => filter === 'all' || f.severity === filter);
      html += shown.length ? '<div class="finding-list">' + shown.map((f, i) => findingCard(f, false, i)).join('') + '</div>'
        : '<div class="panel"><div class="panel-body muted" style="font-size:12.5px">No ' + esc(filter === 'info' ? 'notes' : filter) + ' findings in this run.</div></div>';
    } else {
      html += '<div class="panel" style="border-color:var(--ok-line);background:var(--ok-wash)"><div class="panel-body row"><span style="color:var(--ok)">' + icon('check', 17) + '</span><span>No active findings right now.</span></div></div>';
    }
    if (cleared.length) {
      html += '<div class="section-title">Earlier in this run <span class="count">' + cleared.length + '</span></div>' +
        '<div class="muted" style="font-size:12px;margin:-4px 0 10px;line-height:1.55">Raised while training and no longer matching. Kept because a spike that happened mid-run still says something about the run.</div>' +
        '<div class="finding-list">' + cleared.map((f, i) => findingCard(f, true, i)).join('') + '</div>';
    }
    return html;
  }

  function bindTabFindings(root) {
    $$('[data-fsev]', root).forEach((btn) => btn.addEventListener('click', () => {
      state.findingsFilter = btn.getAttribute('data-fsev');
      const y = viewScroll();
      renderRunTab();
      setViewScroll(y);
    }));
    const ask = $('[data-ask-findings]', root);
    if (ask) ask.addEventListener('click', () => {
      state.pendingAsk = 'Explain the findings in this run: what is the root cause, and what do I change first?';
      switchRunTab('assistant');
    });
  }

  // ------------------------------------------------------------------ tab: layers
  function tabLayers(run) {
    const tensors = run.tensors || [];
    if (!tensors.length) {
      return emptyState('No tensors sampled', 'Lantas records shape, dtype and statistics for small arrays in scope (weights, logits, gradients, activations) and for every PyTorch layer when layer hooks are on. Nothing tensor-like was seen in this run. Move a tensor into a local variable, or call <code>lantas.track("name", tensor)</code>.', '', 'ok');
    }
    return '<div class="row between" style="margin-bottom:12px"><div class="muted" style="font-size:12.5px">Statistics refresh every few seconds for tensors up to 4096 elements, plus hooked PyTorch layers. Zeros near 100% mean dead activations; exploding L2 means unstable gradients.</div></div>' +
      '<div class="tensor-grid">' + tensors.map((t, i) => {
        const s = t.stats || {};
        const bits = [];
        if (s.l2 !== undefined) bits.push(['l2', fmtNum(s.l2, 4)]);
        if (s.abs_mean !== undefined) bits.push(['|x| mean', fmtNum(s.abs_mean, 4)]);
        if (s.std !== undefined) bits.push(['std', fmtNum(s.std, 4)]);
        if (s.zero_frac !== undefined) bits.push(['zeros', Math.round(100 * s.zero_frac) + '%']);
        if (s.nan) bits.push(['nan', fmtInt(s.nan)]);
        if (s.inf) bits.push(['inf', fmtInt(s.inf)]);
        const series = t.series || {};
        const spark = series.l2 || series.std || series.abs_mean || null;
        const roleCls = t.role === 'grad' ? 'warn' : t.role === 'act' ? 'info' : 'neutral';
        return '<div class="tensor" style="--i:' + i + '"><div class="tensor-head"><span class="tensor-name" title="' + esc(t.name) + '">' + esc(t.name) + '</span>' +
          '<span class="pill ' + roleCls + '">' + esc(t.role || 'tensor') + '</span></div>' +
          '<div class="tensor-meta">' + esc(JSON.stringify(t.shape)) + (t.dtype ? ' · ' + esc(t.dtype) : '') + (t.device ? ' · ' + esc(t.device) : '') + (t.numel ? ' · ' + fmtInt(t.numel) + ' elems' : '') + '</div>' +
          '<div class="tensor-stats">' + bits.map((b) => '<span class="chip"><span class="faint">' + esc(b[0]) + '</span> ' + esc(b[1]) + '</span>').join('') + '</div>' +
          (spark && spark.length > 1 ? '<canvas data-tensor-spark="' + i + '" aria-hidden="true"></canvas>'
            : '<div class="hint" style="margin-top:8px">' + (t.probes ? 'One probe so far — history appears after the next sample.' : 'Shape recorded only. Statistics are sampled for small tensors and for hooked layers.') + '</div>') +
          '</div>';
      }).join('') + '</div>';
  }

  function bindTabLayers(root) {
    const tensors = (state.run && state.run.tensors) || [];
    $$('canvas[data-tensor-spark]', root).forEach((canvas) => {
      const t = tensors[Number(canvas.getAttribute('data-tensor-spark'))];
      if (!t) return;
      const series = t.series || {};
      const metric = series.l2 && series.l2.length > 1 ? series.l2 : (series.std && series.std.length > 1 ? series.std : series.abs_mean);
      if (!metric) return;
      const color = t.role === 'grad' ? seriesColor(3) : t.role === 'act' ? seriesColor(2) : seriesColor(0);
      const animate = !state.sparkAnim.has(state.run.id + ':tensor:' + t.name);
      state.sparkAnim.add(state.run.id + ':tensor:' + t.name);
      drawSpark(canvas, metric, color, animate);
    });
  }

  // ------------------------------------------------------------------ tab: code & fixes
  function lintRowHtml(f, index, showKicker) {
    const sev = ['critical', 'warning', 'info'].indexOf(f.severity) !== -1 ? f.severity : 'info';
    return '<div class="lint-row" style="--i:' + (index || 0) + '"><span class="sev-tag ' + sev + '">' + sev + '</span>' +
      '<div class="l-main"><div class="l-top">' + (showKicker ? '<span class="l-rule">' + esc(f.rule || f.check || '') + '</span>' : '') +
      (f.line ? '<span class="l-line">line ' + esc(f.line) + '</span>' : '') +
      (f.fixable ? '<span class="pill ok">safe fix</span>' : '') + '</div>' +
      '<div class="l-msg">' + esc(f.message || '') + '</div>' +
      (f.why ? '<div class="l-why">' + esc(f.why) + '</div>' : '') +
      (f.snippet ? '<div class="l-snippet">' + esc(String(f.snippet).trim()) + '</div>' : '') + '</div></div>';
  }

  function fixCard(f, index) {
    const status = f.status || 'proposed';
    const pill = status === 'applied' ? '<span class="pill ok">Applied</span>' : status === 'reverted' ? '<span class="pill warn">Reverted</span>' : '<span class="pill neutral">Proposed</span>';
    const sev = ['critical', 'warning', 'info'].indexOf(f.severity) !== -1 ? f.severity : 'info';
    const source = f.source === 'ai' ? '<span class="pill info">AI patch</span>' : '<span class="chip plain">' + esc(f.rule || 'lint') + '</span>';
    const diff = (f.diff || '').split('\n').filter((line) => !line.startsWith('+++') && !line.startsWith('---'))
      .map((line) => {
        const cls = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
        return '<div class="diff-line ' + cls + '">' + esc(line || ' ') + '</div>';
      }).join('');
    let foot = '';
    if (status === 'proposed') foot = '<button class="btn primary sm" type="button" data-apply="' + esc(f.id) + '">Apply fix</button>' +
      '<span class="hint">A backup is saved first. Revert restores it.</span>';
    if (status === 'applied') {
      foot = '<button class="btn sm" type="button" data-revert="' + esc(f.id) + '">Revert</button>' +
        '<button class="btn primary sm" type="button" id="fix-verify-btn">' + icon('refresh', 12) + ' Re-run &amp; verify</button>';
    }
    if (status === 'reverted') foot = '<span class="hint">The file is back to its state before this fix.</span>';
    return '<div class="fix-card ' + esc(status) + '" style="--i:' + (index || 0) + '"><div class="fix-head">' + pill +
      '<span class="sev-tag ' + sev + '">' + sev + '</span><span class="fix-title">' + esc(f.title || 'Fix') + '</span>' + source + '</div>' +
      (f.rationale ? '<div class="fix-why">' + esc(f.rationale) + '</div>' : '') +
      '<div class="fix-meta">' + esc(basename(f.file || '')) + (f.line ? ':' + f.line : '') + ' · +' + esc(f.lines_added || 0) + ' −' + esc(f.lines_removed || 0) +
      (f.backup ? ' · backup saved' : '') + '</div>' +
      (diff ? '<div class="diff">' + diff + '</div>' : '') +
      (foot ? '<div class="fix-foot">' + foot + '</div>' : '') + '</div>';
  }

  function tabFixes(run) {
    const data = state.lintData;
    if (!data) return '<div class="loading-line"><span class="spinner"></span> Scanning the script…</div>';
    const findings = data.findings || [];
    const fixes = data.fixes || [];
    const proposed = fixes.filter((f) => f.status === 'proposed');
    const aiOn = state.overview && state.overview.ai && state.overview.ai.configured;
    let html = '<div class="row between" style="margin-bottom:12px"><div class="muted" style="font-size:12.5px">Static checks (mllint) read the script without running it. Safe fixes are written to the file with a backup; every fix can be reverted.</div>' +
      '<button class="btn sm" type="button" id="fixes-rescan">' + icon('refresh', 12) + ' Re-scan</button></div>';
    if (!data.script) {
      html += emptyState('No script on this run', 'Fixes need the script file. This run was started without a readable path.', '');
      return html;
    }
    html += '<div class="panel file-block"><div class="file-heading">' + icon('file', 13) + esc(basename(data.script)) +
      '<span class="faint" style="margin-left:auto">' + (findings.length ? findings.length + ' static finding' + (findings.length !== 1 ? 's' : '') : 'passes every rule') + '</span></div>' +
      (findings.length ? findings.map((f, i) => lintRowHtml(f, i, true)).join('')
        : '<div class="panel-body muted" style="font-size:12.5px">No static issues found in this script.</div>') + '</div>';
    html += '<div class="section-title" style="justify-content:space-between"><span>Fixes <span class="count">' + fixes.length + '</span></span>' +
      (proposed.length > 1 ? '<button class="btn sm primary" type="button" id="fix-apply-all">Apply all ' + proposed.length + ' safe fixes</button>' : '') + '</div>';
    if (!fixes.length) {
      html += '<div class="panel"><div class="panel-body muted" style="font-size:12.5px;line-height:1.6">No fixes yet. Fixes appear here when mllint finds something safe to rewrite (such as an unstable learning rate or a scheduler stepped too early), or when you ask the assistant for a patch.</div></div>';
    } else {
      html += fixes.map((f, i) => fixCard(f, i)).join('');
    }
    html += '<div class="panel ai-box"><div class="panel-head"><div><div class="panel-title">Ask for a patch</div>' +
      '<div class="panel-sub">' + (aiOn ? 'The configured model (' + esc(state.overview.ai.model) + ') proposes a minimal edit you can review before applying.'
        : 'Offline mode: patch generation needs a model key.') + '</div></div>' +
      '<span class="pill ' + (aiOn ? 'ok' : 'neutral') + '">' + (aiOn ? 'AI ready' : 'AI not configured') + '</span></div>' +
      '<div class="panel-body">' +
      (aiOn ? '<div class="field" style="margin-bottom:10px"><textarea id="ai-instruction" rows="2" placeholder="Optional: describe the change you want, e.g. &quot;use Adam with lr 1e-3&quot; or &quot;compute val_loss properly&quot;"></textarea></div>' +
        '<div class="row"><button class="btn primary" type="button" id="ai-propose">' + icon('spark', 13) + ' Propose AI patch</button>' +
        '<span class="hint" id="ai-propose-hint">You will see the diff before anything is written.</span></div>'
        : '<div class="hint">Add an API key in <a href="#/settings" style="color:var(--brand)">Settings</a> (or set <code>LANTAS_API_KEY</code>) to let a model propose patches. The offline diagnostician still explains findings and suggests fixes in the Assistant tab.</div>') +
      '</div></div>';
    return html;
  }

  function bindTabFixes(root) {
    const rescan = $('#fixes-rescan', root);
    if (rescan) rescan.addEventListener('click', async () => {
      rescan.disabled = true;
      try {
        const data = await api('/api/fixes/sync', { method: 'POST', body: { run: state.run.id } });
        state.lintData = data;
        updateHeaderTabsOnly();
        renderRunTab();
      } catch (err) { toast(err.message, 'error'); rescan.disabled = false; }
    });
    const applyAll = $('#fix-apply-all', root);
    if (applyAll) applyAll.addEventListener('click', async () => {
      applyAll.disabled = true;
      applyAll.innerHTML = '<span class="spinner"></span> Applying…';
      try {
        const res = await api('/api/fixes/apply', { method: 'POST', body: { run: state.run.id } });
        state.lintData.findings = res.findings || [];
        state.lintData.fixes = res.fixes || [];
        toast((res.applied || []).length + ' fix' + ((res.applied || []).length !== 1 ? 'es' : '') + ' applied. Re-run and verify to confirm.', 'ok');
        updateHeaderTabsOnly();
        renderRunTab();
      } catch (err) { toast(err.message, 'error'); applyAll.disabled = false; applyAll.textContent = 'Apply all safe fixes'; }
    });
    $$('[data-apply]', root).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api('/api/fixes/apply', { method: 'POST', body: { run: state.run.id, id: btn.getAttribute('data-apply') } });
        state.lintData.findings = res.findings || [];
        state.lintData.fixes = res.fixes || [];
        toast('Fix applied. Re-run and verify to confirm the finding is gone.', 'ok');
        updateHeaderTabsOnly();
        renderRunTab();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    }));
    $$('[data-revert]', root).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api('/api/fixes/revert', { method: 'POST', body: { run: state.run.id, id: btn.getAttribute('data-revert') } });
        state.lintData.findings = res.findings || [];
        state.lintData.fixes = res.fixes || [];
        toast('Fix reverted. The file is restored from the backup.');
        updateHeaderTabsOnly();
        renderRunTab();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    }));
    const vb = $('#fix-verify-btn', root);
    if (vb) vb.addEventListener('click', runVerify);
    const propose = $('#ai-propose', root);
    if (propose) propose.addEventListener('click', async () => {
      const hint = $('#ai-propose-hint', root);
      const instruction = ($('#ai-instruction', root) || {}).value || '';
      propose.disabled = true;
      if (hint) hint.innerHTML = '<span class="spinner"></span> Asking the model…';
      try {
        const res = await api('/api/fixes/propose', { method: 'POST', body: { run: state.run.id, instruction: instruction } });
        state.lintData.fixes = res.fixes || [];
        toast('Patch proposed: ' + res.fix.title + '. Review the diff, then apply.');
        updateHeaderTabsOnly();
        renderRunTab();
      } catch (err) {
        toast(err.message, 'error');
        propose.disabled = false;
        if (hint) hint.textContent = 'You will see the diff before anything is written.';
      }
    });
  }

  // ------------------------------------------------------------------ tab: output
  function tabOutput(run) {
    let html = '';
    const crash = run.crash;
    if (crash) {
      html += '<div class="crash-card"><h3>' + esc(crash.type || 'Exception') + ': ' + esc(crash.message || '') + '</h3>' +
        (crash.file ? '<div class="crash-loc">' + esc(crash.file) + ':' + esc(crash.line) + (crash.function ? ' in ' + esc(crash.function) + '()' : '') + '</div>' : '') +
        (crash.code ? '<div class="crash-code">' + esc(crash.code) + '</div>' : '') +
        (crash.values && Object.keys(crash.values).length ? '<div class="f-evidence" style="margin-top:10px">' + Object.keys(crash.values).map((k) => '<span class="ev"><span>' + esc(k) + '</span><b>' + esc(fmtNum(crash.values[k], 5)) + '</b></span>').join('') + '</div>' : '') +
        (crash.traceback ? '<pre class="traceback">' + esc(crash.traceback) + '</pre>' : '') + '</div>';
    }
    html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Captured output</div><div class="panel-sub">stdout and stderr of this run (for runs started from the app)</div></div>' +
      '<button class="btn sm ghost" type="button" id="copy-output"' + (state.output ? '' : ' disabled') + '>' + icon('copy', 13) + ' Copy</button></div><div class="panel-body">' +
      (state.output ? '<pre class="output-log" id="output-log">' + esc(state.output) + '</pre>'
        : '<div class="muted" style="font-size:12.5px">No captured output. Runs started from a terminal print to that terminal instead.</div>') +
      '</div></div>';
    const events = (run.events || []).slice(-60).reverse();
    const eventPanel = '<div class="panel"><div class="panel-head"><div><div class="panel-title">Events</div><div class="panel-sub">' + esc((run.events || []).length) + ' recorded</div></div></div><div class="panel-body tight" style="max-height:340px;overflow-y:auto">' +
      (events.length ? events.map((ev) => '<div class="event-row"><span class="e-time">' + esc(clock(ev.ts || ev.t)) + '</span><span class="e-text">' + eventText(ev) + '</span></div>').join('')
        : '<div class="muted" style="padding:8px 0;font-size:12.5px">No events.</div>') + '</div></div>';
    const cost = run.cost || {};
    const rows = [
      ['Run ID', run.id], ['Script', run.script || '–'], ['Arguments', (run.argv || []).join(' ') || '–'], ['Working directory', run.cwd || '–'],
      ['Process', run.pid ? 'pid ' + run.pid : '–'], ['Parent run', run.parent || '–'], ['Started', run.started ? new Date(run.started * 1000).toLocaleString() : '–'],
      ['Duration', fmtDur(run.duration)], ['Step', fmtNum(run.step, 6)], ['Frames read', fmtInt(run.frames) + (run.dropped ? ' (' + run.dropped + ' dropped)' : '')],
      ['Sensitivity', String(run.sensitivity)], ['Sampling interval', run.interval ? Number(run.interval) + ' s' : '–'],
      ['Lantas overhead', (cost.percent_of_run !== undefined && cost.percent_of_run !== null) ? Number(cost.percent_of_run).toFixed(2) + '% (' + (cost.samples || 0) + ' samples)' : '–'],
      ['Version', 'Lantas ML Debugger ' + (run.version || '')],
    ];
    const detailPanel = '<div class="panel"><div class="panel-head"><div><div class="panel-title">Run details</div><div class="panel-sub">What Lantas recorded about this session</div></div></div><div class="panel-body"><dl class="kv">' +
      rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(String(r[1])) + '</dd>').join('') + '</dl></div></div>';
    html += '<div class="details-2" style="margin-top:12px">' + eventPanel + detailPanel + '</div>';
    return html;
  }

  function bindTabOutput(root) {
    const btn = $('#copy-output', root);
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const text = state.output || '';
      if (!text) return;
      let ok = false;
      try { await navigator.clipboard.writeText(text); ok = true; } catch (err) { ok = false; }
      if (!ok) {
        const pre = $('#output-log', root);
        if (pre) {
          const range = document.createRange(); range.selectNodeContents(pre);
          const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
          try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
        }
      }
      toast(ok ? 'Output copied' : 'Could not copy automatically — the text is selected', ok ? '' : 'warn');
    });
  }

  // ------------------------------------------------------------------ chat
  function renderMessageText(text) {
    let html = esc(text || '');
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    return html;
  }

  function chatLogHtml(chat) {
    if (!chat.messages.length) return '';
    return chat.messages.map((m) => {
      if (m.role === 'bot' && m.pending) {
        return '<div class="msg bot streaming"><span class="dots"><i></i><i></i><i></i></span> Reading the run and the code…</div>';
      }
      return '<div class="msg ' + m.role + '">' + renderMessageText(m.content) +
        (m.role === 'bot' && !m.pending ? '<div class="msg-meta">' + esc(m.mode === 'ai' ? 'AI · ' + (m.model || 'model') : 'offline diagnostician') + '</div>' : '') + '</div>';
    }).join('');
  }

  function mountChat(root, runId, run, initialQuestion) {
    const chat = chatState(runId);
    const aiOn = state.overview && state.overview.ai && state.overview.ai.configured;
    const suggestions = ['Why is the loss behaving this way?', 'What should I fix first?', 'Is the validation metric trustworthy?', 'Explain the findings'];
    const panel = document.createElement('div');
    panel.className = 'panel';
    const sub = (run && run.script_name ? run.script_name + ' · ' : '') + (aiOn ? 'AI: ' + (state.overview.ai.model || 'configured') + ' with run context' : 'offline diagnostician · add a model key in Settings for open-ended AI');
    panel.innerHTML = '<div class="panel-head"><div><div class="panel-title">Ask about this run</div><div class="panel-sub">' + esc(sub) + '</div></div>' +
      '<span class="pill ' + (aiOn ? 'ok' : 'neutral') + '">' + (aiOn ? 'AI' : 'Offline') + '</span></div>' +
      '<div class="chat"><div class="chat-log" id="chat-log"></div>' +
      '<div class="chat-suggest" id="chat-suggest">' + suggestions.map((s) => '<button type="button" class="suggest-chip">' + esc(s) + '</button>').join('') + '</div>' +
      '<form class="chat-form" id="chat-form"><textarea id="chat-input" rows="1" placeholder="Ask why something happened, or what to change…" aria-label="Ask about this run"></textarea>' +
      '<button class="btn brand send-btn" type="submit" id="chat-send" aria-label="Send">' + icon('send', 16) + '</button></form></div>';
    root.appendChild(panel);
    const log = $('#chat-log', panel);
    const input = $('#chat-input', panel);
    const sendBtn = $('#chat-send', panel);
    function paintLog() {
      if (!chat.messages.length) {
        log.innerHTML = '<div class="chat-empty"><span class="mark" aria-hidden="true"></span><h3>Ask anything about this run</h3><p>Why did the loss spike? Is the validation metric real? What is the smallest change that fixes it? Answers use this run\'s numbers, findings and code.</p></div>';
        return;
      }
      log.innerHTML = chatLogHtml(chat);
      log.scrollTop = log.scrollHeight;
    }
    paintLog();
    async function send(question) {
      question = (question || '').trim();
      if (!question || chat.pending) return;
      const history = chat.messages.filter((m) => !m.pending).slice(-8).map((m) => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: m.content }));
      chat.messages.push({ role: 'user', content: question });
      chat.messages.push({ role: 'bot', content: '', pending: true });
      chat.pending = true;
      input.value = '';
      input.style.height = 'auto';
      paintLog();
      sendBtn.disabled = true;
      try {
        const res = await api('/api/chat', { method: 'POST', body: { run: runId, question: question, history: history } });
        chat.messages.pop();
        chat.messages.push({ role: 'bot', content: res.reply || '', mode: res.mode, model: res.model });
      } catch (err) {
        chat.messages.pop();
        chat.messages.push({ role: 'bot', content: 'That request failed: ' + err.message });
      }
      chat.pending = false;
      sendBtn.disabled = false;
      paintLog();
      input.focus();
    }
    const form = $('#chat-form', panel);
    form.addEventListener('submit', (ev) => { ev.preventDefault(); send(input.value); });
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(input.value); }
    });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(160, input.scrollHeight) + 'px'; });
    $$('.suggest-chip', panel).forEach((chip) => chip.addEventListener('click', () => send(chip.textContent)));
    if (initialQuestion) send(initialQuestion);
  }

  // ------------------------------------------------------------------ lint page
  async function showLint() {
    if (state.current.kind === 'run') closeStream();
    state.current = { kind: 'lint', id: null };
    setActiveNav('lint');
    openTab(docForRoute({ name: 'lint' }));
    setCrumbs([{ label: 'Lantas ML', href: '#/' }, { label: 'lint', icon: 'code' }]);
    renderDock();
    let overview;
    try { overview = await loadOverview(); } catch (err) { overview = state.overview || { default_dir: '' }; }
    if (overview) renderSidebar(overview);
    if (!state.lint) state.lint = { paths: '', findings: null, applied: [], skipped: [], busy: false };
    const lintState = state.lint;
    const defaultDir = (overview && overview.default_dir) || '';
    const projects = Array.from(new Set([defaultDir].concat(((overview && overview.runs) || []).map((r) => r.project)).filter(Boolean))).slice(0, 6);
    if (lintState.paths === '' && defaultDir) lintState.paths = defaultDir;
    view().innerHTML = '<div class="page"><div class="page-head"><div><h1>Lint</h1>' +
      '<div class="page-sub">mllint reads training code without running it and finds bugs that cost epochs: losses with the wrong activation, forgotten zero_grad, stale validation, unstable learning rates, and more. Safe fixes are applied with a backup.</div></div></div>' +
      '<div class="panel"><div class="panel-body"><div class="row" style="align-items:flex-end">' +
      '<div class="grow"><div class="field" style="margin-bottom:0"><label for="lint-paths">Files or folders to scan <span class="faint">(one per line, default: current project)</span></label>' +
      '<textarea id="lint-paths" rows="2" spellcheck="false">' + esc(lintState.paths) + '</textarea></div></div>' +
      '<button class="btn primary" type="button" id="lint-scan">' + icon('search', 13) + ' Scan</button>' +
      '<button class="btn" type="button" id="lint-fix">' + icon('spark', 13) + ' Apply safe fixes</button></div>' +
      (projects.length > 1 ? '<div class="row" style="margin-top:9px;gap:6px"><span class="hint">Recent projects:</span>' + projects.map((p) => '<button class="suggest-chip" type="button" data-lint-path="' + esc(p) + '">' + esc(basename(p) || p) + '</button>').join('') + '</div>' : '') +
      '</div></div><div id="lint-results" style="margin-top:14px"></div></div>';
    const pathsBox = $('#lint-paths');
    $$('[data-lint-path]').forEach((btn) => btn.addEventListener('click', () => { pathsBox.value = btn.getAttribute('data-lint-path'); lintState.paths = pathsBox.value; runLint(false); }));
    $('#lint-scan').addEventListener('click', () => { lintState.paths = pathsBox.value; runLint(false); });
    $('#lint-fix').addEventListener('click', () => { lintState.paths = pathsBox.value; runLint(true); });
    renderDock();
    if (!lintState.findings) await runLint(false);
    else { syncLintButtons(); renderLintResults(); }
  }

  function syncLintButtons() {
    const btn = document.getElementById('lint-fix');
    if (!btn) return;
    const has = !!(state.lint && state.lint.findings && state.lint.findings.some((f) => f.fixable));
    btn.disabled = !has;
  }

  async function runLint(apply) {
    const lintState = state.lint;
    if (!lintState || lintState.busy) return;
    lintState.busy = true;
    const results = document.getElementById('lint-results');
    if (results) results.innerHTML = '<div class="loading-line"><span class="spinner"></span> ' + (apply ? 'Applying safe fixes and re-scanning…' : 'Scanning…') + '</div>';
    syncLintButtons();
    try {
      const res = await api('/api/lint', { method: 'POST', body: { paths: lintState.paths, apply: !!apply } });
      lintState.findings = res.findings || [];
      lintState.applied = res.applied || [];
      lintState.skipped = res.skipped || [];
      if (apply) {
        const n = lintState.applied.length;
        toast(n ? n + ' fix' + (n !== 1 ? 'es' : '') + ' applied' + (lintState.skipped.length ? ', ' + lintState.skipped.length + ' skipped' : '') : 'No safe fixes were applicable', n ? 'ok' : 'warn');
      }
    } catch (err) {
      lintState.busy = false;
      toast(err.message, 'error');
      if (results) { results.innerHTML = errorPanel(err.message); bindErrorPanel(results); }
      syncLintButtons();
      return;
    }
    lintState.busy = false;
    syncLintButtons();
    if (state.current.kind !== 'lint') return;
    renderLintResults();
  }

  function renderLintResults() {
    const lintState = state.lint;
    const box = document.getElementById('lint-results');
    if (!box || !lintState) return;
    const findings = lintState.findings || [];
    const files = Array.from(new Set(findings.map((f) => f.file || '(unknown)')));
    const fixable = findings.filter((f) => f.fixable).length;
    const sevCounts = severities(findings);
    let html = '<div class="lint-summary">' +
      '<span class="summary-chip pill">' + files.length + ' file' + (files.length !== 1 ? 's' : '') + ' scanned</span>' +
      '<span class="pill ' + (findings.length ? 'warn' : 'ok') + '">' + findings.length + ' finding' + (findings.length !== 1 ? 's' : '') + '</span>' +
      (sevCounts.critical ? '<span class="pill err">' + sevCounts.critical + ' critical</span>' : '') +
      (sevCounts.warning ? '<span class="pill warn">' + sevCounts.warning + ' warning' + (sevCounts.warning !== 1 ? 's' : '') + '</span>' : '') +
      (sevCounts.info ? '<span class="pill info">' + sevCounts.info + ' note' + (sevCounts.info !== 1 ? 's' : '') + '</span>' : '') +
      (fixable ? '<span class="pill ok">' + fixable + ' safe fix' + (fixable !== 1 ? 'es' : '') + ' available</span>' : '') + '</div>';
    if (lintState.applied.length) {
      html += '<div class="panel applied-panel"><div class="panel-body"><div class="applied-head">' + icon('check', 14) + ' Applied ' + lintState.applied.length + ' safe fix' + (lintState.applied.length !== 1 ? 'es' : '') + '</div>' +
        lintState.applied.map((a) => '<div class="applied-item">' + esc(basename(a.file)) + (a.line ? ':' + esc(a.line) : '') + ' — ' + esc(a.title) + '</div>').join('') +
        (lintState.skipped.length ? '<div class="hint" style="margin-top:6px">' + lintState.skipped.length + ' skipped: ' + lintState.skipped.map((s) => esc(s.title || basename(s.file || '')) + (s.error ? ' (' + esc(s.error) + ')' : '')).join('; ') + '</div>' : '') +
        '</div></div>';
    }
    if (!findings.length) {
      html += emptyState('No lint findings', 'The scanned code passes every mllint rule. Point it at your training script, or scan a whole project folder.', '', 'ok');
    } else {
      const byFile = {};
      findings.forEach((f) => { const key = f.file || '(unknown)'; (byFile[key] = byFile[key] || []).push(f); });
      let idx = 0;
      Object.keys(byFile).sort().forEach((file) => {
        html += '<div class="panel file-block"><div class="file-heading">' + icon('file', 13) + esc(file) +
          '<span class="faint" style="margin-left:auto">' + byFile[file].length + ' finding' + (byFile[file].length !== 1 ? 's' : '') + '</span></div>' +
          byFile[file].map((f) => lintRowHtml(f, idx++, true)).join('') + '</div>';
      });
    }
    box.innerHTML = html;
    renderDock();
  }

  // ------------------------------------------------------------------ assistant page
  function mountAssistantChat() {
    const box = document.getElementById('asst-chat');
    if (!box || !state.assistantRun) return;
    box.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.className = 'tab-pane';
    box.appendChild(wrapper);
    const summary = ((state.overview && state.overview.runs) || []).find((r) => r.id === state.assistantRun) || null;
    mountChat(wrapper, state.assistantRun, summary, null);
  }

  async function showAssistant() {
    if (state.current.kind === 'run') closeStream();
    state.current = { kind: 'assistant', id: null };
    setActiveNav('assistant');
    openTab(docForRoute({ name: 'assistant' }));
    setCrumbs([{ label: 'Lantas ML', href: '#/' }, { label: 'assistant', icon: 'chat' }]);
    renderDock();
    let overview;
    try { overview = await loadOverview(true); } catch (err) { view().innerHTML = errorPanel(err.message); bindErrorPanel(view()); return; }
    renderSidebar(overview);
    const runs = overview.runs || [];
    if (!runs.length) {
      view().innerHTML = '<div class="page"><div class="page-head"><div><h1>Assistant</h1><div class="page-sub">Ask questions about any run Lantas has recorded.</div></div></div>' +
        emptyState('No runs to talk about yet', 'Start a run first. The assistant answers from the run\'s findings, series, tensors and source code.',
          '<button class="btn primary" type="button" id="asst-new-run">' + icon('plus', 14) + ' New run</button>') + '</div>';
      const nb = document.getElementById('asst-new-run');
      if (nb) nb.addEventListener('click', openLauncher);
      return;
    }
    const selected = state.assistantRun && runs.some((r) => r.id === state.assistantRun) ? state.assistantRun : runs[0].id;
    state.assistantRun = selected;
    view().innerHTML = '<div class="page"><div class="page-head"><div><h1>Assistant</h1>' +
      '<div class="page-sub">Ask questions about any run Lantas has recorded. Answers use the run\'s findings, numbers and source code.</div></div>' +
      '<div class="page-actions"><label class="muted" for="asst-run" style="font-size:12px">Run</label>' +
      '<select id="asst-run" style="width:auto;min-width:250px;max-width:100%">' + runs.map((r) =>
        '<option value="' + esc(r.id) + '"' + (r.id === selected ? ' selected' : '') + '>' + esc((r.script_name || r.id) + ' · ' + (STATUS_LABEL[r.status] || r.status || '') + ' · ' + timeAgo(r.started)) + '</option>').join('') + '</select></div></div>' +
      '<div id="asst-chat"></div></div>';
    const sel = document.getElementById('asst-run');
    sel.addEventListener('change', () => { state.assistantRun = sel.value; mountAssistantChat(); });
    mountAssistantChat();
  }

  // ------------------------------------------------------------------ settings page
  async function showSettings() {
    if (state.current.kind === 'run') closeStream();
    state.current = { kind: 'settings', id: null };
    setActiveNav('settings');
    openTab(docForRoute({ name: 'settings' }));
    setCrumbs([{ label: 'Lantas ML', href: '#/' }, { label: 'settings', icon: 'sliders' }]);
    renderDock();
    view().innerHTML = '<div class="loading-line"><span class="spinner"></span> Loading settings…</div>';
    let config;
    try { config = await api('/api/config'); } catch (err) { view().innerHTML = errorPanel(err.message); bindErrorPanel(view()); return; }
    state.settings = config;
    const ai = config.ai || {};
    view().innerHTML = '<div class="page"><div class="page-head"><div><h1>Settings</h1>' +
      '<div class="page-sub">Stored on this machine in <span class="mono">' + esc(config.config_path) + '</span>. Environment variables override the AI settings.</div></div></div>' +
      '<div class="settings-grid">' +
      '<div class="panel"><div class="panel-head"><div><div class="panel-title">Diagnosis engine</div><div class="panel-sub">How eagerly Lantas raises findings in new runs</div></div>' + icon('gauge', 16, 'faint') + '</div><div class="panel-body">' +
      '<div class="field"><label for="set-sens">Sensitivity — <b id="set-sens-val" class="mono" style="color:var(--text)">' + esc(config.sensitivity) + '</b></label>' +
      '<input id="set-sens" type="range" min="0.05" max="0.95" step="0.05" value="' + esc(config.sensitivity) + '">' +
      '<div class="range-row"><span>Quiet · fewer false alarms</span><span>Eager · catches small drifts</span></div></div>' +
      '<div class="row" style="align-items:flex-start"><div class="field grow"><label for="set-interval">Sampling interval (seconds)</label><input id="set-interval" type="number" min="0.005" max="30" step="0.01" value="' + esc(config.interval) + '"></div>' +
      '<div class="field grow"><label for="set-tensor">Tensor probe interval (seconds)</label><input id="set-tensor" type="number" min="0.1" max="3600" step="0.5" value="' + esc(config.tensor_interval) + '"></div></div>' +
      '<label class="toggle" style="margin-bottom:8px"><input id="set-hooks" type="checkbox"' + (config.layer_hooks ? ' checked' : '') + '><span class="track"></span><span>Sample PyTorch layer activations and gradients</span></label>' +
      '<div class="hint">New settings apply to runs started after saving. Existing runs keep the settings they recorded.</div>' +
      '</div></div>' +
      '<div class="panel"><div class="panel-head"><div><div class="panel-title">AI assistant</div><div class="panel-sub">Optional. Lantas works fully without it</div></div>' +
      '<span class="pill ' + (ai.configured ? 'ok' : 'neutral') + '">' + (ai.configured ? 'Configured · ' + esc(ai.model) : 'Offline mode') + '</span></div><div class="panel-body">' +
      '<div class="hint" style="margin-bottom:12px">Any OpenAI-compatible chat-completions API works: OpenAI, OpenRouter, a local Ollama or vLLM server. Without a key the assistant uses the deterministic offline diagnostician and never leaves this machine.</div>' +
      '<div class="field"><label for="set-key">API key' + (ai.key_from_config ? ' <span class="pill ok" style="margin-left:6px">stored</span>' : '') + '</label>' +
      '<input id="set-key" type="password" autocomplete="off" placeholder="' + (ai.configured ? (ai.source && ai.source.indexOf('env:') === 0 ? 'provided by ' + esc(ai.source) : '•••••••• (leave empty to keep)') : 'sk-…') + '"></div>' +
      '<div class="row" style="align-items:flex-start"><div class="field grow"><label for="set-model">Model</label><input id="set-model" type="text" value="' + esc(ai.model || '') + '" placeholder="gpt-4o-mini" spellcheck="false"></div>' +
      '<div class="field grow"><label for="set-base">Base URL</label><input id="set-base" type="text" value="' + esc(ai.base_url || '') + '" placeholder="https://api.openai.com/v1" spellcheck="false"></div></div>' +
      (ai.key_from_config ? '<label class="toggle" style="margin-bottom:12px"><input id="set-clear-key" type="checkbox"><span class="track"></span><span>Remove the stored key</span></label>' : '') +
      '<div class="hint">Environment variables <span class="mono">LANTAS_API_KEY</span>, <span class="mono">OPENAI_API_KEY</span> and <span class="mono">OPENROUTER_API_KEY</span> take priority over the stored key.</div>' +
      '</div></div></div>' +
      '<div class="settings-actions"><button class="btn primary" type="button" id="settings-save">Save settings</button>' +
      '<span class="hint" id="settings-hint"></span></div>' +
      '<div class="panel about-panel"><div class="panel-head"><div><div class="panel-title">About this install</div></div></div><div class="panel-body"><dl class="kv">' +
      '<dt>Lantas home</dt><dd>' + esc(config.home) + '</dd><dt>Config file</dt><dd>' + esc(config.config_path) + '</dd><dt>Version</dt><dd>Lantas ML Debugger ' + esc(config.version) + '</dd>' +
      '<dt>CLI</dt><dd>lantas-ml run · lantas-ml demo · lantas-ml sessions · lantas-ml lint · lantas-ml fix · lantas-ml verify · lantas-ml explain</dd></dl></div></div></div>';
    const sens = $('#set-sens');
    sens.addEventListener('input', () => { $('#set-sens-val').textContent = Number(sens.value).toFixed(2); });
    $('#settings-save').addEventListener('click', async () => {
      const btn = $('#settings-save');
      const hint = $('#settings-hint');
      btn.disabled = true;
      if (hint) hint.innerHTML = '<span class="spinner"></span> Saving…';
      const body = {
        sensitivity: Number($('#set-sens').value),
        interval: Number($('#set-interval').value),
        tensor_interval: Number($('#set-tensor').value),
        layer_hooks: $('#set-hooks').checked,
        ai: { model: $('#set-model').value.trim(), base_url: $('#set-base').value.trim() },
      };
      const key = $('#set-key').value.trim();
      if (key) body.ai.api_key = key;
      const clear = $('#set-clear-key');
      if (clear && clear.checked) body.ai.clear_api_key = true;
      try {
        await api('/api/config', { method: 'POST', body: body });
        toast('Settings saved', 'ok');
        loadOverview(true).then(renderSidebar).catch(() => {});
        showSettings();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; if (hint) hint.textContent = ''; }
    });
  }

  // ------------------------------------------------------------------ router
  function parseHash() {
    const raw = (location.hash || '#/').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean).map(decodeURIComponent);
    if (!parts.length) return { name: 'overview' };
    if (parts[0] === 'runs' && parts[1]) return { name: 'run', id: parts[1], tab: parts[2] || 'overview' };
    if (parts[0] === 'lint') return { name: 'lint' };
    if (parts[0] === 'assistant') return { name: 'assistant' };
    if (parts[0] === 'settings') return { name: 'settings' };
    return { name: 'overview' };
  }

  function route() {
    closePalette();
    closeDemoMenu();
    document.body.classList.remove('side-open');
    if (window.matchMedia('(max-width: 900px)').matches) document.body.classList.add('tree-hidden');
    const r = parseHash();
    if (r.name !== 'run' || !state.current.id || state.current.id !== r.id) {
      if (state.current.kind === 'run' && r.name !== 'run') closeStream();
    }
    openTab(docForRoute(r));
    renderTabs();
    if (r.name === 'overview') showOverview();
    else if (r.name === 'run') {
      if (state.current.kind === 'run' && state.current.id === r.id && state.run) {
        const wanted = RUN_TABS.indexOf(r.tab) !== -1 ? r.tab : 'overview';
        if (wanted !== state.tab) switchRunTab(wanted);
        else renderRunPage();
      } else showRun(r.id);
    }
    else if (r.name === 'lint') showLint();
    else if (r.name === 'assistant') showAssistant();
    else if (r.name === 'settings') showSettings();
    setViewScroll(0);
  }

  // ------------------------------------------------------------------ boot
  function buildStars() {
    const host = document.getElementById('desktop-stars');
    if (!host) return;
    let seed = 41;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let html = '';
    for (let i = 0; i < 70; i++) {
      html += '<i style="left:' + (rand() * 100).toFixed(2) + '%;top:' + (rand() * 72).toFixed(2) + '%;opacity:' + (0.22 + rand() * 0.55).toFixed(2) + ';animation-delay:-' + (rand() * 6).toFixed(2) + 's"></i>';
    }
    host.innerHTML = html;
  }

  function closeDemoMenu() {
    if (!state.demoMenu) return;
    state.demoMenu = false;
    const root = document.getElementById('menu-root');
    if (root) root.innerHTML = '';
    const btn = document.getElementById('exec-menu');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function openDemoMenu(anchor) {
    if (state.demoMenu) { closeDemoMenu(); return; }
    const root = document.getElementById('menu-root');
    const overview = state.overview || { demos: [] };
    state.demoMenu = true;
    if (anchor) anchor.setAttribute('aria-expanded', 'true');
    const rect = anchor ? anchor.getBoundingClientRect() : { bottom: 60, right: 60 };
    root.innerHTML = '<div class="demo-menu" role="menu" aria-label="Run a demo" style="top:' + Math.round(rect.bottom + 8) + 'px;right:' + Math.max(10, Math.round(window.innerWidth - rect.right)) + 'px">' +
      '<div class="demo-menu-title">Run a demo</div>' +
      (overview.demos || []).map((d) => '<button type="button" role="menuitem" class="demo-menu-item" data-menu-demo="' + esc(d.name) + '">' + icon('play', 11) +
        '<span><b>' + esc(d.name) + '</b><small>' + esc(d.blurb) + '</small></span></button>').join('') +
      '<div class="demo-menu-sep"></div>' +
      '<button type="button" role="menuitem" class="demo-menu-item" data-menu-action="new">' + icon('plus', 12) + '<span><b>New run…</b><small>Pick any training script</small></span></button></div>';
    $$('[data-menu-demo]', root).forEach((btn) => btn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const name = btn.getAttribute('data-menu-demo');
      btn.disabled = true;
      try {
        const res = await api('/api/run', { method: 'POST', body: { demo: name } });
        state.pids[res.id] = res.pid;
        closeDemoMenu();
        toast('Started demo run: ' + name);
        location.hash = '#/runs/' + encodeURIComponent(res.id);
      } catch (err) { btn.disabled = false; closeDemoMenu(); toast(err.message, 'error'); }
    }));
    const newItem = $('[data-menu-action="new"]', root);
    if (newItem) newItem.addEventListener('click', () => { closeDemoMenu(); openLauncher(); });
    setTimeout(() => {
      const off = (ev) => {
        if (ev.target.closest && (ev.target.closest('.demo-menu') || ev.target.closest('#exec-menu'))) return;
        closeDemoMenu();
        document.removeEventListener('mousedown', off);
      };
      document.addEventListener('mousedown', off);
    }, 0);
  }

  function startAtRuns() {
    // When a browser opens /app again, it can put the old hash back (#/lint, #/runs/ID) from the
    // last session, or scroll the old page back. The workspace should open at Runs instead.
    if (!location.hash || !location.hash.replace(/^#\/?/, '')) return false;
    // Only the session's own entries carry { lantas: 1 }. A typed or clicked link has none,
    // a restored entry has null: for example after a browser that reloads a hidden tab itself.
    if (history.state && history.state.lantas) return false;
    return /\/app\/?$/.test(location.pathname);
  }

  function boot() {
    buildStars();
    if (window.matchMedia('(max-width: 900px)').matches) document.body.classList.add('tree-hidden');
    const treeBody = document.getElementById('tree-body');
    if (treeBody) treeBody.innerHTML = treeHtml();
    const paletteBtn = document.getElementById('palette-btn');
    if (paletteBtn) paletteBtn.addEventListener('click', openPalette);
    const toggleTree = document.getElementById('toggle-tree');
    if (toggleTree) toggleTree.addEventListener('click', () => document.body.classList.toggle('tree-hidden'));
    const treeHide = document.getElementById('tree-hide');
    if (treeHide) treeHide.addEventListener('click', () => document.body.classList.add('tree-hidden'));
    const execPlay = document.getElementById('exec-play');
    if (execPlay) execPlay.addEventListener('click', openLauncher);
    const execMenu = document.getElementById('exec-menu');
    if (execMenu) execMenu.addEventListener('click', (ev) => { ev.stopPropagation(); openDemoMenu(execMenu); });
    const treeNew = document.getElementById('tree-new');
    if (treeNew) treeNew.addEventListener('click', openLauncher);
    const treeRefresh = document.getElementById('tree-refresh');
    if (treeRefresh) treeRefresh.addEventListener('click', async () => {
      try {
        const ov = await loadOverview(true);
        renderSidebar(ov);
        renderTabs();
        if (state.current.kind === 'overview') renderOverviewPage(ov, false);
        toast('Runs refreshed');
      } catch (err) { toast(err.message, 'error'); }
    });
    const treeCollapse = document.getElementById('tree-collapse');
    if (treeCollapse) treeCollapse.addEventListener('click', () => { state.treeCollapsed = !state.treeCollapsed; renderSidebar(state.overview); });
    $$('#tree .tools [data-rail]').forEach((btn) => btn.addEventListener('click', () => {
      const rail = btn.getAttribute('data-rail');
      if (rail === 'explorer') { location.hash = '#/'; document.body.classList.remove('tree-hidden'); }
      else if (rail === 'search') openPalette();
      else if (rail === 'lint') location.hash = '#/lint';
      else if (rail === 'assistant') location.hash = '#/assistant';
      else if (rail === 'settings') location.hash = '#/settings';
      else if (rail === 'new') openLauncher();
    }));
    const project = document.getElementById('project');
    if (project) project.addEventListener('click', (ev) => { if (ev.target.closest('#tree-launch')) openLauncher(); });
    const tabHistory = document.getElementById('tab-history');
    if (tabHistory) tabHistory.addEventListener('click', reopenTab);
    const tabPlus = document.getElementById('tab-plus');
    if (tabPlus) tabPlus.addEventListener('click', openLauncher);
    const toggleOutput = document.getElementById('toggle-output');
    if (toggleOutput) toggleOutput.addEventListener('click', () => { state.dock.open = !state.dock.open; renderDock(); });
    const dockClear = document.getElementById('dock-clear');
    if (dockClear) dockClear.addEventListener('click', () => {
      state.dock.filter = '';
      state.dock.levels = { logs: true, errors: true, warnings: true, info: true };
      state.dock.open = true;
      renderDock();
    });

    document.addEventListener('keydown', (ev) => {
      const mod = ev.metaKey || ev.ctrlKey;
      if (mod && (ev.key === 'k' || ev.key === 'K')) {
        ev.preventDefault();
        if (state.palette.open) closePalette(); else openPalette();
        return;
      }
      if (state.palette.open) {
        if (ev.key === 'Escape') { ev.preventDefault(); closePalette(); }
        else if (ev.key === 'ArrowDown') { ev.preventDefault(); state.palette.index = Math.min(state.palette.items.length - 1, state.palette.index + 1); highlightPalette(); }
        else if (ev.key === 'ArrowUp') { ev.preventDefault(); state.palette.index = Math.max(0, state.palette.index - 1); highlightPalette(); }
        else if (ev.key === 'Enter') { ev.preventDefault(); runPaletteItem(state.palette.index); }
        return;
      }
      if (ev.key === 'Escape') { closeDemoMenu(); document.body.classList.remove('side-open'); return; }
      if (ev.key === '/' && !isEditable(ev.target) && !state.modalOpen) { ev.preventDefault(); openPalette(); }
    });

    window.addEventListener('hashchange', () => {
      if (!(history.state && history.state.lantas)) history.replaceState({ lantas: 1 }, '', location.href);
      route();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.current.kind !== 'run' || !state.run) return;
        if (state.tab === 'overview' || state.tab === 'layers' || state.tab === 'findings' || state.tab === 'fixes') {
          const y = viewScroll();
          renderRunTab();
          setViewScroll(y);
        }
      }, 180);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden || state.modalOpen || state.palette.open) return;
      loadOverview(true).then((ov) => updateOverviewLive(ov)).catch(() => {});
    });

    setInterval(() => {
      if (document.hidden || state.modalOpen || state.palette.open || state.refreshing) return;
      state.refreshing = true;
      loadOverview(true).then((ov) => updateOverviewLive(ov)).catch(() => {}).then(() => { state.refreshing = false; });
    }, 8000);

    state.tabs = [];
    openTab(docForRoute({ name: 'overview' }));
    loadOverview(true).then((ov) => renderSidebar(ov)).catch(() => {});
    const keepRuns = startAtRuns();
    if (keepRuns) {
      // The browser restored an old hash from the last session just before this script ran.
      history.replaceState({ lantas: 1 }, '', location.pathname + location.search);
      if (!location.hash) history.scrollRestoration = 'manual';
    }
    route();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
