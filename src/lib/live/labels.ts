/**
 * Scene labels, target matching and pointing for the Live agent.
 *
 * Adapted from Opensky (MIT, Copyright (c) 2026 Saad Kamal and Opensky
 * contributors), app/pointing.js (matchLabel), and from OpenSkydive (MIT,
 * Copyright (c) 2026 Nafis Faysal), Sources/OpenSkydive/Domain.swift
 * (String.searchKey, Scene.find, Scene.descriptionForModel, Scene.resolve).
 * See THIRD_PARTY_NOTICES.md.
 */

import type { ScreenRect, ScreenTree } from "../screenControl";

/** A visible control the agent can name. x, y, w and h are global screen points. */
export interface LiveTarget {
  id: number;
  label: string;
  role?: string;
  ref?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * OpenSkydive's searchKey: fold case and diacritics, split on punctuation and
 * whitespace, and join the words with single spaces. "What’s New?" and
 * "whats new" land on the same key.
 */
export function wordKey(text: string): string {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s]+/gu, " ")
    .trim();
}

function cleanLabel(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, 90);
}

/**
 * Turns an accessibility tree into numbered targets. Only elements with a
 * readable label and a real size are kept, duplicates on the same rounded
 * rectangle are dropped, and ids run 1..n in tree order.
 */
export function targetsFromTree(tree: ScreenTree | null | undefined): LiveTarget[] {
  if (!tree || !Array.isArray(tree.elements)) return [];
  const targets: LiveTarget[] = [];
  const seen = new Set<string>();
  for (const element of tree.elements) {
    if (!element) continue;
    const title = cleanLabel(element.title);
    const label = title || cleanLabel(element.value);
    if (!label) continue;
    const x = Number(element.x);
    const y = Number(element.y);
    const w = Number(element.w);
    const h = Number(element.h);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) continue;
    if (w <= 1 || h <= 1) continue;
    const key = `${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}|${label.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const target: LiveTarget = {
      id: targets.length + 1,
      label,
      x,
      y,
      w,
      h,
    };
    const role = typeof element.role === "string" ? element.role.trim() : "";
    if (role) target.role = role;
    const ref = typeof element.ref === "string" ? element.ref.trim() : "";
    if (ref) target.ref = ref;
    targets.push(target);
  }
  return targets;
}

/**
 * OpenSkydive's Scene.find: an exact key match wins; otherwise a substring
 * match is used. Zero matches and several matches are both errors, because a
 * wrong guess is worse than asking for a clearer name.
 */
export function findTarget(targets: LiveTarget[], name: string): { target?: LiveTarget; error?: string } {
  const query = wordKey(name);
  if (!query) return { error: "Name a visible label." };
  const exact = targets.filter((target) => wordKey(target.label) === query);
  const candidates = exact.length
    ? exact
    : targets.filter((target) => wordKey(target.label).includes(query));
  if (candidates.length === 0) {
    return {
      error: `I couldn’t see “${String(name).trim()}”. Try its exact label, or scroll it into view.`,
    };
  }
  if (candidates.length > 1) {
    return {
      error: `I found ${candidates.length} matches for “${String(name).trim()}”. Use a longer label or a location.`,
    };
  }
  return { target: candidates[0] };
}

function clampGrid(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1000, Math.max(0, value));
}

/**
 * One line per target: `<id> @<x>,<y> <label>`, where x and y are the centre
 * on a 0..1000 grid. Pass the full display rect as `screen` so the grid
 * matches `gridPoint`. Without it, the grid is taken over the smallest rect
 * with its origin at 0,0 that holds every target.
 */
export function describeTargets(targets: LiveTarget[], limit = 85, screen?: ScreenRect): string {
  if (!Array.isArray(targets) || targets.length === 0) return "";
  let frame = screen;
  if (
    !frame ||
    !Number.isFinite(frame.x) ||
    !Number.isFinite(frame.y) ||
    !Number.isFinite(frame.width) ||
    !Number.isFinite(frame.height) ||
    frame.width < 1 ||
    frame.height < 1
  ) {
    let maxX = 0;
    let maxY = 0;
    for (const target of targets) {
      maxX = Math.max(maxX, target.x + target.w);
      maxY = Math.max(maxY, target.y + target.h);
    }
    frame = { x: 0, y: 0, width: Math.max(1, maxX), height: Math.max(1, maxY) };
  }
  const count = Math.max(0, Math.floor(limit));
  const lines: string[] = [];
  for (const target of targets.slice(0, count)) {
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    const gx = clampGrid(Math.round((1000 * (cx - frame.x)) / Math.max(1, frame.width)));
    const gy = clampGrid(Math.round((1000 * (cy - frame.y)) / Math.max(1, frame.height)));
    lines.push(`${target.id} @${gx},${gy} ${target.label.slice(0, 84)}`);
  }
  return Array.from(lines.join("\n")).slice(0, 3600).join("");
}

/** Centre of a target in global screen points. */
export function targetPoint(target: LiveTarget, screen: ScreenRect): { x: number; y: number } {
  void screen;
  return { x: target.x + target.w / 2, y: target.y + target.h / 2 };
}

/**
 * Freefall element table lines: `#2 button "Search" @734,144`, where the
 * point is the element centre in screenshot pixels. Element ids are the
 * target ids the parser resolves (#N) and the screen points are global.
 */
export function elementRows(targets: LiveTarget[], screen?: ScreenRect): Array<Record<string, any>> {
  const rows: Array<Record<string, any>> = [];
  for (const target of targets) {
    const role = String(target.role ?? "").replace(/^AX/, "").toLowerCase() || "element";
    const cx = Math.round(target.x + target.w / 2 - (screen?.x ?? 0));
    const cy = Math.round(target.y + target.h / 2 - (screen?.y ?? 0));
    rows.push({
      id: target.id,
      role,
      title: target.label,
      label: target.label,
      x: cx,
      y: cy,
      w: Math.round(target.w),
      h: Math.round(target.h),
      enabled: true,
      target: { x: target.x, y: target.y, w: target.w, h: target.h, label: target.label },
    });
  }
  return rows;
}

/** Freefall ElementTable.lines: compact prompt lines for the model. */
export function describeElements(targets: LiveTarget[], limit = 150, screen?: ScreenRect): string[] {
  const rows = elementRows(targets, screen).slice(0, Math.max(0, limit));
  return rows.map((row) => {
    const name = String(row.title ?? "").slice(0, 60);
    let line = `#${row.id} ${row.role}`;
    if (name) line += ` ${JSON.stringify(name)}`;
    return `${line} @${row.x},${row.y}`;
  });
}

/** The element table the line parser checks #N ids against. */
export function elementTable(targets: LiveTarget[], screen?: ScreenRect, name?: string): {
  table: string;
  get(n: number): Record<string, any> | null;
} {
  const rows = elementRows(targets, screen);
  const byId = new Map<number, Record<string, any>>();
  for (const row of rows) byId.set(Number(row.id), row);
  return {
    table: name ?? `targets-${Date.now().toString(36)}`,
    get(n: number) {
      return byId.get(n) ?? null;
    },
  };
}

/**
 * OpenSkydive's Scene.resolve: a 0..1000 grid point becomes a global screen
 * point over the display's bounds. Values outside the grid, or a display with
 * no size, are rejected rather than clamped to a wrong place.
 */
export function gridPoint(x: number, y: number, screen: ScreenRect): { x: number; y: number } {
  if (
    !screen ||
    !Number.isFinite(screen.x) ||
    !Number.isFinite(screen.y) ||
    !Number.isFinite(screen.width) ||
    !Number.isFinite(screen.height) ||
    screen.width < 1 ||
    screen.height < 1 ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    x > 1000 ||
    y < 0 ||
    y > 1000
  ) {
    throw new Error("The requested point is outside this display.");
  }
  // The result is inherently inside the screen: x=0 maps to the first pixel
  // and x=1000 to the last one (width - 1), as on the Mac adapter.
  const px = Math.min(screen.x + screen.width - 1, Math.max(screen.x, screen.x + (x / 1000) * (screen.width - 1)));
  const py = Math.min(screen.y + screen.height - 1, Math.max(screen.y, screen.y + (y / 1000) * (screen.height - 1)));
  return { x: px, y: py };
}

/** One OCR word box in image pixels, as emitted by Opensky's label worker. */
export interface LabelWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  confidence?: number;
  eol?: boolean;
}

/**
 * Opensky's matchLabel: accept only one complete, confident label, and never
 * guess between two. The match is returned as the centre of the word box in
 * image pixels. `confidence` defaults to 1 and `eol` is also inferred for the
 * final word, so a caller can pass plain boxes.
 */
export function matchSpokenLabel(
  words: LabelWord[],
  target: string,
  width: number,
  height: number,
): { x: number; y: number } | null {
  if (!Array.isArray(words) || words.length === 0) return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  const clean = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const name = clean(String(target ?? ""))
    .replace(/^(?:the )/, "")
    .replace(/ (?:button|tab|link)$/, "");
  if (name.length < 2 || /[^\x00-\x7f]/.test(String(target ?? ""))) return null;

  type Piece = { text: string; left: number; top: number; right: number; bottom: number; confidence: number };
  const matches: Array<{ x: number; y: number }> = [];
  let line: Piece[] = [];

  const finishLine = () => {
    if (line.length > 1 && line[0].confidence < 0.65 && /^(?:ii|ll|il|li|1)$/.test(line[0].text)) {
      line.shift();
    }
    if (
      line.length > 0 &&
      line.map((word) => word.text).join(" ") === name &&
      line.every((word) => word.confidence >= 0.78)
    ) {
      const rects = line;
      const left = rects[0].left;
      const right = rects[rects.length - 1].right;
      const top = Math.min(...rects.map((rect) => rect.top));
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      const gridX = Math.round((500 * (left + right)) / width);
      const gridY = Math.round((500 * (top + bottom)) / height);
      if (gridX >= 0 && gridX <= 1000 && gridY >= 0 && gridY <= 1000) {
        matches.push({
          x: Math.round((left + right) / 2),
          y: Math.round((top + bottom) / 2),
        });
      }
    }
    line = [];
  };

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    const eol = Boolean(word?.eol) || index === words.length - 1;
    if (!word || typeof word.text !== "string") {
      if (eol) line = [];
      continue;
    }
    if (
      !Number.isFinite(word.x) ||
      !Number.isFinite(word.y) ||
      !Number.isFinite(word.w) ||
      !Number.isFinite(word.h)
    ) {
      if (eol) line = [];
      continue;
    }
    const text = clean(word.text);
    if (text) {
      line.push({
        text,
        left: word.x,
        top: word.y,
        right: word.x + word.w,
        bottom: word.y + word.h,
        confidence:
          typeof word.confidence === "number" && Number.isFinite(word.confidence) ? word.confidence : 1,
      });
    }
    if (!eol) continue;
    finishLine();
  }

  return matches.length === 1 ? matches[0] : null;
}
