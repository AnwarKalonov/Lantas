import { AVATARS, buildAvatar, eyePath, mouthPath, mergedPath } from "./avatars.js";
import { EXPRESSIONS, GROUPS, byName } from "./expressions.js";
import { clamp, lerp } from "./pixel.js";

const svg = document.getElementById("mascot");
const nameEl = document.getElementById("exprName");
const blurbEl = document.getElementById("exprBlurb");
const groupsEl = document.getElementById("groups");
const followEl = document.getElementById("follow");
const tabsEl = document.getElementById("avatarTabs");

let AV = AVATARS.cloud;
let parts = buildAvatar(svg, AV);

let followEnabled = true;
let current = byName.idle;
let startedAt = performance.now();

const cur = { ex: 0, ey: 0, exR: 0, eyR: 0, hx: 0, hy: 0, rot: 0, sx: 1, sy: 1 };
const gaze = { x: 0, y: 0, tx: 0, ty: 0 };
const lastD = { L: "", R: "", mouth: "", merged: "", fill: "", shadowOpacity: "" };

let blinkAt = performance.now() + 2000;
let blinkUntil = 0;

/* --------------------------------------------------------------- helpers */

const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const mix = (a, b, t) => {
  const [r1, g1, b1] = typeof a === "string" ? hexToRgb(a) : a;
  const [r2, g2, b2] = typeof b === "string" ? hexToRgb(b) : b;
  return `rgb(${Math.round(lerp(r1, r2, t))} ${Math.round(lerp(g1, g2, t))} ${Math.round(
    lerp(b1, b2, t),
  )})`;
};

/* -------------------------------------------------------------------- UI */

const buttons = new Map();

for (const group of GROUPS) {
  const wrap = document.createElement("div");
  wrap.className = "group";

  const h = document.createElement("h2");
  h.textContent = group;
  wrap.appendChild(h);

  const grid = document.createElement("div");
  grid.className = "group__grid";

  for (const e of EXPRESSIONS.filter((x) => x.group === group)) {
    const b = document.createElement("button");
    b.className = "expr";
    b.type = "button";
    const short = e.label.replace("Waiting · ", "");
    b.textContent = short.charAt(0).toUpperCase() + short.slice(1);
    b.title = e.blurb;
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => play(e.name));
    grid.appendChild(b);
    buttons.set(e.name, b);
  }

  wrap.appendChild(grid);
  groupsEl.appendChild(wrap);
}

function play(name) {
  const next = byName[name];
  if (!next) return;
  current = next;
  startedAt = performance.now();
  nameEl.textContent = next.label;
  blurbEl.textContent = next.blurb;
  for (const [key, btn] of buttons) {
    btn.setAttribute("aria-pressed", key === name ? "true" : "false");
  }
}

tabsEl.addEventListener("click", (event) => {
  const btn = event.target.closest("button[data-avatar]");
  if (!btn) return;
  switchAvatar(btn.dataset.avatar);
});

function switchAvatar(id) {
  const next = AVATARS[id];
  if (!next || next === AV) return;
  AV = next;
  parts = buildAvatar(svg, AV);
  for (const key of Object.keys(lastD)) lastD[key] = "";
  for (const btn of tabsEl.querySelectorAll("button[data-avatar]")) {
    btn.setAttribute("aria-pressed", btn.dataset.avatar === id ? "true" : "false");
  }
  document.body.dataset.avatar = id;
}

/* -------------------------------------------------------- pointer follow */

function updateGaze(event) {
  const rect = svg.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  gaze.tx = clamp((event.clientX - cx) / Math.max(rect.width * 1.1, 260), -1, 1);
  gaze.ty = clamp((event.clientY - cy) / Math.max(rect.height * 1.1, 260), -1, 1);
}

window.addEventListener("pointermove", updateGaze, { passive: true });
window.addEventListener("pointerleave", () => {
  gaze.tx = 0;
  gaze.ty = 0;
});

followEl.addEventListener("change", () => {
  followEnabled = followEl.checked;
  if (!followEnabled) {
    gaze.tx = 0;
    gaze.ty = 0;
  }
});

/* ------------------------------------------- poke (angry) and pet (happy) */

let pokes = [];
const rub = { lastX: null, dir: 0, flips: 0, last: 0 };

svg.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  const now = performance.now();
  pokes = pokes.filter((t) => now - t < 2200);
  pokes.push(now);
  if (pokes.length >= 4) {
    pokes = [];
    play("angry");
  } else {
    play("poke");
  }
});

window.addEventListener(
  "pointermove",
  (event) => {
    const rect = svg.getBoundingClientRect();
    const inside =
      event.clientX > rect.left &&
      event.clientX < rect.right &&
      event.clientY > rect.top &&
      event.clientY < rect.bottom;

    if (!inside) {
      rub.lastX = null;
      rub.flips = 0;
      return;
    }

    const now = performance.now();
    if (rub.lastX === null) {
      rub.lastX = event.clientX;
      return;
    }
    const dx = event.clientX - rub.lastX;
    if (Math.abs(dx) < 3) return;
    rub.lastX = event.clientX;

    const dir = Math.sign(dx);
    if (dir !== rub.dir) {
      if (now - rub.last < 520) rub.flips += 1;
      rub.last = now;
      rub.dir = dir;
    }
    if (now - rub.last > 700) rub.flips = 0;

    if (rub.flips >= 4 && current.name !== "pet") {
      rub.flips = 0;
      play("pet");
    }
  },
  { passive: true },
);

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") play("idle");
  else if (event.key.toLowerCase() === "r") {
    const pool = EXPRESSIONS.filter((e) => e.name !== "idle");
    play(pool[Math.floor(Math.random() * pool.length)].name);
  } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    const i = EXPRESSIONS.findIndex((e) => e.name === current.name);
    const step = event.key === "ArrowRight" ? 1 : -1;
    play(EXPRESSIONS[(i + step + EXPRESSIONS.length) % EXPRESSIONS.length].name);
  } else if (event.key === "a" || event.key === "A") {
    switchAvatar(AV.id === "cloud" ? "face" : "cloud");
  }
});

/* ------------------------------------------------------------- rendering */

function targetFromPose(pose) {
  const fx = followEnabled ? gaze.x * 2.6 : 0;
  const fy = followEnabled ? gaze.y * 2 : 0;
  const baseEx = pose.ex ?? 0;
  const baseEy = pose.ey ?? 0;
  return {
    ex: baseEx + fx,
    ey: baseEy + fy,
    exR: (pose.exR ?? baseEx) + fx,
    eyR: (pose.eyR ?? baseEy) + fy,
    hx: (pose.hx ?? 0) + (followEnabled ? gaze.x * 6 : 0),
    hy: (pose.hy ?? 0) + (followEnabled ? gaze.y * 4 : 0),
    rot: (pose.rot ?? 0) + (followEnabled ? gaze.x * 1.8 : 0),
    sx: pose.sx ?? 1,
    sy: pose.sy ?? 1,
  };
}

const setAttr = (el, key, attr, value) => {
  if (lastD[key] === value) return;
  lastD[key] = value;
  el.setAttribute(attr, value);
};

function render(now) {
  if (!current.loop && current.dur && now - startedAt > current.dur + 320) play("idle");

  const pose = current.frame(now - startedAt) || {};
  const target = targetFromPose(pose);

  for (const k of Object.keys(cur)) {
    cur[k] = lerp(cur[k], target[k], k === "sx" || k === "sy" ? 0.3 : 0.22);
  }
  gaze.x = lerp(gaze.x, gaze.tx, 0.14);
  gaze.y = lerp(gaze.y, gaze.ty, 0.14);

  if (now > blinkAt) {
    blinkUntil = now + 130;
    blinkAt = now + 2600 + Math.random() * 3000;
  }
  const blinking = now < blinkUntil;

  // Fake 3D: the whole body scales horizontally as it turns, darkens edge-on,
  // and shows its unmarked back instead of the face.
  const spin = pose.spin || 0;
  const cos = Math.cos(spin);
  const back = cos < 0;
  const width = Math.max(0.055, Math.abs(cos));

  const [px, py] = AV.pivot;
  const hx = Math.round(cur.hx);
  const hy = Math.round(cur.hy);
  const sx = cur.sx.toFixed(3);
  const sy = cur.sy.toFixed(3);
  const rot = cur.rot.toFixed(2);
  const sw = (width * cur.sx).toFixed(3);

  setAttr(
    parts.stage,
    "stage",
    "transform",
    `translate(${hx} ${hy}) translate(${px} ${py}) rotate(${rot}) scale(${sw} ${sy}) translate(${-px} ${-py})`,
  );

  const bodyFill = back
    ? mix("#cfcfc9", "#9d9d97", 1 - width)
    : mix("#e9e9e5", "#b4b4ae", (1 - width) * 0.85);
  setAttr(parts.body, "fill", "fill", bodyFill);
  setAttr(parts.shadow, "shadowOpacity", "opacity", (0.85 * (0.25 + 0.75 * width)).toFixed(3));
  // the cast shadow swings to the other side once the body shows its back
  setAttr(
    parts.shadow,
    "shadowTransform",
    "transform",
    `translate(${back ? -AV.shadow[0] : AV.shadow[0]} ${AV.shadow[1]})`,
  );

  const mergeShape = pose.merge || null;
  const eyeLName = pose.eyeL ?? "open";
  const eyeRName = pose.eyeR ?? eyeLName;
  const canBlink =
    !mergeShape &&
    ["open", "wide", "shocked", "half", "squint", "droop"].includes(eyeLName);
  const eyeL = blinking && canBlink ? "closed" : eyeLName;
  const eyeR =
    blinking && canBlink && ["open", "wide", "half", "squint", "droop"].includes(eyeRName)
      ? "closed"
      : eyeRName;

  const featuresOn = !back && width > 0.3;
  setAttr(parts.features, "features", "opacity", featuresOn ? "1" : "0");
  parts.mouth.style.opacity = featuresOn ? "1" : "0";

  if (mergeShape) {
    parts.eyeL.style.opacity = "0";
    parts.eyeR.style.opacity = "0";
    parts.merged.style.opacity = "1";
    setAttr(parts.merged, "merged", "d", mergedPath(AV, mergeShape));
  } else {
    parts.merged.style.opacity = "0";
    parts.eyeL.style.opacity = "1";
    parts.eyeR.style.opacity = "1";

    const ex = Math.round(cur.ex);
    const ey = Math.round(cur.ey);
    const exR = Math.round(cur.exR);
    const eyR = Math.round(cur.eyR);

    parts.eyeL.setAttribute("transform", `translate(${ex} ${ey})`);
    parts.eyeR.setAttribute("transform", `translate(${exR} ${eyR})`);

    setAttr(parts.eyeL.firstElementChild, "L", "d", eyePath(AV, eyeL, "L"));
    setAttr(parts.eyeR.firstElementChild, "R", "d", eyePath(AV, eyeR, "R"));
  }

  setAttr(parts.mouth, "mouth", "d", mouthPath(AV, pose.mouth ?? "neutral"));

  requestAnimationFrame(render);
}

document.body.dataset.avatar = AV.id;
play("idle");
requestAnimationFrame(render);
