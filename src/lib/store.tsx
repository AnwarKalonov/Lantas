import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CustomCommand,
  AgentId,
  LiveCommand,
  AppState,
  McpServer,
  Message,
  Mode,
  Project,
  ProviderConfig,
  ProviderId,
  Session,
  Settings,
  Skill,
  StagedChange,
  ViewId,
  WorkspaceFile,
} from "./types";
import { DEFAULT_SETTINGS, PROVIDERS, SKILL_SEEDS, seedState } from "./data";
import { normalizeBoringNotch } from "./notchBoring";
import { sanitizeThemePack, sanitizeUi } from "./themes";
import { uid } from "./util";
import { deleteWorkspacePath, writeWorkspacePath } from "./workspace";

const STORAGE_KEY = "lantas.app.v2";
/** Threads that shipped as sample content in earlier builds. */
const DEMO_THREADS = new Set(["ses_streams", "ses_auth", "ses_ci"]);
const LEGACY_KEY = "lantas.workspace.v1";

export interface ToastMessage {
  id: string;
  text: string;
  tone: "default" | "error";
}

interface Store {
  state: AppState;
  activeSession: Session | null;
  createSession: (
    agent?: AgentId,
    provider?: ProviderId,
    model?: string,
    options?: { project?: string; surface?: Mode; title?: string; background?: boolean },
  ) => string;
  selectSession: (id: string | null) => void;
  deleteSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
  addProject: (name: string, root: string) => Project;
  removeProject: (root: string) => void;
  updateSession: (id: string, updater: (session: Session) => Session) => void;
  addMessage: (sessionId: string, message: Message) => void;
  patchMessage: (
    sessionId: string,
    messageId: string,
    updater: (message: Message) => Message,
  ) => void;
  setSettings: (patch: Partial<Settings>) => void;
  updateProvider: (id: ProviderId, patch: Partial<ProviderConfig>) => void;
  addSkill: (skill: Skill) => void;
  updateSkill: (id: string, patch: Partial<Skill>) => void;
  deleteSkill: (id: string) => void;
  addMcp: (server: McpServer) => void;
  updateMcp: (id: string, patch: Partial<McpServer>) => void;
  deleteMcp: (id: string) => void;
  setCommands: (commands: CustomCommand[]) => void;
  setView: (view: ViewId) => void;
  setMode: (mode: Mode) => void;
  setBrowserUrl: (url: string) => void;
  setWorkspace: (name: string, files: WorkspaceFile[], root?: string) => void;
  patchWorkspaceFile: (path: string, text: string) => void;
  removeWorkspaceFile: (path: string) => void;
  clearWorkspace: () => void;
  /** Assistant edits waiting for Keep or Decline in the IDE. */
  staged: StagedChange[];
  stageChange: (path: string, after: string, applied?: boolean) => void;
  keepStaged: () => Promise<number>;
  discardStaged: () => Promise<void>;
  keepChange: (path: string) => Promise<boolean>;
  discardChange: (path: string) => Promise<void>;
  /** Replace the current state with the last good copy written to disk. */
  recoverSession: () => Promise<boolean>;
  /** Force an immediate disk save, used after each assistant turn. */
  checkpoint: () => Promise<boolean>;
  undo: (sessionId: string) => void;
  redo: (sessionId: string) => void;
  toggleSidebar: () => void;
  togglePanel: () => void;
  setPanelOpen: (open: boolean) => void;
  toast: ToastMessage | null;
  notify: (text: string, tone?: "default" | "error") => void;
}

const StoreContext = createContext<Store | null>(null);

function normalizeSession(raw: any): Session {
  const model = typeof raw.model === "string" ? raw.model : "claude-opus-4-5";
  const legacy: Record<string, string> = {
    opus: "claude-opus-4-5",
    sonnet: "claude-sonnet-4-5",
    gpt: "gpt-5.1",
    local: "qwen3-coder:30b",
  };
  // Older sessions on disk may predate `todos`, `files` or `parts`. Give every
  // list a safe default so the context panel, the to-do list and the notch
  // bridge never read from undefined.
  const messages = (Array.isArray(raw.messages) ? raw.messages : [])
    .filter((message: any) => message && typeof message === "object")
    .map((message: any) => ({
      ...message,
      parts: Array.isArray(message.parts) ? message.parts : [],
    }));
  const todos = (Array.isArray(raw.todos) ? raw.todos : [])
    .filter((todo: any) => todo && typeof todo === "object" && typeof todo.text === "string")
    .map((todo: any) => ({
      id: typeof todo.id === "string" && todo.id ? todo.id : uid("todo"),
      text: todo.text,
      done: Boolean(todo.done),
      ...(todo.active ? { active: true } : {}),
      ...(todo.by === "ai" || todo.by === "user" ? { by: todo.by } : {}),
    }));
  const files = (Array.isArray(raw.files) ? raw.files : [])
    .filter((file: any) => file && typeof file.path === "string")
    .map((file: any) => ({
      path: file.path,
      added: Number(file.added) || 0,
      removed: Number(file.removed) || 0,
      status: file.status === "A" || file.status === "D" ? file.status : "M",
    }));
  return {
    ...raw,
    messages,
    todos,
    files,
    provider: (raw.provider as ProviderId) ?? (raw.model === "gpt" ? "openai" : "anthropic"),
    model: legacy[model] ?? model,
    surface: raw.surface === "browser" ? "browser" : "chat",
    project: typeof raw.project === "string" && raw.project ? raw.project : undefined,
  } as Session;
}

function projectLabel(root: string) {
  const parts = root.split("/").filter((part) => part && part !== "~" && part !== ".");
  const last = parts[parts.length - 1] ?? "Project";
  return last.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/**
 * Projects are stored explicitly so an empty one still has a row. Threads that
 * carry a project from an older build are folded in so no folder disappears.
 */
function normalizeProjects(raw: any, sessions: Session[]): Project[] {
  const projects: Project[] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const root = typeof item?.root === "string" ? item.root.trim() : "";
      if (!root || seen.has(root)) continue;
      seen.add(root);
      projects.push({
        id: typeof item.id === "string" ? item.id : uid("prj"),
        name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : projectLabel(root),
        root,
        created: Number(item.created) || Date.now(),
      });
    }
  }
  for (const session of sessions) {
    const root = session.project;
    if (!root || seen.has(root)) continue;
    seen.add(root);
    projects.push({
      id: uid("prj"),
      name: projectLabel(root),
      root,
      created: session.created,
    });
  }
  return projects;
}

function normalizeLive(raw: any): Settings["live"] {
  const base = DEFAULT_SETTINGS.live;
  const commands = Array.isArray(raw?.commands)
    ? raw.commands
        .filter((item: any) => item && typeof item.phrase === "string" && typeof item.target === "string")
        .map((item: any) => ({
          id: typeof item.id === "string" && item.id ? item.id : uid("lcmd"),
          phrase: item.phrase.trim(),
          action:
            item.action === "open_url" || item.action === "shortcut" ? item.action : "open_app",
          target: item.target.trim(),
        }))
        .filter((item: LiveCommand) => item.phrase && item.target)
    : [];
  return {
    wakeWord:
      typeof raw?.wakeWord === "string" && raw.wakeWord.trim()
        ? raw.wakeWord.trim().toLowerCase().slice(0, 32)
        : base.wakeWord,
    voiceEngine:
      raw?.voiceEngine === "kokoro" || raw?.voiceEngine === "custom" || raw?.voiceEngine === "system"
        ? raw.voiceEngine
        : base.voiceEngine,
    kokoroVoice:
      typeof raw?.kokoroVoice === "string" && raw.kokoroVoice ? raw.kokoroVoice : base.kokoroVoice,
    commands,
  };
}

const TASK_MODEL_IDS = ["chat", "notch", "live", "browser", "routines", "subagent"] as const;

/** Keeps only valid provider/model overrides for the known task slots. */
function normalizeTaskModels(raw: any): Settings["taskModels"] {
  const out: Settings["taskModels"] = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of TASK_MODEL_IDS) {
    const entry = raw[key];
    if (!entry || typeof entry !== "object") continue;
    const provider = typeof entry.provider === "string" ? entry.provider : "";
    const model = typeof entry.model === "string" ? entry.model.trim() : "";
    if (!provider || !model) continue;
    if (!PROVIDERS.some((meta) => meta.id === provider)) continue;
    out[key] = { provider: provider as ProviderId, model };
  }
  return out;
}

function normalizeSettings(raw: any): Settings {
  const merged = {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
    providers: { ...DEFAULT_SETTINGS.providers, ...(raw?.providers ?? {}) },
    taskModels: normalizeTaskModels(raw?.taskModels),
    // Blue was the old default. Treat it as Mono so saved settings switch to
    // the white ink accent instead of bringing the blue icons back.
    accent: ["violet", "green", "amber", "rose", "mono"].includes(raw?.accent ?? "")
      ? (raw?.accent as Settings["accent"])
      : DEFAULT_SETTINGS.accent,
    chatSize: ["small", "default", "large"].includes(raw?.chatSize ?? "")
      ? (raw?.chatSize as Settings["chatSize"])
      : DEFAULT_SETTINGS.chatSize,
    ui: sanitizeUi(raw?.ui),
    themePack: sanitizeThemePack(raw?.themePack),
    controlPointer: raw?.controlPointer === "system" ? "system" : "ai",
    // Terminal access is on by default now. Existing installs that saved
    // terminalAccess:false before this default existed get the new default
    // once; after that, turning it off in Settings sticks.
    terminalAccess: raw?.terminalOn === true ? Boolean(raw?.terminalAccess) : DEFAULT_SETTINGS.terminalAccess,
    terminalOn: true,
    activationFx: raw?.activationFx ?? DEFAULT_SETTINGS.activationFx,
    voice: {
      speakReplies: raw?.voice?.speakReplies ?? DEFAULT_SETTINGS.voice.speakReplies,
      engine: ["system", "kokoro", "custom"].includes(raw?.voice?.engine)
        ? (raw.voice.engine as Settings["voice"]["engine"])
        : DEFAULT_SETTINGS.voice.engine,
      kokoroVoice:
        typeof raw?.voice?.kokoroVoice === "string" && raw.voice.kokoroVoice
          ? raw.voice.kokoroVoice
          : DEFAULT_SETTINGS.voice.kokoroVoice,
      customVoiceId:
        typeof raw?.voice?.customVoiceId === "string" ? raw.voice.customVoiceId : "",
      customVoices: Array.isArray(raw?.voice?.customVoices)
        ? raw.voice.customVoices
            .filter((item: any) => item && typeof item === "object" && typeof item.id === "string")
            .map((item: any) => ({
              id: String(item.id),
              name: typeof item.name === "string" && item.name.trim() ? item.name : "Custom voice",
              endpoint: typeof item.endpoint === "string" ? item.endpoint : "",
              model: typeof item.model === "string" ? item.model : "",
              voice: typeof item.voice === "string" ? item.voice : "",
              language: typeof item.language === "string" ? item.language : "English",
              instructions: typeof item.instructions === "string" ? item.instructions : "",
              refAudio: typeof item.refAudio === "string" ? item.refAudio : "",
              refText: typeof item.refText === "string" ? item.refText : "",
              apiKey: typeof item.apiKey === "string" ? item.apiKey : "",
              speed:
                typeof item.speed === "number" && Number.isFinite(item.speed)
                  ? Math.min(2, Math.max(0.5, item.speed))
                  : 1,
            }))
        : [],
      voiceId: typeof raw?.voice?.voiceId === "string" ? raw.voice.voiceId : "",
      rate:
        typeof raw?.voice?.rate === "number" && Number.isFinite(raw.voice.rate)
          ? Math.min(1.7, Math.max(0.5, raw.voice.rate))
          : DEFAULT_SETTINGS.voice.rate,
      pitch:
        typeof raw?.voice?.pitch === "number" && Number.isFinite(raw.voice.pitch)
          ? Math.min(2, Math.max(0.5, raw.voice.pitch))
          : DEFAULT_SETTINGS.voice.pitch,
      language:
        typeof raw?.voice?.language === "string" && raw.voice.language
          ? raw.voice.language
          : DEFAULT_SETTINGS.voice.language,
      autoSend: raw?.voice?.autoSend ?? DEFAULT_SETTINGS.voice.autoSend,
    },
    notch: {
      enabled: raw?.notch?.enabled ?? DEFAULT_SETTINGS.notch.enabled,
      shortcut: raw?.notch?.shortcut ?? DEFAULT_SETTINGS.notch.shortcut,
      chatShortcut: raw?.notch?.chatShortcut ?? DEFAULT_SETTINGS.notch.chatShortcut,
      hoverExpand: raw?.notch?.hoverExpand ?? DEFAULT_SETTINGS.notch.hoverExpand,
      hideWhenIdle: raw?.notch?.hideWhenIdle ?? DEFAULT_SETTINGS.notch.hideWhenIdle,
      agentAlerts: raw?.notch?.agentAlerts ?? DEFAULT_SETTINGS.notch.agentAlerts,
      appearance: ["graphite", "warm", "frost", "terminal"].includes(
        raw?.notch?.appearance ?? "",
      )
        ? (raw?.notch?.appearance as Settings["notch"]["appearance"])
        : DEFAULT_SETTINGS.notch.appearance,
      scale:
        typeof raw?.notch?.scale === "number" && Number.isFinite(raw.notch.scale)
          ? Math.min(1.35, Math.max(0.75, raw.notch.scale))
          : DEFAULT_SETTINGS.notch.scale,
      collapsedContent: ["both", "time", "agents", "clean"].includes(
        raw?.notch?.collapsedContent ?? "",
      )
        ? (raw?.notch?.collapsedContent as Settings["notch"]["collapsedContent"])
        : DEFAULT_SETTINGS.notch.collapsedContent,
      liveActivity: raw?.notch?.liveActivity ?? DEFAULT_SETTINGS.notch.liveActivity,
      characters: raw?.notch?.characters ?? DEFAULT_SETTINGS.notch.characters,
      showTimer: raw?.notch?.showTimer ?? DEFAULT_SETTINGS.notch.showTimer,
      sound: raw?.notch?.sound ?? DEFAULT_SETTINGS.notch.sound,
      soundVolume:
        typeof raw?.notch?.soundVolume === "number"
          ? Math.min(1, Math.max(0, raw.notch.soundVolume))
          : DEFAULT_SETTINGS.notch.soundVolume,
      autoCollapse:
        typeof raw?.notch?.autoCollapse === "number"
          ? Math.max(0, Math.min(3600, raw.notch.autoCollapse))
          : DEFAULT_SETTINGS.notch.autoCollapse,
      boring: normalizeBoringNotch(raw?.notch?.boring),
    },
    live: normalizeLive(raw?.live),
  } as Settings;
  // Removed themes (Liquid Glass, Pixel) fall back to dark.
  if (["glass", "pixel"].includes(String(merged.theme))) merged.theme = "dark";
  merged.onboardingDone = raw?.onboardingDone === true;
  return merged;
}

/**
 * Built-in skills ship with the app, so they are replaced on load while a
 * user's enable/disable choice is preserved by name. Custom and plugin skills
 * are never touched.
 */
function mergeBuiltins(stored: Skill[] | undefined, fallback: Skill[]): Skill[] {
  if (!stored) return fallback;
  const choice = new Map(stored.filter((skill) => skill.builtin).map((skill) => [skill.name, skill.enabled]));
  const custom = stored.filter((skill) => !skill.builtin);
  const builtins = SKILL_SEEDS.map((skill) => ({
    ...skill,
    enabled: choice.get(skill.name) ?? skill.enabled,
  }));
  return [...builtins, ...custom];
}

function stateFromStored(parsed: Partial<AppState> | null, fallback: AppState): AppState | null {
  if (!parsed || !Array.isArray(parsed.sessions)) return null;
  const sessions = (parsed.sessions as Session[])
    .map(normalizeSession)
    .filter((session) => !DEMO_THREADS.has(session.id));
  // One-time migration: project threads made before this version started as
  // Chat, which refused write, terminal and preview tools. Start them in Build;
  // the user can still pick Chat again for any thread.
  try {
    if (typeof localStorage !== "undefined" && !localStorage.getItem("lantas.migration.projectBuild")) {
      for (const session of sessions) {
        if (session.project && session.agent === "chat") session.agent = "build";
      }
      localStorage.setItem("lantas.migration.projectBuild", "1");
    }
  } catch {
    /* storage can be missing in tests */
  }
  const activeId =
    typeof parsed.activeId === "string" && sessions.some((session) => session.id === parsed.activeId)
      ? parsed.activeId
      : (sessions[0]?.id ?? null);
  // A dropped-file workspace lives only in memory. Keeping its name after a
  // reload would label an empty workspace as if the folder were still open.
  const workspaceRoot = typeof parsed.workspaceRoot === "string" ? parsed.workspaceRoot : "";
  return {
    sessions,
    projects: normalizeProjects((parsed as Partial<AppState>).projects, sessions),
    activeId,
    view: (parsed.view as ViewId) === "safety" ? "safety" : (parsed.view === "chats" || parsed.view === "skills" || parsed.view === "integrations" || parsed.view === "routines" || parsed.view === "clipboard" ? (parsed.view as ViewId) : "chats"),
    mode: parsed.mode === "browser" ? "browser" : "chat",
    browserUrl: typeof parsed.browserUrl === "string" ? parsed.browserUrl : "https://example.com",
    workspace: [],
    workspaceName: workspaceRoot ? parsed.workspaceName ?? "" : "",
    workspaceRoot,
    settings: normalizeSettings(parsed.settings),
    skills: mergeBuiltins(parsed.skills, fallback.skills),
    mcpServers: parsed.mcpServers ?? fallback.mcpServers,
    commands: parsed.commands ?? [],
    sidebarOpen: parsed.sidebarOpen ?? true,
    panelOpen: parsed.panelOpen ?? true,
  };
}

function loadState(): AppState {
  const fallback = seedState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = stateFromStored(JSON.parse(raw) as Partial<AppState>, fallback);
      if (stored) return stored;
    }

    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as { sessions?: any[]; settings?: any };
      if (Array.isArray(parsed.sessions)) {
        return {
          ...fallback,
          sessions: parsed.sessions.map(normalizeSession),
          settings: normalizeSettings({
            ...(parsed.settings ?? {}),
            providers: fallback.settings.providers,
            defaultProvider: "anthropic",
            defaultModel: "claude-opus-4-5",
          }),
        };
      }
    }
  } catch {
    return fallback;
  }
  return fallback;
}

/* ── durable disk state ────────────────────────────────────────────────── */

const DISK_FILE = "sessions.json";
let cachedDiskDir = "";
let diskChain: Promise<void> = Promise.resolve();
const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * `~/Library/Application Support/Lantas` on macOS, and the equivalent app-data
 * directory on Windows and Linux. appDataDir points at the bundle identifier,
 * so its parent plus the product name is the stable product-level folder.
 */
async function diskDir(): Promise<string> {
  if (cachedDiskDir) return cachedDiskDir;
  const path = await import("@tauri-apps/api/path");
  const parent = await path.dirname(await path.appDataDir());
  const dir = await path.join(parent, "Lantas");
  const fs = await import("@tauri-apps/plugin-fs");
  await fs.mkdir(dir, { recursive: true }).catch((error) => {
    // mkdir is not idempotent on every platform; an existing directory is fine.
    if (!/exist/i.test(error instanceof Error ? error.message : String(error))) throw error;
  });
  cachedDiskDir = dir;
  return dir;
}

async function diskPath(): Promise<string> {
  const path = await import("@tauri-apps/api/path");
  return path.join(await diskDir(), DISK_FILE);
}

async function readDiskState(): Promise<Partial<AppState> | null> {
  if (!isDesktop()) return null;
  const fs = await import("@tauri-apps/plugin-fs");
  const file = await diskPath();
  const text = await fs.readTextFile(file);
  return JSON.parse(text) as Partial<AppState>;
}

/**
 * The phone server writes the same sessions.json while the desktop app runs.
 * When the desktop saves its in-memory snapshot over that file, keep the chats
 * and projects the phone added or extended since this snapshot was saved.
 */
function mergeExternalChanges(snapshot: DiskSnapshot, disk: unknown): DiskSnapshot {
  if (!disk || typeof disk !== "object") return snapshot;
  const stored = disk as { sessions?: unknown; projects?: unknown };
  const savedAt = Number(snapshot.savedAt) || 0;
  const sessions = [...snapshot.sessions];
  const seen = new Map(sessions.map((session, index) => [session.id, index]));
  for (const raw of Array.isArray(stored.sessions) ? stored.sessions : []) {
    const incoming = raw as Session;
    if (!incoming || typeof incoming.id !== "string") continue;
    const at = seen.get(incoming.id);
    const incomingAt = Number(incoming.updated) || 0;
    if (at === undefined) {
      if (incomingAt > savedAt) {
        seen.set(incoming.id, sessions.length);
        sessions.push(incoming);
      }
      continue;
    }
    const local = sessions[at];
    if (local.messages?.some((message) => message.streaming)) continue;
    if (incomingAt <= (Number(local.updated) || 0)) {
      // The phone may have merged extra messages into the same chat without a newer stamp.
      const known = new Set((local.messages ?? []).map((message) => message.id));
      const extra = (incoming.messages ?? []).filter((message) => message?.id && !known.has(message.id));
      if (extra.length) {
        sessions[at] = {
          ...local,
          messages: [...local.messages, ...extra].sort((a, b) => (a.created ?? 0) - (b.created ?? 0)),
        };
      }
      continue;
    }
    const byId = new Map<string, Message>();
    for (const message of [...(local.messages ?? []), ...(incoming.messages ?? [])]) {
      if (!message?.id) continue;
      const existing = byId.get(message.id);
      if (!existing || (message.parts?.length ?? 0) >= (existing.parts?.length ?? 0)) byId.set(message.id, message);
    }
    sessions[at] = {
      ...local,
      ...incoming,
      messages: [...byId.values()].sort((a, b) => (a.created ?? 0) - (b.created ?? 0)),
    };
  }
  const projects = [...snapshot.projects];
  const seenProjects = new Map(projects.map((project, index) => [project.id, index]));
  // Phone projects carry an `updated` stamp; desktop projects only have `created`.
  const projectAt = (project: Project): number =>
    Number((project as unknown as { updated?: number }).updated ?? project.created) || 0;
  for (const raw of Array.isArray(stored.projects) ? stored.projects : []) {
    const incoming = raw as Project & { root?: string; updated?: number };
    if (!incoming || typeof incoming.id !== "string") continue;
    const at = seenProjects.get(incoming.id);
    const incomingAt = projectAt(incoming);
    if (at === undefined) {
      if (incomingAt > savedAt) {
        seenProjects.set(incoming.id, projects.length);
        projects.push({ ...incoming, root: incoming.root ?? "" });
      }
    } else if (incomingAt > projectAt(projects[at])) {
      // The desktop folder stays the folder for this project.
      projects[at] = { ...projects[at], ...incoming, root: projects[at].root || incoming.root || "" };
    }
  }
  return { ...snapshot, sessions, projects };
}

/** Serialize writes so an older snapshot can never land after a newer one. */
async function writeDiskState(snapshot: ReturnType<typeof stateForDisk>): Promise<void> {
  if (!isDesktop()) return;
  diskChain = diskChain.catch(() => undefined).then(async () => {
    const file = await diskPath();
    const fs = await import("@tauri-apps/plugin-fs");
    let outgoing: DiskSnapshot = snapshot;
    try {
      const existing: unknown = JSON.parse(await fs.readTextFile(file));
      outgoing = mergeExternalChanges(snapshot, existing);
    } catch {
      /* no file yet, or unreadable: write this snapshot as it is */
    }
    await fs.writeTextFile(file, JSON.stringify(outgoing));
  });
  await diskChain;
}

type DiskSnapshot = ReturnType<typeof stateForDisk>;

/**
 * One message small enough for the browser mirror: no screenshots, no undo
 * snapshots, and the long tool output capped. The disk copy is untouched.
 */
function trimMessageForStorage(message: Message): Message {
  return {
    ...message,
    attachments: message.attachments?.filter((attachment) => attachment.kind !== "image"),
    parts: message.parts.map((part) => {
      switch (part.kind) {
        case "text":
          return { ...part, text: part.text.slice(0, 12_000) };
        case "reasoning":
          return { ...part, text: part.text.slice(0, 2_000) };
        case "shell":
          return {
            ...part,
            output: part.output.slice(-40).map((line) => line.slice(0, 400)),
          };
        case "diff":
          return { ...part, lines: part.lines.slice(0, 120) };
        case "tool":
          return part.detail ? { ...part, detail: part.detail.slice(0, 300) } : part;
        default:
          return part;
      }
    }),
  };
}

/**
 * A mirror small enough to fit localStorage's ~5 MB budget.
 *
 * The previous version only dropped images, so a long session still carried
 * every terminal line and reasoning block and the quota error came back. This
 * keeps the recent conversations and trims each message; the disk copy holds
 * the whole thing.
 */
function compactForStorage(snapshot: DiskSnapshot) {
  return {
    ...snapshot,
    sessions: snapshot.sessions.slice(0, 12).map((session) => ({
      ...session,
      past: undefined,
      future: undefined,
      messages: session.messages.slice(-40).map(trimMessageForStorage),
    })),
  };
}

/** Last resort: the open conversation only, so a reload is never blank. */
function minimalForStorage(snapshot: DiskSnapshot) {
  const active =
    snapshot.sessions.find((session) => session.id === snapshot.activeId) ?? snapshot.sessions[0];
  return {
    ...snapshot,
    sessions: active
      ? [
          {
            ...active,
            past: undefined,
            future: undefined,
            messages: active.messages.slice(-10).map(trimMessageForStorage),
          },
        ]
      : [],
  };
}

function stateForDisk(state: AppState) {
  return {
    savedAt: Date.now(),
    sessions: state.sessions,
    projects: state.projects,
    activeId: state.activeId,
    view: state.view,
    mode: state.mode,
    browserUrl: state.browserUrl,
    workspaceName: state.workspaceName,
    workspaceRoot: state.workspaceRoot,
    settings: state.settings,
    skills: state.skills,
    mcpServers: state.mcpServers,
    commands: state.commands,
    sidebarOpen: state.sidebarOpen,
    panelOpen: state.panelOpen,
  };
}

export function LantasProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(loadState);
  const [staged, setStaged] = useState<StagedChange[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [hydrated, setHydrated] = useState(() => !isDesktop());
  const toastTimer = useRef<number | undefined>(undefined);
  const stateRef = useRef(state);
  stateRef.current = state;
  const stagedRef = useRef(staged);
  stagedRef.current = staged;
  const diskWarned = useRef(false);
  const wasStreaming = useRef(false);
  // Saving is debounced and has a hard max wait so a streaming reply never
  // rewrites the whole store on every token. Leaving the window flushes early.
  const saveDebounce = useRef<number | undefined>(undefined);
  const saveMaxWait = useRef<number | undefined>(undefined);
  const hydratedRef = useRef(hydrated);
  hydratedRef.current = hydrated;

  const flushSave = useCallback(() => {
    if (!hydratedRef.current) return;
    window.clearTimeout(saveDebounce.current);
    window.clearTimeout(saveMaxWait.current);
    saveDebounce.current = undefined;
    saveMaxWait.current = undefined;
    const snapshot = stateForDisk(stateRef.current);
    const streamingNow = stateRef.current.sessions.some(
      (session) => session.messages[session.messages.length - 1]?.streaming === true,
    );
    // The browser mirror is a synchronous JSON copy on the main thread. Skip
    // it while a reply streams on desktop, where the disk copy is the real
    // save; the web build keeps the trimmed fallback up to date.
    if (!streamingNow || !isDesktop()) {
      const candidates = isDesktop()
        ? [compactForStorage(snapshot), minimalForStorage(snapshot)]
        : [snapshot, compactForStorage(snapshot), minimalForStorage(snapshot)];
      let mirrored = false;
      for (const candidate of candidates) {
        try {
          localStorage.removeItem(STORAGE_KEY);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(candidate));
          mirrored = true;
          break;
        } catch {
          // The next candidate is smaller; try it.
        }
      }
      if (!mirrored && !isDesktop() && !diskWarned.current) {
        diskWarned.current = true;
        setToast({
          id: uid("toast"),
          text: "Browser storage is full; this tab will keep the conversation until it closes.",
          tone: "error",
        });
      }
    }

    void writeDiskState(snapshot).catch((error) => {
      if (diskWarned.current) return;
      diskWarned.current = true;
      setToast({
        id: uid("toast"),
        text: `Could not save to disk: ${
          error instanceof Error ? error.message : String(error)
        }`,
        tone: "error",
      });
    });
  }, []);

  // Desktop boots from the last disk write. localStorage is the fallback for
  // the browser build and for a first launch where no file exists yet.
  useEffect(() => {
    if (!isDesktop()) return;
    let cancelled = false;
    void (async () => {
      try {
        const parsed = await readDiskState();
        const disk = stateFromStored(parsed, seedState());
        if (!cancelled && disk) {
          setState((prev) =>
            disk.sessions.length === 0 && prev.sessions.length > 0 ? prev : disk,
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // A missing file is normal on first launch; a permission or parse
        // failure is worth showing because the next save may also fail.
        if (!/no such file|not found|os error 2/i.test(message)) {
          setToast({ id: uid("toast"), text: `Disk backup unavailable: ${message}`, tone: "error" });
        }
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    // Trailing debounce: a burst of token updates writes once after it settles.
    window.clearTimeout(saveDebounce.current);
    saveDebounce.current = window.setTimeout(flushSave, 800);
    // Hard ceiling: even a very long streaming turn saves at most every 4.5 s.
    if (saveMaxWait.current === undefined) {
      saveMaxWait.current = window.setTimeout(flushSave, 4500);
    }
  }, [state, hydrated, flushSave]);

  // Closing, reloading or hiding the window flushes any pending save at once.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushSave();
    };
    window.addEventListener("pagehide", flushSave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushSave);
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(saveDebounce.current);
      window.clearTimeout(saveMaxWait.current);
    };
  }, [flushSave]);

  const notify = useCallback((text: string, tone: "default" | "error" = "default") => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: uid("toast"), text, tone });
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const checkpoint = useCallback<Store["checkpoint"]>(async () => {
    try {
      await writeDiskState(stateForDisk(stateRef.current));
      return true;
    } catch (error) {
      notify(
        `Could not checkpoint the session: ${
          error instanceof Error ? error.message : String(error)
        }`,
        "error",
      );
      return false;
    }
  }, [notify]);

  // A streaming assistant message is the turn boundary. Save as soon as it
  // flips to complete instead of waiting for the next debounced change.
  const streamingNow = state.sessions.some(
    (session) => session.messages[session.messages.length - 1]?.streaming === true,
  );
  useEffect(() => {
    if (wasStreaming.current && !streamingNow && isDesktop()) void checkpoint();
    wasStreaming.current = streamingNow;
  }, [checkpoint, streamingNow]);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const recoverSession = useCallback<Store["recoverSession"]>(async () => {
    try {
      const parsed = await readDiskState();
      const disk = stateFromStored(parsed, seedState());
      if (!disk) {
        notify("No usable disk backup was found.", "error");
        return false;
      }
      setState(disk);
      notify("Restored sessions from the last disk save.");
      return true;
    } catch (error) {
      notify(
        `Could not read the disk backup: ${
          error instanceof Error ? error.message : String(error)
        }`,
        "error",
      );
      return false;
    }
  }, [notify]);

  const createSession = useCallback<Store["createSession"]>((agent, provider, model, options) => {
    // A background session (a routine run) must not steal the thread the user
    // is reading or continue an empty draft thread.
    const background = Boolean(options?.background);
    const surface = background ? "chat" : (options?.surface ?? stateRef.current.mode);
    // “New thread” on an untouched thread should focus that thread rather than
    // stacking empty ones in the sidebar every time the plus is pressed. A
    // project's + is different: it always starts a thread in that project.
    const active = options?.project || background
      ? undefined
      : stateRef.current.sessions.find(
          (session) =>
            session.id === stateRef.current.activeId &&
            (session.surface ?? "chat") === surface &&
            !session.project,
        );
    if (active && active.messages.length === 0) {
      setState((prev) => ({ ...prev, activeId: active.id }));
      return active.id;
    }
    const id = uid("ses");
    setState((prev) => {
      const nextProvider = provider ?? prev.settings.defaultProvider;
      const nextModel = model ?? prev.settings.defaultModel;
      const local = PROVIDERS.find((item) => item.id === nextProvider)?.local;
      const session: Session = {
        id,
        title: options?.title ?? "New session",
        cwd: options?.project ?? "~/dev/lantas",
        project: options?.project,
        branch: "main",
        created: Date.now(),
        updated: Date.now(),
        messages: [],
        todos: [],
        files: [],
        tokens: 0,
        contextWindow: local ? 32_000 : 200_000,
        cost: 0,
        // A project thread starts in Build so it can write files and run
        // commands right away, even when its folder is still empty.
        agent: agent ?? (options?.project ? "build" : prev.settings.defaultAgent),
        provider: nextProvider,
        model: nextModel,
        surface,
      };
      return {
        ...prev,
        sessions: [session, ...prev.sessions],
        activeId: background ? prev.activeId : id,
      };
    });
    return id;
  }, []);

  const selectSession = useCallback<Store["selectSession"]>((id) => {
    setState((prev) => {
      const session = prev.sessions.find((item) => item.id === id);
      const surface = session?.surface ?? "chat";
      return { ...prev, activeId: id, mode: id ? surface : prev.mode, view: id ? "chats" : prev.view };
    });
  }, []);

  const addProject = useCallback<Store["addProject"]>((name, root) => {
    const cleanRoot = root.trim();
    const existing = stateRef.current.projects.find((project) => project.root === cleanRoot);
    if (existing) return existing;
    const project: Project = {
      id: uid("prj"),
      name: name.trim() || projectLabel(cleanRoot),
      root: cleanRoot,
      created: Date.now(),
    };
    setState((prev) =>
      prev.projects.some((item) => item.root === cleanRoot)
        ? prev
        : { ...prev, projects: [project, ...prev.projects] },
    );
    return project;
  }, []);

  // Removing a project keeps its conversations: they move back to Chats rather
  // than vanishing with the folder row.
  const removeProject = useCallback<Store["removeProject"]>((root) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.filter((project) => project.root !== root),
      sessions: prev.sessions.map((session) =>
        session.project === root ? { ...session, project: undefined } : session,
      ),
    }));
  }, []);

  const deleteSession = useCallback<Store["deleteSession"]>((id) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.filter((session) => session.id !== id),
      activeId: prev.activeId === id ? null : prev.activeId,
    }));
  }, []);

  const renameSession = useCallback<Store["renameSession"]>((id, title) => {
    const clean = title.trim();
    if (!clean) return;
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) =>
        session.id === id ? { ...session, title: clean, updated: Date.now() } : session,
      ),
    }));
  }, []);

  const updateSession = useCallback<Store["updateSession"]>((id, updater) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) => (session.id === id ? updater(session) : session)),
    }));
  }, []);

  const addMessage = useCallback<Store["addMessage"]>((sessionId, message) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) =>
        session.id === sessionId
          ? { ...session, messages: [...session.messages, message], updated: Date.now() }
          : session,
      ),
    }));
  }, []);

  const patchMessage = useCallback<Store["patchMessage"]>((sessionId, messageId, updater) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              updated: Date.now(),
              messages: session.messages.map((message) =>
                message.id === messageId ? updater(message) : message,
              ),
            }
          : session,
      ),
    }));
  }, []);

  const setSettings = useCallback<Store["setSettings"]>((patch) => {
    // Lantas Browser's Act switch has its own browser-scoped state; computer
    // control for desktop apps never crosses into it.
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
  }, []);

  const updateProvider = useCallback<Store["updateProvider"]>((id, patch) => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        providers: {
          ...prev.settings.providers,
          [id]: { ...prev.settings.providers[id], ...patch },
        },
      },
    }));
  }, []);

  const addSkill = useCallback<Store["addSkill"]>((skill) => {
    setState((prev) => ({ ...prev, skills: [skill, ...prev.skills] }));
  }, []);

  const updateSkill = useCallback<Store["updateSkill"]>((id, patch) => {
    setState((prev) => ({
      ...prev,
      skills: prev.skills.map((skill) => (skill.id === id ? { ...skill, ...patch } : skill)),
    }));
  }, []);

  const deleteSkill = useCallback<Store["deleteSkill"]>((id) => {
    setState((prev) => ({ ...prev, skills: prev.skills.filter((skill) => skill.id !== id) }));
  }, []);

  const addMcp = useCallback<Store["addMcp"]>((server) => {
    setState((prev) => ({ ...prev, mcpServers: [...prev.mcpServers, server] }));
  }, []);

  const updateMcp = useCallback<Store["updateMcp"]>((id, patch) => {
    setState((prev) => ({
      ...prev,
      mcpServers: prev.mcpServers.map((server) =>
        server.id === id ? { ...server, ...patch } : server,
      ),
    }));
  }, []);

  const deleteMcp = useCallback<Store["deleteMcp"]>((id) => {
    setState((prev) => ({
      ...prev,
      mcpServers: prev.mcpServers.filter((server) => server.id !== id),
    }));
  }, []);

  const setCommands = useCallback<Store["setCommands"]>((commands) => {
    setState((prev) => ({ ...prev, commands }));
  }, []);

  const setView = useCallback<Store["setView"]>((view) => {
    setState((prev) => ({ ...prev, view, activeId: view === "chats" ? prev.activeId : null }));
  }, []);

  const setMode = useCallback<Store["setMode"]>((mode) => {
    setState((prev) => {
      const current = prev.sessions.find((session) => session.id === prev.activeId);
      if (current && (current.surface ?? "chat") === mode) return { ...prev, mode };
      // Each surface reopens the thread you last used there instead of dragging
      // the chat conversation into the browser or the editor.
      const next = prev.sessions
        .filter((session) => (session.surface ?? "chat") === mode)
        .sort((a, b) => b.updated - a.updated)[0];
      return { ...prev, mode, activeId: next?.id ?? null };
    });
  }, []);

  const setBrowserUrl = useCallback<Store["setBrowserUrl"]>((browserUrl) => {
    setState((prev) => ({ ...prev, browserUrl }));
  }, []);

  const setWorkspace = useCallback<Store["setWorkspace"]>((workspaceName, workspace, root) => {
    setState((prev) => ({
      ...prev,
      workspaceName,
      workspace,
      workspaceRoot: root ?? prev.workspaceRoot,
    }));
  }, []);

  const patchWorkspaceFile = useCallback<Store["patchWorkspaceFile"]>((path, text) => {
    setState((prev) => {
      const exists = prev.workspace.some((file) => file.path === path);
      return {
        ...prev,
        workspace: exists
          ? prev.workspace.map((file) =>
              file.path === path ? { ...file, text, size: text.length } : file,
            )
          : [
              ...prev.workspace,
              {
                id: path,
                name: path.split("/").pop() ?? path,
                path,
                size: text.length,
                text,
                added: Date.now(),
              },
            ],
      };
    });
  }, []);

  /** A file or folder disappeared on disk: drop it, its children and its review. */
  const removeWorkspaceFile = useCallback<Store["removeWorkspaceFile"]>((path) => {
    const prefix = `${path}/`;
    setStaged((current) =>
      current.filter((change) => change.path !== path && !change.path.startsWith(prefix)),
    );
    setState((prev) => ({
      ...prev,
      workspace: prev.workspace.filter(
        (file) => file.path !== path && !file.path.startsWith(prefix),
      ),
    }));
  }, []);

  const clearWorkspace = useCallback(() => {
    setStaged([]);
    setState((prev) => ({ ...prev, workspaceName: "", workspaceRoot: "", workspace: [] }));
  }, []);

  /**
   * Holds one assistant edit in memory. Nothing reaches disk until Keep, so a
   * bad turn costs a click rather than a git checkout.
   */
  const stageChange = useCallback((path: string, after: string, applied = false) => {
    const file = stateRef.current.workspace.find((entry) => entry.path === path);
    setStaged((current) => {
      const existing = current.find((entry) => entry.path === path);
      const next: StagedChange = {
        path,
        before: existing?.before ?? file?.text ?? "",
        after,
        existed: existing?.existed ?? Boolean(file),
        at: Date.now(),
        applied: existing?.applied || applied,
      };
      return existing
        ? current.map((entry) => (entry.path === path ? next : entry))
        : [...current, next];
    });
  }, []);

  const keepStaged = useCallback(async () => {
    const changes = stagedRef.current;
    if (!changes.length) return 0;
    const root = stateRef.current.workspaceRoot;
    if (!root) {
      setStaged([]);
      return changes.length;
    }
    let written = 0;
    let failed = 0;
    for (const change of changes) {
      try {
        // Sequential on purpose: one failed write should not hide the others.
        // eslint-disable-next-line no-await-in-loop
        const ok = await writeWorkspacePath(root, change.path, change.after);
        if (ok) written += 1;
        else failed += 1;
      } catch (error) {
        failed += 1;
        console.error(`Could not write ${change.path}`, error);
      }
    }
    if (failed > 0) {
      notify(
        `${failed} file${failed === 1 ? "" : "s"} stayed in the workspace but could not be written to disk.`,
        "error",
      );
    }
    setStaged([]);
    return written;
  }, [notify]);

  const discardStaged = useCallback(async () => {
    const changes = stagedRef.current;
    const root = stateRef.current.workspaceRoot;
    for (const change of changes) {
      if (!change.applied || !root) continue;
      try {
        if (change.existed) await writeWorkspacePath(root, change.path, change.before);
        else await deleteWorkspacePath(root, change.path);
      } catch {
        // The in-memory copy is still restored below; a disk error is surfaced
        // by the next read rather than leaving the list half-cleared.
      }
    }
    setState((prev) => {
      let workspace = prev.workspace;
      for (const change of changes) {
        workspace = change.existed
          ? workspace.map((file) =>
              file.path === change.path
                ? { ...file, text: change.before, size: change.before.length }
                : file,
            )
          : workspace.filter((file) => file.path !== change.path);
      }
      return { ...prev, workspace };
    });
    setStaged([]);
  }, []);

  const keepChange = useCallback(async (path: string) => {
    const change = stagedRef.current.find((entry) => entry.path === path);
    if (!change) return false;
    let ok = Boolean(change.applied);
    if (!ok) {
      try {
        ok = await writeWorkspacePath(
          stateRef.current.workspaceRoot,
          change.path,
          change.after,
        );
      } catch {
        ok = false;
      }
    }
    setStaged((current) => current.filter((entry) => entry.path !== path));
    return ok;
  }, []);

  const discardChange = useCallback(async (path: string) => {
    const change = stagedRef.current.find((entry) => entry.path === path);
    if (!change) return;
    const root = stateRef.current.workspaceRoot;
    if (change.applied && root) {
      try {
        if (change.existed) await writeWorkspacePath(root, change.path, change.before);
        else await deleteWorkspacePath(root, change.path);
      } catch {
        // Keep the archive honest even if the disk rejected the revert.
      }
    }
    setState((prev) => ({
      ...prev,
      workspace: change.existed
        ? prev.workspace.map((file) =>
            file.path === change.path
              ? { ...file, text: change.before, size: change.before.length }
              : file,
          )
        : prev.workspace.filter((file) => file.path !== change.path),
    }));
    setStaged((current) => current.filter((entry) => entry.path !== path));
  }, []);

  const undo = useCallback<Store["undo"]>((sessionId) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) => {
        if (session.id !== sessionId || !session.past?.length) return session;
        const past = [...session.past];
        const previous = past.pop() as Message[];
        return {
          ...session,
          messages: previous,
          past,
          future: [...(session.future ?? []), session.messages],
        };
      }),
    }));
  }, []);

  const redo = useCallback<Store["redo"]>((sessionId) => {
    setState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) => {
        if (session.id !== sessionId || !session.future?.length) return session;
        const future = [...session.future];
        const next = future.pop() as Message[];
        return {
          ...session,
          messages: next,
          future,
          past: [...(session.past ?? []), session.messages],
        };
      }),
    }));
  }, []);

  const toggleSidebar = useCallback(() => {
    setState((prev) => ({ ...prev, sidebarOpen: !prev.sidebarOpen }));
  }, []);

  const togglePanel = useCallback(() => {
    setState((prev) => ({ ...prev, panelOpen: !prev.panelOpen }));
  }, []);

  const setPanelOpen = useCallback((open: boolean) => {
    setState((prev) => (prev.panelOpen === open ? prev : { ...prev, panelOpen: open }));
  }, []);

  const activeSession = useMemo(
    () => state.sessions.find((session) => session.id === state.activeId) ?? null,
    [state.sessions, state.activeId],
  );

  const value = useMemo<Store>(
    () => ({
      state,
      activeSession,
      createSession,
      selectSession,
      deleteSession,
      renameSession,
      addProject,
      removeProject,
      updateSession,
      addMessage,
      patchMessage,
      setSettings,
      updateProvider,
      addSkill,
      updateSkill,
      deleteSkill,
      addMcp,
      updateMcp,
      deleteMcp,
      setCommands,
      setView,
      setMode,
      setBrowserUrl,
      setWorkspace,
      patchWorkspaceFile,
      removeWorkspaceFile,
      clearWorkspace,
      staged,
      stageChange,
      keepStaged,
      discardStaged,
      keepChange,
      discardChange,
      recoverSession,
      checkpoint,
      undo,
      redo,
      toggleSidebar,
      togglePanel,
      setPanelOpen,
      toast,
      notify,
    }),
    [
      state,
      activeSession,
      createSession,
      selectSession,
      deleteSession,
      renameSession,
      addProject,
      removeProject,
      updateSession,
      addMessage,
      patchMessage,
      setSettings,
      updateProvider,
      addSkill,
      updateSkill,
      deleteSkill,
      addMcp,
      updateMcp,
      deleteMcp,
      setCommands,
      setView,
      setMode,
      setBrowserUrl,
      setWorkspace,
      patchWorkspaceFile,
      removeWorkspaceFile,
      clearWorkspace,
      staged,
      stageChange,
      keepStaged,
      discardStaged,
      keepChange,
      discardChange,
      recoverSession,
      checkpoint,
      undo,
      redo,
      toggleSidebar,
      togglePanel,
      setPanelOpen,
      toast,
      notify,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error("useStore must be used inside LantasProvider");
  return store;
}
