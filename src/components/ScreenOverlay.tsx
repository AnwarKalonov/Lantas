import { useEffect, useRef } from "react";
import {
  arrowHead,
  callout,
  edgeOf,
  markColor,
  pointFor,
  ringFor,
  type AnnotationKind,
  type AnnotationMark,
  type AnnotationTarget,
  type PixelRect,
} from "../lib/live/annotations";
import {
  drawAgentCursor,
  pushAgentCursor,
  resetAgentCursor,
  agentCursorVisible,
} from "../lib/live/cursorOverlay";

/**
 * The transparent, click-through layer over the display.
 *
 * The window itself is created by the native side with no decorations, no
 * focus and cursor events ignored, so everything drawn here floats above other
 * apps without taking a single click. Marks fade on their own; a clean bubble
 * marks where the agent acts, and one quiet ring floats around the real
 * macOS pointer when Lantas wakes. No second pointer is ever drawn.
 */

interface Mark {
  x: number;
  y: number;
  label?: string;
  born: number;
}

interface Cursor {
  x: number;
  y: number;
  /** Where the pointer comes from, so a step reads as a move, not a jump. */
  fromX: number;
  fromY: number;
  label?: string;
  key?: string;
  born: number;
  downAt: number;
}

const LIFETIME = 4200;

/* ── annotations ────────────────────────────────────────────────────── */

/** A mark from the Live agent, timed on the overlay's own clock. */
type OverlayAnnotation = AnnotationMark & { born: number };

const ANNOTATION_LIFETIME = 9_000;
const ANNOTATION_FADE = 600;
const MAX_ANNOTATIONS = 12;
const ANNOTATION_KINDS: AnnotationKind[] = ["circle", "box", "arrow", "point", "note"];
const INK = "#091e24";
const REVIEW_COLOR = "#FFD666";
const KIND_CAPTION: Record<AnnotationKind, string> = {
  circle: "Circle",
  box: "Outline",
  arrow: "Arrow",
  point: "Point",
  note: "Note",
};
const CALLOUT_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

function withAlpha(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((part) => part + part)
          .join("")
      : value;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return hex;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function overlaps(a: PixelRect, b: PixelRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function roundedRectPath(
  path: Path2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const right = x + w;
  const bottom = y + h;
  path.moveTo(x + r, y);
  path.lineTo(right - r, y);
  path.quadraticCurveTo(right, y, right, y + r);
  path.lineTo(right, bottom - r);
  path.quadraticCurveTo(right, bottom, right - r, bottom);
  path.lineTo(x + r, bottom);
  path.quadraticCurveTo(x, bottom, x, bottom - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
  path.closePath();
}

function wrapAllLines(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (context.measureText(test).width <= maxWidth) {
      line = test;
      continue;
    }
    if (line) {
      lines.push(line);
      line = "";
    }
    // A word wider than the box is broken by characters instead of clipped.
    let rest = word;
    while (rest.length) {
      let chunk = "";
      for (const ch of rest) {
        if (context.measureText(chunk + ch).width <= maxWidth) chunk += ch;
        else break;
      }
      if (!chunk) chunk = rest.slice(0, 1);
      rest = rest.slice(chunk.length);
      if (rest.length) lines.push(chunk);
      else line = chunk;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** At most `maxLines` lines; the last one ends with an ellipsis when cut. */
function wrapCalloutText(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  let lines = wrapAllLines(context, text, maxWidth);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last.length > 1 && context.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last.replace(/\s+$/, "")}…`;
  }
  return lines.length ? lines : [""];
}

function normalizeTarget(raw: unknown): AnnotationTarget | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const x = Number(record.x);
  const y = Number(record.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const target: AnnotationTarget = {
    x: Math.min(1, Math.max(0, x)),
    y: Math.min(1, Math.max(0, y)),
  };
  const w = Number(record.w);
  const h = Number(record.h);
  if (Number.isFinite(w) && w > 0) target.w = Math.min(1, w);
  if (Number.isFinite(h) && h > 0) target.h = Math.min(1, h);
  if (typeof record.label === "string" && record.label.trim()) {
    target.label = record.label.trim().slice(0, 120);
  }
  return target;
}

function normalizeMark(raw: unknown, fallbackId: string, now: number): OverlayAnnotation | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const kind = String(record.kind ?? "") as AnnotationKind;
  if (!ANNOTATION_KINDS.includes(kind)) return null;
  const start = normalizeTarget(record.start) ?? undefined;
  const end = normalizeTarget(record.end) ?? undefined;
  const text =
    typeof record.text === "string" && record.text.trim()
      ? record.text.trim().slice(0, 400)
      : undefined;
  if (!start && !end && !text) return null;
  if (!start && kind !== "note") return null;
  const review = Boolean(record.review);
  const color = typeof record.color === "string" ? record.color : undefined;
  return {
    id:
      typeof record.id === "string" && record.id.trim()
        ? record.id.trim().slice(0, 80)
        : fallbackId,
    kind,
    ...(start ? { start } : {}),
    ...(end ? { end } : {}),
    ...(text ? { text } : {}),
    ...(color ? { color: color as AnnotationMark["color"] } : {}),
    ...(review ? { review: true } : {}),
    born: now,
  };
}

/** The one-line caption beside a mark, phrased like OpenSkydive's badge. */
function annotationCaption(mark: AnnotationMark): string {
  if (mark.review) return `${KIND_CAPTION[mark.kind]} here`;
  const text = mark.text?.trim();
  if (text) return text.slice(0, 200);
  const start = mark.start?.label?.trim() ?? "";
  const end = mark.end?.label?.trim() ?? "";
  if (mark.end && (start || end)) {
    const left = start.slice(0, 42);
    const right = end.slice(0, 42);
    return left && right ? `${left} → ${right}` : left || `→ ${right}`;
  }
  if (start) return start.slice(0, 84);
  return KIND_CAPTION[mark.kind];
}

export function ScreenOverlay() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    document.documentElement.classList.add("is-overlay");
    document.body.classList.add("is-overlay");
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const marks: Mark[] = [];
    const annotations: OverlayAnnotation[] = [];
    const lassos: Array<{ points: Array<[number, number]>; born: number }> = [];
    let activation: { born: number; x: number; y: number; kind: string } | null = null;
    let followTimer: number | undefined;
    let followOn = false;
    let screenBox: { x: number; y: number; width: number; height: number } | null = null;
    let annotationSeq = 0;
    let cursor: Cursor | null = null;
    let raf = 0;
    let running = false;
    let width = 0;
    let height = 0;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    resize();
    window.addEventListener("resize", resize);

    const ease = (t: number) => 1 - Math.pow(1 - t, 3);

    // The agent cue is one clean bubble at the target. The real macOS cursor
    // stays visible, so no second pointer is drawn over it.
    const drawCursor = (now: number) => {
      if (!cursor) return;
      if (!drawAgentCursor(context, now, width, height)) cursor = null;
    };

    /**
     * Draws the Live agent's marks: rings, boxes, arrows and their callouts.
     * Returns false once nothing is left on the layer.
     */
    const drawAnnotations = (now: number): boolean => {
      for (let index = annotations.length - 1; index >= 0; index -= 1) {
        if (now - annotations[index].born > ANNOTATION_LIFETIME) annotations.splice(index, 1);
      }
      if (!annotations.length) return false;

      const compact = height < 210;
      const strokeWidth = compact ? 2 : 3;
      const headSize = compact ? 8 : 13;

      interface Geometry {
        mark: OverlayAnnotation;
        alpha: number;
        color: string;
        ring: PixelRect | null;
        ringVisible: boolean;
        endPoint: { x: number; y: number } | null;
      }

      const geometry: Geometry[] = [];
      const occupied: PixelRect[] = [];

      for (const mark of annotations) {
        const age = Math.max(0, now - mark.born);
        const fadeIn = ease(Math.min(1, age / 220));
        const fadeOut = Math.max(
          0,
          (age - (ANNOTATION_LIFETIME - ANNOTATION_FADE)) / ANNOTATION_FADE,
        );
        const alpha = fadeIn * (1 - Math.min(1, fadeOut));
        const color = mark.review && !mark.color ? REVIEW_COLOR : markColor(mark.color);
        const ring = mark.start ? ringFor(mark.start, width, height, compact) : null;
        const ringVisible = Boolean(ring && mark.kind !== "note");
        const endPoint = mark.end ? pointFor(mark.end, width, height) : null;
        geometry.push({ mark, alpha, color, ring, ringVisible, endPoint });
        // Every shape reserves its space first, so no callout covers a ring.
        if (ring && ring.w > 0 && ring.h > 0) occupied.push(ring);
        if (endPoint) {
          occupied.push({ x: endPoint.x - 8, y: endPoint.y - 8, w: 16, h: 16 });
        }
      }

      for (const entry of geometry) {
        const { mark, alpha, color, ring, ringVisible, endPoint } = entry;
        if (!ring || !mark.start) continue;
        context.save();
        if (ringVisible && (mark.kind === "circle" || mark.kind === "box" || mark.kind === "point")) {
          // OpenSkydive's ring: a pill around a field, a circle around a
          // point, a rounded box for an outline. A 10% fill plus a dark outer
          // stroke keeps it readable on a light page and a dark one.
          const radius =
            mark.kind === "box" ? 6 : ring.w > 3 * ring.h ? 10 : Math.min(ring.w, ring.h) / 2;
          const outline = new Path2D();
          roundedRectPath(outline, ring.x, ring.y, ring.w, ring.h, radius);
          context.fillStyle = withAlpha(color, 0.1 * alpha);
          context.fill(outline);
          context.lineJoin = "round";
          context.lineWidth = strokeWidth + 1.75;
          context.strokeStyle = withAlpha(INK, 0.92 * alpha);
          context.stroke(outline);
          context.lineWidth = strokeWidth;
          context.strokeStyle = withAlpha(color, alpha);
          context.stroke(outline);
          // A coordinate-only target keeps its exact pixel dotted, because
          // an edge-clipped ring can look asymmetric.
          if (mark.kind === "point" || !mark.start.label) {
            const point = pointFor(mark.start, width, height);
            context.beginPath();
            context.arc(point.x, point.y, 3, 0, Math.PI * 2);
            context.fillStyle = withAlpha(color, alpha);
            context.fill();
            context.lineWidth = 1;
            context.strokeStyle = withAlpha(INK, 0.92 * alpha);
            context.stroke();
          }
        }
        if (ringVisible && mark.kind === "arrow" && endPoint) {
          const startPoint = pointFor(mark.start, width, height);
          const inside =
            endPoint.x >= ring.x &&
            endPoint.x <= ring.x + ring.w &&
            endPoint.y >= ring.y &&
            endPoint.y <= ring.y + ring.h;
          const from = inside ? startPoint : edgeOf(ring, endPoint);
          const shaft = new Path2D();
          shaft.moveTo(from.x, from.y);
          shaft.lineTo(endPoint.x, endPoint.y);
          const head = arrowHead(from, endPoint, headSize);
          const triangle = new Path2D();
          triangle.moveTo(head[0][0], head[0][1]);
          triangle.lineTo(head[1][0], head[1][1]);
          triangle.lineTo(head[2][0], head[2][1]);
          triangle.closePath();
          context.lineCap = "round";
          context.lineWidth = strokeWidth + 1.75;
          context.strokeStyle = withAlpha(INK, 0.92 * alpha);
          context.stroke(shaft);
          context.lineWidth = strokeWidth;
          context.strokeStyle = withAlpha(color, alpha);
          context.stroke(shaft);
          context.fillStyle = withAlpha(color, alpha);
          context.fill(triangle);
          context.lineWidth = 1.75;
          context.lineJoin = "round";
          context.strokeStyle = withAlpha(INK, 0.92 * alpha);
          context.stroke(triangle);
        }
        context.restore();
      }

      interface CalloutBox {
        box: PixelRect;
        lines: string[];
        color: string;
        alpha: number;
        ring: PixelRect | null;
        connector: boolean;
        fontSize: number;
        lineHeight: number;
        padX: number;
        padY: number;
      }

      const boxes: CalloutBox[] = [];
      const maxTextWidth = compact ? 160 : 264;
      const fontSize = compact ? 12 : 13;
      const lineHeight = compact ? 16 : 18;
      const padX = compact ? 10 : 13;
      const padY = compact ? 6 : 8;
      const dotSpace = 11;

      // Newest first gets the clearest spot, as OpenSkydive does for its
      // current approval. Each placed box becomes an obstacle for the rest.
      for (let index = geometry.length - 1; index >= 0; index -= 1) {
        const entry = geometry[index];
        const caption = annotationCaption(entry.mark);
        context.font = `600 ${fontSize}px ${CALLOUT_FONT}`;
        const lines = wrapCalloutText(context, caption, maxTextWidth, 2);
        const textWidth = Math.min(
          maxTextWidth,
          Math.max(...lines.map((line) => context.measureText(line).width), 0),
        );
        const size = {
          w: Math.max(0, Math.min(width - 16, Math.ceil(padX * 2 + dotSpace + textWidth))),
          h: Math.ceil(padY * 2 + lines.length * lineHeight),
        };
        const anchor = entry.ring && entry.ring.w > 0 && entry.ring.h > 0 ? entry.ring : null;
        const box = callout(size, anchor, occupied, width, height, compact);
        occupied.push(box);
        boxes.push({
          box,
          lines,
          color: entry.color,
          alpha: entry.alpha,
          ring: entry.ringVisible ? entry.ring : null,
          connector: Boolean(
            entry.ringVisible && entry.ring && !overlaps(entry.ring, box),
          ),
          fontSize,
          lineHeight,
          padX,
          padY,
        });
      }

      // Paint oldest to newest so the newest callout sits on top.
      for (let index = boxes.length - 1; index >= 0; index -= 1) {
        const entry = boxes[index];
        const { box, color, alpha, ring } = entry;
        if (entry.connector && ring) {
          const from = edgeOf(ring, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
          const to = edgeOf(box, { x: ring.x + ring.w / 2, y: ring.y + ring.h / 2 });
          context.save();
          context.lineCap = "round";
          context.beginPath();
          context.moveTo(from.x, from.y);
          context.lineTo(to.x, to.y);
          context.lineWidth = 3.25;
          context.strokeStyle = withAlpha(INK, 0.9 * alpha);
          context.stroke();
          context.lineWidth = 1.5;
          context.strokeStyle = withAlpha(color, alpha);
          context.stroke();
          context.restore();
        }
        const path = new Path2D();
        roundedRectPath(path, box.x, box.y, box.w, box.h, compact ? 10 : 12);
        context.save();
        context.fillStyle = withAlpha("#0b1215", 0.94 * alpha);
        context.fill(path);
        context.lineWidth = 1;
        context.strokeStyle = withAlpha(color, 0.85 * alpha);
        context.stroke(path);
        const dotX = box.x + entry.padX + 3;
        const dotY = box.y + entry.padY + entry.lineHeight / 2;
        context.beginPath();
        context.arc(dotX, dotY, 3, 0, Math.PI * 2);
        context.fillStyle = withAlpha(color, alpha);
        context.fill();
        context.font = `600 ${entry.fontSize}px ${CALLOUT_FONT}`;
        context.textAlign = "left";
        context.textBaseline = "middle";
        context.fillStyle = withAlpha(color, alpha);
        entry.lines.forEach((line, lineIndex) => {
          context.fillText(
            line,
            box.x + entry.padX + dotSpace,
            box.y + entry.padY + entry.lineHeight * lineIndex + entry.lineHeight / 2,
          );
        });
        context.restore();
      }
      return true;
    };

    /**
     * Follows the real macOS pointer while a wake bubble is on screen, so the
     * bubble stays around the user's own cursor wherever they move it.
     */
    const followRealPointer = () => {
      if (followOn) return;
      followOn = true;
      const step = async () => {
        followTimer = undefined;
        if (!activation) {
          followOn = false;
          return;
        }
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          if (!screenBox) {
            screenBox = await invoke<{ x: number; y: number; width: number; height: number }>("screen_info");
          }
          const pointer = await invoke<{ x: number; y: number }>("screen_pointer");
          if (activation && screenBox && screenBox.width > 0 && screenBox.height > 0) {
            activation.x = Math.min(1, Math.max(0, (pointer.x - screenBox.x) / screenBox.width));
            activation.y = Math.min(1, Math.max(0, (pointer.y - screenBox.y) / screenBox.height));
          }
        } catch {
          /* browser preview or no permission: keep the start point */
        }
        if (activation) followTimer = window.setTimeout(step, 48);
        else followOn = false;
      };
      void step();
    };

    /**
     * Wake cue: one quiet glass ring floating around the real macOS cursor.
     * The system pointer stays visible and no second pointer is drawn. The
     * ring opens with a short settle, breathes while the cue is alive, then
     * fades away. Nothing flashes across the rest of the screen.
     */
    const drawActivation = (now: number): boolean => {
      if (!activation) return false;
      const age = now - activation.born;
      const LIFE = 1_800;
      if (age > LIFE) {
        activation = null;
        return false;
      }
      const open = ease(age / 260);
      const close = Math.min(1, Math.max(0, (age - (LIFE - 320)) / 320));
      const alpha = open * (1 - close);
      if (alpha <= 0.004) return true;
      // A small overshoot makes the ring feel physical without bouncing.
      const overshoot = age < 420 ? Math.sin(Math.min(1, age / 420) * Math.PI) * 0.07 : 0;
      const breathe = Math.sin(now / 560) * 0.035;
      const radius = (16 + 12 * open) * (1 + overshoot + breathe);
      const cx = activation.x * width;
      const cy = activation.y * height;
      context.save();
      context.globalAlpha = alpha * 0.92;

      const halo = context.createRadialGradient(cx, cy, radius * 0.6, cx, cy, radius * 2.4);
      halo.addColorStop(0, "rgba(255,255,255,0.12)");
      halo.addColorStop(0.55, "rgba(190,210,235,0.07)");
      halo.addColorStop(1, "rgba(190,210,235,0)");
      context.fillStyle = halo;
      context.beginPath();
      context.arc(cx, cy, radius * 2.4, 0, Math.PI * 2);
      context.fill();

      context.beginPath();
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.fillStyle = "rgba(255,255,255,0.05)";
      context.fill();

      context.beginPath();
      context.arc(cx, cy, radius + 0.8, 0, Math.PI * 2);
      context.lineWidth = 2.6;
      context.strokeStyle = "rgba(0,0,0,0.26)";
      context.stroke();

      context.beginPath();
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.lineWidth = 1.5;
      context.strokeStyle = "rgba(255,255,255,0.86)";
      context.stroke();
      context.restore();
      return true;
    };

    /** Draws the user's own loop with a pen-like stroke that fades out. */
    const drawLassos = (now: number): boolean => {
      for (let index = lassos.length - 1; index >= 0; index -= 1) {
        if (now - lassos[index].born > 5_200) lassos.splice(index, 1);
      }
      if (!lassos.length) return false;
      for (const lasso of lassos) {
        const age = now - lasso.born;
        const points = lasso.points;
        if (points.length < 2) continue;
        const alpha = Math.min(1, age / 160) * (1 - Math.max(0, (age - 4_400) / 800));
        if (alpha <= 0) continue;
        const closed = [...points, points[0]];
        const lengths: number[] = [];
        let total = 0;
        for (let index = 1; index < closed.length; index += 1) {
          const step = Math.hypot(
            (closed[index][0] - closed[index - 1][0]) * width,
            (closed[index][1] - closed[index - 1][1]) * height,
          );
          lengths.push(step);
          total += step;
        }
        const drawT = Math.min(1, age / 650);
        let left = total * drawT;
        context.save();
        context.globalAlpha = Math.max(0, Math.min(1, alpha));
        context.lineCap = "round";
        context.lineJoin = "round";
        context.beginPath();
        context.moveTo(closed[0][0] * width, closed[0][1] * height);
        for (let index = 1; index < closed.length; index += 1) {
          if (left <= 0) break;
          const take = Math.min(1, left / Math.max(0.001, lengths[index - 1]));
          const x0 = closed[index - 1][0] * width;
          const y0 = closed[index - 1][1] * height;
          const x1 = closed[index][0] * width;
          const y1 = closed[index][1] * height;
          context.lineTo(x0 + (x1 - x0) * take, y0 + (y1 - y0) * take);
          left -= lengths[index - 1];
        }
        const ink = context.createLinearGradient(0, 0, width, height);
        ink.addColorStop(0, "#7df5cf");
        ink.addColorStop(0.5, "#8fc7ff");
        ink.addColorStop(1, "#c9a8ff");
        context.shadowColor = "rgba(143,199,255,0.85)";
        context.shadowBlur = 18;
        context.strokeStyle = ink;
        context.lineWidth = 5;
        context.stroke();
        context.shadowBlur = 0;
        context.lineWidth = 1.6;
        context.strokeStyle = "rgba(255,255,255,0.85)";
        context.stroke();
        context.restore();
      }
      return lassos.length > 0;
    };

    const frame = (now: number) => {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      const annotationsAlive = drawAnnotations(now);
      const lassosAlive = drawLassos(now);
      for (let index = marks.length - 1; index >= 0; index -= 1) {
        const mark = marks[index];
        const age = now - mark.born;
        if (age > LIFETIME) {
          marks.splice(index, 1);
          continue;
        }
        const inT = Math.min(1, age / 260);
        const outT = Math.max(0, (age - (LIFETIME - 620)) / 620);
        const alpha = ease(inT) * (1 - outT);
        const x = mark.x * width;
        const y = mark.y * height;
        const radius = (30 + 34 * ease(inT)) * (1 + 0.02 * Math.sin(age / 240));

        // A soft halo, then the ring: readable on a light page and a dark one.
        const halo = context.createRadialGradient(x, y, radius * 0.2, x, y, radius * 1.55);
        halo.addColorStop(0, `rgba(255, 214, 102, ${0.24 * alpha})`);
        halo.addColorStop(1, "rgba(255, 214, 102, 0)");
        context.fillStyle = halo;
        context.beginPath();
        context.arc(x, y, radius * 1.55, 0, Math.PI * 2);
        context.fill();

        context.strokeStyle = `rgba(255, 214, 102, ${alpha})`;
        context.lineWidth = 3;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.stroke();

        if (mark.label) {
          context.font = "600 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
          const label = mark.label.slice(0, 40);
          const textWidth = context.measureText(label).width;
          const boxW = textWidth + 20;
          const boxH = 28;
          const boxX = Math.min(Math.max(8, x - boxW / 2), width - boxW - 8);
          const boxY = y + radius + 10 + boxH > height ? y - radius - 10 - boxH : y + radius + 10;
          context.fillStyle = `rgba(12, 12, 11, ${0.92 * alpha})`;
          context.beginPath();
          if (typeof context.roundRect === "function") {
            context.roundRect(boxX, boxY, boxW, boxH, 8);
          } else {
            context.rect(boxX, boxY, boxW, boxH);
          }
          context.fill();
          context.strokeStyle = `rgba(255, 214, 102, ${0.5 * alpha})`;
          context.lineWidth = 1;
          context.stroke();
          context.fillStyle = `rgba(255, 232, 168, ${alpha})`;
          context.fillText(label, boxX + 10, boxY + 18.5);
        }
      }

      drawCursor(now);
      const activationAlive = drawActivation(now);

      const cursorAlive = cursor !== null;
      if (marks.length || cursorAlive || annotationsAlive || lassosAlive || activationAlive) {
        raf = window.requestAnimationFrame(frame);
      } else {
        running = false;
      }
    };

    const start = () => {
      if (!running) {
        running = true;
        raf = window.requestAnimationFrame(frame);
      }
    };

    const push = (event: Event) => {
      const detail = (event as CustomEvent<{ x?: number; y?: number; label?: string }>).detail;
      const x = Number(detail?.x);
      const y = Number(detail?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      marks.push({
        x: Math.min(1, Math.max(0, x)),
        y: Math.min(1, Math.max(0, y)),
        label: detail?.label,
        born: performance.now(),
      });
      start();
    };

    const pushCursor = (event: Event) => {
      const detail = (
        event as CustomEvent<{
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
        }>
      ).detail;
      if (!detail) return;
      const reducedMotion =
        detail.reducedMotion === true ||
        document.documentElement.classList.contains("reduce-motion") ||
        Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      pushAgentCursor(detail, width, height, reducedMotion);
      if (detail.hide || !agentCursorVisible()) {
        cursor = null;
        if (detail.hide) resetAgentCursor();
        start();
        return;
      }
      const x = Number(detail.x);
      const y = Number(detail.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const now = performance.now();
      const nextX = Math.min(1, Math.max(0, x));
      const nextY = Math.min(1, Math.max(0, y));
      const previous = cursor;
      // A step under about 8 px on a 1000 px screen is the same spot, so it
      // must not replay the flight.
      const moved = Boolean(
        previous &&
          (Math.abs(previous.x - nextX) > 0.008 || Math.abs(previous.y - nextY) > 0.008),
      );
      cursor = {
        x: nextX,
        y: nextY,
        fromX: moved && previous ? previous.x : nextX,
        fromY: moved && previous ? previous.y : nextY,
        label: detail.label,
        key: detail.key,
        born: now,
        downAt: detail.down ? now : cursor?.downAt ?? 0,
      };
      start();
    };

    /**
     * Accepts `{ clear?: boolean, marks?: AnnotationMark[] }`. A mark with the
     * same id replaces the earlier one, so a repeated send after the overlay
     * opens never draws twice.
     */
    const pushActivation = (event: Event) => {
      const detail = (event as CustomEvent<{ x?: number; y?: number; kind?: string }>).detail;
      if (!detail || typeof detail !== "object") return;
      // The sender repeats the event shortly after opening the overlay; do not
      // restart the heartbeat when the same pulse arrives twice.
      if (activation && performance.now() - activation.born < 1_400) return;
      const x = Number(detail.x);
      const y = Number(detail.y);
      activation = {
        x: Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0.5,
        y: Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : 0.5,
        kind: typeof detail.kind === "string" ? detail.kind : "wake",
        born: performance.now(),
      };
      followRealPointer();
      start();
    };

    const pushLasso = (event: Event) => {
      const detail = (event as CustomEvent<{ points?: unknown }>).detail;
      const raw = Array.isArray(detail?.points) ? detail.points : [];
      const points: Array<[number, number]> = [];
      for (const entry of raw) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const x = Number(entry[0]);
        const y = Number(entry[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        points.push([Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]);
      }
      if (points.length < 2) return;
      const duplicate = lassos.some(
        (lasso) =>
          performance.now() - lasso.born < 1_500 &&
          lasso.points.length === points.length &&
          lasso.points[0][0] === points[0][0] &&
          lasso.points[0][1] === points[0][1],
      );
      if (duplicate) return;
      lassos.push({ points, born: performance.now() });
      start();
    };

    const pushAnnotations = (event: Event) => {
      const detail = (
        event as CustomEvent<{ clear?: boolean; marks?: unknown }>
      ).detail;
      if (!detail || typeof detail !== "object") return;
      if (detail.clear) {
        annotations.length = 0;
        start();
        return;
      }
      const incoming = Array.isArray(detail.marks) ? detail.marks : [];
      if (!incoming.length) return;
      const now = performance.now();
      for (const raw of incoming) {
        annotationSeq += 1;
        const mark = normalizeMark(raw, `ann-${annotationSeq}`, now);
        if (!mark) continue;
        const existing = annotations.findIndex((entry) => entry.id === mark.id);
        if (existing >= 0) annotations.splice(existing, 1);
        annotations.push(mark);
      }
      while (annotations.length > MAX_ANNOTATIONS) annotations.shift();
      start();
    };

    // The overlay is driven from the screen card, and also from this window's
    // own event bus so it works whichever side sends.
    const listeners: Array<() => void> = [];
    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        listeners.push(
          await listen<{ x: number; y: number; label?: string }>("lantas:pointer", (event) => {
            const custom = new CustomEvent("lantas:pointer", { detail: event.payload });
            window.dispatchEvent(custom);
          }),
        );
        listeners.push(
          await listen<Record<string, unknown>>("lantas:screen-cursor", (event) => {
            const custom = new CustomEvent("lantas:screen-cursor", { detail: event.payload });
            window.dispatchEvent(custom);
          }),
        );
        listeners.push(
          await listen<Record<string, unknown>>("lantas:screen-annotation", (event) => {
            const custom = new CustomEvent("lantas:screen-annotation", { detail: event.payload });
            window.dispatchEvent(custom);
          }),
        );
        listeners.push(
          await listen<Record<string, unknown>>("lantas:screen-activation", (event) => {
            const custom = new CustomEvent("lantas:screen-activation", { detail: event.payload });
            window.dispatchEvent(custom);
          }),
        );
        listeners.push(
          await listen<Record<string, unknown>>("lantas:screen-lasso", (event) => {
            const custom = new CustomEvent("lantas:screen-lasso", { detail: event.payload });
            window.dispatchEvent(custom);
          }),
        );
      } catch {
        /* not running inside the app shell */
      }
    })();
    window.addEventListener("lantas:pointer", push);
    window.addEventListener("lantas:screen-cursor", pushCursor);
    window.addEventListener("lantas:screen-annotation", pushAnnotations);
    window.addEventListener("lantas:screen-activation", pushActivation);
    window.addEventListener("lantas:screen-lasso", pushLasso);

    return () => {
      window.cancelAnimationFrame(raf);
      if (followTimer !== undefined) window.clearTimeout(followTimer);
      window.removeEventListener("resize", resize);
      window.removeEventListener("lantas:pointer", push);
      window.removeEventListener("lantas:screen-cursor", pushCursor);
      window.removeEventListener("lantas:screen-annotation", pushAnnotations);
      window.removeEventListener("lantas:screen-activation", pushActivation);
      window.removeEventListener("lantas:screen-lasso", pushLasso);
      for (const off of listeners) off();
      document.documentElement.classList.remove("is-overlay");
      document.body.classList.remove("is-overlay");
    };
  }, []);

  return <canvas className="screen-overlay-canvas" ref={canvasRef} aria-hidden="true" />;
}
