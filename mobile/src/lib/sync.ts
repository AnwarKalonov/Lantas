import * as Network from "expo-network";
import type {
  AccentId,
  AvatarColors,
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
  Showcase,
  Skill,
  SyncConfig,
  VoiceSettings,
} from "./types";
import { normalizeServerUrl } from "./util";

/**
 * Computer link. The desktop Lantas app ships the phone server
 * (scripts/phone-server.mjs). The phone finds the computer on the same Wi-Fi,
 * pairs with a 6-digit code, then syncs chats, projects and settings both ways
 * whenever the computer is reachable. Offline, everything stays on the phone
 * and is sent on the next good connection. When paired, the computer's local
 * models also work on the phone.
 */

async function requestJson<T>(url: string, init: RequestInit, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new Error(data?.error ? String(data.error) : `The computer answered ${response.status}.`);
    }
    return data as T;
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") {
      throw new Error("The computer did not answer in time. Is it on the same Wi-Fi and is the phone server running?");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export interface PairAnswer {
  token: string;
  computer: { name: string; version?: string };
}

export async function pairComputer(
  serverUrl: string,
  code: string,
  deviceId: string,
  deviceName: string,
): Promise<PairAnswer> {
  const base = normalizeServerUrl(serverUrl);
  if (!base) throw new Error("Type the computer's server address first.");
  const data = await requestJson<PairAnswer>(`${base}/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: String(code).trim(), deviceId, deviceName }),
  });
  if (!data?.token) throw new Error("The computer did not return a pairing token.");
  return data;
}

/** Finds Lantas phone servers on the same Wi-Fi. No typing needed. */
export async function discoverComputers(): Promise<Array<{ url: string; name: string }>> {
  let ip = "";
  try {
    ip = await Network.getIpAddressAsync();
  } catch {
    ip = "";
  }
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(ip || "");
  if (!match || ip === "0.0.0.0") return [];
  const prefix = `${match[1]}.${match[2]}.${match[3]}`;
  const found: Array<{ url: string; name: string }> = [];
  const hosts = Array.from({ length: 254 }, (_, index) => index + 1);
  let cursor = 0;
  const worker = async () => {
    while (cursor < hosts.length) {
      const host = hosts[cursor++];
      const url = `http://${prefix}.${host}:47820`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 450);
      try {
        const response = await fetch(`${url}/info`, { signal: controller.signal });
        if (response.ok) {
          const data: any = await response.json();
          if (data?.kind === "phone-server") {
            found.push({ url: normalizeServerUrl(url), name: String(data?.name || "Computer") });
          }
        }
      } catch {
        /* no server at this address */
      } finally {
        clearTimeout(timer);
      }
    }
  };
  await Promise.all(Array.from({ length: 24 }, () => worker()));
  return found;
}

export interface BoardClip {
  id: string;
  text: string;
  at: number;
  source: "phone" | "desktop";
}

export interface BoardShelfItem {
  id: string;
  name: string;
  size?: number;
  kind?: string;
  added?: number;
  source?: "phone" | "desktop";
  mime?: string;
  data?: string;
}

export interface BoardPayload {
  clips: BoardClip[];
  clipDeleted: Array<{ id: string; at: number }>;
  clearedAt: number;
  shelf: BoardShelfItem[];
  shelfDeleted: Array<{ id: string; at: number }>;
}

export interface BoardAnswer {
  clips: BoardClip[];
  shelf: BoardShelfItem[];
  shelfRemove: string[];
  clipClearedAt: number;
}

export interface SyncResponse {
  ok: boolean;
  sessions: Session[];
  settings: Record<string, unknown> | null;
  settingsUpdatedAt: number;
  deleted: DeletedItem[];
  serverTime: number;
  projects?: unknown;
  skills?: unknown;
  mcpServers?: unknown;
  board?: BoardAnswer;
}

export interface SyncPayload {
  deviceId: string;
  deviceName: string;
  sessions: Session[];
  settings: Record<string, unknown>;
  settingsUpdatedAt: number;
  deleted: DeletedItem[];
  projects: Project[];
  board?: BoardPayload;
}

export async function syncWithComputer(cfg: SyncConfig, payload: SyncPayload): Promise<SyncResponse> {
  if (!cfg.url || !cfg.token) throw new Error("Pair with the computer first.");
  const data = await requestJson<SyncResponse>(`${cfg.url}/sync`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!data || !Array.isArray(data.sessions)) throw new Error("The computer sent an unexpected sync answer.");
  return data;
}

function showcaseFromImage(data: any, cfg: SyncConfig, title: string): Showcase | undefined {
  return data?.image?.data
    ? {
        kind: "image",
        title,
        source: cfg.computerName || "Computer",
        src: `data:${data.image.mime || "image/png"};base64,${data.image.data}`,
        caption: data.image.path ? String(data.image.path) : undefined,
      }
    : undefined;
}

export async function computerAction(
  cfg: SyncConfig,
  action: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string; showcase?: Showcase }> {
  if (!cfg.url || !cfg.token) throw new Error("Pair with the computer first.");
  const data = await requestJson<any>(
    `${cfg.url}/computer`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify({ action, ...args }),
    },
    25000,
  );
  return {
    ok: Boolean(data.ok),
    text: String(data.text ?? (data.ok ? "Done." : "The computer could not do that.")),
    showcase: showcaseFromImage(data, cfg, "Computer screenshot"),
  };
}

/** Phone screen control through the computer's Android tools (ADB). */
export async function mobileAdb(
  cfg: SyncConfig,
  action: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string; showcase?: Showcase }> {
  if (!cfg.url || !cfg.token) throw new Error("Pair with the computer first.");
  const data = await requestJson<any>(
    `${cfg.url}/mobile`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify({ action, ...args }),
    },
    30000,
  );
  return {
    ok: Boolean(data.ok),
    text: String(data.text ?? (data.ok ? "Done." : "The phone did not do that.")),
    showcase: showcaseFromImage(data, cfg, "Phone screen"),
  };
}

/* --------------------------------------------------------------- merge */

function mergeMessages(local: Message[], incoming: Message[]): Message[] {
  const map = new Map<string, Message>();
  for (const message of [...local, ...incoming]) {
    if (!message || typeof message !== "object" || !message.id) continue;
    const existing = map.get(message.id);
    if (!existing) {
      map.set(message.id, message);
      continue;
    }
    const existingParts = existing.parts?.length ?? 0;
    const nextParts = message.parts?.length ?? 0;
    const better =
      existing.streaming && !message.streaming
        ? message
        : nextParts > existingParts
          ? message
          : existing;
    map.set(message.id, better);
  }
  return [...map.values()].sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

function mergeTwoSessions(a: Session, b: Session): Session {
  const newer = (b.updated ?? 0) >= (a.updated ?? 0) ? b : a;
  const older = newer === a ? b : a;
  const messages = mergeMessages(a.messages ?? [], b.messages ?? []);
  return {
    ...older,
    ...newer,
    messages,
    created: Math.min(a.created || newer.created || Date.now(), b.created || newer.created || Date.now()),
    updated: Math.max(a.updated ?? 0, b.updated ?? 0),
    tokens: Math.max(a.tokens ?? 0, b.tokens ?? 0),
    todos: newer.todos ?? older.todos ?? [],
    files: newer.files ?? older.files ?? [],
  };
}

export function normalizeSession(raw: any): Session {
  const messages: Message[] = Array.isArray(raw?.messages)
    ? raw.messages.map((message: any) => ({
        ...message,
        parts: Array.isArray(message?.parts) ? message.parts : [],
      }))
    : [];
  const created = typeof raw?.created === "number" ? raw.created : Date.now();
  return {
    ...raw,
    id: String(raw?.id ?? `ses_${created}`),
    title: String(raw?.title ?? "New session"),
    cwd: typeof raw?.cwd === "string" ? raw.cwd : "",
    branch: typeof raw?.branch === "string" ? raw.branch : "",
    created,
    updated: typeof raw?.updated === "number" ? raw.updated : created,
    messages,
    todos: Array.isArray(raw?.todos) ? raw.todos : [],
    files: Array.isArray(raw?.files) ? raw.files : [],
    tokens: typeof raw?.tokens === "number" ? raw.tokens : 0,
    contextTokens: raw?.contextTokens,
    contextWindow: typeof raw?.contextWindow === "number" ? raw.contextWindow : 128000,
    lastInputTokens: raw?.lastInputTokens,
    lastOutputTokens: raw?.lastOutputTokens,
    usageEstimated: raw?.usageEstimated,
    cost: typeof raw?.cost === "number" ? raw.cost : 0,
    agent: raw?.agent === "plan" || raw?.agent === "chat" ? raw.agent : "build",
    provider: raw?.provider,
    model: String(raw?.model ?? ""),
    surface: raw?.surface === "browser" ? "browser" : "chat",
    pinned: Boolean(raw?.pinned),
    ...(typeof raw?.projectId === "string" && raw.projectId ? { projectId: raw.projectId } : {}),
  };
}

export function mergeSessionLists(local: Session[], incoming: Session[]): Session[] {
  const map = new Map<string, Session>();
  for (const session of [...local, ...incoming]) {
    if (!session || typeof session !== "object" || !session.id) continue;
    const existing = map.get(session.id);
    map.set(session.id, existing ? mergeTwoSessions(existing, session) : normalizeSession(session));
  }
  return [...map.values()].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
}

export function mergeDeleted(local: DeletedItem[], incoming: DeletedItem[]): DeletedItem[] {
  const map = new Map<string, DeletedItem>();
  for (const item of [...local, ...incoming]) {
    if (!item || !item.id) continue;
    const existing = map.get(item.id);
    if (!existing || (item.at ?? 0) > (existing.at ?? 0)) map.set(item.id, { id: item.id, at: item.at ?? 0 });
  }
  return [...map.values()].sort((a, b) => b.at - a.at).slice(0, 500);
}

export function applyTombstones(sessions: Session[], deleted: DeletedItem[]): Session[] {
  if (!deleted.length) return sessions;
  const byId = new Map(deleted.map((item) => [item.id, item.at]));
  return sessions.filter((session) => {
    const at = byId.get(session.id);
    return at === undefined || (session.updated ?? 0) > at;
  });
}

export function normalizeProject(raw: any): Project {
  const now = Date.now();
  const created = typeof raw?.created === "number" ? raw.created : now;
  return {
    ...raw,
    id: String(raw?.id ?? `prj_${created}`),
    name: String(raw?.name ?? "Project"),
    description: typeof raw?.description === "string" ? raw.description : "",
    ...(typeof raw?.color === "string" && raw.color ? { color: raw.color } : {}),
    ...(typeof raw?.githubRepo === "string" && raw.githubRepo ? { githubRepo: raw.githubRepo } : {}),
    ...(typeof raw?.githubBranch === "string" && raw.githubBranch ? { githubBranch: raw.githubBranch } : {}),
    created,
    updated: typeof raw?.updated === "number" ? raw.updated : created,
  };
}

export function mergeProjects(local: Project[], incoming: unknown): Project[] {
  const rows = Array.isArray(incoming) ? incoming : [];
  const map = new Map<string, Project>();
  for (const item of [...local, ...rows]) {
    if (!item || typeof item !== "object" || !(item as any).id) continue;
    const project = normalizeProject(item);
    const existing = map.get(project.id);
    if (!existing || project.updated >= existing.updated) map.set(project.id, project);
  }
  return [...map.values()].sort((a, b) => b.updated - a.updated);
}

export function normalizeSkill(raw: any, index = 0): Skill | null {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name ?? "").trim();
  const instructions = String(raw.instructions ?? "").trim();
  if (!name || !instructions) return null;
  return {
    id: String(raw.id ?? `skill_${index}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`),
    name,
    description: String(raw.description ?? ""),
    instructions: instructions.slice(0, 8000),
    enabled: raw.enabled !== false,
    builtin: Boolean(raw.builtin),
    category: raw.category ? String(raw.category) : undefined,
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag: unknown): tag is string => typeof tag === "string") : undefined,
    source: raw.source === "custom" || raw.source === "plugin" ? raw.source : raw.builtin ? "builtin" : "custom",
  };
}

export function normalizeMcpServer(raw: any, index = 0): McpServer | null {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name ?? "").trim();
  if (!name) return null;
  return {
    id: String(raw.id ?? `mcp_${index}_${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`),
    name,
    transport: raw.transport === "sse" ? "sse" : raw.transport === "stdio" ? "stdio" : "http",
    ...(typeof raw.url === "string" && raw.url ? { url: raw.url } : {}),
    ...(typeof raw.command === "string" && raw.command ? { command: raw.command } : {}),
    ...(raw.headers && typeof raw.headers === "object" ? { headers: raw.headers } : {}),
    ...(raw.env && typeof raw.env === "object" ? { env: raw.env } : {}),
    enabled: raw.enabled !== false,
    ...(raw.status ? { status: raw.status } : {}),
    ...(raw.detail ? { detail: String(raw.detail) } : {}),
  };
}

export const ACCENT_IDS: AccentId[] = ["blue", "violet", "green", "amber", "rose", "mono"];
export const CHAT_SIZE_IDS: ChatSize[] = ["small", "default", "large"];

/** The phone's provider settings with the computer link applied. */
export function withComputerProvider(settings: Settings): Settings {
  const sync = settings.sync;
  const existing = settings.providers.computer;
  const ready = Boolean(sync.url && sync.token);
  return {
    ...settings,
    providers: {
      ...settings.providers,
      computer: {
        apiKey: ready ? sync.token : "",
        baseUrl: ready ? `${sync.url}/local/openai/v1` : "",
        enabled: ready,
        models: existing?.models ?? [],
      },
    },
  };
}

/** Only the shared settings, with provider keys, go to the computer. */
export function exportMobileSettings(settings: Settings): Record<string, unknown> {
  const providers: Record<string, ProviderConfig> = {};
  for (const [id, config] of Object.entries(settings.providers)) {
    if (id === "computer") continue;
    providers[id] = {
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      enabled: config.enabled,
      models: config.models,
    };
  }
  // When the phone chats with the computer's local models, that choice stays on
  // the phone; the desktop keeps its own default provider and model.
  const onComputer = settings.defaultProvider === "computer";
  return {
    defaultAgent: settings.defaultAgent,
    ...(onComputer ? {} : { defaultProvider: settings.defaultProvider, defaultModel: settings.defaultModel }),
    permissionMode: settings.permissionMode,
    musicProvider: settings.musicProvider,
    favoriteModels: settings.favoriteModels,
    providers,
    accent: settings.accent,
    chatSize: settings.chatSize,
    reduceMotion: settings.reduceMotion,
    avatar: settings.avatar,
    customAvatars: settings.customAvatars,
    avatarColors: settings.avatarColors,
    fileAccess: settings.fileAccess,
    screenAccess: settings.screenAccess,
    computerControl: settings.computerControl,
    skills: settings.skills,
    mcpServers: settings.mcpServers,
    githubToken: settings.githubToken,
    githubUser: settings.githubUser,
    composioKey: settings.composioKey,
  };
}

function mergeVoice(local: VoiceSettings, remote: any): VoiceSettings {
  if (!remote || typeof remote !== "object") return local;
  const next: VoiceSettings = { ...local };
  if (typeof remote.speakReplies === "boolean") next.speakReplies = remote.speakReplies;
  if (remote.engine === "system" || remote.engine === "api") next.engine = remote.engine;
  if (remote.apiProvider === "openai" || remote.apiProvider === "groq" || remote.apiProvider === "custom") {
    next.apiProvider = remote.apiProvider;
  }
  if (typeof remote.ttsModel === "string" && remote.ttsModel) next.ttsModel = remote.ttsModel;
  if (typeof remote.ttsVoice === "string" && remote.ttsVoice) next.ttsVoice = remote.ttsVoice;
  if (typeof remote.sttModel === "string" && remote.sttModel) next.sttModel = remote.sttModel;
  if (typeof remote.language === "string" && remote.language) next.language = remote.language;
  if (typeof remote.rate === "number") next.rate = remote.rate;
  if (typeof remote.pitch === "number") next.pitch = remote.pitch;
  if (typeof remote.autoSend === "boolean") next.autoSend = remote.autoSend;
  return next;
}

/** Takes the shared settings from the computer into the phone's settings. */
export function mergeServerSettings(local: Settings, remote: Record<string, unknown> | null): Settings {
  if (!remote || typeof remote !== "object") return local;
  const next: Settings = {
    ...local,
    providers: { ...local.providers },
    sync: local.sync,
    skills: local.skills,
    mcpServers: local.mcpServers,
    customAvatars: local.customAvatars,
    avatarColors: local.avatarColors,
    voice: local.voice,
  };
  if (remote.defaultAgent === "build" || remote.defaultAgent === "plan" || remote.defaultAgent === "chat") {
    next.defaultAgent = remote.defaultAgent;
  }
  let tookProvider = false;
  const keepComputer = local.defaultProvider === "computer" && Boolean(local.sync.token);
  if (!keepComputer && typeof remote.defaultProvider === "string" && remote.defaultProvider in local.providers && remote.defaultProvider !== "computer") {
    next.defaultProvider = remote.defaultProvider as ProviderId;
    tookProvider = true;
  }
  // A desktop-only provider (Ollama, Lantas Local) does not exist on the phone,
  // so its model id must not overwrite the phone's model.
  if (tookProvider && typeof remote.defaultModel === "string" && remote.defaultModel) {
    next.defaultModel = remote.defaultModel;
  }
  if (remote.permissionMode === "auto" || remote.permissionMode === "ask") next.permissionMode = remote.permissionMode;
  if (
    remote.musicProvider === "youtube_music" ||
    remote.musicProvider === "spotify" ||
    remote.musicProvider === "apple_music" ||
    remote.musicProvider === "soundcloud"
  ) {
    next.musicProvider = remote.musicProvider;
  }
  if (Array.isArray(remote.favoriteModels)) {
    next.favoriteModels = remote.favoriteModels.filter((item): item is string => typeof item === "string");
  }
  if (remote.accent && ACCENT_IDS.includes(remote.accent as AccentId)) next.accent = remote.accent as AccentId;
  if (remote.chatSize && CHAT_SIZE_IDS.includes(remote.chatSize as ChatSize)) next.chatSize = remote.chatSize as ChatSize;
  if (typeof remote.reduceMotion === "boolean") next.reduceMotion = remote.reduceMotion;
  if (typeof remote.avatar === "string" && remote.avatar) next.avatar = remote.avatar;
  if (Array.isArray(remote.customAvatars)) {
    next.customAvatars = remote.customAvatars.filter(
      (item): item is CustomAvatar =>
        Boolean(item) && typeof item === "object" && typeof (item as CustomAvatar).id === "string" && Array.isArray((item as CustomAvatar).rows),
    );
  }
  if (remote.avatarColors && typeof remote.avatarColors === "object") {
    const colors: Record<string, AvatarColors> = { ...local.avatarColors };
    for (const [id, value] of Object.entries(remote.avatarColors as Record<string, any>)) {
      if (value && typeof value === "object" && typeof value.body === "string") {
        colors[id] = { body: value.body, ink: String(value.ink ?? ""), shadow: String(value.shadow ?? "") };
      }
    }
    next.avatarColors = colors;
  }
  next.voice = mergeVoice(local.voice, remote.voice);
  if (typeof remote.fileAccess === "boolean") next.fileAccess = remote.fileAccess;
  if (typeof remote.screenAccess === "boolean") next.screenAccess = remote.screenAccess;
  if (typeof remote.computerControl === "boolean") next.computerControl = remote.computerControl;
  if (typeof remote.githubToken === "string" && remote.githubToken) next.githubToken = remote.githubToken;
  if (typeof remote.githubUser === "string" && remote.githubUser) next.githubUser = remote.githubUser;
  if (typeof remote.composioKey === "string" && remote.composioKey) next.composioKey = remote.composioKey;
  if (Array.isArray(remote.skills) && next.skills.length === 0) {
    next.skills = remote.skills
      .map((item, index) => normalizeSkill(item, index))
      .filter((item): item is Skill => Boolean(item));
  }
  if (Array.isArray(remote.mcpServers) && next.mcpServers.length === 0) {
    next.mcpServers = remote.mcpServers
      .map((item, index) => normalizeMcpServer(item, index))
      .filter((item): item is McpServer => Boolean(item));
  }
  const remoteProviders = remote.providers;
  if (remoteProviders && typeof remoteProviders === "object") {
    for (const id of Object.keys(next.providers) as ProviderId[]) {
      if (id === "computer") continue;
      const remoteConfig = (remoteProviders as Record<string, unknown>)[id] as Partial<ProviderConfig> | undefined;
      if (!remoteConfig || typeof remoteConfig !== "object") continue;
      next.providers[id] = {
        apiKey: typeof remoteConfig.apiKey === "string" ? remoteConfig.apiKey : next.providers[id].apiKey,
        baseUrl: typeof remoteConfig.baseUrl === "string" ? remoteConfig.baseUrl : next.providers[id].baseUrl,
        enabled: typeof remoteConfig.enabled === "boolean" ? remoteConfig.enabled : next.providers[id].enabled,
        models: Array.isArray(remoteConfig.models) ? remoteConfig.models : next.providers[id].models,
      };
    }
  }
  return next;
}

/** Strips heavy inline images before a sync or a disk save. */
export function lightenSessions(sessions: Session[]): Session[] {
  return sessions.map((session) => ({
    ...session,
    messages: (session.messages ?? []).map((message) => ({
      ...message,
      attachments: message.attachments?.map((attachment) =>
        attachment.kind === "image" && attachment.body
          ? { ...attachment, body: attachment.body.startsWith("data:") ? undefined : attachment.body }
          : attachment,
      ),
      parts: (message.parts ?? []).map((part) =>
        part.kind === "showcase" && part.showcase.src?.startsWith("data:")
          ? { ...part, showcase: { ...part.showcase, src: undefined } }
          : part,
      ),
    })),
  }));
}
