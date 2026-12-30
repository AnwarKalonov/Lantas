import type {
  ThemePack,
  ThemePalette,
  UiCustomization,
} from "./types";

/**
 * Lantas themes.
 *
 * A theme is one small JSON document saved as a `.lantas-theme` file (UTF-8,
 * MIME `application/json`). JSON works because it is plain text (easy to
 * share, inspect and edit), has no binary header to break, and every chat
 * model can write and read it without tools. The `.lantas-theme` extension
 * makes the file easy to recognise and lets Settings filter for it, while
 * `.json` files with the same shape are accepted on import too.
 *
 * Shape (format "lantas-theme", version 1):
 * {
 *   "format": "lantas-theme",
 *   "version": 1,
 *   "name": "Ocean",
 *   "author": "Alex",
 *   "dark":  { "bg": "#0b1220", "accent": "#38bdf8", ... },
 *   "light": { "bg": "#f4f8ff", "accent": "#0369a1", ... },
 *   "ui": { "radius": 14, "buttons": "pill", "icons": "line", "backdrop": "aurora" }
 * }
 */

export const THEME_FORMAT = "lantas-theme";
export const THEME_VERSION = 1;
export const THEME_EXTENSION = ".lantas-theme";
export const THEME_MIME = "application/json";

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGBA_RE = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)$/;

export function cleanColor(value: unknown, allowAlpha = false): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (HEX_RE.test(text)) {
    // Expand #abc to #aabbcc so CSS colour-mix and browser inputs agree.
    if (text.length === 4) {
      return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`.toLowerCase();
    }
    return text.toLowerCase();
  }
  if (allowAlpha && RGBA_RE.test(text)) return text.replace(/\s+/g, "");
  return undefined;
}

const PALETTE_KEYS: Array<keyof ThemePalette> = [
  "bg",
  "surface",
  "raised",
  "raised2",
  "overlay",
  "card",
  "line",
  "lineStrong",
  "text",
  "text2",
  "text3",
  "accent",
  "accentInk",
  "term",
];

export function sanitizePalette(raw: unknown): ThemePalette | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Record<string, unknown>;
  const out: ThemePalette = {};
  for (const key of PALETTE_KEYS) {
    const value = cleanColor(source[key], key === "line" || key === "lineStrong");
    if (value) out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeUi(raw: unknown): UiCustomization {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const out: UiCustomization = {};
  if (typeof source.radius === "number" && Number.isFinite(source.radius)) {
    out.radius = Math.max(0, Math.min(24, Math.round(source.radius)));
  }
  if (["rounded", "pill", "square"].includes(String(source.buttons))) {
    out.buttons = source.buttons as UiCustomization["buttons"];
  }
  if (["line", "bold", "thin"].includes(String(source.icons))) {
    out.icons = source.icons as UiCustomization["icons"];
  }
  if (["none", "dots", "grid", "glow", "aurora"].includes(String(source.backdrop))) {
    out.backdrop = source.backdrop as UiCustomization["backdrop"];
  }
  const background = cleanColor(source.background);
  if (background) out.background = background;
  const chatBackground = cleanColor(source.chatBackground);
  if (chatBackground) out.chatBackground = chatBackground;
  const accentColor = cleanColor(source.accentColor);
  if (accentColor) out.accentColor = accentColor;
  return out;
}

/** Validates a stored theme object. Returns null when nothing usable is in it. */
export function sanitizeThemePack(raw: unknown): ThemePack | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const name =
    typeof source.name === "string" && source.name.trim()
      ? source.name.trim().slice(0, 60)
      : "Custom theme";
  const author =
    typeof source.author === "string" && source.author.trim()
      ? source.author.trim().slice(0, 60)
      : undefined;
  const dark = sanitizePalette(source.dark);
  const light = sanitizePalette(source.light);
  const ui = sanitizeUi(source.ui ?? source.style);
  if (!dark && !light && !Object.keys(ui).length) return null;
  return {
    format: THEME_FORMAT,
    version: THEME_VERSION,
    name,
    ...(author ? { author } : {}),
    ...(dark ? { dark } : {}),
    ...(light ? { light } : {}),
    ...(Object.keys(ui).length ? { ui } : {}),
  };
}

/** Turns loose chat arguments into a valid theme package. */
export function themeFromInput(input: unknown): ThemePack | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const source = input as Record<string, unknown>;
  const ui: Record<string, unknown> = {
    ...(typeof source.ui === "object" && source.ui && !Array.isArray(source.ui)
      ? (source.ui as Record<string, unknown>)
      : {}),
    ...(typeof source.style === "object" && source.style && !Array.isArray(source.style)
      ? (source.style as Record<string, unknown>)
      : {}),
  };
  const styleKeys = ["radius", "buttons", "icons", "backdrop", "background", "chatBackground", "accentColor"];
  for (const key of styleKeys) {
    if (source[key] !== undefined) ui[key] = source[key];
  }
  const accent = source.accent ?? source.accentColor;
  if (typeof accent === "string" && accent.trim() && !HEX_RE.test(accent.trim())) {
    // Palette accents are colours; a preset accent stays on the app setting.
    delete ui.accentColor;
  } else if (accent !== undefined) {
    ui.accentColor = accent;
  }
  return sanitizeThemePack({
    name: source.name ?? source.title,
    author: source.author ?? source.by,
    dark: source.dark,
    light: source.light,
    ui,
  });
}

export function parseThemeText(text: string): { ok: true; theme: ThemePack } | { ok: false; error: string } {
  return parseThemeValue(text, true);
}

export function parseThemeValue(
  value: unknown,
  fromText = false,
): { ok: true; theme: ThemePack } | { ok: false; error: string } {
  let raw: unknown = value;
  if (fromText && typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return { ok: false, error: "That file is not valid JSON. A .lantas-theme file holds one JSON object." };
    }
  }
  const theme = themeFromInput(raw);
  if (!theme) {
    return {
      ok: false,
      error:
        'That is not a Lantas theme. Expected a .lantas-theme JSON file with "name" and "dark"/"light" colours or "ui" style fields.',
    };
  }
  return { ok: true, theme };
}

export function themeSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "my-lantas-theme";
}

export function themeFileName(name: string): string {
  return `${themeSlug(name)}${THEME_EXTENSION}`;
}

export function themeFileText(theme: ThemePack): string {
  return `${JSON.stringify(theme, null, 2)}\n`;
}

export function emptyThemePack(name = "My Lantas theme", author?: string): ThemePack {
  return {
    format: THEME_FORMAT,
    version: THEME_VERSION,
    name: name.trim().slice(0, 60) || "My Lantas theme",
    ...(author && author.trim() ? { author: author.trim().slice(0, 60) } : {}),
  };
}

function inkFor(color: string): string {
  const hex = cleanColor(color);
  if (!hex || hex.length < 7) return "#101012";
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.6 ? "#101012" : "#ffffff";
}

/** CSS custom properties a theme sets for the active mode. */
export function themeCssVars(
  mode: "dark" | "light",
  pack: ThemePack | null,
  ui: UiCustomization,
): Record<string, string> {
  const palette = mode === "dark" ? pack?.dark : pack?.light;
  const vars: Record<string, string> = {};
  const style = { ...(pack?.ui ?? {}), ...ui };

  const bg = style.background ?? palette?.bg;
  if (bg) {
    vars["--bg"] = bg;
    vars["--surface"] = palette?.surface ?? bg;
    vars["--chat-bg"] = bg;
    vars["--nav-bg"] = bg;
    vars["--rail-bg"] = bg;
  }
  if (palette?.bg) {
    vars["--nav-bg"] = palette.bg;
    vars["--rail-bg"] = palette.bg;
  }
  if (palette?.surface) vars["--surface"] = palette.surface;
  if (style.chatBackground ?? palette?.bg) {
    vars["--chat-bg"] = (style.chatBackground ?? palette?.bg) as string;
  }
  if (palette?.raised) vars["--raised"] = palette.raised;
  if (palette?.raised2) vars["--raised-2"] = palette.raised2;
  if (palette?.overlay) vars["--overlay"] = palette.overlay;
  if (palette?.card) vars["--card-bg"] = palette.card;
  if (palette?.line) vars["--line"] = palette.line;
  if (palette?.lineStrong) vars["--line-strong"] = palette.lineStrong;
  if (palette?.text) vars["--text"] = palette.text;
  if (palette?.text2) vars["--text-2"] = palette.text2;
  if (palette?.text3) vars["--text-3"] = palette.text3;
  if (palette?.term) vars["--term-bg"] = palette.term;

  const accent = style.accentColor ?? palette?.accent;
  if (accent) {
    vars["--accent"] = accent;
    vars["--brand"] = accent;
    vars["--accent-ink"] = palette?.accentInk ?? inkFor(accent);
    vars["--brand-ink"] = palette?.accentInk ?? inkFor(accent);
    vars["--accent-soft"] = `color-mix(in srgb, ${accent} 14%, transparent)`;
  } else if (palette?.accentInk) {
    vars["--accent-ink"] = palette.accentInk;
    vars["--brand-ink"] = palette.accentInk;
  }
  return vars;
}

let appliedVars: string[] = [];

/** Writes theme variables onto <html> and clears ones from the last theme. */
export function applyThemeVars(
  mode: "dark" | "light",
  pack: ThemePack | null,
  ui: UiCustomization,
): void {
  if (typeof document === "undefined") return;
  const vars = themeCssVars(mode, pack, ui);
  const style: UiCustomization = { ...(pack?.ui ?? {}), ...ui };
  const root = document.documentElement;
  for (const key of appliedVars) {
    if (!(key in vars)) root.style.removeProperty(key);
  }
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  appliedVars = Object.keys(vars);
  if (typeof style.radius === "number") {
    root.style.setProperty("--ui-radius", `${Math.max(0, Math.min(24, style.radius))}px`);
    root.dataset.uiRadius = String(Math.round(style.radius));
  } else {
    root.style.removeProperty("--ui-radius");
    delete root.dataset.uiRadius;
  }
  if (style.buttons) root.dataset.uiButtons = style.buttons;
  else delete root.dataset.uiButtons;
  if (style.icons) root.dataset.uiIcons = style.icons;
  else delete root.dataset.uiIcons;
  if (style.backdrop) root.dataset.uiBackdrop = style.backdrop;
  else delete root.dataset.uiBackdrop;
  if (style.chatBackground) root.dataset.uiChatBg = "1";
  else delete root.dataset.uiChatBg;
}
