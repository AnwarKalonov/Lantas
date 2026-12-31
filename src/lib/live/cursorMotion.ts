/**
 * Agent cursor motion, copied from Cua Driver's `cua-cursor-motion` crate
 * (https://github.com/trycua/cua, MIT, Copyright (c) 2026 Cua AI, Inc.), the
 * cursor that OpenMausBot uses on a local computer.
 *
 * A move is planned once as timed samples (120 Hz), then the overlay only
 * advances a clock. Styles: signature_arc (default), spring_settle, magnetic,
 * comet_swoop, adaptive, classic. Timing defaults to `steady`, a short
 * 140 ms floor with an ease in and out so actions keep up with speech. Effects: speed glow,
 * comet trail, magnet target glow, click ripple and click squish.
 */

export const CURSOR_STYLES = [
  "signature_arc",
  "spring_settle",
  "magnetic",
  "comet_swoop",
  "adaptive",
  "classic",
] as const;
export type CursorStyle = (typeof CURSOR_STYLES)[number];

export const CURSOR_TIMINGS = [
  "native",
  "fitts",
  "fixed",
  "relaxed",
  "steady",
  "calm",
  "deliberate",
] as const;
export type CursorTiming = (typeof CURSOR_TIMINGS)[number];

export interface MotionEffectSwitches {
  trail?: boolean;
  glow?: boolean;
  magnet?: boolean;
  ripple?: boolean;
  squish?: boolean;
}

export interface ResolvedEffects {
  trail: boolean;
  glow: boolean;
  magnet: boolean;
  ripple: boolean;
  squish: boolean;
}

export interface CursorMotionConfig {
  style: CursorStyle;
  timing: CursorTiming;
  effects: MotionEffectSwitches;
  startHandle: number;
  endHandle: number;
  arcSize: number;
  arcFlow: number;
  spring: number;
  glideDurationMs: number;
  turnRadius: number;
  idleHideMs: number;
}

const STORE_KEY = "lantas.cursor.motion.v1";

export const DEFAULT_CURSOR_MOTION: CursorMotionConfig = {
  style: "signature_arc",
  timing: "steady",
  effects: {},
  startHandle: 0.3,
  endHandle: 0.3,
  arcSize: 0.25,
  arcFlow: 0,
  spring: 0.72,
  glideDurationMs: 0,
  turnRadius: 80,
  idleHideMs: 15000,
};

const STYLE_ALIASES: Record<string, CursorStyle> = {
  "dc-signature-arc": "signature_arc",
  "dc-spring-settle": "spring_settle",
  "dc-magnetic": "magnetic",
  "dc-comet-swoop": "comet_swoop",
  "adaptive-auto": "adaptive",
  "dubins-glide": "classic",
  dubins: "classic",
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finite(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function loadConfig(): CursorMotionConfig {
  const base: CursorMotionConfig = { ...DEFAULT_CURSOR_MOTION, effects: {} };
  if (typeof window === "undefined") return base;
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as Partial<CursorMotionConfig> | null;
    if (!parsed || typeof parsed !== "object") return base;
    return mergeConfig(base, parsed);
  } catch {
    return base;
  }
}

function mergeConfig(base: CursorMotionConfig, patch: Partial<CursorMotionConfig>): CursorMotionConfig {
  const next: CursorMotionConfig = { ...base, effects: { ...base.effects } };
  if (patch.style && (CURSOR_STYLES as readonly string[]).includes(patch.style)) next.style = patch.style;
  if (patch.timing && (CURSOR_TIMINGS as readonly string[]).includes(patch.timing)) next.timing = patch.timing;
  if (patch.effects && typeof patch.effects === "object") {
    for (const key of ["trail", "glow", "magnet", "ripple", "squish"] as const) {
      if (!(key in patch.effects)) continue;
      const value = patch.effects[key];
      if (value === true || value === false) next.effects[key] = value;
      // "default" (undefined) drops the override and returns to the style's own choice.
      else delete next.effects[key];
    }
  }
  const numbers: Array<[keyof CursorMotionConfig, number, number]> = [
    ["startHandle", 0, 1],
    ["endHandle", 0, 1],
    ["arcSize", 0, 1],
    ["arcFlow", -1, 1],
    ["spring", 0.3, 1],
    ["glideDurationMs", 0, 5000],
    ["turnRadius", 1, 1000],
    ["idleHideMs", 0, 60000],
  ];
  for (const [key, min, max] of numbers) {
    const value = finite(patch[key]);
    if (value !== null) (next[key] as number) = clamp(value, min, max);
  }
  return next;
}

let current: CursorMotionConfig | null = null;

export function getCursorMotion(): CursorMotionConfig {
  if (!current) current = loadConfig();
  return { ...current, effects: { ...current.effects } };
}

export function setCursorMotion(patch: Partial<CursorMotionConfig>): CursorMotionConfig {
  const next = mergeConfig(getCursorMotion(), patch);
  current = next;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch {
      /* a full store keeps the motion for this run */
    }
  }
  return getCursorMotion();
}

/** Reads the screen tool's `cursor` action arguments. Throws a clear error. */
export function parseCursorMotionArgs(args: Record<string, unknown>): Partial<CursorMotionConfig> {
  const patch: Partial<CursorMotionConfig> = {};
  const styleRaw = args.style ?? args.motion_style ?? args.motionStyle;
  if (styleRaw !== undefined && styleRaw !== null && String(styleRaw).trim()) {
    const key = String(styleRaw).trim().toLowerCase();
    const style = STYLE_ALIASES[key] ?? ((CURSOR_STYLES as readonly string[]).includes(key) ? (key as CursorStyle) : null);
    if (!style) throw new Error(`Unknown cursor style “${styleRaw}”. Use ${CURSOR_STYLES.join(", ")}.`);
    patch.style = style;
  }
  const timingRaw = args.timing ?? args.motion_timing ?? args.motionTiming;
  if (timingRaw !== undefined && timingRaw !== null && String(timingRaw).trim()) {
    const key = String(timingRaw).trim().toLowerCase();
    if (!(CURSOR_TIMINGS as readonly string[]).includes(key)) {
      throw new Error(`Unknown cursor timing “${timingRaw}”. Use ${CURSOR_TIMINGS.join(", ")}.`);
    }
    patch.timing = key as CursorTiming;
  }
  const effectsRaw = args.effects;
  if (effectsRaw && typeof effectsRaw === "object") {
    const effects: MotionEffectSwitches = {};
    const source = effectsRaw as Record<string, unknown>;
    for (const key of ["trail", "glow", "magnet", "ripple", "squish"] as const) {
      const value = source[key];
      if (value === undefined) continue;
      if (value === "default" || value === null) {
        (effects as Record<string, boolean | undefined>)[key] = undefined;
      } else if (value === "on" || value === true) {
        effects[key] = true;
      } else if (value === "off" || value === false) {
        effects[key] = false;
      } else {
        throw new Error(`Effect “${key}” takes "on", "off" or "default".`);
      }
    }
    patch.effects = effects;
  }
  const knobs: Array<[string, keyof CursorMotionConfig]> = [
    ["start_handle", "startHandle"],
    ["end_handle", "endHandle"],
    ["arc_size", "arcSize"],
    ["arc_flow", "arcFlow"],
    ["spring", "spring"],
    ["glide_duration_ms", "glideDurationMs"],
    ["turn_radius", "turnRadius"],
    ["idle_hide_ms", "idleHideMs"],
  ];
  for (const [key, target] of knobs) {
    const value = finite(args[key]);
    if (value !== null) (patch[target] as number) = value;
  }
  return patch;
}

export function describeCursorMotion(config: CursorMotionConfig = getCursorMotion()): string {
  const fx = resolveEffects(config);
  const on = (Object.keys(fx) as Array<keyof ResolvedEffects>).filter((key) => fx[key]);
  return `${config.style} · ${config.timing}${config.glideDurationMs > 0 ? ` (${config.glideDurationMs} ms)` : ""} · effects: ${
    on.length ? on.join(", ") : "none"
  }`;
}

const STYLE_EFFECTS: Record<CursorStyle, ResolvedEffects> = {
  signature_arc: { trail: false, glow: false, magnet: false, ripple: false, squish: false },
  spring_settle: { trail: false, glow: true, magnet: false, ripple: false, squish: true },
  magnetic: { trail: false, glow: false, magnet: true, ripple: true, squish: false },
  comet_swoop: { trail: true, glow: false, magnet: false, ripple: true, squish: false },
  adaptive: { trail: false, glow: false, magnet: false, ripple: false, squish: true },
  classic: { trail: false, glow: false, magnet: false, ripple: false, squish: false },
};

export function resolveEffects(config: CursorMotionConfig): ResolvedEffects {
  const base = STYLE_EFFECTS[config.style] ?? STYLE_EFFECTS.signature_arc;
  const pick = (key: keyof ResolvedEffects) =>
    typeof config.effects[key] === "boolean" ? (config.effects[key] as boolean) : base[key];
  return {
    trail: pick("trail"),
    glow: pick("glow"),
    magnet: pick("magnet"),
    ripple: pick("ripple"),
    squish: pick("squish"),
  };
}

/* ─────────────────────────────── geometry ─────────────────────────────── */

export interface Pt {
  x: number;
  y: number;
}

export const REST_HEADING = Math.PI / 4;
const TIP_ANGLE = -0.75 * Math.PI;
const POINTER_ANCHOR_OFFSET = 16.0;
const DEFAULT_TARGET_PT = 24.0;
const ARRIVAL_TOLERANCE_PT = 1.0;
const REDUCED_MOTION_MS = 120.0;
const DEFAULT_FIXED_MS = 220.0;
export const DT_MS = 1000 / 120;

export function wrapAngle(a: number): number {
  const tau = 2 * Math.PI;
  let r = a % tau;
  if (r > Math.PI) r -= tau;
  if (r < -Math.PI) r += tau;
  return r;
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function unit(a: Pt, b: Pt): Pt {
  const d = dist(a, b) || 1;
  return { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
}

function perp(u: Pt): Pt {
  return { x: -u.y, y: u.x };
}

/* ──────────────────────────────── easing ──────────────────────────────── */

type EaseName = "linear" | "min_jerk" | "smootherstep" | "in_out_cubic" | "in_out_sine" | "out_cubic";

function applyEase(name: EaseName, t: number): number {
  switch (name) {
    case "linear":
      return t;
    case "min_jerk":
      return t * t * t * (10 - 15 * t + 6 * t * t);
    case "smootherstep":
      return t * t * t * (t * (6 * t - 15) + 10);
    case "in_out_cubic":
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case "in_out_sine":
      return 0.5 - 0.5 * Math.cos(Math.PI * t);
    case "out_cubic":
      return 1 - Math.pow(1 - t, 3);
  }
}

function bumpProfile(base: (t: number) => number, over: number, at: number): (t: number) => number {
  const bump = (tau: number): number => {
    const a = Math.max(at * 10, 1.5);
    const b = Math.max((1 - at) * 10, 1.5);
    const peak = Math.pow(a / (a + b), a) * Math.pow(b / (a + b), b);
    return (Math.pow(tau, a) * Math.pow(1 - tau, b)) / peak;
  };
  return (tau) => base(tau) + over * bump(tau);
}

function wobbleProfile(
  base: (t: number) => number,
  amp: number,
  cycles: number,
  decay: number,
  start: number,
): (t: number) => number {
  return (tau) => {
    if (tau <= start) return base(tau);
    const u = (tau - start) / (1 - start);
    const ramp = applyEase("smootherstep", Math.min(1, u / 0.18));
    const wobble =
      (amp * ramp * Math.exp(-decay * u) * Math.sin(2 * Math.PI * cycles * u) * Math.pow(1 - u, 2)) /
      Math.max(Math.exp(-decay * 0.12) * 0.77, 1e-6);
    return base(tau) + wobble;
  };
}

/* ──────────────────────────────── paths ───────────────────────────────── */

interface ArcShape {
  startHandle: number;
  endHandle: number;
  arcSize: number;
  arcFlow: number;
}

class MotionPath {
  private us: number[] = [0];
  private ss: number[] = [0];
  readonly length: number;
  private p0: Pt;
  private p1: Pt;
  private t0: Pt;
  private t1: Pt;

  constructor(
    private f: (u: number) => Pt,
    n: number,
  ) {
    let prev = f(0);
    let total = 0;
    for (let i = 1; i <= n; i += 1) {
      const u = i / n;
      const p = f(u);
      total += Math.hypot(p.x - prev.x, p.y - prev.y);
      this.us.push(u);
      this.ss.push(total);
      prev = p;
    }
    this.length = total;
    this.p0 = f(0);
    this.p1 = f(1);
    this.t0 = unit(f(1e-3), this.p0);
    this.t1 = unit(f(1 - 1e-3), this.p1);
  }

  atFraction(frac: number): Pt {
    const len = this.length;
    if (len < 1e-9) return this.f(clamp(frac, 0, 1));
    if (frac > 1) {
      return {
        x: this.p1.x + this.t1.x * (frac - 1) * len,
        y: this.p1.y + this.t1.y * (frac - 1) * len,
      };
    }
    if (frac < 0) {
      return {
        x: this.p0.x + this.t0.x * -frac * len,
        y: this.p0.y + this.t0.y * -frac * len,
      };
    }
    const target = frac * len;
    let lo = 0;
    let hi = this.ss.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.ss[mid] < target) lo = mid;
      else hi = mid;
    }
    const span = this.ss[hi] - this.ss[lo] || 1;
    const u = this.us[lo] + (this.us[hi] - this.us[lo]) * ((target - this.ss[lo]) / span);
    return this.f(u);
  }
}

function cubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt): (u: number) => Pt {
  return (u) => {
    const v = 1 - u;
    const a = v * v * v;
    const b = 3 * v * v * u;
    const c = 3 * v * u * u;
    const d = u * u * u;
    return {
      x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
      y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    };
  };
}

function quad(p0: Pt, p1: Pt, p2: Pt): (u: number) => Pt {
  return (u) => {
    const v = 1 - u;
    return {
      x: v * v * p0.x + 2 * v * u * p1.x + u * u * p2.x,
      y: v * v * p0.y + 2 * v * u * p1.y + u * u * p2.y,
    };
  };
}

function cuaPath(a: Pt, b: Pt, shape: ArcShape): MotionPath {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const px = -dy / len;
  const py = dx / len;
  const deflection = len * shape.arcSize;
  const flow = (shape.arcFlow + 1) / 2;
  const c1d = deflection * (1 - 0.5 * flow);
  const c2d = deflection * (1 - 0.5 * (1 - flow));
  const c1 = {
    x: a.x + dx * shape.startHandle + px * c1d,
    y: a.y + dy * shape.startHandle + py * c1d,
  };
  const c2 = {
    x: b.x - dx * shape.endHandle + px * c2d,
    y: b.y - dy * shape.endHandle + py * c2d,
  };
  return new MotionPath(cubic(a, c1, c2, b), 256);
}

function bowPath(a: Pt, b: Pt, amount: number): MotionPath {
  const d = dist(a, b);
  const n = perp(unit(a, b));
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const c = { x: m.x + n.x * amount * d, y: m.y + n.y * amount * d };
  return new MotionPath(quad(a, c, b), 256);
}

function straightPath(a: Pt, b: Pt): MotionPath {
  return new MotionPath((u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }), 8);
}

function naturalSide(a: Pt, b: Pt): number {
  return unit(a, b).x >= 0 ? -1 : 1;
}

/* ─────────────────────────────── planning ─────────────────────────────── */

interface Raw {
  t: number;
  x: number;
  y: number;
}

type PathShape =
  | { type: "straight" }
  | { type: "arc"; shape: ArcShape }
  | { type: "bow"; amount: number };

type Settle =
  | { type: "none" }
  | { type: "follow"; amount: number; maxPt: number; at: number }
  | {
      type: "spring";
      amount: number;
      maxPt: number;
      cycles: number;
      decay: number;
      start: number;
      glideEnd: number;
    };

type DurationSpec =
  | { type: "fixed"; ms: number }
  | { type: "fitts"; a: number; b: number; minMs: number; maxMs: number; scale: number }
  | { type: "distance"; baseMs: number; perPt: number; minMs: number; maxMs: number };

function durationMs(spec: DurationSpec, d: number, w: number): number {
  if (spec.type === "fixed") return spec.ms;
  if (spec.type === "fitts") {
    return clamp(spec.a + spec.b * Math.log2(d / Math.max(4, w) + 1), spec.minMs, spec.maxMs) * spec.scale;
  }
  return clamp(spec.baseMs + spec.perPt * d, spec.minMs, spec.maxMs);
}

interface MotionSpec {
  path: PathShape;
  ease: EaseName;
  settle: Settle;
  duration: DurationSpec;
  heading: "tangent" | "fixed";
  effects: ResolvedEffects;
}

interface MoveCtx {
  from: Pt;
  aim: Pt;
  target: [number, number, number, number];
}

function targetWidth(ctx: MoveCtx): number {
  return Math.max(4, Math.min(ctx.target[2], ctx.target[3]));
}

function sampleTimed(pos: (tau: number) => Pt, duration: number): Raw[] {
  const n = Math.max(2, Math.ceil(duration / DT_MS));
  const out: Raw[] = [];
  for (let i = 0; i <= n; i += 1) {
    const tau = i / n;
    const p = pos(tau);
    out.push({ t: tau * duration, x: p.x, y: p.y });
  }
  return out;
}

function pinEnds(samples: Raw[], from: Pt, aim: Pt): Raw[] {
  if (samples.length) {
    samples[0].x = from.x;
    samples[0].y = from.y;
    const last = samples[samples.length - 1];
    last.x = aim.x;
    last.y = aim.y;
  }
  return samples;
}

function glide(
  from: Pt,
  aim: Pt,
  path: MotionPath,
  profile: (tau: number) => number,
  duration: number,
): Raw[] {
  return pinEnds(
    sampleTimed((tau) => path.atFraction(profile(tau)), duration),
    from,
    aim,
  );
}

function speedShaped(
  from: Pt,
  aim: Pt,
  path: MotionPath,
  shape: (s: number) => number,
  duration: number,
): Raw[] {
  const N = 600;
  const ts = new Array<number>(N + 1).fill(0);
  for (let i = 1; i <= N; i += 1) {
    const s = (i - 0.5) / N;
    ts[i] = ts[i - 1] + 1 / Math.max(shape(s), 1e-3);
  }
  const total = ts[N];
  const samples = sampleTimed((tau) => {
    const target = tau * total;
    let lo = 0;
    let hi = N;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] < target) lo = mid;
      else hi = mid;
    }
    const f = (target - ts[lo]) / Math.max(ts[hi] - ts[lo], 1e-9);
    return path.atFraction((lo + f) / N);
  }, duration);
  return pinEnds(samples, from, aim);
}

function generateSpec(spec: MotionSpec, ctx: MoveCtx): Raw[] {
  const side = naturalSide(ctx.from, ctx.aim);
  let path: MotionPath;
  if (spec.path.type === "straight") path = straightPath(ctx.from, ctx.aim);
  else if (spec.path.type === "arc") {
    path = cuaPath(ctx.from, ctx.aim, { ...spec.path.shape, arcSize: spec.path.shape.arcSize * side });
  } else path = bowPath(ctx.from, ctx.aim, spec.path.amount * side);
  const ms = durationMs(spec.duration, dist(ctx.from, ctx.aim), targetWidth(ctx));
  const ease = (t: number) => applyEase(spec.ease, t);
  if (spec.settle.type === "none") return glide(ctx.from, ctx.aim, path, ease, ms);
  if (spec.settle.type === "follow") {
    const settle = spec.settle;
    const over = Math.min(settle.amount, settle.maxPt / Math.max(1, dist(ctx.from, ctx.aim)));
    return glide(ctx.from, ctx.aim, path, bumpProfile(ease, over, settle.at), ms);
  }
  const settle = spec.settle;
  const amp = Math.min(settle.amount, settle.maxPt / Math.max(1, dist(ctx.from, ctx.aim)));
  return glide(
    ctx.from,
    ctx.aim,
    path,
    wobbleProfile((t) => ease(Math.min(1, t / settle.glideEnd)), amp, settle.cycles, settle.decay, settle.start),
    ms,
  );
}

function knobShape(params: CursorMotionConfig, arcSize: number, arcFlow: number): ArcShape {
  return {
    startHandle: params.startHandle,
    endHandle: params.endHandle,
    arcSize: arcSize * (params.arcSize / DEFAULT_CURSOR_MOTION.arcSize),
    arcFlow: clamp(arcFlow + params.arcFlow, -1, 1),
  };
}

const FITTS_STYLE = (scale: number): DurationSpec => ({
  type: "fitts",
  a: 150,
  b: 120,
  minMs: 300,
  maxMs: 1000,
  scale,
});

function specForStyle(style: CursorStyle, params: CursorMotionConfig): MotionSpec | null {
  const effects = resolveEffects(params);
  const base = (path: PathShape, ease: EaseName, settle: Settle, duration: DurationSpec): MotionSpec => ({
    path,
    ease,
    settle,
    duration,
    heading: "tangent",
    effects,
  });
  if (style === "signature_arc") {
    return base(
      { type: "arc", shape: knobShape(params, 0.16, 0.15) },
      "min_jerk",
      { type: "follow", amount: 0.018, maxPt: 8, at: 0.82 },
      FITTS_STYLE(1.1),
    );
  }
  if (style === "spring_settle") {
    return base(
      { type: "arc", shape: knobShape(params, 0.12, 0) },
      "min_jerk",
      {
        type: "spring",
        amount: 0.05 * (params.spring / DEFAULT_CURSOR_MOTION.spring),
        maxPt: 6,
        cycles: 1.3,
        decay: 2.6,
        start: 0.55,
        glideEnd: 0.68,
      },
      FITTS_STYLE(1.35),
    );
  }
  if (style === "comet_swoop") {
    return base(
      { type: "arc", shape: knobShape(params, 0.24, 0.2) },
      "in_out_cubic",
      { type: "none" },
      FITTS_STYLE(1.15),
    );
  }
  return null;
}

/** FNV-1a over UTF-16 units and mulberry32, the same as Cua's `rng.rs`. */
class Rng {
  private state: number;
  constructor(seed: string) {
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    this.state = h === 0 ? 1 : h >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }
}

function magnetic(ctx: MoveCtx): { samples: Raw[]; snap: number | null } {
  const path = bowPath(ctx.from, ctx.aim, 0.04 * naturalSide(ctx.from, ctx.aim));
  const len = path.length;
  const radius = Math.min(40, len * 0.5);
  const pull = 0.45;
  const enterSpeed = 300;
  const out: Raw[] = [{ t: 0, x: ctx.from.x, y: ctx.from.y }];
  let s = 0;
  let v = 0;
  let t = 0;
  let snapT: number | null = null;
  const dt = DT_MS / 1000;
  while (s < len && t < 4) {
    const rem = len - s;
    if (rem > radius) {
      v = Math.min(1500, v + 7000 * dt);
      v = Math.min(v, enterSpeed + 5.5 * (rem - radius));
    } else {
      if (snapT === null) snapT = t * 1000;
      v += 26000 * pull * (radius / Math.max(rem, 6)) * dt;
    }
    s = Math.min(len, s + v * dt);
    t += dt;
    const q = path.atFraction(s / len);
    out.push({ t: t * 1000, x: q.x, y: q.y });
  }
  return { samples: pinEnds(out, ctx.from, ctx.aim), snap: snapT ?? t * 1000 };
}

function fittsMinJerk(ctx: MoveCtx): Raw[] {
  return generateSpec(
    {
      path: { type: "bow", amount: 0.02 },
      ease: "min_jerk",
      settle: { type: "none" },
      duration: { type: "fitts", a: 50, b: 150, minMs: 180, maxMs: 1400, scale: 1 },
      heading: "tangent",
      effects: { trail: false, glow: false, magnet: false, ripple: false, squish: false },
    },
    ctx,
  );
}

function preciseClick(ctx: MoveCtx): Raw[] {
  const fp = 0.15;
  const fs = 0.35;
  const shape = (s: number): number => {
    if (s < 0.4) return 0.04 + Math.sin((Math.PI * s) / 0.8);
    if (s < 1 - fp) return 1 - (1 - fs) * applyEase("in_out_sine", (s - 0.4) / (0.6 - fp));
    return 0.02 + fs * Math.sqrt(Math.max(0, (1 - s) / fp));
  };
  const path = bowPath(ctx.from, ctx.aim, 0.03 * naturalSide(ctx.from, ctx.aim));
  const base = durationMs(
    { type: "fitts", a: 50, b: 150, minMs: 180, maxMs: 1400, scale: 1 },
    dist(ctx.from, ctx.aim),
    targetWidth(ctx),
  );
  return speedShaped(ctx.from, ctx.aim, path, shape, base * 1.2);
}

function keynoteSwoop(ctx: MoveCtx, rng: Rng): Raw[] {
  const arc = rng.range(0.25, 0.35);
  return generateSpec(
    {
      path: { type: "arc", shape: { startHandle: 0.3, endHandle: 0.3, arcSize: arc, arcFlow: 0.2 } },
      ease: "in_out_cubic",
      settle: { type: "none" },
      duration: { type: "distance", baseMs: 350, perPt: 0.35, minMs: 450, maxMs: 1100 },
      heading: "tangent",
      effects: { trail: false, glow: false, magnet: false, ripple: false, squish: false },
    },
    ctx,
  );
}

function generate(
  style: CursorStyle,
  ctx: MoveCtx,
  params: CursorMotionConfig,
  rng: Rng,
): { samples: Raw[]; snap: number | null } {
  const spec = specForStyle(style, params);
  if (spec) {
    const floor =
      params.timing === "relaxed" ? 260 : params.timing === "steady" ? 140 : params.timing === "calm" ? 500 : 0;
    if (floor > 0) {
      const ms = durationMs(spec.duration, dist(ctx.from, ctx.aim), targetWidth(ctx));
      spec.duration = { type: "fixed", ms: Math.max(ms, floor) };
      spec.ease = "in_out_sine";
    }
    return { samples: generateSpec(spec, ctx), snap: null };
  }
  if (style === "magnetic") return magnetic(ctx);
  if (style === "adaptive") {
    if (targetWidth(ctx) < 16) return { samples: preciseClick(ctx), snap: null };
    if (dist(ctx.from, ctx.aim) > 900) return { samples: keynoteSwoop(ctx, rng), snap: null };
    return { samples: fittsMinJerk(ctx), snap: null };
  }
  return { samples: fittsMinJerk(ctx), snap: null };
}

function retime(samples: Raw[], targetMs: number): void {
  const total = samples.length ? samples[samples.length - 1].t : 0;
  if (!Number.isFinite(total) || total <= 0 || samples.length < 3) return;
  const k = targetMs / total;
  for (const sample of samples) sample.t *= k;
}

function applyTiming(
  samples: Raw[],
  events: number[],
  ctx: MoveCtx,
  timing: CursorTiming,
  fixedMs: number,
): void {
  const total = samples.length ? samples[samples.length - 1].t : 0;
  const last = samples.length ? { x: samples[samples.length - 1].x, y: samples[samples.length - 1].y } : ctx.aim;
  const w = Math.min(ctx.target[2], ctx.target[3]);
  let want: number;
  if (timing === "native") return;
  if (timing === "fixed") want = fixedMs;
  else if (timing === "fitts") {
    want = clamp(150 + 120 * Math.log2(dist(ctx.from, last) / Math.max(4, w) + 1), 300, 1000);
  } else if (timing === "deliberate") {
    want = clamp(400 + 120 * Math.log2(dist(ctx.from, last) / Math.max(4, w) + 1), 450, 1300);
  } else {
    const floor = timing === "relaxed" ? 260 : timing === "steady" ? 140 : 520;
    if (total >= floor) return;
    want = floor;
  }
  if (total > 0) {
    retime(samples, want);
    for (let i = 0; i < events.length; i += 1) events[i] = (events[i] * want) / total;
  }
}

export interface Sample {
  t: number;
  x: number;
  y: number;
  heading: number;
}

export class Trajectory {
  constructor(
    public samples: Sample[],
    public arrival: number,
    public snap: number | null,
    public target: [number, number, number, number],
    public targetKnown: boolean,
    public effects: ResolvedEffects,
    public style: CursorStyle | null,
  ) {}

  get duration(): number {
    return this.samples.length ? this.samples[this.samples.length - 1].t : 0;
  }

  get end(): Sample {
    return this.samples[this.samples.length - 1];
  }

  sampleAt(t: number): Sample {
    const first = this.samples[0];
    if (!first) return { t: 0, x: 0, y: 0, heading: REST_HEADING };
    if (t <= first.t) return first;
    const last = this.end;
    if (t >= last.t) return last;
    let lo = 0;
    let hi = this.samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.samples[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = this.samples[lo];
    const b = this.samples[hi];
    const f = (t - a.t) / Math.max(b.t - a.t, 1e-9);
    return {
      t,
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      heading: a.heading + wrapAngle(b.heading - a.heading) * f,
    };
  }

  velocityAt(t: number): [number, number] {
    const h = 0.008;
    if (t > this.duration + h) return [0, 0];
    const a = this.sampleAt(t - h);
    const b = this.sampleAt(t + h);
    return [(b.x - a.x) / (2 * h), (b.y - a.y) / (2 * h)];
  }
}

function arrivalTime(samples: Sample[], to: Pt): number {
  const found = samples.find((s) => Math.hypot(s.x - to.x, s.y - to.y) <= ARRIVAL_TOLERANCE_PT);
  return found ? found.t : samples.length ? samples[samples.length - 1].t : 0;
}

interface FinishRequest {
  fromHeading: number;
  endHeading: number;
  to: Pt;
}

function finish(
  raw: Raw[],
  snapMs: number | null,
  req: FinishRequest,
  target: [number, number, number, number],
  targetKnown: boolean,
  effects: ResolvedEffects,
  style: CursorStyle | null,
  mode: "tangent" | "fixed",
): Trajectory {
  let rot = wrapAngle(req.fromHeading - req.endHeading);
  const n = raw.length;
  const samples: Sample[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = raw[Math.max(0, i - 2)];
    const b = raw[Math.min(n - 1, i + 2)];
    const dt = Math.max((b.t - a.t) / 1000, 1e-3);
    const vx = (b.x - a.x) / dt;
    const vy = (b.y - a.y) / dt;
    const speed = Math.hypot(vx, vy);
    const want =
      mode === "tangent"
        ? wrapAngle(Math.atan2(vy, vx) - TIP_ANGLE) * clamp((speed - 40) / 260, 0, 1)
        : 0;
    const step = i > 0 ? (raw[i].t - raw[i - 1].t) / 1000 : 0;
    const k = 1 - Math.exp(-step * 22);
    rot += wrapAngle(want - rot) * k;
    samples.push({ t: raw[i].t / 1000, x: raw[i].x, y: raw[i].y, heading: req.endHeading + rot });
  }
  if (!samples.length) samples.push({ t: 0, x: req.to.x, y: req.to.y, heading: req.endHeading });
  const end = samples[samples.length - 1];
  let t = end.t;
  const dt = DT_MS / 1000;
  for (let i = 0; i < 36; i += 1) {
    if (Math.abs(rot) < 0.002) break;
    t += dt;
    rot -= rot * (1 - Math.exp(-dt * 22));
    samples.push({ ...end, t, heading: req.endHeading + rot });
  }
  const last = samples[samples.length - 1];
  last.heading = req.endHeading;
  const arrival = arrivalTime(samples.filter((s) => s.t <= t), req.to);
  return new Trajectory(samples, arrival, snapMs === null ? null : snapMs / 1000, target, targetKnown, effects, style);
}

export interface MoveRequest {
  from: Pt;
  to: Pt;
  fromHeading?: number;
  endHeading?: number;
  target?: [number, number, number, number] | null;
  seed?: string;
  reducedMotion?: boolean;
}

function defaultTarget(p: Pt): [number, number, number, number] {
  const h = DEFAULT_TARGET_PT / 2;
  return [p.x - h, p.y - h, DEFAULT_TARGET_PT, DEFAULT_TARGET_PT];
}

export function planMove(params: CursorMotionConfig, req: MoveRequest): Trajectory {
  const known = Boolean(
    req.target && req.target.length === 4 && req.target.every(Number.isFinite) && req.target[2] > 0 && req.target[3] > 0,
  );
  const target: [number, number, number, number] = known ? (req.target as [number, number, number, number]) : defaultTarget(req.to);
  const fromHeading = req.fromHeading ?? REST_HEADING;
  const endHeading = req.endHeading ?? REST_HEADING;
  const request: FinishRequest = { fromHeading, endHeading, to: req.to };

  // A press on the spot (a second event for the same point) starts a fresh
  // short timeline there, so effects restart and nothing divides by zero.
  if (dist(req.from, req.to) < 0.5) {
    return finish(
      [{ t: 0, x: req.to.x, y: req.to.y }],
      null,
      request,
      target,
      known,
      resolveEffects(params),
      params.style,
      "fixed",
    );
  }

  if (req.reducedMotion) {
    const raw = glide(req.from, req.to, straightPath(req.from, req.to), (t) => applyEase("min_jerk", t), REDUCED_MOTION_MS);
    return finish(
      raw,
      null,
      request,
      target,
      known,
      { trail: false, glow: false, magnet: false, ripple: false, squish: false },
      params.style,
      "fixed",
    );
  }

  const fixedMs = params.glideDurationMs > 0 ? params.glideDurationMs : DEFAULT_FIXED_MS;
  const legacy = params.timing === "native" || params.timing === "steady";
  const timing: CursorTiming = legacy && params.glideDurationMs > 0 ? "fixed" : params.timing;
  const effective: CursorMotionConfig = { ...params, timing };
  const ctx: MoveCtx = { from: req.from, aim: req.to, target };
  const rng = new Rng(req.seed ?? "");
  const { samples, snap } = generate(params.style, ctx, effective, rng);
  const events = snap === null ? [] : [snap];
  applyTiming(samples, events, ctx, timing, fixedMs);
  const mode = params.style === "magnetic" ? "fixed" : "tangent";
  return finish(
    samples,
    events.length ? events[0] : null,
    request,
    target,
    known,
    resolveEffects(params),
    params.style,
    mode,
  );
}

/* ─────────────────────────────── effects ──────────────────────────────── */

export const CURSOR_FILL = "#5EC0E8";
export const HALO_RADIUS_PT = 14;
export const HALO_PEAK_ALPHA = 0.11;

const TRAIL = {
  secs: 0.18,
  fadeLen: 60,
  steps: 26,
  tailWidth: 2,
  headWidth: 12,
  alpha: 0.38,
  anchorOffset: POINTER_ANCHOR_OFFSET,
};
const MAGNET_SECS = 0.7;
const MAGNET_INFLATE = 6;
const RIPPLE_SECS = 0.52;
const SQUISH = 0.12;

export interface Glow {
  x: number;
  y: number;
  r: number;
  alpha: number;
}
export interface TrailSeg {
  a: [number, number];
  b: [number, number];
  width: number;
  alpha: number;
}
export interface Magnet {
  rect: [number, number, number, number];
  glow: number;
}
export interface Ripple {
  x: number;
  y: number;
  r: number;
  width: number;
  alpha: number;
}
export interface EffectFrame {
  glow: Glow | null;
  trail: TrailSeg[];
  magnet: Magnet | null;
  ripple: Ripple | null;
  squish: number;
}

function anchorAt(x: number, y: number, heading: number, offset: number): [number, number] {
  return [x + Math.cos(heading) * offset, y + Math.sin(heading) * offset];
}

function glowAt(traj: Trajectory, t: number, pos: [number, number]): Glow | null {
  if (t >= traj.duration) return null;
  const [vx, vy] = traj.velocityAt(t);
  const speed = Math.hypot(vx, vy);
  const alpha = Math.min(speed * 0.00014, 0.42);
  if (alpha <= 0.02) return null;
  const off = Math.min(speed * 0.009, 18);
  return {
    x: pos[0] - (vx / speed) * off,
    y: pos[1] - (vy / speed) * off,
    r: 30 * (1 + Math.min(speed * 0.00024, 0.44)),
    alpha,
  };
}

function trailAt(traj: Trajectory, t: number): TrailSeg[] {
  const steps = TRAIL.steps;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const s = traj.sampleAt(t - TRAIL.secs + TRAIL.secs * (i / steps));
    pts.push(anchorAt(s.x, s.y, s.heading, TRAIL.anchorOffset));
  }
  let length = 0;
  for (let i = 1; i < pts.length; i += 1) {
    length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  const fade = Math.min(length / TRAIL.fadeLen, 1);
  const out: TrailSeg[] = [];
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 0.3) continue;
    const k = i / steps;
    out.push({
      a,
      b,
      width: TRAIL.tailWidth + (TRAIL.headWidth - TRAIL.tailWidth) * k,
      alpha: TRAIL.alpha * k * k * fade,
    });
  }
  return out;
}

function magnetAt(traj: Trajectory, t: number): Magnet | null {
  if (traj.snap === null) return null;
  const age = t - traj.snap;
  if (age < 0 || age >= MAGNET_SECS) return null;
  const end = traj.end;
  return {
    rect: traj.targetKnown ? traj.target : [end.x - 12, end.y - 12, 24, 24],
    glow: 1 - age / MAGNET_SECS,
  };
}

export function rippleAt(age: number, point: [number, number]): Ripple | null {
  if (age < 0 || age >= RIPPLE_SECS) return null;
  const k = age / RIPPLE_SECS;
  const easeOut = 1 - Math.pow(1 - k, 3);
  return {
    x: point[0],
    y: point[1],
    r: 8 + 44 * easeOut,
    width: 4 * (1 - k) + 1,
    alpha: 0.75 * (1 - k),
  };
}

export function squishAt(age: number): number {
  const PRESS = 0.09;
  if (age < 0) return 0;
  if (age < PRESS) return SQUISH * Math.min(1, age / 0.05);
  const after = age - PRESS;
  return (
    SQUISH *
    Math.max(0, Math.cos(Math.min(1, after / 0.22) * Math.PI * 1.5)) *
    Math.max(0, 1 - after / 0.22)
  );
}

export function motionFrame(traj: Trajectory, t: number, pos: [number, number]): EffectFrame {
  const fx = traj.effects;
  return {
    glow: fx.glow ? glowAt(traj, t, pos) : null,
    trail: fx.trail ? trailAt(traj, t) : [],
    magnet: fx.magnet ? magnetAt(traj, t) : null,
    ripple: null,
    squish: 0,
  };
}

export function addClickEffects(
  frame: EffectFrame,
  effects: ResolvedEffects,
  age: number,
  point: [number, number],
): EffectFrame {
  if (effects.ripple) frame.ripple = rippleAt(age, point);
  if (effects.squish) frame.squish = squishAt(age);
  return frame;
}

/** Effect colour: the cursor fill lifted toward white, as Cua does. */
export function effectRgb(fill: string): [number, number, number] {
  const value = fill.replace("#", "");
  const rgb: [number, number, number] = [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
  return rgb.map((c) => Math.round(c + (255 - c) * 0.45)) as [number, number, number];
}

/* ──────────────────────────────── float ───────────────────────────────── */

const CANVAS_PT = 42 / 128;
export const FLOAT_SECS = 4;
const FLOAT_SWAY_PT = 5 * CANVAS_PT;
const FLOAT_BOB_PT = 6 * CANVAS_PT;
const FLOAT_LIFT_PT = 5 * CANVAS_PT;
const FLOAT_TILT_RADIANS = (2.5 * Math.PI) / 180;
const FLOAT_HOLD_SECS = 0.5;
const FLOAT_EASE_IN_SECS = 0.8;
const FLOAT_EASE_OUT_SECS = 0.2;
const FLOAT_MIN_HOP_PT = 30;
const FLOAT_RAMP_IN_SECS = 0.25;
const FLOAT_RAMP_OUT_SECS = 0.35;

export interface FloatOffset {
  dx: number;
  dy: number;
  tilt: number;
}

function smoothstep(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

export function floatAt(secs: number): FloatOffset {
  const angle = ((secs % FLOAT_SECS) + FLOAT_SECS) % FLOAT_SECS / FLOAT_SECS * Math.PI * 2;
  return {
    dx: FLOAT_SWAY_PT * Math.sin(angle),
    dy: FLOAT_BOB_PT * Math.cos(angle) - FLOAT_LIFT_PT,
    tilt: FLOAT_TILT_RADIANS * Math.cos(angle),
  };
}

export function restAmplitude(hold: number, from: number): number {
  const out = clamp(from, 0, 1) * (1 - smoothstep(hold / FLOAT_EASE_OUT_SECS));
  const back = smoothstep((hold - FLOAT_HOLD_SECS) / FLOAT_EASE_IN_SECS);
  return Math.max(out, back);
}

function ramps(t: number, arrival: number, rampIn: number, rampOut: number): [number, number] {
  const inSecs = Math.min(rampIn, arrival / 2);
  const outSecs = Math.min(rampOut, arrival / 2);
  const pIn = inSecs > 0 ? smoothstep(t / inSecs) : 1;
  const pOut = outSecs > 0 ? 1 - smoothstep((t - (arrival - outSecs)) / outSecs) : 1;
  return [pIn, pOut];
}

export function travelAmplitude(traj: Trajectory, t: number, start: number): number {
  if (t >= traj.arrival) return 0;
  const [pIn, pOut] = ramps(t, traj.arrival, FLOAT_RAMP_IN_SECS, FLOAT_RAMP_OUT_SECS);
  const carry = clamp(start, 0, 1) * (1 - pIn) * pOut;
  const first = traj.samples[0];
  const last = traj.end;
  const hop = first && last ? Math.hypot(last.x - first.x, last.y - first.y) : 0;
  const full = hop < FLOAT_MIN_HOP_PT ? 0 : 1;
  return Math.min(1, carry + full * pIn * pOut);
}
