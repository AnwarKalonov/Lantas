import type { PermissionRule } from "./permissions";

export type ProviderId =
  | "anthropic"
  | "openai"
  | "openrouter"
  | "opencode"
  | "opencode_local"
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
  | "lantas"
  | "ollama"
  | "lmstudio"
  | "custom";

export type AgentId = "build" | "plan" | "chat";
export type ThemeMode = "dark" | "light" | "system";
/** The one ink colour that marks primary actions and the selected row. */
export type AccentId = "blue" | "violet" | "green" | "amber" | "rose" | "mono";
/** Chat text size in the thread and the composer. */
export type ChatSize = "small" | "default" | "large";

/** UI customisation the user (or the chat) can apply to the Lantas window. */
export interface UiCustomization {
  /** Corner roundness in pixels, 0 to 24. */
  radius?: number;
  /** Button shape across the chat and composer. */
  buttons?: "rounded" | "pill" | "square";
  /** Icon stroke weight. */
  icons?: "line" | "bold" | "thin";
  /** Chat wallpaper behind the thread and home page. */
  backdrop?: "none" | "dots" | "grid" | "glow" | "aurora";
  /** Window background colour, any hex colour. */
  background?: string;
  /** Chat-only background colour, any hex colour. */
  chatBackground?: string;
  /** Accent colour, any hex colour (overrides the preset accent). */
  accentColor?: string;
}

/** Colour tokens for one theme mode. Every field is optional. */
export interface ThemePalette {
  bg?: string;
  surface?: string;
  raised?: string;
  raised2?: string;
  overlay?: string;
  card?: string;
  line?: string;
  lineStrong?: string;
  text?: string;
  text2?: string;
  text3?: string;
  accent?: string;
  accentInk?: string;
  term?: string;
}

/** A shareable Lantas theme, saved as a `.lantas-theme` (JSON) file. */
export interface ThemePack {
  format: "lantas-theme";
  version: 1;
  name: string;
  author?: string;
  dark?: ThemePalette;
  light?: ThemePalette;
  ui?: UiCustomization;
}

/** Local neural speech (Kokoro), the macOS system voice, or a custom voice server. */
export type VoiceEngine = "kokoro" | "system" | "custom";

/**
 * A user-added voice, such as a Qwen3-TTS server with an OpenAI-compatible
 * `/v1/audio/speech` endpoint. The user owns the server and its keys.
 */
export interface CustomVoice {
  id: string;
  name: string;
  /** Full speech endpoint, e.g. http://localhost:8000/v1/audio/speech. */
  endpoint: string;
  /** Model id the server expects, e.g. Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice. */
  model: string;
  /** Speaker name or preset id, e.g. Vivian. */
  voice: string;
  /** Language name or code the server accepts, e.g. English. */
  language: string;
  /** Style instruction for VoiceDesign or CustomVoice models. */
  instructions: string;
  /** Optional reference audio URL for voice cloning (Base models). */
  refAudio: string;
  /** Optional transcript of the reference audio for better cloning. */
  refText: string;
  /** Optional bearer token for a hosted endpoint. */
  apiKey: string;
  /** Speaking speed multiplier sent as `speed`; 1 is normal. */
  speed: number;
}

/** The voice for chat: Kokoro neural voices, system voices, or a custom voice server. */
export interface VoiceSettings {
  /** Speak replies that answer a spoken (microphone) message. */
  speakReplies: boolean;
  /** Kokoro runs in the app with no key; system uses macOS speech. */
  engine: VoiceEngine;
  /** Kokoro voice id, e.g. af_heart. */
  kokoroVoice: string;
  /** Active custom voice id, or empty when none is added. */
  customVoiceId: string;
  /** User-added voices, including local Qwen3-TTS servers. */
  customVoices: CustomVoice[];
  /** AVSpeechSynthesisVoice identifier, or empty for the best default voice. */
  voiceId: string;
  /** 1.0 is normal speed; 0.5 to 1.7. */
  rate: number;
  /** 1.0 is the voice's normal pitch; 0.5 to 2.0. */
  pitch: number;
  /** Speech language for listening, e.g. "en-US". */
  language: string;
  /** Send the words by themselves when the microphone stops listening. */
  autoSend: boolean;
}
export type AvatarId = "cloud" | "face";

/** A body / ink / shadow palette override for one mascot. */
export interface AvatarColors {
  body: string;
  ink: string;
  shadow: string;
}

/** A mascot made in the avatar playground, stored beside the settings. */
export interface CustomAvatar {
  id: string;
  name: string;
  /** Pixel silhouette: `#` is body, `.` is empty. */
  rows: string[];
  body: string;
  ink: string;
  shadow: string;
  /** Eye centres in mask cell coordinates. */
  eyes?: [[number, number], [number, number]];
  mouth?: [number, number];
  featureScale: number;
  createdAt: number;
}
export type ViewId = "chats" | "skills" | "integrations" | "routines" | "clipboard" | "safety";
export type Mode = "chat" | "browser";

export interface Attachment {
  id: string;
  name: string;
  size: number;
  kind: "text" | "image" | "other";
  /** Text contents, or a data URL for images. */
  body: string;
}

export interface EditorSettings {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  tabSize: number;
  wordWrap: "on" | "off";
  minimap: boolean;
}

export type NotchAppearance = "graphite" | "warm" | "frost" | "terminal";

/** What the closed notch shows beside the camera housing. */
export type NotchCollapsedContent = "both" | "time" | "agents" | "clean";

/** Boring Notch's settings enums (boringNotch/enums/generic.swift, models/Constants.swift). */
export type BoringHeightMode = "matchRealNotchSize" | "matchMenuBar" | "custom";
export type BoringMirrorShape = "rectangle" | "circle";
export type BoringSliderColor = "white" | "albumArt" | "accent";
export type BoringSneakPeekStyle = "standard" | "inline";
export type BoringHideNotchOption = "always" | "nowPlayingOnly" | "never";
export type BoringOptionKeyAction = "openSettings" | "showHUD" | "none";
export type BoringMediaController = "nowPlaying" | "spotify" | "appleMusic" | "youtubeMusic";
export type BoringMusicControl =
  | "shuffle"
  | "previous"
  | "playPause"
  | "next"
  | "repeatMode"
  | "volume"
  | "favorite"
  | "goBackward"
  | "goForward"
  | "none";

/**
 * Boring Notch's settings, key for key, stored inside the Lantas notch settings.
 * Ported from TheBoredTeam/boring.notch (GPL-3.0, see THIRD_PARTY_NOTICES.md).
 */
export interface BoringNotchSettings {
  // General
  showMenuBarIcon: boolean;
  launchAtLogin: boolean;
  showOnAllDisplays: boolean;
  preferredDisplay: string;
  automaticallySwitchDisplay: boolean;
  notchHeightMode: BoringHeightMode;
  notchHeight: number;
  nonNotchHeightMode: BoringHeightMode;
  nonNotchHeight: number;
  enableGestures: boolean;
  closeGestureEnabled: boolean;
  gestureSensitivity: number;
  openNotchOnHover: boolean;
  enableHaptics: boolean;
  alwaysShowTabs: boolean;
  rememberLastTab: boolean;
  minimumHoverDuration: number;
  // Lantas: the notch gets out of the way while these apps are in front.
  hideForApps: boolean;
  /** Hide the notch for every app; it shows only at the top edge. */
  hideForAllApps: boolean;
  hiddenApps: string[];
  // Appearance
  settingsIconInNotch: boolean;
  coloredSpectrogram: boolean;
  playerColorTinting: boolean;
  lightingEffect: boolean;
  sliderColor: BoringSliderColor;
  useMusicVisualizer: boolean;
  showMirror: boolean;
  mirrorShape: BoringMirrorShape;
  showNotHumanFace: boolean;
  enableShadow: boolean;
  cornerRadiusScaling: boolean;
  // Media
  mediaController: BoringMediaController;
  musicLiveActivityEnabled: boolean;
  enableSneakPeek: boolean;
  sneakPeekStyles: BoringSneakPeekStyle;
  waitInterval: number;
  hideNotchOption: BoringHideNotchOption;
  enableLyrics: boolean;
  showShuffleAndRepeat: boolean;
  musicControlSlots: BoringMusicControl[];
  // Calendar
  showCalendar: boolean;
  hideCompletedReminders: boolean;
  hideAllDayEvents: boolean;
  autoScrollToNextEvent: boolean;
  showFullEventTitles: boolean;
  calendarSelection: "all" | "selected";
  hiddenCalendars: string[];
  // HUD
  hudReplacement: boolean;
  optionKeyAction: BoringOptionKeyAction;
  enableGradient: boolean;
  systemEventIndicatorShadow: boolean;
  systemEventIndicatorUseAccent: boolean;
  showOpenNotchHUD: boolean;
  showOpenNotchHUDPercentage: boolean;
  inlineHUD: boolean;
  showClosedNotchHUDPercentage: boolean;
  // Battery
  showPowerStatusNotifications: boolean;
  showBatteryIndicator: boolean;
  showBatteryPercentage: boolean;
  showPowerStatusIcons: boolean;
  // Shelf
  boringShelf: boolean;
  openShelfByDefault: boolean;
  shelfTapToOpen: boolean;
  quickShareProvider: string;
  copyOnDrag: boolean;
  autoRemoveShelfItems: boolean;
  expandedDragDetection: boolean;
  // Shortcuts
  toggleSneakPeek: string;
  toggleNotchOpen: string;
  // Advanced
  useCustomAccentColor: boolean;
  customAccentColor: string;
  extendHoverArea: boolean;
  hideTitleBar: boolean;
  showOnLockScreen: boolean;
  hideFromScreenRecording: boolean;
}

/** The Mac notch: a slim bar in the menu bar and a chat that drops in from the right. */
export interface NotchSettings {
  /** Show the bar at the top of the screen (desktop build, macOS). */
  enabled: boolean;
  /** Tauri accelerator that opens the notch, e.g. "Alt+Space". */
  shortcut: string;
  /** Tauri accelerator that toggles the side chat panel. */
  chatShortcut: string;
  /** The closed bar opens by itself when the pointer rests on it. */
  hoverExpand: boolean;
  /** Nothing shows while idle; the pointer brings a small peek, a click opens. */
  hideWhenIdle: boolean;
  /** Drop the bar open when an agent starts or finishes. */
  agentAlerts: boolean;
  /** A restrained set of looks; the shape stays native in all of them. */
  appearance: NotchAppearance;
  /** Size of the notch, 0.75 (small) to 1.35 (large). 1 is the designed shape. */
  scale: number;
  /** Clock and agent progress while the panel is closed. */
  collapsedContent: NotchCollapsedContent;
  /** Show music, battery and timers in the closed wings. */
  liveActivity: boolean;
  /** Show the Lantas mascot and let it react to agent state. */
  characters: boolean;
  /** Short sounds for open, close, peek, approve and a dropped file. */
  sound: boolean;
  /** 0 to 1. Applied to every notch sound. */
  soundVolume: number;
  /** Fold back to the peek after this many idle seconds; 0 means never. */
  autoCollapse: number;
  /**
   * The countdown chip is opt-in. A timer nobody asked for is clutter, so the
   * Home pane and the closed wings hide it until this is on.
   */
  showTimer: boolean;
  /** Boring Notch's own settings, shown as its settings page inside Settings → Notch. */
  boring: BoringNotchSettings;
}

/** One file change from the assistant, held for Keep or Decline. */
export interface StagedChange {
  path: string;
  before: string;
  after: string;
  existed: boolean;
  at: number;
  /** Chat writes immediately so tools see the file; Discard reverts it. */
  applied?: boolean;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  path: string;
  size: number;
  text: string;
  added: number;
  binary?: boolean;
  /** An empty folder in the explorer. Files are inferred from their paths. */
  dir?: boolean;
  /** Absolute root for a file from an added (multi-root) folder. */
  root?: string;
  /** Path relative to `root`; `path` carries the visible folder prefix. */
  relative?: string;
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
  | "preview";
export type ToolState = "run" | "done" | "error";

export interface DiffLine {
  type: "add" | "del" | "ctx";
  no: number;
  text: string;
}

/** One file listed in a found-files card. */
export interface ShowcaseFile {
  /** Absolute path on this Mac. */
  path: string;
  name: string;
  /** Parent folder, shown under the name. */
  dir?: string;
  /** "file", "folder" or "app". */
  kind?: string;
  /** Bytes, when known. */
  size?: number;
}

/** Data for a small bar or line chart. */
export interface ShowcaseChart {
  title: string;
  unit?: string;
  data: Array<{ label: string; value: number }>;
}

/** A website the assistant found, with buttons to open it. */
export interface ShowcaseSite {
  url: string;
  title?: string;
  host?: string;
  summary?: string;
  /** Favicon URL (https or data). Falls back to a known brand mark. */
  icon?: string;
  /** Optional preview picture (https or data). A live thumbnail is tried first. */
  image?: string;
}

/** One place on a map card. */
export interface ShowcasePlace {
  name: string;
  address?: string;
  url?: string;
  note?: string;
}

/** A map or route guide: a list of places plus a link to open them in Maps. */
export interface ShowcaseMap {
  query?: string;
  places?: ShowcasePlace[];
  link?: string;
  /** Optional map picture (https or data). A live map tile is tried first. */
  image?: string;
  /** Directions or guide URL the assistant put together. */
  guideUrl?: string;
  guideTitle?: string;
  /** Travel mode label, such as "Walk" or "Drive". */
  mode?: string;
}

/**
 * Something the assistant shows the user: files it found (click opens the item
 * where it lives), an image, a chart, a website bubble, or a map guide. The
 * same shape is written to the notch chat snapshot and drawn by the notch
 * helper.
 */
export interface Showcase {
  kind: "files" | "image" | "chart" | "site" | "map";
  title: string;
  /** Where it came from, such as "Finder" or "Downloads". */
  source?: string;
  files?: ShowcaseFile[];
  /** Total number of matches when `files` holds only the first few. */
  total?: number;
  /** An absolute image path or a data URL. */
  src?: string;
  caption?: string;
  chart?: ShowcaseChart;
  site?: ShowcaseSite;
  map?: ShowcaseMap;
}

export type Part =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "showcase"; showcase: Showcase }
  | {
      id: string;
      kind: "approval";
      /** The request id shared with the notch helper. */
      approvalId: string;
      /** The tool call waiting for the user's OK. */
      call: { name: string; args: Record<string, unknown> };
      resource: string;
      label: string;
      /** The connected-app card (Gmail, Slack…), when the call has one. */
      bubble?: import("./notchApproval").NotchApprovalBubble | null;
      /** The card stays in the thread after the answer, marked allowed or declined. */
      state: "pending" | "allowed" | "declined";
      /** Fields changed in the card before the action ran. */
      edited?: Record<string, string>;
    }
  | {
      id: string;
      kind: "reasoning";
      /** The model's own thinking, when the provider streams it. */
      text: string;
      state: "run" | "done";
      durationMs?: number;
    }
  | {
      id: string;
      kind: "tool";
      tool: ToolKind;
      /** Raw tool name, so the transcript can label a step precisely. */
      name?: string;
      label: string;
      detail?: string;
      state: ToolState;
      /** Wall-clock time this step took, shown at the end of its row. */
      durationMs?: number;
      /** A connected app or product mark for the step icon. */
      brand?: string;
      /** Web query or URL of a browser step, for the WebSearch card. */
      query?: string;
      /** Pages a browser step read, shown as sources by the WebSearch card. */
      sources?: Array<{ title: string; url: string }>;
    }
  | { id: string; kind: "diff"; path: string; added: number; removed: number; lines: DiffLine[] }
  | {
      id: string;
      kind: "shell";
      command: string;
      output: string[];
      state: ToolState;
      durationMs?: number;
    }
  | { id: string; kind: "note"; text: string }
  | {
      id: string;
      kind: "artifact";
      /** Key in the in-memory artifact registry, used by the Download button. */
      artifactId: string;
      name: string;
      format: string;
      bytes: number;
    };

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
  /** Who put the item on the list: the user or the assistant. */
  by?: "user" | "ai";
}

export interface FileChange {
  path: string;
  added: number;
  removed: number;
  status: "M" | "A" | "D";
}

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
  /** Total tokens spent in this thread (input + output, all turns). */
  tokens: number;
  /** Tokens in the most recent request, so the context meter is exact. */
  contextTokens?: number;
  contextWindow: number;
  /** Most recent request: prompt tokens and completion tokens from the provider. */
  lastInputTokens?: number;
  lastOutputTokens?: number;
  /** True when the provider sent no usage and the count is an estimate. */
  usageEstimated?: boolean;
  cost: number;
  agent: AgentId;
  provider: ProviderId;
  model: string;
  /**
   * Which surface owns this thread. Chat and browser keep separate
   * histories, so a browser task never overwrites the chat you were writing.
   */
  surface?: Mode;
  /**
   * Absolute folder this thread was started in. Project threads live under
   * their folder in the sidebar; plain chats stay in Chats.
   */
  project?: string;
  /** Kept at the top of the sidebar, above the project groups. */
  pinned?: boolean;
  /** Message snapshots for /undo and /redo. */
  past?: Message[][];
  future?: Message[][];
}

/** Places that can use their own model instead of the default one. */
export type TaskModelId = "chat" | "notch" | "live" | "browser" | "routines" | "subagent";

/** One model choice: a provider and a model id from that provider. */
export interface TaskModelChoice {
  provider: ProviderId;
  model: string;
}

export interface ProviderConfig {
  apiKey: string;
  baseUrl: string;
  enabled: boolean;
  /** Models discovered from the provider at runtime. */
  models: string[];
}

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  description: string;
  kind: "anthropic" | "openai" | "ollama" | "google" | "opencode";
  baseUrl: string;
  needsKey: boolean;
  local: boolean;
  models: string[];
  docs: string;
}

export interface CustomCommand {
  id: string;
  name: string;
  description: string;
  /** Prompt template. `$ARGUMENTS` is replaced with whatever follows the command. */
  template: string;
}

export type SkillCategory =
  | "engineering"
  | "security"
  | "product"
  | "data"
  | "writing"
  | "design";

export interface Skill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  enabled: boolean;
  builtin?: boolean;
  category?: SkillCategory;
  tags?: string[];
  source?: "builtin" | "custom" | "plugin";
  pluginId?: string;
}

export interface PluginSkill {
  name: string;
  description: string;
  instructions: string;
}

export interface Plugin {
  id: string;
  name: string;
  publisher: string;
  description: string;
  category: SkillCategory;
  version: string;
  featured?: boolean;
  skills: PluginSkill[];
}

export type McpTransport = "http" | "stdio";

export interface McpServer {
  id: string;
  name: string;
  transport: McpTransport;
  url?: string;
  command?: string;
  /** Extra HTTP headers, such as an authorization token a hosted server needs. */
  headers?: Record<string, string>;
  /** Environment for a local server, such as an API key its command reads. */
  env?: Record<string, string>;
  enabled: boolean;
  status: "untested" | "connected" | "error";
  detail?: string;
  checkedAt?: number;
}

export type ChimePreset = "soft" | "bell" | "chime" | "blip" | "drop" | "none";
export interface CompareSide {
  provider: ProviderId;
  model: string;
}
export type ChimeKind = "done" | "error" | "ask";

/**
 * A project is a folder you build in. Threads can belong to it, and opening
 * the project makes that folder the active workspace.
 */
export interface Project {
  id: string;
  name: string;
  /** Absolute folder on the desktop build; the folder name in a browser tab. */
  root: string;
  created: number;
}

/** One offline voice command for Lantas Live. No model tokens are used. */
export interface LiveCommand {
  id: string;
  /** What the user says, e.g. "open app" or "start focus". */
  phrase: string;
  /** What Lantas Live does. */
  action: "open_app" | "open_url" | "shortcut";
  /** App name, URL, or shortcut name. */
  target: string;
}

/** Lantas Live helper: wake word, local voice and instant commands. */
export interface LiveSettings {
  wakeWord: string;
  /** "custom" speaks through the OpenAI-compatible voice picked in Voice settings. */
  voiceEngine: "kokoro" | "system" | "custom";
  kokoroVoice: string;
  commands: LiveCommand[];
}

export interface Settings {
  theme: ThemeMode;
  /** Accent ink for buttons, focus rings and highlights. */
  accent: AccentId;
  /** Text size in chat threads and the composer. */
  chatSize: ChatSize;
  /** Custom look: corners, button shape, icon weight, wallpaper, colours. */
  ui: UiCustomization;
  /** Installed or created theme (colours for dark and light plus style). */
  themePack: ThemePack | null;
  /** Voice conversation: listening language, spoken replies, voice and tuning. */
  voice: VoiceSettings;
  /** A built-in avatar id, or the id of one of `customAvatars`. */
  avatar: string;
  /** Mascots designed in the avatar playground, newest at the end. */
  customAvatars: CustomAvatar[];
  /** Per-mascot colour overrides, keyed by avatar id. */
  avatarColors: Record<string, AvatarColors>;
  sendOnEnter: boolean;
  reduceMotion: boolean;
  defaultAgent: AgentId;
  defaultProvider: ProviderId;
  defaultModel: string;
  /** Optional per-task model overrides; a missing task uses the default pair. */
  taskModels: Partial<Record<TaskModelId, TaskModelChoice>>;
  permissionMode: "auto" | "ask";
  /** The user allowed Lantas to read and edit the folder it was given. */
  fileAccess: boolean;
  /** The user allowed commands to run in that folder. */
  terminalAccess: boolean;
  /** Set after the one-time default that turned terminal access on. */
  terminalOn?: boolean;
  screenAccess: boolean;
  computerControl: boolean;
  /**
   * How computer use shows its pointer. "ai" keeps the real cursor still and
   * draws the gradient Lantas pointer (OpenClicky style); "system" moves the
   * real pointer so the user can follow it. Both can draw a loop on screen.
   */
  controlPointer: "ai" | "system";
  /** Heartbeat screen pulse and gradient cursor when Lantas wakes. */
  activationFx: boolean;
  /** The consent sheet has been shown, so it is not shown on every launch. */
  permissionsReviewed: boolean;
  /** The first-run welcome and permission test pages are finished. */
  onboardingDone: boolean;
  telemetry: boolean;
  notifications: boolean;
  /** A cue when a reply finishes; the presets below choose which one. */
  sound: boolean;
  chimeDone: ChimePreset;
  chimeError: ChimePreset;
  chimeAsk: ChimePreset;
  /** "provider/model" keys pinned to the top of every model list. */
  favoriteModels: string[];
  /** Actions the user chose to stop asking about, from the approval sheet. */
  allowedRules: PermissionRule[];
  providers: Record<ProviderId, ProviderConfig>;
  editor: EditorSettings;
  notch: NotchSettings;
  live: LiveSettings;
}

export interface AppState {
  sessions: Session[];
  /** Folder-backed projects, including ones with no thread yet. */
  projects: Project[];
  activeId: string | null;
  view: ViewId;
  mode: Mode;
  browserUrl: string;
  workspace: WorkspaceFile[];
  workspaceName: string;
  /** Absolute folder path on the desktop build, so the IDE can write files back. */
  workspaceRoot: string;
  settings: Settings;
  skills: Skill[];
  mcpServers: McpServer[];
  commands: CustomCommand[];
  sidebarOpen: boolean;
  panelOpen: boolean;
}

export interface AgentMeta {
  id: AgentId;
  name: string;
  description: string;
  readOnly: boolean;
}
