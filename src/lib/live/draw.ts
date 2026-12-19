/**
 * Draw lines: shapes, ink and the answer card on the overlay.
 *
 *   box X Y W H ["label"]        box #N ["label"]        (highlight = box)
 *   circle X Y R ["label"]       circle #N ["label"]
 *   ellipse X Y W H ["label"]    ellipse #N ["label"]
 *   line X1 Y1 X2 Y2             arrow X1 Y1 X2 Y2 ["label"]   arrow #N ["label"]
 *   stroke X1 Y1 X2 Y2 ...       (a freehand path, 2-48 points)
 *   step K X Y ["label"]         step K #N ["label"]
 *   label X Y "text"             label #N "text"
 *   card X Y "text"              card #N "text"
 *   text X Y "text"
 *   pen X Y DX DY [...]          marker X Y DX DY [...]   (ink from X Y, relative moves)
 *   erase @id | erase X Y W H    clear
 *   answer "markdown"            answer #N "..." | answer X Y "..."
 *
 * Options after the geometry and text, in any order: @id (or id=name),
 * color=red or color=#RRGGBB[AA], keep, icon=star.fill, width=N,
 * speed=slow|normal|fast, straight (an arrow without its curve).
 *
 * Ported from Freefall (MIT, Copyright (c) 2026 Freefall contributors):
 *   src/freefall/draw.py
 *
 * See THIRD_PARTY_NOTICES.md.
 */

export interface DrawElements {
  get(n: number): Record<string, any> | null | undefined;
  table?: string | null;
}

export interface DrawCommand {
  verb: string;
  args: Record<string, any>;
  raw: string;
  index: number;
  source?: string;
}

export interface DrawRejected {
  raw: string;
  reason: string;
  index: number;
}

export type DrawParsed = DrawCommand | DrawRejected | null;

// Verbs the model writes. `highlight` stays its own verb; `box` is the same shape.
export const DRAW_SHAPES = [
  "box",
  "highlight",
  "circle",
  "ellipse",
  "line",
  "arrow",
  "stroke",
  "step",
  "label",
  "card",
  "text",
  "pen",
  "marker",
  "erase",
  "answer",
];
export const DRAW_VERBS = new Set<string>([...DRAW_SHAPES, "clear"]);
export const DRAW_ALIASES: Record<string, string> = {
  rect: "box",
  rectangle: "box",
  oval: "ellipse",
  polyline: "stroke",
  highlighter: "marker",
  badge: "step",
  eraser: "erase",
  callout: "card",
};
// Shapes that also take `#N` (an element of the turn's table) instead of a place.
export const ELEMENT_SHAPES = new Set(["box", "highlight", "circle", "ellipse", "arrow", "step", "label", "card", "answer"]);
export const ELEMENT_DRAW_VERBS = new Set([...ELEMENT_SHAPES].map((shape) => `el_${shape}`));
export const ALL_DRAW_VERBS = new Set<string>([...DRAW_VERBS, ...ELEMENT_DRAW_VERBS]);

const MAX_LABEL = 120;
const MAX_TEXT = 120;
const MAX_CARD = 600;
const MAX_ANSWER = 4000;
const MAX_STROKE_POINTS = 48;
const MAX_INK_MOVES = 64;
const MAX_STEP = 99;
const MAX_WIDTH = 24;
const SPEED_PRESETS: Record<string, number> = { slow: 300, normal: 700, fast: 1600 };
const MIN_SPEED = 50;
const MAX_SPEED = 4000;
const COLORS = [
  "red",
  "orange",
  "yellow",
  "green",
  "mint",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "purple",
  "pink",
  "brown",
  "gray",
  "white",
  "black",
];
const ID_RE = /^[A-Za-z0-9_-]{1,24}$/;
const HEX_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const ICON_RE = /^[a-z0-9.]{1,48}$/;
// Icons a drawing may not wear: they would pass a mark off as the system's.
const REFUSED_ICONS = new Set(["apple.logo", "applelogo"]);
// A colour's alpha (#RRGGBBAA) is at least this: no near-invisible marks.
const MIN_ALPHA = 0x40;
// Text that asks the user for a credential: Lantas never asks on screen.
const ASKS_SECRET =
  /\b(?:enter|type|give|send|share|tell|provide|paste|input|write|re-?enter|confirm|submit|say|read out|what(?:'s| is))\b[^.\n]{0,30}?\b(?:password|passcode|passphrase|pin|(?:verification|security|one[- ]time|2fa|login|sms|authentication) code)s?\b/i;
const MD_LINK = /\[([^\]\n]*)\]\(([^)\n]*)\)/g;
const AUTOLINK = /<([a-zA-Z][a-zA-Z0-9+.-]*:[^>\s]*)>/g;
const NUM_RE = /^-?\d+(?:\.\d+)?$/;
const ELEM_RE = /^#(\d{1,6})$/;
const TOKEN_RE = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,"']+/y;

export function asksForSecret(text: string): boolean {
  return ASKS_SECRET.test(text);
}

export function stripLinks(text: string): string {
  return text.replace(AUTOLINK, "$1").replace(MD_LINK, "$1");
}

function needsFor(verb: string): string {
  switch (verb) {
    case "box":
      return "box needs X Y W H or #N";
    case "highlight":
      return "highlight needs X Y W H";
    case "ellipse":
      return "ellipse needs X Y W H or #N";
    case "circle":
      return "circle needs X Y R";
    case "line":
      return "line needs X1 Y1 X2 Y2";
    case "arrow":
      return "arrow needs X1 Y1 X2 Y2";
    case "label":
      return 'label needs X Y "text" or #N "text"';
    case "card":
      return 'card needs X Y "text" or #N "text"';
    case "text":
      return 'text needs X Y "text"';
    case "stroke":
      return "stroke needs 2-48 points: X1 Y1 X2 Y2 ...";
    case "pen":
      return "pen needs X Y then moves DX DY";
    case "marker":
      return "marker needs X Y then moves DX DY";
    case "step":
      return "step needs K X Y or K #N";
    case "erase":
      return "erase needs @id or X Y W H";
    case "answer":
      return 'answer needs "text" (answer "...", answer #N "...", answer X Y "...")';
    default:
      return `${verb} needs coordinates`;
  }
}

const LABELED = new Set(["box", "highlight", "circle", "ellipse", "arrow", "step"]);
const NEEDS_TEXT = new Set(["label", "card", "text", "answer"]);
const WIDTHS = new Set(["line", "arrow", "stroke", "pen", "marker", "box", "highlight", "circle", "ellipse"]);
const ICONS = new Set(["label", "card", "step", "answer"]);
const PACED = new Set(["stroke", "pen", "marker"]);
const NUM_COUNT: Record<string, number> = {
  box: 4,
  highlight: 4,
  ellipse: 4,
  circle: 3,
  line: 4,
  arrow: 4,
  label: 2,
  card: 2,
  text: 2,
};

class Bad {
  reason: string;
  constructor(reason: string) {
    this.reason = reason;
  }
}

function unquote(text: string): string {
  let s = text.trim();
  if (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === '"' || s[0] === "'")) {
    s = s.slice(1, -1);
    let out = "";
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\\" && i + 1 < s.length) {
        const next = s[i + 1];
        const map: Record<string, string> = { n: "\n", t: "\t", '"': '"', "'": "'", "\\": "\\" };
        out += map[next] ?? `\\${next}`;
        i += 2;
        continue;
      }
      out += ch;
      i += 1;
    }
    return out;
  }
  return s;
}

function splitTokens(rest: string): string[] | Bad {
  const out: string[] = [];
  let i = 0;
  while (true) {
    while (i < rest.length && /[\s,]/.test(rest[i])) i += 1;
    if (i >= rest.length) return out;
    TOKEN_RE.lastIndex = i;
    const match = TOKEN_RE.exec(rest);
    if (!match) return new Bad("unterminated quoted string");
    out.push(match[0]);
    i = TOKEN_RE.lastIndex;
  }
}

function isQuoted(token: string): boolean {
  return token.length >= 2 && (token[0] === '"' || token[0] === "'") && token[token.length - 1] === token[0];
}

function number(token: string): number | null {
  if (!NUM_RE.test(token)) return null;
  const value = Number(token);
  if (!Number.isFinite(value) || value < -(2 ** 31) || value > 2 ** 31 - 1) return null;
  return Math.round(value);
}

function isPrintableText(text: string): boolean {
  return !/[\u0000-\u001f\u007f-\u009f]/.test(text);
}

function textOf(raw: string, verb: string): string | Bad {
  let text = unquote(raw);
  if (verb === "card" || verb === "answer") {
    const limit = verb === "card" ? MAX_CARD : MAX_ANSWER;
    text = text.trim();
    if (!text) return new Bad(`${verb} needs text`);
    if (text.length > limit) return new Bad(`${verb} text longer than ${limit} chars`);
    if (/[^\P{C}\n\t]/u.test(text)) return new Bad(`${verb} text has control characters`);
    text = stripLinks(text);
  } else {
    text = text.split(/\s+/).filter(Boolean).join(" ");
    const limit = verb === "text" ? MAX_TEXT : MAX_LABEL;
    if (NEEDS_TEXT.has(verb) && !text) return new Bad(`${verb} needs text`);
    if (text.length > limit || !isPrintableText(text)) {
      return new Bad(`${verb} text must be 1-${limit} printable chars on one line`);
    }
  }
  if (asksForSecret(text)) {
    return new Bad(`${verb} text asks for a password or code: Lantas never asks for one on screen`);
  }
  return text;
}

function readOptions(verb: string, opts: string[]): Record<string, any> | Bad {
  const out: Record<string, any> = {};
  for (const option of opts) {
    const eqAt = option.indexOf("=");
    const eq = eqAt >= 0 ? "=" : "";
    const key = (eq ? option.slice(0, eqAt) : option).toLowerCase();
    const value = eq ? option.slice(eqAt + 1) : "";
    if (option.startsWith("@") || (key === "id" && eq)) {
      const name = option.startsWith("@") ? option.slice(1) : value;
      if (!ID_RE.test(name)) return new Bad(`bad id ${JSON.stringify(option)}: 1-24 letters, digits, - or _`);
      out.id = name;
    } else if (key === "keep" && !eq) {
      out.keep = true;
    } else if (key === "straight" && !eq && verb === "arrow") {
      out.straight = true;
    } else if ((key === "color" || key === "colour") && eq) {
      const c = value;
      if (COLORS.includes(c.toLowerCase())) out.color = c.toLowerCase();
      else if (HEX_RE.test(c)) {
        if (c.length === 9 && Number.parseInt(c.slice(7), 16) < MIN_ALPHA) {
          return new Bad(`color ${JSON.stringify(c)} is nearly invisible: alpha at least 40`);
        }
        out.color = c.toLowerCase();
      } else {
        return new Bad(`unknown color ${JSON.stringify(c)}: use a name (${COLORS.slice(0, 6).join(", ")}...) or #RRGGBB`);
      }
    } else if (!eq && COLORS.includes(key)) {
      out.color = key;
    } else if (key === "icon" && eq && ICONS.has(verb)) {
      if (!ICON_RE.test(value)) return new Bad(`bad icon ${JSON.stringify(value)}: an SF Symbol name like star.fill`);
      if (REFUSED_ICONS.has(value)) {
        return new Bad(`icon ${JSON.stringify(value)} is not allowed: a drawing never wears the system's marks`);
      }
      out.icon = value;
    } else if (key === "width" && eq && WIDTHS.has(verb)) {
      const width = number(value);
      if (width === null || width < 1 || width > MAX_WIDTH) return new Bad(`width must be 1-${MAX_WIDTH}`);
      out.width = width;
    } else if (key === "speed" && eq && PACED.has(verb)) {
      const speed = SPEED_PRESETS[value.toLowerCase()] ?? number(value);
      if (speed === null || speed < MIN_SPEED || speed > MAX_SPEED) {
        return new Bad(`speed must be slow, normal, fast or ${MIN_SPEED}-${MAX_SPEED}`);
      }
      out.speed = speed;
    } else {
      return new Bad(`unknown ${verb} option ${JSON.stringify(option)}`);
    }
  }
  return out;
}

/** One draw line, or null for prose ("Label the field", "Step 1: open it"). */
export function parseDraw(
  verb: string,
  verbWord: string,
  rest: string,
  raw: string,
  index: number,
  inBounds: (x: number, y: number) => boolean,
  size: [number | undefined, number | undefined],
  elements: DrawElements | null,
): DrawParsed {
  const proseOk = verbWord.length > 0 && verbWord[0] === verbWord[0].toUpperCase() && verbWord[0] !== verbWord[0].toLowerCase();
  const bad = (reason: string): DrawParsed => (proseOk ? null : { raw, reason, index });

  if (verb === "clear") {
    return rest ? null : { verb: "clear", args: {}, raw: "clear", index, ...(raw !== "clear" ? { source: raw } : {}) };
  }
  let toks = splitTokens(rest);
  if (toks instanceof Bad) return bad(toks.reason);
  if (verb === "answer" && toks.length && toks[0].startsWith(":")) {
    toks[0] = toks[0].slice(1);
    if (!toks[0]) toks.shift();
  }
  const first = toks[0] ?? "";
  let starts = Boolean(first) && (number(first) !== null || ELEM_RE.test(first) || isQuoted(first) || (verb === "erase" && first.startsWith("@")));
  if (verb === "answer" && toks.length && !starts && !proseOk) {
    const body = rest.replace(/^:/, "").trim().replace(/"/g, '\\"');
    toks = [`"${body}"`];
    starts = true;
  }
  if (!starts) return null;

  const args: Record<string, any> = {};
  let i = 0;
  let element: number | null = null;
  const nums: number[] = [];
  if (verb === "step") {
    const k = number(first);
    if (k === null) return bad(needsFor("step"));
    if (k < 1 || k > MAX_STEP) return bad(`step number must be 1-${MAX_STEP}`);
    args.n = k;
    i = 1;
  }
  const elemMatch = i < toks.length ? ELEM_RE.exec(toks[i]) : null;
  if (elemMatch) {
    if (!ELEMENT_SHAPES.has(verb)) return bad(`${verb} takes coordinates, not #N`);
    element = Number.parseInt(elemMatch[1], 10);
    i += 1;
  } else {
    while (i < toks.length) {
      const v = number(toks[i]);
      if (v === null) break;
      nums.push(v);
      i += 1;
    }
  }
  let text: string | null = null;
  if (i < toks.length && isQuoted(toks[i])) {
    const value = textOf(toks[i], verb);
    if (value instanceof Bad) return bad(value.reason);
    if (!LABELED.has(verb) && !NEEDS_TEXT.has(verb)) return bad(`${verb} takes no text`);
    text = value;
    i += 1;
  }
  const opts = readOptions(verb, toks.slice(i));
  if (opts instanceof Bad) return bad(opts.reason);
  if (NEEDS_TEXT.has(verb) && text === null) return bad(needsFor(verb));
  const [w, h] = size;
  const inside = (x: number, y: number): boolean => inBounds(x, y);
  let kind: string;

  if (element !== null) {
    if (!elements) return bad("no element table this turn; use coordinates");
    const el = elements.get(element);
    if (!el || typeof el !== "object") return bad(`no element #${element} in the table`);
    args.el = element;
    args.element = el;
    args.table = elements.table ?? null;
    kind = `el_${verb}`;
  } else {
    kind = verb;
    const n = nums.length;
    if (verb in NUM_COUNT) {
      if (n !== NUM_COUNT[verb]) return bad(needsFor(verb));
    } else if (verb === "step") {
      if (n !== 2) return bad(needsFor("step"));
    } else if (verb === "stroke") {
      if (n % 2 !== 0 || n < 4 || n > 2 * MAX_STROKE_POINTS) return bad(needsFor("stroke"));
    } else if (verb === "pen" || verb === "marker") {
      if (n % 2 !== 0 || n < 4 || n > 2 + 2 * MAX_INK_MOVES) return bad(`${verb} needs X Y then 1-${MAX_INK_MOVES} moves DX DY`);
    } else if (verb === "erase") {
      if (n === 0 && "id" in opts && Object.keys(opts).length === 1) {
        // erase @id
      } else if (n !== 4 || Object.keys(opts).length !== 0) {
        return bad(needsFor("erase"));
      }
    } else if (verb === "answer") {
      if (n !== 0 && n !== 2) return bad(needsFor("answer"));
    }

    if (verb === "box" || verb === "highlight" || verb === "ellipse" || (verb === "erase" && n === 4)) {
      const [x, y, bw, bh] = nums;
      if (!inside(x, y)) return bad(`${verb} corner ${x},${y} outside screenshot`);
      if (bw <= 0 || bh <= 0) return bad(`${verb} needs positive W H`);
      if (w !== undefined && h !== undefined && (x + bw > w || y + bh > h)) {
        return bad(`${verb} ${x},${y} ${bw}x${bh} runs outside screenshot`);
      }
      args.x = x;
      args.y = y;
      args.w = bw;
      args.h = bh;
    } else if (verb === "circle") {
      const [x, y, r] = nums;
      if (!inside(x, y)) return bad(`circle centre ${x},${y} outside screenshot`);
      if (r <= 0) return bad("circle needs a positive R");
      if (w !== undefined && h !== undefined && r > Math.max(w, h)) return bad("circle R larger than the screenshot");
      args.x = x;
      args.y = y;
      args.r = r;
    } else if (verb === "line" || verb === "arrow") {
      const [x1, y1, x2, y2] = nums;
      if (!(inside(x1, y1) && inside(x2, y2))) return bad(`${verb} point outside screenshot`);
      if (x1 === x2 && y1 === y2) return bad(`${verb} needs two different points`);
      args.x1 = x1;
      args.y1 = y1;
      args.x2 = x2;
      args.y2 = y2;
    } else if (verb === "stroke") {
      const pts: Array<[number, number]> = [];
      for (let j = 0; j < n; j += 2) pts.push([nums[j], nums[j + 1]]);
      if (!pts.every(([x, y]) => inside(x, y))) return bad("stroke point outside screenshot");
      args.pts = pts;
    } else if (verb === "pen" || verb === "marker") {
      const x = nums[0];
      const y = nums[1];
      const moves: Array<[number, number]> = [];
      for (let j = 2; j < n; j += 2) moves.push([nums[j], nums[j + 1]]);
      let cx = x;
      let cy = y;
      if (!inside(cx, cy)) return bad(`${verb} start ${x},${y} outside screenshot`);
      for (const [dx, dy] of moves) {
        cx += dx;
        cy += dy;
        if (!inside(cx, cy)) return bad(`${verb} runs outside screenshot at ${cx},${cy}`);
      }
      args.x = x;
      args.y = y;
      args.moves = moves;
    } else if (n === 2) {
      const [x, y] = nums;
      if (!inside(x, y)) return bad(`${verb} ${x},${y} outside screenshot`);
      args.x = x;
      args.y = y;
    }
  }
  if (text !== null) args[NEEDS_TEXT.has(verb) ? "text" : "label"] = text;
  Object.assign(args, opts);
  const cmd: DrawCommand = { verb: kind, args, raw, index };
  cmd.raw = formatDrawLine(cmd);
  if (cmd.raw !== raw) cmd.source = raw;
  return cmd;
}

export function baseVerb(verb: string): string {
  return ELEMENT_DRAW_VERBS.has(verb) ? verb.slice(3) : verb;
}

function quoteDraw(text: string): string {
  const s = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  return `"${s}"`;
}

/** Canonical text of a draw line. */
export function formatDrawLine(cmd: DrawCommand): string {
  const a = cmd.args;
  const verb = baseVerb(cmd.verb);
  const parts: string[] = [verb];
  if (verb === "step") parts.push(String(a.n));
  if ("el" in a) parts.push(`#${a.el}`);
  else if ((verb === "box" || verb === "highlight" || verb === "ellipse" || verb === "erase") && "w" in a) {
    parts.push(String(a.x), String(a.y), String(a.w), String(a.h));
  } else if (verb === "circle") parts.push(String(a.x), String(a.y), String(a.r));
  else if (verb === "line" || verb === "arrow") parts.push(String(a.x1), String(a.y1), String(a.x2), String(a.y2));
  else if (verb === "stroke") for (const p of a.pts ?? []) parts.push(String(p[0]), String(p[1]));
  else if (verb === "pen" || verb === "marker") {
    parts.push(String(a.x), String(a.y));
    for (const move of a.moves ?? []) parts.push(String(move[0]), String(move[1]));
  } else if ("x" in a) parts.push(String(a.x), String(a.y));
  for (const key of ["label", "text"]) {
    if (a[key]) parts.push(quoteDraw(a[key]));
  }
  if (a.id !== undefined) parts.push(`@${a.id}`);
  if (a.color !== undefined) parts.push(`color=${a.color}`);
  if (a.icon !== undefined) parts.push(`icon=${a.icon}`);
  if (a.width !== undefined) parts.push(`width=${a.width}`);
  if (a.speed !== undefined) parts.push(`speed=${a.speed}`);
  if (a.straight) parts.push("straight");
  if (a.keep) parts.push("keep");
  return parts.join(" ");
}

export function textOfDraw(cmd: DrawCommand): string {
  return String(cmd.args.text ?? cmd.args.label ?? "");
}

/**
 * Convert a draw command written on the 0-1000 grid to frame pixels.
 * `gridToPx` and `gridLenToPx` follow Freefall's rules.
 */
export function drawToFrame(
  cmd: DrawCommand,
  width: number,
  height: number,
  gridToPx: (value: number, size: number) => number,
  gridLenToPx: (value: number, size: number) => number,
): DrawCommand | DrawRejected {
  if (!DRAW_VERBS.has(cmd.verb)) return cmd; // element shapes carry no coordinates
  const a: Record<string, any> = { ...cmd.args };
  for (const [kx, ky] of [
    ["x", "y"],
    ["x1", "y1"],
    ["x2", "y2"],
  ]) {
    if (kx in a) {
      a[kx] = gridToPx(a[kx], width);
      a[ky] = gridToPx(a[ky], height);
    }
  }
  if ((cmd.verb === "line" || cmd.verb === "arrow") && a.x1 === a.x2 && a.y1 === a.y2) {
    return { raw: cmd.source ?? cmd.raw, reason: `${cmd.verb} needs two different points in pixels`, index: cmd.index };
  }
  if ("w" in a) {
    a.w = Math.min(gridLenToPx(a.w, width), width - a.x);
    a.h = Math.min(gridLenToPx(a.h, height), height - a.y);
  }
  if ("r" in a) a.r = gridLenToPx(a.r, Math.round((width + height) / 2));
  if ("pts" in a) a.pts = a.pts.map(([x, y]: number[]) => [gridToPx(x, width), gridToPx(y, height)]);
  if ("moves" in a) {
    let gx = cmd.args.x;
    let gy = cmd.args.y;
    let x = a.x;
    let y = a.y;
    const moves: Array<[number, number]> = [];
    for (const [dx, dy] of cmd.args.moves as Array<[number, number]>) {
      gx += dx;
      gy += dy;
      const nx = gridToPx(gx, width);
      const ny = gridToPx(gy, height);
      moves.push([nx - x, ny - y]);
      x = nx;
      y = ny;
    }
    if (!moves.some(([dx, dy]) => dx || dy)) {
      return { raw: cmd.source ?? cmd.raw, reason: `${cmd.verb} needs a path longer than one pixel`, index: cmd.index };
    }
    a.moves = moves;
  }
  const out: DrawCommand = { verb: cmd.verb, args: a, raw: cmd.raw, index: cmd.index, source: cmd.source ?? cmd.raw };
  out.raw = formatDrawLine(out);
  return out;
}

/** What the loop lets a model draw, so a stuck model cannot flood the overlay. */
export class DrawBudget {
  perTurn = 12;
  perWindow = 24;
  windowS = 10;
  maxKept = 8;
  answersPerTurn = 2;
  private times: number[] = [];
  private turnCount = 0;
  private turnAnswers = 0;
  private kept = new Set<string>();
  private keptAnonymous = 0;

  newTurn(): void {
    this.turnCount = 0;
    this.turnAnswers = 0;
  }

  /** null when the line may go out (and it is counted), else why not. */
  check(cmd: DrawCommand, now: number): string | null {
    const verb = baseVerb(cmd.verb);
    if (verb === "clear") {
      this.kept.clear();
      this.keptAnonymous = 0;
      return null;
    }
    if (verb === "erase") {
      if (cmd.args.id !== undefined) this.kept.delete(String(cmd.args.id));
      return null;
    }
    this.times = this.times.filter((t) => now - t < this.windowS);
    if (this.turnCount >= this.perTurn) return `too many drawings this turn (at most ${this.perTurn}); clear or erase first`;
    if (this.times.length >= this.perWindow) return `drawing too fast (at most ${this.perWindow} in ${this.windowS} s)`;
    if (verb === "answer" && this.turnAnswers >= this.answersPerTurn) {
      return `at most ${this.answersPerTurn} answer cards per turn`;
    }
    if (cmd.args.keep) {
      const name = cmd.args.id as string | undefined;
      if (!name || !this.kept.has(name)) {
        if (this.kept.size + this.keptAnonymous >= this.maxKept) {
          return `at most ${this.maxKept} kept drawings; erase or clear first`;
        }
      }
      if (name) this.kept.add(name);
      else this.keptAnonymous += 1;
    } else if (cmd.args.id) {
      this.kept.delete(String(cmd.args.id));
    }
    this.turnCount += 1;
    this.turnAnswers += verb === "answer" ? 1 : 0;
    this.times.push(now);
    return null;
  }

  cleared(): void {
    this.kept.clear();
    this.keptAnonymous = 0;
  }

  release(cmd: DrawCommand): void {
    if (!cmd.args.keep || baseVerb(cmd.verb) === "clear" || baseVerb(cmd.verb) === "erase") return;
    if (cmd.args.id) this.kept.delete(String(cmd.args.id));
    else if (this.keptAnonymous) this.keptAnonymous -= 1;
  }
}

/** One planner feedback line for a drawing event from the overlay. */
export function drawFeedbackLine(kind: string, ids: string[] = [], by = "user"): string {
  const names = ids.length ? ids.map((id) => `@${id}`).join(", ") : "a drawing";
  if (kind === "cleared") {
    return by === "user"
      ? "The user cleared your drawings. Do not draw them again unless asked."
      : "Your drawings were cleared.";
  }
  if (kind === "dismissed") {
    if (by === "client") return `The client removed ${names}.`;
    return `The user dismissed ${names}. Do not draw it again unless asked.`;
  }
  if (kind === "moved") return `${names} moved with its window or element: the screen changed, look again before clicking.`;
  if (kind === "paused") return "The user paused drawing: draw lines are not shown until they turn it back on. Answer with say.";
  if (kind === "resumed") return "Drawing is back on.";
  return `drawing event ${kind}`;
}
