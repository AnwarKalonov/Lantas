/* Lantas ML Debugger - home page scripts.
   Star field, scroll-driven opening, laptop hand-off, FAQ motion and the docs reader. */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const mix = (a, b, p) => a + (b - a) * p;
  const ease = (lo, hi, x) => {
    const t = clamp((x - lo) / (hi - lo));
    return t * t * (3 - 2 * t);
  };
  const narrow = matchMedia('(max-width: 720px)');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const travel = () => (calm.matches ? 0 : 1);

  // ------------------------------------------------------------------ star field
  function buildStars() {
    const host = $('#stars');
    if (!host) return;
    host.textContent = '';
    let seed = 41;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 6; i++) {
      const pin = document.createElement('span');
      pin.className = 'pin';
      const cx = rand() * 100;
      const cy = rand() * 56;
      const dots = [];
      for (let j = 0; j < 26; j++) {
        const x = clamp(cx + (rand() - 0.5) * 11, 0, 100);
        const y = clamp(cy + (rand() - 0.5) * 16, 0, 62);
        dots.push(x.toFixed(2) + 'vw ' + y.toFixed(2) + 'vh 0 ' + (rand() * 0.6).toFixed(2) + 'px rgba(239,239,241,' + (0.3 + rand() * 0.5).toFixed(2) + ')');
      }
      pin.style.left = cx.toFixed(2) + 'vw';
      pin.style.top = cy.toFixed(2) + 'vh';
      pin.style.setProperty('--cluster', dots.join(','));
      host.appendChild(pin);
    }
    for (let i = 0; i < 14; i++) {
      const s = document.createElement('i');
      if (i < 5) s.className = 'spark';
      s.style.left = (rand() * 100).toFixed(2) + '%';
      s.style.top = (rand() * 58).toFixed(2) + '%';
      s.style.animationDelay = (-rand() * 5).toFixed(2) + 's';
      s.style.opacity = (0.35 + rand() * 0.5).toFixed(2);
      host.appendChild(s);
    }
  }

  // ------------------------------------------------------------------ cinematic opening
  const opening = $('#overview');
  let measured = false;
  let distance = 1;
  let camera = [];
  let height = 900;
  let width = 1440;
  let fw = 1440;
  let fh = 826;
  let inReveal = false;

  const els = {};
  function cacheEls() {
    els.premiere = $('#premiere');
    els.intro = $('#hero');
    els.bench = $('#benchmark');
    els.hardware = $('#hardware');
    els.platformText = $('#platform-text');
    els.platform = $('.hardware .platform');
    els.caption = $('#model-caption');
    els.showcase = $('#showcase');
    els.lens = $('.lens');
    els.aura = $('.aura');
    els.home = $('#editor-home');
    els.ws = $('#editor-home .workspace');
    els.slot = $('#screen-slot');
    els.stack = $('.device-stack');
    els.topbar = $('.topbar');
    els.chapters = $('.chapters');
    els.chapterName = $('#chapter-name');
    els.marks = $$('.track i');
    els.horizon = $('.horizon');
    els.shade = $$('.shading i');
    els.headlines = $$('.headline');
    els.metrics = $$('.metric');
    els.chapterEl = $('#compatibility');
    els.platformsEl = $('#platforms');
    els.about = $('#about');
    els.faq = $('#faq');
    els.dock = $('.dock');
    els.dockInd = $('.dock > i');
    els.dockLinks = $$('.dock a');
  }

  const CHAPTERS = ['Diagnosis', 'Code', 'Explorer', 'Console', 'Laptop'];

  function measure() {
    measured = true;
    els.stack.style.transform = 'none';
    els.platformText.style.transform = 'none';
    const screenH = els.showcase.clientHeight || window.innerHeight;
    const extra = Math.max(0, Math.round((els.platform ? els.platform.offsetHeight : 0) - screenH));
    opening.style.setProperty('--extra', extra + 'px');
    height = els.showcase.clientHeight || window.innerHeight;
    width = els.lens.clientWidth || window.innerWidth;
    distance = Math.max(1, els.platformsEl.offsetTop / 6);
    fw = els.home.offsetWidth;
    fh = els.home.offsetHeight;
    const w = width;
    const h = height;
    const slim = narrow.matches;
    const focus = (portion, limit) => Math.min((w * (slim ? 0.95 : 0.5)) / portion, h * limit) / fw;
    const code = focus(0.345, 2.05);
    const explorer = focus(0.254, 2.45);
    const terminal = focus(slim ? 0.265 : 0.34, 2.25);
    const left = w * (slim ? 0.05 : 0.48);
    // Keep the camera aligned to where the workspace really starts inside the mock editor.
    const wsLeft = Math.max(0, els.ws ? els.ws.offsetLeft : 374) / fw;
    const floor = h - (h < 490 ? 53 : 95);
    camera = [
      [left - wsLeft * fw * code * 0.96, 0.73 * h, code * 0.96],
      [left - wsLeft * fw * code, h * (slim ? 0.4 : 0.18), code],
      [left, h * (slim ? 0.345 : 0.13), explorer],
      [left - wsLeft * fw * terminal, floor - fh * terminal, terminal]
    ];
  }

  function sceneFromY(y) {
    return Math.max(-1, Math.min(5.999, y / distance - 1));
  }

  // ------------------------------------------------------------------ hardware hand-off
  function renderHardware(p) {
    const leaving = p > 3;
    const settled = p >= 4.65;
    const hw = els.hardware;
    if (hw.inert !== p < 4.4) hw.inert = p < 4.4;
    if (hw.classList.contains('settled') !== settled) hw.classList.toggle('settled', settled);
    if (!leaving) {
      if (inReveal) {
        hw.style.visibility = 'hidden';
        hw.style.opacity = '0';
        els.aura.style.opacity = '';
        els.platformText.style.transform = 'none';
        els.caption.style.opacity = '';
        els.stack.style.transform = 'none';
        els.home.style.transform = '';
        inReveal = false;
      }
      return;
    }
    inReveal = true;
    const pull = ease(3.1, 3.98, p);
    const settle = ease(4.04, 4.65, p);
    hw.style.visibility = 'visible';
    hw.style.opacity = p >= 3.56 ? '1' : String(ease(3.14, 3.56, p));
    els.aura.style.opacity = String(1 - ease(3.02, 3.88, p));
    els.caption.style.opacity = String(ease(3.76, 3.99, p));

    const stackT = narrow.matches ? 0.14 : 0.08;
    els.stack.style.transform = settled ? 'none' : 'translate3d(0,' + ((1 - settle) * height * stackT).toFixed(2) + 'px,0) scale(' + (0.94 + 0.06 * settle).toFixed(4) + ')';

    const shift = (1 - settle) * (narrow.matches ? height * 0.2 : width * 0.32);
    els.platformText.style.transform = settled ? 'none' : (narrow.matches
      ? 'translate3d(0,' + shift.toFixed(2) + 'px,0)'
      : 'translate3d(' + shift.toFixed(2) + 'px,0,0)');

    // editor travels from the console close-up to a centered stage, then into the laptop screen
    const from = camera[3] || [0, 0, 1];
    const stageZoom = Math.min((width * 0.82) / fw, (height * 0.84) / fh);
    const stage = [(width - fw * stageZoom) / 2, (height - fh * stageZoom) / 2, stageZoom];
    let x = mix(from[0], stage[0], pull);
    let y = mix(from[1], stage[1], pull);
    let z = mix(from[2], stage[2], pull);
    if (settle > 0) {
      const lensRect = els.lens.getBoundingClientRect();
      const slotRect = els.slot.getBoundingClientRect();
      const sx = slotRect.left - lensRect.left;
      const sy = slotRect.top - lensRect.top;
      const sz = slotRect.width / fw;
      x = mix(x, sx, settle);
      y = mix(y, sy, settle);
      z = mix(z, sz, settle);
    }
    els.home.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0) scale(' + z.toFixed(5) + ')';
    els.home.classList.toggle('docked', settled);
  }

  // ------------------------------------------------------------------ chapters + nav
  const SCENES = ['Diagnosis', 'Code', 'Explorer', 'Console', 'Laptop'];
  let chapter = -2;
  let navAt = '';

  function chaptersAt(scene) {
    const n = scene < -0.51 || scene > 4.38 ? -1 : Math.min(4, Math.max(0, Math.round(scene)));
    els.topbar.classList.toggle('touring', n >= 0);
    if (n !== chapter) {
      chapter = n;
      if (n >= 0) {
        els.chapterName.textContent = SCENES[n] || CHAPTERS[n] || '';
        els.chapters.setAttribute('aria-valuenow', String(n + 1));
        els.chapters.setAttribute('aria-valuetext', (SCENES[n] || '') + ', ' + (n + 1) + ' of 5');
      }
    }
    if (n >= 0) {
      els.marks.forEach((line, i) => {
        line.className = i < n ? 'past' : i === n ? 'now' : '';
        line.style.setProperty('--done', i < n ? '1' : i === n ? clamp(0.5 + (scene - n)).toFixed(3) : '0');
      });
    }
  }

  function markSections(y) {
    let key = '';
    const aboutTop = els.about.getBoundingClientRect().top + y - window.innerHeight * 0.45;
    const faqTop = els.faq.getBoundingClientRect().top + y - window.innerHeight * 0.45;
    if (y >= faqTop) key = 'faq';
    else if (y >= aboutTop) key = 'about';
    else {
      const raw = y / distance;
      if (raw < 0.55) key = 'overview';
      else if (raw < 1.5) key = 'compatibility';
      else if (raw >= 4.2) key = 'platforms';
    }
    if (key === navAt) return;
    navAt = key;
    let index = -1;
    els.dockLinks.forEach((a, i) => {
      const on = a.getAttribute('data-nav') === key;
      if (on) {
        a.setAttribute('aria-current', 'true');
        index = i;
      } else a.removeAttribute('aria-current');
    });
    els.dockInd.style.opacity = index < 0 ? '0' : '1';
    if (index >= 0) els.dockInd.style.transform = 'translateX(' + index * 100 + '%)';
  }

  // ------------------------------------------------------------------ draw
  function draw(rawScene) {
    if (!measured) measure();
    const scene = rawScene;
    chaptersAt(scene);
    const lift = clamp(scene + 1);
    let p = Math.max(0, scene);
    if (p > 4.65) p = 5;
    if (measured) markSections(window.scrollY);
    renderHardware(p);

    const fade = ease(0.04, 0.57, lift);
    const reveal = ease(0.1, 0.92, lift);
    const arrive = ease(0.18, 0.8, lift);
    const depart = ease(0.08, 0.57, p);
    const shown = arrive * (1 - depart);
    const tr = travel();

    const prem = els.premiere;
    if (prem.inert !== lift >= 0.49) prem.inert = lift >= 0.49;
    if (els.bench.inert !== shown < 0.5) els.bench.inert = shown < 0.5;
    if (els.showcase.inert !== p < 0.53) els.showcase.inert = p < 0.53;
    prem.style.opacity = String((1 - 0.72 * ease(0.1, 1, lift)) * (1 - 0.8 * ease(0.05, 0.97, p)));
    prem.style.visibility = p > 1.38 ? 'hidden' : 'visible';

    if (p < 1.4) {
      els.intro.style.opacity = String(1 - fade);
      els.intro.style.transform = 'translateY(' + (-height * 0.18 * fade * tr).toFixed(2) + 'px) scale(' + (1 + fade * 0.55 * tr).toFixed(4) + ')';
      els.horizon.style.translate = '0 ' + (reveal * 83 * tr).toFixed(2) + '%';
      els.horizon.style.scale = String(1 + reveal * 0.6 * tr);
    }

    els.bench.style.opacity = String(shown);
    els.bench.style.visibility = shown > 0 ? 'visible' : 'hidden';
    if (shown > 0) {
      const enter = 1 - arrive;
      els.bench.style.transform = 'translate3d(0,' + ((enter * 0.11 - depart * 0.18) * height * tr).toFixed(2) + 'px,0) scale(' + (1 - (0.1 * enter - 0.08 * depart) * tr).toFixed(4) + ')';
    }

    // dials
    const vis = clamp(shown * 1.35);
    els.metrics.forEach((m, i) => {
      const target = Number(m.getAttribute('data-value')) || 0;
      const fill = ease(i * 0.06, 0.7 + i * 0.06, vis);
      const ring = m.querySelector('.dial-fill');
      if (ring) ring.style.strokeDashoffset = (100 - target * fill).toFixed(2);
      const num = m.querySelector('.num');
      const count = Math.round(target * fill);
      if (num && num.textContent !== String(count)) num.textContent = String(count);
    });

    // showcase
    els.showcase.style.opacity = String(ease(0.21, 0.7, p));
    els.showcase.style.visibility = p <= 0.21 ? 'hidden' : 'visible';
    if (p <= 3) {
      const from = Math.min(2, Math.floor(p));
      const t = ease(0.02, 0.98, p - from);
      const a = camera[from];
      const b = camera[from + 1];
      const x = mix(a[0], b[0], t);
      const y = mix(a[1], b[1], t);
      const z = mix(a[2], b[2], t);
      els.home.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0) scale(' + z.toFixed(5) + ')';
      els.home.classList.remove('docked');
    }
    const framing = 1 - ease(3.04, 3.74, p);
    els.shade.forEach((sh, i) => { sh.style.opacity = i < 3 ? String(framing) : '0'; });
    els.headlines.forEach((head, i) => {
      const delta = Math.max(-1, Math.min(1, i + 1 - p));
      const strength = i === 2
        ? ease(2.48, 2.88, p) * (1 - ease(3.06, 3.4, p))
        : 1 - ease(0.14, 0.59, Math.abs(delta));
      head.style.opacity = String(strength);
      head.style.transform = 'translate3d(0,' + (delta * height * 0.085 * tr).toFixed(2) + 'px,0) scale(' + (1 - 0.04 * Math.abs(delta) * tr).toFixed(4) + ')';
    });
  }

  // ------------------------------------------------------------------ scroll loop
  let current = null;
  let target = 0;
  let raf = 0;
  let settleTimer = 0;

  function step() {
    raf = 0;
    if (current === null) current = target;
    const d = target - current;
    if (Math.abs(d) > 0.0012) {
      current += d * (calm.matches ? 1 : 0.17);
      draw(current);
      raf = requestAnimationFrame(step);
    } else {
      current = target;
      draw(current);
    }
  }

  function kick() {
    if (!raf) raf = requestAnimationFrame(step);
  }

  function onScroll() {
    target = sceneFromY(window.scrollY);
    if (current === null) current = target;
    kick();
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      const y = window.scrollY;
      if (y < distance * 6 + 2) {
        const sc = Math.max(-1, Math.min(5, sceneFromY(y)));
        target = Math.abs(sc - Math.round(sc)) < 0.5 ? Math.round(sc) : sc;
      }
      kick();
    }, 150);
  }

  // anchor jumps (dock, buttons, notes)
  function jumpTo(id, smooth) {
    const behavior = smooth && !calm.matches ? 'smooth' : 'auto';
    if (id === 'overview') {
      window.scrollTo({ top: 0, behavior });
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    if (el.classList.contains('waypoints')) return;
    if (el.classList.contains('story') || el.id === 'faq' || el.id === 'about') {
      const top = el.getBoundingClientRect().top + window.scrollY - (el.id === 'faq' ? 20 : 0);
      window.scrollTo({ top: Math.max(0, top), behavior });
      return;
    }
    const top = el.classList.contains('story') ? el.offsetTop : el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: Math.max(0, top), behavior });
  }

  function bindAnchors() {
    document.addEventListener('click', (ev) => {
      const a = ev.target.closest && ev.target.closest('a[href^="#"]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (!href || href === '#' || href.startsWith('#docs')) return;
      const id = href.slice(1);
      const el = document.getElementById(id);
      if (!el) return;
      ev.preventDefault();
      if (docsOpen) closeDocs();
      jumpTo(id, true);
      try { history.replaceState(null, '', '#' + id); } catch (_) { /* ignore */ }
    });
  }

  // ------------------------------------------------------------------ hardware segment
  function initHardware() {
    const buttons = $$('.segment [data-platform]');
    const copies = $$('.info [data-copy]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-platform');
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        copies.forEach((c) => { c.hidden = c.getAttribute('data-copy') !== key; });
        if (measured) { measure(); draw(current === null ? target : current); }
      });
    });
    const copy = $('#copy-cli');
    if (copy) {
      const label = copy.querySelector('span');
      copy.addEventListener('click', async () => {
        const text = 'pip install -e . && lantas-ml app';
        let ok = false;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            ok = true;
          }
        } catch (_) { ok = false; }
        if (!ok) {
          const area = document.createElement('textarea');
          area.value = text;
          area.style.position = 'fixed';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
          area.remove();
        }
        if (label) {
          const old = label.textContent;
          label.textContent = ok ? 'Copied' : 'Copy failed';
          setTimeout(() => { label.textContent = old; }, 1800);
        }
      });
    }
  }

  // ------------------------------------------------------------------ faq accordion
  function initFaq() {
    const items = $$('#faq details');
    function closeItem(d) {
      const fold = d.querySelector('.folding');
      if (!d.open || !fold || d.classList.contains('closing')) return;
      d.classList.add('closing');
      fold.style.height = fold.scrollHeight + 'px';
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        d.open = false;
        d.classList.remove('closing');
        fold.style.height = '';
      };
      requestAnimationFrame(() => { fold.style.height = '0px'; });
      fold.addEventListener('transitionend', finish, { once: true });
      setTimeout(finish, 420);
    }
    items.forEach((d) => {
      const sum = d.querySelector('summary');
      const fold = d.querySelector('.folding');
      if (!sum || !fold) return;
      sum.addEventListener('click', (ev) => {
        ev.preventDefault();
        if (d.open) {
          if (!d.classList.contains('closing')) closeItem(d);
          return;
        }
        items.forEach((o) => { if (o !== d) closeItem(o); });
        d.open = true;
        d.classList.remove('closing');
        fold.style.height = '0px';
        const h = fold.scrollHeight;
        let done = false;
        const finish = () => {
          if (done || !d.open) return;
          done = true;
          fold.style.height = 'auto';
        };
        requestAnimationFrame(() => { fold.style.height = h + 'px'; });
        fold.addEventListener('transitionend', finish, { once: true });
        setTimeout(finish, 420);
      });
    });
  }

  // ------------------------------------------------------------------ documentation data
  const row = (name, text, url = '', hint = '') =>
    (url ? '<a class="row" href="' + url + '">' : '<div class="row">') +
    '<code>' + name + '</code><span>' + text + (hint ? '<small>' + hint + '</small>' : '') + '</span>' +
    (url ? '</a>' : '</div>');
  const rows = (content, left = 'Command', right = 'What it does') =>
    '<div class="rows"><div class="row key"><span>' + left + '</span><span>' + right + '</span></div>' + content + '</div>';
  const heading = (id, text, count = '') =>
    '<h2 data-topic="' + id + '">' + text + (count ? '<span>' + count + '</span>' : '') + '</h2>';
  const jump = (href, icon, title, text) =>
    '<a class="jump" href="' + href + '"><div class="jump-title"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#' + icon + '"/></svg><span>→</span></div><b>' + title + '</b><p>' + text + '</p></a>';
  const code = (lines) => '<pre class="code-block">' + lines.join('\n') + '</pre>';
  const tag = (text) => '<span class="tag">' + text + '</span>';

  const DOCS = {
    introduction: {
      label: 'Introduction',
      group: 'Get started',
      eyebrow: 'Get started',
      title: 'Lantas ML Debugger',
      html: `
        <p>Lantas ML Debugger finds out why a training run is failing, then helps you prove the fix. It runs on your computer, needs no account and has no required dependencies.</p>
        <div class="jump-grid">
          ${jump('#docs/quickstart', 'i-grid', 'Quick start', 'Start the workspace and run your first demo in two commands.')}
          ${jump('#docs/lint', 'i-layers', 'Lint rules', '25 static checks for training bugs in PyTorch and Keras code.')}
          ${jump('#docs/diagnosis', 'i-window', 'Diagnosis engine', 'How a run is scored, ranked and verified.')}
          ${jump('#docs/python-api', 'i-zap', 'Python API', 'Track values, hook models and check shapes from your script.')}
        </div>
        ${heading('how', 'How it works')}
        <p>Lantas ML follows four steps: <strong>track</strong>, <strong>diagnose</strong>, <strong>verify</strong> and <strong>patch</strong>. It reads the run while it trains and writes every value to a local folder. After the run, the diagnosis engine scores the run and ranks the likely causes with evidence. When you change the code, Verify runs the script again and compares the two runs.</p>
        ${heading('quick', 'Quick reference')}
        ${rows(
          row('lantas-ml app', 'Start the local workspace in your browser.', '#docs/cli') +
          row('lantas-ml run train.py', 'Run a training script under Lantas, live.', '#docs/cli') +
          row('lantas-ml demo diverging --run', 'Copy and run the diverging demo.', '#docs/demos') +
          row('lantas-ml lint src/', 'Check files for training bugs without running them.', '#docs/lint') +
          row('lantas-ml explain', 'Show the root cause and next steps for the latest run.', '#docs/cli') +
          row('lantas-ml verify', 'Re-run the script and compare before and after.', '#docs/cli')
        )}
        ${heading('next', 'Where to go next')}
        <p>New here? Read the <a class="inline-link" href="#docs/quickstart">quick start</a>. Want to see the engine work? Open the <a class="inline-link" href="#docs/workspace">workspace guide</a> or run the <a class="inline-link" href="#docs/demos">demos</a>.</p>`
    },
    quickstart: {
      label: 'Quick start',
      group: 'Get started',
      eyebrow: 'Get started',
      title: 'Quick start',
      html: `
        <p>Lantas ML needs Python 3.9 or newer. It has no required packages: it uses NumPy, PyTorch, TensorFlow, Keras, JAX or CuPy when they are already installed.</p>
        ${heading('install', 'Install')}
        ${code(['pip install -e .', '# installs the lantas-ml command (version 1.0.0)'])}
        ${heading('app', 'Open the workspace')}
        ${code(['lantas-ml app', '# -> http://127.0.0.1:8765'])}
        <p>The workspace opens at the home page. Select <strong>Open app</strong> to enter the IDE, or go to <code>/app</code> directly. Use <code>--port 9000</code> to change the port, <code>--host 0.0.0.0</code> to share it on your network, and <code>--no-browser</code> to skip opening a browser.</p>
        ${heading('demo', 'Run a demo')}
        ${code(['lantas-ml demo diverging --run', 'lantas-ml fix --apply && lantas-ml verify'])}
        <p>Or pick a demo card in the workspace. A live run streams into the console while it trains.</p>
        ${heading('script', 'Watch your own script')}
        <p>Add one line to the top of your training script, or let <code>lantas-ml run</code> inject it:</p>
        ${code(['import lantas', 'lantas.auto_track()', '', '# ... your training loop ...', 'lantas.track("loss", loss)'])}
        ${code(['lantas-ml run train.py', 'lantas-ml app --run latest'])}
        ${heading('read', 'Read the verdict')}
        <p>Open the run page. <strong>Overview</strong> shows the health score and the most likely cause. <strong>Findings</strong> lists every check with its evidence. <strong>Layers</strong> shows per-layer statistics. <strong>Code &amp; Fixes</strong> holds lint results and diffs. <strong>Output</strong> keeps the raw log, and <strong>Assistant</strong> answers questions about the run.</p>`
    },
    demos: {
      label: 'Demos',
      group: 'Get started',
      eyebrow: 'Get started',
      title: 'Demos',
      html: `
        <p>Three small training scripts ship with Lantas ML. They use plain NumPy, so you can run them before you install a framework. Each demo shows one kind of problem.</p>
        ${heading('list', 'The three demos')}
        ${rows(
          row('healthy', 'A clean run. Loss falls, validation follows, and the diagnosis stays green.', '', 'No findings expected.') +
          row('diverging', 'The learning rate is too high. Loss and gradient norms grow until the run breaks.', '', 'Suspicious learning rate, non-finite values.') +
          row('silent_bug', 'The run finishes, but it learns nothing. Labels are zeroed before scoring and validation copies training loss.', '', 'Target leak, stale validation, flat metrics.'),
          'Demo', 'What it shows'
        )}
        ${heading('run', 'Run a demo')}
        ${code(['lantas-ml demo', 'lantas-ml demo silent_bug --run'])}
        <p>Without <code>--run</code>, the demo file is copied to the current folder so you can edit it and run <code>lantas-ml run demo_silent_bug.py</code> yourself. With <code>--run</code>, Lantas ML copies, starts and tracks the run in one step.</p>
        ${heading('where', 'Where the files live')}
        <p>The demo sources are in <code>lantas/demos/</code>. In the workspace, the <strong>Demos</strong> group in the explorer starts a fresh live run when you select one.</p>`
    },
    cli: {
      label: 'CLI',
      group: 'Reference',
      eyebrow: 'Reference',
      title: 'Command line',
      html: `
        <p>The <code>lantas-ml</code> command runs, watches, checks and explains training runs. A run is any ID, ID prefix, run folder, or <code>latest</code> (the default). Set <code>LANTAS_HOME</code> to move the local folder <code>~/.lantas/ml</code>, which holds runs, config and backups.</p>
        ${heading('app', 'Workspace')}
        ${rows(
          row('lantas-ml', 'Open the app in your browser. Same as lantas-ml app.') +
          row('lantas-ml app [--port N] [--host ADDR] [--no-browser] [--run ID]', 'Start the local app server. With --run, the browser opens on that run page.', '#docs/workspace') +
          row('lantas-ml demo [healthy|diverging|silent_bug] [--run]', 'Copy a demo script, and optionally run it under Lantas.', '#docs/demos')
        )}
        ${heading('run', 'Run and watch')}
        ${rows(
          row('lantas-ml run script.py [args...]', 'Run a training script under Lantas, live. Flags: --cwd DIR, --quiet, --no-live, --headless, --rounds N.') +
          row('lantas-ml autofix [--rounds N] [--dry-run] script.py', 'Run, apply safe fixes and re-run, up to N rounds.') +
          row('lantas-ml watch [run]', 'Attach to a run: live tail while it trains, report when it is done.') +
          row('lantas-ml pause | resume | stop [run]', 'Pause, resume or stop the sampling of a live run.') +
          row('lantas-ml sessions [--json] [--limit N]', 'List the runs on this machine.') +
          row('lantas-ml headless [stop [id|script]]', 'List or stop background autofix supervisors.')
        )}
        ${heading('diagnose', 'Diagnose and report')}
        ${rows(
          row('lantas-ml analyze [run] [--json] [--markdown]', 'Full analysis of a run. Defaults to the latest run.') +
          row('lantas-ml explain [run] [--ai]', 'Root cause and next steps. Runs offline, or with AI when configured.') +
          row('lantas-ml ask [run] "question"', 'Ask a question about a run.') +
          row('lantas-ml report [run] [--markdown] [--pdf] [--out FILE]', 'Write a report as text, Markdown, JSON or PDF.') +
          row('lantas-ml verify [run] [--timeout S] [--attach] [--json]', 'Re-run the script and compare the runs before and after.') +
          row('lantas-ml fix [run] [--apply] [--revert ID|all] [--id ID]', 'Show or apply proposed fixes. Backups are kept for revert.')
        )}
        ${heading('lint', 'Lint and code review')}
        ${rows(
          row('lantas-ml lint [paths...] [--fix] [--json] [--include-tests]', 'Static checks for training bugs (mllint).', '#docs/lint') +
          row('lantas-ml code [paths...] [--fix] [--yes]', 'Alias: review code with mllint.') +
          row('lantas-ml code --prompt "..." files [--apply]', 'Propose an AI edit, show the diff and apply it when you say yes.')
        )}
        ${heading('config', 'Settings')}
        ${rows(
          row('lantas-ml config show', 'Show settings: sensitivity, interval, AI key, model and base URL.') +
          row('lantas-ml config set key value', 'Change one setting, for example lantas-ml config set ai.model gpt-4o-mini.') +
          row('lantas-ml config path', 'Print the path of the config file.')
        )}
        <p>AI features are optional. They stay off until you set an API key. Lantas ML has no cloud service and sends nothing by itself.</p>`
    },
    lint: {
      label: 'Lint rules',
      group: 'Reference',
      eyebrow: 'Reference',
      title: 'Lint rules',
      html: `
        <p>The linter reads your Python files and reports training bugs before you run them. It never changes a file during a scan. Rules marked <span class="tag">fix</span> come with a safe automatic fix.</p>
        ${heading('losses', 'Losses and outputs', '5 rules')}
        ${rows(
          row('softmax_before_ce', 'Softmax is applied before CrossEntropyLoss, which applies log-softmax again.', '', 'Fix: remove the extra softmax. ' + tag('fix')) +
          row('log_softmax_before_ce', 'Log-softmax is applied before CrossEntropyLoss. The gradients get too small.', '', 'Fix: pass logits directly. ' + tag('fix')) +
          row('softmax_before_nll', 'Softmax is used with NLLLoss, which expects log-probabilities.', '', 'Fix: use log_softmax. ' + tag('fix')) +
          row('sigmoid_before_bce', 'Sigmoid is applied before BCEWithLogitsLoss, which already applies it.', '', 'Fix: pass logits to BCEWithLogitsLoss. ' + tag('fix')) +
          row('sigmoid_with_bce_logits', 'Sigmoid is used together with BCEWithLogitsLoss. The loss becomes weaker.', '', 'Fix: remove the sigmoid. ' + tag('fix')),
          'Rule', 'What it means'
        )}
        ${heading('backprop', 'Backprop and optimizer', '9 rules')}
        ${rows(
          row('backward_without_step', 'loss.backward() runs, but optimizer.step() is never called. The model does not learn.', '', 'Tag: warning') +
          row('step_without_backward', 'optimizer.step() runs without loss.backward() or gradients. The step does nothing.', '') +
          row('no_zero_grad', 'Gradients are not cleared between steps, so they pile up.') +
          row('zero_grad_after_step', 'optimizer.zero_grad() runs after optimizer.step(). The first step uses stale gradients.', '') +
          row('zero_grad_after_backward', 'Gradients are cleared after backward and before step. The update is lost.') +
          row('scheduler_before_step', 'scheduler.step() runs before optimizer.step(). The schedule is off by one step.', '', 'Fix: move it after step. ' + tag('fix')) +
          row('clip_after_step', 'clip_grad_norm_ runs after optimizer.step(). The clip has no effect.', '') +
          row('optimizer_in_loop', 'The optimizer is created inside the training loop. Each step starts again from zero.') +
          row('retain_graph_true', 'backward(retain_graph=True) is left on. Memory grows without a need.')
        )}
        ${heading('modes', 'Train mode, eval mode and metrics', '5 rules')}
        ${rows(
          row('val_without_eval', 'Validation runs while the model is still in training mode. Dropout and batch norm act on validation.', '', 'Fix: add model.eval() before validation. ' + tag('fix')) +
          row('eval_without_no_grad', 'Validation runs in eval mode without torch.no_grad(). It builds a graph it does not use.', '') +
          row('eval_without_train', 'model.eval() is called, but model.train() is never called again. Training stays frozen.') +
          row('stale_validation', 'The validation loop does not run, so the logged validation metric stays at its old value.') +
          row('argmax_batch_dim', 'argmax uses the batch column instead of the class column. Accuracy is wrong.')
        )}
        ${heading('data', 'Data, loops and learning rate', '3 rules')}
        ${rows(
          row('loss_append_without_item', 'A loss tensor is appended without .item(). Every append keeps the graph in memory.') +
          row('suspicious_lr', 'The learning rate is far from the usual range for the optimizer. Divergence is likely.', '', 'Fix: set a safer value. ' + tag('fix')) +
          row('unshuffled_dataloader', 'The training loader does not shuffle. The order of the data can slow learning.', '', 'Fix: add shuffle=True. ' + tag('fix'))
        )}
        ${heading('keras', 'Keras', '2 rules')}
        ${rows(
          row('keras_compile_no_metrics', 'model.compile() sets no metrics, so training shows loss only.') +
          row('keras_no_validation', 'fit() passes no validation data, so overfitting stays unseen.')
        )}
        ${heading('memory', 'Memory', '1 rule')}
        ${rows(row('scaler_leak', 'A fitted scaler or statistics object is created inside the loop. Each step sees different scaling.'))}
        ${heading('auto-fixes', 'Safe auto-fixes', '9 rules')}
        <p>Press <strong>Apply</strong> on a fix card in the workspace, or run <code>lantas-ml lint path/ --fix</code>. Each fix keeps a backup. You can revert one fix or all of them from the same page, and the diff is shown before you apply it.</p>
        ${rows(
          row('softmax_before_ce, softmax_before_nll', 'Remove the softmax (or use log_softmax) so the loss gets raw logits.') +
          row('log_softmax_before_ce', 'Pass the logits directly to CrossEntropyLoss.') +
          row('sigmoid_before_bce, sigmoid_with_bce_logits', 'Remove the extra sigmoid.') +
          row('scheduler_before_step', 'Move scheduler.step() below optimizer.step().') +
          row('suspicious_lr', 'Replace the learning rate with a safe default, for example LR = 0.001.') +
          row('unshuffled_dataloader', 'Add shuffle=True to DataLoader.') +
          row('val_without_eval', 'Add model.eval() before the validation loop.'),
          'Fix', 'Change'
        )}`
    },
    'python-api': {
      label: 'Python API',
      group: 'Reference',
      eyebrow: 'Reference',
      title: 'Python API',
      html: `
        <p>Import Lantas in your script with <code>import lantas</code>. All public names are in the top-level package.</p>
        ${heading('tracking', 'Tracking')}
        ${rows(
          row('lantas.auto_track(**options)', 'Start tracking for this process. Call it at the top of a training script, or let lantas-ml run inject it.', '', 'Options: interval, depth, layer_hooks, script_path, session_id.') +
          row('lantas.track(name, value, step=None)', 'Record one named value: lantas.track("grad_norm", gnorm).', '', 'Works anywhere after auto_track().') +
          row('lantas.watch_model(model, monitor=None, every=25)', 'Hook a PyTorch model and record activation and gradient statistics for each leaf layer.', '', 'Returns the number of hooked layers. Returns 0 for other frameworks.') +
          row('lantas.shutdown(extra=None)', 'Stop Lantas in this process and flush the run. A later auto_track() starts a new session.'),
          'Function', 'What it does'
        )}
        ${heading('shapes', 'Shapes')}
        ${rows(
          row('lantas.check_shape(value, expected=None, name=None)', 'Describe a value\'s shape and check it against a spec such as "(B, 784)".', '', 'Use raise_on_mismatch=True to raise a ShapeMismatch error.') +
          row('lantas.check_shapes({"x": (x, "(B, 784)"), "y": (y, "(B,)")})', 'Check several values. Named sizes such as B must agree across all of them.'),
          'Function', 'What it does'
        )}
        ${heading('objects', 'Objects and settings')}
        ${rows(
          row('lantas.Monitor', 'The object that collects values in the training process and appends them to the run stream.') +
          row('lantas.SessionAnalysis', 'Reads one run folder and gives the metrics, findings, diagnosis and report data.') +
          row('lantas.disable_cloud()', 'Safety switch for scripts that want to be explicit: sets LANTAS_OFFLINE=1. Lantas has no cloud service, so nothing is ever uploaded.') +
          row('lantas.__version__', 'The installed version, currently 1.0.0.')
        )}
        ${heading('example', 'Example')}
        ${code(['import lantas', '', 'lantas.auto_track()', 'model = build_model()', 'lantas.watch_model(model)', '', 'for step, (x, y) in enumerate(loader):', '    loss = criterion(model(x), y)', '    opt.zero_grad(); loss.backward(); opt.step()', '    lantas.track("loss", loss.item(), step=step)', '', 'lantas.check_shapes({"x": (x, "(B, 784)"), "y": (y, "(B,)")})'])}`
    },
    diagnosis: {
      label: 'Health and diagnosis',
      group: 'Reference',
      eyebrow: 'Reference',
      title: 'Health and diagnosis',
      html: `
        <p>Every finished run gets a health score from 0 to 100 and a grade. The diagnosis engine reads the collected stream, runs more than 60 runtime checks, and ranks the likely causes.</p>
        ${heading('score', 'Health score and grades')}
        ${rows(
          row('Healthy', '84 to 100. The run trains as expected. No strong problem signs.', '', 'Green ring.') +
          row('Watch', '68 to 83. Something is off, for example slow progress or a noisy metric.', '', 'Amber ring.') +
          row('At risk', '48 to 67. A clear problem is present and will likely get worse.', '', 'Orange ring.') +
          row('Failing', '0 to 47. The run diverged, crashed, or learns nothing.', '', 'Red ring.'),
          'Grade', 'Range and meaning'
        )}
        ${heading('areas', 'Five areas')}
        ${rows(
          row('Optimization', 'Does the loss go down? Are the steps useful? A flat or rising loss pulls this score down.') +
          row('Stability', 'Are the loss, gradients and weights finite and bounded? Exploding norms and NaN values are caught here.') +
          row('Generalization', 'Does validation follow training? A gap between the two points to overfitting or a leak.') +
          row('Data', 'Are inputs, targets and batches sane? Zeroed labels, constant inputs and single-class batches show here.') +
          row('Model', 'Do layers learn? Dead activations, zero gradients and unused parameters are counted here.'),
          'Area', 'What it looks at'
        )}
        ${heading('causes', 'Likely causes and evidence')}
        <p>The engine ranks causes by how much they explain the run. Each cause has a severity (critical, warning or info), a confidence, the evidence that supports it, and the next step to try. It does not guess from one number: it compares the loss curve, gradient norms, per-layer statistics, validation metrics and the training script.</p>
        ${heading('verify', 'Verify a fix')}
        <p>Verification runs the script again, tracks it as a new run, and compares both runs. The verdict reads <strong>Recovered</strong>, <strong>Clear</strong>, <strong>Improved</strong>, <strong>Regressed</strong> or <strong>Unchanged</strong>, with the checks that were fixed and the checks that remain. Run it from the run page with <strong>Verify</strong>, or with <code>lantas-ml verify</code>.</p>
        ${heading('benchmark', 'Benchmark')}
        <p>On the test set, Lantas ML caught <strong>42 of 42</strong> injected faults and left <strong>16 of 16</strong> healthy runs clean.</p>`
    },
    workspace: {
      label: 'App workspace',
      group: 'Reference',
      eyebrow: 'Reference',
      title: 'App workspace',
      html: `
        <p>The workspace at <code>/app</code> is a local IDE for your training runs. It reads the same run folders as the command line tools.</p>
        ${heading('layout', 'Layout')}
        ${rows(
          row('Top bar', 'Search or run command (⌘K), the Lantas mark to show or hide the explorer, the play button for a new run, and the arrow for the demo menu.') +
          row('Explorer', 'Your runs as files, the three demos, and the workspace folder. Select a run to open it.') +
          row('Document tabs', 'Every open page stays in the tab bar. Close a tab with its X, or reopen it from the history button.') +
          row('Console panel', 'Console logs, Problems, Tensors and Terminal. Filter by text and by level: logs, errors, warnings, info.') +
          row('Footer', 'The app name, the local workspace label, a link to this home page and the version.'),
          'Part', 'What it does'
        )}
        ${heading('tabs', 'Run tabs')}
        ${rows(
          row('Overview', 'Verdict, health ring, area scores, the ranked plan, charts of loss, learning rate, gradient norms and layer stats, plus run details.') +
          row('Findings', 'Every finding with severity, evidence, why it matters and what to do next. Filter by severity or hide cleared findings.') +
          row('Layers', 'Per-layer activation and gradient statistics for the run.') +
          row('Code & Fixes', 'Lint findings for the run script and the fixes that apply to it, with diffs and revert.') +
          row('Output', 'The raw output log of the run.') +
          row('Assistant', 'Ask questions about the run. Answers work offline, or with your own AI key when configured.'),
          'Tab', 'Content'
        )}
        ${heading('actions', 'Run actions')}
        <p>Use <strong>Pause</strong> to pause a live run, <strong>Resume</strong> to continue, and <strong>Stop</strong> to end it. <strong>Verify</strong> re-runs the script and compares the result. Live runs stream into the console while they train, and the page updates as new values arrive.</p>
        ${heading('pages', 'Other pages')}
        ${rows(
          row('Lint', 'Check a file or folder. Apply safe fixes, review the diff, and revert when needed.') +
          row('Assistant', 'Chat about the latest run, with suggested questions.') +
          row('Settings', 'Sampling interval, sensitivity, layer hooks, AI settings and data folder.')
        )}`
    }
  };
  const DOC_ORDER = ['introduction', 'quickstart', 'demos', 'cli', 'lint', 'python-api', 'diagnosis', 'workspace'];

  // ------------------------------------------------------------------ docs reader
  let docsOpen = false;
  let currentPage = 'introduction';
  let manual = null;
  let sectionsEl = null;
  let articleEl = null;
  let outlineEl = null;
  let searchEl = null;

  function docNavItem(id, label, count = '') {
    return '<a href="#docs/' + id + '" data-doc-nav="' + id + '">' + label + (count ? '<span>' + count + '</span>' : '') + '</a>';
  }

  function renderSections() {
    let html = '<b>Get started</b>' + docNavItem('introduction', 'Introduction') + docNavItem('quickstart', 'Quick start') + docNavItem('demos', 'Demos');
    html += '<b>Reference</b>' + docNavItem('cli', 'CLI') + docNavItem('lint', 'Lint rules', '25') + docNavItem('python-api', 'Python API') + docNavItem('diagnosis', 'Health and diagnosis') + docNavItem('workspace', 'App workspace');
    sectionsEl.innerHTML = html;
  }

  function markSectionsNav(page) {
    $$('a[data-doc-nav]', sectionsEl).forEach((a) => {
      if (a.getAttribute('data-doc-nav') === page) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  function buildOutline() {
    const heads = $$('h2[data-topic]', articleEl);
    if (!heads.length) {
      outlineEl.innerHTML = '';
      outlineEl.hidden = true;
      return;
    }
    outlineEl.hidden = false;
    outlineEl.innerHTML = '<b>On this page</b>' + heads.map((h) =>
      '<a data-topic="' + h.getAttribute('data-topic') + '" href="#docs/' + currentPage + '/' + h.getAttribute('data-topic') + '">' + h.firstChild.textContent + '</a>'
    ).join('');
  }

  function outlineSpy() {
    if (!docsOpen || !manual || outlineEl.hidden) return;
    const links = $$('a[data-topic]', outlineEl);
    if (!links.length) return;
    const heads = $$('h2[data-topic]', articleEl);
    const mTop = manual.getBoundingClientRect().top;
    let at = heads[0];
    for (const h of heads) {
      if (h.getBoundingClientRect().top - mTop <= 170) at = h;
    }
    const topic = at.getAttribute('data-topic');
    links.forEach((a) => {
      if (a.getAttribute('data-topic') === topic) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }

  function scrollToTopic(topic, smooth) {
    if (!topic) {
      manual.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    const h = articleEl.querySelector('h2[data-topic="' + topic + '"]');
    if (!h) {
      manual.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    const top = h.getBoundingClientRect().top - manual.getBoundingClientRect().top + manual.scrollTop - (parseFloat(getComputedStyle(manual).getPropertyValue('--bar')) || 74) - 16;
    manual.scrollTo({ top: Math.max(0, top), behavior: smooth && !calm.matches ? 'smooth' : 'auto' });
    outlineSpy();
  }

  function renderDocPage(page) {
    const doc = DOCS[page] || DOCS.introduction;
    currentPage = DOCS[page] ? page : 'introduction';
    articleEl.innerHTML = '<p class="eyebrow">' + doc.eyebrow + '</p><h1>' + doc.title + '</h1>' + doc.html;
    markSectionsNav(currentPage);
    buildOutline();
    outlineSpy();
    if (searchEl) searchEl.value = '';
  }

  function renderNext(page) {
    const old = $('.doc-next', articleEl);
    if (old) old.remove();
    const i = DOC_ORDER.indexOf(page);
    const next = DOC_ORDER[(i + 1) % DOC_ORDER.length];
    if (next === page) return;
    const a = document.createElement('a');
    a.className = 'doc-next';
    a.href = '#docs/' + next;
    a.innerHTML = '<b>Next</b><span>' + DOCS[next].label + ' →</span>';
    articleEl.appendChild(a);
  }

  const plainCache = {};
  function plainText(html) {
    const d = document.createElement('div');
    d.innerHTML = html;
    return d.textContent.replace(/\s+/g, ' ').trim();
  }
  function buildIndex() {
    DOC_ORDER.forEach((id) => {
      const d = DOCS[id];
      const wrapEl = document.createElement('div');
      wrapEl.innerHTML = d.html;
      const parts = [];
      let cur = { topic: '', heading: d.title, text: plainText(d.title) };
      wrapEl.childNodes.forEach((node) => {
        if (node.nodeType === 1 && node.tagName === 'H2') {
          if (cur.text.trim()) parts.push(cur);
          cur = { topic: node.getAttribute('data-topic') || '', heading: node.firstChild.textContent, text: node.textContent };
        } else {
          cur.text += ' ' + (node.textContent || '');
        }
      });
      if (cur.text.trim()) parts.push(cur);
      plainCache[id] = parts.map((p) => ({ topic: p.topic, heading: p.heading, text: p.text.replace(/\s+/g, ' ').trim(), lower: p.text.toLowerCase() }));
    });
  }

  function snippet(text, q) {
    const lower = text.toLowerCase();
    const at = lower.indexOf(q);
    if (at < 0) return text.slice(0, 150) + (text.length > 150 ? '…' : '');
    const start = Math.max(0, at - 50);
    const end = Math.min(text.length, at + q.length + 110);
    const piece = (start > 0 ? '… ' : '') + text.slice(start, end).trim() + (end < text.length ? ' …' : '');
    const safe = piece.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return safe;
  }

  function runSearch(rawQuery) {
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      renderDocPage(currentPage);
      renderNext(currentPage);
      scrollToTopic('', false);
      return;
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const hits = [];
    DOC_ORDER.forEach((id) => {
      (plainCache[id] || []).forEach((part) => {
        const hay = part.heading.toLowerCase() + ' ' + part.lower;
        let score = 0;
        let all = true;
        tokens.forEach((tk) => {
          if (hay.indexOf(tk) >= 0) score += part.heading.toLowerCase().indexOf(tk) >= 0 ? 3 : 1;
          else all = false;
        });
        if (all && score > 0) {
          hits.push({ id, page: DOCS[id], part, score });
        }
      });
    });
    hits.sort((a, b) => b.score - a.score);
    outlineEl.hidden = true;
    if (!hits.length) {
      articleEl.innerHTML = '<p class="eyebrow">Search</p><h1>No matches</h1><p class="no-hits">Nothing matches “' + rawQuery.replace(/</g, '&lt;') + '”. Try a shorter name or a word like “lint” or “demo”.</p>';
      return;
    }
    const max = hits.slice(0, 14);
    articleEl.innerHTML = '<p class="eyebrow">Search</p><h1>' + hits.length + ' result' + (hits.length === 1 ? '' : 's') + '</h1><div class="search-results">' +
      max.map((h) => {
        const href = '#docs/' + h.id + (h.part.topic ? '/' + h.part.topic : '');
        return '<a class="jump" href="' + href + '"><div class="jump-title"><span>' + h.page.label + ' · ' + h.part.heading + '</span><span>→</span></div><p>' + snippet(h.part.text, tokens[0]) + '</p></a>';
      }).join('') + '</div>';
  }

  function parseDocHash(hash) {
    if (!hash || !hash.startsWith('#docs')) return null;
    const rest = hash.slice(5).replace(/^\//, '');
    const bits = rest ? rest.split('/') : [];
    const page = bits[0] && DOCS[bits[0]] ? bits[0] : (bits[0] ? 'introduction' : currentPage || 'introduction');
    const topic = bits[1] || '';
    return { page, topic };
  }

  function openDocs(page, topic, smooth) {
    if (!manual) return;
    if (!docsOpen) {
      docsOpen = true;
      manual.hidden = false;
      document.documentElement.classList.add('in-docs');
      document.body.style.overflow = 'hidden';
    }
    const targetPage = page || currentPage || 'introduction';
    if (targetPage !== currentPage) {
      renderDocPage(targetPage);
      renderNext(currentPage);
    }
    markSectionsNav(currentPage);
    if (sectionsEl) sectionsEl.classList.remove('open');
    requestAnimationFrame(() => {
      if (searchEl && searchEl.value.trim()) runSearch(searchEl.value);
      scrollToTopic(topic || '', smooth);
    });
  }

  function closeDocs() {
    if (!manual || !docsOpen) return;
    docsOpen = false;
    manual.hidden = true;
    document.documentElement.classList.remove('in-docs');
    document.body.style.overflow = '';
    if (sectionsEl) sectionsEl.classList.remove('open');
    if (searchEl) searchEl.value = '';
  }

  function initDocs() {
    manual = $('#manual');
    if (!manual) return;
    sectionsEl = $('#sections');
    articleEl = $('#reference');
    outlineEl = $('#outline');
    searchEl = $('#find-docs');
    renderSections();
    buildIndex();
    renderDocPage('introduction');
    renderNext('introduction');

    manual.addEventListener('scroll', () => { outlineSpy(); }, { passive: true });

    // links inside the docs (next, jumps, rows, outline, sections)
    manual.addEventListener('click', (ev) => {
      const a = ev.target.closest && ev.target.closest('a[href^="#docs"]');
      if (!a) return;
      const parsed = parseDocHash(a.getAttribute('href'));
      if (!parsed) return;
      ev.preventDefault();
      const smooth = !parsed.topic ? false : true;
      if (searchEl) searchEl.value = '';
      if (parsed.page !== currentPage) {
        renderDocPage(parsed.page);
        renderNext(currentPage);
      } else {
        // restore a page that was replaced by search results
        if (!articleEl.querySelector('h1') || !articleEl.querySelector('h1').textContent || articleEl.querySelector('.no-hits') || articleEl.querySelector('.search-results')) {
          renderDocPage(parsed.page);
          renderNext(currentPage);
        }
      }
      try { history.pushState(null, '', '#docs/' + parsed.page + (parsed.topic ? '/' + parsed.topic : '')); } catch (_) { /* ignore */ }
      markSectionsNav(currentPage);
      sectionsEl.classList.remove('open');
      requestAnimationFrame(() => scrollToTopic(parsed.topic, smooth));
    });

    searchEl.addEventListener('input', () => { runSearch(searchEl.value); });
    searchEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        searchEl.value = '';
        runSearch('');
        searchEl.blur();
      } else if (ev.key === 'Enter') {
        const first = articleEl.querySelector('.search-results .jump');
        if (first) first.click();
      }
    });

    const openBtn = $('#open-sections');
    if (openBtn) openBtn.addEventListener('click', () => { sectionsEl.classList.toggle('open'); });

    // the "Website" link is handled by bindAnchors (closes docs, jumps to overview)
  }

  function handleHash(smooth) {
    const hash = location.hash || '';
    if (hash.startsWith('#docs')) {
      const parsed = parseDocHash(hash);
      openDocs(parsed.page, parsed.topic, smooth);
      return;
    }
    if (docsOpen) closeDocs();
    const id = hash && hash !== '#' ? hash.slice(1) : '';
    if (!id) return;
    const el = document.getElementById(id);
    if (!el || el.classList.contains('waypoints')) {
      if (el) jumpTo(id, false);
      return;
    }
    if (el.classList.contains('story') || el.id === 'about' || el.id === 'faq') {
      jumpTo(id, false);
    }
  }

  // ------------------------------------------------------------------ boot
  function init() {
    cacheEls();
    buildStars();
    bindAnchors();
    initHardware();
    initFaq();
    initDocs();

    window.addEventListener('scroll', onScroll, { passive: true });

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        measured = false;
        measure();
        const y = window.scrollY;
        if (y < distance * 6 + 4) target = sceneFromY(y);
        current = target;
        draw(current);
      }, 120);
    });
    narrow.addEventListener && narrow.addEventListener('change', () => {
      measured = false;
      measure();
      current = null;
      target = sceneFromY(window.scrollY);
      kick();
    });

    window.addEventListener('hashchange', () => handleHash(false));

    document.addEventListener('keydown', (ev) => {
      const mod = ev.metaKey || ev.ctrlKey;
      const editable = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target && ev.target.tagName) || '');
      if (mod && (ev.key === 'k' || ev.key === 'K') && docsOpen) {
        ev.preventDefault();
        if (searchEl) { searchEl.focus(); searchEl.select(); }
        return;
      }
      if (ev.key === 'Escape' && docsOpen) {
        if (sectionsEl && sectionsEl.classList.contains('open')) { sectionsEl.classList.remove('open'); return; }
        if (searchEl && document.activeElement === searchEl && searchEl.value) {
          searchEl.value = '';
          runSearch('');
          return;
        }
        if (searchEl) searchEl.value = '';
        history.back();
      }
      if (!docsOpen && ev.key === '/' && !editable) {
        ev.preventDefault();
        location.hash = '#docs';
      }
    });

    // initial frame
    measured = false;
    measure();
    const startY = window.scrollY;
    current = sceneFromY(startY);
    target = current;
    if (comfortable(startY)) target = Math.round(current);
    draw(current);
    if (location.hash && location.hash.startsWith('#docs')) handleHash(false);
    // fonts can change offsets slightly
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        measured = false;
        measure();
        current = sceneFromY(window.scrollY);
        target = current;
        draw(current);
      }).catch(() => {});
    }
    window.addEventListener('load', () => {
      measured = false;
      measure();
      if (!docsOpen) draw(current === null ? target : current);
    });
  }

  function comfortable(y) {
    return y < distance * 6 + 2 && Math.abs(sceneFromY(y) - Math.round(sceneFromY(y))) < 0.5;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
