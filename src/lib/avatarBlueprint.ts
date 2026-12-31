/**
 * Validation for mascots designed by a model.
 *
 * A model is only ever trusted with a coarse ASCII mask, six-digit colours and
 * a few cell coordinates. Everything is clamped and checked here, so a bad
 * reply can never turn into arbitrary SVG, an enormous path or invisible ink.
 */

export interface AvatarBlueprint {
  name: string;
  /** Square-ish ASCII silhouette: `#` is body, `.` is empty. */
  rows: string[];
  body: string;
  ink: string;
  shadow: string;
  /** Eye centres in mask cell coordinates (column, row). */
  eyes?: [[number, number], [number, number]];
  /** Mouth centre in mask cell coordinates. */
  mouth?: [number, number];
  /** Eye and mouth size relative to the body cell. */
  featureScale: number;
}

export type BlueprintResult = AvatarBlueprint | { error: string };

const MIN = 8;
const MAX = 24;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizeHex(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  if (!HEX.test(withHash)) return fallback;
  if (withHash.length === 4) {
    return `#${withHash[1]}${withHash[1]}${withHash[2]}${withHash[2]}${withHash[3]}${withHash[3]}`.toLowerCase();
  }
  return withHash.toLowerCase();
}

function luminance(hex: string): number {
  const value = hex.slice(1);
  const rgb = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function shade(hex: string, amount: number): string {
  const value = hex.slice(1);
  const parts = [0, 2, 4].map((offset) => {
    const channel = parseInt(value.slice(offset, offset + 2), 16);
    return Math.round(Math.max(0, Math.min(255, channel * amount)))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${parts.join("")}`;
}

/** Pull the first JSON object out of a reply, fences and chatter included. */
export function extractJsonObject(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : text;
  const start = source.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

function normalizeRows(raw: unknown): string[] | { error: string } {
  let rows: string[];
  if (typeof raw === "string") {
    rows = raw.split(/\r?\n/).map((row) => row.trim());
  } else if (Array.isArray(raw)) {
    rows = raw.filter((row): row is string => typeof row === "string").map((row) => row.trim());
  } else {
    return { error: "the silhouette is missing" };
  }
  rows = rows.filter((row) => row.length > 0);
  if (rows.length < MIN || rows.length > MAX) {
    return { error: `the silhouette must have ${MIN}-${MAX} rows` };
  }
  rows = rows.map((row) => row.replace(/\s+/g, ""));
  const width = Math.max(...rows.map((row) => row.length));
  if (width < MIN || width > MAX) {
    return { error: `the silhouette must be ${MIN}-${MAX} cells wide` };
  }
  // Accept a few common "filled" characters so a stray X does not scrap a
  // good design. Anything that is not filled becomes empty.
  return rows.map((row) =>
    row
      .padEnd(width, ".")
      .replace(/[^#xX1█@]/g, ".")
      .replace(/[xX1█@]/g, "#"),
  );
}

function cellAt(rows: string[], [col, row]: [number, number]): boolean {
  return rows[row]?.[col] === "#";
}

/** Move a coordinate onto the nearest body cell, within two cells. */
function snap(rows: string[], point: [number, number]): [number, number] | null {
  const [col, row] = point;
  for (let radius = 0; radius <= 2; radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const next: [number, number] = [col + dx, row + dy];
        if (cellAt(rows, next)) return next;
      }
    }
  }
  return null;
}

function toPoint(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const col = Number(value[0]);
  const row = Number(value[1]);
  if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
  return [Math.round(col), Math.round(row)];
}

function bounds(rows: string[]) {
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  let filled = 0;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== "#") continue;
      filled += 1;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  });
  return { left, right, top, bottom, filled };
}

function autoFace(rows: string[]) {
  const { left, right, top, bottom } = bounds(rows);
  const midX = Math.round((left + right) / 2);
  const eyeY = Math.round(top + (bottom - top) * 0.42);
  const spread = Math.max(2, Math.round((right - left) * 0.17));
  const leftEye = snap(rows, [midX - spread, eyeY]) ?? ([midX - 1, eyeY] as [number, number]);
  const rightEye = snap(rows, [midX + spread, eyeY]) ?? ([midX + 1, eyeY] as [number, number]);
  const mouthY = Math.round(top + (bottom - top) * 0.68);
  const mouth = snap(rows, [midX, mouthY]) ?? ([midX, mouthY] as [number, number]);
  return { leftEye, rightEye, mouth };
}

function nameOf(value: unknown): string {
  const text =
    typeof value === "string"
      ? value
          .replace(/[^\p{L}\p{N} .'-]/gu, "")
          .replace(/\s+/g, " ")
          .trim()
      : "";
  return text.slice(0, 24) || "Custom";
}

/**
 * Validate a model's reply. Returns a blueprint that is safe to persist, or a
 * human-readable reason the reply could not be used.
 */
export function parseBlueprint(text: string): BlueprintResult {
  const json = extractJsonObject(text);
  if (!json) return { error: "the reply did not contain a JSON object" };
  let raw: any;
  try {
    raw = JSON.parse(json);
  } catch {
    return { error: "the reply was not valid JSON" };
  }
  if (!raw || typeof raw !== "object") return { error: "the reply was not an object" };

  const rows = normalizeRows(raw.rows);
  if (!Array.isArray(rows)) return rows;

  const { left, right, top, bottom, filled } = bounds(rows);
  if (filled < 16) return { error: "the silhouette was mostly empty" };
  if (right - left < 4 || bottom - top < 4) {
    return { error: "the silhouette was too thin to put a face on" };
  }
  if (filled > rows.length * rows[0].length * 0.82) {
    return { error: "the silhouette was a solid block" };
  }

  const auto = autoFace(rows);
  const rawEyes = Array.isArray(raw.eyes) ? raw.eyes : [];
  const eyeA = toPoint(rawEyes[0]);
  const eyeB = toPoint(rawEyes[1]);
  let eyes: [[number, number], [number, number]] = [auto.leftEye, auto.rightEye];
  if (eyeA && eyeB) {
    const snappedA = snap(rows, eyeA);
    const snappedB = snap(rows, eyeB);
    if (snappedA && snappedB) {
      const [first, second] =
        snappedA[0] <= snappedB[0] ? [snappedA, snappedB] : [snappedB, snappedA];
      if (second[0] - first[0] >= 2 && Math.abs(first[1] - second[1]) <= 2) {
        eyes = [first, second];
      }
    }
  }

  const rawMouth = toPoint(raw.mouth);
  const mouth = (rawMouth && snap(rows, rawMouth)) || auto.mouth;

  let body = normalizeHex(raw.body, "#e7e4da");
  let ink = normalizeHex(raw.ink, "#4c4b45");
  let shadow = normalizeHex(raw.shadow, shade(body, 0.82));
  if (Math.abs(luminance(body) - luminance(ink)) < 0.28) {
    ink = luminance(body) > 0.5 ? "#2b2a25" : "#f7f5ee";
  }
  if (Math.abs(luminance(body) - luminance(shadow)) < 0.06) {
    shadow = shade(body, luminance(body) > 0.5 ? 0.8 : 1.15);
    if (!HEX.test(shadow)) shadow = "#8b887e";
  }

  const scale = Number(raw.featureScale);
  const featureScale = Number.isFinite(scale) ? Math.min(0.6, Math.max(0.35, scale)) : 0.5;

  return {
    name: nameOf(raw.name),
    rows,
    body,
    ink,
    shadow,
    eyes,
    mouth,
    featureScale,
  };
}

export const BLUEPRINT_SYSTEM = `You design tiny pixel mascots for Lantas, a coding app.
Return exactly one JSON object and nothing else. No markdown fence, no commentary.

This is the exact shape of a valid answer:
{
  "name": "Pip",
  "rows": [
    "................", "................", ".....######.....", "...##########...",
    "..############..", "..############..", ".##############.", ".##############.",
    ".##############.", ".##############.", "..############..", "..############..",
    "...##########...", "....########....", "................", "................"
  ],
  "body": "#e9e6dc",
  "ink": "#4a4a44",
  "shadow": "#c9c5b8",
  "eyes": [[6, 7], [10, 7]],
  "mouth": [8, 10],
  "featureScale": 0.5
}

Rules:
- "rows" must contain exactly 16 strings of exactly 16 characters: "#" for the body, "." for empty space. Draw a different character than the example.
- Draw one connected, centred character with at least one empty row and column of padding. It must read as the thing the brief or picture asks for: an animal, robot, ghost, object or creature. No letters, words or logos.
- Fill the head/body where the face goes. "eyes" are the centres of the two eyes as [column, row] cells: level, inside the body, 2-6 cells apart, usually around row 7. "mouth" is [column, row], 2-4 rows below the eyes and inside the body.
- "featureScale" is between 0.35 and 0.6 and sets how large the eyes and mouth are.
- "body", "ink" and "shadow" are six-digit hex colours chosen from the reference picture and brief. Ink must contrast strongly with the body; shadow is a darker or lighter version of the body.
- "name" is 1-18 characters, no punctuation except spaces, '-' and '.'.
- If the brief is vague, choose something friendly, simple and clearly readable at 32 pixels.`;

export function blueprintBrief(prompt: string, hasImage: boolean): string {
  const brief = prompt.trim();
  const base = brief
    ? `Make a mascot: ${brief}`
    : "Make a friendly mascot that fits a calm, minimal coding app.";
  return hasImage
    ? `${base}\n\nUse the attached picture as the reference: borrow its silhouette, colours and mood. Do not copy any text from it.`
    : base;
}
