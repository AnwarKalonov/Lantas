import type { Session, Settings } from "./types";

export const NOTCH_BUS = "lantas.notch";
export const NOTCH_AGENTS_KEY = "lantas.notch.agents.v1";
export const NOTCH_CHAT_KEY = "lantas.notch.chat.v1";
export const NOTCH_TIMER_KEY = "lantas.notch.timer.v1";
export const NOTCH_SHELF_KEY = "lantas.notch.shelf.v1";

export interface NotchAgent {
  id: string;
  title: string;
  agent: string;
  provider: string;
  model: string;
  running: boolean;
  updated: number;
  /** The last thing written to the thread, for the detail pane. */
  preview: string;
  messages: number;
  todosDone: number;
  todosTotal: number;
  /** Lines the session added and removed, for the +N −M pill. */
  added: number;
  removed: number;
  /** Set for the sample rows shown in a browser preview. */
  demo?: boolean;
}

export interface NotchChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
}

export interface NotchTimerState {
  /** Chosen length, in seconds. */
  duration: number;
  /** Epoch milliseconds the current run ends at, or null while paused. */
  endsAt: number | null;
  /** Seconds left while paused. */
  remaining: number;
}

export interface NotchShelfItem {
  id: string;
  name: string;
  path: string;
  size?: number;
  kind: "file" | "folder" | "link";
  added: number;
  demo?: boolean;
}

/** The main app and the notch are separate windows; settings are read back. */
export function writeAgentSnapshot(agents: NotchAgent[]): void {
  try {
    localStorage.setItem(NOTCH_AGENTS_KEY, JSON.stringify(agents));
  } catch {
    /* A full store must never break the app. */
  }
}

export function readSettings(): Settings | null {
  try {
    const raw = localStorage.getItem("lantas.app.v2");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { settings?: Settings };
    return parsed.settings ?? null;
  } catch {
    return null;
  }
}

function messageText(message: Session["messages"][number] | undefined): string {
  if (!message) return "";
  return message.parts
    .filter((part) => part.kind === "text")
    .map((part) => part.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function agentsFromSessions(sessions: Session[]): NotchAgent[] {
  return sessions
    .map((session) => {
      const last = session.messages[session.messages.length - 1];
      const lastUser = [...session.messages].reverse().find((message) => message.role === "user");
      return {
        id: session.id,
        title: session.title,
        agent: session.agent,
        provider: session.provider,
        model: session.model,
        running: Boolean(last?.streaming),
        updated: session.updated,
        preview: (messageText(lastUser) || messageText(last)).slice(0, 220),
        messages: session.messages.length,
        todosDone: session.todos.filter((todo) => todo.done).length,
        todosTotal: session.todos.length,
        added: session.files.reduce((sum, file) => sum + (file.added || 0), 0),
        removed: session.files.reduce((sum, file) => sum + (file.removed || 0), 0),
      };
    })
    .sort((a, b) => Number(b.running) - Number(a.running) || b.updated - a.updated)
    .slice(0, 8);
}

/**
 * The main window writes a tiny snapshot beside the broadcast channel, because
 * a second WKWebView can miss a storage event. Sessions are the fallback.
 */
export function readStoredAgents(): NotchAgent[] {
  try {
    const snapshot = localStorage.getItem(NOTCH_AGENTS_KEY);
    if (snapshot) {
      const parsed = JSON.parse(snapshot) as NotchAgent[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    /* fall through to sessions */
  }
  try {
    const raw = localStorage.getItem("lantas.app.v2");
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { sessions?: Session[] };
    return agentsFromSessions(parsed.sessions ?? []);
  } catch {
    return [];
  }
}

export function formatClock(date: Date): string {
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function timeAgo(then: number): string {
  const seconds = Math.max(0, (Date.now() - then) / 1000);
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

export function formatDay(date: Date): string {
  return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

const KEY_LABELS: Record<string, string> = {
  Space: "Space",
  Enter: "↵",
  Tab: "⇥",
  Backspace: "⌫",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  Minus: "-",
  Equal: "=",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backquote: "`",
};

/** "Alt+Shift+Space" reads as "⌥⇧Space" in the notch. */
export function shortcutLabel(accelerator: string): string {
  return accelerator
    .split("+")
    .map((token) => {
      switch (token) {
        case "Alt":
          return "⌥";
        case "Cmd":
        case "Super":
          return "⌘";
        case "Ctrl":
          return "⌃";
        case "Shift":
          return "⇧";
        case "Space":
          return "Space";
        default:
          return KEY_LABELS[token] ?? token;
      }
    })
    .join("");
}

/**
 * Turns a keydown into a Tauri accelerator. Modifier-only presses return null,
 * and a plain letter is refused so typing in Lantas cannot swallow a key.
 */
export function acceleratorFromEvent(event: KeyboardEvent): string | null {
  const key = event.key;
  if (["Meta", "Control", "Alt", "Shift"].includes(key)) return null;
  const modifiers: string[] = [];
  if (event.metaKey) modifiers.push("Cmd");
  if (event.ctrlKey) modifiers.push("Ctrl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");

  const named: Record<string, string> = {
    " ": "Space",
    Enter: "Enter",
    Tab: "Tab",
    ArrowUp: "ArrowUp",
    ArrowDown: "ArrowDown",
    ArrowLeft: "ArrowLeft",
    ArrowRight: "ArrowRight",
    Escape: "Escape",
  };
  let token = named[key];
  if (!token && /^[a-zA-Z]$/.test(key)) token = key.toUpperCase();
  if (!token && /^[0-9]$/.test(key)) token = key;
  if (!token && /^F([1-9]|1[0-9]|2[0-4])$/.test(key)) token = key;
  if (!token) {
    const code = {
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
    }[event.code];
    if (code) token = code;
  }
  if (!token) return null;
  if (modifiers.length === 0 && !/^F/.test(token)) return null;
  return [...modifiers, token].join("+");
}

/** Sample rows fill the browser preview so the layout can be judged whole. */
export const DEMO_AGENTS: NotchAgent[] = [
  {
    id: "demo-1",
    title: "Wire the notch to the menu bar",
    agent: "Build",
    provider: "anthropic",
    model: "claude-opus-4-5",
    running: true,
    updated: Date.now(),
    preview: "Make the expanded deck feel full without making it feel busy. Keep the chat in the side window.",
    messages: 12,
    todosDone: 2,
    todosTotal: 5,
    added: 148,
    removed: 22,
    demo: true,
  },
  {
    id: "demo-2",
    title: "Audit the browser bridge",
    agent: "Plan",
    provider: "openai",
    model: "gpt-5.2",
    running: true,
    updated: Date.now() - 1000 * 60 * 2,
    preview: "Check the loopback bridge and report anything that can drop a message between the extension and the page.",
    messages: 6,
    todosDone: 1,
    todosTotal: 3,
    added: 31,
    removed: 4,
    demo: true,
  },
  {
    id: "demo-3",
    title: "Refactor the settings modal",
    agent: "Build",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    running: false,
    updated: Date.now() - 1000 * 60 * 26,
    preview: "The modal is at its limit. Split the appearance section into its own panel and keep the tab order.",
    messages: 21,
    todosDone: 4,
    todosTotal: 4,
    added: 260,
    removed: 96,
    demo: true,
  },
];

export const DEMO_MEDIA = {
  app: "Music",
  playing: true,
  title: "Weightless",
  artist: "Marconi Union",
  position: 128,
  duration: 485,
  artwork: "/notch/weightless.jpg",
};

export const DEMO_STATS = {
  battery: 84,
  charging: true,
  memoryUsed: 12.4 * 1024 ** 3,
  memoryTotal: 24 * 1024 ** 3,
  diskUsed: 214 * 1024 ** 3,
  diskTotal: 494 * 1024 ** 3,
  cpu: 23,
  cores: 10,
};

function localIso(dayOffset: number, hour: number, minute: number): string {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hour, minute, 0, 0);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}:00`;
}

export const DEMO_AGENDA = {
  items: [
    {
      id: "demo-agenda-1",
      kind: "event" as const,
      title: "Notch design review",
      start: localIso(0, 9, 30),
      end: localIso(0, 10, 15),
      calendar: "Work",
      allDay: false,
      completed: false,
    },
    {
      id: "demo-agenda-2",
      kind: "event" as const,
      title: "Agent standup",
      start: localIso(0, 11, 0),
      end: localIso(0, 11, 25),
      calendar: "Lantas",
      allDay: false,
      completed: false,
    },
    {
      id: "demo-agenda-3",
      kind: "event" as const,
      title: "Deep work: motion pass",
      start: localIso(0, 14, 30),
      end: localIso(0, 16, 0),
      calendar: "Focus",
      allDay: false,
      completed: false,
    },
    {
      id: "demo-agenda-4",
      kind: "event" as const,
      title: "Ship the notch",
      start: localIso(1, 10, 0),
      end: localIso(1, 10, 30),
      calendar: "Work",
      allDay: false,
      completed: false,
    },
    {
      id: "demo-agenda-5",
      kind: "reminder" as const,
      title: "Review the widget schema",
      start: localIso(0, 17, 0),
      end: "",
      calendar: "Lantas",
      allDay: false,
      completed: false,
    },
    {
      id: "demo-agenda-6",
      kind: "reminder" as const,
      title: "Send the build notes",
      start: localIso(1, 9, 0),
      end: "",
      calendar: "Work",
      allDay: false,
      completed: false,
    },
  ],
  error: null,
};

export const DEMO_SHELF: NotchShelfItem[] = [
  {
    id: "demo-shelf-1",
    name: "notch-spec.pdf",
    path: "notch-spec.pdf",
    size: 2_400_000,
    kind: "file",
    added: Date.now() - 1000 * 60 * 12,
    demo: true,
  },
  {
    id: "demo-shelf-2",
    name: "release-notes.md",
    path: "release-notes.md",
    size: 18_400,
    kind: "file",
    added: Date.now() - 1000 * 60 * 48,
    demo: true,
  },
  {
    id: "demo-shelf-3",
    name: "weightless.jpg",
    path: "/notch/weightless.jpg",
    size: 113_000,
    kind: "file",
    added: Date.now() - 1000 * 60 * 90,
    demo: true,
  },
];

export const DEMO_CPU_HISTORY = [
  12, 18, 15, 22, 26, 19, 14, 17, 25, 31, 28, 21, 16, 20, 27, 34, 30, 24, 18, 14, 19, 23, 29,
  26, 21, 17, 22, 27, 25, 20, 16, 23, 28, 24,
];
