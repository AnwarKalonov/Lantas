/**
 * Command grammars for the Lantas Live agent.
 *
 * Adapted from:
 * - Freefall (MIT, Copyright (c) 2026 Freefall contributors):
 *   src/freefall/commands.py, src/freefall/act/keys.py
 * - OpenSkydive (MIT, Copyright (c) 2026 Nafis Faysal):
 *   Sources/OpenSkydive/Commands.swift, Sources/OpenSkydive/Safety.swift
 *
 * See THIRD_PARTY_NOTICES.md.
 */

import {
  ALL_DRAW_VERBS,
  DRAW_ALIASES,
  DRAW_VERBS,
  baseVerb,
  drawToFrame,
  formatDrawLine,
  parseDraw,
  type DrawCommand,
  type DrawElements,
  type DrawRejected,
} from "./draw";
import { linkError } from "./openLinks";
import { validateAppName } from "./safety";

export type LiveVerb =
  | "move"
  | "click"
  | "double"
  | "drag"
  | "scroll"
  | "type"
  | "press"
  | "hold"
  | "release"
  | "wait"
  | "inspect"
  | "say"
  | "done"
  | "task"
  | "note"
  | "point"
  | "point_at"
  | "focus"
  | "open"
  | "el_press"
  | "el_type"
  | "el_focus"
  | "el_point"
  | "clear"
  | "box"
  | "highlight"
  | "circle"
  | "ellipse"
  | "line"
  | "arrow"
  | "stroke"
  | "step"
  | "label"
  | "card"
  | "text"
  | "pen"
  | "marker"
  | "erase"
  | "answer"
  | `el_${string}`;

export interface LiveCommand {
  verb: LiveVerb;
  args: Record<string, any>;
  raw: string;
  index: number;
}

export interface RejectedCommand {
  raw: string;
  reason: string;
  index: number;
}

export type ParsedLine = LiveCommand | RejectedCommand;

/* ------------------------------------------------------------------ *\
 * Freefall act/keys.py: key names -> canonical names and modifier flags
\* ------------------------------------------------------------------ */

const KEY_CODES: Record<string, number> = {
  // letters
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9,
  b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, o: 31, u: 32,
  i: 34, p: 35, l: 37, j: 38, k: 40, n: 45, m: 46,
  // digits
  "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29,
  // punctuation
  "=": 24, "-": 27, "]": 30, "[": 33, "'": 39, ";": 41, "\\": 42, ",": 43, "/": 44,
  ".": 47, "`": 50,
  // named keys
  return: 36, tab: 48, space: 49, delete: 51, escape: 53,
  forwarddelete: 117, home: 115, end: 119, pageup: 116, pagedown: 121,
  left: 123, right: 124, down: 125, up: 126, help: 114, capslock: 57,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100,
  f9: 101, f10: 109, f11: 103, f12: 111,
  volumeup: 72, volumedown: 73, mute: 74,
  // modifiers
  cmd: 55, shift: 56, option: 58, control: 59, fn: 63,
  rightcmd: 54, rightshift: 60, rightoption: 61, rightcontrol: 62,
};

const KEY_ALIASES: Record<string, string> = {
  command: "cmd", meta: "cmd", super: "cmd", win: "cmd", "⌘": "cmd",
  rightwin: "rightcmd", rightalt: "rightoption", rightctrl: "rightcontrol",
  alt: "option", opt: "option", "⌥": "option",
  ctrl: "control", ctl: "control", "⌃": "control",
  "⇧": "shift",
  enter: "return", ret: "return", "↩": "return",
  esc: "escape",
  backspace: "delete", bksp: "delete", del: "forwarddelete",
  pgup: "pageup", pgdn: "pagedown", page_up: "pageup", page_down: "pagedown",
  arrowleft: "left", arrowright: "right", arrowup: "up", arrowdown: "down",
  spacebar: "space", minus: "-", equal: "=", equals: "=", comma: ",",
  period: ".", slash: "/", backslash: "\\", semicolon: ";", quote: "'",
  backtick: "`", grave: "`", plus: "=",
};

const MODIFIERS = new Set([
  "shift",
  "control",
  "option",
  "cmd",
  "fn",
  "rightshift",
  "rightcontrol",
  "rightoption",
  "rightcmd",
]);

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** Freefall normalize_key: canonical key name, or null when unknown. */
export function normalizeKey(key: string): string | null {
  const k = String(key ?? "").trim().toLowerCase();
  if (!k) return null;
  if (k.length === 1 && hasOwn(KEY_CODES, k)) return k;
  const resolved = hasOwn(KEY_ALIASES, k) ? KEY_ALIASES[k] : k;
  return hasOwn(KEY_CODES, resolved) ? resolved : null;
}

/** Freefall parse_combo: "cmd+shift+t" -> ["cmd", "shift", "t"]. */
export function parseCombo(raw: string): string[] | null {
  const text = String(raw ?? "").trim();
  if (!text || text === "+") return null;
  let parts = text.replace(/\s+/g, "").split("+");
  // "cmd++" means cmd and "=" (plus is shift+=); treat the trailing empty part as "="
  if (parts.length > 0 && parts[parts.length - 1] === "" && text.endsWith("++")) {
    parts = [...parts.slice(0, -2), "="];
  }
  const keys: string[] = [];
  for (const part of parts) {
    if (!part) return null;
    const key = normalizeKey(part);
    if (key === null) return null;
    keys.push(key);
  }
  return keys.length > 0 ? keys : null;
}

/* ------------------------------------------------------------------ *\
 * Freefall commands.py: line-command grammar
\* ------------------------------------------------------------------ */

const VERBS = new Set<string>([
  "move", "click", "double", "drag", "scroll", "type", "press", "hold", "release",
  "wait", "inspect", "say", "done", "task", "note", "point", "point_at", "focus",
  "open", "ink", ...DRAW_VERBS,
]);

const VERB_ALIASES: Record<string, string> = {
  doubleclick: "double", double_click: "double", dblclick: "double",
  rightclick: "click", right_click: "click", mouse_move: "move", hover: "move",
  key: "press", hotkey: "press", keypress: "press", sleep: "wait",
  finish: "done", write: "type",
  ...DRAW_ALIASES,
};

const STRING_VERBS = new Set(["type", "say", "done", "note", "point", "open"]);
const POINTER_VERBS = new Set(["move", "click", "double", "drag", "scroll", "inspect"]);
const RECT_VERBS = new Set(["inspect", "highlight", "copy"]);
const MAX_WAIT_MS = 10_000;
const MAX_TYPE_CHARS = 2_000;
const MAX_POINT_CHARS = 200;
const MAX_OPEN_CHARS = 200;
const MAX_LABEL_CHARS = 120;
const MAX_ELEMENT_ID = 100_000;
const ELEMENT_REF_RE = /^#(\d{1,6})\b([\s\S]*)$/;

const GRID = 1000;
const PIXELS = "pixels";
const NORM1000 = "norm1000";

const NUM_SOURCE = "-?\\d+(?:\\.\\d+)?";
const NUM_RE = new RegExp(`^${NUM_SOURCE}$`);
const PREFIX_RE = /^\s*(?:[-*•>]+\s+|\d+[.)]\s+|`+)?/;
const CALL_RE = /^([A-Za-z_]+)\((.*)\)\s*;?$/;
const SMART_QUOTES: Record<string, string> = {
  "“": '"',
  "”": '"',
  "„": '"',
  "‘": "'",
  "’": "'",
};

function isCommand(line: ParsedLine): line is LiveCommand {
  return (line as LiveCommand).verb !== undefined;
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
        if (next === "n") out += "\n";
        else if (next === "t") out += "\t";
        else if (next === '"' || next === "'" || next === "\\") out += next;
        else out += `\\${next}`;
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

function cleanLine(line: string): string {
  let s = String(line ?? "").replace(/[“”„‘’]/g, (ch) => SMART_QUOTES[ch] ?? ch);
  s = s.trim();
  s = s.replace(PREFIX_RE, "");
  s = s.replace(/`+$/, "").trim();
  // click(10, 20) / click 10,20 -> click 10 20
  s = s.replace(CALL_RE, "$1 $2");
  return s;
}

function readNums(tokens: string[], n: number): number[] | null {
  if (tokens.length < n) return null;
  const out: number[] = [];
  for (const token of tokens.slice(0, n)) {
    if (!NUM_RE.test(token)) return null;
    const value = Number(token);
    if (!Number.isFinite(value) || value < -(2 ** 31) || value > 2 ** 31 - 1) return null;
    out.push(Math.round(value));
  }
  return out;
}

export interface ParseLineOptions {
  width?: number;
  height?: number;
  index?: number;
  elements?: DrawElements | null;
}

function quoteText(value: string): string {
  const s = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  return `"${s}"`;
}

function startsUpper(word: string): boolean {
  return word.length > 0 && word[0] !== word[0].toLowerCase() && word[0] === word[0].toUpperCase();
}

function unterminatedQuote(text: string): boolean {
  const s = text.trim();
  if (!s || (s[0] !== '"' && s[0] !== "'")) return false;
  let i = 1;
  while (i < s.length) {
    if (s[i] === "\\") {
      i += 2;
      continue;
    }
    if (s[i] === s[0]) return false;
    i += 1;
  }
  return true;
}

function parseLabel(tailRaw: string): { ok: true; label: string } | { ok: false } {
  let tail = tailRaw.trim();
  if (tail.startsWith(":")) tail = tail.slice(1).trim();
  if (!tail) return { ok: true, label: "" };
  if (!(tail.length >= 2 && (tail[0] === '"' || tail[0] === "'") && tail[tail.length - 1] === tail[0])) {
    return { ok: false };
  }
  const text = unquote(tail).split(/\s+/).filter(Boolean).join(" ");
  if (text.length > MAX_LABEL_CHARS || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return { ok: false };
  return { ok: true, label: text };
}

/** `press #N`, `click #N`, `type #N "text"`, `focus #N`, `point #N "label"`. */
function parseElementLine(
  verb: string,
  verbRaw: string,
  verbWord: string,
  rest: string,
  raw: string,
  index: number,
  elements: DrawElements | null | undefined,
): ParsedLine | null {
  const bad = (reason: string): RejectedCommand => ({ raw, reason, index });
  const m = ELEMENT_REF_RE.exec(rest);
  if (!m) return startsUpper(verbWord) ? null : bad(`${verb} needs #N (an element id from the table)`);
  const n = Number.parseInt(m[1], 10);
  let tail = m[2].trim();
  if (!(n >= 1 && n <= MAX_ELEMENT_ID)) return bad(`no element #${n} in the table`);
  let text: string | null = null;
  let label: string | null = null;
  let kind: LiveVerb;
  if (verb === "point") {
    const parsed = parseLabel(tail);
    if (!parsed.ok) return bad('point #N takes an optional quoted label: point #N "label"');
    label = parsed.label;
    kind = "el_point";
  } else if (verb === "press" || verb === "click") {
    if (verbRaw === "rightclick" || verbRaw === "right_click" || tail) {
      return bad("press #N takes no options; use coordinates for right or multiple clicks");
    }
    kind = "el_press";
  } else if (verb === "focus") {
    if (tail) return bad("focus #N takes no options");
    kind = "el_focus";
  } else {
    if (tail.startsWith(":")) tail = tail.slice(1).trim();
    if (!(tail.length >= 2 && (tail[0] === '"' || tail[0] === "'") && tail[tail.length - 1] === tail[0])) {
      return bad('type #N needs quoted text: type #N "text"');
    }
    text = unquote(tail);
    if (!text) return bad("type needs text");
    if (text.length > MAX_TYPE_CHARS) return bad(`type text longer than ${MAX_TYPE_CHARS} chars`);
    kind = "el_type";
  }
  if (!elements) return bad("no element table this turn; use coordinates");
  const el = elements.get(n);
  if (!el || typeof el !== "object") return bad(`no element #${n} in the table`);
  if (kind !== "el_focus" && kind !== "el_point" && el.enabled === false) {
    return bad(`element #${n} is disabled`);
  }
  const args: Record<string, any> = { el: n, element: el, table: elements.table ?? null };
  let line: string;
  if (kind === "el_point") {
    const fallback = String(el.title ?? el.label ?? el.name ?? "").slice(0, MAX_LABEL_CHARS);
    args.label = label || fallback;
    line = `point #${n}` + (label ? ` ${quoteText(label)}` : "");
  } else if (text === null) {
    line = `${kind === "el_focus" ? "focus" : "press"} #${n}`;
  } else {
    args.text = text;
    line = `type #${n} ${quoteText(text)}`;
  }
  return { verb: kind, args, raw: line, index };
}

/** Freefall parse_line. Returns null for blank lines and prose. */
export function parseLine(line: string, opts: ParseLineOptions = {}): ParsedLine | null {
  const { width, height, elements } = opts;
  const index = opts.index ?? 0;
  const s = cleanLine(line);
  if (!s || s.startsWith("#") || s.startsWith("//")) return null;
  const m = /^([A-Za-z_]+)\b([\s\S]*)$/.exec(s);
  if (!m) return null;
  const verbWord = m[1];
  const verbRaw = verbWord.toLowerCase();
  let rest = m[2].trim();
  const canonical = hasOwn(VERB_ALIASES, verbRaw) ? VERB_ALIASES[verbRaw] : verbRaw;
  if (!VERBS.has(canonical)) return null;
  let verb: string = canonical;
  const raw = s;

  const bad = (reason: string): RejectedCommand => ({ raw, reason, index });
  const inBounds = (x: number, y: number): boolean => {
    if (width === undefined || height === undefined) return x >= 0 && y >= 0;
    return x >= 0 && x < width && y >= 0 && y < height;
  };

  if (verb === "ink") {
    const sub = /^([A-Za-z_]+)\b([\s\S]*)$/.exec(rest);
    const subRaw = sub ? sub[1].toLowerCase() : "";
    const subVerb = hasOwn(VERB_ALIASES, subRaw) ? VERB_ALIASES[subRaw] : subRaw;
    if (!sub || !DRAW_VERBS.has(subVerb)) {
      return startsUpper(verbWord) ? null : bad("ink needs a shape: box, circle, arrow, line, pen, clear...");
    }
    verb = subVerb;
    rest = sub[2].trim();
  }

  if (verb === "focus" || (["press", "click", "type", "point"].includes(verb) && rest.startsWith("#"))) {
    return parseElementLine(verb, verbRaw, verbWord, rest, raw, index, elements);
  }

  if (verb === "point" && /^-?\d/.test(rest)) {
    const pm = /^(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)([\s\S]*)$/.exec(rest);
    const xy = pm ? readNums([pm[1], pm[2]], 2) : null;
    if (xy === null) return bad('point needs X Y: point X Y "label"');
    if (!inBounds(xy[0], xy[1])) return bad(`point ${xy[0]},${xy[1]} outside screenshot`);
    const label = parseLabel(pm?.[3] ?? "");
    if (!label.ok) return bad('point X Y takes an optional quoted label: point X Y "label"');
    return { verb: "point_at", args: { x: xy[0], y: xy[1], label: label.label }, raw, index };
  }

  if (DRAW_VERBS.has(verb)) {
    const drawn = parseDraw(verb, verbWord, rest, raw, index, inBounds, [width, height], elements ?? null);
    if (drawn === null) return null;
    if ((drawn as DrawRejected).reason !== undefined) {
      const rejected = drawn as DrawRejected;
      return { raw: rejected.raw, reason: rejected.reason, index: rejected.index };
    }
    const command = drawn as DrawCommand;
    return { verb: command.verb as LiveVerb, args: command.args, raw: command.raw, index: command.index };
  }

  if (STRING_VERBS.has(verb)) {
    const quoted = rest.length >= 2 && (rest[0] === '"' || rest[0] === "'") && rest[rest.length - 1] === rest[0];
    if (!quoted && startsUpper(verbWord)) return null; // "Type the query into…" is prose, not a command
    if (rest.startsWith(":")) rest = rest.slice(1).trim();
    if (unterminatedQuote(rest)) return bad("unterminated quoted string");
    const text = unquote(rest);
    if (verb === "type" && !text) return bad("type needs text");
    if (verb === "type" && text.length > MAX_TYPE_CHARS) {
      return bad(`type text longer than ${MAX_TYPE_CHARS} chars`);
    }
    if (
      verb === "point" &&
      !(text.trim().length > 0 && text.length <= MAX_POINT_CHARS && !/[\u0000-\u001f\u007f-\u009f]/.test(text))
    ) {
      return bad(`point needs one short instruction (1-${MAX_POINT_CHARS} printable chars)`);
    }
    if (verb === "open") {
      if (!(text.trim().length > 0 && text.length <= MAX_OPEN_CHARS && !/[\u0000-\u001f\u007f-\u009f]/.test(text))) {
        return bad(`open needs an app, folder or link (1-${MAX_OPEN_CHARS} printable chars)`);
      }
      const error = linkError(text);
      if (error) return bad(error);
    }
    return { verb: verb as LiveVerb, args: { text }, raw, index };
  }

  const tokens = rest.split(/[\s,]+/).filter(Boolean);

  if (verb === "move" || verb === "double") {
    const xy = readNums(tokens, 2);
    if (xy === null) return tokens.length > 0 && /^-?\d/.test(tokens[0]) ? bad(`${verb} needs X Y`) : null;
    if (!inBounds(xy[0], xy[1])) return bad(`point ${xy[0]},${xy[1]} outside screenshot`);
    return { verb, args: { x: xy[0], y: xy[1] }, raw, index };
  }

  if (verb === "click") {
    const xy = readNums(tokens, 2);
    if (xy === null) return tokens.length > 0 && /^-?\d/.test(tokens[0]) ? bad("click needs X Y") : null;
    if (!inBounds(xy[0], xy[1])) return bad(`point ${xy[0]},${xy[1]} outside screenshot`);
    let button = verbRaw === "rightclick" || verbRaw === "right_click" ? "right" : "left";
    let count = 1;
    for (const token of tokens.slice(2)) {
      const tl = token.toLowerCase();
      if (tl === "left" || tl === "right" || tl === "middle") button = tl;
      else if (/^x[1-3]$/.test(tl)) count = Number(tl[1]);
      else return bad(`unknown click option ${token}`);
    }
    if (count < 1 || count > 3) return bad("click count must be 1-3");
    return { verb: "click", args: { x: xy[0], y: xy[1], button, count }, raw, index };
  }

  if (verb === "drag") {
    const v = readNums(tokens, 4);
    if (v === null) return bad("drag needs X1 Y1 X2 Y2");
    if (!inBounds(v[0], v[1]) || !inBounds(v[2], v[3])) {
      return bad("drag point outside screenshot");
    }
    return { verb: "drag", args: { x1: v[0], y1: v[1], x2: v[2], y2: v[3] }, raw, index };
  }

  if (verb === "scroll") {
    const v = readNums(tokens, 4);
    if (v === null) return bad("scroll needs X Y DX DY");
    if (!inBounds(v[0], v[1])) return bad("scroll point outside screenshot");
    return { verb: "scroll", args: { x: v[0], y: v[1], dx: v[2], dy: v[3] }, raw, index };
  }

  if (verb === "inspect") {
    const v = readNums(tokens, 4);
    if (v === null) return bad("inspect needs X Y W H");
    if (v[2] <= 0 || v[3] <= 0) return bad("inspect needs positive W H");
    return { verb: "inspect", args: { x: v[0], y: v[1], w: v[2], h: v[3] }, raw, index };
  }

  if (verb === "press") {
    if (tokens.length === 0) return bad("press needs KEY[+KEY]");
    const combo = rest.includes("+") ? parseCombo(rest.replace(/\s+/g, "")) : parseCombo(tokens[0]);
    if (combo === null) return bad(`unknown key in ${rest}`);
    return { verb: "press", args: { keys: combo }, raw, index };
  }

  if (verb === "hold" || verb === "release") {
    if (tokens.length === 0) return bad(`${verb} needs KEY`);
    if (tokens[0].toLowerCase() === "mouse") {
      // hold mouse [left|right|middle] / release mouse
      const button = tokens.length > 1 ? tokens[1].toLowerCase() : "left";
      if (button !== "left" && button !== "right" && button !== "middle") {
        return bad(`unknown mouse button ${tokens[1]}`);
      }
      return { verb, args: { key: "mouse", button, modifier: false }, raw, index };
    }
    const key = normalizeKey(tokens[0]);
    if (key === null) {
      if (verb === "release" && tokens[0].toLowerCase() === "all") {
        return { verb: "release", args: { key: "all" }, raw, index };
      }
      return bad(`unknown key ${tokens[0]}`);
    }
    return { verb, args: { key, modifier: MODIFIERS.has(key) }, raw, index };
  }

  if (verb === "wait") {
    const v = readNums(tokens, 1);
    if (v === null) return bad("wait needs MS");
    if (v[0] < 0 || v[0] > MAX_WAIT_MS) return bad(`wait must be 0-${MAX_WAIT_MS} ms`);
    return { verb: "wait", args: { ms: v[0] }, raw, index };
  }

  if (verb === "task") {
    const gap = rest.indexOf(" ");
    const sub = (gap < 0 ? rest : rest.slice(0, gap)).toLowerCase();
    const tail = gap < 0 ? "" : rest.slice(gap + 1);
    if (sub === "add") {
      if (unterminatedQuote(tail)) return bad("unterminated quoted string");
      const text = unquote(tail);
      if (!text) return bad("task add needs text");
      return { verb: "task", args: { op: "add", text }, raw, index };
    }
    if (sub === "activate" || sub === "done") {
      const tid = tail.trim().replace(/^"+|"+$/g, "");
      if (!/^[0-9]{1,18}$/.test(tid)) return bad(`task ${sub} needs a numeric ID`);
      return { verb: "task", args: { op: sub, id: parseInt(tid, 10) }, raw, index };
    }
    return bad("task needs add|activate|done");
  }

  return null;
}

/* --------------------------------------------------------------- coordinates */

function gridToPx(value: number, size: number): number {
  if (size <= 0) return 0;
  const v = Math.max(0, Math.min(GRID - 1, value));
  return Math.max(0, Math.min(size - 1, Math.trunc((v / GRID) * size)));
}

function gridLenToPx(value: number, size: number): number {
  const v = Math.max(0, Math.min(GRID, value));
  return Math.max(1, Math.round((v / GRID) * size));
}

function formatCommand(cmd: LiveCommand): string {
  const a = cmd.args;
  if (cmd.verb === "move" || cmd.verb === "double") return `${cmd.verb} ${a.x} ${a.y}`;
  if (cmd.verb === "click") {
    const tail = ` ${a.button}${a.count > 1 ? ` x${a.count}` : ""}`;
    return `click ${a.x} ${a.y}${tail}`;
  }
  if (cmd.verb === "drag") return `drag ${a.x1} ${a.y1} ${a.x2} ${a.y2}`;
  if (cmd.verb === "scroll") return `scroll ${a.x} ${a.y} ${a.dx} ${a.dy}`;
  if (RECT_VERBS.has(cmd.verb)) return `${cmd.verb} ${a.x} ${a.y} ${a.w} ${a.h}`;
  if (cmd.verb === "point_at") return `point ${a.x} ${a.y}` + (a.label ? ` ${quoteText(String(a.label))}` : "");
  if (cmd.verb === "circle") return `circle ${a.x} ${a.y} ${a.r}`;
  if (cmd.verb === "arrow" || cmd.verb === "line") return `${cmd.verb} ${a.x1} ${a.y1} ${a.x2} ${a.y2}`;
  return cmd.raw;
}

const COORD_VERBS = new Set(["move", "click", "double", "drag", "scroll", "inspect", "point_at", "circle", "arrow", "highlight", "line"]);

function gridToFrame(cmd: LiveCommand, width: number, height: number): ParsedLine {
  if (ALL_DRAW_VERBS.has(cmd.verb)) {
    const converted = drawToFrame(cmd as unknown as DrawCommand, width, height, gridToPx, gridLenToPx);
    if ((converted as DrawRejected).reason !== undefined) {
      const rejected = converted as DrawRejected;
      return { raw: rejected.raw, reason: rejected.reason, index: rejected.index };
    }
    const drawn = converted as DrawCommand;
    return { verb: drawn.verb as LiveVerb, args: drawn.args, raw: drawn.raw, index: drawn.index };
  }
  if (!COORD_VERBS.has(cmd.verb)) return cmd;
  const args: Record<string, any> = { ...cmd.args };
  const pairs: Array<[string, string]> = [
    ["x", "y"],
    ["x1", "y1"],
    ["x2", "y2"],
  ];
  for (const [kx, ky] of pairs) {
    if (hasOwn(args, kx)) {
      args[kx] = gridToPx(args[kx], width);
      args[ky] = gridToPx(args[ky], height);
    }
  }
  if (cmd.verb === "inspect" || cmd.verb === "highlight") {
    args.w = gridLenToPx(args.w, width);
    args.h = gridLenToPx(args.h, height);
  }
  if (cmd.verb === "circle") {
    args.r = gridLenToPx(args.r, Math.round((width + height) / 2));
  }
  const out: LiveCommand = { verb: cmd.verb, args, raw: cmd.raw, index: cmd.index };
  out.raw = formatCommand(out);
  return out;
}

interface LineParserOptions {
  width?: number;
  height?: number;
  space?: "pixels" | "norm1000";
  elements?: DrawElements | null;
}

/**
 * Freefall LineParser: feed streamed text and get complete, validated
 * commands back as each newline arrives.
 */
export class LineParser {
  private readonly width?: number;
  private readonly height?: number;
  private readonly space: "pixels" | "norm1000";
  private readonly elements: DrawElements | null;
  private buffer = "";
  private count = 0;
  private inFence = false;
  readonly prose: string[] = [];

  constructor(opts: LineParserOptions = {}) {
    const space = opts.space ?? PIXELS;
    if (space !== PIXELS && space !== NORM1000) {
      throw new Error(`unknown coordinate space ${space}; use pixels or norm1000`);
    }
    if (
      space === NORM1000 &&
      !(opts.width !== undefined && opts.height !== undefined && opts.width > 0 && opts.height > 0)
    ) {
      throw new Error(
        `norm1000 needs the frame width and height, got ${opts.width}x${opts.height}`,
      );
    }
    this.space = space;
    this.width = opts.width;
    this.height = opts.height;
    this.elements = opts.elements ?? null;
  }

  feed(chunk: string): ParsedLine[] {
    this.buffer += chunk;
    const out: ParsedLine[] = [];
    while (this.buffer.includes("\n")) {
      const at = this.buffer.indexOf("\n");
      const line = this.buffer.slice(0, at);
      this.buffer = this.buffer.slice(at + 1);
      out.push(...this.line(line));
    }
    return out;
  }

  flush(): ParsedLine[] {
    const line = this.buffer;
    this.buffer = "";
    return line.trim() ? this.line(line) : [];
  }

  private line(rawLine: string): ParsedLine[] {
    let line = rawLine;
    const stripped = rawLine.trim();
    if (stripped.startsWith("```")) {
      this.inFence = !this.inFence;
      const rest = stripped.replace(/^`+/, "").trim();
      // ```text -> language tag, ignore; ```click 1 2``` -> command
      if (!rest || (/^[A-Za-z0-9_-]+$/.test(rest) && !VERBS.has(rest.toLowerCase()))) {
        return [];
      }
      line = rest;
    }
    let parsed: ParsedLine | null;
    if (this.space === NORM1000 && this.width !== undefined && this.height !== undefined) {
      // Validate on the grid (0..1000 inclusive), then convert to frame pixels.
      const onGrid = parseLine(line, {
        width: GRID + 1,
        height: GRID + 1,
        index: this.count,
        elements: this.elements,
      });
      parsed = onGrid !== null && isCommand(onGrid) ? gridToFrame(onGrid, this.width, this.height) : onGrid;
    } else {
      parsed = parseLine(line, {
        width: this.width,
        height: this.height,
        index: this.count,
        elements: this.elements,
      });
    }
    if (parsed === null) {
      if (stripped) this.prose.push(stripped);
      return [];
    }
    this.count += 1;
    return [parsed];
  }
}

export function parseCommands(
  text: string,
  opts: { width?: number; height?: number; space?: "pixels" | "norm1000"; elements?: DrawElements | null } = {},
): { commands: LiveCommand[]; rejected: RejectedCommand[]; prose: string[] } {
  const parser = new LineParser(opts);
  const lines = [...parser.feed(String(text ?? "")), ...parser.flush()];
  const commands: LiveCommand[] = [];
  const rejected: RejectedCommand[] = [];
  for (const line of lines) {
    if (isCommand(line)) commands.push(line);
    else rejected.push(line);
  }
  return { commands, rejected, prose: [...parser.prose] };
}

/* ------------------------------------------------------------------ *\
 * OpenSkydive Commands.swift: spoken fast-path
\* ------------------------------------------------------------------ */

type SpokenAction =
  | "open"
  | "click"
  | "doubleClick"
  | "rightClick"
  | "move"
  | "drag"
  | "scroll"
  | "type"
  | "key"
  | "point"
  | "circle"
  | "box"
  | "arrow"
  | "note"
  | "clear"
  | "wait";

export interface SpokenStep {
  action: SpokenAction;
  text?: string;
  name?: string;
  destination?: string;
  raw: string;
}

/** OpenSkydive Chord, accepting "command+f" and "cmd shift t". */
function spokenChord(text: string): string[] | null {
  const value = text.trim();
  if (!value) return null;
  let combo = value;
  if (!combo.includes("+")) combo = combo.split(/\s+/).join("+");
  return parseCombo(combo.replace(/\bplus\b/gi, "+"));
}

function oneSpoken(source: string): SpokenStep | null {
  let raw = source.trim();
  if (raw.toLowerCase().startsWith("please ")) raw = raw.slice(7).trim();
  const lower = raw.toLowerCase();
  if (["clear", "clear marks", "clear annotations", "clear drawings"].includes(lower)) {
    return { action: "clear", raw };
  }
  if (lower === "wait") return { action: "wait", raw };
  if (["scroll down", "scroll up", "scroll left", "scroll right"].includes(lower)) {
    return { action: "scroll", text: lower.slice(7), raw };
  }

  const phrases: Array<[string, SpokenAction]> = [
    ["type ", "type"],
    ["press ", "key"],
    ["note ", "note"],
    ["open ", "open"],
    ["launch ", "open"],
    ["double click ", "doubleClick"],
    ["double-click ", "doubleClick"],
    ["right click ", "rightClick"],
    ["right-click ", "rightClick"],
    ["click on ", "click"],
    ["click ", "click"],
    ["circle ", "circle"],
    ["point to ", "point"],
    ["highlight ", "box"],
    ["outline ", "box"],
    ["move to ", "move"],
    ["draw an arrow from ", "arrow"],
    ["drag ", "drag"],
  ];

  for (const [prefix, action] of phrases) {
    if (!lower.startsWith(prefix)) continue;
    const tailSource = raw.slice(prefix.length).trim();
    const quoted =
      tailSource.length >= 2 && tailSource.startsWith('"') && tailSource.endsWith('"');
    const tail = quoted ? tailSource.slice(1, -1) : tailSource;
    if (!tail) return null;
    if (
      !quoted &&
      action !== "type" &&
      action !== "note" &&
      /\s+(?:and|in|with|for|from|on|into|using)\s+/i.test(tail)
    ) {
      return null;
    }
    if (action === "type" || action === "note") {
      return { action, text: tail, raw };
    }
    if (action === "open") {
      if (validateAppName(tail) !== null) return null;
      return { action, text: tail, raw };
    }
    if (action === "key") {
      if (spokenChord(tail) === null) return null;
      return { action, text: tail, raw };
    }
    if (action === "drag" || action === "arrow") {
      const match = /\s+to\s+/i.exec(tail);
      if (!match) return null;
      const name = tail.slice(0, match.index).trim();
      const destination = tail.slice(match.index + match[0].length).trim();
      if (!name || !destination) return null;
      return { action, name, destination, raw };
    }
    return { action, name: tail, raw };
  }
  return null;
}

/**
 * OpenSkydive Command.parse: an explicit spoken request ("click Send then
 * type hello") either parses completely or does not parse at all.
 */
export function parseSpokenCommands(raw: string): SpokenStep[] | null {
  const value = String(raw ?? "").trim().replace(/[“”]/g, '"');
  if (!value) return null;
  const segments: string[] = [];
  let start = 0;
  const splitter = /,?\s+(?:and\s+)?then\s+|;\s+/gi;
  let match: RegExpExecArray | null;
  while ((match = splitter.exec(value)) !== null) {
    const before = value.slice(start, match.index);
    const quotes = (before.match(/"/g) ?? []).length;
    if (quotes % 2 !== 0) continue;
    segments.push(before);
    start = match.index + match[0].length;
  }
  segments.push(value.slice(start));
  if (segments.length > 16) return null;
  const steps: SpokenStep[] = [];
  for (const segment of segments) {
    const step = oneSpoken(segment);
    if (!step) return null;
    steps.push(step);
  }
  return steps.length === segments.length ? steps : null;
}
