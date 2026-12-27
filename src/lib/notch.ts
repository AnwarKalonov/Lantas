import type { McpServer, Session, Settings, Skill } from "./types";

export const NOTCH_BUS = "lantas.notch";
export const NOTCH_AGENTS_KEY = "lantas.notch.agents.v1";
export const NOTCH_CHAT_KEY = "lantas.notch.chat.v1";
export const NOTCH_TIMER_KEY = "lantas.notch.timer.v1";
export const NOTCH_SHELF_KEY = "lantas.notch.shelf.v1";

/** One step of the agent's latest turn, as Coucou lists them. */
export interface NotchAgentStep {
  id: string;
  kind: "read" | "edit" | "bash" | "search" | "plan" | "web" | "git" | "preview" | "tool";
  label: string;
  detail?: string;
  state: "run" | "done" | "error";
  /** Set on an edit step that produced a diff. */
  path?: string;
  added?: number;
  removed?: number;
}

export interface NotchAgentDiffLine {
  type: "add" | "del" | "ctx";
  no: number;
  text: string;
}

export interface NotchAgentFile {
  path: string;
  /** Base name, for the file tab. */
  name: string;
  added: number;
  removed: number;
  status: "M" | "A" | "D";
  /** The newest diff of this file, ready to draw. */
  lines: NotchAgentDiffLine[];
}

export interface NotchAgentShell {
  command: string;
  output: string[];
  state: "run" | "done" | "error";
}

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
  /** What runs this session: "Claude Code", "Codex", "OpenCode"… */
  label?: string;
  /** Steps of the latest assistant turn with tools, in order. */
  steps?: NotchAgentStep[];
  /** Changed files, newest first, each with its latest diff lines. */
  files?: NotchAgentFile[];
  /** The last command and the end of its output. */
  shell?: NotchAgentShell | null;
  cwd?: string;
  /** Set for the sample rows shown in a browser preview. */
  demo?: boolean;
}

export interface NotchChatStep {
  id: string;
  label: string;
  state: "run" | "done" | "error";
}

export interface NotchChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** Tool steps of this reply, shown above the text like the main thread. */
  steps?: NotchChatStep[];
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

/** Skills and enabled MCP servers the main window saved, for the side chat. */
export function readStoredCapabilities(): { skills: Skill[]; mcpServers: McpServer[] } {
  try {
    const raw = localStorage.getItem("lantas.app.v2");
    if (!raw) return { skills: [], mcpServers: [] };
    const parsed = JSON.parse(raw) as { skills?: Skill[]; mcpServers?: McpServer[] };
    return {
      skills: Array.isArray(parsed.skills) ? parsed.skills : [],
      mcpServers: Array.isArray(parsed.mcpServers)
        ? parsed.mcpServers.filter((server) => server && server.enabled)
        : [],
    };
  } catch {
    return { skills: [], mcpServers: [] };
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

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: "Claude Code",
  openai: "Codex",
  opencode: "OpenCode",
  opencode_local: "OpenCode",
  google: "Gemini CLI",
  openrouter: "OpenRouter",
  groq: "Groq",
  nvidia: "NVIDIA",
  ollama: "Ollama",
  lmstudio: "LM Studio",
  custom: "Custom",
};

/** The product that runs the session, for the row beside the thread name. */
export function agentLabelFor(provider: string, agent: string): string {
  const label = PROVIDER_LABELS[provider];
  if (label) return label;
  return agent === "build" ? "Build" : agent === "plan" ? "Plan" : "Chat";
}

const STEP_KINDS: Record<string, NotchAgentStep["kind"]> = {
  read: "read",
  grep: "search",
  edit: "edit",
  terminal: "bash",
  plan: "plan",
  web: "web",
  git: "git",
  preview: "preview",
  deliver: "tool",
};

/**
 * The notch shows a turning magnifier for searches. A screen step that looks
 * in Finder or opens a folder is one of those: use the "search" kind so the
 * collapsed notch and the step row draw the magnifier, not a generic dot.
 */
function stepKindForTool(tool: string, label: string): NotchAgentStep["kind"] {
  const kind = STEP_KINDS[tool] ?? "tool";
  if (tool !== "screen") return kind;
  const text = label.toLowerCase();
  if (/search|find|folder|finder|open/.test(text)) return "search";
  return kind;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function clip(text: string, max = 180): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The latest assistant turn that used a tool, a command or a diff. */
function latestWorkMessage(session: Session): Session["messages"][number] | undefined {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index];
    if (message.role !== "assistant") continue;
    if (
      message.parts.some(
        (part) => part.kind === "tool" || part.kind === "shell" || part.kind === "diff",
      )
    ) {
      return message;
    }
  }
  return undefined;
}

function stepsFromSession(session: Session): NotchAgentStep[] {
  const source = latestWorkMessage(session);
  if (!source) return [];
  const steps: NotchAgentStep[] = [];
  for (const part of source.parts) {
    if (part.kind === "tool") {
      const label = part.label || part.name || part.tool;
      steps.push({
        id: part.id,
        kind: stepKindForTool(part.tool, label),
        label,
        detail: part.detail ? clip(part.detail, 120) : undefined,
        state: part.state,
      });
    } else if (part.kind === "shell") {
      const tail = part.output[part.output.length - 1];
      steps.push({
        id: part.id,
        kind: "bash",
        label: part.command || "Command",
        detail: tail ? clip(tail, 120) : undefined,
        state: part.state,
      });
    } else if (part.kind === "diff") {
      // An edit tool call and the diff it produced are one step, as in Coucou.
      const prev = steps[steps.length - 1];
      if (prev && prev.kind === "edit" && !prev.path) {
        prev.path = part.path;
        prev.added = part.added;
        prev.removed = part.removed;
        prev.detail = `${baseName(part.path)} +${part.added} −${part.removed}`;
      } else {
        steps.push({
          id: part.id,
          kind: "edit",
          label: baseName(part.path),
          detail: `+${part.added} −${part.removed}`,
          state: "done",
          path: part.path,
          added: part.added,
          removed: part.removed,
        });
      }
    }
  }
  return steps.slice(-8);
}

function filesFromSession(session: Session): NotchAgentFile[] {
  const byPath = new Map<string, NotchAgentFile>();
  const order: string[] = [];
  const statusOf = (path: string): "M" | "A" | "D" =>
    session.files.find((file) => file.path === path)?.status ?? "M";
  // Walk backwards so each file keeps its newest diff.
  for (let index = session.messages.length - 1; index >= 0 && byPath.size < 6; index -= 1) {
    const message = session.messages[index];
    if (message.role !== "assistant") continue;
    for (let part = message.parts.length - 1; part >= 0 && byPath.size < 6; part -= 1) {
      const piece = message.parts[part];
      if (piece.kind !== "diff" || byPath.has(piece.path)) continue;
      byPath.set(piece.path, {
        path: piece.path,
        name: baseName(piece.path),
        added: piece.added,
        removed: piece.removed,
        status: statusOf(piece.path),
        lines: piece.lines.slice(0, 90).map((line) => ({
          type: line.type,
          no: line.no,
          text: clip(line.text, 160),
        })),
      });
      order.push(piece.path);
    }
  }
  for (const file of session.files) {
    if (byPath.has(file.path) || byPath.size >= 6) continue;
    byPath.set(file.path, {
      path: file.path,
      name: baseName(file.path),
      added: file.added,
      removed: file.removed,
      status: file.status,
      lines: [],
    });
    order.push(file.path);
  }
  return order.map((path) => byPath.get(path)!).filter(Boolean);
}

function shellFromSession(session: Session): NotchAgentShell | null {
  for (let index = session.messages.length - 1; index >= 0; index -= 1) {
    const message = session.messages[index];
    if (message.role !== "assistant") continue;
    for (let part = message.parts.length - 1; part >= 0; part -= 1) {
      const piece = message.parts[part];
      if (piece.kind !== "shell") continue;
      return {
        command: piece.command,
        output: piece.output.slice(-7).map((line) => clip(line, 150)),
        state: piece.state,
      };
    }
  }
  return null;
}

export function agentsFromSessions(sessions: Session[]): NotchAgent[] {
  return sessions
    .map((session) => {
      const messages = session.messages ?? [];
      const todos = session.todos ?? [];
      const files = session.files ?? [];
      const last = messages[messages.length - 1];
      const lastUser = [...messages].reverse().find((message) => message.role === "user");
      return {
        id: session.id,
        title: session.title,
        agent: session.agent,
        provider: session.provider,
        model: session.model,
        running: Boolean(last?.streaming),
        updated: session.updated,
        preview: (messageText(lastUser) || messageText(last)).slice(0, 220),
        messages: messages.length,
        todosDone: todos.filter((todo) => todo.done).length,
        todosTotal: todos.length,
        added: files.reduce((sum, file) => sum + (file.added || 0), 0),
        removed: files.reduce((sum, file) => sum + (file.removed || 0), 0),
        label: agentLabelFor(session.provider, session.agent),
        steps: stepsFromSession(session),
        files: filesFromSession(session),
        shell: shellFromSession(session),
        cwd: session.cwd,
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
    title: "korus",
    agent: "build",
    provider: "anthropic",
    model: "claude-opus-4-5",
    running: true,
    updated: Date.now(),
    preview: "Fix the invoice total and make the test suite pass.",
    messages: 8,
    todosDone: 3,
    todosTotal: 4,
    added: 9,
    removed: 2,
    label: "Claude Code",
    cwd: "~/Projects/korus",
    steps: [
      { id: "s1", kind: "read", label: "Read", detail: "src/invoice.ts", state: "done" },
      {
        id: "s2",
        kind: "edit",
        label: "Edit",
        detail: "invoice.ts +9 −2",
        state: "done",
        path: "src/invoice.ts",
        added: 9,
        removed: 2,
      },
      { id: "s3", kind: "bash", label: "Bash", detail: "npm test", state: "run" },
    ],
    files: [
      {
        path: "src/invoice.ts",
        name: "invoice.ts",
        added: 9,
        removed: 2,
        status: "M",
        lines: [
          { type: "ctx", no: 10, text: "import { Item } from './types'" },
          { type: "ctx", no: 11, text: "" },
          { type: "ctx", no: 12, text: "const TVA = 0.196" },
          { type: "ctx", no: 13, text: "" },
          { type: "ctx", no: 14, text: "export function total(items: Item[]) {" },
          { type: "del", no: 15, text: "  const sum = items.reduce((s, i) => s + i.price, 0.2)" },
          { type: "add", no: 15, text: "  const sum = items.reduce((s, i) => s + i.price, 0)" },
          { type: "add", no: 16, text: "  return sum * (1 + TVA)" },
          { type: "ctx", no: 17, text: "}" },
        ],
      },
    ],
    shell: {
      command: "npm test",
      output: ["PASS tests/invoice.test.ts", "Tests: 48 passed, 48 total"],
      state: "run",
    },
    demo: true,
  },
  {
    id: "demo-2",
    title: "audit-browser",
    agent: "plan",
    provider: "openai",
    model: "gpt-5.2",
    running: false,
    updated: Date.now() - 1000 * 60 * 2,
    preview: "Check the loopback bridge and report anything that can drop a message between the extension and the page.",
    messages: 6,
    todosDone: 4,
    todosTotal: 4,
    added: 0,
    removed: 0,
    label: "Codex",
    cwd: "~/Projects/lantas",
    steps: [
      { id: "s4", kind: "read", label: "Read", detail: "src/lib/bridge.ts", state: "done" },
      { id: "s5", kind: "search", label: "Search", detail: "bridge", state: "done" },
      { id: "s6", kind: "bash", label: "Bash", detail: "npm test", state: "done" },
    ],
    files: [],
    shell: {
      command: "npm test",
      output: ["PASS tests/bridge.test.ts", "Tests: 48 passed, 48 total"],
      state: "done",
    },
    demo: true,
  },
  {
    id: "demo-3",
    title: "settings-modal",
    agent: "build",
    provider: "anthropic",
    model: "claude-sonnet-4-5",
    running: false,
    updated: Date.now() - 1000 * 60 * 26,
    preview: "Split the appearance section into its own panel and keep the tab order.",
    messages: 21,
    todosDone: 4,
    todosTotal: 4,
    added: 18,
    removed: 6,
    label: "Claude Code",
    cwd: "~/Projects/lantas",
    steps: [
      { id: "s7", kind: "read", label: "Read", detail: "SettingsModal.tsx", state: "done" },
      {
        id: "s8",
        kind: "edit",
        label: "Edit",
        detail: "SettingsModal.tsx +18 −6",
        state: "done",
        path: "src/components/SettingsModal.tsx",
        added: 18,
        removed: 6,
      },
    ],
    files: [
      {
        path: "src/components/SettingsModal.tsx",
        name: "SettingsModal.tsx",
        added: 18,
        removed: 6,
        status: "M",
        lines: [
          { type: "ctx", no: 118, text: "const [tab, setTab] = useState<SettingsTab>(\"general\");" },
          { type: "del", no: 119, text: "  const tabs = [\"general\", \"appearance\", \"notch\"];" },
          { type: "add", no: 119, text: "  const tabs = [\"general\", \"appearance\", \"notch\", \"advanced\"];" },
          { type: "add", no: 120, text: "  const panel = tab === \"appearance\" ? appearancePanel : mainPanel;" },
          { type: "ctx", no: 121, text: "" },
          { type: "ctx", no: 122, text: "  return (" },
          { type: "ctx", no: 123, text: "    <div className=\"settings\">" },
        ],
      },
    ],
    shell: null,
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
