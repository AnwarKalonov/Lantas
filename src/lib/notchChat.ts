import { artifactBytes } from "./artifacts";
import { runToolLoop } from "./agentRuntime";
import { DEMO, runDemoNotchTurn } from "./demo";
import { instantAnswer } from "./instant";
import { effectiveMcpServers } from "./mcp";
import { inTauri } from "./native";
import { defaultRules } from "./permissions";
import { canSeeImages, getProvider, isConfigured, streamChat } from "./providers";
import type { ChatImage, ChatTurn } from "./providers";
import { resolveTaskModel } from "./taskModels";
import { TOOL_MANUAL, type ToolCall, type ToolContext, type ToolOutcome } from "./tools";
import type { Settings, Showcase, WorkspaceFile } from "./types";
import { uid } from "./util";

/**
 * Chat typed in the notch.
 *
 * The notch is a separate Swift app, so it writes the message to
 * `~/.lantas/notch/chat.request` and reads the thread back from
 * `~/.lantas/notch/chat.json`. The main Lantas window runs the turn with the
 * same model, tools and grants as a normal chat, which means the notch works
 * without Lantas Live being open and can do everything the app can do.
 */
export const NOTCH_CHAT_STORE_KEY = "lantas.notch.bridge.chat.v1";

export interface NotchChatStep {
  id: string;
  label: string;
  state: "run" | "done" | "error";
  /** Short action phrase shown in the notch: "Opening", "Searching in". */
  verb?: string;
  /** What the step acts on: "Finder", "report.pdf". */
  target?: string;
  /** App id used to draw the real app icon: finder, terminal, github… */
  app?: string;
  /** SF Symbol fallback. */
  symbol?: string;
}

export interface NotchChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  steps?: NotchChatStep[];
  showcase?: Showcase | null;
}

export interface NotchChatSnapshot {
  messages: NotchChatMessage[];
  streaming: boolean;
  /** True while Lantas voice (Gemini Live) is listening from the notch microphone. */
  voice?: boolean;
  error: string;
  model: string;
  provider: string;
  updatedAt: number;
  /** Fresh "Done" line shown in the collapsed notch (`at` is epoch ms). */
  done?: { text: string; at: number } | null;
  /** The latest thing to show in the notch: files, an image or a chart. */
  showcase?: Showcase | null;
}

/**
 * Prefers the real file path for an image showcase over a base64 data URL, so
 * `chat.json` stays small and the notch helper can load it straight from disk.
 */
export function showcaseForNotch(showcase: Showcase | null | undefined): Showcase | null {
  if (!showcase || typeof showcase !== "object") return null;
  if (showcase.kind === "image" && typeof showcase.src === "string" && /^data:/i.test(showcase.src)) {
    const file = showcase.files?.[0]?.path;
    if (file) return { ...showcase, src: file };
  }
  return showcase;
}

/** The single entry a main-chat turn keeps in the notch: progress only. */
export const NOTCH_PROGRESS_ID = "lantas-progress";

/**
 * Builds the progress-only snapshot for a turn typed in the main chat. What the
 * user wrote and what Lantas answers stay in the main chat; the notch sees only
 * the steps, the done line and any showcase card.
 */
export function progressNotchSnapshot(input: {
  steps: NotchChatStep[];
  streaming: boolean;
  model?: string;
  provider?: string;
  showcase?: Showcase | null;
  done?: string | null;
  error?: string;
}): NotchChatSnapshot {
  const showcase = showcaseForNotch(input.showcase ?? null);
  const steps = input.steps.slice(-8).map((step) => ({ ...step }));
  return {
    messages: [
      {
        id: NOTCH_PROGRESS_ID,
        role: "assistant",
        text: "",
        ...(steps.length ? { steps } : {}),
        ...(showcase ? { showcase } : {}),
      },
    ],
    streaming: input.streaming,
    voice: false,
    error: input.error ?? "",
    model: input.model ?? "",
    provider: input.provider ?? "",
    updatedAt: Date.now(),
    done: input.done ? { text: input.done, at: Date.now() } : null,
    showcase: showcase ?? null,
  };
}

const COMPACT_TOOL_GUIDE = TOOL_MANUAL.split("\n")
  .filter(
    (line) =>
      /^- (read|list|glob|grep|write|edit|terminal|cli|show|computer|screen|deliver|model3d|pdf|app_bridge|sandbox|browser|github|routine|skill|settings|mcp|todo|digup|integrations) /.test(
        line,
      ) ||
      /^- (For a 3D model|You can create ANY file) /.test(line),
  )
  .join("\n");

const NOTCH_SYSTEM = [
  "You are Lantas, a calm, sharp assistant living in the macOS notch.",
  "The user opened you from the notch at the top of the screen, over whatever they were doing.",
  "Be direct and concise. Prefer a short answer over a long one; expand only when asked.",
  "You can act on this Mac by calling tools: open apps, look at and control the screen and apps, open and search files, write and edit documents, make and edit PDFs, make slide decks and spreadsheets, download files, use the browser, work in GitHub repositories and run commands.",
  "When the user asks you to do something, do it with tools instead of describing it or asking them to do it.",
  "File chores on this Mac (duplicate, copy, move, rename, make a folder, delete, open a file) are terminal commands with approval, such as terminal {\"command\":\"cp ~/Desktop/a.txt ~/Desktop/a-copy.txt\"}. Never click through Finder or use computer control for them.",
  "To find files by their contents or by meaning, use digup {\"action\":\"search\",\"query\":\"…\"} first; it searches the whole Mac faster and smarter than Spotlight.",
  "Websites and web apps belong to the browser tool only: to open a site, search, or play a video (for example YouTube), use browser {\"action\":\"navigate\",\"url\":\"https://…\"} then click, type or press on the page controls. Never use computer or screen for a website; Lantas Browser and computer control are separate, and nothing asked in the browser is carried into computer use. Use the computer tool only for real desktop apps and on-screen UI steps that need the real pointer, and a desktop browser only when the user asks for Chrome or Safari by name.",
  "You can change anything inside the Lantas app itself, not only this Mac: delete, rename, open or start chats; manage projects; change settings and permissions; add, remove or toggle MCP servers. Use the settings tool for all of these. To add an MCP server use settings {\"action\":\"add_mcp\",\"name\":\"…\",\"url\":\"https://…\"} (remote) or {\"action\":\"add_mcp\",\"name\":\"…\",\"command\":\"…\"} (local).",
  "Do all of what the user asked and nothing more. Finish the task, not the first step.",
  "When you need a tool, send one complete <tool_call> block with JSON arguments and no prose around it.",
  'Example: <tool_call>{"name":"screen","arguments":{"action":"open","app":"TextEdit"}}</tool_call> Another: <tool_call>{"name":"app_bridge","arguments":{"action":"see","app":"TextEdit"}}</tool_call>',
  "Never print raw JSON as the answer. When the work is done, answer in one or two short sentences.",
].join(" ");

export function newNotchId(prefix: string): string {
  try {
    return `${prefix}-${crypto.randomUUID()}`;
  } catch {
    return uid(prefix);
  }
}

export function emptyNotchSnapshot(): NotchChatSnapshot {
  return { messages: [], streaming: false, error: "", model: "", provider: "", updatedAt: 0 };
}

export function readLocalNotchChat(): NotchChatSnapshot {
  try {
    const raw = localStorage.getItem(NOTCH_CHAT_STORE_KEY);
    if (!raw) return emptyNotchSnapshot();
    const parsed = JSON.parse(raw) as Partial<NotchChatSnapshot>;
    const messages = Array.isArray(parsed.messages)
      ? parsed.messages
          .filter((message): message is NotchChatMessage =>
            Boolean(message && typeof message.text === "string" && typeof message.id === "string"),
          )
          .map((message): NotchChatMessage => ({
            ...message,
            role: message.role === "user" ? ("user" as const) : ("assistant" as const),
            steps: Array.isArray(message.steps)
              ? message.steps
                  .filter((step) => step && typeof step.id === "string")
                  .map((step): NotchChatStep => ({
                    id: String(step.id),
                    label: String(step.label ?? ""),
                    state:
                      step.state === "run" || step.state === "error"
                        ? step.state
                        : ("done" as const),
                    ...(typeof step.verb === "string" ? { verb: step.verb } : {}),
                    ...(typeof step.target === "string" ? { target: step.target } : {}),
                    ...(typeof step.app === "string" ? { app: step.app } : {}),
                    ...(typeof step.symbol === "string" ? { symbol: step.symbol } : {}),
                  }))
              : undefined,
          }))
          .slice(-40)
      : [];
    return {
      messages,
      streaming: false,
      error: "",
      model: typeof parsed.model === "string" ? parsed.model : "",
      provider: typeof parsed.provider === "string" ? parsed.provider : "",
      updatedAt: Date.now(),
    };
  } catch {
    return emptyNotchSnapshot();
  }
}

export function writeLocalNotchChat(snapshot: NotchChatSnapshot): void {
  try {
    localStorage.setItem(NOTCH_CHAT_STORE_KEY, JSON.stringify(snapshot));
  } catch {
    /* a full store must never break the turn */
  }
}

/** Sends the snapshot to the notch helper through `~/.lantas/notch/chat.json`. */
export async function pushNotchChat(snapshot: NotchChatSnapshot): Promise<void> {
  writeLocalNotchChat(snapshot);
  if (!inTauri()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("notch_write_chat", { state: snapshot });
  } catch {
    /* the app still has the local copy */
  }
}

export async function readDiskNotchChat(): Promise<NotchChatSnapshot | null> {
  if (!inTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const state = await invoke<Partial<NotchChatSnapshot> | null>("notch_read_chat");
    if (!state || !Array.isArray(state.messages)) return null;
    return {
      messages: state.messages,
      streaming: false,
      error: "",
      model: typeof state.model === "string" ? state.model : "",
      provider: typeof state.provider === "string" ? state.provider : "",
      updatedAt: typeof state.updatedAt === "number" ? state.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export async function takeNotchChatRequest(): Promise<string | null> {
  if (!inTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const request = await invoke<{ text?: string } | null>("notch_take_chat_request");
    const text = typeof request?.text === "string" ? request.text.trim() : "";
    return text || null;
  } catch {
    return null;
  }
}

export async function takeNotchChatCancel(): Promise<boolean> {
  if (!inTauri()) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("notch_take_chat_cancel");
  } catch {
    return false;
  }
}

/** `~/x` and relative paths become absolute paths under the home folder. */
async function homePath(path: string): Promise<string> {
  const { homeDir } = await import("@tauri-apps/api/path");
  const home = (await homeDir()).replace(/\/$/, "");
  if (path.startsWith("~/")) return `${home}/${path.slice(2)}`;
  if (path.startsWith("/")) return path;
  return `${home}/${path.replace(/^\.\//, "")}`;
}

function notchTools(toolFiles: WorkspaceFile[]): ToolContext {
  const readAbsoluteFile = async (path: string): Promise<string | null> => {
    try {
      const fs = await import("@tauri-apps/plugin-fs");
      return await fs.readTextFile(await homePath(path));
    } catch {
      return null;
    }
  };
  const readBytes = async (path: string): Promise<Uint8Array | null> => {
    try {
      const fs = await import("@tauri-apps/plugin-fs");
      const bytes = await fs.readFile(await homePath(path));
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    } catch {
      return null;
    }
  };
  const writeBytes = async (path: string, bytes: Uint8Array): Promise<boolean> => {
    try {
      const fs = await import("@tauri-apps/plugin-fs");
      const full = await homePath(path);
      const parent = full.slice(0, full.lastIndexOf("/"));
      if (parent) await fs.mkdir(parent, { recursive: true }).catch(() => undefined);
      await fs.writeFile(full, bytes);
      return true;
    } catch {
      return false;
    }
  };
  const writeAbsoluteFile = async (path: string, text: string): Promise<boolean> => {
    try {
      const fs = await import("@tauri-apps/plugin-fs");
      const full = await homePath(path);
      const parent = full.slice(0, full.lastIndexOf("/"));
      if (parent) await fs.mkdir(parent, { recursive: true }).catch(() => undefined);
      await fs.writeTextFile(full, text);
      return true;
    } catch {
      return false;
    }
  };
  return {
    files: toolFiles,
    root: "~",
    agent: "build",
    skills: [],
    readFile: readAbsoluteFile,
    saveFile: async (path, text) => {
      const written = await writeAbsoluteFile(path, text);
      if (!written) return false;
      const index = toolFiles.findIndex((file) => file.path === path);
      const entry: WorkspaceFile = {
        id: index >= 0 ? toolFiles[index].id : path,
        name: path.split("/").pop() ?? path,
        path,
        size: text.length,
        text,
        added: Date.now(),
      };
      if (index >= 0) toolFiles[index] = entry;
      else toolFiles.push(entry);
      return true;
    },
    readAbsoluteFile,
    readAbsoluteImage: async (path): Promise<ChatImage | null> => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        const full = await homePath(path);
        const bytes = await fs.readFile(full);
        const lower = full.toLowerCase();
        const mime = lower.endsWith(".png")
          ? "image/png"
          : lower.endsWith(".webp")
            ? "image/webp"
            : lower.endsWith(".gif")
              ? "image/gif"
              : "image/jpeg";
        let binary = "";
        for (let index = 0; index < bytes.length; index += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
        }
        return { mime, data: btoa(binary) };
      } catch {
        return null;
      }
    },
    writeAbsoluteFile,
    deleteAbsoluteFile: async (path) => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        await fs.remove(await homePath(path));
        return true;
      } catch {
        return false;
      }
    },
    listAbsoluteDir: async (path) => {
      try {
        const fs = await import("@tauri-apps/plugin-fs");
        const entries = await fs.readDir(await homePath(path));
        return entries.map((entry) => ({ name: entry.name, dir: Boolean(entry.isDirectory) }));
      } catch {
        return null;
      }
    },
    readBytes,
    writeBytes,
    askUser: async () => {
      throw new Error("This chat has no question form. Ask the user directly in your answer.");
    },
  };
}

/** A tool context for the notch with every power a normal Chat turn has. */
export function buildNotchToolContext(
  settings: Settings,
  model: string,
  question: string,
  toolFiles: WorkspaceFile[],
  extras?: {
    appControl?: ToolContext["appControl"];
    updateSettings?: (patch: Record<string, unknown>) => void;
    openSettings?: (tab: string) => void;
    mcpServers?: ToolContext["mcpServers"];
    skills?: ToolContext["skills"];
    readWorkspaceFile?: ToolContext["readAbsoluteFile"];
  },
): ToolContext {
  const ctx = notchTools(toolFiles);
  const choice = resolveTaskModel(settings, "notch");
  ctx.task = question;
  ctx.vision = canSeeImages(choice.provider, model);
  ctx.root = "~";
  ctx.skills = extras?.skills ?? [];
  ctx.agent = "build";
  ctx.screen = inTauri()
    ? settings.screenAccess
      ? settings.computerControl
        ? "control"
        : "read"
      : "files"
    : undefined;
  ctx.drive = settings.computerControl;
  ctx.grants = {
    files: settings.fileAccess,
    terminal: settings.terminalAccess,
    control: settings.computerControl,
  };
  ctx.settings = {
    theme: settings.theme,
    reduceMotion: settings.reduceMotion,
    notifications: settings.notifications,
    sendOnEnter: settings.sendOnEnter,
    defaultAgent: settings.defaultAgent,
    provider: choice.provider,
    model,
  };
  // Notch chat gets the same app powers as the main chat: manage chats,
  // projects, permissions and MCP servers, and change settings.
  ctx.appControl = extras?.appControl;
  ctx.updateSettings = extras?.updateSettings;
  ctx.openSettings = extras?.openSettings;
  ctx.mcpServers = extras?.mcpServers ?? effectiveMcpServers([], toolFiles);
  return ctx;
}

export interface NotchTurnHooks {
  onText: (delta: string) => void;
  onToolStart: (id: string, label: string, call?: ToolCall) => void;
  onToolDone: (id: string, outcome: ToolOutcome, state: "done" | "error") => void;
  onNote: (text: string) => void;
  onSavedToDownloads?: (label: string) => void;
}

/**
 * Saves a delivered file to ~/Downloads too, so the file is on the Mac and not
 * only inside the chat. Shared by the notch bridge and the side chat window.
 */
export async function saveNotchArtifactToDownloads(
  info: NonNullable<ToolOutcome["artifact"]>,
): Promise<boolean> {
  try {
    const bytes = await artifactBytes(info.id);
    if (!bytes) return false;
    const { homeDir, join } = await import("@tauri-apps/api/path");
    const fs = await import("@tauri-apps/plugin-fs");
    const dir = await join(await homeDir(), "Downloads");
    await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
    await fs.writeFile(await join(dir, info.name), bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs one notch turn. It resolves the notch task model, enforces the same
 * grants as the app, streams the answer and reports each tool step.
 */
export interface NotchTurnOptions {
  appControl?: ToolContext["appControl"];
  updateSettings?: (patch: Record<string, unknown>) => void;
  openSettings?: (tab: string) => void;
  mcpServers?: ToolContext["mcpServers"];
  skills?: ToolContext["skills"];
  /** Asks the user before a connected-app action runs (the Composio bubble). */
  approve?: (call: ToolCall) => Promise<boolean>;
}

export async function runNotchTurn(
  settings: Settings,
  history: NotchChatMessage[],
  question: string,
  signal: AbortSignal,
  hooks: NotchTurnHooks,
  extraContext = "",
  options: NotchTurnOptions = {},
): Promise<{ reply: string; error: string }> {
  const instant = instantAnswer(question);
  if (instant) {
    hooks.onText(instant);
    return { reply: instant, error: "" };
  }
  // Lantas Demo: scripted replies, no model and no network.
  if (DEMO) return runDemoNotchTurn(question, signal, hooks);
  const choice = resolveTaskModel(settings, "notch");
  const provider = choice.provider ?? settings.defaultProvider;
  const meta = getProvider(provider);
  const config = settings.providers[provider];
  const model = choice.model || settings.defaultModel || meta.models[0] || "";
  if (!config || !isConfigured(provider, config)) {
    const error = `No model is connected for the notch. Add a key for ${meta.name} in Lantas, or pick a connected model in Settings.`;
    return { reply: "", error };
  }
  const turns: ChatTurn[] = history
    .filter((message) => message.text.trim().length > 0)
    .map((message) => ({ role: message.role, content: message.text }));
  if (!inTauri()) {
    let reply = "";
    await streamChat({
      provider,
      config,
      model,
      system: extraContext ? `${NOTCH_SYSTEM}\n\n${extraContext}` : NOTCH_SYSTEM,
      messages: [...turns, { role: "user", content: question }],
      signal,
      onDelta: (delta) => {
        reply += delta;
        hooks.onText(delta);
      },
    });
    return { reply, error: "" };
  }
  const toolFiles: WorkspaceFile[] = [];
  const rules = [
    ...defaultRules(settings.permissionMode, true),
    // Saved "Always allow" rules from Settings apply here too, so a command
    // the user chose to always allow does not ask again (terminal still asks
    // for every other command).
    ...(settings.allowedRules ?? []),
    { tool: "ask_user", pattern: "*", effect: "allow" as const },
    // Computer control is the grant for acting on the Mac. Once it is on, the
    // notch does not ask again for every click.
    ...(settings.computerControl
      ? [
          { tool: "screen", pattern: "*", effect: "allow" as const },
          { tool: "computer", pattern: "*", effect: "allow" as const },
          { tool: "app_bridge", pattern: "*", effect: "allow" as const },
          { tool: "browser", pattern: "*", effect: "allow" as const },
          { tool: "sandbox", pattern: "*", effect: "allow" as const },
        ]
      : []),
    // MCP servers are added by the user, so their tools may be used here.
    { tool: "mcp", pattern: "*", effect: "allow" as const },
  ];
  const access = [
    `File access: ${settings.fileAccess ? "on" : "off"}.`,
    `Computer control: ${settings.computerControl ? "on" : "off"}.`,
    `Screen access: ${settings.screenAccess ? "on" : "off"}.`,
    `Terminal: ${settings.terminalAccess ? "on" : "off"}.`,
  ].join(" ");
  const system = [
    NOTCH_SYSTEM,
    "",
    "Notch shortcuts:",
    '- Open an app or a file: screen {"action":"open","app":"TextEdit"} or screen {"action":"open","path":"~/Desktop/report.pdf"}.',
    '- Look at the screen: screen {"action":"snapshot"}. Look at an app: app_bridge {"action":"see","app":"TextEdit"}.',
    '- Manage Lantas itself: settings {"action":"delete_chat","name":"…"}, rename_chat, open_chat, new_chat, delete_all_chats, list_chats, delete_project, new_project, permission, add_mcp, remove_mcp, toggle_mcp, theme, flag. To connect an MCP server the user asks for, use mcp {"action":"search","query":"…"} then mcp {"action":"connect","name":"…"}. To install a skill, use skill {"action":"search","query":"…"} then skill {"action":"install","query":"…"}; load one with skill {"name":"…"}.',
    '- Find files on the Mac directly (never by clicking around Finder): digup {"action":"search","query":"the lease clause about pets"} searches by meaning and returns a files card; computer {"action":"files","query":"taxes"} searches file names and words inside text files when DigUp is not set up. List installed apps: computer {"action":"apps"}. Open a found file or folder with computer {"action":"open_file","path":"…"}.',
    '- Play music: music {"action":"play","query":"song and artist"} searches YouTube Music and starts the top song at once; music pause, resume, next, previous and now control it. Use music for any song request, never browser clicks.',
    '- Quick system actions: computer {"action":"volume_up"|"volume_down"|"mute"|"unmute"|"volume","level":40}; computer {"action":"media","command":"playpause|next|previous"}; computer {"action":"screenshot","save":true} saves a screenshot to ~/Desktop and shows a card.',
    '- Terminal: terminal {"command":"…"} runs any shell command, foreground or background, for finding, moving, copying, duplicating, renaming, deleting, installing and opening things; long jobs return an id you check with {"action":"status","id":"bg-…"}. Duplicate a file with terminal cp, never with computer control or Finder clicks.',
    '- Connected apps such as Gmail: integrations {"action":"run","toolkit":"gmail","slug":"GMAIL_SEND_EMAIL","arguments":{"recipient_email":"…","subject":"…","body":"…"}}. When the connection list shows Gmail connected, call the tool instead of saying it is not connected; the Gmail confirmation card lets the user press Send.',
    '- Fast web reading uses Obscura: browser {"action":"read","url":"https://…"} or browser {"action":"research","query":"…"}. When you find or recommend a website, show it with show {"kind":"site","url":"https://…","title":"…","summary":"…"} so the user can open it in Lantas Browser or the default browser. For places, trips and guides, use show {"kind":"map","title":"…","places":[{"name":"…","address":"…","note":"why"}]}.',
    '- See what the pointer is on: computer {"action":"pointed"} shows the app, window and control under the cursor plus a picture. Use it when the user asks what they are pointing at or says “see this”.',
    '- Download a GitHub file: github {"action":"download","repo":"owner/name","path":"path/in/repo"} or pass a blob link as "url". It saves to ~/Downloads (or "to") and shows a file card.',
    '- Show the user a card: show {"kind":"files","paths":["~/Downloads/a.pdf"]}, show {"kind":"image","path":"~/Downloads/shot.png"}, show {"kind":"chart","title":"Sales","data":[{"label":"Mon","value":3}]}, show {"kind":"site","url":"https://…","title":"…"} (website bubble with Open in Lantas Browser / default browser buttons) or show {"kind":"map","title":"…","places":[{"name":"…","address":"…"}]}. File search results already show a card.',
    '- Control the Mac with the real mouse and keyboard only for on-screen UI that has no command: computer {"steps":[{"action":"open","text":"Calculator"},{"action":"wait","ms":400},{"action":"type","text":"23*45"},{"action":"press","text":"enter"}]}. Look with computer {"action":"screenshot"} or read the front app and its controls with computer {"action":"context"}; click, type, hotkey and scroll with the same tool. File operations are terminal commands (with your OK) and websites open in the Lantas browser with the browser tool; use a desktop browser only when the user names Chrome or Safari. A request with more than one step is not finished after opening the app: take the next step and keep going until the task is done.',
    '- Open apps and files with ~/... paths. Use absolute paths (like "~/Desktop/notes.txt") for files outside a project.',
    '- Make a document, PDF, spreadsheet or slide deck: deliver {"name":"dogs","format":"pptx","content":"# Title\\n- point\\n\\n# Next slide\\n- point"}. A slideshow is pptx.',
    '- Edit a PDF: pdf {"action":"info","path":"~/Desktop/a.pdf"} then pdf {"action":"edit","path":"~/Desktop/a.pdf","out":"~/Desktop/a-new.pdf","ops":[{"op":"rotate","pages":"all","degrees":90}]}.',
    '- Schedule recurring work: routine {"action":"create","name":"Morning brief","prompt":"…","schedule":"0 9 * * *"}.',
    '- GitHub work: github {"action":"clone","repo":"owner/name"} then edit files and github {"action":"push","message":"…"} then github {"action":"pr","title":"…"}.',
    access,
    extraContext,
    "",
    COMPACT_TOOL_GUIDE,
  ].join("\n");

  let extraBudget = 0;
  let reply = "";
  let failure = "";
  try {
    await runToolLoop({
      provider,
      config,
      model,
      system,
      messages: [...turns, { role: "user", content: question }],
      ctx: buildNotchToolContext(settings, model, question, toolFiles, options),
      rules,
      signal,
      maxSteps: 8,
      onLimit: async () => {
        if (extraBudget >= 2) return false;
        extraBudget += 1;
        return true;
      },
      approve: async (call) => {
        if (["read", "list", "glob", "grep", "semantic_search", "skill", "routine", "deliver", "settings", "mcp", "todo", "show"].includes(call.name)) {
          return true;
        }
        if (call.name === "ask_user") return true;
        if (call.name === "integrations") {
          const action = String(call.args.action ?? "").toLowerCase();
          // Sends (Gmail, Slack, …) and runs act outside the Mac, so they ask
          // the user first. Without an approval handler the answer is no; a
          // send never runs unconfirmed.
          if (["run", "send", "send_email", "send_message", "reply"].includes(action)) {
            return options.approve ? options.approve(call) : false;
          }
          return true;
        }
        if (call.name === "github") {
          const action = String(call.args.action ?? "").toLowerCase();
          if (["whoami", "repos", "branches", "tree", "read", "status", "diff", "log", "issues", "issue", "search", "download"].includes(action)) {
            return true;
          }
          return settings.fileAccess && settings.terminalAccess;
        }
        if (["write", "edit", "apply_patch", "pdf", "model3d"].includes(call.name)) return settings.fileAccess;
        // Terminal commands always go through the approval card (Run command /
        // Deny) in the notch too; only a saved "Always allow" rule in Settings
        // skips it, and that rule is handled before this handler is called.
        if (call.name === "terminal" || call.name === "cli") {
          if (!settings.terminalAccess) return false;
          return options.approve ? options.approve(call) : false;
        }
        if (call.name === "digup") {
          const action = String(call.args.action ?? "search").toLowerCase();
          // Search and status only read the local index. Indexing folders and
          // installing the helper change the Mac and need terminal access.
          return ["search", "status"].includes(action) || settings.terminalAccess;
        }
        if (["screen", "app_bridge", "browser", "sandbox", "computer"].includes(call.name)) {
          const action = String(call.args.action ?? "").toLowerCase();
          if (call.name === "browser" && ["snapshot", "extract", "find", "screenshot", "wait", "tabs"].includes(action)) {
            return true;
          }
          if (call.name === "computer" && ["screenshot", "look", "see", "snapshot", "context", "desktop_context", "tree", "pointed", "pointer"].includes(action)) {
            return settings.screenAccess;
          }
          if (call.name === "computer" && ["files", "find", "find_files", "search_files", "apps", "list_apps", "installed_apps"].includes(action)) {
            return true;
          }
          return settings.computerControl;
        }
        return false;
      },
      onText: (delta) => {
        reply += delta;
        hooks.onText(delta);
      },
      onToolStart: (id, call, label) => hooks.onToolStart(id, label, call),
      onToolDone: (id, outcome, state) => {
        hooks.onToolDone(id, outcome, state);
        const info = outcome.artifact;
        if (outcome.ok && info) {
          void saveNotchArtifactToDownloads(info).then((saved) => {
            if (saved) hooks.onSavedToDownloads?.(`Saved ${info.name} to Downloads`);
          });
        }
      },
      onNote: (note) => {
        if (/^Request failed\.|Stopped before anything streamed/i.test(note.trim())) failure = note.trim();
        hooks.onNote(note);
      },
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") {
      return { reply, error: "" };
    }
    const detail = error instanceof Error ? error.message : String(error);
    failure = reply ? "" : `I couldn't reach ${meta.name}. ${detail}`;
  }
  return { reply, error: failure };
}
