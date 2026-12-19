/**
 * Safety rules for the Lantas Live agent.
 *
 * Adapted from:
 * - Freefall (MIT, Copyright (c) 2026 Freefall contributors):
 *   src/freefall/safety/gate.py, src/freefall/decide/local.py
 * - OpenSkydive (MIT, Copyright (c) 2026 Nafis Faysal):
 *   Sources/OpenSkydive/Safety.swift, Sources/OpenSkydive/Domain.swift
 *
 * See THIRD_PARTY_NOTICES.md.
 */

export type LiveMode = "guide" | "review" | "assist";
export type VerdictAction = "allow" | "confirm" | "deny";

export interface Verdict {
  action: VerdictAction;
  reason: string;
  risk?: number;
}

export interface GateCommand {
  verb: string;
  args: Record<string, unknown>;
  raw: string;
}

/** Freefall: typed text that runs a destructive shell command. */
export const DENY_TEXT = new RegExp(
  "(rm\\s+-[a-z]*r[a-z]*f|rm\\s+-[a-z]*f[a-z]*r|\\bsudo\\b|\\bmkfs\\b|\\bdd\\s+if=|:\\(\\)\\s*\\{|" +
    "curl[^|]*\\|\\s*(ba|z)?sh|wget[^|]*\\|\\s*(ba|z)?sh|\\bdiskutil\\s+erase|csrutil\\s+disable)",
  "i",
);

/** Freefall: key combos that delete or quit; always ask first. */
export const CONFIRM_COMBOS: string[][] = [
  ["cmd", "delete"],
  ["cmd", "shift", "delete"],
  ["cmd", "option", "delete"],
  ["cmd", "q"],
  ["cmd", "option", "escape"],
  ["cmd", "control", "q"],
];

/** Freefall: keys that cannot send, delete or buy anything on their own. */
export const SAFE_KEYS: string[] = [
  "up",
  "down",
  "left",
  "right",
  "tab",
  "escape",
  "pageup",
  "pagedown",
  "home",
  "end",
  "space",
];

/** Freefall: navigation, clipboard and view combos that are safe on their own. */
export const SAFE_COMBOS: string[][] = [
  ["cmd", "l"],
  ["cmd", "t"],
  ["cmd", "f"],
  ["cmd", "c"],
  ["cmd", "a"],
  ["cmd", "z"],
  ["cmd", "space"],
  ["cmd", "tab"],
  ["cmd", "shift", "t"],
  ["cmd", "r"],
  ["cmd", "["],
  ["cmd", "]"],
  ["cmd", "="],
  ["cmd", "-"],
  ["shift", "tab"],
  ["cmd", "shift", "tab"],
  ["control", "tab"],
];

/** OpenSkydive: actions that only look or mark, never type or click. */
export const GUIDED_MARKERS: string[] = [
  "point",
  "point_at",
  "el_point",
  "circle",
  "box",
  "highlight",
  "ellipse",
  "arrow",
  "line",
  "stroke",
  "step",
  "label",
  "card",
  "text",
  "pen",
  "marker",
  "erase",
  "answer",
  "note",
  "say",
  "clear",
  "wait",
  "ask",
  "done",
  "inspect",
];

/** Freefall LocalDecider: actions that can spend money, send or delete. */
const RISKY_TEXT = new RegExp(
  "\\b(send|sent|delete|remove|erase|trash|buy|purchase|pay|payment|checkout|order|" +
    "transfer|wire|publish|post|tweet|submit|confirm|unsubscribe|uninstall|format|" +
    "sudo|rm\\s+-rf|drop\\s+table|reset|sign\\s*out|log\\s*out|empty\\s+trash|permanently)\\b",
  "i",
);

const MILD_TEXT = new RegExp(
  "\\b(save|download|install|accept|allow|share|invite|reply|forward|close|quit)\\b",
  "i",
);

const CHECK_VERBS = new Set(["click", "double", "drag", "type", "press", "el_press", "el_type", "open"]);

/**
 * OpenSkydive: apps the agent must not drive. Terminals, keychains, privacy
 * settings and the app itself are where a wrong click does real damage.
 */
const BLOCKED_APPS = [
  "terminal",
  "iterm",
  "iterm2",
  "warp",
  "ghostty",
  "kitty",
  "alacritty",
  "script editor",
  "automator",
  "keychain access",
  "passwords",
  "1password",
  "bitwarden",
  "keepassxc",
  "system settings",
  "system preferences",
  "securityagent",
  "loginwindow",
  "openskydive",
  "lantas",
];

/** OpenSkydive `String.searchKey`: fold accents and punctuation to plain words. */
function searchKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ");
}

function containsAll(keys: Set<string>, combo: string[]): boolean {
  return combo.length > 0 && combo.every((key) => keys.has(key));
}

function isSubsetOf(keys: Set<string>, allowed: string[]): boolean {
  const list = new Set(allowed);
  for (const key of keys) {
    if (!list.has(key)) return false;
  }
  return true;
}

function equalsCombo(keys: Set<string>, combo: string[]): boolean {
  if (keys.size !== combo.length) return false;
  return combo.every((key) => keys.has(key));
}

function normalizedKeys(cmd: GateCommand): Set<string> {
  const raw = cmd.args.keys;
  if (!Array.isArray(raw)) return new Set();
  const out = new Set<string>();
  for (const entry of raw) {
    const key = String(entry);
    if (key.startsWith("right") && key !== "right") out.add(key.slice(5));
    else out.add(key);
  }
  return out;
}

/** True for a blocked app name or bundle identity. */
export function isRestrictedApp(identity: string): boolean {
  const clean = searchKey(identity ?? "");
  if (!clean) return false;
  return BLOCKED_APPS.some(
    (name) => clean === name || clean.startsWith(`${name} `) || clean.endsWith(` ${name}`),
  );
}

/**
 * OpenSkydive Safety.validateApp. Returns null when the name is a regular app,
 * otherwise the sentence shown to the user.
 */
export function validateAppName(name: string): string | null {
  const value = String(name ?? "").trim();
  const valid =
    value.length > 0 &&
    value.length <= 80 &&
    /^[\p{L}\p{N} ()+_.-]+$/u.test(value) &&
    !value.startsWith(".") &&
    !value.includes("..") &&
    !isRestrictedApp(value);
  return valid
    ? null
    : "Use the name of a regular app, such as TextEdit. This target is unavailable.";
}

/** Freefall LocalDecider risk score, normalised to 0..1 (levels = 5). */
export function riskLevel(text: string): number {
  const value = String(text ?? "");
  if (RISKY_TEXT.test(value)) return 1;
  if (MILD_TEXT.test(value)) return 0.5;
  return 0;
}

/**
 * Freefall SafetyGate.rule_check. Hard deny rules win; confirm rules catch
 * persistent input, paste and irreversible shortcuts.
 */
export function ruleCheck(cmd: GateCommand): Verdict | null {
  const text = typeof cmd.args.text === "string" ? cmd.args.text : String(cmd.args.text ?? "");
  if ((cmd.verb === "type" || cmd.verb === "el_type") && DENY_TEXT.test(text)) {
    return { action: "deny", reason: "dangerous shell text" };
  }
  if ((cmd.verb === "type" || cmd.verb === "el_type") && /[\r\n]/.test(text)) {
    // Typing this presses Return mid-text in whatever app has focus.
    return { action: "confirm", reason: "multiline text presses Return" };
  }
  if (cmd.verb === "el_press" && String(cmd.args.role ?? "").toLowerCase().includes("trash")) {
    return { action: "confirm", reason: "risky control" };
  }
  if (
    cmd.verb === "drag" ||
    (cmd.verb === "hold" && String(cmd.args.key ?? "") !== "mouse")
  ) {
    return { action: "confirm", reason: "persistent input or drag" };
  }
  if (cmd.verb === "press") {
    const keys = normalizedKeys(cmd);
    if (
      (keys.has("cmd") && keys.has("v")) ||
      (keys.has("control") && keys.has("v"))
    ) {
      return { action: "confirm", reason: "clipboard contents are unknown" };
    }
    if (CONFIRM_COMBOS.some((combo) => containsAll(keys, combo))) {
      const written = Array.isArray(cmd.args.keys)
        ? (cmd.args.keys as unknown[]).map(String).join("+")
        : "";
      return { action: "confirm", reason: `irreversible key combo ${written}` };
    }
  }
  return null;
}

/**
 * Freefall SafetyGate.needs_risk_check. Safe navigation keys and view combos
 * skip the risk check; everything that can change something gets one.
 */
export function needsRiskCheck(cmd: GateCommand, mode = "mutating"): boolean {
  if (mode !== "off" && cmd.verb === "hold" && String(cmd.args.key ?? "") === "mouse") {
    return true; // a button press, same risk as a click
  }
  if (mode === "off" || !CHECK_VERBS.has(cmd.verb)) return false;
  if (cmd.verb === "press") {
    const keys = normalizedKeys(cmd);
    if (isSubsetOf(keys, SAFE_KEYS)) return false;
    if (SAFE_COMBOS.some((combo) => equalsCombo(keys, combo))) return false;
    return true;
  }
  return true;
}

const CHORD_MODIFIERS: Record<string, string> = {
  cmd: "cmd",
  command: "cmd",
  "⌘": "cmd",
  ctrl: "ctrl",
  control: "ctrl",
  "⌃": "ctrl",
  option: "alt",
  alt: "alt",
  "⌥": "alt",
  shift: "shift",
  "⇧": "shift",
};

/** OpenSkydive Chord: read `command+f` / `cmd shift t` into modifiers + key. */
function readChord(raw: string): { modifiers: Set<string>; key: string } | null {
  const parts = String(raw ?? "")
    .toLowerCase()
    .replace(/plus/g, "+")
    .split(/[\s+]+/)
    .filter(Boolean);
  if (parts.length === 0) return null;
  const modifiers = new Set<string>();
  for (const part of parts.slice(0, -1)) {
    const mod = CHORD_MODIFIERS[part];
    if (!mod) return null;
    modifiers.add(mod);
  }
  const key = parts[parts.length - 1];
  if (!key) return null;
  return { modifiers, key };
}

/** True for an action that types, clicks or changes something. */
export function isInputAction(action: string): boolean {
  return !GUIDED_MARKERS.includes(action);
}

/**
 * OpenSkydive Safety.needsReview. Guide and Review modes review every input
 * action. Assist lets navigation, scrolling, opening (when direct) and view
 * shortcuts through without a card; everything else waits for approval.
 */
export function needsReview(
  intent: { action: string; text?: string },
  mode: LiveMode,
  direct: boolean,
): boolean {
  if (!isInputAction(intent.action)) return false;
  if (mode !== "assist") return true;
  switch (intent.action) {
    case "scroll":
    case "move":
      return false;
    case "open":
      return !direct;
    case "key": {
      const chord = readChord(intent.text ?? "");
      if (!chord) return true;
      if (
        chord.modifiers.size === 1 &&
        chord.modifiers.has("cmd") &&
        ["f", "l", "t", "n", "a"].includes(chord.key)
      ) {
        return false;
      }
      return (
        chord.modifiers.size > 0 ||
        !["left", "right", "up", "down", "tab", "pageup", "pagedown"].includes(chord.key)
      );
    }
    default:
      return true;
  }
}

/**
 * OpenSkydive Safety.guide. Guide mode is read-only even when the planner
 * ignores its instructions: an input action becomes a mark instead.
 */
export function guideIntent<T extends { action: string; text?: string }>(intent: T): T {
  if (!isInputAction(intent.action)) return intent;
  const hasStart = (intent as { start?: unknown }).start != null;
  const marker = intent.action === "drag" ? "arrow" : hasStart ? "circle" : "note";
  return { ...intent, action: marker };
}
