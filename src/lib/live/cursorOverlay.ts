/**
 * Draws the agent pointer on the screen overlay, copied from Cua Driver's
 * cursor overlay (trycua/cua, MIT, Copyright (c) 2026 Cua AI, Inc.): a blue
 * arrow with white ink, a small halo and a 4-second idle float, travelling on
 * a planned trajectory with optional speed glow, comet trail, magnet glow,
 * click ripple and click squish.
 */

import {
  CURSOR_FILL,
  DEFAULT_CURSOR_MOTION,
  HALO_PEAK_ALPHA,
  HALO_RADIUS_PT,
  REST_HEADING,
  addClickEffects,
  effectRgb,
  floatAt,
  getCursorMotion,
  motionFrame,
  planMove,
  restAmplitude,
  travelAmplitude,
  type CursorMotionConfig,
  type Trajectory,
} from "./cursorMotion";

export interface AgentCursorEvent {
  x?: number;
  y?: number;
  label?: string;
  key?: string;
  down?: boolean;
  hide?: boolean;
  at?: number;
  w?: number;
  h?: number;
  reducedMotion?: boolean;
}

interface AgentCursorState {
  traj: Trajectory;
  config: CursorMotionConfig;
  started: number;
  eventAt: number;
  label?: string;
  key?: string;
  downAt: number;
  startFloatAmp: number;
  born: number;
  idleHideMs: number;
}

let state: AgentCursorState | null = null;
let moveCounter = 0;
const floatClockOrigin = typeof performance !== "undefined" ? performance.now() : 0;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function rgba(rgb: [number, number, number], alpha: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamp01(alpha)})`;
}

export function resetAgentCursor(): void {
  state = null;
}

export function agentCursorVisible(): boolean {
  return state !== null;
}

/** Plans a move to the new point from where the pointer is on screen now. */
export function pushAgentCursor(
  detail: AgentCursorEvent,
  width: number,
  height: number,
  reducedMotion: boolean,
): void {
  if (!detail || detail.hide) {
    state = null;
    return;
  }
  const x = Number(detail.x);
  const y = Number(detail.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const now = performance.now();
  const at = Number(detail.at ?? 0);
  // showScreenCursor sends the same event again while the overlay loads.
  if (state && at > 0 && at <= state.eventAt) return;

  const config = detailMotion(detail);
  const to = { x: clamp01(x) * width, y: clamp01(y) * height };
  let from = { ...to };
  let fromHeading = REST_HEADING;
  let currentFloat = 0;
  if (state) {
    const t = Math.max(0, (now - state.started) / 1000);
    const sample = state.traj.sampleAt(t);
    from = { x: sample.x, y: sample.y };
    fromHeading = sample.heading;
    currentFloat =
      t < state.traj.arrival
        ? travelAmplitude(state.traj, t, state.startFloatAmp)
        : restAmplitude(Math.max(0, t - state.traj.arrival), 0);
  }
  const w = Number(detail.w);
  const h = Number(detail.h);
  const target: [number, number, number, number] | null =
    Number.isFinite(w) && Number.isFinite(h) && w > 1 && h > 1
      ? [to.x - w / 2, to.y - h / 2, w, h]
      : null;
  moveCounter += 1;
  const traj = planMove(config, {
    from,
    to,
    fromHeading,
    endHeading: REST_HEADING,
    target,
    seed: `lantas|${moveCounter}`,
    reducedMotion,
  });
  state = {
    traj,
    config,
    started: now,
    eventAt: at > 0 ? at : Date.now(),
    label: detail.label,
    key: detail.key,
    downAt: detail.down ? now : state?.downAt ?? 0,
    startFloatAmp: currentFloat,
    born: now,
    idleHideMs: config.idleHideMs ?? DEFAULT_CURSOR_MOTION.idleHideMs,
  };
}

function detailMotion(detail: AgentCursorEvent & { motion?: CursorMotionConfig | null }): CursorMotionConfig {
  const motion = detail.motion;
  if (motion && typeof motion === "object" && motion.style && motion.timing) {
    return { ...DEFAULT_CURSOR_MOTION, ...motion, effects: { ...(motion.effects ?? {}) } };
  }
  return getCursorMotion();
}

const ARROW = new Path2D(
  "M 0 0 L 0 17.2 L 4.4 13.3 L 7.4 20.4 L 10.5 19.1 L 7.5 12.2 L 12.4 12.2 Z",
);

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  context.beginPath();
  if (typeof context.roundRect === "function") {
    context.roundRect(x, y, w, h, r);
    return;
  }
  context.moveTo(x + r, y);
  context.lineTo(x + w - r, y);
  context.quadraticCurveTo(x + w, y, x + w, y + r);
  context.lineTo(x + w, y + h - r);
  context.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  context.lineTo(x + r, y + h);
  context.quadraticCurveTo(x, y + h, x, y + h - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

/** Paints one frame. Returns false once the cursor finished and hid. */
export function drawAgentCursor(
  context: CanvasRenderingContext2D,
  now: number,
  width: number,
  height: number,
): boolean {
  const current = state;
  if (!current) return false;
  const t = Math.max(0, (now - current.started) / 1000);
  const duration = current.traj.duration;
  const sample = current.traj.sampleAt(Math.min(t, duration));
  const idle = Math.max(0, t - duration);
  const hideSecs = current.idleHideMs > 0 ? current.idleHideMs / 1000 : 0;
  if (hideSecs > 0 && idle >= hideSecs) {
    state = null;
    return false;
  }
  const fadeOut = hideSecs > 0 ? clamp01((idle - (hideSecs - 0.4)) / 0.4) : 0;
  const alpha = 1 - fadeOut;
  if (alpha <= 0.01) {
    state = null;
    return false;
  }

  const travelling = t < current.traj.arrival;
  const floatAmp = travelling
    ? travelAmplitude(current.traj, t, current.startFloatAmp)
    : restAmplitude(Math.max(0, t - current.traj.arrival), 0);
  const float = floatAt((now - floatClockOrigin) / 1000);
  const px = sample.x + float.dx * floatAmp;
  const py = sample.y + float.dy * floatAmp;
  const rotation = sample.heading - REST_HEADING + float.tilt * floatAmp;
  const fillRgb = [94, 192, 232] as [number, number, number];
  const fxRgb = effectRgb(CURSOR_FILL);
  const end = current.traj.end;
  const frame = motionFrame(current.traj, t, [px, py]);
  if (current.downAt > 0) {
    addClickEffects(frame, current.traj.effects, Math.max(0, (now - current.downAt) / 1000), [end.x, end.y]);
  }

  // Cua's halo: 14 pt radius, peak opacity 0.11, fading to 0 at the edge.
  const halo = context.createRadialGradient(px, py, 0, px, py, HALO_RADIUS_PT);
  halo.addColorStop(0, rgba(fillRgb, HALO_PEAK_ALPHA * alpha));
  halo.addColorStop(0.45, rgba(fillRgb, HALO_PEAK_ALPHA * 0.55 * alpha));
  halo.addColorStop(1, rgba(fillRgb, 0));
  context.fillStyle = halo;
  context.beginPath();
  context.arc(px, py, HALO_RADIUS_PT, 0, Math.PI * 2);
  context.fill();

  if (frame.trail.length) {
    context.save();
    context.lineCap = "round";
    for (const seg of frame.trail) {
      context.beginPath();
      context.moveTo(seg.a[0], seg.a[1]);
      context.lineTo(seg.b[0], seg.b[1]);
      context.lineWidth = seg.width;
      context.strokeStyle = rgba(fxRgb, seg.alpha * alpha);
      context.stroke();
    }
    context.restore();
  }

  if (frame.glow) {
    const glow = context.createRadialGradient(
      frame.glow.x,
      frame.glow.y,
      0,
      frame.glow.x,
      frame.glow.y,
      frame.glow.r,
    );
    glow.addColorStop(0, rgba(fxRgb, frame.glow.alpha * alpha));
    glow.addColorStop(1, rgba(fxRgb, 0));
    context.fillStyle = glow;
    context.beginPath();
    context.arc(frame.glow.x, frame.glow.y, frame.glow.r, 0, Math.PI * 2);
    context.fill();
  }

  if (frame.magnet) {
    const [mx, my, mw, mh] = frame.magnet.rect;
    const inflate = 6;
    context.save();
    context.strokeStyle = rgba(fxRgb, 0.55 * frame.magnet.glow * alpha);
    context.lineWidth = 2;
    context.shadowColor = rgba(fxRgb, 0.65 * frame.magnet.glow * alpha);
    context.shadowBlur = 12;
    roundedRect(context, mx - inflate, my - inflate, mw + inflate * 2, mh + inflate * 2, 8);
    context.stroke();
    context.restore();
  }

  if (frame.ripple) {
    context.save();
    context.beginPath();
    context.arc(frame.ripple.x, frame.ripple.y, frame.ripple.r, 0, Math.PI * 2);
    context.lineWidth = frame.ripple.width;
    context.strokeStyle = rgba(fxRgb, frame.ripple.alpha * alpha);
    context.stroke();
    context.restore();
  }

  // The arrow: Cua's blue fill with white ink, tip on the hotspot.
  context.save();
  context.globalAlpha = alpha;
  context.translate(px, py);
  context.rotate(rotation);
  const squish = 1 - frame.squish;
  context.scale(1.12 * squish, 1.12 * squish);
  context.shadowColor = "rgba(6, 12, 22, 0.38)";
  context.shadowBlur = 5;
  context.shadowOffsetY = 2;
  context.fillStyle = CURSOR_FILL;
  context.fill(ARROW);
  context.shadowColor = "transparent";
  context.lineJoin = "round";
  context.lineWidth = 1.5;
  context.strokeStyle = "#ffffff";
  context.stroke(ARROW);
  context.restore();

  if (current.label || current.key) {
    const label = [current.key, current.label].filter(Boolean).join(" ");
    context.save();
    context.globalAlpha = alpha;
    context.font = "600 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const text = label.slice(0, 48);
    const textWidth = context.measureText(text).width;
    const boxW = textWidth + 18;
    const boxH = 23;
    const boxX = Math.min(Math.max(8, sample.x + 22), width - boxW - 8);
    const boxY = sample.y + 30 + boxH > height ? sample.y - 30 - boxH : sample.y + 30;
    context.fillStyle = "rgba(12, 20, 38, 0.9)";
    roundedRect(context, boxX, boxY, boxW, boxH, 7);
    context.fill();
    context.strokeStyle = "rgba(94, 192, 232, 0.65)";
    context.lineWidth = 1;
    context.stroke();
    context.fillStyle = "#d6ebff";
    context.fillText(text, boxX + 9, boxY + 15);
    context.restore();
  }

  return true;
}
