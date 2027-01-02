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
import { AppState as RNAppState, DeviceEventEmitter } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { File, Paths } from "expo-file-system";
import * as Network from "expo-network";
import { buildHistoryTurns, runAgentTurn } from "./agent";
import { firstConfigured, isConfigured, listModels } from "./providers";
import { defaultProviders, PROVIDERS } from "./providersData";
import {
  ACCENT_IDS,
  applyTombstones,
  CHAT_SIZE_IDS,
  exportMobileSettings,
  lightenSessions,
  mergeDeleted,
  mergeProjects,
  mergeServerSettings,
  mergeSessionLists,
  normalizeMcpServer,
  normalizeProject,
  normalizeSession,
  normalizeSkill,
  pairComputer,
  syncWithComputer,
  withComputerProvider,
} from "./sync";
import { hasNativeDevice, notchApplyBoard, notchGetBoard } from "./device";
import type { BoardPayload } from "./sync";
import type { ToolCall } from "./tools";
import type {
  AccentId,
  AgentId,
  AppState as StoreState,
  Attachment,
  AvatarColors,
  ChatImage,
  ChatSize,
  CustomAvatar,
  DeletedItem,
  McpServer,
  Message,
  Project,
  ProviderConfig,
  ProviderId,
  Session,
  Settings,
  Skill,
  SyncConfig,
  VoiceSettings,
} from "./types";
import { uiBridge, type SurfaceMode } from "./uiBridge";
import { errorText, normalizeServerUrl, titleFromText, uid } from "./util";
import { speakReply, stopSpeaking } from "./voice";

const STATE_FILE = "lantas-state.json";
const ASYNC_KEY = "lantas.mobile.state.v1";

export type SyncStatus = "off" | "connecting" | "connected" | "offline";

function platformDeviceName(): string {
  const constants = require("react-native").Platform?.constants as { Model?: string; Brand?: string } | undefined;
  const model = constants?.Model || constants?.Brand;
  return model ? `${model}` : "Android phone";
}

function defaultSync(): SyncConfig {
  return {
    url: "",
    token: "",
    deviceId: uid("dev"),
    deviceName: platformDeviceName(),
    computerName: "",
    autoSync: true,
    lastSyncAt: null,
    lastError: "",
  };
}

export function defaultVoice(): VoiceSettings {
  return {
    speakReplies: false,
    engine: "system",
    apiProvider: "openai",
    ttsModel: "gpt-4o-mini-tts",
    ttsVoice: "alloy",
    sttModel: "whisper-1",
    language: "en-US",
    rate: 1,
    pitch: 1,
    autoSend: false,
  };
}

export function defaultSettings(): Settings {
  return {
    defaultAgent: "build",
    defaultProvider: "anthropic",
    defaultModel: "claude-opus-4-5",
    permissionMode: "auto",
    musicProvider: "youtube_music",
    providers: defaultProviders(),
    sync: defaultSync(),
    favoriteModels: [],
    theme: "dark",
    accent: "blue",
    chatSize: "default",
    reduceMotion: false,
    avatar: "cloud",
    customAvatars: [],
    avatarColors: {},
    voice: defaultVoice(),
    fileAccess: true,
    screenAccess: true,
    notchOverlay: true,
    computerControl: true,
    skills: [],
    mcpServers: [],
    githubToken: "",
    githubUser: "",
    composioKey: "",
  };
}

function normalizeVoice(raw: any): VoiceSettings {
  const base = defaultVoice();
  if (!raw || typeof raw !== "object") return base;
  return {
    speakReplies: typeof raw.speakReplies === "boolean" ? raw.speakReplies : base.speakReplies,
    engine: raw.engine === "api" ? "api" : "system",
    apiProvider: raw.apiProvider === "groq" || raw.apiProvider === "custom" ? raw.apiProvider : "openai",
    ttsModel: typeof raw.ttsModel === "string" && raw.ttsModel ? raw.ttsModel : base.ttsModel,
    ttsVoice: typeof raw.ttsVoice === "string" && raw.ttsVoice ? raw.ttsVoice : base.ttsVoice,
    sttModel: typeof raw.sttModel === "string" && raw.sttModel ? raw.sttModel : base.sttModel,
    language: typeof raw.language === "string" && raw.language ? raw.language : base.language,
    rate: typeof raw.rate === "number" ? raw.rate : base.rate,
    pitch: typeof raw.pitch === "number" ? raw.pitch : base.pitch,
    autoSend: typeof raw.autoSend === "boolean" ? raw.autoSend : base.autoSend,
  };
}

function normalizeSettings(raw: any): Settings {
  const base = defaultSettings();
  if (!raw || typeof raw !== "object") return base;
  const providers = { ...base.providers };
  if (raw.providers && typeof raw.providers === "object") {
    for (const meta of PROVIDERS) {
      const saved = raw.providers[meta.id];
      if (!saved || typeof saved !== "object") continue;
      providers[meta.id] = {
        apiKey: typeof saved.apiKey === "string" ? saved.apiKey : "",
        baseUrl: typeof saved.baseUrl === "string" ? saved.baseUrl : "",
        enabled: typeof saved.enabled === "boolean" ? saved.enabled : true,
        models: Array.isArray(saved.models) ? saved.models.filter((item: unknown): item is string => typeof item === "string") : [],
      };
    }
  }
  const sync: SyncConfig = {
    ...base.sync,
    ...(raw.sync && typeof raw.sync === "object" ? raw.sync : {}),
  };
  if (!sync.deviceId) sync.deviceId = uid("dev");
  if (!sync.deviceName) sync.deviceName = platformDeviceName();
  if (typeof sync.autoSync !== "boolean") sync.autoSync = true;
  if (typeof sync.url !== "string") sync.url = "";
  if (typeof sync.token !== "string") sync.token = "";
  if (typeof sync.computerName !== "string") sync.computerName = "";
  if (typeof sync.lastSyncAt !== "number") sync.lastSyncAt = null;
  if (typeof sync.lastError !== "string") sync.lastError = "";
  const providerIds = PROVIDERS.map((meta) => meta.id);
  const defaultProvider = providerIds.includes(raw.defaultProvider) ? (raw.defaultProvider as ProviderId) : base.defaultProvider;
  const defaultModel = typeof raw.defaultModel === "string" && raw.defaultModel ? raw.defaultModel : base.defaultModel;
  const avatarColors: Record<string, AvatarColors> = {};
  if (raw.avatarColors && typeof raw.avatarColors === "object") {
    for (const [id, value] of Object.entries(raw.avatarColors as Record<string, any>)) {
      if (value && typeof value === "object" && typeof value.body === "string") {
        avatarColors[id] = { body: value.body, ink: String(value.ink ?? "#66686c"), shadow: String(value.shadow ?? "#5a5c60") };
      }
    }
  }
  const customAvatars: CustomAvatar[] = Array.isArray(raw.customAvatars)
    ? raw.customAvatars.filter(
        (item: any) => item && typeof item === "object" && typeof item.id === "string" && Array.isArray(item.rows),
      )
    : [];
  const skills: Skill[] = Array.isArray(raw.skills)
    ? raw.skills.map((item: any, index: number) => normalizeSkill(item, index)).filter((item: Skill | null): item is Skill => Boolean(item))
    : [];
  const mcpServers: McpServer[] = Array.isArray(raw.mcpServers)
    ? raw.mcpServers.map((item: any, index: number) => normalizeMcpServer(item, index)).filter((item: McpServer | null): item is McpServer => Boolean(item))
    : [];
  return withComputerProvider({
    defaultAgent: raw.defaultAgent === "plan" || raw.defaultAgent === "chat" ? raw.defaultAgent : "build",
    defaultProvider,
    defaultModel,
    permissionMode: raw.permissionMode === "ask" ? "ask" : "auto",
    musicProvider:
      raw.musicProvider === "spotify" ||
      raw.musicProvider === "apple_music" ||
      raw.musicProvider === "soundcloud" ||
      raw.musicProvider === "youtube_music"
        ? raw.musicProvider
        : "youtube_music",
    providers,
    sync,
    favoriteModels: Array.isArray(raw.favoriteModels)
      ? raw.favoriteModels.filter((item: unknown): item is string => typeof item === "string")
      : [],
    theme: raw.theme === "light" ? "light" : "dark",
    accent: ACCENT_IDS.includes(raw.accent as AccentId) ? (raw.accent as AccentId) : "blue",
    chatSize: CHAT_SIZE_IDS.includes(raw.chatSize as ChatSize) ? (raw.chatSize as ChatSize) : "default",
    reduceMotion: Boolean(raw.reduceMotion),
    avatar: typeof raw.avatar === "string" && raw.avatar ? raw.avatar : "cloud",
    customAvatars,
    avatarColors,
    voice: normalizeVoice(raw.voice),
    fileAccess: raw.fileAccess !== false,
    screenAccess: raw.screenAccess !== false,
    notchOverlay: raw.notchOverlay !== false,
    computerControl: raw.computerControl !== false,
    skills,
    mcpServers,
    githubToken: typeof raw.githubToken === "string" ? raw.githubToken : "",
    githubUser: typeof raw.githubUser === "string" ? raw.githubUser : "",
    composioKey: typeof raw.composioKey === "string" ? raw.composioKey : "",
  });
}

function normalizeStoreState(raw: any): StoreState {
  const sessions: Session[] = (Array.isArray(raw?.sessions) ? raw.sessions : [])
    .filter((item: any) => item && typeof item === "object")
    .map(normalizeSession)
    .map((session: Session) => ({
      ...session,
      messages: session.messages.filter((message) => Array.isArray(message.parts)),
    }))
    .sort((a: Session, b: Session) => (b.updated ?? 0) - (a.updated ?? 0));
  const projects: Project[] = (Array.isArray(raw?.projects) ? raw.projects : [])
    .filter((item: any) => item && typeof item === "object")
    .map(normalizeProject)
    .sort((a: Project, b: Project) => b.updated - a.updated);
  const activeId =
    typeof raw?.activeId === "string" && sessions.some((session: Session) => session.id === raw.activeId)
      ? (raw.activeId as string)
      : (sessions[0]?.id ?? null);
  const activeProjectId =
    typeof raw?.activeProjectId === "string" && projects.some((project: Project) => project.id === raw.activeProjectId)
      ? (raw.activeProjectId as string)
      : null;
  const deleted: DeletedItem[] = Array.isArray(raw?.deleted)
    ? raw.deleted
        .filter((item: any) => item && typeof item.id === "string")
        .map((item: any) => ({ id: String(item.id), at: Number(item.at) || 0 }))
    : [];
  return {
    sessions,
    projects,
    activeProjectId,
    activeId,
    settings: normalizeSettings(raw?.settings),
    settingsUpdatedAt: typeof raw?.settingsUpdatedAt === "number" ? raw.settingsUpdatedAt : 0,
    deleted,
  };
}

/** Copy written to disk and sent to the computer: no heavy inline images, no streaming flags. */
function snapshotForStorage(state: StoreState): StoreState {
  return {
    ...state,
    sessions: lightenSessions(state.sessions).map((session) => ({
      ...session,
      messages: session.messages
        .filter((message) => !(message.role === "assistant" && message.streaming && message.parts.length === 0))
        .map((message) => ({ ...message, streaming: false })),
    })),
  };
}

async function loadStored(): Promise<StoreState | null> {
  try {
    const file = new File(Paths.document, STATE_FILE);
    if (file.exists) {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.sessions)) return normalizeStoreState(parsed);
    }
  } catch {
    /* fall through to AsyncStorage */
  }
  try {
    const raw = await AsyncStorage.getItem(ASYNC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.sessions)) return normalizeStoreState(parsed);
    }
  } catch {
    /* nothing saved yet */
  }
  return null;
}

async function saveStored(state: StoreState): Promise<void> {
  const json = JSON.stringify(snapshotForStorage(state));
  try {
    const file = new File(Paths.document, STATE_FILE);
    if (!file.exists) file.create({ intermediates: true, overwrite: true });
    await file.write(json);
    return;
  } catch {
    /* try AsyncStorage */
  }
  try {
    await AsyncStorage.setItem(ASYNC_KEY, json);
  } catch {
    /* storage is full; the in-memory state still works */
  }
}

interface StoreValue {
  state: StoreState;
  hydrated: boolean;
  activeSession: Session | null;
  activeProject: Project | null;
  mode: SurfaceMode;
  sidebarOpen: boolean;
  settingsOpen: boolean;
  projectsOpen: boolean;
  streaming: boolean;
  syncStatus: SyncStatus;
  toast: string | null;
  setMode: (mode: SurfaceMode) => void;
  setSidebarOpen: (open: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  setProjectsOpen: (open: boolean) => void;
  openSettings: () => void;
  /** Goes back to the home screen (no chat selected). */
  goHome: () => void;
  createSession: (agent?: AgentId, provider?: ProviderId, model?: string) => string;
  selectSession: (id: string) => void;
  deleteSession: (id: string) => void;
  createProject: (name: string, description?: string) => string;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;
  setActiveProject: (id: string | null) => void;
  sendMessage: (text: string, attachments?: Attachment[]) => Promise<void>;
  stop: () => void;
  updateSettings: (patch: Partial<Settings>) => void;
  updateProvider: (id: ProviderId, patch: Partial<ProviderConfig>) => void;
  updateSync: (patch: Partial<SyncConfig>, bump?: boolean) => void;
  resolveApproval: (approvalId: string, allowed: boolean) => void;
  syncNow: (manual?: boolean) => Promise<{ ok: boolean; message?: string }>;
  pair: (url: string, code: string) => Promise<{ ok: boolean; message: string }>;
  unpair: () => void;
  notify: (text: string) => void;
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StoreState>(() => normalizeStoreState(null));
  const stateRef = useRef(state);
  const [hydrated, setHydrated] = useState(false);
  const [mode, setModeState] = useState<SurfaceMode>("chat");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const streamingRef = useRef(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("off");
  const syncStatusRef = useRef<SyncStatus>("off");
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const approvalResolvers = useRef(new Map<string, (allowed: boolean) => void>());
  const syncingRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appStateRef = useRef(RNAppState.currentState ?? "active");

  /** Every mutation goes through here so refs and the computer provider stay in step. */
  const commit = useCallback((updater: (prev: StoreState) => StoreState) => {
    const next = updater(stateRef.current);
    const fixed = { ...next, settings: withComputerProvider(next.settings) };
    stateRef.current = fixed;
    setState(fixed);
  }, []);

  const notify = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  }, []);

  const setSync = useCallback((status: SyncStatus) => {
    syncStatusRef.current = status;
    setSyncStatus(status);
  }, []);

  /* ------------------------------------------------------------ hydration */

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadStored();
      if (!cancelled) {
        if (stored) {
          stateRef.current = stored;
          setState(stored);
        }
        setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* -------------------------------------------------------------- saving */

  const persistNow = useCallback(async () => {
    if (!hydrated) return;
    await saveStored(stateRef.current);
  }, [hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void persistNow();
    }, 700);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [state, hydrated, persistNow]);

  /* --------------------------------------------------------------- mode */

  const setMode = useCallback((next: SurfaceMode) => {
    setModeState(next);
  }, []);

  useEffect(() => {
    uiBridge.setModeHandler((next) => setModeState(next));
    return () => uiBridge.setModeHandler(null);
  }, []);

  useEffect(() => {
    const subscription = RNAppState.addEventListener("change", (next) => {
      appStateRef.current = next;
    });
    return () => subscription.remove();
  }, []);

  /** Back to the home screen: no chat open, chat mode, overlays stay as they are. */
  const goHome = useCallback(() => {
    commit((prev) => ({ ...prev, activeId: null }));
    setModeState("chat");
  }, [commit]);

  /* ------------------------------------------------------------ settings */

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      commit((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
        settingsUpdatedAt: Date.now(),
      }));
    },
    [commit],
  );

  const updateProvider = useCallback(
    (id: ProviderId, patch: Partial<ProviderConfig>) => {
      commit((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          providers: {
            ...prev.settings.providers,
            [id]: { ...prev.settings.providers[id], ...patch },
          },
        },
        settingsUpdatedAt: Date.now(),
      }));
    },
    [commit],
  );

  const updateSync = useCallback(
    (patch: Partial<SyncConfig>, bump = false) => {
      commit((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          sync: { ...prev.settings.sync, ...patch },
        },
        settingsUpdatedAt: bump ? Date.now() : prev.settingsUpdatedAt,
      }));
    },
    [commit],
  );

  /* ------------------------------------------------------------ sessions */

  const createSession = useCallback(
    (agent?: AgentId, provider?: ProviderId, model?: string): string => {
      const current = stateRef.current;
      const settings = current.settings;
      const now = Date.now();
      const id = uid("ses");
      const chosenProvider = provider ?? settings.defaultProvider;
      const chosenModel = model ?? settings.defaultModel;
      const session: Session = {
        id,
        title: "New session",
        cwd: "",
        branch: "",
        created: now,
        updated: now,
        messages: [],
        todos: [],
        files: [],
        tokens: 0,
        contextWindow: 128000,
        cost: 0,
        agent: agent ?? settings.defaultAgent,
        provider: chosenProvider,
        model: chosenModel,
        surface: "chat",
        ...(current.activeProjectId ? { projectId: current.activeProjectId } : {}),
      };
      commit((prev) => ({
        ...prev,
        sessions: [session, ...prev.sessions],
        activeId: id,
      }));
      setModeState("chat");
      setSidebarOpen(false);
      return id;
    },
    [commit],
  );

  const selectSession = useCallback(
    (id: string) => {
      const session = stateRef.current.sessions.find((item) => item.id === id);
      commit((prev) => ({
        ...prev,
        activeId: id,
        activeProjectId: session?.projectId ?? prev.activeProjectId,
      }));
      setModeState("chat");
      setSidebarOpen(false);
    },
    [commit],
  );

  const stop = useCallback(() => {
    stopSpeaking();
    approvalResolvers.current.forEach((resolve) => resolve(false));
    approvalResolvers.current.clear();
    abortRef.current?.abort();
  }, []);

  const deleteSession = useCallback(
    (id: string) => {
      if (abortRef.current && stateRef.current.activeId === id) abortRef.current.abort();
      commit((prev) => {
        const sessions = prev.sessions.filter((session) => session.id !== id);
        const deleted = mergeDeleted(prev.deleted, [{ id, at: Date.now() }]);
        const activeId = prev.activeId === id ? (sessions[0]?.id ?? null) : prev.activeId;
        return { ...prev, sessions, deleted, activeId };
      });
    },
    [commit],
  );

  /* ------------------------------------------------------------ projects */

  const createProject = useCallback(
    (name: string, description = ""): string => {
      const now = Date.now();
      const id = uid("prj");
      const project: Project = {
        id,
        name: name.trim() || "New project",
        description: description.trim(),
        created: now,
        updated: now,
      };
      commit((prev) => ({
        ...prev,
        projects: [project, ...prev.projects],
        activeProjectId: id,
      }));
      return id;
    },
    [commit],
  );

  const updateProject = useCallback(
    (id: string, patch: Partial<Project>) => {
      commit((prev) => ({
        ...prev,
        projects: prev.projects.map((project) =>
          project.id === id ? { ...project, ...patch, updated: Date.now() } : project,
        ),
      }));
    },
    [commit],
  );

  const deleteProject = useCallback(
    (id: string) => {
      commit((prev) => ({
        ...prev,
        projects: prev.projects.filter((project) => project.id !== id),
        activeProjectId: prev.activeProjectId === id ? null : prev.activeProjectId,
      }));
    },
    [commit],
  );

  const setActiveProject = useCallback(
    (id: string | null) => {
      commit((prev) => ({ ...prev, activeProjectId: id }));
    },
    [commit],
  );

  /* --------------------------------------------------------------- sync */

  const refreshComputerModels = useCallback(async () => {
    const settings = stateRef.current.settings;
    const cfg = settings.providers.computer;
    if (!cfg?.baseUrl || !cfg.apiKey) return;
    try {
      const models = await listModels("computer", cfg);
      const current = stateRef.current.settings.providers.computer.models;
      if (models.length && models.join("|") !== current.join("|")) {
        commit((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            providers: {
              ...prev.settings.providers,
              computer: { ...prev.settings.providers.computer, models },
            },
          },
        }));
      }
    } catch {
      /* the computer may have no local model server running */
    }
  }, [commit]);

  const syncNow = useCallback(
    async (manual = false): Promise<{ ok: boolean; message?: string }> => {
      const cfg = stateRef.current.settings.sync;
      if (!cfg.url || !cfg.token) return { ok: false, message: "Pair with the computer first." };
      if (syncingRef.current) return { ok: false, message: "A sync is already running." };
      if (streamingRef.current) {
        return { ok: false, message: "Wait for the reply to finish, then sync." };
      }
      syncingRef.current = true;
      setSync("connecting");
      try {
        const snapshot = stateRef.current;
        // Clipboard history and Shelf: push this phone's items, take the merged board back.
        let board: BoardPayload | undefined;
        if (hasNativeDevice()) {
          const nativeBoard = await notchGetBoard(true).catch(() => null);
          if (nativeBoard) {
            board = {
              clips: nativeBoard.clips,
              clipDeleted: nativeBoard.clipDeleted,
              clearedAt: nativeBoard.clearedAt,
              shelf: nativeBoard.shelf,
              shelfDeleted: nativeBoard.shelfDeleted,
            };
          }
        }
        const answer = await syncWithComputer(cfg, {
          deviceId: cfg.deviceId,
          deviceName: cfg.deviceName,
          sessions: lightenSessions(snapshot.sessions),
          settings: exportMobileSettings(snapshot.settings),
          settingsUpdatedAt: snapshot.settingsUpdatedAt,
          deleted: snapshot.deleted,
          projects: snapshot.projects,
          ...(board ? { board } : {}),
        });
        if (hasNativeDevice() && answer.board) {
          const merged = answer.board;
          void notchApplyBoard({
            clips: merged.clips,
            shelf: merged.shelf,
            shelfRemove: merged.shelfRemove,
            clipClearedAt: merged.clipClearedAt,
          }).catch(() => undefined);
        }
        if (streamingRef.current) {
          syncingRef.current = false;
          setSync("connected");
          return { ok: true, message: "Synced. New changes will sync after the reply." };
        }
        const now = Date.now();
        commit((prev) => {
          const deleted = mergeDeleted(prev.deleted, Array.isArray(answer.deleted) ? answer.deleted : []);
          const sessions = applyTombstones(mergeSessionLists(prev.sessions, answer.sessions), deleted);
          const projects = mergeProjects(prev.projects, answer.projects);
          let settings = prev.settings;
          let settingsUpdatedAt = prev.settingsUpdatedAt;
          const remoteStamp = typeof answer.settingsUpdatedAt === "number" ? answer.settingsUpdatedAt : 0;
          if (answer.settings && remoteStamp >= prev.settingsUpdatedAt) {
            settings = mergeServerSettings(prev.settings, answer.settings);
            settingsUpdatedAt = remoteStamp;
            if (!isConfigured(settings.defaultProvider, settings.providers[settings.defaultProvider])) {
              const first = firstConfigured(settings.providers);
              if (first) settings = { ...settings, defaultProvider: first.provider, defaultModel: first.model };
            }
          }
          // Desktop skills and MCP servers are the source of truth when the phone has none yet.
          const remoteSkills = Array.isArray(answer.skills)
            ? answer.skills
                .map((item: any, index: number) => normalizeSkill(item, index))
                .filter((item: Skill | null): item is Skill => Boolean(item))
            : [];
          const remoteMcp = Array.isArray(answer.mcpServers)
            ? answer.mcpServers
                .map((item: any, index: number) => normalizeMcpServer(item, index))
                .filter((item: McpServer | null): item is McpServer => Boolean(item))
            : [];
          settings = {
            ...settings,
            skills: settings.skills.length ? settings.skills : remoteSkills,
            mcpServers: settings.mcpServers.length ? settings.mcpServers : remoteMcp,
            sync: { ...prev.settings.sync, lastSyncAt: now, lastError: "" },
          };
          const activeId =
            prev.activeId && sessions.some((session) => session.id === prev.activeId)
              ? prev.activeId
              : (sessions[0]?.id ?? null);
          const activeProjectId =
            prev.activeProjectId && projects.some((project) => project.id === prev.activeProjectId)
              ? prev.activeProjectId
              : prev.activeProjectId;
          return { ...prev, sessions, projects, settings, settingsUpdatedAt, deleted, activeId, activeProjectId };
        });
        syncingRef.current = false;
        setSync("connected");
        void refreshComputerModels();
        return { ok: true, message: `Synced with ${cfg.computerName || "the computer"}.` };
      } catch (error) {
        const message = errorText(error);
        commit((prev) => ({
          ...prev,
          settings: { ...prev.settings, sync: { ...prev.settings.sync, lastError: message } },
        }));
        syncingRef.current = false;
        setSync("offline");
        return { ok: false, message: manual ? message : undefined };
      }
    },
    [commit, refreshComputerModels, setSync],
  );

  const pair = useCallback(
    async (url: string, code: string): Promise<{ ok: boolean; message: string }> => {
      const cfg = stateRef.current.settings.sync;
      const base = url.trim();
      try {
        const answer = await pairComputer(base, code, cfg.deviceId, cfg.deviceName);
        updateSync(
          {
            url: normalizeServerUrl(base),
            token: answer.token,
            computerName: answer.computer?.name || "Computer",
            lastError: "",
          },
          false,
        );
        setSync("offline");
        const synced = await syncNow(false);
        void refreshComputerModels();
        if (!synced.ok) {
          return {
            ok: true,
            message: `Paired with ${answer.computer?.name || "the computer"}, but the first sync failed: ${synced.message ?? "check the connection"}`,
          };
        }
        return { ok: true, message: `Paired with ${answer.computer?.name || "the computer"} and synced.` };
      } catch (error) {
        const message = errorText(error);
        updateSync({ url: base ? normalizeServerUrl(base) : base, lastError: message }, false);
        return { ok: false, message };
      }
    },
    [refreshComputerModels, setSync, syncNow, updateSync],
  );

  const unpair = useCallback(() => {
    updateSync({ url: "", token: "", computerName: "", lastSyncAt: null, lastError: "" }, false);
    setSync("off");
  }, [setSync, updateSync]);

  // Auto sync: on start, on return to the app, when the network comes back,
  // and every 20 seconds while the app is open. Offline edits stay on the
  // phone and go out on the next good sync.
  useEffect(() => {
    if (!hydrated) return;
    const cfg = state.settings.sync;
    if (!cfg.url || !cfg.token) {
      if (syncStatusRef.current !== "off") setSync("off");
      return;
    }
    if (syncStatusRef.current === "off") setSync("offline");
    if (!cfg.autoSync) return;

    let stopped = false;
    const tick = () => {
      if (stopped) return;
      if (appStateRef.current !== "active") return;
      if (streamingRef.current || syncingRef.current) return;
      void syncNow(false);
    };
    tick();
    const timer = setInterval(tick, 20000);
    const appSub = RNAppState.addEventListener("change", (next) => {
      if (next === "active") tick();
    });
    const netSub = Network.addNetworkStateListener((network) => {
      if (network.isConnected) tick();
    });
    // A new clipboard clip, a shared file or a delete on the phone syncs right away.
    const boardSub = DeviceEventEmitter.addListener("LantasNotchBoard", () => {
      tick();
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      appSub.remove();
      netSub.remove();
      boardSub.remove();
    };
  }, [hydrated, state.settings.sync.url, state.settings.sync.token, state.settings.sync.autoSync, setSync, syncNow]);

  /* --------------------------------------------------------------- chat */

  const resolveApproval = useCallback(
    (approvalId: string, allowed: boolean) => {
      const resolver = approvalResolvers.current.get(approvalId);
      approvalResolvers.current.delete(approvalId);
      commit((prev) => ({
        ...prev,
        sessions: prev.sessions.map((session) => ({
          ...session,
          messages: session.messages.map((message) => ({
            ...message,
            parts: message.parts.map((part) =>
              part.kind === "approval" && part.approvalId === approvalId
                ? { ...part, state: allowed ? "allowed" : "declined" }
                : part,
            ),
          })),
        })),
      }));
      resolver?.(allowed);
    },
    [commit],
  );

  const sendMessage = useCallback(
    async (rawText: string, attachments: Attachment[] = []): Promise<void> => {
      if (streamingRef.current) return;
      const text = rawText.trim();
      if (!text && !attachments.length) return;
      stopSpeaking();
      const stateNow = stateRef.current;
      let settings = stateNow.settings;
      if (!isConfigured(settings.defaultProvider, settings.providers[settings.defaultProvider])) {
        const first = firstConfigured(settings.providers);
        if (!first) {
          notify("Connect a provider in Settings, or pair with your computer to copy its keys.");
          setSettingsOpen(true);
          return;
        }
        settings = { ...settings, defaultProvider: first.provider, defaultModel: first.model };
        updateSettings({ defaultProvider: first.provider, defaultModel: first.model });
      }
      const existing = stateNow.activeId
        ? stateNow.sessions.find((session) => session.id === stateNow.activeId)
        : undefined;
      const history = existing ? buildHistoryTurns(existing) : [];
      const sessionId = existing?.id ?? uid("ses");
      const now = Date.now();
      const model = settings.defaultModel || settings.providers[settings.defaultProvider]?.models?.[0] || "";
      const userMessage: Message = {
        id: uid("msg"),
        role: "user",
        parts: text ? [{ id: uid("p"), kind: "text", text }] : [],
        created: now,
        attachments: attachments.length ? attachments : undefined,
      };
      const assistantId = uid("msg");
      const assistantMessage: Message = {
        id: assistantId,
        role: "assistant",
        parts: [],
        created: now + 1,
        agent: settings.defaultAgent,
        provider: settings.defaultProvider,
        model,
        streaming: true,
      };
      const projectId = existing?.projectId ?? stateNow.activeProjectId ?? undefined;
      const session: Session = existing
        ? {
            ...existing,
            updated: now,
            agent: settings.defaultAgent,
            provider: settings.defaultProvider,
            model,
            messages: [...existing.messages, userMessage, assistantMessage],
          }
        : {
            id: sessionId,
            title: titleFromText(text, attachments.length > 0),
            cwd: "",
            branch: "",
            created: now,
            updated: now,
            messages: [userMessage, assistantMessage],
            todos: [],
            files: [],
            tokens: 0,
            contextWindow: 128000,
            cost: 0,
            agent: settings.defaultAgent,
            provider: settings.defaultProvider,
            model,
            surface: "chat",
            ...(projectId ? { projectId } : {}),
          };
      commit((prev) => ({
        ...prev,
        sessions: existing
          ? prev.sessions.map((item) => (item.id === sessionId ? session : item))
          : [session, ...prev.sessions],
        activeId: sessionId,
      }));

      const images: ChatImage[] = [];
      const textFiles: string[] = [];
      for (const attachment of attachments) {
        if (attachment.kind === "image" && attachment.body?.startsWith("data:")) {
          const comma = attachment.body.indexOf(",");
          const meta = attachment.body.slice(5, comma);
          const data = attachment.body.slice(comma + 1);
          if (data) images.push({ mime: meta.split(";")[0] || "image/jpeg", data });
        } else if (attachment.kind === "text" && attachment.body) {
          textFiles.push(`\n\n[File: ${attachment.name}]\n${attachment.body.slice(0, 20000)}`);
        }
      }
      const userText = `${text}${textFiles.join("")}`.trim();

      streamingRef.current = true;
      setStreaming(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const startedAt = Date.now();

      const updateAssistant = (updater: (message: Message) => Message) => {
        commit((prev) => ({
          ...prev,
          sessions: prev.sessions.map((item) =>
            item.id === sessionId
              ? {
                  ...item,
                  updated: Date.now(),
                  messages: item.messages.map((message) =>
                    message.id === assistantId ? updater(message) : message,
                  ),
                }
              : item,
          ),
        }));
      };

      const requestApproval = (call: ToolCall, label: string): Promise<boolean> =>
        new Promise((resolve) => {
          const approvalId = uid("apr");
          updateAssistant((message) => ({
            ...message,
            parts: [
              ...message.parts,
              {
                id: uid("p"),
                kind: "approval",
                approvalId,
                call: { name: call.name, args: call.args },
                resource: label,
                label,
                state: "pending",
              },
            ],
          }));
          approvalResolvers.current.set(approvalId, (allowed) => resolve(allowed));
        });

      try {
        const result = await runAgentTurn({
          session,
          userText,
          images,
          settings,
          connected: syncStatusRef.current === "connected",
          history,
          signal: controller.signal,
          updateAssistant,
          requestApproval,
          updateSettings,
          openSettings: () => setSettingsOpen(true),
          project: stateNow.projects.find((item) => item.id === projectId),
        });
        let finalText = "";
        updateAssistant((message) => {
          finalText = message.parts
            .filter((part): part is Extract<typeof part, { kind: "text" }> => part.kind === "text")
            .map((part) => part.text)
            .join("\n");
          return {
            ...message,
            streaming: false,
            interrupted: result.stop === "aborted",
            durationMs: Date.now() - startedAt,
            parts:
              result.stop === "aborted"
                ? [...message.parts, { id: uid("p"), kind: "note", text: "Stopped." }]
                : message.parts,
          };
        });
        for (const pending of approvalResolvers.current.values()) pending(false);
        approvalResolvers.current.clear();
        if (finalText && settings.voice.speakReplies && result.stop !== "aborted") {
          void speakReply(finalText, stateRef.current.settings);
        }
      } catch (error) {
        updateAssistant((message) => ({
          ...message,
          streaming: false,
          durationMs: Date.now() - startedAt,
          parts: [
            ...message.parts,
            { id: uid("p"), kind: "note", text: `Something went wrong: ${errorText(error)}` },
          ],
        }));
      } finally {
        streamingRef.current = false;
        setStreaming(false);
        abortRef.current = null;
        void persistNow();
        if (stateRef.current.settings.sync.token) {
          setTimeout(() => {
            void syncNow(false);
          }, 1200);
        }
      }
    },
    [commit, notify, persistNow, syncNow, updateSettings],
  );

  const activeSession = useMemo(() => {
    if (!state.activeId) return null;
    return state.sessions.find((session) => session.id === state.activeId) ?? null;
  }, [state.activeId, state.sessions]);

  const activeProject = useMemo(() => {
    const id = activeSession?.projectId ?? state.activeProjectId;
    if (!id) return null;
    return state.projects.find((project) => project.id === id) ?? null;
  }, [activeSession, state.activeProjectId, state.projects]);

  const value = useMemo<StoreValue>(
    () => ({
      state,
      hydrated,
      activeSession,
      activeProject,
      mode,
      sidebarOpen,
      settingsOpen,
      projectsOpen,
      streaming,
      syncStatus,
      toast,
      setMode,
      setSidebarOpen,
      setSettingsOpen,
      setProjectsOpen,
      openSettings: () => setSettingsOpen(true),
      goHome,
      createSession,
      selectSession,
      deleteSession,
      createProject,
      updateProject,
      deleteProject,
      setActiveProject,
      sendMessage,
      stop,
      updateSettings,
      updateProvider,
      updateSync,
      resolveApproval,
      syncNow,
      pair,
      unpair,
      notify,
    }),
    [
      state,
      hydrated,
      activeSession,
      activeProject,
      mode,
      sidebarOpen,
      settingsOpen,
      projectsOpen,
      streaming,
      syncStatus,
      toast,
      setMode,
      goHome,
      createSession,
      selectSession,
      deleteSession,
      createProject,
      updateProject,
      deleteProject,
      setActiveProject,
      sendMessage,
      stop,
      updateSettings,
      updateProvider,
      updateSync,
      resolveApproval,
      syncNow,
      pair,
      unpair,
      notify,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useStore must be used inside StoreProvider");
  return value;
}
