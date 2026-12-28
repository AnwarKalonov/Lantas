/* Lantas app — vanilla JS single-page front end. No build step, no dependencies. */
(function () {
  'use strict';

  // ------------------------------------------------------------------ tiny helpers
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const view = () => document.getElementById('view');

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function num(value) {
    return value === null || value === undefined ? NaN : Number(value);
  }

  function fmtNum(value, digits) {
    digits = digits || 4;
    if (value === null || value === undefined) return '–';
    if (typeof value === 'boolean') return String(value);
    const n = Number(value);
    if (!isFinite(n)) return Number.isNaN(n) ? 'nan' : (n > 0 ? 'inf' : '-inf');
    if (n === 0) return '0';
    const a = Math.abs(n);
    if (a >= 1e-3 && a < 1e6) {
      let s = Number(n.toPrecision(digits)).toString();
      return s;
    }
    return n.toExponential(Math.max(1, digits - 1)).replace('e+', 'e');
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
    const d = new Date(Number(ts) * 1000);
    return d.toLocaleTimeString([], { hour12: false });
  }

  function clockMs(ts) {
    if (!ts) return '–';
    const d = new Date(Number(ts) * 1000);
    return d.toLocaleTimeString([], { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
  }

  function pct(part, total) {
    if (!total) return '0%';
    return Math.round((100 * part) / total) + '%';
  }

  function basename(path) {
    if (!path) return '';
    const parts = String(path).split(/[\\/]/);
    return parts[parts.length - 1] || path;
  }

  function shortId(id) {
    return String(id || '');
  }

  // ------------------------------------------------------------------ api
  async function api(path, opts) {
    opts = opts || {};
    const init = { method: opts.method || 'GET', headers: {} };
    if (init.method !== 'GET') {
      init.headers['Content-Type'] = 'application/json';
      init.headers['X-Pulse'] = '1';
      init.body = JSON.stringify(opts.body || {});
    }
    const res = await fetch(path, init);
    let data = null;
    try { data = await res.json(); } catch (err) { data = null; }
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data;
  }

  // ------------------------------------------------------------------ icons
  const ICONS = {
    check: '<path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    alert: '<path d="M12 4l9.5 16h-19L12 4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 10v4.5M12 17.2v.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    x: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 9l6 6M15 9l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    info: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 11v5.5M12 7.6v.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    play: '<path d="M7 5.5l11 6.5-11 6.5v-13z" fill="currentColor"/>',
    folder: '<path d="M3.5 7.5a2 2 0 012-2h4l2 2.2h7a2 2 0 012 2v7.8a2 2 0 01-2 2h-13a2 2 0 01-2-2V7.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
    file: '<path d="M7 3.5h7l4 4v13H7v-17z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M14 3.5v4h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
    up: '<path d="M12 19V6M6 11.5L12 5.5l6 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    close: '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 11-2.2-5.3M19.5 4.5v4h-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    spark: '<path d="M13 2.5L5.5 13.5H11l-1 8L18.5 10H13l0-7.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
    pause: '<path d="M8 5.5v13M16 5.5v13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>',
    send: '<path d="M4.5 12L20 4.5l-4 15.5-5.2-6.2L4.5 12z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10.8 13.8l9.2-9.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
    plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    terminal: '<path d="M4.5 6.5l5 5.5-5 5.5M12 17.5h7.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  function icon(name, size, cls) {
    const px = size || 16;
    return '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" width="' + px + '" height="' + px + '" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  function svgEl(name, size) {
    const span = document.createElement('span');
    span.innerHTML = icon(name, size);
    return span.firstChild;
  }

  // ------------------------------------------------------------------ state
  const state = {
    overview: null,
    run: null,
    lintData: null,
    verify: null,
    verifyRunning: null,
    verifyAfterId: null,
    output: null,
    loadedId: null,
    chat: {},
    lint: null,
    settings: null,
    charts: [],
    tab: 'overview',
    es: null,
    poll: null,
    pids: {},
    assistantRun: null,
    rescanWanted: false,
  };
  let current = { kind: null, id: null };
  let resizeTimer = null;

  function toast(message, kind) {
    const root = document.getElementById('toast-root');
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => el.remove(), 260); }, 3600);
  }

  // Colours for canvas charts come from the CSS tokens so both themes stay in step.
  function cssVar(name, fallback) {
    try {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    } catch (err) {
      return fallback;
    }
  }
  const PALETTE = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6', '--chart-7', '--chart-8'];
  const PALETTE_FALLBACK = ['#2c6a4e', '#a8681f', '#345f8c', '#8a4b6b', '#6b6a2a', '#7a4a2e', '#3d7a80', '#5a5f8a'];

  function seriesColor(name, info, index) {
    const role = (info && info.role) || {};
    if (role.loss) return cssVar(role.validation ? '--chart-loss-val' : '--chart-loss', role.validation ? '#a8681f' : '#2c6a4e');
    if (role.metric) return cssVar(role.validation ? '--chart-metric-val' : '--chart-metric', role.validation ? '#7896b4' : '#345f8c');
    if (role.lr) return cssVar('--chart-lr', '#7a6a1e');
    if (role.norm) return cssVar('--chart-norm', '#8a9790');
    const i = (index || 0) % PALETTE.length;
    return cssVar(PALETTE[i], PALETTE_FALLBACK[i]);
  }

  // ------------------------------------------------------------------ charts
  function setupCanvas(canvas, height) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(140, Math.round(rect.width || canvas.clientWidth || 400));
    const h = Math.max(50, Math.round(height || rect.height || canvas.clientHeight || 200));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function niceStep(range, count) {
    const raw = range / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const mult = norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1;
    return mult * mag;
  }

  function linearDomain(min, max, count) {
    if (!(max > min)) { const d = Math.abs(min) || 1; min -= d * 0.5; max += d * 0.5; }
    const step = niceStep(max - min, count || 4);
    const lo = Math.floor(min / step) * step;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step * 0.5; v += step) ticks.push(Number(v.toPrecision(12)));
    return { ticks, lo, hi };
  }

  function logDomain(min, max) {
    const l0 = Math.floor(Math.log10(min));
    const l1 = Math.ceil(Math.log10(max));
    let ticks = [];
    for (let k = l0; k <= l1; k++) ticks.push(Math.pow(10, k));
    if (ticks.length > 7) {
      const stride = Math.ceil((l1 - l0) / 6);
      ticks = ticks.filter((t, i) => i % stride === 0 || i === ticks.length - 1);
    }
    return { ticks, lo: Math.pow(10, l0), hi: Math.pow(10, l1) };
  }

  function axisNum(v) {
    const a = Math.abs(v);
    if (a === 0) return '0';
    if (a >= 1e5 || a < 1e-3) return v.toExponential(1).replace('e+', 'e').replace('e-0', 'e-');
    return String(Number(v.toPrecision(4)));
  }

  function nearestIndex(points, x) {
    let lo = 0, hi = points.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (points[mid][0] < x) lo = mid; else hi = mid;
    }
    if (x <= points[0][0]) return 0;
    if (x >= points[hi][0]) return hi;
    return Math.abs(points[lo][0] - x) <= Math.abs(points[hi][0] - x) ? lo : hi;
  }

  function drawChart(canvas, tipEl, seriesAll, opts) {
    opts = opts || {};
    const { ctx, w, h } = setupCanvas(canvas, opts.height);
    ctx.clearRect(0, 0, w, h);
    const pad = { l: 58, r: 16, t: 12, b: 26 };
    const hidden = opts.hidden || {};
    const log = !!opts.log;
    const series = seriesAll.filter((s) => !hidden[s.name] && s.points && s.points.length);
    const textColor = cssVar('--chart-text', '#6e7a72');
    const gridColor = cssVar('--chart-grid', 'rgba(29,42,35,0.08)');
    if (!series.length) {
      ctx.fillStyle = textColor; ctx.font = '12px ' + getComputedStyle(document.body).fontFamily;
      ctx.fillText(opts.emptyText || 'No data to plot', pad.l, h / 2);
      canvas._chart = null;
      if (tipEl) tipEl.style.display = 'none';
      return;
    }
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    series.forEach((s) => s.points.forEach((p) => {
      const x = num(p[0]), y = num(p[1]);
      if (isFinite(x)) { if (x < xmin) xmin = x; if (x > xmax) xmax = x; }
      if (isFinite(y) && (!log || y > 0)) { if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
    }));
    if (!isFinite(xmin) || !isFinite(ymin)) {
      ctx.fillStyle = textColor; ctx.font = '12px sans-serif';
      ctx.fillText('No finite values to plot', pad.l, h / 2);
      canvas._chart = null;
      if (tipEl) tipEl.style.display = 'none';
      return;
    }
    if (xmax === xmin) { xmin -= 1; xmax += 1; }
    let yDom;
    if (log) yDom = logDomain(ymin, ymax);
    else {
      if (opts.includeZero && ymin > 0) ymin = 0;
      const spread = ymax - ymin || Math.abs(ymax) || 1;
      yDom = linearDomain(ymin - spread * 0.04, ymax + spread * 0.06, 4);
    }
    const xPad = (xmax - xmin) * 0.012;
    const xlo = xmin - xPad, xhi = xmax + xPad;
    const px = (x) => pad.l + ((x - xlo) / (xhi - xlo)) * (w - pad.l - pad.r);
    let py;
    if (log) {
      const l0 = Math.log10(yDom.lo), l1 = Math.log10(yDom.hi);
      py = (y) => pad.t + (1 - (Math.log10(y) - l0) / (l1 - l0)) * (h - pad.t - pad.b);
    } else {
      py = (y) => pad.t + (1 - (y - yDom.lo) / (yDom.hi - yDom.lo)) * (h - pad.t - pad.b);
    }
    // grid + y labels
    ctx.font = '11px ' + 'ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    yDom.ticks.forEach((t) => {
      const y = py(t);
      if (y < pad.t - 1 || y > h - pad.b + 1) return;
      ctx.strokeStyle = gridColor; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(pad.l, Math.round(y) + 0.5); ctx.lineTo(w - pad.r, Math.round(y) + 0.5); ctx.stroke();
      ctx.fillStyle = textColor;
      ctx.fillText(axisNum(t), pad.l - 8, y);
    });
    // x ticks
    const xd = linearDomain(xlo, xhi, Math.max(3, Math.floor((w - pad.l - pad.r) / 110)));
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    xd.ticks.forEach((t) => {
      if (t < xlo - 1e-9 || t > xhi + 1e-9) return;
      const x = px(t);
      ctx.strokeStyle = gridColor;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, pad.t); ctx.lineTo(Math.round(x) + 0.5, h - pad.b); ctx.stroke();
      ctx.fillStyle = textColor;
      const label = (opts.xLabel || '') + axisNum(t);
      ctx.fillText(label, x, h - pad.b + 7);
    });
    // base line
    ctx.strokeStyle = cssVar('--chart-axis', 'rgba(29,42,35,0.2)');
    ctx.beginPath(); ctx.moveTo(pad.l, h - pad.b + 0.5); ctx.lineTo(w - pad.r, h - pad.b + 0.5); ctx.stroke();
    // finding markers
    (opts.markers || []).forEach((m) => {
      if (!isFinite(m.x) || m.x < xlo || m.x > xhi) return;
      const x = px(m.x);
      ctx.save();
      ctx.strokeStyle = m.color || cssVar('--warning', '#8a5a12'); ctx.globalAlpha = 0.55; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, pad.t); ctx.lineTo(Math.round(x) + 0.5, h - pad.b); ctx.stroke();
      ctx.restore();
    });
    // series
    series.forEach((s) => {
      ctx.save();
      ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      if (s.dash) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      let pen = false;
      let last = null;
      s.points.forEach((p) => {
        const x = num(p[0]), y = num(p[1]);
        if (!isFinite(x) || !isFinite(y) || (log && y <= 0)) { pen = false; return; }
        const X = px(x), Y = py(y);
        if (!pen) { ctx.moveTo(X, Y); pen = true; } else ctx.lineTo(X, Y);
        last = [X, Y];
      });
      ctx.stroke();
      ctx.restore();
      if (last) {
        ctx.fillStyle = s.color;
        ctx.beginPath(); ctx.arc(last[0], last[1], 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = cssVar('--panel', '#fffdf8'); ctx.lineWidth = 1.5; ctx.stroke();
      }
    });
    canvas._chart = { series, px, py, xlo, xhi, w, h, pad, opts };
    if (tipEl && !canvas._hoverBound) {
      canvas._hoverBound = true;
      canvas.addEventListener('mousemove', (ev) => {
        const ch = canvas._chart;
        if (!ch) return;
        const rect = canvas.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        if (mx < ch.pad.l - 6 || mx > ch.w - ch.pad.r + 6) { tipEl.style.display = 'none'; return; }
        const t = ch.xlo + ((mx - ch.pad.l) / (ch.w - ch.pad.l - ch.pad.r)) * (ch.xhi - ch.xlo);
        let bestX = null;
        const rows = [];
        ch.series.forEach((s) => {
          const pts = s.points;
          if (!pts || !pts.length) return;
          const idx = nearestIndex(pts, t);
          const p = pts[idx];
          if (!p) return;
          if (bestX === null || Math.abs(num(p[0]) - t) < Math.abs(num(bestX) - t)) bestX = p[0];
          const y = num(p[1]);
          if (!isFinite(y)) return;
          rows.push({ color: s.color, name: s.name, value: fmtNum(y, 5) });
        });
        if (bestX === null || !rows.length) { tipEl.style.display = 'none'; return; }
        const prefix = ch.opts.xName || 'step';
        tipEl.innerHTML = '<div class="tt-x">' + esc(prefix) + ' ' + esc(axisNum(bestX)) + '</div>' +
          rows.map((r) => '<div class="tt-row"><span class="tt-dot" style="background:' + r.color + '"></span><span class="tt-name">' + esc(r.name) + '</span><b>' + esc(r.value) + '</b></div>').join('');
        tipEl.style.display = 'block';
        const box = canvas.parentElement.getBoundingClientRect();
        const tipW = tipEl.offsetWidth, tipH = tipEl.offsetHeight;
        let left = mx + 16;
        if (left + tipW > box.width - 6) left = mx - tipW - 14;
        let top = Math.max(6, Math.min(ev.clientY - box.top - tipH / 2, box.height - tipH - 6));
        tipEl.style.left = Math.max(6, left) + 'px';
        tipEl.style.top = top + 'px';
      });
      canvas.addEventListener('mouseleave', () => { tipEl.style.display = 'none'; });
    }
  }

  function drawSpark(canvas, points, color, height) {
    if (!canvas) return;
    const { ctx, w, h } = setupCanvas(canvas, height || 34);
    ctx.clearRect(0, 0, w, h);
    const pts = (points || []).filter((p) => isFinite(num(p[0])) && isFinite(num(p[1])));
    if (pts.length < 2) return;
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    pts.forEach((p) => { const x = num(p[0]), y = num(p[1]); if (x < xmin) xmin = x; if (x > xmax) xmax = x; if (y < ymin) ymin = y; if (y > ymax) ymax = y; });
    if (xmax === xmin) xmax = xmin + 1;
    if (ymax === ymin) ymax = ymin + (Math.abs(ymin) || 1) * 0.1;
    const padX = 3, padY = 4;
    const X = (x) => padX + ((x - xmin) / (xmax - xmin)) * (w - padX * 2);
    const Y = (y) => padY + (1 - (y - ymin) / (ymax - ymin)) * (h - padY * 2);
    ctx.strokeStyle = color || cssVar('--chart-loss', '#2c6a4e'); ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    pts.forEach((p, i) => { const x = X(num(p[0])), y = Y(num(p[1])); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.stroke();
    const last = pts[pts.length - 1];
    ctx.fillStyle = color || cssVar('--chart-loss', '#2c6a4e');
    ctx.beginPath(); ctx.arc(X(num(last[0])), Y(num(last[1])), 2.4, 0, Math.PI * 2); ctx.fill();
  }

  // Chart registry: views call chartPanel() while building HTML, then hydrateCharts(root).
  function chartPanel(def) {
    const id = state.charts.length;
    state.charts.push({ id, def, hidden: {}, log: !!def.log });
    const tools = [];
    if (def.loggable) tools.push('<button class="btn sm ghost" data-chart-log="' + id + '" type="button">log scale</button>');
    return '<div class="panel" data-chart-panel="' + id + '">' +
      '<div class="panel-head"><div><div class="panel-title">' + esc(def.title) + '</div>' +
      (def.sub ? '<div class="panel-sub">' + esc(def.sub) + '</div>' : '') + '</div>' +
      '<div class="row">' + tools.join('') + '</div></div>' +
      '<div class="chart-box"><canvas data-chart-canvas="' + id + '"' + (def.height ? ' style="height:' + def.height + 'px"' : '') + '></canvas><div class="chart-tip"></div></div>' +
      '<div class="legend" data-chart-legend="' + id + '"></div></div>';
  }

  function paintChart(id) {
    const panel = document.querySelector('[data-chart-panel="' + id + '"]');
    if (!panel) return;
    const entry = state.charts[id];
    const canvas = $('[data-chart-canvas="' + id + '"]', panel);
    const tip = $('.chart-tip', panel);
    const legend = $('[data-chart-legend="' + id + '"]', panel);
    if (!canvas || !entry) return;
    const opts = Object.assign({}, entry.def.opts || {}, { hidden: entry.hidden, log: entry.log });
    drawChart(canvas, tip, entry.def.series, opts);
    if (legend) {
      legend.innerHTML = entry.def.series.map((s) =>
        '<button type="button" class="legend-item' + (entry.hidden[s.name] ? ' off' : '') + '" data-legend="' + id + '" data-series="' + esc(s.name) + '">' +
        '<span class="swatch' + (s.dash ? ' dash' : '') + '" style="background:' + s.color + ';color:' + s.color + '"></span>' + esc(s.name) + '</button>').join('');
      $$('[data-legend]', legend).forEach((btn) => btn.addEventListener('click', () => {
        const name = btn.getAttribute('data-series');
        entry.hidden[name] = !entry.hidden[name];
        paintChart(id);
      }));
    }
    const logBtn = $('[data-chart-log="' + id + '"]', panel);
    if (logBtn) {
      logBtn.classList.toggle('primary', !!entry.log);
      logBtn.onclick = () => { entry.log = !entry.log; paintChart(id); };
    }
  }

  function hydrateCharts(root) {
    $$('[data-chart-panel]', root || document).forEach((panel) => paintChart(Number(panel.getAttribute('data-chart-panel'))));
  }

  // ------------------------------------------------------------------ shared render bits
  const STATUS_LABEL = { live: 'Live', starting: 'Starting', finished: 'Finished', crashed: 'Crashed', stopped: 'Stopped', ended: 'Ended', unknown: 'Unknown' };

  function statusPill(status) {
    const s = status || 'unknown';
    return '<span class="pill ' + esc(s) + '">' + esc(STATUS_LABEL[s] || s) + '</span>';
  }

  function verdictIcon(level, size) {
    if (level === 'ok') return icon('check', size || 18);
    if (level === 'info') return icon('info', size || 18);
    if (level === 'warning') return icon('alert', size || 18);
    return icon('x', size || 18);
  }

  function severityRank(f) {
    return { critical: 0, warning: 1, info: 2 }[f && f.severity] !== undefined ? { critical: 0, warning: 1, info: 2 }[f.severity] : 3;
  }

  function primarySeries(run) {
    const entries = Object.entries((run && run.series) || {});
    const loss = entries.find(([n, s]) => s.role && s.role.loss && !s.role.validation) || entries.find(([n, s]) => s.role && s.role.loss);
    return loss || null;
  }

  function primaryMetric(run) {
    const entries = Object.entries((run && run.series) || {});
    const metrics = entries.filter(([n, s]) => s.role && s.role.metric);
    return metrics.find(([n, s]) => s.role.validation) || metrics[0] || null;
  }

  function emptyState(title, text, actionsHtml, cls) {
    return '<div class="panel"><div class="empty ' + (cls || '') + '"><h3>' + esc(title) + '</h3><p>' + text + '</p>' +
      (actionsHtml ? '<div class="row">' + actionsHtml + '</div>' : '') + '</div></div>';
  }

  function errorPanel(message) {
    return '<div class="panel"><div class="empty"><h3>Something went wrong</h3><p>' + esc(message) + '</p>' +
      '<div class="row"><button class="btn" type="button" onclick="location.hash=\'#/\'">Back to runs</button></div></div></div>';
  }

  // ------------------------------------------------------------------ sidebar
  function setActiveNav(route) {
    $$('#nav .nav-item').forEach((a) => a.classList.toggle('active', a.getAttribute('data-route') === route));
  }

  async function loadOverview(force) {
    if (!state.overview || force) state.overview = await api('/api/overview');
    return state.overview;
  }

  function renderSidebar(overview) {
    const versionEl = document.getElementById('brand-version');
    if (versionEl) versionEl.textContent = 'v' + (overview.version || '');
    const foot = document.getElementById('side-foot');
    const ai = overview.ai || {};
    foot.innerHTML =
      '<div class="ai-line"><span class="dot" style="width:7px;height:7px;border-radius:50%;background:' + (ai.configured ? 'var(--ok)' : 'var(--faint)') + ';display:inline-block"></span>' +
      (ai.configured ? 'AI: ' + esc(ai.model) : 'AI: offline mode') + '</div>' +
      '<div class="home-line">' + esc(overview.home) + '</div>';
    const demos = document.getElementById('side-demos');
    demos.innerHTML = (overview.demos || []).map((d) =>
      '<button type="button" class="demo-btn" data-demo="' + esc(d.name) + '" title="' + esc(d.blurb) + '">' +
      icon('play', 11) + '<span><span class="demo-name">' + esc(d.name) + '</span><span class="demo-sub">' + esc(d.blurb) + '</span></span></button>').join('');
    $$('#side-demos .demo-btn').forEach((btn) => btn.addEventListener('click', () => startDemo(btn)));
  }

  async function startDemo(btn) {
    const name = btn.getAttribute('data-demo');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await api('/api/run', { method: 'POST', body: { demo: name } });
      state.pids[res.id] = res.pid;
      toast('Started demo run: ' + name);
      if (location.hash === '#/runs/' + res.id) openRun(res.id, res.pid); else location.hash = '#/runs/' + res.id;
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  }

  // ------------------------------------------------------------------ overview page
  async function showOverview() {
    current = { kind: 'overview', id: null };
    setActiveNav('#/');
    view().innerHTML = '<div class="loading-line"><span class="spinner"></span> Loading runs…</div>';
    let overview;
    try { overview = await loadOverview(true); } catch (err) { view().innerHTML = errorPanel(err.message); return; }
    renderSidebar(overview);
    const runs = overview.runs || [];
    const flagged = runs.filter((r) => (r.severity_counts.critical || 0) + (r.severity_counts.warning || 0) > 0).length;
    const clean = runs.filter((r) => (r.severity_counts.critical || 0) + (r.severity_counts.warning || 0) === 0 && r.status !== 'live').length;
    let html = '<div class="page-head"><div><h1>Runs</h1><div class="page-sub">Every training run Lantas has watched on this machine. Pick one to see what happened.</div></div>' +
      '<div class="row"><button class="btn" id="refresh-runs" type="button">' + icon('refresh', 14) + ' Refresh</button>' +
      '<button class="btn primary" id="new-run-btn-2" type="button">' + icon('plus', 14) + ' New run</button></div></div>';
    html += '<div class="stat-grid">' +
      statCard('Runs recorded', fmtInt(runs.length), clean + ' clean · ' + flagged + ' with warnings') +
      statCard('Live now', fmtInt(overview.live || 0), overview.live ? 'streaming in real time' : 'nothing training at the moment', overview.live ? 'info' : '') +
      statCard('Needs attention', fmtInt(flagged), flagged ? 'runs with critical or warning findings' : 'all clear', flagged ? 'warning' : 'ok') +
      statCard('AI assistant', overview.ai.configured ? 'Model' : 'Offline', overview.ai.configured ? (overview.ai.model || 'configured') : 'deterministic diagnostician', overview.ai.configured ? 'ok' : '') +
      '</div>';
    if (!runs.length) {
      html += emptyState('No runs yet', 'Run one of the demos to see Lantas in action: it trains a small model, catches what goes wrong, and shows the fix being verified.',
        ['healthy', 'diverging', 'silent_bug'].map((n) => '<button class="btn" type="button" data-demo-inline="' + n + '">' + icon('play', 11) + ' Run ' + n + '</button>').join(''));
      view().innerHTML = html;
      bindOverview();
      return;
    }
    html += '<div class="run-list">' + runs.map(runCard).join('') + '</div>';
    view().innerHTML = html;
    bindOverview();
    $$('.run-card').forEach((card) => {
      const spark = $('canvas.spark', card);
      if (spark) {
        const info = state.sparkInfo[card.getAttribute('data-id')];
        if (info) drawSpark(spark, info.points, info.color, 34);
      }
    });
  }

  function statCard(label, value, sub, tone) {
    return '<div class="stat"><div class="label">' + esc(label) + '</div><div class="value ' + (tone || '') + '">' + esc(value) + '</div>' +
      (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>';
  }

  function runCard(r) {
    const counts = r.severity_counts || {};
    state.sparkInfo = state.sparkInfo || {};
    const color = counts.critical ? cssVar('--critical', '#a8432f') : counts.warning ? cssVar('--warning', '#8a5a12') : cssVar('--chart-loss', '#2c6a4e');
    state.sparkInfo[r.id] = { points: r.spark || [], color: color };
    let badges = '';
    if (counts.critical) badges += '<span class="count-badge critical">' + counts.critical + ' critical</span>';
    if (counts.warning) badges += '<span class="count-badge warning">' + counts.warning + ' warning' + (counts.warning !== 1 ? 's' : '') + '</span>';
    if (counts.info) badges += '<span class="count-badge info">' + counts.info + ' note' + (counts.info !== 1 ? 's' : '') + '</span>';
    if (!badges) badges = '<span class="count-badge ok">clean</span>';
    const status = r.status || 'unknown';
    return '<a class="run-card" href="#/runs/' + encodeURIComponent(r.id) + '" data-id="' + esc(r.id) + '">' +
      '<span class="dot ' + esc(status) + '"></span>' +
      '<div style="min-width:0"><div class="name">' + esc(r.script_name || r.id) + '</div><div class="path">' + esc(r.script || r.id) + '</div></div>' +
      '<canvas class="spark" aria-hidden="true"></canvas>' +
      '<div class="meta"><span>step ' + esc(fmtNum(r.step, 6)) + ' / ' + esc(fmtDur(r.duration)) + '</span><span>' + esc(timeAgo(r.started)) + ' / ' + esc(status) + '</span></div>' +
      '<div class="side"><div class="counts">' + badges + '</div><div class="muted" style="font-size:12.5px;text-align:right">' + esc((r.verdict && r.verdict.title) || '') + '</div></div>' +
      '</a>';
  }

  function bindOverview() {
    const nb = document.getElementById('new-run-btn-2');
    if (nb) nb.addEventListener('click', openLauncher);
    const rf = document.getElementById('refresh-runs');
    if (rf) rf.addEventListener('click', () => showOverview());
    $$('[data-demo-inline]').forEach((btn) => btn.addEventListener('click', () => startDemo(btn)));
  }

  // ------------------------------------------------------------------ launcher modal
  function openLauncher() {
    const root = document.getElementById('modal-root');
    const overview = state.overview || { demos: [], default_dir: '' };
    root.innerHTML =
      '<div class="modal-backdrop" data-close-modal><div class="modal" role="dialog" aria-modal="true" aria-label="Start a new run">' +
      '<div class="modal-head"><h2>Start a new run</h2><button class="icon-btn" type="button" data-close-modal aria-label="Close">' + icon('close', 18) + '</button></div>' +
      '<div class="modal-body">' +
      '<div class="field"><label for="launch-script">Training script</label>' +
      '<div class="row"><input class="grow" id="launch-script" type="text" placeholder="/path/to/train.py" autocomplete="off" spellcheck="false">' +
      '<button class="btn" id="launch-browse" type="button">' + icon('folder', 14) + ' Browse</button></div>' +
      '<div class="hint">Lantas runs the script in this process, adding <code>auto_track()</code> in memory only. The file is never modified by running it.</div></div>' +
      '<div class="field"><label for="launch-args">Script arguments <span class="faint">(optional)</span></label>' +
      '<input id="launch-args" type="text" placeholder="--epochs 10 --lr 0.001" autocomplete="off" spellcheck="false"></div>' +
      '<div id="launch-browser"></div>' +
      '<div class="section-title" style="margin-top:6px">Or run a demo</div>' +
      '<div class="quick-demos">' + (overview.demos || []).map((d) =>
        '<button type="button" class="btn" data-launch-demo="' + esc(d.name) + '" title="' + esc(d.blurb) + '">' + icon('play', 11) + ' ' + esc(d.name) + '</button>').join('') + '</div>' +
      '</div>' +
      '<div class="modal-foot"><button class="btn ghost" type="button" data-close-modal>Cancel</button>' +
      '<button class="btn primary" id="launch-go" type="button">' + icon('play', 12) + ' Run with Lantas</button></div>' +
      '</div></div>';
    const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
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
      if (!data.entries.length) rows += '<div class="browser-row faint">No folders or .py files here</div>';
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
        location.hash = '#/runs/' + res.id;
        if (current.kind === 'run' && current.id === res.id) openRun(res.id, res.pid);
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
        if (location.hash === '#/runs/' + res.id) openRun(res.id, res.pid); else location.hash = '#/runs/' + res.id;
      } catch (err) { btn.disabled = false; toast(err.message, 'error'); }
    };
    $('#launch-go', root).addEventListener('click', go);
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
  }

  // ------------------------------------------------------------------ run page
  async function showRun(id, pidHint) {
    if (current.kind === 'run' && current.id === id && state.run) return;
    closeStream();
    current = { kind: 'run', id: id };
    state.tab = 'overview';
    state.run = null; state.lintData = null; state.verify = null; state.verifyRunning = null; state.verifyAfterId = null; state.output = null;
    setActiveNav('');
    view().innerHTML = '<div class="loading-line"><span class="spinner"></span> Loading run…</div>';
    let snap = null;
    try { snap = await api('/api/runs/' + encodeURIComponent(id)); } catch (err) {
      // A brand-new run may be a few hundred milliseconds behind; retry briefly if it was just launched.
      if (pidHint || state.pids[id]) {
        for (let i = 0; i < 12 && !snap; i++) {
          await new Promise((r) => setTimeout(r, 250));
          try { snap = await api('/api/runs/' + encodeURIComponent(id)); } catch (err2) { if (err2.message.indexOf('not found') === -1) break; }
        }
      }
      if (!snap) {
        if (current.id === id) view().innerHTML = errorPanel(err.message);
        return;
      }
    }
    if (current.id !== snap.id) return;
    state.run = snap;
    state.chat[snap.id] = state.chat[snap.id] || { messages: [], pending: false };
    renderRunPage();
    if (snap.status === 'live' || snap.status === 'starting') {
      attachStream(snap.id, pidHint || state.pids[snap.id]);
    } else {
      await loadRunExtras(snap.id);
      if (state.run && state.run.id === snap.id) { renderRunPage(); }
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
        state.verifyRunning = null;
      } else if (verifyState.status === 'running') {
        state.verifyRunning = true;
        state.verifyAfterId = verifyState.after_id;
        startVerifyPoll(id);
      }
    } catch (err) { /* extras are optional */ }
  }

  function closeStream() {
    if (state.es) { try { state.es.close(); } catch (err) {} state.es = null; }
    if (state.poll) { clearInterval(state.poll); state.poll = null; }
  }

  function attachStream(id, pid) {
    closeStream();
    const url = '/api/runs/' + encodeURIComponent(id) + '/stream' + (pid ? '?pid=' + encodeURIComponent(pid) : '');
    const es = new EventSource(url);
    state.es = es;
    es.addEventListener('snapshot', (ev) => {
      if (!state.run || state.run.id !== id) { es.close(); return; }
      let snap;
      try { snap = JSON.parse(ev.data); } catch (err) { return; }
      state.run = snap;
      if (state.tab === 'overview' || state.tab === 'findings' || state.tab === 'layers' || state.tab === 'output') {
        updateRunHeader();
        renderRunTab();
      }
    });
    es.addEventListener('done', (ev) => {
      es.close();
      state.es = null;
      if (!state.run || state.run.id !== id) return;
      let payload;
      try { payload = JSON.parse(ev.data); } catch (err) { return; }
      state.run = payload.snapshot;
      state.lintData = { run: id, script: payload.snapshot.script, findings: payload.lints || [], fixes: payload.fixes || [] };
      state.verify = payload.verify || null;
      state.verifyRunning = null;
      state.output = payload.output || '';
      renderRunPage();
      const metrics = payload.verify && payload.verify.metrics;
      if (payload.verify && state.run.parent) { /* noop */ }
      if (state.tab === 'assistant') { /* chat already bound */ }
      toast(state.run.status === 'crashed' ? 'Run crashed — see the report' : 'Run finished', state.run.status === 'crashed' ? 'error' : '');
    });
    es.addEventListener('failed', (ev) => {
      es.close();
      state.es = null;
      let payload = {};
      try { payload = JSON.parse(ev.data); } catch (err) {}
      state.run = state.run || { id: id, script_name: id, status: 'crashed', findings: [], cleared_findings: [], series: {}, verdict: { level: 'crashed', title: 'The run did not start', detail: payload.message || 'The script exited before Lantas started.' }, events: [], tensors: [], where: [], timeline: [] };
      state.output = payload.output || '';
      state.failedMessage = payload.message || 'The run did not start.';
      renderRunPage();
    });
    es.onerror = () => {
      /* EventSource retries automatically; if the run is gone the retry gets a 404 and closes. */
    };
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
        renderRunPage();
        const v = st.result.verdict;
        toast('Verification: ' + v + ' — ' + st.result.headline, (v === 'RECOVERED' || v === 'CLEAR' || v === 'IMPROVED')
          ? '' : (v === 'REGRESSED' ? 'error' : 'warn'));
      } else if (st.status === 'error') {
        clearInterval(state.poll); state.poll = null;
        state.verifyRunning = false;
        toast('Verification failed: ' + (st.error || 'unknown error'), 'error');
        renderRunPage();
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
      '<button type="button" class="tab' + (state.tab === t[0] ? ' active' : '') + '" data-tab="' + t[0] + '" role="tab">' + esc(t[1]) +
      (t[2] ? '<span class="count">' + t[2] + '</span>' : '') + '</button>').join('') + '</div>';
  }

  function renderRunHeader() {
    return '';
  }

  function headerHtml(run) {
    const verdict = run.verdict || { level: 'info', title: '', detail: '' };
    const counts = run.severity_counts || { critical: 0, warning: 0, info: 0 };
    const live = run.status === 'live' || run.status === 'starting';
    const script = run.script || run.script_name || run.id;
    let actions = '';
    if (live) {
      actions = '<button class="btn" type="button" data-control="pause">' + icon('pause', 12) + ' Pause</button>' +
        '<button class="btn" type="button" data-control="resume">' + icon('play', 11) + ' Resume</button>' +
        '<button class="btn danger" type="button" data-control="stop">' + icon('stop', 11) + ' Stop</button>';
    } else {
      actions = '<button class="btn" type="button" id="run-verify-btn">' + icon('refresh', 14) + ' Re-run &amp; verify</button>' +
        '<button class="btn primary" type="button" id="run-ask-btn">' + icon('spark', 13) + ' Ask the assistant</button>';
    }
    let html = '<div class="crumbs"><a href="#/">Runs</a> / ' + esc(run.script_name || run.id) + '</div>' +
      '<div class="run-title-row"><h1>' + esc(run.script_name || run.id) + '</h1>' + statusPill(run.status) +
      (run.parent ? '<span class="pill neutral">verification re-run</span>' : '') +
      '<span class="run-id">' + esc(shortId(run.id)) + '</span><span class="spacer"></span>' + actions + '</div>' +
      '<div class="run-meta">' + esc(script) + ' · ' + esc(fmtDur(run.duration)) + ' · step ' + esc(fmtNum(run.step, 6)) +
      ' · ' + esc(fmtInt(run.frames)) + ' frames' + (counts.critical + counts.warning + counts.info ? ' · ' + counts.critical + ' critical / ' + counts.warning + ' warning / ' + counts.info + ' note' : '') + '</div>' +
      '<div class="verdict ' + esc(verdict.level || 'info') + '"><span class="v-icon">' + verdictIcon(verdict.level, 19) + '</span>' +
      '<div><div class="v-title">' + esc(verdict.title || '') + '</div>' + (verdict.detail ? '<div class="v-detail">' + esc(verdict.detail) + '</div>' : '') + '</div></div>';
    if (run.parent) {
      html += '<div class="verify-panel" style="border-color:var(--line)"><div class="verify-head" style="padding-bottom:12px">' +
        icon('refresh', 15) + '<span class="muted">This run re-ran the script to check a fix from</span> ' +
        '<a href="#/runs/' + encodeURIComponent(run.parent) + '"><b>' + esc(run.parent) + '</b></a>' +
        '<span class="muted">Open that run to see the before / after comparison.</span></div></div>';
    }
    if (state.verifyRunning) {
      html += '<div class="verify-panel"><div class="verify-head"><span class="spinner"></span><b>Verifying the fix…</b>' +
        '<span class="muted">re-running the script now' + (state.verifyAfterId ? ' as <span class="mono">' + esc(state.verifyAfterId) + '</span>' : '') + '</span></div></div>';
    } else if (state.verify) {
      html += verifyPanelHtml(state.verify);
    }
    html += runTabs(run);
    return html;
  }

  function verifyPanelHtml(v) {
    const res = v.resolved || [], per = v.persisted || [], nw = v.new || [];
    const before = v.before || {}, after = v.after || {};
    const change = (v.metrics || {}).loss_change;
    function list(title, items, cls) {
      return '<div class="verify-col"><h4 style="color:' + cls + '">' + title + ' (' + items.length + ')</h4>' +
        (items.length ? '<ul>' + items.slice(0, 8).map((f) => '<li><b>' + esc(f.title || f.check) + '</b> <span class="faint mono">' + esc(f.variable || '') + '</span></li>').join('') + '</ul>'
          : '<div class="muted" style="font-size:12.5px">none</div>') + '</div>';
    }
    return '<div class="verify-panel ' + esc(v.verdict || '') + '">' +
      '<div class="verify-head"><span class="v-verdict">' + esc(v.verdict || '') + '</span><b>' + esc(v.headline || '') + '</b>' +
      '<span class="muted">' + esc(v.detail || '') + '</span><span class="spacer"></span>' +
      '<a class="btn sm" href="#/runs/' + encodeURIComponent(after.id) + '">Open after run ' + icon('arrowRight', 13) + '</a></div>' +
      '<div class="verify-cols">' +
      '<div class="verify-side"><div class="vs-id">before · ' + esc(before.id) + '</div>' +
      '<div class="vs-line"><span class="muted">' + esc(before.status) + ' · ' + esc(fmtInt(before.findings)) + ' finding(s) · ' + esc(fmtDur(before.duration)) + '</span><a href="#/runs/' + encodeURIComponent(before.id) + '">open</a></div>' +
      '<div class="vs-line"><span class="muted">loss</span><span class="mono">' + esc(change && change.before_last !== null && change.before_last !== undefined ? fmtNum(change.before_last) : '–') + '</span></div></div>' +
      '<div class="verify-side"><div class="vs-id">after · ' + esc(after.id) + '</div>' +
      '<div class="vs-line"><span class="muted">' + esc(after.status) + ' · ' + esc(fmtInt(after.findings)) + ' finding(s) · ' + esc(fmtDur(after.duration)) + '</span><a href="#/runs/' + encodeURIComponent(after.id) + '">open</a></div>' +
      '<div class="vs-line"><span class="muted">loss</span><span class="mono">' + esc(change && change.after_last !== null && change.after_last !== undefined ? fmtNum(change.after_last) : '–') + '</span></div></div>' +
      '</div>' +
      '<div class="verify-body">' + list('Resolved', res, 'var(--ok)') + list('Still present', per, 'var(--warning)') + list('New', nw, 'var(--critical)') + '</div>' +
      '</div>';
  }

  function updateRunHeader() {
    const run = state.run;
    if (!run) return;
    const head = document.getElementById('run-head');
    if (!head) { renderRunPage(); return; }
    head.innerHTML = headerHtml(run);
    bindRunHeader();
  }

  function bindRunHeader() {
    $$('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      state.tab = btn.getAttribute('data-tab');
      $$('[data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.tab === 'fixes' && !state.lintData && state.run) {
        api('/api/runs/' + encodeURIComponent(state.run.id) + '/lint').then((data) => {
          if (state.tab !== 'fixes') return;
          state.lintData = data; renderRunTab();
        }).catch((err) => toast(err.message, 'error'));
      }
      if (state.tab === 'output' && state.output === null && state.run) {
        api('/api/runs/' + encodeURIComponent(state.run.id) + '/output').then((data) => {
          state.output = data.text || '';
          if (state.tab === 'output') renderRunTab();
        }).catch(() => { state.output = ''; });
      }
      renderRunTab();
    }));
    const verifyBtn = document.getElementById('run-verify-btn');
    if (verifyBtn) verifyBtn.addEventListener('click', runVerify);
    const askBtn = document.getElementById('run-ask-btn');
    if (askBtn) askBtn.addEventListener('click', () => {
      state.tab = 'assistant';
      $$('[data-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === 'assistant'));
      renderRunTab();
    });
    $$('[data-control]').forEach((btn) => btn.addEventListener('click', async () => {
      const action = btn.getAttribute('data-control');
      try {
        await api('/api/runs/' + encodeURIComponent(state.run.id) + '/control', { method: 'POST', body: { action: action } });
        toast(action === 'stop' ? 'Stop requested — the script stops at the next sample' : action === 'pause' ? 'Paused sampling' : 'Resumed sampling');
      } catch (err) { toast(err.message, 'error'); }
    }));
  }

  async function runVerify() {
    if (!state.run) return;
    const btn = document.getElementById('run-verify-btn');
    if (btn) btn.disabled = true;
    try {
      const res = await api('/api/verify', { method: 'POST', body: { run: state.run.id, force: true } });
      state.verifyRunning = true;
      state.verifyAfterId = res.after_id;
      state.verify = null;
      startVerifyPoll(state.run.id);
      updateRunHeader();
      toast('Re-running the script to verify…');
    } catch (err) {
      toast(err.message, 'error');
      if (btn) btn.disabled = false;
    }
  }

  function renderRunPage() {
    const run = state.run;
    if (!run) return;
    closeCharts();
    const scrollTab = state.tab;
    view().innerHTML = '<div id="run-head">' + headerHtml(run) + '</div><section class="tab-body" id="tab-body"></section>';
    bindRunHeader();
    state.tab = scrollTab;
    $$('[data-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === state.tab));
    renderRunTab();
  }

  function closeCharts() { state.charts = []; }

  function renderRunTab() {
    const run = state.run;
    const body = document.getElementById('tab-body');
    if (!run || !body) return;
    closeCharts();
    let html = '';
    if (state.tab === 'overview') html = tabOverview(run);
    else if (state.tab === 'findings') html = tabFindings(run);
    else if (state.tab === 'layers') html = tabLayers(run);
    else if (state.tab === 'fixes') html = tabFixes(run);
    else if (state.tab === 'output') html = tabOutput(run);
    else if (state.tab === 'assistant') {
      body.innerHTML = '';
      const pending = state.pendingAsk;
      state.pendingAsk = null;
      mountChat(body, run.id, run, pending);
      return;
    }
    body.innerHTML = html;
    hydrateCharts(body);
    if (state.tab === 'overview') bindTabOverview(body);
    if (state.tab === 'findings') bindTabFindings(body);
    if (state.tab === 'layers') bindTabLayers(body);
    if (state.tab === 'fixes') bindTabFixes(body);
  }

  // ------------------------------------------------------------------ tab: overview
  function tabOverview(run) {
    const series = run.series || {};
    const entries = Object.entries(series);
    const losses = entries.filter(([n, s]) => s.role && s.role.loss);
    const metrics = entries.filter(([n, s]) => s.role && s.role.metric);
    const norms = entries.filter(([n, s]) => s.role && s.role.norm);
    const lrs = entries.filter(([n, s]) => s.role && s.role.lr);
    const metric = primaryMetric(run);
    const counts = run.severity_counts || {};
    const totalFindings = (run.findings || []).length;
    const tone = counts.critical ? 'critical' : counts.warning ? 'warning' : totalFindings ? 'info' : 'ok';
    let html = '';
    if (state.failedMessage) {
      html += '<div class="crash-card"><h3>The run did not start</h3><p style="margin-top:6px" class="muted">' + esc(state.failedMessage) + '</p></div>';
      state.failedMessage = null;
    }
    const clearedCount = (run.cleared_findings || []).length;
    const metricLast = metric ? num(metric[1].last) : NaN;
    html += '<div class="stat-grid">' +
      statCard('Step', fmtNum(run.step, 6), fmtInt(run.frames) + ' frames', '') +
      statCard('Duration', fmtDur(run.duration), (run.cost && run.cost.percent_of_run !== undefined && run.cost.percent_of_run !== null) ? 'Lantas overhead ' + Number(run.cost.percent_of_run).toFixed(2) + '%' : 'wall clock', '') +
      statCard(metric ? cap(metric[0]) : 'Series tracked', metric ? fmtNum(metric[1].last, 5) : String(entries.length), metric ? 'latest · ' + fmtInt(metric[1].n) + ' readings' : 'no metric-like series', metric && isFinite(metricLast) && metricLast >= 0.9 ? 'ok' : '') +
      statCard('Findings', String(totalFindings), (totalFindings ? (counts.critical || 0) + ' critical · ' + (counts.warning || 0) + ' warning · ' + (counts.info || 0) + ' note' : (clearedCount ? 'no active findings' : 'nothing flagged')) + (clearedCount ? ' · ' + clearedCount + ' resolved earlier' : ''), totalFindings ? tone : (clearedCount ? 'info' : 'ok')) +
      '</div>';

    if (!entries.length) {
      html += emptyState('Waiting for readings…', 'Lantas samples local variables on a timer. Once the training loop assigns numeric values such as <code>loss</code> or <code>accuracy</code>, they appear here.', '');
      return html;
    }
    // Loss chart
    if (losses.length) {
      const markers = (run.findings || []).filter((f) => f.step !== null && f.step !== undefined && losses.some(([n]) => (f.variable || '').indexOf(n) !== -1 || (f.variable || '').indexOf(' vs ') !== -1))
        .map((f) => ({ x: f.step, color: f.severity === 'critical' ? cssVar('--critical', '#a8432f') : f.severity === 'warning' ? cssVar('--warning', '#8a5a12') : cssVar('--info', '#345f8c') }));
      const seriesList = losses.map(([n, s], i) => ({ name: n, color: seriesColor(n, s, i), points: s.points, dash: !!(s.role && s.role.validation) }));
      let finiteMin = Infinity, finiteMax = -Infinity;
      losses.forEach(([n, s]) => { if (s.min !== null && s.min !== undefined) finiteMin = Math.min(finiteMin, s.min); if (s.max !== null && s.max !== undefined) finiteMax = Math.max(finiteMax, s.max); });
      const loggable = finiteMin > 0 && finiteMax / finiteMin > 60;
      const lastLoss = losses[0][1];
      html += chartPanel({
        title: 'Loss', sub: losses.map(([n, s]) => n + ' ' + fmtNum(s.first) + ' → ' + fmtNum(s.last)).join('   ·   '),
        series: seriesList, height: 270, loggable: loggable, log: loggable,
        opts: { log: loggable, xName: 'step', markers: markers, emptyText: 'No finite loss values' },
      });
    }
    // Metric chart
    if (metrics.length) {
      const seriesList = metrics.map(([n, s], i) => ({ name: n, color: seriesColor(n, s, i), points: s.points, dash: !!(s.role && s.role.validation) }));
      html += chartPanel({
        title: 'Metrics', sub: metrics.map(([n, s]) => n + ' ' + fmtNum(s.first) + ' → ' + fmtNum(s.last)).join('   ·   '),
        series: seriesList, height: 230,
        opts: { xName: 'step', includeZero: false },
      });
    }
    // small charts
    const small = [];
    if (norms.length) {
      small.push(chartPanel({
        title: 'Gradients and norms', sub: norms.map(([n]) => n).join(', '),
        series: norms.map(([n, s], i) => ({ name: n, color: seriesColor(n, s, i), points: s.points })),
        height: 160, loggable: (norms[0][1].min || 0) > 0 && (norms[0][1].max || 0) > (norms[0][1].min || 1) * 60,
        opts: { xName: 'step' },
      }));
    }
    if (lrs.length) {
      small.push(chartPanel({
        title: 'Learning rate', sub: lrs.map(([n, s]) => n + ' ' + fmtNum(s.first) + ' → ' + fmtNum(s.last)).join(', '),
        series: lrs.map(([n, s], i) => ({ name: n, color: seriesColor(n, s, i), points: s.points })),
        height: 160, opts: { xName: 'step' },
      }));
    }
    if (small.length) html += '<div style="height:14px"></div><div class="' + (small.length > 1 ? 'grid-2' : '') + '">' + small.join('') + '</div>';

    // Where time goes + events
    const where = run.where || [];
    const events = (run.events || []).slice(-10).reverse();
    if (where.length || events.length) {
      html += '<div style="height:14px"></div><div class="grid-2">';
      if (where.length) {
        const top = Math.max.apply(null, where.map((w) => w.share || 0)) || 1;
        html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Where the time goes</div><div class="panel-sub">most sampled lines in your code</div></div></div><div class="panel-body">' +
          '<div class="meter-list">' + where.slice(0, 7).map((w) =>
            '<div class="meter-row" title="' + esc(w.file + ':' + w.line + '  ' + (w.code || '')) + '"><span class="m-name">' + esc(basename(w.file || '') + ':' + w.line) + '</span>' +
            '<span class="m-track"><span class="m-fill" style="width:' + Math.max(3, Math.round(100 * (w.share || 0) / top)) + '%"></span></span>' +
            '<span class="m-val">' + esc(pct(w.share || 0, 1)) + '</span></div>').join('') + '</div></div></div>';
      }
      if (events.length) {
        html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Latest events</div><div class="panel-sub">from the run stream</div></div></div><div class="panel-body tight">' +
          events.map((ev) => '<div class="event-row"><span class="e-time">' + esc(clock(ev.ts || ev.t)) + '</span><span class="e-text">' + eventText(ev) + '</span></div>').join('') + '</div></div>';
      }
      html += '</div>';
    }
    return html;
  }

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  function eventText(ev) {
    if (ev.action === 'raised' || ev.action === 'cleared') {
      return '<b>' + esc(cap(ev.action)) + '</b> ' + esc(ev.check) + ' on <code>' + esc(ev.variable) + '</code>' + (ev.action === 'raised' ? ' — ' + esc(String(ev.message || '').slice(0, 110)) : '');
    }
    const name = ev.event || ev.type || 'event';
    const keys = Object.keys(ev).filter((k) => ['ts', 't', 'event', 'type', 'step'].indexOf(k) === -1);
    const extra = keys.slice(0, 3).map((k) => k + '=' + (typeof ev[k] === 'object' ? JSON.stringify(ev[k]) : String(ev[k]).slice(0, 40))).join(' ');
    return '<b>' + esc(name) + '</b> ' + esc(extra);
  }

  function bindTabOverview(root) {
    /* nothing dynamic beyond chart hydration */
  }

  function switchTab(name) {
    state.tab = name;
    $$('[data-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-tab') === name));
    if (state.run) renderRunTab();
  }

  function bindTabLayers(root) {
    const tensors = (state.run && state.run.tensors) || [];
    $$('[data-tensor-spark]', root).forEach((canvas) => {
      const tensor = tensors[Number(canvas.getAttribute('data-tensor-spark'))];
      const series = tensor && tensor.series;
      if (!series) return;
      const points = series.l2 || series.std || series.abs_mean || null;
      const color = tensor.role === 'grad' ? cssVar('--chart-4', '#8a4b6b') : tensor.role === 'act' ? cssVar('--chart-7', '#3d7a80') : cssVar('--chart-2', '#a8681f');
      drawSpark(canvas, points, color, 46);
    });
  }

  function bindTabFindings(root) {
    const ask = $('#findings-ask', root);
    if (ask) ask.addEventListener('click', () => {
      state.pendingAsk = 'Explain the findings in this run: what went wrong, and what should I fix first?';
      switchTab('assistant');
    });
  }

  // ------------------------------------------------------------------ tab: findings
  function findingCard(f, cleared) {
    const sev = f.severity || 'info';
    const values = f.values || {};
    const evKeys = Object.keys(values).slice(0, 8);
    const conf = typeof f.confidence === 'number' ? 'confidence ' + Math.round(f.confidence * 100) + '%' : '';
    const stepTxt = f.step !== null && f.step !== undefined ? 'step ' + fmtNum(f.step, 6) : '';
    let html = '<article class="finding ' + esc(sev) + (cleared ? ' cleared' : '') + '">' +
      '<div class="f-head"><span class="sev-tag ' + esc(sev) + '">' + esc(String(sev).toUpperCase()) + '</span>' +
      '<h3>' + esc(f.title || f.check || 'Finding') + '</h3>' +
      (f.variable ? '<span class="chip">' + esc(f.variable) + '</span>' : '') +
      (stepTxt ? '<span class="f-step">' + esc(stepTxt) + '</span>' : '') +
      (!cleared && conf ? '<span class="f-conf">' + esc(conf) + '</span>' : '') +
      (cleared ? '<span class="f-conf">no longer detected' + (f.cleared_step !== null && f.cleared_step !== undefined ? ' · step ' + fmtNum(f.cleared_step, 6) : '') + '</span>' : '') +
      '</div>' +
      '<p class="f-msg">' + esc(f.message || '') + '</p>';
    if (!cleared && evKeys.length) {
      html += '<div class="f-evidence">' + evKeys.map((k) => '<span class="ev"><span>' + esc(k) + '</span><b>' + esc(typeof values[k] === 'number' ? fmtNum(values[k], 5) : String(values[k])) + '</b></span>').join('') + '</div>';
    }
    if (!cleared && ((f.causes && f.causes.length) || (f.fixes && f.fixes.length))) {
      html += '<div class="f-cols">';
      if (f.causes && f.causes.length) html += '<div><h4>Likely causes</h4><ul>' + f.causes.slice(0, 4).map((c) => '<li>' + esc(c) + '</li>').join('') + '</ul></div>';
      if (f.fixes && f.fixes.length) html += '<div><h4>Try this</h4><ol>' + f.fixes.slice(0, 4).map((c) => '<li>' + esc(c) + '</li>').join('') + '</ol></div>';
      html += '</div>';
    }
    html += '</article>';
    return html;
  }

  function tabFindings(run) {
    const active = run.findings || [];
    const cleared = run.cleared_findings || [];
    let html = '';
    if (!active.length && !cleared.length) {
      return emptyState('No anomalies found', 'Lantas checked loss shape, validation behaviour, metrics, learning rate, gradients and tensors while this run trained. Nothing crossed a threshold.', '', 'ok');
    }
    if (active.length) {
      html += '<div class="row between" style="margin-bottom:10px"><div class="muted" style="font-size:13px">Sorted by severity. Each finding lists the evidence, the likely cause and what to try first.</div>' +
        '<button class="btn primary sm" type="button" id="findings-ask">' + icon('spark', 12) + ' Explain these</button></div>';
      html += active.map((f) => findingCard(f, false)).join('');
    } else {
      html += '<div class="panel" style="border-color:var(--ok-line);background:var(--ok-wash)"><div class="panel-body row"><span style="color:var(--ok)">' + icon('check', 18) + '</span><span>No active findings right now.</span></div></div>';
    }
    if (cleared.length) {
      html += '<div class="section-title" style="margin-top:22px">Earlier in this run <span class="count">' + cleared.length + '</span></div>' +
        '<div class="muted" style="font-size:12.5px;margin:-4px 0 10px">These were raised while training and stopped matching later. They are kept because a spike that happened mid-run still tells you about the run.</div>' +
        cleared.map((f) => findingCard(f, true)).join('');
    }
    return html;
  }

  // ------------------------------------------------------------------ tab: layers
  function tabLayers(run) {
    const tensors = run.tensors || [];
    if (!tensors.length) {
      return emptyState('No tensors sampled', 'Lantas records shape, dtype and statistics for small arrays in scope (weights, logits, gradients, activations) and for every PyTorch layer when layer hooks are on. Nothing tensor-like was seen in this run. Move a tensor into a local variable, or call <code>pulse.track(\"name\", tensor)</code>.', '');
    }
    return '<div class="row between" style="margin-bottom:10px"><div class="muted" style="font-size:13px">Statistics are refreshed every few seconds for tensors up to 4096 elements, plus hooked layers.</div></div>' +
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
        return '<div class="tensor"><div class="tensor-head"><span class="tensor-name">' + esc(t.name) + '</span>' +
          '<span class="pill neutral">' + esc(t.role || 'tensor') + '</span></div>' +
          '<div class="tensor-meta">' + esc(JSON.stringify(t.shape)) + (t.dtype ? ' · ' + esc(t.dtype) : '') + (t.device ? ' · ' + esc(t.device) : '') + (t.numel ? ' · ' + fmtInt(t.numel) + ' elems' : '') + '</div>' +
          '<div class="tensor-stats">' + bits.map((b) => '<span class="chip"><span class="faint">' + esc(b[0]) + '</span> ' + esc(b[1]) + '</span>').join('') + '</div>' +
          (spark && spark.length > 1 ? '<canvas data-tensor-spark="' + i + '"></canvas>' : '<div class="hint" style="margin-top:8px">' + (t.probes ? 'one probe so far — history appears after the next sample' : 'shape recorded only — statistics are sampled for small tensors (up to 4096 elements) and for PyTorch layers when hooks are on') + '</div>') +
          '</div>';
      }).join('') + '</div>';
  }

  // ------------------------------------------------------------------ tab: fixes
  function fixCard(f) {
    const status = f.status || 'proposed';
    const pill = status === 'applied' ? '<span class="pill ok">Applied</span>' : status === 'reverted' ? '<span class="pill warn">Reverted</span>' : '<span class="pill neutral">Proposed</span>';
    const sev = f.severity || 'info';
    const source = f.source === 'ai' ? '<span class="pill neutral">AI patch</span>' : '<span class="chip plain">' + esc(f.rule || 'lint') + '</span>';
    const diff = (f.diff || '').split('\n').filter((line) => !line.startsWith('+++') && !line.startsWith('---'))
      .map((line) => {
        const cls = line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : '';
        return '<div class="diff-line ' + cls + '">' + esc(line || ' ') + '</div>';
      }).join('');
    let foot = '';
    if (status === 'proposed') foot = '<button class="btn primary sm" type="button" data-apply="' + esc(f.id) + '">Apply fix</button>';
    if (status === 'applied') {
      foot = '<button class="btn sm" type="button" data-revert="' + esc(f.id) + '">Revert</button>' +
        '<button class="btn primary sm" type="button" id="fix-verify-btn">' + icon('refresh', 12) + ' Re-run &amp; verify</button>';
    }
    if (status === 'reverted') foot = '<span class="muted" style="font-size:12.5px">The file is back to its state before this fix.</span>';
    return '<div class="fix-card"><div class="fix-head">' + pill + '<span class="sev-tag ' + esc(sev) + '">' + esc(String(sev).toUpperCase()) + '</span>' +
      '<span class="fix-title">' + esc(f.title || 'Fix') + '</span>' + source + '</div>' +
      (f.rationale ? '<div class="fix-why">' + esc(f.rationale) + '</div>' : '') +
      '<div class="fix-meta">' + esc(basename(f.file || '')) + (f.line ? ':' + f.line : '') + ' · +' + (f.lines_added || 0) + ' −' + (f.lines_removed || 0) +
      (f.backup ? ' · backup saved' : '') + '</div>' +
      (diff ? '<div class="diff">' + diff + '</div>' : '') +
      (foot ? '<div class="fix-foot">' + foot + '</div>' : '') + '</div>';
  }

  function lintRow(f) {
    const sev = f.severity || 'info';
    return '<div class="lint-row"><span class="sev-tag ' + esc(sev) + '">' + esc(String(sev).toUpperCase()) + '</span>' +
      '<div class="l-main"><div class="l-top"><span class="l-rule">' + esc(f.rule || '') + '</span>' +
      (f.line ? '<span class="l-line">line ' + f.line + '</span>' : '') +
      (f.fixable ? '<span class="pill ok">auto-fix</span>' : '') + '</div>' +
      '<div class="l-msg">' + esc(f.message || '') + '</div>' +
      (f.why ? '<div class="l-why">' + esc(f.why) + '</div>' : '') + '</div></div>';
  }

  function tabFixes(run) {
    const data = state.lintData;
    if (!data) return '<div class="loading-line"><span class="spinner"></span> Scanning the script…</div>';
    const findings = data.findings || [];
    const fixes = data.fixes || [];
    const aiOn = state.overview && state.overview.ai && state.overview.ai.configured;
    let html = '<div class="row between" style="margin-bottom:12px"><div class="muted" style="font-size:13px">Static checks (mllint) read the script without running it. Safe fixes are applied to the file with a backup; every fix can be reverted.</div>' +
      '<button class="btn sm" type="button" id="fixes-rescan">' + icon('refresh', 12) + ' Re-scan</button></div>';
    if (!data.script) {
      html += emptyState('No script on this run', 'Fixes need the script file. This run was started without a readable path.', '');
    } else {
      // lint section
      html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Static findings <span class="faint" style="font-weight:500">· ' + esc(basename(data.script)) + '</span></div>' +
        '<div class="panel-sub">' + (findings.length ? findings.length + ' issue' + (findings.length !== 1 ? 's' : '') + ' in the script' : 'the script passes every mllint rule') + '</div></div></div>' +
        (findings.length ? findings.map(lintRow).join('') : '<div class="panel-body muted" style="font-size:13px">No static issues found.</div>') + '</div>';
      // fixes section
      html += '<div class="section-title" style="margin-top:20px">Proposed fixes <span class="count">' + fixes.length + '</span></div>';
      if (!fixes.length) {
        html += '<div class="panel"><div class="panel-body muted" style="font-size:13px">No fixes yet. Fixes appear here when mllint finds something safe to rewrite (like an unstable learning rate) or when you ask the assistant for a patch.</div></div>';
      } else {
        html += fixes.map(fixCard).join('');
      }
      // AI patch box
      html += '<div class="panel ai-box"><div class="panel-head"><div><div class="panel-title">Ask for a patch</div>' +
        '<div class="panel-sub">' + (aiOn ? 'The configured model (' + esc(state.overview.ai.model) + ') proposes a minimal edit you can review before applying.'
          : 'Offline mode: patch generation needs a model key.') + '</div></div>' +
        '<span class="pill ' + (aiOn ? 'ok' : 'neutral') + '">' + (aiOn ? 'AI ready' : 'AI not configured') + '</span></div>' +
        '<div class="panel-body">' +
        (aiOn ? '<div class="field" style="margin-bottom:10px"><textarea id="ai-instruction" placeholder="Optional: describe the change you want, e.g. &quot;use Adam with lr 1e-3&quot; or &quot;compute val_loss properly&quot;"></textarea></div>' +
          '<div class="row"><button class="btn primary" type="button" id="ai-propose">' + icon('spark', 13) + ' Propose AI patch</button>' +
          '<span class="hint" id="ai-propose-hint">You will see the diff before anything is written.</span></div>'
          : '<div class="hint">Add an API key in <a href="#/settings">Settings</a> (or set <code>PULSE_API_KEY</code>) to let a model propose patches. The offline diagnostician still explains findings and suggests fixes in the Assistant tab.</div>') +
        '</div></div>';
    }
    return html;
  }

  function bindTabFixes(root) {
    const rescan = $('#fixes-rescan', root);
    if (rescan) rescan.addEventListener('click', async () => {
      rescan.disabled = true;
      try {
        const data = await api('/api/fixes/sync', { method: 'POST', body: { run: state.run.id } });
        state.lintData = data;
        renderRunPage();
      } catch (err) { toast(err.message, 'error'); rescan.disabled = false; }
    });
    $$('[data-apply]', root).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api('/api/fixes/apply', { method: 'POST', body: { run: state.run.id, id: btn.getAttribute('data-apply') } });
        state.lintData.findings = res.findings;
        state.lintData.fixes = res.fixes;
        toast('Fix applied. Re-run and verify to confirm the finding is gone.');
        renderRunPage();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    }));
    $$('[data-revert]', root).forEach((btn) => btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api('/api/fixes/revert', { method: 'POST', body: { run: state.run.id, id: btn.getAttribute('data-revert') } });
        state.lintData.findings = res.findings;
        state.lintData.fixes = res.fixes;
        toast('Fix reverted; the file is restored from the backup.');
        renderRunPage();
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
        state.lintData.fixes = res.fixes;
        toast('Patch proposed: ' + res.fix.title + '. Review the diff, then apply.');
        renderRunPage();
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
      html += '<div class="crash-card"><div class="row between"><h3>' + esc(crash.type || 'Exception') + ': ' + esc(crash.message || '') + '</h3></div>' +
        (crash.file ? '<div class="crash-loc">' + esc(crash.file) + ':' + esc(crash.line) + (crash.function ? ' in ' + esc(crash.function) + '()' : '') + '</div>' : '') +
        (crash.code ? '<div class="crash-code">' + esc(crash.code) + '</div>' : '') +
        (crash.values && Object.keys(crash.values).length ? '<div class="f-evidence" style="margin-top:10px">' + Object.keys(crash.values).map((k) => '<span class="ev"><span>' + esc(k) + '</span><b>' + esc(fmtNum(crash.values[k], 5)) + '</b></span>').join('') + '</div>' : '') +
        (crash.traceback ? '<pre class="traceback">' + esc(crash.traceback) + '</pre>' : '') + '</div>';
    }
    html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Captured output</div><div class="panel-sub">stdout and stderr of this run (runs started from the app)</div></div></div><div class="panel-body">' +
      (state.output ? '<pre class="output-log">' + esc(state.output) + '</pre>' : '<div class="muted" style="font-size:13px">No captured output. Runs started from a terminal print to that terminal instead.</div>') +
      '</div></div>';
    html += '<div style="height:14px"></div><div class="grid-2">';
    // events
    const events = (run.events || []).slice(-40).reverse();
    html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Events</div><div class="panel-sub">' + esc((run.events || []).length) + ' recorded</div></div></div><div class="panel-body tight">' +
      (events.length ? events.map((ev) => '<div class="event-row"><span class="e-time">' + esc(clock(ev.ts || ev.t)) + '</span><span class="e-text">' + eventText(ev) + '</span></div>').join('')
        : '<div class="muted" style="padding:8px 0;font-size:13px">No events.</div>') + '</div></div>';
    // details
    const rows = [
      ['Run ID', run.id], ['Script', run.script || '–'], ['Arguments', (run.argv || []).join(' ') || '–'], ['Working directory', run.cwd || '–'],
      ['Process', run.pid ? 'pid ' + run.pid : '–'], ['Parent run', run.parent || '–'], ['Started', run.started ? new Date(run.started * 1000).toLocaleString() : '–'],
      ['Duration', fmtDur(run.duration)], ['Step', fmtNum(run.step, 6)], ['Frames read', fmtInt(run.frames) + (run.dropped ? ' (' + run.dropped + ' dropped)' : '')],
      ['Sensitivity', String(run.sensitivity)], ['Sampling interval', run.interval ? Number(run.interval) + ' s' : '–'],
      ['Lantas overhead', (run.cost && run.cost.percent_of_run !== undefined && run.cost.percent_of_run !== null) ? Number(run.cost.percent_of_run).toFixed(2) + '% (' + (run.cost.samples || 0) + ' samples)' : '–'],
      ['Version', 'pulse ' + (run.version || '')],
    ];
    html += '<div class="panel"><div class="panel-head"><div><div class="panel-title">Run details</div><div class="panel-sub">what Lantas recorded about this session</div></div></div><div class="panel-body"><dl class="kv">' +
      rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(String(r[1])) + '</dd>').join('') + '</dl></div></div>';
    html += '</div>';
    return html;
  }

  // ------------------------------------------------------------------ chat
  function chatState(runId) {
    if (!state.chat[runId]) state.chat[runId] = { messages: [], pending: false };
    return state.chat[runId];
  }

  function renderMessageText(text) {
    let html = esc(text || '');
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    return html;
  }

  function chatLogHtml(chat) {
    if (!chat.messages.length) return '';
    return chat.messages.map((m) =>
      '<div class="msg ' + m.role + (m.pending ? ' streaming' : '') + '">' + (m.pending ? '<span class="spinner"></span> ' + esc(m.content || 'Thinking…') : renderMessageText(m.content)) +
      (m.role === 'bot' && !m.pending ? '<div class="msg-meta">' + esc(m.mode === 'ai' ? 'AI · ' + (m.model || 'model') : 'offline diagnostician') + '</div>' : '') + '</div>').join('');
  }

  function mountChat(root, runId, run, initialQuestion) {
    const chat = chatState(runId);
    const aiOn = state.overview && state.overview.ai && state.overview.ai.configured;
    const suggestions = ['Why is the loss behaving this way?', 'What should I fix first?', 'Is the validation metric trustworthy?', 'Explain the findings'];
    const panel = document.createElement('div');
    panel.className = 'panel';
    const sub = (run && run.script_name ? run.script_name + ' · ' : '') + (aiOn ? 'AI: ' + (state.overview.ai.model || 'configured') + ' with run context' : 'offline diagnostician · add a model key in Settings for open-ended AI');
    panel.innerHTML = '<div class="panel-head"><div><div class="panel-title">Ask about this run</div><div class="panel-sub">' + esc(sub) + '</div></div></div>' +
      '<div class="chat"><div class="chat-log" id="chat-log"></div>' +
      '<div class="chat-suggest" id="chat-suggest">' + suggestions.map((s) => '<button type="button" class="suggest-chip">' + esc(s) + '</button>').join('') + '</div>' +
      '<form class="chat-form" id="chat-form"><textarea id="chat-input" rows="1" placeholder="Ask why something happened, or what to change…"></textarea>' +
      '<button class="btn primary" type="submit" id="chat-send" aria-label="Send">' + icon('send', 15) + ' Send</button></form></div>';
    root.appendChild(panel);
    const log = $('#chat-log', panel);
    const input = $('#chat-input', panel);
    const sendBtn = $('#chat-send', panel);
    function paintLog() {
      if (!chat.messages.length) {
        log.innerHTML = '<div class="chat-empty"><h3>Ask anything about this run</h3><p>Why did the loss spike? Is the validation metric real? What is the smallest change that fixes it? Answers are grounded in this run\'s numbers and code.</p></div>';
        return;
      }
      log.innerHTML = chatLogHtml(chat);
      log.scrollTop = log.scrollHeight;
    }
    paintLog();
    async function send(question) {
      question = (question || '').trim();
      if (!question || chat.pending) return;
      chat.messages.push({ role: 'user', content: question });
      chat.messages.push({ role: 'bot', content: 'Reading the run…', pending: true });
      chat.pending = true;
      input.value = '';
      paintLog();
      sendBtn.disabled = true;
      const history = chat.messages.filter((m) => !m.pending && m !== chat.messages[chat.messages.length - 2]).slice(-8)
        .map((m) => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: m.content }));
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
    $$('.suggest-chip', panel).forEach((chip) => chip.addEventListener('click', () => send(chip.textContent)));
    if (initialQuestion) send(initialQuestion);
  }

  // ------------------------------------------------------------------ lint page
  async function showLint() {
    current = { kind: 'lint', id: null };
    setActiveNav('#/lint');
    let overview;
    try { overview = await loadOverview(); } catch (err) { overview = { default_dir: '' }; }
    if (!state.lint) state.lint = { paths: '', findings: null, applied: [], skipped: [], busy: false };
    const lintState = state.lint;
    if (lintState.paths === '' && overview.default_dir) lintState.paths = overview.default_dir;
    view().innerHTML = '<div class="page-head"><div><h1>Lint</h1><div class="page-sub">mllint reads training code without running it and finds bugs that cost epochs: losses with the wrong activation, forgotten zero_grad, stale validation, unstable learning rates, and more.</div></div></div>' +
      '<div class="panel"><div class="panel-body"><div class="row" style="align-items:flex-end">' +
      '<div class="grow"><div class="field" style="margin-bottom:0"><label for="lint-paths">Files or folders to scan <span class="faint">(one per line, default: current project)</span></label>' +
      '<textarea id="lint-paths" rows="2" spellcheck="false">' + esc(lintState.paths) + '</textarea></div></div>' +
      '<button class="btn primary" type="button" id="lint-scan">Scan</button>' +
      '<button class="btn" type="button" id="lint-fix"' + (lintState.findings && lintState.findings.some((f) => f.fixable) ? '' : ' disabled') + '>Apply safe fixes</button>' +
      '</div></div></div><div id="lint-results" style="margin-top:14px"></div>';
    renderLintResults();
    $('#lint-scan').addEventListener('click', async () => {
      lintState.paths = $('#lint-paths').value;
      await runLint(false);
    });
    $('#lint-fix').addEventListener('click', async () => {
      lintState.paths = $('#lint-paths').value;
      await runLint(true);
    });
    if (!lintState.findings) { await runLint(false); }
  }

  async function runLint(apply) {
    const lintState = state.lint;
    if (lintState.busy) return;
    lintState.busy = true;
    const results = document.getElementById('lint-results');
    if (results) results.innerHTML = '<div class="loading-line"><span class="spinner"></span> ' + (apply ? 'Applying safe fixes and re-scanning…' : 'Scanning…') + '</div>';
    try {
      const res = await api('/api/lint', { method: 'POST', body: { paths: lintState.paths, apply: !!apply } });
      lintState.findings = res.findings || [];
      lintState.applied = res.applied || [];
      lintState.skipped = res.skipped || [];
      if (apply) {
        const n = lintState.applied.length;
        toast(n ? n + ' fix' + (n !== 1 ? 'es' : '') + ' applied' + (lintState.skipped.length ? ', ' + lintState.skipped.length + ' skipped' : '') : 'No safe fixes were applicable', n ? '' : 'warn');
      }
    } catch (err) {
      toast(err.message, 'error');
      if (results) results.innerHTML = errorPanel(err.message);
      lintState.busy = false;
      return;
    }
    lintState.busy = false;
    if (current.kind !== 'lint') return;
    const fixBtn = document.getElementById('lint-fix');
    if (fixBtn) fixBtn.disabled = !lintState.findings.some((f) => f.fixable);
    renderLintResults();
  }

  function renderLintResults() {
    const lintState = state.lint;
    const box = document.getElementById('lint-results');
    if (!box) return;
    const findings = lintState.findings || [];
    let html = '';
    if (lintState.applied.length) {
      html += '<div class="panel" style="border-color:var(--ok-line);margin-bottom:12px"><div class="panel-body"><div style="font-weight:500;color:var(--ok);margin-bottom:8px">Applied ' + lintState.applied.length + ' fix' + (lintState.applied.length !== 1 ? 'es' : '') + '</div>' +
        lintState.applied.map((a) => '<div class="muted" style="font-size:12.5px">' + esc(basename(a.file)) + (a.line ? ':' + a.line : '') + ' — ' + esc(a.title) + '</div>').join('') + '</div></div>';
    }
    if (!findings.length) {
      html += emptyState('No lint findings', 'The scanned code passes every mllint rule. Point it at your training script, or scan a whole project folder.', '', 'ok');
    } else {
      const byFile = {};
      findings.forEach((f) => { const key = f.file || '(unknown)'; (byFile[key] = byFile[key] || []).push(f); });
      Object.keys(byFile).sort().forEach((file) => {
        html += '<div class="panel" style="margin-bottom:12px"><div class="file-heading">' + esc(file) + '</div>' + byFile[file].map(lintRow).join('') + '</div>';
      });
    }
    box.innerHTML = html;
  }

  // ------------------------------------------------------------------ global assistant page
  async function showAssistant() {
    current = { kind: 'assistant', id: null };
    setActiveNav('#/assistant');
    let overview;
    try { overview = await loadOverview(true); } catch (err) { view().innerHTML = errorPanel(err.message); return; }
    renderSidebar(overview);
    const runs = overview.runs || [];
    if (!runs.length) {
      view().innerHTML = '<div class="page-head"><div><h1>Assistant</h1><div class="page-sub">Ask questions about any run Lantas has recorded.</div></div></div>' +
        emptyState('No runs to talk about yet', 'Start a run first. The assistant answers from the run\'s findings, series, tensors and source code.', '<button class="btn primary" type="button" id="asst-new-run">' + icon('plus', 14) + ' New run</button>');
      const nb = document.getElementById('asst-new-run');
      if (nb) nb.addEventListener('click', openLauncher);
      return;
    }
    const selected = state.assistantRun && runs.some((r) => r.id === state.assistantRun) ? state.assistantRun : runs[0].id;
    view().innerHTML = '<div class="page-head"><div><h1>Assistant</h1><div class="page-sub">Ask questions about any run Lantas has recorded. Answers use the run\'s findings, numbers and code.</div></div>' +
      '<div class="row"><label class="muted" for="asst-run" style="font-size:13px">Run</label><select id="asst-run" style="width:auto;min-width:240px">' +
      runs.map((r) => '<option value="' + esc(r.id) + '"' + (r.id === selected ? ' selected' : '') + '>' + esc((r.script_name || r.id) + ' · ' + (r.status || '') + ' · ' + timeAgo(r.started)) + '</option>').join('') +
      '</select></div></div><div id="asst-chat"></div>';
    const sel = document.getElementById('asst-run');
    const mount = () => {
      state.assistantRun = sel.value;
      const box = document.getElementById('asst-chat');
      box.innerHTML = '';
      mountChat(box, sel.value, null);
    };
    sel.addEventListener('change', mount);
    mount();
  }

  // ------------------------------------------------------------------ settings page
  async function showSettings() {
    current = { kind: 'settings', id: null };
    setActiveNav('#/settings');
    view().innerHTML = '<div class="loading-line"><span class="spinner"></span> Loading settings…</div>';
    let config;
    try { config = await api('/api/config'); } catch (err) { view().innerHTML = errorPanel(err.message); return; }
    state.settings = config;
    const ai = config.ai || {};
    view().innerHTML = '<div class="page-head"><div><h1>Settings</h1><div class="page-sub">Stored on this machine in <span class="mono">' + esc(config.config_path) + '</span>. Environment variables override the AI settings.</div></div></div>' +
      '<div class="grid-2" style="align-items:start">' +
      '<div class="panel"><div class="panel-head"><div><div class="panel-title">Detection</div><div class="panel-sub">how eagerly Lantas raises findings</div></div></div><div class="panel-body">' +
      '<div class="field"><label for="set-sens">Sensitivity — <b id="set-sens-val" class="mono">' + esc(config.sensitivity) + '</b></label>' +
      '<input id="set-sens" type="range" min="0.05" max="0.95" step="0.05" value="' + esc(config.sensitivity) + '">' +
      '<div class="row between hint"><span>Quiet · fewer false alarms</span><span>Eager · catches small drifts</span></div></div>' +
      '<div class="row"><div class="field grow"><label for="set-interval">Sampling interval (seconds)</label><input id="set-interval" type="number" min="0.005" max="30" step="0.01" value="' + esc(config.interval) + '"></div>' +
      '<div class="field grow"><label for="set-tensor">Tensor probe interval (seconds)</label><input id="set-tensor" type="number" min="0.1" max="3600" step="0.5" value="' + esc(config.tensor_interval) + '"></div></div>' +
      '<label class="row" style="gap:9px;cursor:pointer"><input id="set-hooks" type="checkbox"' + (config.layer_hooks ? ' checked' : '') + '> <span>Sample PyTorch layer activations and gradients</span></label>' +
      '<div class="hint" style="margin-top:6px">New settings apply to runs started after saving. Existing runs keep the settings they recorded.</div>' +
      '</div></div>' +
      '<div class="panel"><div class="panel-head"><div><div class="panel-title">AI assistant</div><div class="panel-sub">optional — Lantas works fully without it</div></div>' +
      '<span class="pill ' + (ai.configured ? 'ok' : 'neutral') + '">' + (ai.configured ? 'Configured · ' + esc(ai.model) : 'Offline mode') + '</span></div><div class="panel-body">' +
      '<div class="hint" style="margin-bottom:12px">Any OpenAI-compatible chat-completions API works: OpenAI, OpenRouter, a local Ollama or vLLM server. Without a key the assistant uses the deterministic offline diagnostician and never leaves this machine.</div>' +
      '<div class="field"><label for="set-key">API key' + (ai.key_from_config ? ' <span class="pill ok" style="margin-left:6px">stored</span>' : '') + '</label>' +
      '<input id="set-key" type="password" autocomplete="off" placeholder="' + (ai.configured ? (ai.source && ai.source.indexOf('env:') === 0 ? 'provided by ' + esc(ai.source) : '•••••••• (leave empty to keep)') : 'sk-…') + '"></div>' +
      '<div class="row"><div class="field grow"><label for="set-model">Model</label><input id="set-model" type="text" value="' + esc(ai.model || '') + '" placeholder="gpt-4o-mini" spellcheck="false"></div>' +
      '<div class="field grow"><label for="set-base">Base URL</label><input id="set-base" type="text" value="' + esc(ai.base_url || '') + '" placeholder="https://api.openai.com/v1" spellcheck="false"></div></div>' +
      (ai.key_from_config ? '<label class="row" style="gap:9px;cursor:pointer;margin-bottom:12px"><input id="set-clear-key" type="checkbox"> <span>Remove the stored key</span></label>' : '') +
      '<div class="hint">Environment variables <span class="mono">PULSE_API_KEY</span>, <span class="mono">OPENAI_API_KEY</span> and <span class="mono">OPENROUTER_API_KEY</span> take priority over the stored key.</div>' +
      '</div></div></div>' +
      '<div class="row" style="margin-top:16px"><button class="btn primary" type="button" id="settings-save">Save settings</button>' +
      '<span class="hint" id="settings-hint"></span></div>' +
      '<div class="panel" style="margin-top:22px"><div class="panel-head"><div><div class="panel-title">About this install</div></div></div><div class="panel-body"><dl class="kv">' +
      '<dt>Lantas home</dt><dd>' + esc(config.home) + '</dd><dt>Config file</dt><dd>' + esc(config.config_path) + '</dd><dt>Version</dt><dd>' + esc(config.version) + '</dd>' +
      '<dt>CLI</dt><dd>pulse run · pulse demo · pulse sessions · pulse lint · pulse fix · pulse verify · pulse explain</dd></dl></div></div>';
    const sens = $('#set-sens');
    sens.addEventListener('input', () => { $('#set-sens-val').textContent = Number(sens.value).toFixed(2); });
    $('#settings-save').addEventListener('click', async () => {
      const btn = $('#settings-save');
      btn.disabled = true;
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
        toast('Settings saved');
        await loadOverview(true).then(renderSidebar).catch(() => {});
        showSettings();
      } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
    });
  }

  // ------------------------------------------------------------------ router
  function parseHash() {
    const raw = (location.hash || '#/').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean).map(decodeURIComponent);
    if (!parts.length) return { name: 'overview' };
    if (parts[0] === 'runs' && parts[1]) return { name: 'run', id: parts[1] };
    if (parts[0] === 'lint') return { name: 'lint' };
    if (parts[0] === 'assistant') return { name: 'assistant' };
    if (parts[0] === 'settings') return { name: 'settings' };
    return { name: 'overview' };
  }

  function route() {
    window.scrollTo(0, 0);
    const r = parseHash();
    if (r.name !== 'run' || !current.id || current.id !== r.id) closeStream();
    if (r.name === 'overview') showOverview();
    else if (r.name === 'run') showRun(r.id);
    else if (r.name === 'lint') showLint();
    else if (r.name === 'assistant') showAssistant();
    else if (r.name === 'settings') showSettings();
  }

  // ------------------------------------------------------------------ boot
  function boot() {
    document.getElementById('new-run-btn').addEventListener('click', openLauncher);
    const themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
      const label = () => themeBtn.setAttribute('aria-label', document.documentElement.dataset.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
      label();
      themeBtn.addEventListener('click', () => {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem('lantas-theme', next); } catch (err) { /* private mode */ }
        label();
        route();
      });
    }
    window.addEventListener('hashchange', route);
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (current.kind === 'run' && state.run) renderRunTab(); }, 180);
    });
    loadOverview(true).then(renderSidebar).catch(() => {});
    route();
    // refresh the sidebar AI badge and live status when returning to the tab
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && current.kind === 'overview') showOverview();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
