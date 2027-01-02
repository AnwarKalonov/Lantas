/** Shared types for the Lantas Android app. Session and message shapes match the desktop app so chats sync both ways. */

export type ProviderId =
  | "anthropic"
  | "openai"
  | "openrouter"
  | "opencode"
  | "groq"
  | "google"
  | "nvidia"
  | "xai"
  | "deepseek"
  | "mistral"
  | "together"
  | "fireworks"
  | "cerebras"
  | "sambanova"
  | "perplexity"
  | "moonshot"
  | "github"
  | "custom"
  | "computer";

export type AgentId = "build" | "plan" | "chat";

export type MusicProvider = "youtube_music" | "spotify" | "apple_music" | "soundcloud";

export type AccentId = "blue" | "violet" | "green" | "amber" | "rose" | "mono";
export type ChatSize = "small" | "default" | "large";
export type ThemeMode = "dark" | "light";

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  description: string;
  kind: "anthropic" | "openai" | "google";
  baseUrl: string;
  needsKey: boolean;
  models: string[];
  docs: string;
}

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  enabled: boolean;
  models: string[];
}

export interface SyncConfig {
  /** Computer server address, e.g. http://192.168.1.20:47820 */
  url: string;
  token: string;
  deviceId: string;
  deviceName: string;
  computerName: string;
  autoSync: boolean;
  lastSyncAt: number | null;
  lastError: string;
}

/** A voice for chat: the phone's own voice, or an OpenAI-compatible speech API. */
export interface VoiceSettings {
  /** Speak the assistant's final reply aloud. */
  speakReplies: boolean;
  engine: "system" | "api";
  /** Which provider key and base URL the speech API uses. */
  apiProvider: "openai" | "groq" | "custom";
  ttsModel: string;
  ttsVoice: string;
  sttModel: string;
  /** System voice language, e.g. en-US. */
  language: string;
  rate: number;
  pitch: number;
  /** Send the words by themselves when the microphone stops. */
  autoSend: boolean;
}

/** A body / ink / shadow palette override for one mascot. */
export interface AvatarColors {
  body: string;
  ink: string;
  shadow: string;
}

/** A mascot made in the desktop playground, stored beside the settings. */
export interface CustomAvatar {
  id: string;
  name: string;
  rows: string[];
  body: string;
  ink: string;
  shadow: string;
  eyes?: [[number, number], [number, number]];
  mouth?: [number, number];
  featureScale?: number;
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
  builtin?: boolean;
  category?: string;
  tags?: string[];
  source?: "builtin" | "custom" | "plugin";
}

export interface McpServer {
  id: string;
  name: string;
  transport: "http" | "sse" | "stdio";
  url?: string;
  command?: string;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  enabled: boolean;
  status?: "untested" | "connected" | "error";
  detail?: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  color?: string;
  /** GitHub repo, like owner/name. */
  githubRepo?: string;
  githubBranch?: string;
  created: number;
  updated: number;
}

export interface Settings {
  defaultAgent: AgentId;
  defaultProvider: ProviderId;
  defaultModel: string;
  permissionMode: "auto" | "ask";
  musicProvider: MusicProvider;
  providers: Record<ProviderId, ProviderConfig>;
  sync: SyncConfig;
  favoriteModels: string[];
  theme: ThemeMode;
  accent: AccentId;
  chatSize: ChatSize;
  reduceMotion: boolean;
  avatar: string;
  customAvatars: CustomAvatar[];
  avatarColors: Record<string, AvatarColors>;
  voice: VoiceSettings;
  /** The user allowed Lantas to read and write the project files on the phone. */
  fileAccess: boolean;
  /** The user allowed the computer to drive this phone's screen (ADB). */
  screenAccess: boolean;
  /** Show the Boring Notch-style notch overlay on top of other apps (APK only). */
  notchOverlay: boolean;
  computerControl: boolean;
  skills: Skill[];
  mcpServers: McpServer[];
  githubToken: string;
  githubUser: string;
  composioKey: string;
}

export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: "text" | "image" | "other";
  /** Text contents, or a data URL for images. */
  body?: string;
  /** Local file URI of a picked image on the phone. */
  uri?: string;
}

export type ToolKind =
  | "read"
  | "grep"
  | "edit"
  | "terminal"
  | "plan"
  | "web"
  | "deliver"
  | "git"
  | "preview"
  | "phone"
  | "music"
  | "browser"
  | "computer"
  | "search"
  | "files"
  | "github"
  | "mcp"
  | "mobile"
  | "project";

export type ToolState = "run" | "done" | "error";

export interface Showcase {
  kind: "image" | "site" | "files" | "map" | "chart";
  title: string;
  source?: string;
  files?: Array<{ path: string; name: string; dir?: string; kind?: string; size?: number }>;
  total?: number;
  /** An absolute image path or a data URL. */
  src?: string;
  caption?: string;
  site?: { url: string; title?: string; host?: string; summary?: string };
}

export type Part =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "showcase"; showcase: Showcase }
  | {
      id: string;
      kind: "approval";
      approvalId: string;
      call: { name: string; args: Record<string, unknown> };
      resource: string;
      label: string;
      state: "pending" | "allowed" | "declined";
    }
  | { id: string; kind: "reasoning"; text: string; state: "run" | "done"; durationMs?: number }
  | {
      id: string;
      kind: "tool";
      tool: ToolKind;
      /** Raw tool name, so the transcript can label a step precisely. */
      name?: string;
      label: string;
      detail?: string;
      state: ToolState;
      durationMs?: number;
      query?: string;
      sources?: Array<{ title: string; url: string }>;
    }
  | { id: string; kind: "note"; text: string };

export interface Message {
  id: string;
  role: "user" | "assistant";
  parts: Part[];
  created: number;
  agent?: AgentId;
  provider?: ProviderId;
  model?: string;
  streaming?: boolean;
  interrupted?: boolean;
  durationMs?: number;
  tokens?: number;
  cost?: number;
  attachments?: Attachment[];
}

export interface Todo {
  id: string;
  text: string;
  done: boolean;
  active?: boolean;
  by?: "user" | "ai";
}

export interface FileChange {
  path: string;
  added: number;
  removed: number;
  status: "M" | "A" | "D";
}

/** Same fields as the desktop Session, with empty defaults for desktop-only ones. */
export interface Session {
  id: string;
  title: string;
  cwd: string;
  branch: string;
  created: number;
  updated: number;
  messages: Message[];
  todos: Todo[];
  files: FileChange[];
  tokens: number;
  contextTokens?: number;
  contextWindow: number;
  lastInputTokens?: number;
  lastOutputTokens?: number;
  usageEstimated?: boolean;
  cost: number;
  agent: AgentId;
  provider: ProviderId;
  model: string;
  surface?: "chat" | "browser";
  pinned?: boolean;
  past?: Message[][];
  future?: Message[][];
  /** The phone project this chat works in. */
  projectId?: string;
}

export interface DeletedItem {
  id: string;
  at: number;
}

export interface AppState {
  sessions: Session[];
  projects: Project[];
  activeProjectId: string | null;
  activeId: string | null;
  settings: Settings;
  /** Bumped when the user changes a setting on this phone, so sync knows which side is newer. */
  settingsUpdatedAt: number;
  deleted: DeletedItem[];
}

export interface ChatImage {
  mime: string;
  data: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
  images?: ChatImage[];
}

export interface StreamUsage {
  input?: number;
  output?: number;
}

export interface StreamOptions {
  provider: ProviderId;
  config: ProviderConfig;
  model: string;
  system?: string;
  messages: ChatTurn[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onReasoning?: (text: string) => void;
  onUsage?: (usage: StreamUsage) => void;
  onFinish?: (reason: "stop" | "length") => void;
}
