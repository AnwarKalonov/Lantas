/**
 * Instant commands: a small English grammar matched before any model call.
 *
 *   open <app, folder or link>   -> open "<name>"
 *   scroll up|down [N]           -> scroll X Y 0 DY   (N notches of 3 lines)
 *   scroll down a page           -> scroll X Y 0 DY   (85% of the frame height)
 *   next tab | previous tab      -> press control+tab | press control+shift+tab
 *   zoom in | zoom out           -> press cmd+= | press cmd+-
 *   find | go back | go forward | reload | new tab | undo  (browsers; undo anywhere)
 *   press <key chord>            -> press <chord>
 *   click | double click | right click   -> at the pointer
 *   type <text>                  -> type "<text>"
 *   again | a little more        -> within 15 s of a scroll: the same scroll
 *   another page                 -> the same scroll again, else one page down
 *
 * A match becomes ordinary command lines. The session runs them through the
 * safety gate and its mode (dry-run, guide, review, assist) exactly like lines
 * a model wrote. Anything else goes to the model. No model, network or key is
 * needed for a match.
 *
 * Ported from Freefall (MIT, Copyright (c) 2026 Freefall contributors):
 *   src/freefall/instant.py
 *
 * See THIRD_PARTY_NOTICES.md.
 */

import { parseCombo } from "./commands";
import { instantLink, linkError } from "./openLinks";

export const REPEAT_WINDOW_S = 15.0;
const NOTCH_PX = 120; // one scroll notch: 3 lines of 40 px in screenshot space
const DEFAULT_NOTCHES = 3;
const MAX_NOTCHES = 30;
const MAX_OPEN_CHARS = 60;
const PAGE_FRACTION = 0.85; // a page: this much of the frame height
const MAX_PAGES = 10;
const MAX_TYPE_CHARS = 2_000;
const MAX_LINK_CHARS = 200;

// Words that make a phrase a task for the model rather than an instant command.
const TASKY = /\b(and|then|in|into|on|onto|to|with|for|from|at|about|after|before|until|so|that|which|if)\b|[,;:!?]/i;
const ARTICLE = /^(a|an|the|my|some|this|that|new)\b/i;
const OPEN_NAME = /^[\w .'&+~/-]+$/;
const POLITE = /^(?:please\s+|hey\s+(?:freefall|lantas)[,\s]+|(?:freefall|lantas)[,\s]+|can you\s+|could you\s+)+/i;
const PLEASE_SUFFIX = /\splease[.!]*$/i;
const SCROLL = /^scroll\s+(up|down)(?:\s+(?:by\s+)?(\d{1,3})(?:\s+(?:times|notches|steps|lines))?|\s+(a\s+(?:little\s+)?bit|a\s+little|a\s+lot|more))?$/i;
const NUM: Record<string, number> = { a: 1, one: 1, "1": 1, two: 2, three: 3, four: 4, five: 5 };
const PAGE_SCROLL = /^(?:scroll|go|move)\s+(up|down)\s+(?:by\s+)?(?:(half)\s+(?:a\s+|of\s+a\s+)?|(a|one|two|three|four|five|\d{1,2})\s+(?:full\s+|whole\s+|entire\s+)?)(?:page|screen)s?$/i;
const PAGE_KEY = /^page\s+(up|down)$/i;
const ANOTHER_PAGE = /^(?:another|one\s+more|next)\s+(?:full\s+)?(?:page|screen)$|^another(?:\s+one)?$/i;
const TAB = /^(?:(?:go|switch)\s+to\s+)?(?:the\s+)?(next|previous|prev)\s+tab$/i;
const ZOOM = /^zoom\s+(in|out)$/i;
const CLICK = /^(?:(double|right)[\s-]+)?click(?:\s+(?:here|there|it|that))?$/i;
// Common app shortcuts, English and Spanish, by exact phrasing only.
const SHORTCUT_PHRASES: Record<string, string> = {
  find:
    "find|find\\s+(?:on|in)\\s+(?:this\\s+|the\\s+)?page|(?:open|show)\\s+(?:the\\s+)?find(?:\\s+bar)?|search\\s+(?:on\\s+)?(?:this|the)\\s+page|abr[ea]\\s+(?:la\\s+)?barra\\s+de\\s+b[uú]squeda|buscar\\s+en\\s+(?:la|esta)\\s+p[aá]gina",
  back: "(?:go\\s+)?back|go\\s+back\\s+a\\s+page|(?:ir\\s+)?atr[aá]s|vuelve\\s+atr[aá]s|volver(?:\\s+atr[aá]s)?|regresar",
  forward: "go\\s+forward|(?:ir\\s+)?adelante|avanzar",
  reload:
    "(?:reload|refresh)(?:\\s+(?:the|this)\\s+page)?|(?:recarga|recargar|actualiza|actualizar)(?:\\s+(?:la|esta)\\s+p[aá]gina)?",
  new_tab: "(?:open\\s+)?(?:a\\s+)?new\\s+tab|(?:abr[ea]\\s+)?(?:una\\s+)?nueva\\s+pesta[nñ]a",
  undo: "undo(?:\\s+(?:that|it|this))?|deshac(?:er|e)(?:\\s+eso)?",
};
const SHORTCUT = new RegExp(
  "^(?:" +
    Object.entries(SHORTCUT_PHRASES)
      .map(([name, rx]) => `(?<${name}>${rx})`)
      .join("|") +
    ")$",
  "i",
);
// These keys mean something else outside a browser; they run locally only
// when the app input goes to is a known browser. Undo is global.
const BROWSER_ONLY = new Set(["find", "back", "forward", "reload", "new_tab"]);
const BROWSER_NAMES = new Set([
  "chrome",
  "msedge",
  "edge",
  "arc",
  "orion",
  "zen",
  "zen browser",
  "duckduckgo",
  "librewolf",
  "tor browser",
  "mullvad browser",
  "waterfox",
  "floorp",
  "vivaldi",
  "sigmaos",
  "dia",
  "comet",
  "thorium",
  "yandex",
  "whale",
  "naver whale",
  "epiphany",
  "gnome web",
  "konqueror",
]);
const BROWSER_FAMILY =
  /^(?:google\s+chrome|chromium|microsoft\s+edge|mozilla\s+firefox|firefox|safari|brave(?:\s+browser)?|opera)(?:\s.*)?$/;
const REPEAT =
  /^(?:(again|once\s+more|one\s+more\s+time|keep\s+going|keep\s+scrolling|scroll\s+more|more)|((?:a\s+)?(?:little|tiny|bit|wee)(?:\s+bit)?\s+more))$/i;

/** True when `app` (a reported or target app name) is a known web browser. */
export function isBrowser(app: string | null | undefined): boolean {
  if (typeof app !== "string") return false;
  const name = app.trim().toLowerCase().replace(/\.exe$/, "").trim();
  return BROWSER_NAMES.has(name) || BROWSER_FAMILY.test(name);
}

function shortcutKeys(name: string, platform: string): string[] {
  const mac = platform !== "windows" && platform !== "linux";
  if (name === "back") return mac ? ["cmd", "["] : ["alt", "left"];
  if (name === "forward") return mac ? ["cmd", "]"] : ["alt", "right"];
  const key = ({ find: "f", reload: "r", new_tab: "t", undo: "z" } as Record<string, string>)[name];
  return [mac ? "cmd" : "control", key];
}

/** A matched command that cannot run here; the message is for the user. */
export class InstantError extends Error {}

export interface InstantIntent {
  kind: "open" | "scroll" | "press" | "click" | "type" | "repeat";
  text?: string;
  keys?: string[];
  dx?: number;
  dy?: number;
  button?: string;
  count?: number;
  scale?: number;
  pages?: number;
}

export interface InstantContext {
  /** (time in seconds, dx, dy) of the last scroll that ran in this session. */
  lastScroll?: { t: number; dx: number; dy: number } | null;
  now?: number;
  platform?: string;
  app?: string | null;
}

function quoted(text: string): string | null {
  const s = text.trim();
  if (s.length >= 2 && s[0] === s[s.length - 1] && (s[0] === '"' || s[0] === "'" || s[0] === "“")) {
    return s.slice(1, -1);
  }
  if (s.length >= 2 && s[0] === "“" && s[s.length - 1] === "”") return s.slice(1, -1);
  return null;
}

function isPrintable(text: string): boolean {
  return !/[\u0000-\u001f\u007f-\u009f]/.test(text);
}

/** The instant command `text` asks for, or null (send it to the model). */
export function matchInstant(text: string, ctx: InstantContext = {}): InstantIntent | null {
  const platform = ctx.platform ?? "macos";
  const lastScroll = ctx.lastScroll ?? null;
  const now = ctx.now;
  if (typeof text !== "string" || text.trim().includes("\n") || text.length > MAX_TYPE_CHARS + 16) return null;

  let request = text.trim().replace(POLITE, "");
  const please = PLEASE_SUFFIX.exec(request);
  if (please) request = request.slice(0, please.index).trimEnd().replace(/,$/, "");

  const openMatch = /^open\s+([\s\S]+)$/i.exec(request);
  if (openMatch) {
    const rest = openMatch[1];
    const quotedRest = quoted(rest);
    if (quotedRest !== null || !/\s/.test(rest)) {
      let link = instantLink(quotedRest ?? rest);
      // A dictated sentence ends in a full stop: "Open Amazon.com."
      if (
        quotedRest === null &&
        rest.endsWith(".") &&
        !/[/#?]/.test(rest) &&
        (link === null || !link.startsWith("https://"))
      ) {
        const retry = instantLink(rest.slice(0, -1));
        if (retry !== null && retry.startsWith("https://")) link = retry;
      }
      if (link) return { kind: "open", text: link };
    }
  }

  const s = request.replace(/’/g, "'").replace(/[ .!]+$/, "").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  // Split the verb on any whitespace run, not just a literal space.
  const verbMatch = /^(\S+)(?:\s+([\s\S]*))?$/.exec(s);
  if (!verbMatch) return null;
  const verb = verbMatch[1].toLowerCase();
  let rest = (verbMatch[2] ?? "").trim();

  // Quoted words are text to act on, never a shortcut ("search 'undo'").
  if (!/["'“”‘«»]/.test(s)) {
    const normalizedLow = low.normalize("NFC").replace(/^[¡¿]+/, "").trim();
    const shortcut = SHORTCUT.exec(normalizedLow);
    const name = shortcut?.groups
      ? Object.keys(shortcut.groups).find((key) => shortcut.groups?.[key] !== undefined)
      : undefined;
    if (name) {
      if (BROWSER_ONLY.has(name) && !isBrowser(ctx.app)) return null;
      return { kind: "press", keys: shortcutKeys(name, platform) };
    }
  }

  if (verb === "type" && rest) {
    const q = quoted(rest);
    let body: string;
    if (q !== null) body = q;
    else {
      // Unquoted: literal text only when it does not read like a task.
      body = rest;
      if (ARTICLE.test(body) || TASKY.test(body)) return null;
    }
    if (!body || body.length > MAX_TYPE_CHARS || body.includes("\n") || !isPrintable(body)) return null;
    return { kind: "type", text: body };
  }

  if (verb === "open" && rest) {
    let name = rest.replace(/^(the|my)\s+/i, "").trim();
    name = name.replace(/\s(app|application)$/i, "").trim();
    name = name.replace(/\sfolder$/i, "").trim();
    if (
      !name ||
      name.length > MAX_OPEN_CHARS ||
      name.split(/\s+/).length > 4 ||
      !OPEN_NAME.test(name) ||
      ARTICLE.test(name) ||
      TASKY.test(name) ||
      ["tab", "window", "it", "this", "that", "up", "a new tab", "new tab"].includes(name.toLowerCase())
    ) {
      return null;
    }
    return { kind: "open", text: name };
  }

  let m = SCROLL.exec(low);
  if (m) {
    const sign = m[1] === "down" ? 1 : -1;
    let notches = DEFAULT_NOTCHES;
    if (m[2]) {
      notches = Number.parseInt(m[2], 10);
      if (notches < 1 || notches > MAX_NOTCHES) return null;
    } else if (m[3]) {
      const word = m[3];
      notches = word.includes("lot") ? 8 : word === "more" ? DEFAULT_NOTCHES : 1;
    }
    return { kind: "scroll", dy: sign * notches * NOTCH_PX };
  }

  m = PAGE_SCROLL.exec(low);
  if (m) {
    const sign = m[1] === "down" ? 1 : -1;
    if (m[2]) return { kind: "scroll", pages: sign * 0.5 };
    const n = NUM[m[3]] ?? Number.parseInt(m[3], 10);
    if (n < 1 || n > MAX_PAGES) return null;
    return { kind: "scroll", pages: sign * n };
  }

  m = PAGE_KEY.exec(low);
  if (m) return { kind: "scroll", pages: m[1] === "down" ? 1.0 : -1.0 };

  if (ANOTHER_PAGE.test(low)) {
    if (lastScroll && now !== undefined) {
      if (now - lastScroll.t >= 0 && now - lastScroll.t <= REPEAT_WINDOW_S && (lastScroll.dx || lastScroll.dy)) {
        return { kind: "repeat", dx: lastScroll.dx, dy: lastScroll.dy };
      }
    }
    if (low.startsWith("another") && !low.includes("page") && !low.includes("screen")) return null;
    return { kind: "scroll", pages: 1.0 };
  }

  m = TAB.exec(low);
  if (m) {
    return { kind: "press", keys: m[1] === "next" ? ["control", "tab"] : ["control", "shift", "tab"] };
  }

  m = ZOOM.exec(low);
  if (m) {
    const shortcut = platform === "macos" ? "cmd" : "control";
    return { kind: "press", keys: m[1] === "in" ? [shortcut, "="] : [shortcut, "-"] };
  }

  if (verb === "press" && rest) {
    let chord = rest.replace(/^the\s+/i, "");
    chord = chord.replace(/\s+(key|keys)$/i, "").trim();
    const words = chord.replace(/\+/g, " ").split(/\s+/).filter(Boolean);
    if (!words.length || words.length > 5) return null;
    const keys = parseCombo(words.join("+"));
    if (keys === null) return null;
    return { kind: "press", keys };
  }

  m = CLICK.exec(low);
  if (m) {
    const modifier = m[1];
    if (modifier === "double") return { kind: "click", count: 2 };
    if (modifier === "right") return { kind: "click", button: "right" };
    return { kind: "click" };
  }

  m = REPEAT.exec(low);
  if (m && lastScroll && now !== undefined) {
    if (now - lastScroll.t >= 0 && now - lastScroll.t <= REPEAT_WINDOW_S && (lastScroll.dx || lastScroll.dy)) {
      return { kind: "repeat", dx: lastScroll.dx, dy: lastScroll.dy, scale: m[2] ? 0.5 : 1.0 };
    }
  }
  return null;
}

function scaled(value: number, factor: number): number {
  if (!value) return 0;
  const magnitude = Math.max(40, Math.round(Math.abs(value) * factor));
  return value < 0 ? -magnitude : magnitude;
}

function quote(text: string): string {
  const s = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  return `"${s}"`;
}

/**
 * Command lines for `intent` on a frame of `width` x `height` pixels.
 * `pointer` is the user's pointer in that frame's pixels, or null when it is
 * unknown or outside the frame. Scrolls land at the pointer when known, else
 * at the frame centre. A click needs the pointer.
 */
export function planInstant(
  intent: InstantIntent,
  width: number,
  height: number,
  pointer: { x: number; y: number } | null = null,
): string[] {
  if (!(width > 0) || !(height > 0)) throw new InstantError("no screen frame yet");
  if (pointer && !(pointer.x >= 0 && pointer.x < width && pointer.y >= 0 && pointer.y < height)) pointer = null;
  const px = pointer ? Math.trunc(pointer.x) : Math.trunc(width / 2);
  const py = pointer ? Math.trunc(pointer.y) : Math.trunc(height / 2);
  switch (intent.kind) {
    case "scroll": {
      let dy = intent.dy ?? 0;
      if (intent.pages) {
        const magnitude = Math.max(NOTCH_PX, Math.round(Math.abs(intent.pages) * height * PAGE_FRACTION));
        dy = intent.pages > 0 ? magnitude : -magnitude;
      }
      return [`scroll ${px} ${py} ${intent.dx ?? 0} ${Math.trunc(dy)}`];
    }
    case "repeat":
      return [`scroll ${px} ${py} ${scaled(intent.dx ?? 0, intent.scale ?? 1)} ${scaled(intent.dy ?? 0, intent.scale ?? 1)}`];
    case "press":
      return [`press ${(intent.keys ?? []).join("+")}`];
    case "type":
      return [`type ${quote(intent.text ?? "")}`];
    case "open": {
      const text = intent.text ?? "";
      const error = linkError(text);
      if (error) throw new InstantError(error);
      if (text.length > MAX_LINK_CHARS) throw new InstantError(`open address exceeds ${MAX_LINK_CHARS} characters`);
      return [`open ${quote(text)}`];
    }
    case "click": {
      if (!pointer) {
        throw new InstantError(
          "Point at what to click, then hold the talk keys and say “click”: the pointer is not over the screen Lantas sees.",
        );
      }
      if ((intent.count ?? 1) === 2) return [`double ${px} ${py}`];
      return [`click ${px} ${py}${intent.button === "right" ? " right" : ""}`];
    }
    default:
      throw new InstantError(`unknown instant command ${String(intent.kind)}`);
  }
}
