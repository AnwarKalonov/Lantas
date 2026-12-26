/**
 * Draws the agent's cue on the screen overlay: one clean bubble around the
 * real pointer. It never draws a second cursor, a label chip, a ripple or a
 * halo. The real macOS pointer stays visible inside the bubble.
 */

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
  motion?: unknown;
  reducedMotion?: boolean;
}

interface AgentCursorState {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  started: number;
  eventAt: number;
  label?: string;
  key?: string;
  downAt: number;
  instant: boolean;
}

const MOVE_MS = 260;
const FADE_IN_MS = 160;
const FADE_OUT_MS = 360;
const IDLE_HIDE_MS = 4_200;
const BUBBLE_RADIUS = 21;

let state: AgentCursorState | null = null;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeOut(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return 1 - Math.pow(1 - t, 3);
}

function currentPoint(now: number): { x: number; y: number } {
  if (!state) return { x: 0, y: 0 };
  const t = state.instant ? 1 : Math.min(1, Math.max(0, (now - state.started) / MOVE_MS));
  const eased = easeOut(t);
  return {
    x: state.fromX + (state.toX - state.fromX) * eased,
    y: state.fromY + (state.toY - state.fromY) * eased,
  };
}

export function resetAgentCursor(): void {
  state = null;
}

export function agentCursorVisible(): boolean {
  return state !== null;
}

/** Moves the bubble to a new point, starting from where it is on screen now. */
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
  const rawX = Number(detail.x);
  const rawY = Number(detail.y);
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return;
  const now = performance.now();
  const at = Number(detail.at ?? 0);
  // showScreenCursor sends the same event again while the overlay loads.
  if (state && at > 0 && at <= state.eventAt) return;
  const toX = clamp01(rawX) * width;
  const toY = clamp01(rawY) * height;
  const current = state ? currentPoint(now) : { x: toX, y: toY };
  state = {
    fromX: current.x,
    fromY: current.y,
    toX,
    toY,
    started: now,
    eventAt: at > 0 ? at : Date.now(),
    label: detail.label,
    key: detail.key,
    downAt: detail.down ? now : state?.downAt ?? 0,
    instant: reducedMotion === true || detail.reducedMotion === true,
  };
}

/** Paints one frame. Returns false once the bubble finished and hid. */
export function drawAgentCursor(
  context: CanvasRenderingContext2D,
  now: number,
  width: number,
  height: number,
): boolean {
  const current = state;
  if (!current) return false;
  const age = now - current.started;
  const point = currentPoint(now);
  const settledAt = Math.max(current.started + (current.instant ? 0 : MOVE_MS), current.downAt);
  const idle = Math.max(0, now - settledAt);
  if (idle >= IDLE_HIDE_MS) {
    state = null;
    return false;
  }
  const fadeIn = easeOut(age / FADE_IN_MS);
  const fadeOut = idle > IDLE_HIDE_MS - FADE_OUT_MS ? clamp01((IDLE_HIDE_MS - idle) / FADE_OUT_MS) : 1;
  const alpha = clamp01(fadeIn * fadeOut);
  if (alpha <= 0.01) return true;

  const x = point.x;
  const y = point.y;
  const settle = current.instant ? 1 : easeOut(age / 280);
  const radius = BUBBLE_RADIUS * (0.72 + 0.28 * settle);

  context.save();
  context.globalAlpha = alpha;

  // A clear glass ring around the real pointer: light fill, dark hairline for
  // contrast on light apps, then a thin white ring.
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = current.downAt > 0 && now - current.downAt < 160 ? "rgba(255,255,255,0.16)" : "rgba(255,255,255,0.055)";
  context.fill();

  context.beginPath();
  context.arc(x, y, radius + 0.8, 0, Math.PI * 2);
  context.lineWidth = 2.4;
  context.strokeStyle = "rgba(0,0,0,0.26)";
  context.stroke();

  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.lineWidth = 1.4;
  context.strokeStyle = "rgba(255,255,255,0.84)";
  context.stroke();

  context.restore();
  return true;
}
