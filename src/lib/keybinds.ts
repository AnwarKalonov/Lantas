import { acceleratorFromEvent, shortcutLabel } from "./notch";

/**
 * Every shortcut the user can edit on Settings → Keybinds.
 *
 * One registry, three places read it:
 *  - App.tsx matches window keydown events with `findAction`.
 *  - liveSync.ts writes the Lantas Live keys into ~/.lantas/live/config.json.
 *  - KeybindsPanel.tsx lets the user record a new combination.
 *
 * Accelerators use Lantas tokens: `Cmd`, `Ctrl`, `Alt`, `Shift`, then a key
 * such as `K`, `Comma`, `Space`, `Escape` or `F5`. Empty means unbound.
 */

export type KeybindScope = "app" | "notch" | "live";
export type KeybindGroup = "General" | "Chats" | "Notch" | "Lantas Live" | "Voice & Capture";
export type LiveShortcutKey = "pushToTalk" | "toggleListen" | "openLive";

export interface KeybindAction {
  id: string;
  label: string;
  description: string;
  group: KeybindGroup;
  scope: KeybindScope;
  /** Default accelerator in Lantas syntax. Empty string = unbound. */
  defaultAccelerator: string;
  /** True for keys without a modifier, such as Escape or `/`. */
  allowPlain?: boolean;
  /** The key written into ~/.lantas/live/config.json `shortcuts`. */
  liveSyncKey?: LiveShortcutKey;
}

export type KeybindMap = Record<string, string>;

export interface LiveSyncShortcuts {
  pushToTalk: string;
  toggleListen: string;
  openLive: string;
}

export const KEYBINDS_STORAGE_KEY = "lantas.keybinds.v1";
/** Fired on window after the stored bindings change. */
export const KEYBINDS_EVENT = "lantas:keybinds-changed";

export const KEYBIND_GROUPS: KeybindGroup[] = [
  "General",
  "Chats",
  "Notch",
  "Lantas Live",
  "Voice & Capture",
];

export const KEYBIND_ACTIONS: KeybindAction[] = [
  {
    id: "general.palette",
    label: "Command palette",
    description: "Search chats, actions and settings from one box.",
    group: "General",
    scope: "app",
    defaultAccelerator: "Cmd+K",
  },
  {
    id: "general.settings",
    label: "Open settings",
    description: "Open the settings window on the page you used last.",
    group: "General",
    scope: "app",
    defaultAccelerator: "Cmd+Comma",
  },
  {
    id: "general.theme",
    label: "Toggle dark and light mode",
    description: "Switch the theme without opening settings.",
    group: "General",
    scope: "app",
    defaultAccelerator: "Cmd+Shift+L",
  },
  {
    id: "general.clipboard",
    label: "Open clipboard history",
    description: "Show everything copied on this Mac.",
    group: "General",
    scope: "app",
    defaultAccelerator: "Cmd+Shift+V",
  },
  {
    id: "general.sidebar",
    label: "Toggle the sidebar",
    description: "Show or hide the chat list.",
    group: "General",
    scope: "app",
    defaultAccelerator: "Cmd+B",
  },
  {
    id: "general.panel",
    label: "Toggle the context panel",
    description: "Show or hide the files and preview panel.",
    group: "General",
    scope: "app",
    defaultAccelerator: "Cmd+Shift+B",
  },
  {
    id: "chat.new",
    label: "New chat",
    description: "Start a fresh conversation.",
    group: "Chats",
    scope: "app",
    defaultAccelerator: "Cmd+N",
  },
  {
    id: "chat.search",
    label: "Search chats",
    description: "Jump to the chat search box and find a chat by title or message.",
    group: "Chats",
    scope: "app",
    defaultAccelerator: "Cmd+F",
  },
  {
    id: "chat.focus",
    label: "Focus the message box",
    description: "Put the cursor in the chat composer from anywhere.",
    group: "Chats",
    scope: "app",
    defaultAccelerator: "Alt+C",
  },
  {
    id: "chat.stop",
    label: "Stop the running turn",
    description: "Cancel what Lantas is doing right now.",
    group: "Chats",
    scope: "app",
    defaultAccelerator: "Escape",
    allowPlain: true,
  },
  {
    id: "notch.toggle",
    label: "Show or hide the notch",
    description: "Also shown on Settings → Notch. Both pages stay in sync.",
    group: "Notch",
    scope: "notch",
    defaultAccelerator: "Alt+Space",
  },
  {
    id: "notch.sidechat",
    label: "Open the side chat",
    description: "Opens the small chat window next to the notch.",
    group: "Notch",
    scope: "notch",
    defaultAccelerator: "Alt+Shift+Space",
  },
  {
    id: "notch.open",
    label: "Open or close the notch panel",
    description: "Expands the notch to its Home view, or folds it back.",
    group: "Notch",
    scope: "notch",
    defaultAccelerator: "Cmd+Shift+I",
  },
  {
    id: "notch.peek",
    label: "Sneak peek the notch",
    description: "Drops a small preview under the notch for a second.",
    group: "Notch",
    scope: "notch",
    defaultAccelerator: "Cmd+Shift+H",
  },
  {
    id: "live.pushToTalk",
    label: "Hold to talk to Lantas Live",
    description: "Hold the keys, speak, then release. Sent to Lantas Live.",
    group: "Lantas Live",
    scope: "live",
    defaultAccelerator: "Ctrl+Space",
    liveSyncKey: "pushToTalk",
  },
  {
    id: "live.toggleListen",
    label: "Start or stop listening in Lantas Live",
    description: "One press starts a voice turn, another press stops it.",
    group: "Lantas Live",
    scope: "live",
    defaultAccelerator: "Ctrl+Alt+Space",
    liveSyncKey: "toggleListen",
  },
  {
    id: "live.open",
    label: "Open Lantas Live",
    description: "Opens Lantas Live with the same model as Lantas. Lantas Live can register Cmd+Shift+Space, Option+Space, Ctrl+Space or Option+J.",
    group: "Lantas Live",
    scope: "live",
    defaultAccelerator: "Cmd+Shift+Space",
    liveSyncKey: "openLive",
  },
  {
    id: "live.voiceCall",
    label: "Toggle the voice call",
    description: "Start or end a hands-free voice call with Lantas.",
    group: "Lantas Live",
    scope: "live",
    defaultAccelerator: "",
  },
  {
    id: "capture.draw",
    label: "Draw around an area of the screen",
    description: "Circle part of the screen and ask about it.",
    group: "Voice & Capture",
    scope: "app",
    defaultAccelerator: "Ctrl+Alt+D",
  },
];

export function defaultKeybinds(): KeybindMap {
  const map: KeybindMap = {};
  for (const action of KEYBIND_ACTIONS) map[action.id] = action.defaultAccelerator;
  return map;
}

export function keybindAction(id: string): KeybindAction | undefined {
  return KEYBIND_ACTIONS.find((action) => action.id === id);
}

/* ------------------------------------------------------------- platform */

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  const platform = navigator.platform || "";
  if (platform) return /Mac|iPhone|iPad|iPod/i.test(platform);
  return /Mac OS X/i.test(navigator.userAgent || "");
}

/* -------------------------------------------------------------- storage */

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Stored bindings merged over the defaults, so new actions show up on upgrade. */
export function loadKeybinds(): KeybindMap {
  const base = defaultKeybinds();
  const store = storage();
  if (!store) return base;
  try {
    const raw = store.getItem(KEYBINDS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
    for (const action of KEYBIND_ACTIONS) {
      const value = parsed[action.id];
      if (typeof value === "string") base[action.id] = value;
    }
  } catch {
    /* a broken row falls back to defaults */
  }
  return base;
}

/** Saves the map and notifies listeners (App, live sync, this panel). */
export function saveKeybinds(bindings: KeybindMap): KeybindMap {
  const next = defaultKeybinds();
  for (const action of KEYBIND_ACTIONS) {
    const value = bindings[action.id];
    if (typeof value === "string") next[action.id] = value;
  }
  storage()?.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(KEYBINDS_EVENT, { detail: { bindings: next } }));
  }
  return next;
}

export function resetKeybinds(): KeybindMap {
  return saveKeybinds(defaultKeybinds());
}

/** Calls `listener` whenever the bindings change, in this window or another. */
export function subscribeKeybinds(listener: (bindings: KeybindMap) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onLocal = () => listener(loadKeybinds());
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEYBINDS_STORAGE_KEY) listener(loadKeybinds());
  };
  window.addEventListener(KEYBINDS_EVENT, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(KEYBINDS_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}

/* ---------------------------------------------------------- accelerators */

const MODIFIER_KEYS = new Set(["Meta", "Control", "Alt", "Shift", "AltGraph", "CapsLock"]);

export function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.has(key);
}

const NAMED_KEYS: Record<string, string> = {
  " ": "Space",
  Enter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Escape: "Escape",
};

const CODE_KEYS: Record<string, string> = {
  Minus: "Minus",
  Equal: "Equal",
  Comma: "Comma",
  Period: "Period",
  Slash: "Slash",
  Backslash: "Backslash",
  Semicolon: "Semicolon",
  Quote: "Quote",
  BracketLeft: "BracketLeft",
  BracketRight: "BracketRight",
  Backquote: "Backquote",
};

/** The key part of a keydown event in the same tokens accelerators use. */
export function eventKeyToken(event: KeyboardEvent): string | null {
  const key = event.key;
  if (!key || isModifierKey(key)) return null;
  if (NAMED_KEYS[key]) return NAMED_KEYS[key];
  if (/^[a-zA-Z]$/.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key;
  return CODE_KEYS[event.code] ?? null;
}

export interface ParsedAccelerator {
  mods: { cmd: boolean; ctrl: boolean; alt: boolean; shift: boolean };
  key: string;
}

const KEY_ALIASES: Record<string, string> = {
  space: "Space",
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  esc: "Escape",
  escape: "Escape",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  comma: "Comma",
  period: "Period",
  minus: "Minus",
  equal: "Equal",
  slash: "Slash",
  backslash: "Backslash",
  semicolon: "Semicolon",
  quote: "Quote",
  bracketleft: "BracketLeft",
  bracketright: "BracketRight",
  backquote: "Backquote",
};

export function parseAccelerator(accelerator: string): ParsedAccelerator | null {
  const raw = accelerator.trim();
  if (!raw) return null;
  const mods = { cmd: false, ctrl: false, alt: false, shift: false };
  let key = "";
  const mac = isMacPlatform();
  for (const piece of raw.split("+")) {
    const token = piece.trim();
    if (!token) continue;
    const lower = token.toLowerCase();
    if (lower === "cmd" || lower === "command" || lower === "meta" || lower === "super") mods.cmd = true;
    else if (lower === "commandorcontrol" || lower === "cmdorctrl") {
      if (mac) mods.cmd = true;
      else mods.ctrl = true;
    } else if (lower === "ctrl" || lower === "control") mods.ctrl = true;
    else if (lower === "alt" || lower === "option" || lower === "opt") mods.alt = true;
    else if (lower === "shift") mods.shift = true;
    else {
      const alias = KEY_ALIASES[lower];
      if (alias) key = alias;
      else if (/^[a-z]$/i.test(token)) key = token.toUpperCase();
      else if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(token)) key = token.toUpperCase();
      else key = token;
    }
  }
  if (!key) return null;
  return { mods, key };
}

export function formatAcceleratorFromParts(
  mods: { cmd?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean },
  key: string,
): string {
  const parts: string[] = [];
  if (mods.cmd) parts.push("Cmd");
  if (mods.ctrl) parts.push("Ctrl");
  if (mods.alt) parts.push("Alt");
  if (mods.shift) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/**
 * Turns a keydown into an accelerator. Modifier-only presses return null.
 * Plain keys (no modifier) are refused unless `allowPlain` is true.
 */
export function formatAccelerator(event: KeyboardEvent, allowPlain = false): string | null {
  const key = eventKeyToken(event);
  if (!key) return null;
  const mods = {
    cmd: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
  };
  if (!allowPlain && !mods.cmd && !mods.ctrl && !mods.alt && !mods.shift && !/^F/.test(key)) {
    const fallback = acceleratorFromEvent(event);
    if (!fallback) return null;
    return fallback;
  }
  return formatAcceleratorFromParts(mods, key);
}

/** Same binding written two ways reads the same ("Ctrl+Cmd+K" === "Cmd+Ctrl+K"). */
export function canonicalAccelerator(accelerator: string): string {
  const parsed = parseAccelerator(accelerator);
  if (!parsed) return "";
  return formatAcceleratorFromParts(parsed.mods, parsed.key).toLowerCase();
}

export function sameAccelerator(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) return false;
  return canonicalAccelerator(a) === canonicalAccelerator(b);
}

/** "Cmd+Shift+L" reads as "⇧⌘L" on screen. */
export function keybindLabel(accelerator: string): string {
  if (!accelerator.trim()) return "Not set";
  return shortcutLabel(accelerator);
}

export function matchesAccelerator(event: KeyboardEvent, accelerator: string): boolean {
  const parsed = parseAccelerator(accelerator);
  if (!parsed) return false;
  const key = eventKeyToken(event);
  if (!key || key !== parsed.key) return false;
  return (
    event.metaKey === parsed.mods.cmd &&
    event.ctrlKey === parsed.mods.ctrl &&
    event.altKey === parsed.mods.alt &&
    event.shiftKey === parsed.mods.shift
  );
}

/** Returns the action bound to this keydown, or null. */
export function findAction(event: KeyboardEvent, bindings: KeybindMap = loadKeybinds()): KeybindAction | null {
  for (const action of KEYBIND_ACTIONS) {
    const accelerator = bindings[action.id] ?? action.defaultAccelerator;
    if (!accelerator) continue;
    if (matchesAccelerator(event, accelerator)) return action;
  }
  return null;
}

/** True when the event comes from a field where typing must win over shortcuts. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("[contenteditable='true'], [role='textbox']"));
}

/* ------------------------------------------------------------- live sync */

/** The `shortcuts` block written into ~/.lantas/live/config.json. */
export function toLiveSyncShortcuts(bindings: KeybindMap = loadKeybinds()): LiveSyncShortcuts {
  const pick = (id: string, fallback: string) => bindings[id] ?? fallback;
  const push = keybindAction("live.pushToTalk")?.defaultAccelerator ?? "";
  const toggle = keybindAction("live.toggleListen")?.defaultAccelerator ?? "";
  const open = keybindAction("live.open")?.defaultAccelerator ?? "";
  return {
    pushToTalk: pick("live.pushToTalk", push),
    toggleListen: pick("live.toggleListen", toggle),
    openLive: pick("live.open", open),
  };
}
