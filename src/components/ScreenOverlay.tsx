import { useEffect, useRef } from "react";
import { AVATARS } from "../lib/mascot";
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
 * apps without taking a single click. Marks fade on their own; the blue Lantas
 * pointer follows the real pointer while the screen card controls the Mac.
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
// The pointer is the only sign of what the screen agent is doing. It used to
// vanish after 3.2s, mid-task, which made a slow step look like a failure.
const CURSOR_LIFETIME = 12_000;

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

    const drawCursor = (now: number, legacy = false) => {
      if (!cursor) return;
      if (!legacy) {
        // Cua-style planned arc, idle float, glow, trail, magnet, ripple and
        // squish, drawn from a timeline instead of a simple eased line.
        if (!drawAgentCursor(context, now, width, height)) cursor = null;
        return;
      }
      const age = now - cursor.born;
      if (age > CURSOR_LIFETIME) {
        cursor = null;
        return;
      }
      const fadeOut = Math.max(0, (age - (CURSOR_LIFETIME - 520)) / 520);
      const alpha = 1 - fadeOut;
      // The pointer flies to where it is going instead of teleporting. This is
      // the move that makes a step readable: the user sees the spot it left
      // and the spot it picked, in one motion.
      const flight = Math.min(1, age / 480);
      const eased = ease(flight);
      const targetX = cursor.x * width;
      const targetY = cursor.y * height;
      const startX = cursor.fromX * width;
      const startY = cursor.fromY * height;
      const x = startX + (targetX - startX) * eased;
      const y = startY + (targetY - startY) * eased;
      const avatar = AVATARS.cloud;

      // A soft blue halo so the pointer reads on dark and light windows.
      const halo = context.createRadialGradient(x, y, 2, x, y, 54);
      halo.addColorStop(0, `rgba(76, 140, 255, ${0.4 * alpha})`);
      halo.addColorStop(1, "rgba(76, 140, 255, 0)");
      context.fillStyle = halo;
      context.beginPath();
      context.arc(x, y, 54, 0, Math.PI * 2);
      context.fill();

      // A thin thread marks the path while it flies, so the move is followed
      // with the eye rather than discovered at the end.
      if (flight < 1) {
        context.beginPath();
        context.moveTo(startX, startY);
        context.lineTo(x, y);
        context.lineWidth = 1.6;
        context.strokeStyle = `rgba(120, 178, 255, ${0.4 * alpha * (1 - flight)})`;
        context.stroke();
      }

      // A slow breathing ring says “still working” without moving the pointer.
      const breath = 1 + Math.sin(now / 340) * 0.07;
      context.beginPath();
      context.arc(x, y, 24 * breath, 0, Math.PI * 2);
      context.lineWidth = 1.3;
      context.strokeStyle = `rgba(120, 178, 255, ${0.45 * alpha})`;
      context.stroke();

      // The lasso. It draws itself around the spot in one sweep after the
      // pointer lands, the way a hand circles something on a screen. One
      // clear ring is the difference between "it clicked here" and "look
      // here".
      const lasso = Math.min(1, Math.max(0, (age - 380) / 760));
      if (lasso > 0) {
        const sweep = Math.PI * 1.85;
        const settled = lasso >= 1;
        context.save();
        context.translate(targetX, targetY);
        context.rotate(-0.42);
        context.beginPath();
        // It draws itself once, then stays as the mark on the target: a full
        // soft ellipse while the pointer is there.
        context.ellipse(
          0,
          0,
          31,
          23,
          0,
          -Math.PI / 2,
          -Math.PI / 2 + (settled ? Math.PI * 2 : sweep * ease(lasso)),
        );
        context.lineWidth = settled ? 1.6 : 2.2;
        context.strokeStyle = `rgba(255, 214, 102, ${(settled ? 0.4 : 0.95) * alpha})`;
        context.stroke();
        context.restore();
      }

      // The pointer is the Lantas avatar: the same cloud mascot as the app.
      // It bobs while it works, squashes on a click, blinks, and smiles wider
      // once the step lands on its target.
      const bob = Math.sin(now / 300) * 2.2;
      const press = cursor.downAt && now - cursor.downAt < 170 ? 0.92 : 1;
      const look = Math.sin(flight * Math.PI) * 7;
      const blink = (now + 400) % 3400 < 150 ? 0.16 : 1;
      const landed = lasso >= 1;
      context.save();
      context.globalAlpha = alpha;
      context.translate(x, y + bob);
      context.scale((46 / 272) * press, (46 / 272) * press);
      context.translate(-249.5, -158);
      // Soft shadow under the body.
      context.save();
      context.translate(13, 5);
      context.fillStyle = "rgba(6, 10, 20, 0.32)";
      context.fill(new Path2D(avatar.body));
      context.restore();
      // Cloud body in soft Lantas blue, with a crisp outline for any wallpaper.
      const body = new Path2D(avatar.body);
      const fill = context.createLinearGradient(100, 80, 140, 220);
      fill.addColorStop(0, "#f4f8ff");
      fill.addColorStop(1, "#b7d0ff");
      context.fillStyle = fill;
      context.fill(body);
      context.lineWidth = 8;
      context.lineJoin = "round";
      context.strokeStyle = "#4c8cff";
      context.stroke(body);
      // Eyes with a small highlight; they squint on a click and look ahead.
      for (const [ex, ey] of avatar.eyes) {
        context.fillStyle = "#14223d";
        context.beginPath();
        context.ellipse(ex + look, ey + 2, 11, 15 * blink, 0, 0, Math.PI * 2);
        context.fill();
        if (blink > 0.5) {
          context.fillStyle = "rgba(255, 255, 255, 0.9)";
          context.beginPath();
          context.arc(ex + look + 3.4, ey - 4, 3.8, 0, Math.PI * 2);
          context.fill();
        }
      }
      // Mouth: a small smile that opens wider when the click lands.
      const [mx, my] = avatar.mouth;
      context.beginPath();
      if (landed) {
        context.fillStyle = "#14223d";
        context.ellipse(mx + look * 0.4, my + 2, 13, 9, 0, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = "#ff8fa8";
        context.beginPath();
        context.ellipse(mx + look * 0.4, my + 6, 7, 4.5, 0, 0, Math.PI * 2);
        context.fill();
      } else {
        context.arc(mx + look * 0.4, my - 8, 12, 0.18 * Math.PI, 0.82 * Math.PI);
        context.lineWidth = 7;
        context.lineCap = "round";
        context.strokeStyle = "#14223d";
        context.stroke();
      }
      context.restore();
      context.globalAlpha = 1;

      // A click leaves a short blue ripple where it landed.
      const clickAge = now - cursor.downAt;
      if (cursor.downAt && clickAge < 620) {
        const t = clickAge / 620;
        context.beginPath();
        context.arc(x, y, 12 + 34 * ease(t), 0, Math.PI * 2);
        context.lineWidth = 2.5 * (1 - t);
        context.strokeStyle = `rgba(92, 160, 255, ${0.85 * (1 - t)})`;
        context.stroke();
      }

      const label = [cursor.key, cursor.label].filter(Boolean).join(" ") || "Lantas";
      context.font = "600 11px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
      const text = label.slice(0, 48);
      const textWidth = context.measureText(text).width;
      const boxW = textWidth + 18;
      const boxH = 23;
      const boxX = Math.min(Math.max(8, x + 22), width - boxW - 8);
      const boxY = y + 30 + boxH > height ? y - 30 - boxH : y + 30;
      context.fillStyle = `rgba(12, 20, 38, ${0.9 * alpha})`;
      context.beginPath();
      if (typeof context.roundRect === "function") {
        context.roundRect(boxX, boxY, boxW, boxH, 7);
      } else {
        context.rect(boxX, boxY, boxW, boxH);
      }
      context.fill();
      context.strokeStyle = `rgba(92, 160, 255, ${0.65 * alpha})`;
      context.lineWidth = 1;
      context.stroke();
      context.fillStyle = `rgba(214, 231, 255, ${alpha})`;
      context.fillText(text, boxX + 9, boxY + 15);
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
     * Wake animation: a soft heartbeat across the whole screen and a gradient
     * pointer at the user's own cursor (the OpenClicky activation feel).
     */
    const drawActivation = (now: number): boolean => {
      if (!activation) return false;
      const age = now - activation.born;
      const LIFE = 1_700;
      if (age > LIFE) {
        activation = null;
        return false;
      }
      const t = age / LIFE;
      const cx = activation.x * width;
      const cy = activation.y * height;
      const easeOut = (value: number) => 1 - Math.pow(1 - value, 3);
      const beat = (start: number) => {
        const local = Math.min(1, Math.max(0, (t - start) / 0.3));
        return local <= 0 || local >= 1 ? 0 : (1 - local) * Math.exp(-2.2 * local) * 2.4;
      };
      const pulse = Math.min(1.5, beat(0.02) + beat(0.24));
      context.save();
      // Full-screen heartbeat tint plus a glowing gradient frame.
      context.fillStyle = `rgba(120, 200, 255, ${0.1 * pulse})`;
      context.fillRect(0, 0, width, height);
      const edge = context.createLinearGradient(0, 0, width, height);
      edge.addColorStop(0, `rgba(125,245,207,${0.55 * pulse})`);
      edge.addColorStop(0.5, `rgba(143,199,255,${0.55 * pulse})`);
      edge.addColorStop(1, `rgba(201,168,255,${0.55 * pulse})`);
      context.strokeStyle = edge;
      context.lineWidth = 9 + 9 * pulse;
      context.shadowColor = "rgba(143,199,255,0.85)";
      context.shadowBlur = 34 * pulse;
      context.beginPath();
      if (typeof context.roundRect === "function") {
        context.roundRect(5, 5, Math.max(0, width - 10), Math.max(0, height - 10), 22);
        context.stroke();
      } else {
        context.strokeRect(5, 5, Math.max(0, width - 10), Math.max(0, height - 10));
      }
      context.restore();
      // Expanding rings leave the cursor on each beat.
      for (const offset of [0.02, 0.22, 0.42]) {
        const local = (t - offset) / 0.5;
        if (local <= 0 || local >= 1) continue;
        const radius = 18 + easeOut(local) * Math.min(width, height) * 0.34;
        const alpha = (1 - local) * 0.55;
        const ring = context.createRadialGradient(cx, cy, 0, cx, cy, radius);
        ring.addColorStop(0, "rgba(143,199,255,0)");
        ring.addColorStop(0.72, `rgba(143,199,255,${alpha})`);
        ring.addColorStop(1, "rgba(201,168,255,0)");
        context.strokeStyle = ring;
        context.lineWidth = 3;
        context.beginPath();
        context.arc(cx, cy, radius, 0, Math.PI * 2);
        context.stroke();
      }
      // The pointer itself becomes a gradient cursor for a moment.
      const fade = 1 - Math.max(0, (age - (LIFE - 380)) / 380);
      const press = 1 + 0.12 * Math.sin(Math.min(1, age / 120) * Math.PI);
      context.save();
      context.globalAlpha = Math.max(0, Math.min(1, fade));
      context.translate(cx, cy);
      context.scale(press, press);
      context.shadowColor = "rgba(125,245,207,0.9)";
      context.shadowBlur = 8 + 22 * pulse;
      if (typeof context.createConicGradient === "function") {
        const conic = context.createConicGradient(age / 900, 0, 0);
        conic.addColorStop(0, "#7df5cf");
        conic.addColorStop(0.35, "#8fc7ff");
        conic.addColorStop(0.7, "#c9a8ff");
        conic.addColorStop(1, "#ff9ad5");
        context.strokeStyle = conic;
        context.lineWidth = 3.5;
        context.beginPath();
        context.arc(0, 0, 23 + 5 * pulse, 0, Math.PI * 2);
        context.stroke();
      }
      const arrow = new Path2D();
      arrow.moveTo(-2, -2);
      arrow.lineTo(-2, 26);
      arrow.lineTo(6, 19);
      arrow.lineTo(12, 32);
      arrow.lineTo(17, 29.5);
      arrow.lineTo(11, 17);
      arrow.lineTo(21, 17);
      arrow.closePath();
      const pointer = context.createLinearGradient(-4, -4, 22, 30);
      pointer.addColorStop(0, "#7df5cf");
      pointer.addColorStop(0.5, "#8fc7ff");
      pointer.addColorStop(1, "#c9a8ff");
      context.lineJoin = "round";
      context.lineWidth = 3;
      context.strokeStyle = "rgba(8,14,24,0.92)";
      context.stroke(arrow);
      context.shadowBlur = 0;
      context.fillStyle = pointer;
      context.fill(arrow);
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
