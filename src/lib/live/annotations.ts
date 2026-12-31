/**
 * Desktop annotations: geometry and placement for the marks that point at a
 * control or draw attention to a spot on the screen.
 *
 * Adapted from OpenSkydive (MIT, Copyright (c) 2026 Nafis Faysal)
 *   Sources/OpenSkydive/AnnotationLayout.swift
 *   Sources/OpenSkydive/Overlay.swift
 * and Opensky (MIT, Copyright (c) 2026 Saad Kamal and Opensky contributors)
 *   app/overlay.js
 *   app/label.js
 * See THIRD_PARTY_NOTICES.md.
 *
 * All mark coordinates are fractions (0..1) of the overlay viewport, with the
 * origin at the top left. The helpers here turn them into pixels for a canvas
 * and keep the callouts readable on a crowded screen.
 */

export type AnnotationKind = "circle" | "box" | "arrow" | "point" | "note";

export interface AnnotationTarget {
  /** Centre of the target, as a fraction of the viewport width (0..1). */
  x: number;
  /** Centre of the target, as a fraction of the viewport height (0..1). */
  y: number;
  /** Width of the target box as a fraction of the viewport, when known. */
  w?: number;
  /** Height of the target box as a fraction of the viewport, when known. */
  h?: number;
  label?: string;
}

export interface AnnotationMark {
  id: string;
  kind: AnnotationKind;
  start?: AnnotationTarget;
  end?: AnnotationTarget;
  text?: string;
  color?: "mint" | "violet" | "orange" | "blue" | "red";
  review?: boolean;
  born?: number;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Ink colours from OpenSkydive's Theme (mint is the default), plus Lantas blue. */
const COLORS: Record<string, string> = {
  mint: "#7DF5CF",
  violet: "#BCA8FF",
  orange: "#FFAD66",
  blue: "#4C8CFF",
  red: "#FFA6A1",
};

/** The colour for a mark, falling back to OpenSkydive's mint. */
export function markColor(color?: string): string {
  return (color && COLORS[color]) || COLORS.mint;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function intersect(a: PixelRect, b: PixelRect): PixelRect {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return {
    x: left,
    y: top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  };
}

/** An edge-clipped ring can have zero width or height; this keeps its centre. */
function safeHalf(value: number): number {
  return Math.max(Math.abs(value) / 2, 0.001);
}

/** Centre of a target in overlay pixels. */
export function pointFor(
  target: AnnotationTarget,
  width: number,
  height: number,
): { x: number; y: number } {
  return { x: target.x * width, y: target.y * height };
}

/**
 * Port of AnnotationLayout.ring(for:). A point target (no width or height)
 * becomes a 2 px box, then the box grows to a minimum radius around its
 * centre and is clamped to the viewport inset by 3 px.
 */
export function ringFor(
  target: AnnotationTarget,
  width: number,
  height: number,
  compact = false,
): PixelRect {
  const point = pointFor(target, width, height);
  const localWidth = target.w !== undefined && Number.isFinite(target.w) && target.w > 0 ? target.w * width : 2;
  const localHeight = target.h !== undefined && Number.isFinite(target.h) && target.h > 0 ? target.h * height : 2;
  const local: PixelRect = {
    x: point.x - localWidth / 2,
    y: point.y - localHeight / 2,
    w: localWidth,
    h: localHeight,
  };
  const padding = compact ? 4 : 9;
  const radius = compact ? 10 : 16;
  const growX = Math.max(padding, radius - local.w / 2);
  const growY = Math.max(padding, radius - local.h / 2);
  const expanded: PixelRect = {
    x: local.x - growX,
    y: local.y - growY,
    w: local.w + growX * 2,
    h: local.h + growY * 2,
  };
  const bounds: PixelRect = {
    x: 3,
    y: 3,
    w: Math.max(0, width - 6),
    h: Math.max(0, height - 6),
  };
  return intersect(expanded, bounds);
}

/**
 * Connect shapes at their boundaries so a line never runs through the text.
 * Port of AnnotationLayout.edge(of:toward:).
 */
export function edgeOf(
  rect: PixelRect,
  toward: { x: number; y: number },
): { x: number; y: number } {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  const factor = Math.max(
    Math.abs(dx) / safeHalf(rect.w),
    Math.abs(dy) / safeHalf(rect.h),
    1,
  );
  return { x: cx + dx / factor, y: cy + dy / factor };
}

function rectsOverlap(a: PixelRect, b: PixelRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Port of AnnotationLayout.callout(size:anchor:avoiding:visible:). Try the
 * four sides around the anchor before shifting along each side, and keep the
 * least crowded spot that stays inside the viewport.
 */
export function callout(
  size: { w: number; h: number },
  anchor: PixelRect | null,
  avoiding: PixelRect[],
  width: number,
  height: number,
  compact = false,
): PixelRect {
  const inset = compact ? 5 : 12;
  const gap = compact ? 10 : 18;
  const areaX = inset;
  const areaY = inset;
  const areaW = Math.max(0, width - inset * 2);
  const areaH = Math.max(0, height - inset * 2);
  const boxW = Math.min(areaW, Math.max(0, size.w));
  const boxH = Math.min(areaH, Math.max(0, size.h));
  const origin = anchor ?? {
    x: areaX + areaW / 2,
    y: areaY + areaH / 2,
    w: 0,
    h: 0,
  };

  let best: PixelRect = { x: areaX, y: areaY, w: boxW, h: boxH };
  let cost = Number.POSITIVE_INFINITY;

  const consider = (x: number, y: number) => {
    const frame: PixelRect = {
      x: clamp(x, areaX, areaX + areaW - boxW),
      y: clamp(y, areaY, areaY + areaH - boxH),
      w: boxW,
      h: boxH,
    };
    const padded: PixelRect = {
      x: frame.x - 3,
      y: frame.y - 3,
      w: frame.w + 6,
      h: frame.h + 6,
    };
    let score = 0;
    if (anchor && rectsOverlap(anchor, padded)) score = areaW * areaH;
    for (const other of avoiding) {
      const overlap = intersect(padded, other);
      if (overlap.w > 0 && overlap.h > 0) score += overlap.w * overlap.h;
    }
    if (score < cost) {
      cost = score;
      best = frame;
    }
  };

  const x = origin.x + origin.w / 2 - boxW / 2;
  const y = origin.y + origin.h / 2 - boxH / 2;
  for (const offset of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const row = y + offset * (boxH + 8);
    if (anchor === null) consider(x, row);
    consider(origin.x + origin.w + gap, row);
    consider(origin.x - gap - boxW, row);
    const column = x + offset * (boxW + 8);
    consider(column, origin.y + origin.h + gap);
    consider(column, origin.y - gap - boxH);
    if (cost === 0) break;
  }
  return best;
}

/** The triangle points of an arrowhead, tip first. */
export function arrowHead(
  from: { x: number; y: number },
  to: { x: number; y: number },
  size = 13,
): Array<[number, number]> {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = 0.56;
  const left: [number, number] = [
    to.x - size * Math.cos(angle - spread),
    to.y - size * Math.sin(angle - spread),
  ];
  const right: [number, number] = [
    to.x - size * Math.cos(angle + spread),
    to.y - size * Math.sin(angle + spread),
  ];
  return [
    [to.x, to.y],
    left,
    right,
  ];
}

function clampEdge(value: number, max: number): number {
  return Math.max(8, Math.min(value, max - 8));
}

/**
 * Port of opensky's placeLabel: keep a label above the point, drop it below
 * near the top edge, and hold it 8 px inside the viewport.
 */
export function placeLabel(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
  offset = 32,
): { left: number; top: number; below: boolean } {
  const below = y < h + offset + 8 && y < height / 2;
  const left = clampEdge(x - w / 2, Math.max(8, width - w));
  const top = clampEdge(below ? y + offset : y - offset - h, Math.max(8, height - h));
  return { left, top, below };
}
