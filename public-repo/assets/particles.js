/* ==========================================================================
   A breathing medusa, behind the page.

   One flat sheet of tiny warm particles drifts on its own. A halo follows the
   pointer: the rim of it breathes, pushes the particles outward, and lights
   them in the brand's colours. Ported from the BreathDearMedusae idea, with
   the palette of this site: ink, terracotta and a soft gold on paper; sand,
   brick and ivory on the black.

   It draws into a fixed canvas behind the content. No dependency, no images.
   ========================================================================== */

(function () {
  const canvas = document.querySelector("canvas.medusae");
  if (!canvas) return;

  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  const small = window.matchMedia("(max-width: 760px)");
  let gl = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: "low-power",
    });
  } catch (err) {
    gl = null;
  }
  if (!gl) {
    canvas.remove();
    return;
  }

  const VERT = `#version 300 es
  in vec2 aSeed;
  in float aRandom;

  uniform float uTime;
  uniform vec2  uMouse;
  uniform vec2  uHalf;
  uniform float uDpr;

  out float vRim;

  void main() {
    float t = uTime;
    vec3 pos = vec3(aSeed * uHalf, 0.0);

    // The whole sheet drifts, slowly, like water under a lamp.
    float dx = sin(t * 0.15 + pos.y * 0.5) + sin(t * 0.075 + pos.y * 2.0);
    float dy = cos(t * 0.15 + pos.x * 0.5) + cos(t * 0.075 + pos.x * 2.0);
    pos.xy += vec2(dx, dy) * 0.25;

    // The halo: a soft ring around the pointer that breathes.
    vec2 rel = pos.xy - uMouse;
    float dist = length(rel / vec2(1.3, 1.0));
    float angle = atan(rel.y, rel.x);
    float shape = 0.5 + 0.5 * sin(angle * 3.0 + sin(angle * 5.0 + t * 0.4) * 1.2 + t * 0.25);
    float breath = sin(t * 0.8);
    float radius = 1.9 + breath * 0.35 + shape * 0.55;

    float rim = smoothstep(1.0, 0.0, abs(dist - radius));
    vec2 dir = rel / max(length(rel), 0.0001);
    pos.xy += dir * ((breath * 0.5 + 0.5) * 0.3) * rim;

    // Beyond the ring, a faster ripple.
    float outer = smoothstep(radius + 0.4, radius + 2.2, dist);
    pos.xy += dir * sin(t * 2.6 + pos.x * 0.6 + pos.y * 0.6) * 0.76 * outer;

    // Not every particle sits on the same plane: a small depth keeps it alive.
    pos.z = (aRandom - 0.5) * 1.4 + rim * 0.3 * sin(t);

    gl_Position = vec4(pos.xy / uHalf, 0.0, 1.0);
    gl_PointSize = (1.35 + rim * 2.8) * uDpr * (1.0 - pos.z * 0.06);
    vRim = rim;
  }`;

  const FRAG = `#version 300 es
  // High precision here too: a uniform shared with the vertex stage must
  // declare the same precision there, or the link fails.
  precision highp float;

  in float vRim;
  out vec4 outColor;

  uniform vec3  uBase;
  uniform vec3  uOne;
  uniform vec3  uTwo;
  uniform vec3  uThree;
  uniform float uAlpha;
  uniform float uTime;

  void main() {
    vec2 p = abs(gl_PointCoord - 0.5) * 2.0;
    float d = length(p);
    float a = 1.0 - smoothstep(0.6, 1.0, d);
    if (a < 0.02) discard;

    // Only the ring carries colour. A resting dot stays the base tone.
    float lit = smoothstep(0.12, 1.0, vRim);
    float w1 = 0.5 + 0.5 * sin(vRim * 3.4 + uTime * 0.9);
    float w2 = 0.5 + 0.5 * cos(vRim * 4.2 + uTime * 0.7 + 1.4);
    vec3 col = mix(uBase, uOne, lit * w1);
    col = mix(col, uTwo, lit * w2 * 0.8);
    col = mix(col, uThree, lit * lit * 0.5);

    float al = a * uAlpha * mix(0.4, 1.0, vRim);
    outColor = vec4(col * al, al);
  }`;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) {
    canvas.remove();
    return;
  }

  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    canvas.remove();
    return;
  }
  gl.useProgram(program);

  const loc = {
    seed: gl.getAttribLocation(program, "aSeed"),
    random: gl.getAttribLocation(program, "aRandom"),
    time: gl.getUniformLocation(program, "uTime"),
    mouse: gl.getUniformLocation(program, "uMouse"),
    half: gl.getUniformLocation(program, "uHalf"),
    dpr: gl.getUniformLocation(program, "uDpr"),
    base: gl.getUniformLocation(program, "uBase"),
    one: gl.getUniformLocation(program, "uOne"),
    two: gl.getUniformLocation(program, "uTwo"),
    three: gl.getUniformLocation(program, "uThree"),
    alpha: gl.getUniformLocation(program, "uAlpha"),
  };

  const PALETTES = {
    light: {
      base: [0.33, 0.31, 0.27],
      one: [0.66, 0.27, 0.23],
      two: [0.75, 0.54, 0.24],
      three: [0.49, 0.23, 0.2],
      alpha: 0.8,
    },
    dark: {
      base: [0.58, 0.56, 0.51],
      one: [0.9, 0.73, 0.55],
      two: [0.76, 0.39, 0.34],
      three: [0.95, 0.94, 0.91],
      alpha: 0.72,
    },
  };

  let cols = 0;
  let rows = 0;
  let buffer = null;
  let points = 0;
  let dpr = 1;
  let halfW = 7;
  let halfH = 4;
  let theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  let time = 0;
  let last = 0;
  let raf = 0;
  let running = false;

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  function build() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    gl.viewport(0, 0, canvas.width, canvas.height);

    halfW = 7;
    halfH = (h / w) * 7;

    cols = small.matches ? 56 : 88;
    rows = small.matches ? 34 : 50;
    points = cols * rows;

    const seeds = new Float32Array(points * 2);
    const randoms = new Float32Array(points);
    let i = 0;
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const u = (x / (cols - 1)) * 2 - 1;
        const v = (y / (rows - 1)) * 2 - 1;
        seeds[i * 2] = u + (Math.random() - 0.5) * 0.012;
        seeds[i * 2 + 1] = v + (Math.random() - 0.5) * 0.02;
        randoms[i] = Math.random();
        i += 1;
      }
    }

    if (!buffer) buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc.seed);
    gl.vertexAttribPointer(loc.seed, 2, gl.FLOAT, false, 0, 0);

    const rbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, rbuf);
    gl.bufferData(gl.ARRAY_BUFFER, randoms, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc.random);
    gl.vertexAttribPointer(loc.random, 1, gl.FLOAT, false, 0, 0);

    gl.uniform1f(loc.dpr, dpr);
    gl.uniform2f(loc.half, halfW, halfH);
    setPalette();
  }

  function setPalette() {
    theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const p = PALETTES[theme];
    gl.uniform3fv(loc.base, p.base);
    gl.uniform3fv(loc.one, p.one);
    gl.uniform3fv(loc.two, p.two);
    gl.uniform3fv(loc.three, p.three);
    gl.uniform1f(loc.alpha, p.alpha);
    canvas.style.opacity = theme === "dark" ? "0.9" : "0.85";
  }

  function pointerAt(x, y) {
    mouse.tx = (x / window.innerWidth) * 2 * halfW - halfW;
    mouse.ty = -(y / window.innerHeight) * 2 * halfH + halfH;
  }

  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (!reduce.matches) time += dt;

    const drag = 0.08;
    mouse.x += (mouse.tx - mouse.x) * drag;
    mouse.y += (mouse.ty - mouse.y) * drag;

    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(loc.time, time);
    gl.uniform2f(loc.mouse, mouse.x, mouse.y);
    gl.drawArrays(gl.POINTS, 0, points);
  }

  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  // Pointer: the halo trails the real cursor, never snaps.
  window.addEventListener(
    "pointermove",
    (event) => {
      pointerAt(event.clientX, event.clientY);
    },
    { passive: true }
  );
  window.addEventListener("pointerleave", () => {
    mouse.tx = 0;
    mouse.ty = 0;
  });

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      build();
      if (reduce.matches) {
        mouse.x = mouse.tx;
        mouse.y = mouse.ty;
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(loc.time, time);
        gl.uniform2f(loc.mouse, mouse.x, mouse.y);
        gl.drawArrays(gl.POINTS, 0, points);
      }
    }, 180);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else start();
  });

  if ("MutationObserver" in window) {
    new MutationObserver(setPalette).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }

  build();
  pointerAt(window.innerWidth * 0.62, window.innerHeight * 0.3);
  mouse.x = mouse.tx;
  mouse.y = mouse.ty;

  if (reduce.matches) {
    // One still frame: the same picture, no movement.
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(loc.time, 2.2);
    gl.uniform2f(loc.mouse, mouse.x, mouse.y);
    gl.drawArrays(gl.POINTS, 0, points);
    return;
  }

  start();

  // A small handle for the curious: window.__medusae.mouse is in world units.
  window.__medusae = {
    mouse,
    get time() {
      return time;
    },
    get points() {
      return points;
    },
  };
})();
