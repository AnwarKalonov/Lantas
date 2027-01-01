import { artifactFromBytes, buildArtifact, stashArtifact } from "./artifacts";
import {
  appBridgeTools,
  confirmFileMove,
  dryRunEnabled,
  ghostTakeoverActive,
  noteWorkflowStep,
  pickScreenRegion,
  pressAppControl,
  recordTimeTravel,
  runAppleScript,
  runShortcut,
} from "./safety";
import { compileScadToStl, ScadCompileError } from "./openScad";
import { imageTo3d } from "./trellis";
import { describePdfInfo, editPdf, pdfInfo, pdfReadText } from "./pdfEdit";
import {
  listPreviewExtensions,
  setPreviewExtensionEnabled,
} from "./previewExtensions";
import type {
  AgentId,
  DiffLine,
  McpServer,
  ProviderId,
  Showcase,
  Skill,
  ThemePack,
  Todo,
  UiCustomization,
  WorkspaceFile,
} from "./types";
import {
  THEME_EXTENSION,
  cleanColor,
  emptyThemePack,
  parseThemeText,
  parseThemeValue,
  sanitizeThemePack,
  sanitizeUi,
  themeFileName,
  themeFileText,
  themeFromInput,
} from "./themes";
import { callLocalTools, callMcpTool, listMcpTools } from "./mcp";
import {
  commitFile,
  createBranch,
  createPullRequest,
  createRepo,
  getFile,
  getIssue,
  getRepo,
  getTree,
  gh,
  listBranches,
  listIssues,
  listRepos,
  searchCode,
  whoami,
} from "./github";
import {
  createRoutine,
  CRON_PRESETS,
  cronText,
  cronValid,
  deleteRoutine,
  loadRoutines,
  toggleRoutine,
  updateRoutine,
} from "./routines";
import { languageFor } from "./workspace";
import { semanticSearch } from "./semantic";
import {
  applyUpdateDiff,
  createContentFromDiff,
  detectTruncatedRewrite,
  parseApplyPatchArgs,
  truncatedRewriteMessage,
} from "./applyPatch";
import {
  cloneRepoToProject,
  ensureLinkedRemote,
  getLinkedRepo,
  linkFolderToRepo,
  publishLinkedRepo,
  pullLinkedRepo,
} from "./githubFlow";
import { runSandboxAction } from "./sandbox";
import {
  elLastError,
  inTauri,
  notchMedia,
  notchNowPlaying,
  notchSetVolume,
  notchVolume,
} from "./native";
import {
  getMusicProvider,
  parseMusicProvider,
  playSong,
  providerLabel,
  setMusicProvider,
} from "./music";
import {
  gitBranches,
  gitCheckout,
  gitCommit,
  gitDiff,
  gitInit,
  gitPull,
  gitPush,
  gitSetRemote,
  gitStage,
  gitStatus,
} from "./git";
import {
  BROWSER_GUIDE,
  agentClick,
  agentClickAt,
  agentClickRef,
  agentEnter,
  agentCheck,
  agentEvaluate,
  agentExecute,
  agentScreenshot,
  agentCloseTab,
  agentHistory,
  agentHover,
  agentNavigate,
  agentNewTab,
  agentPage,
  agentSwitchTab,
  agentTabs,
  agentPress,
  agentReload,
  agentScroll,
  agentScrollTo,
  agentSelect,
  agentSnapshot,
  agentTypeResult,
  agentWaitForText,
  describeSnapshot,
  parseBrowserAddress,
  resetDomObservation,
  waitForDomChange,
  waitForNavigation,
} from "./browserAgent";
import { engineHealth, engineTask } from "./browserSidecar";
import { normalizeScreenAction, runScreenAction, screenInfo, screenPointer } from "./screenControl";
import { normalizeSteps, runDesktopSteps } from "./desktop";
import type { ChatImage } from "./providers";
import { openInChrome } from "./chrome";
import { aiDriving, getElContext } from "./el";
import { runTerminalCommand } from "./terminal";
import {
  gmailQuery,
  activeToolkits,
  connectToolkit,
  executeTool,
  fetchInbox,
  keyPresent,
  listToolkitTools,
  resolveIntegrationSlug,
  searchEmails,
} from "./composio";
import { obscuraFetch, obscuraResearch } from "./obscura";
import { DIGUP_INDEX_DIR, digupIndex, digupSearch, digupStatus, installDigup, type DigupHit } from "./digup";
import { appNameFor } from "./notchApproval";

/**
 * Lantas' tool registry.
 *
 * Every tool gets a small typed argument object, returns model-facing text
 * plus an optional UI event, and never reaches outside the workspace the user
 * opened. Browser and integration tools use the same contract so one approval
 * path covers all of them.
 */

export interface ToolContext {
  files: WorkspaceFile[];
  root: string;
  agent: AgentId;
  skills: Skill[];
  /** Writes to disk; resolves false when the workspace is read-only. */
  saveFile: (path: string, text: string) => Promise<boolean>;
  /** Reads the file back from disk. Null means verification is unavailable. */
  readFile?: (path: string) => Promise<string | null>;
  /** Reads any file the app can reach, by absolute path. */
  readAbsoluteFile?: (path: string) => Promise<string | null>;
  /** Reads an image by absolute path as pixels, for vision models. */
  readAbsoluteImage?: (path: string) => Promise<ChatImage | null>;
  /** Creates or replaces any file the app can reach, by absolute path. */
  writeAbsoluteFile?: (path: string, text: string) => Promise<boolean>;
  /** Deletes a file in the workspace, for apply_patch delete_file. */
  deleteFile?: (path: string) => Promise<boolean>;
  /** Deletes a file outside the workspace, by absolute path. */
  deleteAbsoluteFile?: (path: string) => Promise<boolean>;
  /** Lists an absolute folder, for the list tool outside the workspace. */
  listAbsoluteDir?: (
    path: string,
  ) => Promise<Array<{ name: string; dir: boolean; size?: number }> | null>;
  /**
   * Binary file access for the `pdf` tool. Paths use the same convention as
   * read/write: a workspace-relative path or an absolute path (including
   * `~/...`). Undefined on surfaces without disk access.
   */
  readBytes?: (path: string) => Promise<Uint8Array | null>;
  /** Writes binary bytes to the workspace or an absolute path. */
  writeBytes?: (path: string, bytes: Uint8Array) => Promise<boolean>;
  /** Opens a cloned project folder as the active workspace mid-turn. */
  openProject?: (root: string, label?: string) => Promise<boolean>;
  /** Opens a local address in Lantas' own browser panel. */
  openPreview?: (url: string) => void;
  /** A live stdout/stderr line from the terminal tool. */
  onShellLine?: (line: string) => void;
  /** Overrides the browser drive switch for one turn (the Chrome panel's Act mode). */
  drive?: boolean;
  /** Whether the active model can take an image; text-only models read the DOM. */
  vision?: boolean;
  /** The user's request for this turn, used to resolve ambiguous browser targets. */
  task?: string;
  /** Servers the user connected, so the mcp tool can read and call their tools. */
  mcpServers?: McpServer[];
  /** The app's own settings, for the settings tool. */
  settings?: {
    theme: string;
    reduceMotion: boolean;
    notifications: boolean;
    sendOnEnter: boolean;
    defaultAgent: AgentId;
    provider: ProviderId;
    model: string;
    accent?: string;
    chatSize?: string;
    ui?: UiCustomization;
    themePack?: ThemePack | null;
  };
  /** Applies a settings change the assistant asked for. */
  updateSettings?: (patch: Record<string, unknown>) => void;
  /**
   * True only in the Lantas chat window, where the assistant may restyle the
   * app and install themes. Other surfaces (notch chat, browser side chat)
   * leave this unset so the look cannot be changed from there.
   */
  uiCustomize?: boolean;
  /** Opens a settings panel by name. */
  openSettings?: (tab: string) => void;
  /** The open thread's checklist, shown in the Context panel. */
  todos?: Todo[];
  /** Replaces the checklist after the todo tool changes it. */
  setTodos?: (todos: Todo[]) => void;
  /** Project and chat management for the settings tool. */
  appControl?: (
    action: string,
    args: Record<string, unknown>,
  ) => Promise<{ ok: boolean; summary: string; content: string }> | { ok: boolean; summary: string; content: string };
  /** What the user explicitly allowed in the permission sheet. */
  grants?: {
    files: boolean;
    terminal: boolean;
    control: boolean;
  };
  /**
   * The floating screen card. `control` lets the model use the pointer and
   * keyboard; `read` only reads the accessibility tree. Undefined means the
   * screen tool is unavailable on this surface.
   */
  screen?: "control" | "read" | "input" | "files";
  /**
   * Pauses the browser turn for a detail only the user knows, such as a login
   * email or a one-time code. Resolves with the answer, or throws AbortError.
   */
  askUser?: (
    question: string,
    kind?: "text" | "email" | "password" | "credentials",
    extra?: {
      fields?: import("./userAsk").UserAskField[];
      options?: string[];
      multiple?: boolean;
    },
  ) => Promise<string>;
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

/**
 * Screen actions that read or change a file's contents, so they need the File
 * grant. Listing a folder, searching Finder and opening a folder or app are
 * local, read-only actions and stay available with File access off: a request
 * like “open my invoices folder” must not fail on a permission switch.
 */
const SCREEN_FILE_ACTIONS = new Set([
  "create",
  "new_file",
  "write_file",
  "rename",
  "copy",
  "move",
  "duplicate",
  "mkdir",
  "folder",
  "delete",
  "trash",
  "read",
  "read_file",
  "cat",
]);

/** Actions that read a file only when they carry a path. */
const SCREEN_PATH_FILE_ACTIONS = new Set(["read", "read_file", "cat", "look", "view", "peek"]);


export interface ToolOutcome {
  ok: boolean;
  /** One line for the transcript. */
  summary: string;
  /** Everything the model needs to continue. */
  content: string;
  diff?: { path: string; added: number; removed: number; lines: DiffLine[] };
  /** New file text after a successful write/edit, for the live workspace. */
  changed?: { path: string; text: string };
  /** Every file this call changed, for multi-file patches. */
  paths?: string[];
  /** New project root from settings new_project, so the turn can switch to it. */
  projectRoot?: string;
  /** A command the assistant ran, with the output the user should see. */
  shell?: { command: string; output: string[]; state: "done" | "error" };
  /** A finished file the transcript offers as a download. */
  artifact?: { id: string; name: string; format: string; bytes: number };
  /** Files, an image or a chart the user sees in chat and in the notch. */
  showcase?: Showcase;
  /**
   * Pixels the model should see with this result, such as a page screenshot.
   * The loop attaches them to the tool-result turn; only the newest frames are
   * kept so a long browser task does not spend its context on old images.
   */
  images?: ChatImage[];
  /** Resource the permission engine should check. */
  resource: string;
}

export const TOOL_NAMES = [
  "read",
  "glob",
  "grep",
  "semantic_search",
  "write",
  "edit",
  "apply_patch",
  "list",
  "skill",
  "settings",
  "terminal",
  "digup",
  "git",
  "preview",
  "browser",
  "ask_user",
  "integrations",
  "deliver",
  "show",
  "model3d",
  "pdf",
  "cli",
  "screen",
  "desktop",
  "computer",
  "mcp",
  "github",
  "routine",
  "subagent",
  "app_bridge",
  "sandbox",
  "todo",
  "music",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

/** Shown in the transcript while a tool runs. */
export const TOOL_LABELS: Record<string, string> = {
  read: "Read file",
  glob: "Find files",
  grep: "Search code",
  semantic_search: "Find by meaning",
  write: "Write file",
  edit: "Edit file",
  apply_patch: "Patch file",
  list: "List folder",
  skill: "Load skill",
  settings: "Settings",
  terminal: "Terminal",
  digup: "DigUp",
  git: "Run git",
  preview: "Preview",
  browser: "Browser",
  ask_user: "Ask you",
  integrations: "Connected apps",
  deliver: "Deliver file",
  show: "Show",
  model3d: "3D model",
  pdf: "PDF tools",
  cli: "CLI-Anything",
  screen: "Screen",
  desktop: "Desktop",
  computer: "Computer",
  mcp: "MCP server",
  github: "GitHub",
  routine: "Routine",
  subagent: "Subagent",
  app_bridge: "Mac app bridge",
  sandbox: "Sandbox",
  todo: "To-do list",
  music: "Music",
};

/** Display names for the apps a step can touch, used by the timeline. */
const APP_NAMES: Record<string, string> = {
  gmail: "Gmail",
  googlemail: "Gmail",
  googledrive: "Google Drive",
  gdrive: "Google Drive",
  drive: "Google Drive",
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  github: "GitHub",
  figma: "Figma",
  vercel: "Vercel",
};

function appName(raw: string): string | undefined {
  const flat = raw.toLowerCase().replace(/[^a-z]/g, "");
  for (const [key, name] of Object.entries(APP_NAMES)) {
    if (flat.includes(key)) return name;
  }
  return undefined;
}

/** What a connected-app call did, in the past-tense voice the timeline uses. */
function integrationVerb(slug: string): string {
  const flat = slug.toLowerCase();
  if (/search|find|query|lookup/.test(flat)) return "Searched";
  if (/create|add|insert|post|send|upload|write/.test(flat)) return "Created";
  if (/update|edit|patch|move|rename/.test(flat)) return "Updated";
  if (/delete|remove|archive/.test(flat)) return "Deleted";
  if (/list|fetch|get|read|download|retrieve/.test(flat)) return "Read";
  return "Used";
}

/** A chat-like label for a connected-app step, e.g. “Searched issues · Linear”. */
function integrationStepLabel(args: Record<string, unknown>): string {
  const action = String(args.action ?? "").toLowerCase();
  const toolkit = String(args.toolkit ?? "");
  const slug = String(args.slug ?? "");
  const app = appName(toolkit) ?? appName(slug);
  switch (action) {
    case "apps":
      return "Connected apps";
    case "inbox":
      return app ? `Read inbox · ${app}` : "Read inbox";
    case "search_email": {
      const query = String(args.query ?? "").trim();
      return `Searched email · Gmail${query ? ` — “${query.slice(0, 40)}”` : ""}`;
    }
    case "tools":
      return app ? `Looked up tools · ${app}` : "Looked up tools";
    case "run": {
      const verb = integrationVerb(slug || toolkit);
      const subject = app ? stepSubject(verb, app) : slug.replace(/[_-]+/g, " ").toLowerCase();
      const inner = args.arguments;
      const query =
        inner && typeof inner === "object"
          ? String(
              (inner as Record<string, unknown>).query ??
                (inner as Record<string, unknown>).q ??
                "",
            ).trim()
          : "";
      return [
        subject ? `${verb} ${subject}` : verb,
        query ? `— “${query.slice(0, 40)}”` : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    default:
      return action ? `Used apps · ${action}` : "Connected apps";
  }
}

/** “Searched issues · Linear” reads better than “Searched Linear · Linear”. */
function stepSubject(verb: string, app: string): string {
  const plural: Record<string, string> = {
    Linear: "issues",
    Notion: "pages",
    Slack: "messages",
    "Google Drive": "files",
    Gmail: "email",
    GitHub: "code",
    Figma: "files",
  };
  const singular: Record<string, string> = {
    Linear: "issue",
    Notion: "page",
    Slack: "message",
    "Google Drive": "file",
    Gmail: "email",
    GitHub: "code",
    Figma: "file",
  };
  if (verb === "Searched" && plural[app]) return `${plural[app]} · ${app}`;
  if (verb === "Read" && singular[app]) return `${singular[app]} · ${app}`;
  return app;
}

export function toolLabel(call: ToolCall): string {
  if (call.name === "integrations") return integrationStepLabel(call.args);
  if (call.name === "git") {
    const action = String(call.args.action ?? "status").toLowerCase();
    return `Ran git · ${action}`;
  }
  if (call.name === "preview") {
    const action = String(call.args.action ?? "open").toLowerCase();
    const url = String(call.args.url ?? "");
    return url ? `Opened preview · ${url}` : `Preview · ${action}`;
  }
  if (call.name === "github") {
    const action = String(call.args.action ?? "repos").toLowerCase();
    const repo = String(call.args.repo ?? "").trim();
    return repo ? `GitHub · ${action} ${repo}` : `GitHub · ${action}`;
  }
  if (call.name === "routine") {
    const action = String(call.args.action ?? "list").toLowerCase();
    const name = String(call.args.name ?? call.args.id ?? "").trim();
    return `Routine · ${action}${name ? ` ${name.slice(0, 60)}` : ""}`;
  }
  if (call.name === "subagent") {
    const task = String(call.args.task ?? call.args.prompt ?? "").replace(/\s+/g, " ").trim();
    return task ? `Subagent · ${task.slice(0, 70)}` : "Subagent";
  }
  if (call.name === "music") {
    const action = String(call.args.action ?? "play").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const query = String(
      call.args.query ?? call.args.q ?? call.args.song ?? call.args.name ?? call.args.text ?? "",
    ).trim();
    return (`Music · ${action}${query ? ` · ${query.slice(0, 60)}` : ""}`).slice(0, 100);
  }
  if (call.name === "apply_patch") {
    const target = applyPatchTarget(call.args);
    return target ? `Patch · ${target.slice(0, 90)}` : "Patch";
  }
  if (call.name === "list") {
    const target = String(call.args.path ?? ".").trim() || ".";
    return `List · ${target.slice(0, 90)}`;
  }
  if (call.name === "screen") {
    const action = String(call.args.action ?? "snapshot").trim().toLowerCase();
    const target = String(
      call.args.query ??
        call.args.path ??
        call.args.file ??
        call.args.folder ??
        call.args.dir ??
        call.args.target ??
        call.args.name ??
        call.args.app ??
        "",
    ).trim();
    // Finder actions read the same way in the transcript and in the notch:
    // “Searching in Finder · invoices” while the magnifier turns, then
    // “Opening in Finder · invoices”. A bare “Screen · files” hid the work.
    if (
      ["files", "find_files", "search_files", "find", "find_folder", "search", "search_folders"].includes(
        action,
      )
    ) {
      return (`Searching in Finder${target ? ` · ${target}` : ""}`).slice(0, 100);
    }
    // Launching an app is not a Finder action, so keep its label separate.
    if (
      action === "open_app" ||
      (action === "open" && call.args.app && !call.args.path && !call.args.folder)
    ) {
      return (`Opening ${target || "app"}`).slice(0, 100);
    }
    if (
      [
        "open",
        "open_file",
        "open_path",
        "open_folder",
        "open_dir",
        "open_directory",
        "open_in_finder",
        "reveal",
      ].includes(action)
    ) {
      return (`Opening in Finder${target ? ` · ${target}` : ""}`).slice(0, 100);
    }
    return (`Screen · ${action}${target ? ` · ${target}` : ""}`).slice(0, 100);
  }
  if (call.name === "digup") {
    const action = String(call.args.action ?? "search").trim().toLowerCase();
    const target = String(call.args.query ?? "").trim();
    return `DigUp · ${action}${target ? ` · ${target.slice(0, 70)}` : ""}`.slice(0, 100);
  }
  if (call.name === "show") {
    const kind = String(call.args.kind ?? call.args.type ?? "files").toLowerCase();
    const title = String(call.args.title ?? call.args.query ?? "").trim();
    return `Showing ${kind}${title ? ` · ${title}` : ""}`.slice(0, 100);
  }
  if (call.name === "computer") {
    const action = String(call.args.action ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (action === "pointed" || action === "pointer" || action === "what_is_this") return "Looking at your pointer";
    if (action === "files" || action === "find_files" || action === "search_files") {
      const target = String(call.args.query ?? call.args.name ?? "").trim();
      return `Searching in Finder${target ? ` · ${target}` : ""}`.slice(0, 100);
    }
  }
  const base = TOOL_LABELS[call.name] ?? call.name;
  const target =
    call.name === "browser"
      ? typeof call.args.action === "string"
        ? call.args.action
        : ""
      : call.name === "integrations"
        ? typeof call.args.action === "string"
          ? call.args.action
          : ""
        : String(
            call.args.path ??
              call.args.pattern ??
              call.args.name ??
              call.args.url ??
              call.args.query ??
              call.args.command ??
              "",
          );
  return target ? `${base} · ${String(target).slice(0, 90)}` : base;
}

/** The resource a permission rule sees: a path, an action, or a tool slug. */
export function toolResource(call: ToolCall): string {
  if (call.name === "browser") {
    const action = String(call.args.action ?? "");
    const extra = call.args.url ?? call.args.target ?? call.args.key ?? "";
    return extra ? `${action} ${String(extra)}` : action;
  }
  if (call.name === "terminal") {
    return String(call.args.command ?? "command").slice(0, 180);
  }
  if (call.name === "integrations") {
    const action = String(call.args.action ?? "");
    const slug = call.args.slug ?? call.args.toolkit ?? "";
    return slug ? `${action} ${String(slug)}` : action;
  }
  if (call.name === "git") return `git ${String(call.args.action ?? "status")}`;
  if (call.name === "digup") {
    const action = String(call.args.action ?? "search").trim().toLowerCase();
    const folders = Array.isArray(call.args.folders) ? (call.args.folders as unknown[]).join(" ") : "";
    const target = String(call.args.query ?? folders).trim();
    return `${action} ${target}`.trim().slice(0, 180);
  }
  if (call.name === "pdf") {
    const action = String(call.args.action ?? "info");
    const target = call.args.out ?? call.args.path ?? "";
    return `${action} ${String(target)}`.trim();
  }
  if (call.name === "model3d") {
    const action = String(call.args.action ?? "openscad").trim().toLowerCase();
    const target = call.args.name ?? call.args.path ?? call.args.image ?? call.args.save ?? "";
    return `${action} ${String(target)}`.trim();
  }
  if (call.name === "screen") return String(call.args.action ?? "snapshot");
  if (call.name === "computer") {
    let action = String(call.args.action ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!action) {
      action = Array.isArray(call.args.steps ?? call.args.actions ?? call.args.plan) ? "act" : "screenshot";
    }
    const aliases: Record<string, string> = {
      look: "screenshot",
      see: "screenshot",
      snapshot: "screenshot",
      screen: "screenshot",
      desktop_context: "context",
      tree: "context",
      ax: "context",
      find: "files",
      find_files: "files",
      search_files: "files",
      search: "files",
      list_apps: "apps",
      installed_apps: "apps",
    };
    action = aliases[action] ?? action;
    const target = call.args.query ?? call.args.app ?? call.args.text ?? call.args.url ?? "";
    return `${action} ${String(target)}`.trim().slice(0, 180);
  }
  if (call.name === "desktop") return "desktop";
  if (call.name === "sandbox") {
    return `sandbox ${String(call.args.action ?? "list").trim().toLowerCase()}`;
  }
  if (call.name === "app_bridge") {
    const action = String(call.args.action ?? "tools").trim().toLowerCase();
    const target = call.args.title ?? call.args.name ?? "";
    return target ? `${action} ${String(target)}`.slice(0, 180) : action;
  }
  if (call.name === "preview") {
    const action = String(call.args.action ?? "open");
    return `${action} ${String(call.args.url ?? "")}`.trim();
  }
  if (call.name === "github") {
    const action = String(call.args.action ?? "repos").toLowerCase();
    return `${action} ${String(call.args.repo ?? "")}`.trim();
  }
  if (call.name === "routine") {
    const action = String(call.args.action ?? "list").toLowerCase();
    const name = String(call.args.name ?? call.args.id ?? "").trim();
    return `${action} ${name}`.trim();
  }
  if (call.name === "subagent") {
    return String(call.args.task ?? call.args.prompt ?? "task").slice(0, 200);
  }
  if (call.name === "music") {
    const action = String(call.args.action ?? "play").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const query = String(
      call.args.query ?? call.args.q ?? call.args.song ?? call.args.name ?? call.args.text ?? "",
    ).trim();
    return `${action} ${query}`.trim().slice(0, 180);
  }
  if (call.name === "apply_patch") return applyPatchTarget(call.args) || "*";
  if (call.name === "list") return String(call.args.path ?? ".").trim() || ".";
  return String(
    call.args.path ?? call.args.pattern ?? call.args.query ?? call.args.name ?? "*",
  );
}

/** Every path named by an apply_patch call, from any of its accepted shapes. */
function applyPatchTargets(args: Record<string, unknown>): string[] {
  const paths: string[] = [];
  const add = (value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (text && !paths.includes(text)) paths.push(text);
  };
  add(args.path);
  const groups: unknown[][] = [
    Array.isArray(args.operations) ? args.operations : [],
    Array.isArray(args.edits) ? args.edits : [],
    args.operation && typeof args.operation === "object" ? [args.operation] : [],
    typeof args.type === "string" ? [args] : [],
  ];
  for (const group of groups) {
    for (const entry of group) {
      if (entry && typeof entry === "object") add((entry as Record<string, unknown>).path);
    }
  }
  const input = typeof args.input === "string" ? args.input : typeof args.patch === "string" ? args.patch : "";
  const pattern = /\*\*\*\s*(?:Add|Update|Delete) File:\s*([^\n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input))) add(match[1]);
  return paths;
}

/** Path named by an apply_patch call, from any of its accepted shapes. */
function applyPatchTarget(args: Record<string, unknown>): string {
  return applyPatchTargets(args)[0] ?? "";
}

/** Every resource a call touches, so multi-file patches check every path. */
export function toolResources(call: ToolCall): string[] {
  if (call.name === "apply_patch") {
    const paths = applyPatchTargets(call.args);
    if (paths.length) return paths;
  }
  return [toolResource(call)];
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:\//.test(value) || value.startsWith("~/");
}

/**
 * Paths inside the workspace stay relative and cannot climb out with `..`.
 * An absolute path is allowed on purpose: the user asked Lantas to read and
 * create any file, and every write still passes the permission sheet first.
 */
function normalizePath(raw: unknown): string {
  const value = String(raw ?? "").replace(/\\/g, "/").trim();
  if (!value) throw new Error("A path is required.");
  if (isAbsolutePath(value)) return value;
  const parts = value.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) {
    throw new Error("Use an absolute path to work outside the open workspace.");
  }
  return parts.join("/");
}

/** One file read, from the workspace or anywhere on disk. */
function readOutcome(
  path: string,
  text: string,
  offset: number,
  limit: number,
): ToolOutcome {
  const all = text.split("\n");
  const slice = all.slice(offset, offset + limit);
  const numbered = slice
    .map((line, index) => `${String(offset + index + 1).padStart(5)} | ${line}`)
    .join("\n");
  return {
    ok: true,
    summary: `${path} · ${slice.length} lines`,
    content: truncate(
      `${path} (${languageFor(path)}, ${all.length} lines)${
        offset || limit < all.length ? `, lines ${offset + 1}–${offset + slice.length}` : ""
      }\n${numbered}`,
    ),
    resource: path,
  };
}

/**
 * A model that copies a block with different indentation would otherwise get a
 * hard failure on every retry. Compare trimmed lines and accept the match only
 * when it is unique. The file's own spacing is replaced by the new text, so the
 * result is exactly what the model asked for.
 */
function relaxedMatch(text: string, wanted: string): { start: number; end: number } | null {
  const wantedLines = wanted
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim());
  while (wantedLines.length && !wantedLines[0]) wantedLines.shift();
  while (wantedLines.length && !wantedLines[wantedLines.length - 1]) wantedLines.pop();
  if (!wantedLines.length) return null;

  const textLines = text.replace(/\r\n/g, "\n").split("\n");
  const offsets: number[] = [];
  let offset = 0;
  for (const line of textLines) {
    offsets.push(offset);
    offset += line.length + 1;
  }

  const hits: number[] = [];
  for (let start = 0; start + wantedLines.length <= textLines.length; start += 1) {
    let same = true;
    for (let index = 0; index < wantedLines.length; index += 1) {
      if (textLines[start + index].trim() !== wantedLines[index]) {
        same = false;
        break;
      }
    }
    if (same) hits.push(start);
  }
  if (hits.length !== 1) return null;
  const first = hits[0];
  const last = first + wantedLines.length - 1;
  return { start: offsets[first], end: offsets[last] + textLines[last].length };
}

function findFile(files: WorkspaceFile[], path: string): WorkspaceFile | undefined {
  const exact = files.find((file) => file.path === path);
  if (exact) return exact;
  const suffix = files.filter((file) => file.path.endsWith(`/${path}`));
  if (suffix.length === 1) return suffix[0];
  return undefined;
}

interface Replacement {
  oldString: string;
  newString: string;
  replaceAll: boolean;
}

/** Replacements from an edit call: top-level oldString plus replacements/edits. */
function collectReplacements(args: Record<string, unknown>): Replacement[] {
  const list: Replacement[] = [];
  const topOld = String(args.oldString ?? args.old_string ?? "");
  if (topOld) {
    list.push({
      oldString: topOld,
      newString: String(args.newString ?? args.new_string ?? ""),
      replaceAll: Boolean(args.replaceAll ?? args.allowMultiple),
    });
  }
  const raw = Array.isArray(args.replacements)
    ? args.replacements
    : Array.isArray(args.edits)
      ? args.edits
      : [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const oldString = String(
      item.oldString ?? item.old_string ?? item.old_str ?? item.search ?? "",
    );
    if (!oldString) continue;
    list.push({
      oldString,
      newString: String(item.newString ?? item.new_string ?? item.new_str ?? item.replace ?? ""),
      replaceAll: Boolean(item.replaceAll ?? item.allowMultiple ?? item.all),
    });
  }
  return list;
}

/** Apply exact (or, for one replacement, indentation-tolerant) replacements in order. */
function applyReplacements(
  before: string,
  replacements: Replacement[],
  path: string,
  options: { relaxed?: boolean } = {},
): { ok: true; next: string } | { ok: false; summary: string; content: string } {
  let next = before;
  for (let index = 0; index < replacements.length; index += 1) {
    const { oldString, newString, replaceAll } = replacements[index]!;
    const where = replacements.length > 1 ? ` (replacement ${index + 1} of ${replacements.length})` : "";
    const occurrences = next.split(oldString).length - 1;
    if (occurrences === 0) {
      const relaxed = options.relaxed && !replaceAll ? relaxedMatch(next, oldString) : null;
      if (!relaxed) {
        return {
          ok: false,
          summary: `oldString not found in ${path}${where}`,
          content: `That exact text is not in ${path}${where}. Read the current file and copy the text verbatim, including indentation.${
            replacements.length > 1 ? " Replacements apply in order; an earlier one may have changed this text." : ""
          }`,
        };
      }
      next = next.slice(0, relaxed.start) + newString + next.slice(relaxed.end);
      continue;
    }
    if (occurrences > 1 && !replaceAll) {
      return {
        ok: false,
        summary: `${occurrences} matches in ${path}${where}`,
        content: `oldString appears ${occurrences} times in ${path}${where}. Include more surrounding lines to make it unique, or pass replaceAll: true.`,
      };
    }
    // A function replacer keeps `$&`, `$1` and `$'` literal in new text.
    next = replaceAll
      ? next.split(oldString).join(newString)
      : next.replace(oldString, () => newString);
  }
  return { ok: true, next };
}

/** Refuse a write that looks like a cut-off copy of a much larger file. */
function truncatedGuard(
  path: string,
  before: string,
  after: string,
  tool: "write" | "edit" | "apply_patch",
): ToolOutcome | null {
  const rewrite = detectTruncatedRewrite(before, after);
  if (!rewrite) return null;
  return {
    ok: false,
    summary: `Refused to write ${path}: looks truncated`,
    content: truncatedRewriteMessage(path, rewrite, tool),
    resource: path,
  };
}

function sizeLabel(size?: number): string {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Snapshot a workspace-relative file by its absolute path before a change. */
async function snapshotWorkspaceFile(context: ToolContext, path: string, label: string): Promise<void> {
  const root = context.root.replace(/\/+$/, "");
  if (!root.startsWith("/")) return;
  const relative = path.replace(/^\.\//, "");
  await recordTimeTravel([`${root}/${relative}`], label);
}

async function verifyWrite(
  context: ToolContext,
  path: string,
  text: string,
): Promise<string | null> {
  if (!context.readFile) return null;
  let actual = await context.readFile(path);
  if (actual === null || actual === text) return null;
  // One retry: a sync client, formatter or watcher can race the first write.
  await context.saveFile(path, text);
  actual = await context.readFile(path);
  if (actual === null || actual === text) return null;
  return `Write verification failed for ${path}: the disk copy does not match the requested content.`;
}

function truncate(text: string, limit = 24_000): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…[truncated]` : text;
}

/** Minimal line diff for the transcript. Good enough to show what changed. */
export function diffLines(before: string, after: string): { lines: DiffLine[]; added: number; removed: number } {
  const oldLines = before ? before.split("\n") : [];
  const newLines = after ? after.split("\n") : [];

  // Cap the LCS table; beyond this, report a whole-file replacement.
  if (oldLines.length > 800 || newLines.length > 800) {
    const lines: DiffLine[] = [
      ...oldLines.map((text, index) => ({ type: "del" as const, no: index + 1, text })),
      ...newLines.map((text, index) => ({ type: "add" as const, no: index + 1, text })),
    ];
    return { lines: lines.slice(0, 400), added: newLines.length, removed: oldLines.length };
  }

  const table: number[][] = Array.from({ length: oldLines.length + 1 }, () =>
    new Array(newLines.length + 1).fill(0),
  );
  for (let i = oldLines.length - 1; i >= 0; i -= 1) {
    for (let j = newLines.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        oldLines[i] === newLines[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;
  while (i < oldLines.length && j < newLines.length) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ type: "ctx", no: i + 1, text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      lines.push({ type: "del", no: i + 1, text: oldLines[i] });
      removed += 1;
      i += 1;
    } else {
      lines.push({ type: "add", no: j + 1, text: newLines[j] });
      added += 1;
      j += 1;
    }
  }
  while (i < oldLines.length) {
    lines.push({ type: "del", no: i + 1, text: oldLines[i] });
    removed += 1;
    i += 1;
  }
  while (j < newLines.length) {
    lines.push({ type: "add", no: j + 1, text: newLines[j] });
    added += 1;
    j += 1;
  }
  return { lines: lines.slice(0, 400), added, removed };
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const source = escaped
    .replace(/\*\*\//g, "\u0000")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, ".")
    .replace(/\u0000/g, "(?:.*/)?");
  return new RegExp(`^${source}$`, "i");
}

export async function runTool(
  call: ToolCall,
  context: ToolContext,
): Promise<ToolOutcome> {
  const { files } = context;
  const grants = context.grants;

  // Permission is enforced here, before a tool runs, not only in the UI. A
  // model that ignores the rule still cannot read, run or click without the
  // grant the user gave on the permission sheet.
  if (grants) {
    const action = String(call.args.action ?? "").toLowerCase();
    const denied = (summary: string, content: string): ToolOutcome => ({
      ok: false,
      summary,
      content,
      resource: toolResource(call),
    });
    if (
      ["read", "glob", "grep", "list", "write", "edit", "apply_patch", "semantic_search"].includes(call.name) &&
      !grants.files
    ) {
      return denied(
        "File access is off",
        "The user has not allowed file access, so this file was not read. Ask them to allow it in Settings → Permissions, or to open a folder first. Do not try another way to reach the files.",
      );
    }
    // `pdf` reads and rewrites an existing file on disk, so it needs File
    // access. Building a NEW PDF, docx, pptx or xlsx goes through `deliver`,
    // which changes nothing on disk and is never gated.
    if (call.name === "pdf" && !grants.files) {
      return denied(
        "File access is off · PDF",
        "File access is off in Settings → Permissions, so Lantas cannot open or edit an existing PDF. Ask the user to turn File access on. To build a NEW PDF from scratch, call deliver instead — it needs no file access.",
      );
    }
    // OpenSCAD (model3d action openscad) compiles the model inside the app and
    // returns a download card. It does not touch disk unless `save` is passed,
    // so it must work with File access off. TRELLIS reads an image file and
    // therefore still needs File access.
    if (call.name === "model3d" && !grants.files) {
      const modelAction = String(call.args.action ?? "openscad").trim().toLowerCase();
      if (["trellis", "image", "image_to_3d", "image-to-3d"].includes(modelAction)) {
        return denied(
          "File access is off · 3D model",
          "File access is off, so Lantas cannot read an image for TRELLIS. Ask the user to turn File access on, or call model3d with action openscad to build the model from code (that works with File access off).",
        );
      }
    }
    if ((call.name === "terminal" || call.name === "cli") && !grants.terminal) {
      return denied(
        "Running commands is off",
        "The user has not allowed commands to run. Ask them to allow Run commands in Settings → Permissions, then continue. Do not retry the same command.",
      );
    }
    if (
      call.name === "browser" &&
      !["snapshot", "extract", "read", "research", "find", "screenshot", "wait", "tabs"].includes(action) &&
      !grants.control
    ) {
      return denied(
        "Computer control is off",
        "The user has not allowed Lantas to click or type. Ask them to allow Computer control in Settings → Permissions, then continue. Reading the page is still fine.",
      );
    }
  }

  try {
    switch (call.name) {
      case "deliver": {
        const files = Array.isArray(call.args.files)
          ? (call.args.files as Array<{ name?: unknown; content?: unknown }>)
              .filter((file) => file && typeof file.name === "string")
              .map((file) => ({ name: String(file.name), content: String(file.content ?? "") }))
          : undefined;
        const built = await buildArtifact({
          name: typeof call.args.name === "string" ? call.args.name : "",
          format: typeof call.args.format === "string" ? call.args.format : undefined,
          content: typeof call.args.content === "string" ? call.args.content : undefined,
          base64: typeof call.args.base64 === "string" ? call.args.base64 : undefined,
          files,
        });
        const id = stashArtifact(built);
        return {
          ok: true,
          summary: `Delivered ${built.filename}`,
          content: [
            `Built ${built.filename} — ${built.format}, ${built.bytes.length} bytes.`,
            "Its preview opens on the side and a download card is attached, so the user can read it and save it with one click.",
            "Do not paste the file contents into your answer, do not open a browser, and do not ask for a path.",
            "Say what the file contains in one or two sentences, then stop.",
          ].join("\n"),
          resource: built.filename,
          artifact: {
            id,
            name: built.filename,
            format: built.format,
            bytes: built.bytes.length,
          },
        };
      }

      case "pdf": {
        const action = String(call.args.action ?? "info").trim().toLowerCase();
        const requested = String(call.args.path ?? "").trim();
        if (!requested) {
          return {
            ok: false,
            summary: "No PDF path",
            content:
              'Pass a PDF path, e.g. {"action":"info","path":"report.pdf"} or {"action":"edit","path":"report.pdf","ops":[{"op":"rotate","pages":"all","degrees":90}]}.',
            resource: "pdf",
          };
        }
        const path = normalizePath(requested);
        if (!context.readBytes) {
          return {
            ok: false,
            summary: "Reading PDFs needs the desktop app",
            content:
              "This surface cannot read binary files. Open Lantas on the Mac to inspect or edit a PDF.",
            resource: path,
          };
        }
        const source = await context.readBytes(path);
        if (!source || source.length === 0) {
          return {
            ok: false,
            summary: `No PDF at ${path}`,
            content: `Could not read ${path}. Check the path, or open the folder that holds it in Lantas so file access covers it.`,
            resource: path,
          };
        }
        if (action === "info" || action === "describe" || action === "inspect") {
          const info = await pdfInfo(source);
          let textBlock = "";
          try {
            const read = await pdfReadText(source);
            const clipped = read.pages
              .slice(0, 12)
              .map((page, index) => `--- page ${index + 1} ---\n${page.slice(0, 2_500)}`)
              .join("\n");
            if (clipped.trim()) textBlock = `\n\nText in the PDF (use it to edit while keeping the words):\n${clipped.slice(0, 12_000)}`;
          } catch {
            /* text extraction is best effort */
          }
          return {
            ok: true,
            summary: `Read PDF info · ${path}`,
            content: describePdfInfo(info, path) + textBlock,
            resource: path,
          };
        }
        if (action === "read" || action === "text" || action === "extract_text") {
          const read = await pdfReadText(source);
          const body = read.pages
            .map((page, index) => `--- page ${index + 1} ---\n${page}`)
            .join("\n\n");
          return {
            ok: true,
            summary: `Read PDF text · ${path}`,
            content: `Text from ${path} (${read.pages.length} pages):\n${body.slice(0, 40_000) || "(no extractable text)"}`,
            resource: path,
          };
        }
        if (action === "edit" || action === "apply" || action === "update") {
          const rawOps = call.args.ops ?? call.args.operations ?? call.args.operations_list;
          if (!Array.isArray(rawOps) || rawOps.length === 0) {
            return {
              ok: false,
              summary: "No PDF operations",
              content:
                'Give ops as an array, e.g. [{"op":"restyle","font":"lato","size_scale":1.05}] to change the font and keep all the original text, or [{"op":"replace_text","find":"old","text":"new"}], [{"op":"rotate","pages":"1","degrees":90}], [{"op":"watermark","text":"CONFIDENTIAL"}]. Supported: restyle/set_font/change_font/font, replace_text, delete_text, rotate, delete, reorder, insert_blank, extract, merge, add_text, watermark, metadata. Read the PDF with action read first when you need the original words.',
              resource: path,
            };
          }
          const result = await editPdf(source, rawOps, { loadFile: context.readBytes });
          const outRaw = typeof call.args.out === "string" ? call.args.out.trim() : "";
          let savedNote = "It is attached as a download card. Say what changed in one or two sentences; do not paste the PDF.";
          let resource = path;
          if (outRaw) {
            const outPath = normalizePath(outRaw);
            resource = outPath;
            if (context.writeBytes) {
              const saved = await context.writeBytes(outPath, result.bytes).catch(() => false);
              savedNote = saved
                ? `Saved to ${outPath} and attached as a download card.`
                : `Could not write ${outPath}, so the edited PDF is only attached as a download card.`;
            } else {
              savedNote =
                "Writing files needs the desktop app, so nothing was saved on disk; the edited PDF is attached as a download card.";
            }
          }
          const baseName = (outRaw || path).replace(/\\/g, "/").split("/").pop() || "edited.pdf";
          const filename = /\.pdf$/i.test(baseName) ? baseName : `${baseName}.pdf`;
          const built = artifactFromBytes(filename, result.bytes, "pdf");
          const id = stashArtifact(built);
          return {
            ok: true,
            summary: `Edited PDF · ${path}`,
            content: [
              result.summary,
              savedNote,
              `The file is ${built.filename} (${built.format}, ${built.bytes.length} bytes).`,
            ].join("\n"),
            resource,
            artifact: {
              id,
              name: built.filename,
              format: built.format,
              bytes: built.bytes.length,
            },
          };
        }
        return {
          ok: false,
          summary: `Unknown pdf action: ${action}`,
          content: 'The pdf tool has two actions: info {"path"} and edit {"path","ops":[...],"out"?}.',
          resource: path,
        };
      }

      case "read": {
        const multiRaw = Array.isArray(call.args.paths)
          ? call.args.paths
          : Array.isArray(call.args.files)
            ? call.args.files
            : [];
        const requests: Array<{ path: unknown; offset?: unknown; limit?: unknown }> = [];
        for (const entry of multiRaw) {
          if (typeof entry === "string") requests.push({ path: entry });
          else if (entry && typeof entry === "object") {
            requests.push(entry as { path: unknown; offset?: unknown; limit?: unknown });
          }
        }
        if (!requests.length) {
          requests.push({ path: call.args.path ?? "", offset: call.args.offset, limit: call.args.limit });
        }

        const readSingle = async (request: {
          path: unknown;
          offset?: unknown;
          limit?: unknown;
        }): Promise<ToolOutcome> => {
          const requested = String(request.path ?? "");
          const path = normalizePath(requested);
          const offset = Math.max(0, Number(request.offset ?? 0) || 0);
          const limit = Math.min(
            2000,
            Math.max(1, Number(request.limit ?? call.args.limit ?? 400) || 400),
          );

          if (isAbsolutePath(requested) && /\.(png|jpe?g|webp|gif)$/i.test(path)) {
            const image = context.readAbsoluteImage
              ? await context.readAbsoluteImage(path)
              : null;
            if (!image) {
              return {
                ok: false,
                summary: `Could not read image ${path}`,
                content: `The image at ${path} could not be read. Check that the file exists and that macOS has given Lantas access to that folder.`,
                resource: path,
              };
            }
            return {
              ok: true,
              summary: `Read image ${path}`,
              content: `The image at ${path} is attached. Look at it before deciding what to change.`,
              images: [image],
              resource: path,
            };
          }

          if (isAbsolutePath(requested)) {
            const text = context.readAbsoluteFile
              ? await context.readAbsoluteFile(path)
              : null;
            if (text === null) {
              return {
                ok: false,
                summary: `No file at ${path}`,
                content: `Could not read ${path}. Check that the path exists and that macOS has given Lantas access to that folder.`,
                resource: path,
              };
            }
            return readOutcome(path, text, offset, limit);
          }

          const file = findFile(files, path);
          if (!file) {
            return {
              ok: false,
              summary: `No file at ${path}`,
              content: `No file matches ${path}. Use glob or list to find the right path, or pass an absolute path to read outside the workspace.`,
              resource: path,
            };
          }
          if (file.binary || typeof file.text !== "string") {
            return {
              ok: false,
              summary: `${file.path} is binary`,
              content: `${file.path} is binary or too large to read as text.`,
              resource: file.path,
            };
          }
          return readOutcome(file.path, file.text, offset, limit);
        };

        if (requests.length === 1) return readSingle(requests[0]!);
        const outcomes: ToolOutcome[] = [];
        for (const request of requests.slice(0, 20)) outcomes.push(await readSingle(request));
        const succeeded = outcomes.filter((outcome) => outcome.ok);
        const images = outcomes.flatMap((outcome) => outcome.images ?? []);
        return {
          ok: succeeded.length > 0,
          summary: `${succeeded.length}/${outcomes.length} files read`,
          content: truncate(
            outcomes
              .map((outcome) =>
                outcome.ok
                  ? outcome.content
                  : `Failed to read ${outcome.resource}: ${outcome.content}`,
              )
              .join("\n\n"),
            40_000,
          ),
          ...(images.length ? { images: images.slice(0, 4) } : {}),
          resource: outcomes[0]?.resource ?? "*",
        };
      }

      case "list": {
        const requested = String(call.args.path ?? "").trim();
        if (isAbsolutePath(requested)) {
          const path = normalizePath(requested);
          const entries = context.listAbsoluteDir ? await context.listAbsoluteDir(path) : null;
          if (!entries) {
            return {
              ok: false,
              summary: `Could not list ${path}`,
              content: `The folder at ${path} could not be listed. Check that it exists and that macOS has given Lantas access to that folder.`,
              resource: path,
            };
          }
          const sorted = [...entries].sort((a, b) =>
            Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
          );
          const lines = sorted
            .slice(0, 400)
            .map((entry) => `${entry.name}${entry.dir ? "/" : entry.size ? ` (${sizeLabel(entry.size)})` : ""}`);
          return {
            ok: true,
            summary: `${entries.length} entries · ${path}`,
            content: `${path}:\n${lines.join("\n") || "(empty folder)"}${
              sorted.length > lines.length ? `\n… ${sorted.length - lines.length} more` : ""
            }`,
            resource: path,
          };
        }
        const dir = requested.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
        if (dir.split("/").some((part) => part === "..")) {
          return {
            ok: false,
            summary: "Invalid folder path",
            content: "Use a path inside the open workspace, without `..`.",
            resource: requested,
          };
        }
        const inside = files.filter((file) =>
          dir ? file.path.startsWith(`${dir}/`) : Boolean(file.path),
        );
        if (dir && inside.length === 0) {
          return {
            ok: false,
            summary: `No folder at ${dir}`,
            content: `No folder or file matches ${dir}. Use glob {"pattern":"**/*"} to see the workspace.`,
            resource: dir,
          };
        }
        const prefix = dir ? `${dir}/` : "";
        const children = new Map<string, { name: string; dir: boolean; size: number }>();
        for (const file of inside) {
          const rest = file.path.slice(prefix.length);
          if (!rest) continue;
          const slash = rest.indexOf("/");
          if (slash >= 0) {
            const name = rest.slice(0, slash);
            children.set(name, { name, dir: true, size: 0 });
          } else if (!children.has(rest)) {
            children.set(rest, {
              name: rest,
              dir: Boolean(file.dir),
              size: file.size ?? file.text?.length ?? 0,
            });
          }
        }
        const entries = Array.from(children.values()).sort((a, b) =>
          Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name),
        );
        const lines = entries
          .slice(0, 400)
          .map((entry) => `${entry.name}${entry.dir ? "/" : entry.size ? ` (${sizeLabel(entry.size)})` : ""}`);
        const label = dir || ".";
        return {
          ok: true,
          summary: `${entries.length} entries · ${label}`,
          content: `${label}:\n${lines.join("\n") || "(empty folder)"}${
            entries.length > lines.length ? `\n… ${entries.length - lines.length} more` : ""
          }`,
          resource: label,
        };
      }

      case "glob": {
        const pattern = String(call.args.pattern ?? "**/*");
        const regex = globToRegExp(pattern);
        const matches = files
          .filter((file) => regex.test(file.path))
          .map((file) => file.path)
          .slice(0, 200);
        return {
          ok: true,
          summary: `${matches.length} file${matches.length === 1 ? "" : "s"} match ${pattern}`,
          content: matches.length
            ? matches.join("\n")
            : `Nothing matches ${pattern}. Try **/*${pattern.includes(".") ? "" : ".*"}.`,
          resource: pattern,
        };
      }

      case "semantic_search": {
        const query = String(call.args.query ?? "").trim();
        if (!query) throw new Error("A query is required.");
        const limit = Math.min(20, Math.max(1, Number(call.args.limit ?? 8) || 8));
        const hits = semanticSearch(files, query, limit);
        return {
          ok: true,
          summary: `${hits.length} relevant file${hits.length === 1 ? "" : "s"}`,
          content: hits.length
            ? hits
                .map(
                  (hit) =>
                    `${hit.path}:${hit.line} (score ${hit.score.toFixed(2)})\n${hit.snippet}`,
                )
                .join("\n\n")
            : `Nothing relevant to “${query}” in this workspace. Try a broader description or grep for an exact name.`,
          resource: query,
        };
      }

      case "grep": {
        const pattern = String(call.args.pattern ?? "");
        if (!pattern) throw new Error("A search pattern is required.");
        const scope = call.args.path ? normalizePath(call.args.path) : "";
        let regex: RegExp;
        try {
          regex = new RegExp(pattern, "i");
        } catch {
          regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        }
        const limit = Math.min(200, Math.max(1, Number(call.args.limit ?? 60) || 60));
        const hits: string[] = [];
        for (const file of files) {
          if (file.binary || !file.text) continue;
          if (scope && !file.path.startsWith(scope)) continue;
          const lines = file.text.split("\n");
          for (let index = 0; index < lines.length; index += 1) {
            if (!regex.test(lines[index])) continue;
            hits.push(`${file.path}:${index + 1}: ${lines[index].trim().slice(0, 200)}`);
            if (hits.length >= limit) break;
          }
          if (hits.length >= limit) break;
        }
        return {
          ok: true,
          summary: `${hits.length} match${hits.length === 1 ? "" : "es"} for ${pattern}`,
          content: hits.length
            ? hits.join("\n")
            : (() => {
                const likely = semanticSearch(files, pattern, 5);
                return [
                  `No exact match for ${pattern} in this workspace.`,
                  likely.length
                    ? `Likely files:\n${likely
                        .map((hit) => `${hit.path}:${hit.line} — ${hit.snippet.split("\n")[0]}`)
                        .join("\n")}`
                    : "Try semantic_search with a description of what the code does.",
                ].join("\n\n");
              })(),
          resource: scope || pattern,
        };
      }

      case "write": {
        if (context.agent !== "build") {
          return {
            ok: false,
            summary: "Read-only agent",
            content: "This agent is read-only. Switch to Build to change files.",
            resource: "write",
          };
        }
        const requested = String(call.args.path ?? "");
        const path = normalizePath(requested);
        const chunk = String(call.args.content ?? "");
        // append: true adds this content to the end of the file instead of
        // replacing it, so a large file is written in several calls that each
        // fit under the model's output limit. Nothing is lost when a call is
        // cut off because the earlier parts are already on disk.
        const append =
          call.args.append === true ||
          String(call.args.mode ?? "").toLowerCase() === "append";
        if (append && !chunk) {
          return {
            ok: false,
            summary: "Nothing to append",
            content: `Give the content to append to ${path} in "content".`,
            resource: path,
          };
        }

        if (isAbsolutePath(requested)) {
          if (!context.writeAbsoluteFile) {
            return {
              ok: false,
              summary: "Cannot write outside the workspace here",
              content: "This surface can only write inside the open folder. Open the desktop app to create files elsewhere.",
              resource: path,
            };
          }
          const existingText = context.readAbsoluteFile
            ? await context.readAbsoluteFile(path)
            : null;
          if (append && existingText === null) {
            return {
              ok: false,
              summary: `Could not read ${path} to append`,
              content: `The file ${path} could not be read, so appending could overwrite it. Use write without append to create it.`,
              resource: path,
            };
          }
          const before = existingText ?? "";
          const text = append ? before + chunk : chunk;
          if (!append && before) {
            const guard = truncatedGuard(path, before, text, "write");
            if (guard) return guard;
          }
          await recordTimeTravel([path], `Before write ${path.split("/").pop() ?? path}`);
          const written = await context.writeAbsoluteFile(path, text);
          if (!written) {
            return {
              ok: false,
              summary: `Could not write ${path}`,
              content: `macOS or the app refused the write to ${path}. Ask the user to grant access to that folder, then retry.`,
              resource: path,
            };
          }
          const after = context.readAbsoluteFile
            ? await context.readAbsoluteFile(path)
            : null;
          if (after !== null && after !== text) {
            return {
              ok: false,
              summary: `Write verification failed for ${path}`,
              content: `The disk copy of ${path} does not match what was written.`,
              resource: path,
            };
          }
          const diff = diffLines(before, text);
          const verb = append ? (before ? "Appended to" : "Created") : before ? "Updated" : "Created";
          return {
            ok: true,
            summary: `${verb} ${path} (+${diff.added} −${diff.removed})`,
            content: `${verb} ${path} (${text.split("\n").length} lines${
              append ? `, +${chunk.split("\n").length} appended` : ""
            }) outside the workspace.`,
            diff: { path, added: diff.added, removed: diff.removed, lines: diff.lines },
            paths: [path],
            resource: path,
          };
        }

        const existing = findFile(files, path);
        // Append must never replace content that exists only on disk: when
        // the file is not in the workspace list, read the disk copy first.
        let before = existing?.text ?? "";
        if (append && !existing && context.readFile) {
          before = (await context.readFile(path)) ?? "";
        }
        const text = append ? before + chunk : chunk;
        if (!append && before) {
          const guard = truncatedGuard(path, before, text, "write");
          if (guard) return guard;
        }
        await snapshotWorkspaceFile(context, path, `Before write ${path.split("/").pop() ?? path}`);
        const saved = await context.saveFile(path, text);
        const verification = await verifyWrite(context, path, text);
        const diff = diffLines(before, text);
        const verb = append ? (before ? "Appended to" : "Created") : existing ? "Updated" : "Created";
        return {
          ok: !verification,
          summary: verification
            ? `Write verification failed for ${path}`
            : `${verb} ${path} (+${diff.added} −${diff.removed})`,
          content:
            verification ??
            `${verb} ${path} (${text.split("\n").length} lines${
              append ? `, +${chunk.split("\n").length} appended` : ""
            })${
              saved ? "" : ". The file is updated in the workspace but could not be written to disk, so the user can save it."
            }`,
          diff: { path, added: diff.added, removed: diff.removed, lines: diff.lines },
          changed: { path, text },
          paths: [path],
          resource: path,
        };
      }

      case "edit": {
        if (context.agent !== "build") {
          return {
            ok: false,
            summary: "Read-only agent",
            content: "This agent is read-only. Switch to Build to change files.",
            resource: "edit",
          };
        }
        const requested = String(call.args.path ?? "");
        const path = normalizePath(requested);
        const replacements = collectReplacements(call.args);
        if (!replacements.length) {
          throw new Error("oldString or replacements is required for edit.");
        }
        const multiple = replacements.length > 1;
        const suffix = multiple ? ` (${replacements.length} replacements)` : "";

        if (isAbsolutePath(requested)) {
          const before = context.readAbsoluteFile
            ? await context.readAbsoluteFile(path)
            : null;
          if (before === null) {
            return {
              ok: false,
              summary: `No file at ${path}`,
              content: `Could not read ${path} to edit it. Check the path and folder access.`,
              resource: path,
            };
          }
          const applied = applyReplacements(before, replacements, path);
          if (!applied.ok) return { ...applied, resource: path };
          const guard = truncatedGuard(path, before, applied.next, "edit");
          if (guard) return guard;
          await recordTimeTravel([path], `Before edit ${path.split("/").pop() ?? path}`);
          const written = context.writeAbsoluteFile
            ? await context.writeAbsoluteFile(path, applied.next)
            : false;
          if (!written) {
            return {
              ok: false,
              summary: `Could not write ${path}`,
              content: `macOS or the app refused the write to ${path}.`,
              resource: path,
            };
          }
          const diff = diffLines(before, applied.next);
          return {
            ok: true,
            summary: `Edited ${path}${suffix} (+${diff.added} −${diff.removed})`,
            content: `Edited ${path}${suffix} outside the workspace.`,
            diff: { path, added: diff.added, removed: diff.removed, lines: diff.lines },
            paths: [path],
            resource: path,
          };
        }

        const file = findFile(files, path);
        if (!file) {
          return {
            ok: false,
            summary: `No file at ${path}`,
            content: `No file matches ${path}. Read or glob first.`,
            resource: path,
          };
        }
        const before = file.text ?? "";
        const applied = applyReplacements(before, replacements, file.path, {
          relaxed: replacements.length === 1,
        });
        if (!applied.ok) return { ...applied, resource: file.path };
        const guard = truncatedGuard(file.path, before, applied.next, "edit");
        if (guard) return guard;
        const next = applied.next;
        // Diff before saving: saveFile may replace the workspace entry in place.
        const diff = diffLines(before, next);
        await snapshotWorkspaceFile(context, file.path, `Before edit ${file.path.split("/").pop() ?? file.path}`);
        const saved = await context.saveFile(file.path, next);
        const verification = await verifyWrite(context, file.path, next);
        return {
          ok: !verification,
          summary: verification
            ? `Write verification failed for ${file.path}`
            : `Edited ${file.path}${suffix} (+${diff.added} −${diff.removed})`,
          content:
            verification ??
            `Edited ${file.path}${suffix}.${
              saved ? "" : " The workspace copy is updated but disk could not be written."
            }`,
          diff: { path: file.path, added: diff.added, removed: diff.removed, lines: diff.lines },
          changed: { path: file.path, text: next },
          paths: [file.path],
          resource: file.path,
        };
      }

      case "apply_patch": {
        if (context.agent !== "build") {
          return {
            ok: false,
            summary: "Read-only agent",
            content: "This agent is read-only. Switch to Build to change files.",
            resource: "apply_patch",
          };
        }
        const parsed = parseApplyPatchArgs(call.args);
        if (parsed.error) {
          return {
            ok: false,
            summary: "Invalid patch",
            content: parsed.error,
            resource: toolResource(call),
          };
        }
        const applied: string[] = [];
        const failures: string[] = [];
        const changedPaths: string[] = [];
        let firstDiff: ToolOutcome["diff"];
        let lastChanged: ToolOutcome["changed"];
        let lastResource = toolResource(call);

        for (const op of parsed.ops) {
          const requested = op.path;
          let path: string;
          try {
            path = normalizePath(requested);
          } catch (error) {
            failures.push(error instanceof Error ? error.message : String(error));
            continue;
          }
          lastResource = path;
          const absolute = isAbsolutePath(requested);

          if (op.type === "delete_file") {
            if (absolute) {
              const exists = context.readAbsoluteFile ? await context.readAbsoluteFile(path) : null;
              if (exists === null) {
                failures.push(`No file at ${path} to delete.`);
                continue;
              }
              const ok = context.deleteAbsoluteFile ? await context.deleteAbsoluteFile(path) : false;
              if (!ok) {
                failures.push(`Could not delete ${path}.`);
                continue;
              }
            } else {
              const existing = findFile(files, path);
              if (!existing) {
                failures.push(`No file at ${path} to delete.`);
                continue;
              }
              const ok = context.deleteFile ? await context.deleteFile(existing.path) : false;
              if (!ok) {
                failures.push(`Could not delete ${existing.path}.`);
                continue;
              }
              const index = files.findIndex((entry) => entry.path === existing.path);
              if (index >= 0) files.splice(index, 1);
            }
            applied.push(`Deleted ${path}`);
            changedPaths.push(path);
            continue;
          }

          let before = "";
          let exists = false;
          if (absolute) {
            const text = context.readAbsoluteFile ? await context.readAbsoluteFile(path) : null;
            if (text !== null) {
              before = text;
              exists = true;
            }
          } else {
            const file = findFile(files, path);
            if (file) {
              before = file.text ?? "";
              exists = true;
            }
          }

          let after: string;
          if (op.type === "create_file") {
            if (exists && before.trim()) {
              failures.push(`${path} already exists. Use update_file to change it.`);
              continue;
            }
            after = createContentFromDiff(op.diff);
          } else {
            if (!exists) {
              failures.push(`No file at ${path} to update. Use create_file for a new file.`);
              continue;
            }
            try {
              after = applyUpdateDiff(before, op.diff);
            } catch (error) {
              failures.push(
                `Failed to apply patch to ${path}: ${error instanceof Error ? error.message : String(error)}`,
              );
              continue;
            }
            const guard = truncatedGuard(path, before, after, "apply_patch");
            if (guard) {
              failures.push(guard.content);
              continue;
            }
          }

          let ok = false;
          if (absolute) {
            await recordTimeTravel([path], `Before patch ${path.split("/").pop() ?? path}`);
            ok = context.writeAbsoluteFile ? await context.writeAbsoluteFile(path, after) : false;
          } else {
            await snapshotWorkspaceFile(context, path, `Before patch ${path.split("/").pop() ?? path}`);
            ok = await context.saveFile(path, after);
          }
          if (!ok) {
            failures.push(`Could not write ${path}.`);
            continue;
          }
          if (!absolute) {
            const file = findFile(files, path);
            if (file) {
              file.text = after;
              file.size = after.length;
            } else {
              files.push({
                id: path,
                name: path.split("/").pop() ?? path,
                path,
                size: after.length,
                text: after,
                added: Date.now(),
              });
            }
          }
          const diff = diffLines(before, after);
          if (!firstDiff) {
            firstDiff = { path, added: diff.added, removed: diff.removed, lines: diff.lines };
          }
          lastChanged = { path, text: after };
          changedPaths.push(path);
          applied.push(`${exists ? "Updated" : "Created"} ${path} (+${diff.added} −${diff.removed})`);
        }

        const body = [
          ...applied,
          ...failures.map((failure) => `Error: ${failure}`),
        ].join("\n");
        const ok = failures.length === 0;
        return {
          ok,
          summary: ok
            ? `Patched ${applied.length === 1 ? lastResource : `${applied.length} files`}`
            : failures.length === 1
              ? `Patch failed · ${failures[0]!.split(".")[0]!.slice(0, 70)}`
              : `Patch failed · ${failures.length} problems`,
          content: truncate(body || "The patch changed nothing.", 24_000),
          ...(firstDiff ? { diff: firstDiff } : {}),
          ...(lastChanged ? { changed: lastChanged } : {}),
          ...(changedPaths.length ? { paths: changedPaths } : {}),
          resource: lastResource,
        };
      }

      case "mcp": {
        const action = String(call.args.action ?? "servers").toLowerCase();
        const servers = (context.mcpServers ?? []).filter((server) => server.enabled);
        const find = (name: unknown) => {
          const wanted = String(name ?? "").trim().toLowerCase();
          if (!wanted) return undefined;
          return servers.find(
            (server) =>
              server.id.toLowerCase() === wanted ||
              server.name.toLowerCase() === wanted ||
              server.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") === wanted,
          );
        };
        const style =
          'Search the MCP market with mcp {"action":"search","query":"github"}, then connect one with mcp {"action":"connect","name":"GitHub"}, or ask the user to add it in Settings → Integrations.';
        const appAction = async (
          name: string,
          params: Record<string, unknown>,
        ): Promise<ToolOutcome> => {
          if (!context.appControl) {
            return {
              ok: false,
              summary: "MCP changes unavailable",
              content: `MCP servers can only be changed in the Lantas desktop app. ${style}`,
              resource: "mcp",
            };
          }
          const outcome = await context.appControl(name, params);
          return { ...outcome, resource: "mcp" };
        };

        if (action === "search" || action === "find" || action === "market") {
          return await appAction("search_mcp", {
            query: call.args.query ?? call.args.name ?? call.args.q ?? call.args.server ?? call.args.url,
          });
        }

        // "install the GitHub MCP server" means connect it: adding needs only a
        // name when the server is in the catalogue or the registry.
        if (action === "add" || action === "connect" || action === "create" || action === "install") {
          return await appAction("add_mcp", {
            name: call.args.name ?? call.args.server ?? call.args.query,
            url: call.args.url,
            command: call.args.command,
            transport: call.args.transport,
            headers: call.args.headers,
            env: call.args.env,
          });
        }

        if (action === "servers") {
          if (!servers.length) {
            return {
              ok: false,
              summary: "No MCP servers connected",
              content: `The user has no enabled MCP servers, so there is nothing to call. ${style}`,
              resource: "mcp",
            };
          }
          return {
            ok: true,
            summary: `${servers.length} MCP server${servers.length === 1 ? "" : "s"}`,
            content: servers
              .map(
                (server) =>
                  `- ${server.name} (${server.transport}, ${server.status}) ${server.url ?? server.command ?? ""}`,
              )
              .join("\n"),
            resource: "mcp",
          };
        }

        if (action === "tools") {
          const targets = call.args.server ? [find(call.args.server)].filter(Boolean) : servers;
          if (!targets.length) {
            return {
              ok: false,
              summary: "That MCP server is not connected",
              content: `There is no enabled MCP server with that name. Enabled servers: ${
                servers.map((server) => server.name).join(", ") || "none"
              }. ${style}`,
              resource: "mcp",
            };
          }
          const lines: string[] = [];
          for (const server of targets as McpServer[]) {
            try {
              const tools = await listMcpTools(server);
              lines.push(`## ${server.name} (${tools.length} tools)`);
              for (const tool of tools) {
                lines.push(`- ${tool.name}: ${tool.description}`);
                if (tool.inputSchema) {
                  lines.push(`  schema: ${JSON.stringify(tool.inputSchema).slice(0, 1200)}`);
                }
              }
            } catch (error) {
              lines.push(
                `## ${server.name} — could not list tools: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
          }
          return {
            ok: true,
            summary: "Read MCP tool list",
            content: lines.join("\n"),
            resource: "mcp",
          };
        }

        if (action === "call") {
          const server = find(call.args.server);
          const tool = String(call.args.tool ?? "").trim();
          if (!server) {
            return {
              ok: false,
              summary: "That MCP server is not connected",
              content: `No enabled server matches "${String(call.args.server ?? "")}". Call servers to list them. ${style}`,
              resource: "mcp",
            };
          }
          if (!tool) {
            return {
              ok: false,
              summary: "Pick a tool",
              content: `Say which tool to call on ${server.name}. Use {\"action\":\"tools\",\"server\":\"${server.name}\"} to read the list.`,
              resource: `mcp:${server.name}`,
            };
          }
          const args =
            call.args.arguments && typeof call.args.arguments === "object"
              ? (call.args.arguments as Record<string, unknown>)
              : {};
          try {
            const result = await callMcpTool(server, tool, args);
            const content = result.ok
              ? result.text
              : `The server reported an error for ${tool}:\n${result.text || result.error || "no detail"}`;
            return {
              ok: result.ok,
              summary: `${server.name}: ${tool}`,
              content,
              images: result.images,
              resource: `mcp:${server.name}`,
            };
          } catch (error) {
            return {
              ok: false,
              summary: `${server.name} did not answer`,
              content: `${error instanceof Error ? error.message : String(error)}\n\nCheck the server is on and its token is current in Settings → Integrations. Do not repeat the same call unchanged.`,
              resource: `mcp:${server.name}`,
            };
          }
        }

        return {
          ok: false,
          summary: `Unknown mcp action: ${action}`,
          content:
            "Actions are servers, tools, call, search (find a server in the MCP market) and connect (add one by name, url or command).",
          resource: "mcp",
        };
      }

      case "settings":
        return await runSettingsTool(call.args, context);

      case "todo":
        return runTodoTool(call.args, context);

      case "music":
        return await runMusicTool(call.args);

      case "skill": {
        const action = String(call.args.action ?? "load").toLowerCase();
        const appAction = async (
          name: string,
          params: Record<string, unknown>,
        ): Promise<ToolOutcome> => {
          if (!context.appControl) {
            return {
              ok: false,
              summary: "Skills unavailable",
              content:
                "Skills can only be installed or changed in the Lantas desktop app. The user can upload one in Settings → Skills.",
              resource: "skill",
            };
          }
          const outcome = await context.appControl(name, params);
          return { ...outcome, resource: "skill" };
        };

        if (action === "list" || action === "installed" || action === "library") {
          const rows = context.skills.map(
            (item) =>
              `- /${item.name} [${item.enabled ? "on" : "off"}]${item.builtin ? " (built-in)" : ""} — ${item.description}`,
          );
          return {
            ok: true,
            summary: `${context.skills.length} skills`,
            content: rows.length
              ? `${rows.join("\n")}\n\nLoad one with skill {"name":"<name>"}. Install one from the market with skill {"action":"install","query":"pdf"}.`
              : "No skills are installed.",
            resource: "skill",
          };
        }
        if (action === "search" || action === "find" || action === "market") {
          return await appAction("search_skills", {
            query: call.args.query ?? call.args.name ?? call.args.q,
          });
        }
        if (action === "install" || action === "download" || action === "add_market") {
          return await appAction("install_skill", {
            query: call.args.query ?? call.args.q ?? call.args.name,
            id: call.args.id ?? call.args.skill ?? call.args.handle,
            url: call.args.url ?? call.args.link,
          });
        }
        if (action === "add" || action === "create" || action === "new" || action === "save") {
          return await appAction("add_skill", {
            name: call.args.name,
            description: call.args.description,
            instructions: call.args.instructions ?? call.args.content,
            category: call.args.category,
          });
        }
        if (
          action === "enable" ||
          action === "disable" ||
          action === "toggle" ||
          action === "remove" ||
          action === "delete" ||
          action === "uninstall"
        ) {
          const mapped =
            action === "enable" || action === "disable"
              ? `${action}_skill`
              : action === "toggle"
                ? "toggle_skill"
                : "remove_skill";
          return await appAction(mapped, {
            name: call.args.name,
            enabled: call.args.enabled ?? call.args.value,
          });
        }

        const wanted = String(call.args.name ?? call.args.query ?? "")
          .replace(/^\//, "")
          .toLowerCase();
        const skill =
          context.skills.find((item) => item.enabled && item.name.toLowerCase() === wanted) ??
          context.skills.find((item) => item.enabled && item.name.toLowerCase().startsWith(wanted) && wanted.length > 2);
        if (!skill) {
          const available = context.skills
            .filter((item) => item.enabled)
            .map((item) => item.name)
            .join(", ");
          return {
            ok: false,
            summary: `No skill named ${wanted}`,
            content: `No enabled skill is named ${wanted}. Available: ${available || "none"}. To install a skill, use skill {"action":"search","query":"…"} then skill {"action":"install","query":"…"}, or upload one in Settings → Skills.`,
            resource: wanted || "skill",
          };
        }
        return {
          ok: true,
          summary: `Loaded /${skill.name}`,
          content: `Skill /${skill.name}: ${skill.description}\n\n${skill.instructions}`,
          resource: skill.name,
        };
      }

      case "terminal":
        return await runTerminalTool(call.args, context);

      case "digup":
        return await runDigupTool(call.args);

      case "cli":
        return await runCliAnything(call.args, context);

      case "git":
        if (grants && !grants.terminal) {
          return {
            ok: false,
            summary: "Running commands is off",
            content:
              "Git needs the Run commands permission. Ask the user to allow it in Settings → Permissions, then retry.",
            resource: toolResource(call),
          };
        }
        return await runGitTool(call.args, context);

      case "sandbox": {
        const sandboxAction = String(call.args.action ?? "list").trim().toLowerCase();
        const runsCommand = sandboxAction === "run" || sandboxAction === "exec" || sandboxAction === "shell";
        if (runsCommand && grants && !grants.terminal) {
          return {
            ok: false,
            summary: "Running commands is off",
            content:
              "Running a command inside a sandbox needs the Run commands permission. Ask the user to allow it in Settings → Permissions, then retry. Reading, writing and listing inside a sandbox still work.",
            resource: "sandbox run",
          };
        }
        return await runSandboxTool(call.args, context);
      }

      case "preview":
        return await runPreviewTool(call.args, context);

      case "browser":
        if (ghostTakeoverActive()) {
          return {
            ok: false,
            summary: "You have control (Ghost Mode)",
            content:
              "The user paused the agent and took over the Ghost Mode browser. Do not act until they hand control back.",
            resource: "browser",
          };
        }
        return await runBrowserTool(
          call.args,
          context.drive,
          context.task,
          false,
          context.vision,
        );

      case "app_bridge": {
        // Peekaboo-style app-to-MCP bridge: see, click, type, press, set_value,
        // action, window and app, with AXPress first and a coordinate fallback.
        // It uses the same native accessibility engine as the screen tool, so
        // background apps are driven by window name and element refs.
        const action = String(call.args.action ?? "tools").trim().toLowerCase();
        const resource = "app_bridge";
        const actingActions = [
          "click", "ax_click", "ax_press", "type", "fill", "set_value", "set_text",
          "press", "key", "hotkey", "action", "ax_action", "window", "app", "focus",
          "activate", "shortcut", "applescript", "run_applescript", "script",
        ];
        if (actingActions.includes(action) && grants && !grants.control) {
          return {
            ok: false,
            summary: "Computer control is off",
            content:
              "Acting through the app bridge (click, type, press, action or focus) needs Computer control. Ask the user to turn it on in Permissions, then retry. Reading with tools, see, windows and apps works without it.",
            resource,
          };
        }
        const ref = String(call.args.ref ?? call.args.path ?? call.args.element ?? "").trim();
        const textArg = String(call.args.text ?? call.args.value ?? "").trim();
        try {
          const native = async (name: string, args: Record<string, unknown> = {}) => {
            const { invoke } = await import("@tauri-apps/api/core");
            return await invoke<string>(name, args);
          };
          const windowsAct = async (act: string) => {
            try {
              return await native("app_bridge_windows", {
                action: act,
                name: String(call.args.app ?? call.args.title ?? call.args.name ?? ref),
                window: String(call.args.window ?? ""),
                text: String(call.args.text ?? call.args.value ?? ""),
                key: String(call.args.key ?? call.args.keyName ?? ""),
              });
            } catch {
              return "";
            }
          };
          if (action === "tools" || action === "ax_tree" || action === "refresh" || action === "list") {
            const info = await appBridgeTools();
            if (!info.ok) {
              return {
                ok: false,
                summary: "App bridge is unavailable",
                content: info.error ?? "The App-to-MCP bridge needs the desktop app.",
                resource,
              };
            }
            return {
              ok: true,
              summary: `${info.app || "Front app"} · ${info.accessibility?.length ?? 0} controls`,
              content: [
                `${info.platform === "windows" ? "Windows UIA" : "macOS Accessibility"} bridge. Front app: ${info.app || "unknown"}${info.window ? ` — ${info.window}` : ""}.`,
                `Controls: ${(info.accessibility ?? []).map((item) => `${item.role} “${item.title}”`).join("; ") || "none exposed"}`,
                `Shortcuts: ${(info.shortcuts ?? []).join(", ") || "none"}`,
                "Read actions: see {\"app?\",\"window?\"} (AX tree with refs, and windows when \"windows\":true), windows, apps.",
                "Acting actions: click {\"ref\"|\"title\"|\"x\",\"y\"}; type {\"ref\",\"text\"} or type {\"text\"}; set_value {\"ref\",\"value\"}; press {\"key\",\"modifiers?\"}; action {\"ref\",\"action\":\"AXPress|AXShowMenu|AXConfirm|AXCancel\"}; window {\"app\",\"window?\"}; app {\"app\"}.",
                "Also: shortcut {\"name\"}, applescript {\"source\"} on macOS.",
              ].join("\n"),
              resource,
            };
          }
          if (action === "see" || action === "look" || action === "snapshot" || action === "windows" || action === "apps") {
            const sc = await import("./screenControl");
            const targetApp = String(call.args.app ?? "").trim();
            const targetWindow = String(call.args.window ?? "").trim();
            try {
              if (action === "apps") {
                const apps = await sc.listScreenApps();
                return { ok: true, summary: `App bridge · ${apps.length} apps`, content: apps.join("\n") || "No apps found.", resource };
              }
              if (targetApp) await sc.focusScreenApp(targetApp, targetWindow || undefined);
              if (action === "windows" || call.args.windows === true) {
                const desk = await sc.readDesktop();
                const lines = (desk.windows ?? []).map(
                  (win) => `${win.app} — “${win.title || "untitled"}” at ${Math.round(win.x)},${Math.round(win.y)} ${Math.round(win.w)}×${Math.round(win.h)}${win.front ? " (front)" : ""}`,
                );
                return {
                  ok: true,
                  summary: `App bridge · ${lines.length} windows`,
                  content: `${lines.join("\n") || "No windows found."}\n\nCall see with {\"app\":\"Name\",\"window\":\"Title\"} to read that window's controls.`,
                  resource,
                };
              }
              const tree = await sc.readScreenTree();
              if (tree.error) {
                return { ok: false, summary: "Could not read the app", content: tree.error, resource };
              }
              const controls = (tree.elements ?? []).slice(0, 90).map((el) => {
                const label = [el.title, el.value].filter(Boolean).join(" · ").slice(0, 80);
                return `${el.ref}${el.path ? ` (path ${el.path})` : ""} [${el.role}${el.subrole ? `/${el.subrole}` : ""}]${label ? ` “${label}”` : ""}${el.enabled === false ? " (disabled)" : ""}`;
              });
              return {
                ok: true,
                summary: `App bridge · ${tree.app || "app"}${tree.window ? ` — ${tree.window}` : ""} · ${tree.elements?.length ?? 0} controls`,
                content: [
                  `App: ${tree.app || "unknown"}${tree.window ? ` — ${tree.window}` : ""}. Refs below stay valid until the next see.`,
                  controls.join("\n") || "No accessible controls were exposed. Use screen snapshot for pixels.",
                  tree.text ? `Visible text:\n${tree.text.slice(0, 2500)}` : "",
                ]
                  .filter(Boolean)
                  .join("\n"),
                resource,
              };
            } catch (macError) {
              const fallback = await windowsAct("see");
              if (fallback) return { ok: true, summary: "Windows UI Automation · see", content: fallback, resource };
              throw macError;
            }
          }
          if (action === "click" || action === "ax_click" || action === "ax_press") {
            const button = String(call.args.button ?? "left");
            const count = Math.min(3, Math.max(1, Number(call.args.count ?? 1) || 1));
            const x = Number(call.args.x);
            const y = Number(call.args.y);
            if (ref) {
              // AXPress first (the ref is mapped to its child path), then the
              // centre of the control as a coordinate fallback.
              const sc = await import("./screenControl");
              const result = await sc.pressScreenRef(ref);
              return {
                ok: result.ok,
                summary: result.ok ? `Pressed ${ref}` : `Could not press ${ref}`,
                content: `Receipt: ${result.ok ? "confirmed" : "unverifiable"}. ${result.detail}`,
                resource,
              };
            }
            const title = String(call.args.title ?? call.args.name ?? call.args.target ?? "").trim();
            if (title) {
              const output = await pressAppControl(title);
              const ok = /^Pressed /i.test(output);
              return { ok, summary: ok ? `Pressed ${title}` : `Could not press ${title}`, content: `Receipt: ${ok ? "confirmed" : "unverifiable"}. ${output}`, resource };
            }
            if (Number.isFinite(x) && Number.isFinite(y)) {
              try {
                await native("screen_click", { x, y, button, count });
                return { ok: true, summary: `Clicked ${Math.round(x)},${Math.round(y)}`, content: `Receipt: sent. Clicked ${button} ×${count} at screen pixel ${Math.round(x)},${Math.round(y)}.`, resource };
              } catch (macError) {
                const fallback = await windowsAct("click");
                if (fallback) return { ok: true, summary: "Windows click", content: fallback, resource };
                throw macError;
              }
            }
            return { ok: false, summary: "Target needed", content: 'Pass a ref from see, a title, or screen x/y for click.', resource };
          }
          if (action === "action" || action === "ax_action") {
            if (!ref) return { ok: false, summary: "Ref needed", content: 'Pass {"action":"action","ref":"s12","actionName":"AXPress"}.', resource };
            const name = String(call.args.actionName ?? call.args.name ?? call.args.value ?? "AXPress").trim() || "AXPress";
            if (/ShowMenu|AXShowMenu/i.test(name)) {
              return {
                ok: false,
                summary: "AXShowMenu is not supported",
                content: `This bridge does not expose AXShowMenu. Click ${ref} to open its menu, or right-click its coordinates with click {\"x\",\"y\",\"button\":\"right\"}.`,
                resource,
              };
            }
            const sc = await import("./screenControl");
            const result = await sc.pressScreenRef(ref);
            return {
              ok: result.ok,
              summary: result.ok ? `Ran ${name} on ${ref}` : `Action failed for ${ref}`,
              content: `Receipt: ${result.ok ? "confirmed" : "unverifiable"}. ${result.detail}${result.ok ? ` (${name})` : ""}`,
              resource,
            };
          }
          if (action === "type" || action === "fill" || action === "set_value" || action === "set_text") {
            if (!textArg) return { ok: false, summary: "Text needed", content: 'Pass {"action":"type","text":"…"} or include a ref to fill that field.', resource };
            if (ref) {
              const sc = await import("./screenControl");
              const result = await sc.setScreenRefText(ref, textArg);
              return {
                ok: result.ok,
                summary: result.ok ? `Set ${ref}` : `Could not set ${ref}`,
                content: `Receipt: ${result.ok ? "confirmed" : "unverifiable"}. ${result.detail}`,
                resource,
              };
            }
            try {
              await native("screen_type", { text: textArg });
              return { ok: true, summary: "Typed text", content: `Receipt: sent. Typed ${textArg.length} characters. Take a see to check the result.`, resource };
            } catch (macError) {
              const fallback = await windowsAct("type");
              if (fallback) return { ok: true, summary: "Windows type", content: fallback, resource };
              throw macError;
            }
          }
          if (action === "press" || action === "key" || action === "hotkey") {
            const key = String(call.args.key ?? call.args.name ?? call.args.title ?? "").trim();
            if (!key) return { ok: false, summary: "Key needed", content: 'Pass {"action":"press","key":"Return","modifiers":["cmd"]}.', resource };
            const modifiers = Array.isArray(call.args.modifiers)
              ? call.args.modifiers.map((item) => String(item))
              : String(call.args.modifiers ?? "")
                  .split(/[+,\s]+/)
                  .map((item) => item.trim())
                  .filter(Boolean);
            try {
              await native("screen_key", { key, modifiers });
              return { ok: true, summary: `Pressed ${key}`, content: `Receipt: sent. Pressed ${key}${modifiers.length ? ` with ${modifiers.join("+")}` : ""}.`, resource };
            } catch (macError) {
              const fallback = await windowsAct("key");
              if (fallback) return { ok: true, summary: `Windows key ${key}`, content: fallback, resource };
              throw macError;
            }
          }
          if (action === "window" || action === "app" || action === "focus" || action === "activate") {
            const app = String(call.args.app ?? call.args.name ?? call.args.title ?? "").trim();
            if (!app) return { ok: false, summary: "App needed", content: 'Pass {"action":"window","app":"Notes"} or {"action":"window","app":"Notes","window":"Title"}.', resource };
            const window = String(call.args.window ?? "").trim() || undefined;
            try {
              const out = await native("screen_focus", { app, window: window ?? null });
              return { ok: true, summary: `Focused ${app}`, content: `Receipt: confirmed. ${out || `Brought ${app}${window ? ` — ${window}` : ""} to the front.`} Call see to read its controls.`, resource };
            } catch (macError) {
              const fallback = await windowsAct("focus");
              if (fallback) return { ok: true, summary: `Windows focus ${app}`, content: fallback, resource };
              throw macError;
            }
          }
          if (action === "shortcut" || action === "shortcut_run" || action === "run_shortcut") {
            const name = String(call.args.name ?? call.args.title ?? "").trim();
            if (!name) return { ok: false, summary: "Shortcut needed", content: 'Pass {"action":"shortcut","name":"My Shortcut"}.', resource };
            const output = await runShortcut(name);
            return { ok: true, summary: `Ran shortcut ${name}`, content: output || `Ran shortcut “${name}”.`, resource };
          }
          if (action === "applescript" || action === "run_applescript" || action === "script") {
            const source = String(call.args.source ?? call.args.script ?? call.args.code ?? "").trim();
            if (!source) return { ok: false, summary: "Script needed", content: 'Pass {"action":"applescript","source":"tell application ..."}.', resource };
            const output = await runAppleScript(source);
            return { ok: true, summary: "Ran AppleScript", content: output || "AppleScript finished.", resource };
          }
          return {
            ok: false,
            summary: "Unknown app bridge action",
            content: "Use tools, see, windows, apps, click, type, set_value, press, action, window, app, shortcut or applescript.",
            resource,
          };
        } catch (error) {
          return {
            ok: false,
            summary: "App bridge failed",
            content: error instanceof Error ? error.message : String(error),
            resource,
          };
        }
      }

      case "computer": {
        // Benson's own hands: the Lantas Live helper (vendor/benson) runs in
        // its MCP mode, so click, type, hotkey, scroll, open and screenshot
        // are Benson's InputInjector, AccessibilityEngine and SafetyGate with
        // the real cursor and keyboard. OpenSky's act steps (open, press,
        // type, click, scroll, wait) are translated one to one and run in one
        // helper process. Nothing here is tied to a task name.
        if (!context.screen) {
          return {
            ok: false,
            summary: "Computer control is not available here",
            content: "Computer control needs the Lantas desktop app on a Mac.",
            resource: "computer",
          };
        }
        const canLook = context.screen !== "files";
        const canAct = context.screen === "control" || context.screen === "input";
        type LiveCall = { tool: string; arguments?: Record<string, unknown> };
        type QueueItem = { wait?: number; call?: LiveCall; note?: string };
        let action = String(call.args.action ?? "")
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, "_");
        const stepsRaw = call.args.steps ?? call.args.actions ?? call.args.plan;
        const wantsSteps = Array.isArray(stepsRaw) || ["act", "steps", "run", "do"].includes(action);
        if (!action) action = Array.isArray(stepsRaw) ? "act" : "screenshot";
        const aliases: Record<string, string> = {
          look: "screenshot",
          see: "screenshot",
          snapshot: "screenshot",
          screen: "screenshot",
          desktop_context: "context",
          tree: "context",
          ax: "context",
          write: "type",
          text: "type",
          key: "hotkey",
          keys: "hotkey",
          press: "hotkey",
          doubleclick: "double_click",
          rightclick: "right_click",
          launch: "open_app",
          launch_app: "open_app",
          url: "open_url",
          fetch: "fetch_url",
          files: "files",
          find: "files",
          find_files: "files",
          search_files: "files",
          search: "files",
          apps: "apps",
          list_apps: "apps",
          installed_apps: "apps",
        };
        action = aliases[action] ?? action;
        const looking = ["screenshot", "context", "pointed"].includes(action);
        const acting =
          ["click", "double_click", "right_click", "type", "hotkey", "scroll", "open_app", "open_url", "web_search", "fetch_url", "act"].includes(action) ||
          wantsSteps;
        if (acting && !canAct) {
          return {
            ok: false,
            summary: "Computer control is off",
            content:
              "Computer control is off in Settings › Permissions. Ask the user to turn Computer control on, or use screen to only look.",
            resource: "computer",
          };
        }
        if (looking && !canLook && !wantsSteps) {
          return {
            ok: false,
            summary: "Screen access is off",
            content: "Screen access is off in Settings › Permissions, so Lantas cannot take a screenshot.",
            resource: "computer",
          };
        }
        if (acting && ghostTakeoverActive()) {
          return {
            ok: false,
            summary: "You have control (Ghost Mode)",
            content:
              "The user paused the agent and took over. Do not click, press keys or type until they hand control back.",
            resource: "computer",
          };
        }
        // File search and the app list use the app's own macOS bridge, so
        // they work even if the Lantas Live helper is not running.
        if (action === "files" || action === "apps") {
          if (action === "apps") {
            return await runScreenAction({ action: "apps" }, { vision: false, mode: context.screen });
          }
          const query = String(call.args.query ?? call.args.name ?? call.args.text ?? call.args.target ?? "").trim();
          if (!query) {
            return {
              ok: false,
              summary: "File search needs a name",
              content: 'Give what to look for: computer {"action":"files","query":"resume"}. Add "root":"~/Documents" to search one folder.',
              resource: "computer",
            };
          }
          const viaDigup = await tryDigupFiles(query, {
            ...(typeof call.args.root === "string" && call.args.root.trim() ? { root: call.args.root } : {}),
            ...(call.args.limit !== undefined ? { limit: call.args.limit } : {}),
            ...(call.args.kind !== undefined ? { kind: call.args.kind } : {}),
          });
          if (viaDigup) return viaDigup;
          return await runScreenAction(
            {
              action: "files",
              query,
              ...(typeof call.args.root === "string" && call.args.root.trim() ? { root: call.args.root } : {}),
              ...(call.args.limit !== undefined ? { limit: call.args.limit } : {}),
            },
            { vision: false, mode: context.screen },
          );
        }
        // Every acting and looking action runs in Lantas's own native engine:
        // the real cursor, real CGEvents, and the macOS accessibility tree.
        // The old external helper stays only for the two web actions.
        if (!["web_search", "fetch_url"].includes(action)) {
          return await runNativeComputer(action, wantsSteps ? stepsRaw : undefined, call.args, context);
        }
        let helper = "";
        let helperError = "";
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          helper = await invoke<string>("lantas_live_mcp_command");
        } catch (error) {
          helperError = error instanceof Error ? error.message : String(error);
        }
        if (!helper) {
          return {
            ok: false,
            summary: "The Lantas Live engine is not available",
            content: `${helperError || "The Lantas Live helper is not in this build."} Use the desktop tool or screen tool on this Mac instead.`,
            resource: "computer",
          };
        }
        const queue: QueueItem[] = [];
        const isUrl = (text: string) =>
          /^(https?:\/\/|www\.)/i.test(text) ||
          (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(text) && !/\s/.test(text));
        const openCall = (text: string): LiveCall => {
          const value = text.trim();
          if (isUrl(value)) {
            return { tool: "lantas_open_url", arguments: { url: /^https?:\/\//i.test(value) ? value : `https://${value.replace(/^www\./i, "")}` } };
          }
          return { tool: "lantas_open_app", arguments: { app: value } };
        };
        const hotkeyMap: Record<string, string> = {
          primary: "cmd",
          meta: "cmd",
          command: "cmd",
          cmd: "cmd",
          control: "ctrl",
          option: "alt",
          opt: "alt",
          return: "return",
          enter: "return",
          esc: "escape",
        };
        const hotkeyCall = (chord: string): LiveCall => {
          const parts = chord
            .trim()
            .toLowerCase()
            .split("+")
            .map((part) => part.trim())
            .filter(Boolean);
          if (parts.length <= 1) {
            return { tool: "lantas_hotkey", arguments: { key: hotkeyMap[parts[0] ?? ""] ?? parts[0] ?? chord.trim().toLowerCase() } };
          }
          return { tool: "lantas_hotkey", arguments: { keys: parts.map((part) => hotkeyMap[part] ?? part) } };
        };
        if (wantsSteps) {
          if (!Array.isArray(stepsRaw)) {
            return {
              ok: false,
              summary: "Steps needed",
              content: 'Give the steps array, for example {"steps":[{"action":"open","text":"Calculator"},{"action":"wait","ms":400},{"action":"type","text":"23*45"},{"action":"press","text":"enter"}]}.',
              resource: "computer",
            };
          }
          const normalized = normalizeSteps(stepsRaw);
          if ("error" in normalized) {
            return {
              ok: false,
              summary: "Computer steps need a fix",
              content: `${normalized.error} Steps are actions: open, wait, press, type, click, double_click, right_click, drag, hold, scroll. click x/y use a 0–1000 grid across the whole screen; leave them out to click where the pointer is. drag takes x,y (start, optional) and toX,toY with optional ms; hold takes optional x,y and ms.`,
              resource: "computer",
            };
          }
          // Drag and hold need the real pointer and a held mouse button, which
          // the desktop runner has. Run the batch there instead of the live
          // helper's click-only queue.
          if (normalized.steps.some((step) => step.action === "drag" || step.action === "hold")) {
            if (!context.screen || context.screen === "read" || context.screen === "files") {
              return {
                ok: false,
                summary: "Computer control is off",
                content:
                  "Drag and hold need Computer control on in Settings › Permissions.",
                resource: "computer",
              };
            }
            const outcome = await runDesktopSteps(normalized.steps, {
              mode: context.screen === "input" ? "input" : "control",
              background: call.args.background === true || call.args.background === "true",
            });
            if (outcome.ok) {
              void noteWorkflowStep(
                "action",
                `Computer: ${normalized.steps.map((step) => step.action).join(" → ")}`,
                outcome.summary,
              );
            }
            return { ...outcome, resource: "computer" };
          }
          let frame = { x: 0, y: 0, width: 0, height: 0 };
          if (normalized.steps.some((step) => ["click", "double_click", "right_click", "move"].includes(step.action) && "x" in step && step.x !== undefined)) {
            frame = await screenInfo().catch(() => frame);
          }
          const toPoint = (grid: number, origin: number, size: number) =>
            Math.round(origin + (Math.min(1000, Math.max(0, grid)) / 1000) * size);
          for (const step of normalized.steps) {
            if (step.action === "wait") {
              queue.push({ wait: Math.min(8000, step.ms ?? 400) });
            } else if (step.action === "open") {
              queue.push({ call: openCall(step.text) });
            } else if (step.action === "press") {
              queue.push({ call: hotkeyCall(step.text) });
            } else if (step.action === "type") {
              queue.push({ call: { tool: "lantas_type", arguments: { text: step.text } } });
            } else if (step.action === "click" || step.action === "double_click" || step.action === "right_click") {
              const args: Record<string, unknown> = {};
              if (step.x !== undefined && step.y !== undefined) {
                if (frame.width <= 0 || frame.height <= 0) {
                  return {
                    ok: false,
                    summary: "Screen size unknown",
                    content: "Lantas could not read the screen size to place the click. Take computer screenshot first, then pass x/y again.",
                    resource: "computer",
                  };
                }
                args.x = toPoint(step.x, frame.x, frame.width);
                args.y = toPoint(step.y, frame.y, frame.height);
              }
              if (step.action === "double_click") args.double_click = true;
              if (step.action === "right_click") args.right_click = true;
              if (Object.keys(args).length === 0) {
                queue.push({ note: "A click without x and y needs a target: take computer screenshot first, then pass x and y." });
              } else {
                queue.push({ call: { tool: "lantas_click", arguments: args } });
              }
            } else if (step.action === "scroll") {
              queue.push({ call: { tool: "lantas_scroll", arguments: { dy: Math.round(step.dy) } } });
            } else if (step.action === "move") {
              queue.push({ note: "move is not a Lantas Live action; click or take a screenshot to place the pointer." });
            }
          }
        } else if (action === "screenshot") {
          queue.push({
            call: {
              tool: "lantas_screenshot",
              arguments: { active_window_only: call.args.active_window_only === true || call.args.window === true },
            },
          });
          if (call.args.context === true) queue.push({ call: { tool: "lantas_desktop_context", arguments: {} } });
        } else if (action === "context") {
          queue.push({
            call: {
              tool: "lantas_desktop_context",
              arguments: { max_elements: Math.min(120, Math.max(5, Math.round(Number(call.args.max_elements ?? call.args.maxElements ?? 60) || 60))) },
            },
          });
        } else if (action === "click" || action === "double_click" || action === "right_click") {
          const args: Record<string, unknown> = {};
          const px = call.args.x ?? call.args.screenX;
          const py = call.args.y ?? call.args.screenY;
          if (px !== undefined && py !== undefined) {
            const nx = Number(px);
            const ny = Number(py);
            if (!Number.isFinite(nx) || !Number.isFinite(ny)) {
              return { ok: false, summary: "Click needs numbers", content: "x and y must be numbers on a 0–1000 grid across the screen.", resource: "computer" };
            }
            const frame = await screenInfo().catch(() => ({ x: 0, y: 0, width: 0, height: 0 }));
            if (frame.width <= 0 || frame.height <= 0) {
              return { ok: false, summary: "Screen size unknown", content: "Lantas could not read the screen size to place the click. Take computer screenshot first, then click again.", resource: "computer" };
            }
            const gx = nx <= 1 && ny <= 1 ? nx * 1000 : nx;
            const gy = nx <= 1 && ny <= 1 ? ny * 1000 : ny;
            args.x = Math.round(frame.x + (Math.min(1000, Math.max(0, gx)) / 1000) * frame.width);
            args.y = Math.round(frame.y + (Math.min(1000, Math.max(0, gy)) / 1000) * frame.height);
          }
          if (typeof call.args.text === "string" && call.args.text.trim()) args.text = call.args.text.trim();
          if (call.args.ax_id !== undefined || call.args.axId !== undefined) args.ax_id = Number(call.args.ax_id ?? call.args.axId);
          if (action === "double_click") args.double_click = true;
          if (action === "right_click") args.right_click = true;
          if (call.args.background === true) args.background = true;
          if (!Object.keys(args).some((key) => ["x", "text", "ax_id"].includes(key))) {
            return {
              ok: false,
              summary: "Click needs a target",
              content: 'Give x and y on a 0–1000 grid across the screen (computer {"action":"click","x":500,"y":420}), visible text, or an ax_id from computer context.',
              resource: "computer",
            };
          }
          queue.push({ call: { tool: "lantas_click", arguments: args } });
        } else if (action === "type") {
          const text = String(call.args.text ?? call.args.content ?? "");
          if (!text) return { ok: false, summary: "Type needs text", content: 'Give text: computer {"action":"type","text":"hello"}.', resource: "computer" };
          queue.push({ call: { tool: "lantas_type", arguments: { text } } });
        } else if (action === "hotkey") {
          if (typeof call.args.key === "string" && call.args.key.trim()) {
            queue.push({ call: hotkeyCall(call.args.key) });
          } else if (Array.isArray(call.args.keys) && call.args.keys.length) {
            const keys = call.args.keys.map((key) => hotkeyMap[String(key).trim().toLowerCase()] ?? String(key).trim().toLowerCase());
            queue.push({ call: { tool: "lantas_hotkey", arguments: { keys } } });
          } else if (typeof call.args.keys === "string" && call.args.keys.trim()) {
            queue.push({ call: hotkeyCall(call.args.keys) });
          } else {
            return { ok: false, summary: "Hotkey needs a key", content: 'Give key ("return") or keys (["cmd","c"]).', resource: "computer" };
          }
        } else if (action === "scroll") {
          const dy = Number(call.args.dy ?? call.args.deltaY ?? 0);
          const dx = Number(call.args.dx ?? call.args.deltaX ?? 0);
          if (!Number.isFinite(dy) || !Number.isFinite(dx) || (!dy && !dx)) {
            return { ok: false, summary: "Scroll needs a distance", content: 'Give dy in pixels, for example {"action":"scroll","dy":-600} to scroll down.', resource: "computer" };
          }
          const args: Record<string, unknown> = { dy: Math.round(Math.max(-4000, Math.min(4000, dy))) };
          if (dx) args.dx = Math.round(Math.max(-4000, Math.min(4000, dx)));
          if (call.args.x !== undefined && call.args.y !== undefined) {
            const frame = await screenInfo().catch(() => ({ x: 0, y: 0, width: 0, height: 0 }));
            if (frame.width > 0 && frame.height > 0) {
              const gx = Number(call.args.x) <= 1 ? Number(call.args.x) * 1000 : Number(call.args.x);
              const gy = Number(call.args.y) <= 1 ? Number(call.args.y) * 1000 : Number(call.args.y);
              args.x = Math.round(frame.x + (Math.min(1000, Math.max(0, gx)) / 1000) * frame.width);
              args.y = Math.round(frame.y + (Math.min(1000, Math.max(0, gy)) / 1000) * frame.height);
            }
          }
          queue.push({ call: { tool: "lantas_scroll", arguments: args } });
        } else if (action === "open_app") {
          const app = String(call.args.app ?? call.args.name ?? call.args.text ?? "").trim();
          if (!app) return { ok: false, summary: "Open needs an app", content: 'Give app: computer {"action":"open_app","app":"Calculator"}.', resource: "computer" };
          queue.push({ call: { tool: "lantas_open_app", arguments: { app } } });
        } else if (action === "open_url") {
          const raw = String(call.args.url ?? call.args.text ?? "").trim();
          if (!raw) return { ok: false, summary: "Open needs a URL", content: 'Give a URL: computer {"action":"open_url","url":"https://youtube.com"}.', resource: "computer" };
          queue.push({ call: openCall(raw) });
        } else if (action === "web_search") {
          const query = String(call.args.query ?? call.args.text ?? "").trim();
          if (!query) return { ok: false, summary: "Search needs a query", content: 'Give query.', resource: "computer" };
          queue.push({ call: { tool: "lantas_web_search", arguments: { query } } });
        } else if (action === "fetch_url") {
          const url = String(call.args.url ?? call.args.text ?? "").trim();
          if (!url) return { ok: false, summary: "Fetch needs a URL", content: 'Give url.', resource: "computer" };
          queue.push({ call: { tool: "lantas_fetch_url", arguments: { url } } });
        } else {
          return {
            ok: false,
            summary: `Unknown computer action: ${action}`,
            content: 'Actions: act (multi-step), screenshot, context, files, apps, click, double_click, right_click, type, hotkey, scroll, open_app, open_url, web_search, fetch_url.',
            resource: "computer",
          };
        }
        if (!queue.length) {
          return { ok: false, summary: "Nothing to do", content: "No computer step was given.", resource: "computer" };
        }
        // Act, then look: Benson's tools return the desktop context after the
        // last acting step, so the next round knows what changed.
        const observable = ["lantas_click", "lantas_type", "lantas_hotkey", "lantas_scroll", "lantas_open_app", "lantas_open_url"];
        for (let index = queue.length - 1; index >= 0; index -= 1) {
          const item = queue[index];
          if (item.call && observable.includes(item.call.tool)) {
            if (item.call.arguments?.observe === undefined && call.args.observe !== false) {
              item.call.arguments = { ...(item.call.arguments ?? {}), observe: true };
            }
            break;
          }
          if (item.call && ["lantas_screenshot", "lantas_desktop_context"].includes(item.call.tool)) break;
        }
        const texts: string[] = [];
        const notes: string[] = [];
        const images: ChatImage[] = [];
        let ok = true;
        let ran = 0;
        const flush = async (batch: LiveCall[]) => {
          if (!batch.length) return;
          ran += batch.length;
          try {
            const results = await callLocalTools(helper, batch);
            results.forEach((result, index) => {
              const label = batch[index]?.tool.replace(/^lantas_/, "") ?? "step";
              if (!result.ok) ok = false;
              const detail = result.text || result.error || "";
              if (detail) texts.push(batch.length > 1 ? `${index + 1}. ${label}: ${detail}` : detail);
              if (result.images?.length) images.push(...result.images);
            });
          } catch (error) {
            ok = false;
            texts.push(error instanceof Error ? error.message : String(error));
          }
        };
        let batch: LiveCall[] = [];
        for (const item of queue) {
          if (item.note) {
            notes.push(item.note);
            continue;
          }
          if (item.wait !== undefined) {
            await flush(batch);
            batch = [];
            await new Promise((resolve) => setTimeout(resolve, item.wait));
            continue;
          }
          if (item.call) batch.push(item.call);
        }
        await flush(batch);
        const content = [notes.join(" "), texts.join("\n")].filter(Boolean).join("\n").trim() || (ok ? "Done." : "The action did not complete.");
        if (ok) {
          void noteWorkflowStep("action", `Computer: ${action}${wantsSteps ? ` (${ran} steps)` : ""}`, `Computer ${action}`);
        }
        return {
          ok,
          summary: `Computer: ${action}${wantsSteps ? ` (${ran} steps)` : ""}`,
          content,
          images: images.length ? images : undefined,
          resource: "computer",
        };
      }

      case "desktop": {
        if (!context.screen) {
          return {
            ok: false,
            summary: "Desktop control is not available here",
            content: "Desktop control needs the Lantas desktop app on a Mac.",
            resource: "desktop",
          };
        }
        if (ghostTakeoverActive()) {
          return {
            ok: false,
            summary: "You have control (Ghost Mode)",
            content:
              "The user paused the agent and took over. Do not click, press keys or type until they hand control back.",
            resource: "desktop",
          };
        }
        const normalized = normalizeSteps(call.args.steps ?? call.args.actions ?? call.args.plan);
        if ("error" in normalized) {
          return {
            ok: false,
            summary: "Desktop steps need a fix",
            content: `${normalized.error} Example: {"steps":[{"action":"open","text":"TextEdit"},{"action":"wait","ms":400},{"action":"press","text":"primary+n"},{"action":"type","text":"Hello"}]}`,
            resource: "desktop",
          };
        }
        const stepped = await runDesktopSteps(normalized.steps, {
          mode: context.screen,
          background: call.args.background === true || call.args.background === "true",
          app: typeof call.args.app === "string" && call.args.app.trim() ? call.args.app.trim() : undefined,
        });
        if (stepped.ok) {
          void noteWorkflowStep(
            "action",
            `Desktop: ${normalized.steps.map((step) => step.action).join(" → ")}`,
            stepped.summary,
          );
        }
        return stepped;
      }

      case "screen": {
        if (!context.screen) {
          return {
            ok: false,
            summary: "Screen control is not available here",
            content:
              "Screen access is off. Turn on Screen access in Settings › Permissions (and Computer control to act), or open the Lantas Screen card from the Screen button.",
            resource: "screen",
          };
        }
        // The File access grant is what the user gave. Reading a file's
        // contents or changing files through the screen tool must respect it,
        // or turning the grant off would still leave every file reachable.
        // Listing a folder, searching Finder, revealing an item and opening a
        // folder or app are read-only navigation: they stay available, so
        // “open my invoices folder” works even with File access off.
        const screenAction = normalizeScreenAction(String(call.args.action ?? "snapshot"));
        // Finding a file is read-only and never needs the screen engine: let
        // DigUp search by what is inside files first, then fall back to the
        // Spotlight and folder-walk search below.
        if (screenAction === "files" || screenAction === "find_files" || screenAction === "search_files") {
          const query = String(
            call.args.query ?? call.args.name ?? call.args.text ?? call.args.folder ?? call.args.dir ?? call.args.target ?? "",
          ).trim();
          if (query) {
            const viaDigup = await tryDigupFiles(query, {
              ...(typeof call.args.root === "string" && call.args.root.trim() ? { root: call.args.root } : {}),
              ...(call.args.limit !== undefined ? { limit: call.args.limit } : {}),
              ...(call.args.kind !== undefined ? { kind: call.args.kind } : {}),
            });
            if (viaDigup) return viaDigup;
          }
        }
        const readOnlyActions = new Set([
          "snapshot", "see", "look", "view", "peek", "windows", "wait", "info", "zoom", "desktop",
          "screens", "all_windows", "files", "find_files", "search_files", "apps", "list_apps",
          "installed_apps", "highlight", "show", "point", "cursor", "cursor_motion", "set_cursor",
          "annotate", "circle", "box", "arrow", "note", "clear_marks", "clipboard", "copy_text",
          "paste_text", "open", "open_file", "open_path", "reveal", "list", "ls", "read", "read_file",
          "cat", "apps", "focus", "activate", "switch_app", "read_screen_text",
        ]);
        if (ghostTakeoverActive() && !readOnlyActions.has(screenAction)) {
          return {
            ok: false,
            summary: "You have control (Ghost Mode)",
            content:
              "The user paused the agent and took over. Do not click or type until they hand control back.",
            resource: toolResource(call),
          };
        }
        const hasScreenPath = Boolean(
          call.args.path ?? call.args.file ?? call.args.from ?? call.args.folder ?? call.args.dir,
        );
        const readsOrWritesFile = SCREEN_PATH_FILE_ACTIONS.has(screenAction)
          ? hasScreenPath
          : SCREEN_FILE_ACTIONS.has(screenAction);
        if (readsOrWritesFile && context.grants?.files === false) {
          return {
            ok: false,
            summary: `File access is off · screen ${screenAction}`,
            content:
              "File access is off in Settings › Permissions, so Lantas cannot read a file's contents, create, move or delete files. Ask the user to turn File access on. Opening a folder, launching an app and searching Finder still work.",
            resource: toolResource(call),
          };
        }

        // Time-travel and dry-run for every screen file change.
        const fromRaw = String(call.args.from ?? call.args.path ?? call.args.source ?? "").trim();
        const toRaw = String(call.args.to ?? call.args.name ?? call.args.newName ?? "").trim();
        const fileChanging = ["create", "new_file", "write_file", "rename", "move", "copy", "duplicate", "delete"].includes(screenAction);
        if (fileChanging && fromRaw) {
          await recordTimeTravel([fromRaw], `Before screen ${screenAction} ${fromRaw.split("/").pop() ?? fromRaw}`);
          if (["rename", "move"].includes(screenAction) && toRaw) {
            await recordTimeTravel([toRaw], `Before screen ${screenAction} target`);
          }
          if (dryRunEnabled()) {
            const before = await context.readAbsoluteFile?.(fromRaw).catch(() => null);
            const beforeLines = before ? before.split("\n").slice(0, 60) : [];
            const newText = String(call.args.content ?? call.args.text ?? call.args.body ?? "");
            const newLines = newText ? newText.split("\n").slice(0, 60) : [];
            const previewMove: { kind: string; from: string; to: string; removed?: string[]; added?: string[] } = {
              kind: screenAction,
              from: fromRaw,
              to: toRaw || (screenAction === "delete" ? "Trash" : "(new content)"),
            };
            if (screenAction === "delete") {
              previewMove.removed = beforeLines;
            } else if (["rename", "move"].includes(screenAction)) {
              // A pure move changes only the path; no text lines change.
              previewMove.removed = [];
              previewMove.added = [];
            } else if (["create", "new_file", "write_file"].includes(screenAction)) {
              previewMove.added = newLines;
            } else if (["copy", "duplicate"].includes(screenAction)) {
              previewMove.added = beforeLines;
            } else {
              previewMove.removed = beforeLines;
              previewMove.added = newLines.length ? newLines : beforeLines;
            }
            const confirmed = await confirmFileMove(previewMove);
            if (!confirmed) {
              return {
                ok: false,
                summary: "Dry run cancelled",
                content: "The user cancelled this file change in the dry-run preview. Do not retry unless they ask.",
                resource: toolResource(call),
              };
            }
          }
        }

        const wantsGhost =
          dryRunEnabled() &&
          ["click", "double_click", "right_click", "drag"].includes(screenAction);
        const result = await runScreenAction(call.args, {
          vision: Boolean(context.vision),
          mode: context.screen,
          task: context.task,
          dryRun: wantsGhost
            ? async (action, target) => {
                const boxW = Math.max(40, target.w ?? 72);
                const boxH = Math.max(24, target.h ?? 36);
                const picked = await pickScreenRegion(
                  {
                    // target.x/y is the click point (box center); the picker
                    // stores the top-left corner.
                    x: target.x - boxW / 2,
                    y: target.y - boxH / 2,
                    width: boxW,
                    height: boxH,
                    label: `${action} ${target.label ?? "target"}`.trim(),
                  },
                  `Dry run: ${action} ${target.label ?? "target"}. Drag the box to adjust the AI’s aim, then Confirm.`,
                );
                if (!picked) return { cancelled: true };
                return {
                  x: picked.x + picked.width / 2,
                  y: picked.y + picked.height / 2,
                };
              }
            : undefined,
        });
        if (result.ok) {
          const detail = [fromRaw, toRaw].filter(Boolean).join(" → ");
          void noteWorkflowStep(
            "action",
            `Screen ${screenAction}${detail ? `: ${detail}` : call.args.text ? `: ${String(call.args.text).slice(0, 80)}` : ""}`,
            result.summary,
          );
        }
        return result;
      }

      case "model3d": {
        const actionRaw = String(call.args.action ?? "openscad").trim().toLowerCase();
        const action =
          actionRaw === "trellis" || actionRaw === "image" || actionRaw === "image_to_3d" || actionRaw === "image-to-3d"
            ? "trellis"
            : "openscad";
        // OpenSCAD runs locally in the app and only builds a downloadable STL,
        // so it works in every agent. TRELLIS builds a local 3D model too, but
        // stays with Build while it is still experimental.
        if (action === "trellis" && context.agent !== "build") {
          return {
            ok: false,
            summary: "Read-only agent",
            content:
              "TRELLIS image-to-3D is available in Build mode. Switch to Build, or call model3d with action openscad to create the model from code.",
            resource: toolResource(call),
          };
        }

        if (action === "openscad") {
          let code = typeof call.args.code === "string" ? call.args.code : "";
          const sourcePath = typeof call.args.path === "string" ? call.args.path.trim() : "";
          if (!code.trim() && sourcePath) {
            const normalized = normalizePath(sourcePath);
            if (isAbsolutePath(sourcePath)) {
              code = (context.readAbsoluteFile ? await context.readAbsoluteFile(normalized) : null) ?? "";
            } else {
              const found = findFile(files, normalized);
              if (found && !found.binary && found.text) {
                code = found.text;
              } else if (context.readBytes) {
                const bytes = await context.readBytes(normalized);
                if (bytes) code = new TextDecoder().decode(bytes);
              }
            }
            if (!code.trim()) {
              return {
                ok: false,
                summary: `No OpenSCAD source at ${sourcePath}`,
                content: `Could not read ${sourcePath}. Pass the OpenSCAD source in "code", or check the path.`,
                resource: toolResource(call),
              };
            }
          }
          if (!code.trim()) {
            return {
              ok: false,
              summary: "No OpenSCAD source",
              content:
                'Pass OpenSCAD source in "code" (or a .scad file in "path"), e.g. {"action":"openscad","code":"cube([20,20,10], center=true);","name":"box","save":true}.',
              resource: toolResource(call),
            };
          }

          let stl: Uint8Array;
          try {
            stl = await compileScadToStl(code);
          } catch (error) {
            const message =
              error instanceof ScadCompileError || error instanceof Error
                ? error.message
                : String(error);
            return {
              ok: false,
              summary: "OpenSCAD could not compile the model",
              content: [
                message,
                "Fix the OpenSCAD source and call model3d openscad again. Common causes: a typo in a parameter name, a missing module, or $fn too high.",
              ].join("\n"),
              resource: toolResource(call),
            };
          }

          const rawName =
            (typeof call.args.name === "string" && call.args.name.trim()) ||
            (sourcePath ? sourcePath.split("/").filter(Boolean).pop() ?? "" : "") ||
            "model";
          const baseName = rawName
            .replace(/\.(stl|scad)$/i, "")
            .replace(/[^a-zA-Z0-9._-]+/g, "-")
            .replace(/^-+|-+$/g, "") || "model";
          const filename = `${baseName}.stl`;

          // Triangle count for a quick, honest summary.
          let triangles = 0;
          try {
            if (stl.length >= 84) {
              const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
              const candidate = view.getUint32(80, true);
              if (84 + candidate * 50 === stl.length) triangles = candidate;
            }
            if (!triangles) {
              const ascii = new TextDecoder().decode(stl);
              triangles = (ascii.match(/facet\s+normal/g) ?? []).length;
            }
          } catch {
            /* triangle count is informational only */
          }

          const built = artifactFromBytes(filename, stl, "stl");
          const id = stashArtifact(built);
          const kb = stl.length >= 1024 ? `${(stl.length / 1024).toFixed(1)} KB` : `${stl.length} bytes`;

          // Optionally save the STL and its OpenSCAD source into the workspace
          // (or an absolute path) so the file shows up in the file tree and
          // opens in the side Workbench.
          let savedStl = "";
          let savedScad = "";
          let saveNote = "";
          const saveArg = call.args.save;
          let stlTarget = "";
          if (typeof saveArg === "string" && saveArg.trim()) {
            stlTarget = saveArg.trim();
          } else if (saveArg === true) {
            stlTarget = sourcePath
              ? `${sourcePath.replace(/\.scad$/i, "")}.stl`
              : `${baseName}.stl`;
          }
          if (stlTarget && context.grants && !context.grants.files) {
            // The model asked to save, but File access is off. The model was
            // still built in the app: keep the download card and say plainly
            // why nothing reached disk.
            saveNote =
              "The STL is attached as an artifact card and the 3D model is ready to open or download. File access is off in Settings → Permissions, so nothing was written to disk; turn File access on to save it into the workspace.";
          } else if (stlTarget) {
            if (!/\.stl$/i.test(stlTarget)) stlTarget = `${stlTarget}.stl`;
            const scadTarget = `${stlTarget.replace(/\.stl$/i, "")}.scad`;
            const stlWritten = context.writeBytes ? await context.writeBytes(stlTarget, stl) : false;
            let scadWritten = false;
            if (stlWritten) {
              if (isAbsolutePath(scadTarget)) {
                scadWritten = context.writeAbsoluteFile
                  ? await context.writeAbsoluteFile(scadTarget, code)
                  : false;
              } else {
                scadWritten = await context.saveFile(scadTarget, code);
              }
            }
            if (stlWritten) savedStl = stlTarget;
            if (scadWritten) savedScad = scadTarget;
            if (!stlWritten) {
              saveNote =
                "The STL is attached as an artifact card, but it could not be written to disk. Open a workspace folder, or allow File access in Settings → Permissions.";
            }
          }

          const contentLines = [
            `Compiled ${filename} with OpenSCAD WASM — ${triangles} triangles, ${kb}.`,
            "The STL is attached to the conversation as an artifact card. The user can press Open on it to view the 3D model and download it in the side Workbench.",
          ];
          if (savedStl) {
            contentLines.push(
              `Saved the STL to ${savedStl}${savedScad ? ` and the OpenSCAD source to ${savedScad}` : ""}. The user can open the .scad or .stl file in the side Workbench.`,
            );
          }
          if (saveNote) contentLines.push(saveNote);
          if (!stlTarget) {
            contentLines.push(
              'To keep the model in the workspace, call model3d openscad again with "save": true (or "save":"path/model.stl").',
            );
          }
          contentLines.push("Mention the filename and one sentence about the model. Do not paste the SCAD code or STL text into the reply.");

          return {
            ok: true,
            summary: `Compiled ${filename} · ${triangles} triangles`,
            content: contentLines.join("\n"),
            resource: filename,
            artifact: { id, name: filename, format: "stl", bytes: stl.length },
          };
        }

        // TRELLIS image-to-3D, local only.
        const image = String(call.args.image ?? call.args.path ?? call.args.imagePath ?? "").trim();
        if (!image) {
          return {
            ok: false,
            summary: "No image for TRELLIS",
            content:
              'Pass an image file path: {"action":"trellis","image":"photo.png","name":"toy"}. If TRELLIS is not installed, use model3d openscad instead.',
            resource: toolResource(call),
          };
        }
        const outputDir =
          typeof call.args.outputDir === "string" && call.args.outputDir.trim()
            ? call.args.outputDir.trim()
            : context.root || undefined;
        const requestedName =
          (typeof call.args.name === "string" && call.args.name.trim()) ||
          image.split("/").filter(Boolean).pop()?.replace(/\.[a-z0-9]+$/i, "") ||
          "model";
        const safeName = requestedName.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "model";
        const seed = Number.isFinite(Number(call.args.seed)) ? Number(call.args.seed) : undefined;
        const result = await imageTo3d({
          imagePath: image,
          outputDir,
          name: safeName,
          seed,
        });
        if (!result.ok) {
          return {
            ok: false,
            summary: "TRELLIS is not ready",
            content: [
              result.message,
              "TRELLIS needs a local CUDA Python setup. If it is not available, build the model procedurally with model3d openscad (cube, cylinder, sphere, hull, difference, union) and compile it to STL there. Do not tell the user files cannot be created.",
            ].join("\n\n"),
            resource: toolResource(call),
          };
        }
        const stlPath = result.stlPath || "";
        let artifactLine: { id: string; name: string; format: string; bytes: number } | null = null;
        if (stlPath && context.readBytes) {
          const bytes = await context.readBytes(stlPath);
          if (bytes && bytes.length > 0) {
            const filename = stlPath.split("/").filter(Boolean).pop() || `${safeName}.stl`;
            const built = artifactFromBytes(filename, bytes, "stl");
            const id = stashArtifact(built);
            artifactLine = { id, name: filename, format: "stl", bytes: bytes.length };
          }
        }
        return {
          ok: true,
          summary: `TRELLIS built ${safeName}`,
          content: [
            `TRELLIS built the 3D model${result.glbPath ? ` (GLB: ${result.glbPath})` : ""}${stlPath ? ` (STL: ${stlPath})` : ""}.`,
            stlPath
              ? "The STL is attached as an artifact card and the saved STL opens in the side Workbench. GLB also contains the texture."
              : "TRELLIS saved a GLB, but the STL conversion did not finish. Tell the user the GLB path.",
            "Say what was made in one or two sentences. Do not paste file contents into chat.",
          ].join("\n"),
          resource: stlPath || result.glbPath || safeName,
          ...(artifactLine ? { artifact: artifactLine } : {}),
        };
      }

      case "ask_user": {
        const question = String(call.args.question ?? "").trim();
        if (!question) throw new Error("A question is required.");
        if (!context.askUser) {
          return {
            ok: false,
            summary: "Cannot ask in this panel",
            content:
              "This panel has no reply box. Ask the user in your answer instead; do not guess a missing detail.",
            resource: question,
          };
        }
        const requestedKind = String(call.args.kind ?? "text").toLowerCase();
        const kind = ["text", "email", "password", "credentials"].includes(requestedKind)
          ? (requestedKind as "text" | "email" | "password" | "credentials")
          : "text";
        // A question with several details becomes one titled box each, and a
        // question with known answers becomes a multiple-choice card. Asking
        // for a name and an age in prose is what left the user with no fields.
        const fields: import("./userAsk").UserAskField[] | undefined = Array.isArray(
          call.args.fields,
        )
          ? (call.args.fields as Array<Record<string, unknown>>)
              .map((field) => ({
                label: String(field?.label ?? "").trim(),
                type: String(field?.type ?? "text").toLowerCase() as import("./userAsk").UserAskFieldType,
                placeholder: field?.placeholder ? String(field.placeholder) : undefined,
                options: Array.isArray(field?.options)
                  ? (field.options as unknown[]).map((option) => String(option))
                  : undefined,
                optional: Boolean(field?.optional),
              }))
              .filter((field) => field.label)
          : undefined;
        const rawOptions = call.args.options ?? call.args.choices;
        const options = Array.isArray(rawOptions)
          ? (rawOptions as unknown[]).map((option) => String(option)).filter(Boolean)
          : typeof rawOptions === "string"
            ? rawOptions.split(/[,|]\s*/).filter(Boolean)
            : undefined;
        const extra =
          (fields && fields.length) || (options && options.length)
            ? { fields, options, multiple: Boolean(call.args.multiple) }
            : undefined;
        const answer = await context.askUser(question, kind, extra);
        return {
          ok: true,
          summary: "Answered your question",
          content: `The user answered your question. Use this answer for the step you were on and do not repeat it back to them.\n\n${answer.slice(0, 4_000)}`,
          resource: question,
        };
      }

      case "show":
        return await runShowTool(call.args, context);
      case "integrations":
        return await runIntegrationTool(call.args);

      case "github":
        return await runGithubTool(call.args, context);

      case "routine":
        return runRoutineTool(call.args);

      case "subagent":
        return {
          ok: false,
          summary: "Subagent is started by the agent loop",
          content:
            "The subagent tool runs only through Lantas' agent loop, not on its own.",
          resource: "subagent",
        };

      default:
        return {
          ok: false,
          summary: `Unknown tool ${call.name}`,
          content: `There is no tool named ${call.name}. Available tools: ${TOOL_NAMES.join(", ")}.`,
          resource: call.name,
        };
    }
  } catch (error) {
    // Stopping is not a failed tool. Let the abort reach the agent loop so it
    // can end the turn quietly instead of feeding "aborted" back to the model.
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return {
      ok: false,
      summary: error instanceof Error ? error.message : String(error),
      content: `Tool failed: ${error instanceof Error ? error.message : String(error)}`,
      resource: toolResource(call),
    };
  }
}

/**
 * The app's own switches, so "change to light mode" works in conversation
 * instead of the assistant telling the user to open Settings. Only settings
 * may be automated this way: a web destination is still the model's decision
 * and runs through the browser tool.
 */
async function runSettingsTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "get").toLowerCase().replace(/[\s-]+/g, "_");
  const resource = `settings ${action}`;
  const current = context.settings;

  // Projects and chats belong to the app itself: the chat can rename, remove
  // and create them through the same store methods the UI uses.
  const appActions: Record<string, string> = {
    delete_project: "delete_project",
    remove_project: "delete_project",
    project_delete: "delete_project",
    new_project: "new_project",
    create_project: "new_project",
    delete_chat: "delete_chat",
    remove_chat: "delete_chat",
    delete_all_chats: "delete_all_chats",
    delete_all_sessions: "delete_all_chats",
    clear_chats: "delete_all_chats",
    rename_chat: "rename_chat",
    rename_session: "rename_chat",
    retitle_chat: "rename_chat",
    open_chat: "open_chat",
    select_chat: "open_chat",
    switch_chat: "open_chat",
    new_chat: "new_chat",
    new_session: "new_chat",
    create_chat: "new_chat",
    list_projects: "list_projects",
    list_chats: "list_chats",
    list_sessions: "list_chats",
    list_mcp: "list_mcp",
    list_mcp_servers: "list_mcp",
    mcp_servers: "list_mcp",
    add_mcp: "add_mcp",
    connect_mcp: "add_mcp",
    add_mcp_server: "add_mcp",
    create_mcp: "add_mcp",
    search_mcp: "search_mcp",
    mcp_market: "search_mcp",
    find_mcp: "search_mcp",
    list_skills: "list_skills",
    skills: "list_skills",
    search_skills: "search_skills",
    skill_market: "search_skills",
    find_skill: "search_skills",
    install_skill: "install_skill",
    download_skill: "install_skill",
    add_skill: "add_skill",
    create_skill: "add_skill",
    new_skill: "add_skill",
    save_skill: "add_skill",
    enable_skill: "enable_skill",
    disable_skill: "disable_skill",
    toggle_skill: "toggle_skill",
    remove_skill: "remove_skill",
    delete_skill: "remove_skill",
    uninstall_skill: "remove_skill",
    remove_mcp: "remove_mcp",
    delete_mcp: "remove_mcp",
    remove_mcp_server: "remove_mcp",
    delete_mcp_server: "remove_mcp",
    disconnect_mcp: "remove_mcp",
    toggle_mcp: "toggle_mcp",
    enable_mcp: "enable_mcp",
    disable_mcp: "disable_mcp",
    update_mcp: "update_mcp",
    permission: "permission",
    set_permission: "permission",
    grant: "permission",
    access: "permission",
    allow: "permission",
    open: "open",
  };
  const mapped = appActions[action];
  if (mapped) {
    if (!context.appControl) {
      return {
        ok: false,
        summary: "App management unavailable",
        content:
          "App changes can only be made from the Lantas desktop app, not from this window.",
        resource,
      };
    }
    const outcome = await context.appControl(mapped, args);
    return { ...outcome, resource };
  }

  if (action === "get") {
    if (!current) {
      return {
        ok: false,
        summary: "Settings unavailable",
        content: "App settings can only be read from the desktop chat.",
        resource,
      };
    }
    return {
      ok: true,
      summary: "Read app settings",
      content: [
        `theme=${current.theme}`,
        `reduceMotion=${current.reduceMotion}`,
        `notifications=${current.notifications}`,
        `sendOnEnter=${current.sendOnEnter}`,
        `defaultAgent=${current.defaultAgent}`,
        `model=${current.provider}/${current.model}`,
        `accent=${current.accent ?? "mono"}`,
        `chatSize=${current.chatSize ?? "default"}`,
        `look=${JSON.stringify(current?.ui ?? {})}`,
        `themePack=${current.themePack?.name ?? "none"}`,
      ].join("\n"),
      resource,
    };
  }

  if (!context.updateSettings) {
    return {
      ok: false,
      summary: "Settings unavailable",
      content: "This surface cannot change app settings.",
      resource,
    };
  }

  if (action === "theme") {
    const value = String(args.value ?? "").toLowerCase();
    if (!["dark", "light", "system"].includes(value)) {
      return {
        ok: false,
        summary: "Unknown theme",
        content: 'theme value must be "dark", "light" or "system".',
        resource,
      };
    }
    context.updateSettings({ theme: value });
    return {
      ok: true,
      summary: `Theme · ${value}`,
      content: `The app theme is now ${value}. It applied immediately; confirm it in one short line and do not send the user to Settings.`,
      resource,
    };
  }

  if (action === "flag") {
    const wanted = String(args.flag ?? args.setting ?? args.name ?? "").toLowerCase();
    const flags: Record<string, string> = {
      reducemotion: "reduceMotion",
      "reduce motion": "reduceMotion",
      motion: "reduceMotion",
      notifications: "notifications",
      notification: "notifications",
      sendonenter: "sendOnEnter",
      "send on enter": "sendOnEnter",
      sound: "sound",
      chimes: "sound",
      telemetry: "telemetry",
    };
    const key = flags[wanted];
    if (!key) {
      const value = String(args.value ?? "").toLowerCase();
      if (["accent", "colour", "color"].includes(wanted)) {
        const hex = cleanColor(String(args.value ?? ""));
        if (hex) {
          if (!context.uiCustomize) {
            return {
              ok: false,
              summary: "UI changes unavailable here",
              content: "Custom colours can only be changed from the Lantas chat window.",
              resource,
            };
          }
          context.updateSettings({ ui: { ...(current?.ui ?? {}), accentColor: hex } });
          return {
            ok: true,
            summary: `Accent · ${hex}`,
            content: `The accent colour is now ${hex}. It applied immediately.`,
            resource,
          };
        }
        if (["blue", "violet", "green", "amber", "rose", "mono"].includes(value)) {
          const nextUi: UiCustomization = { ...(current?.ui ?? {}) };
          delete nextUi.accentColor;
          context.updateSettings({ accent: value, ...(context.uiCustomize ? { ui: nextUi } : {}) });
          return { ok: true, summary: `Accent · ${value}`, content: `The accent colour is now ${value}. It applied immediately.`, resource };
        }
      }
      if (["chatsize", "chat size", "text size"].includes(wanted) && ["small", "default", "large"].includes(value)) {
        context.updateSettings({ chatSize: value });
        return { ok: true, summary: `Chat text size · ${value}`, content: `Chat text size is now ${value}. It applied immediately.`, resource };
      }
      return {
        ok: false,
        summary: "Unknown setting",
        content: "flag must be reduceMotion, notifications, sendOnEnter, sound or telemetry. You can also set accent (blue, violet, green, amber, rose, mono) or chatSize (small, default, large).",
        resource,
      };
    }
    const value = args.value === undefined ? true : Boolean(args.value);
    context.updateSettings({ [key]: value });
    return {
      ok: true,
      summary: `${key} · ${value ? "on" : "off"}`,
      content: `${key} is now ${value ? "on" : "off"}. It applied immediately.`,
      resource,
    };
  }

  const uiUnavailable = (): ToolOutcome => ({
    ok: false,
    summary: "UI changes unavailable here",
    content:
      "Restyling Lantas and installing themes works only in the Lantas chat window, not from this surface.",
    resource,
  });

  if (action === "ui" || action === "style" || action === "customize") {
    if (!context.uiCustomize) return uiUnavailable();
    if (args.reset === true || String(args.reset ?? "").toLowerCase() === "true") {
      context.updateSettings({ ui: {}, themePack: null });
      return {
        ok: true,
        summary: "UI reset",
        content:
          "The custom look is cleared: built-in colours, corners, buttons, icons and wallpaper are back. It applied immediately; confirm in one short line.",
        resource,
      };
    }
    const currentUi: UiCustomization = { ...(current?.ui ?? {}) };
    const next: UiCustomization = { ...currentUi };
    const changed: string[] = [];
    const invalid: string[] = [];
    const pick = (...keys: string[]) => {
      for (const key of keys) if (args[key] !== undefined) return args[key];
      return undefined;
    };
    const background = cleanColor(pick("background", "bg", "windowBackground"));
    if (background) {
      next.background = background;
      changed.push(`background ${background}`);
    }
    const chatBackground = cleanColor(pick("chatBackground", "chat_bg", "chatBg", "chatColor"));
    if (chatBackground) {
      next.chatBackground = chatBackground;
      changed.push(`chat background ${chatBackground}`);
    }
    const accentRaw = pick("accent", "accentColor", "colour", "color");
    let accentPreset: string | undefined;
    if (accentRaw !== undefined) {
      const value = String(accentRaw).trim().toLowerCase();
      if (["blue", "violet", "green", "amber", "rose", "mono"].includes(value)) {
        accentPreset = value;
      } else {
        const hex = cleanColor(value);
        if (hex) {
          next.accentColor = hex;
          changed.push(`accent ${hex}`);
        } else {
          invalid.push(`accent "${accentRaw}" (use a hex colour like #38bdf8 or a preset)`);
        }
      }
    }
    const radiusRaw = pick("radius", "corners", "roundness");
    if (radiusRaw !== undefined) {
      const value = Number(radiusRaw);
      if (Number.isFinite(value)) {
        next.radius = Math.max(0, Math.min(24, Math.round(value)));
        changed.push(`corners ${next.radius}px`);
      } else invalid.push(`radius "${radiusRaw}" (use a number from 0 to 24)`);
    }
    const buttonsRaw = pick("buttons", "buttonStyle", "buttonShape");
    if (buttonsRaw !== undefined) {
      const value = String(buttonsRaw).toLowerCase();
      if (["rounded", "pill", "square"].includes(value)) {
        next.buttons = value as UiCustomization["buttons"];
        changed.push(`buttons ${value}`);
      } else invalid.push(`buttons "${buttonsRaw}" (use rounded, pill or square)`);
    }
    const iconsRaw = pick("icons", "iconStyle", "iconWeight");
    if (iconsRaw !== undefined) {
      const value = String(iconsRaw).toLowerCase();
      if (["line", "bold", "thin"].includes(value)) {
        next.icons = value as UiCustomization["icons"];
        changed.push(`icons ${value}`);
      } else invalid.push(`icons "${iconsRaw}" (use line, bold or thin)`);
    }
    const backdropRaw = pick("backdrop", "wallpaper", "pattern", "bgPattern");
    if (backdropRaw !== undefined) {
      const value = String(backdropRaw).toLowerCase();
      if (["none", "dots", "grid", "glow", "aurora"].includes(value)) {
        next.backdrop = value as UiCustomization["backdrop"];
        changed.push(`backdrop ${value}`);
      } else invalid.push(`backdrop "${backdropRaw}" (use none, dots, grid, glow or aurora)`);
    }
    if (invalid.length) {
      return {
        ok: false,
        summary: "Invalid look value",
        content: `Could not apply: ${invalid.join("; ")}.`,
        resource,
      };
    }
    if (!changed.length && !accentPreset) {
      return {
        ok: false,
        summary: "Nothing to change",
        content:
          'Give at least one look field: background "#0b1220", chatBackground "#0b1220", accent "#38bdf8" (or a preset), radius 0-24, buttons rounded|pill|square, icons line|bold|thin, backdrop none|dots|grid|glow|aurora. Or pass reset true.',
        resource,
      };
    }
    const patch: Record<string, unknown> = { ui: next };
    if (accentPreset) {
      delete next.accentColor;
      patch.accent = accentPreset;
      changed.push(`accent ${accentPreset}`);
    }
    context.updateSettings(patch);
    return {
      ok: true,
      summary: `UI · ${changed.join(", ")}`,
      content: `The Lantas look changed now: ${changed.join(", ")}. It applied immediately; confirm in one short line and do not send the user to Settings.`,
      resource,
    };
  }

  if (["create_theme", "save_theme", "make_theme"].includes(action)) {
    if (!context.uiCustomize) return uiUnavailable();
    const source: Record<string, unknown> = { ...args };
    delete source.action;
    const paletteInput = (value: unknown) => {
      if (typeof value !== "string") return value;
      try {
        return JSON.parse(value);
      } catch {
        return undefined;
      }
    };
    const input: Record<string, unknown> = {
      name: source.name ?? source.title ?? "My Lantas theme",
      author: source.author ?? source.by,
      dark: paletteInput(source.dark),
      light: paletteInput(source.light),
      ui: { ...(current?.ui ?? {}) },
    };
    if (source.ui && typeof source.ui === "object" && !Array.isArray(source.ui)) {
      input.ui = { ...(input.ui as object), ...(source.ui as object) };
    }
    if (source.style && typeof source.style === "object" && !Array.isArray(source.style)) {
      input.ui = { ...(input.ui as object), ...(source.style as object) };
    }
    for (const key of [
      "radius",
      "buttons",
      "icons",
      "backdrop",
      "background",
      "chatBackground",
      "accent",
      "accentColor",
    ]) {
      if (source[key] !== undefined) input[key] = source[key];
    }
    const theme = themeFromInput(input);
    if (!theme) {
      return {
        ok: false,
        summary: "Theme not created",
        content:
          'Give the theme a name and at least one colour: dark {"bg":"#hex","accent":"#hex","text":"#hex"} and/or light {…}, or style fields such as background, accent, radius, buttons, icons, backdrop.',
        resource,
      };
    }
    context.updateSettings({ themePack: theme, ui: sanitizeUi(theme.ui ?? {}) });
    let savedAt = "";
    const wantFile = source.export !== false && String(source.export ?? "").toLowerCase() !== "false";
    if (wantFile && context.writeAbsoluteFile) {
      const target = `~/Downloads/${themeFileName(theme.name)}`;
      const ok = await context.writeAbsoluteFile(target, themeFileText(theme));
      if (ok) savedAt = target;
    }
    return {
      ok: true,
      summary: `Theme · ${theme.name}${savedAt ? " · saved" : ""}`,
      content: `The theme "${theme.name}" is now active and applied immediately.${
        savedAt
          ? ` The shareable file is saved to ${savedAt}. It is a ${THEME_EXTENSION} JSON file; tell the user where it is so they can share it.`
          : ""
      } Confirm in one or two short lines.`,
      resource,
    };
  }

  if (["export_theme", "share_theme"].includes(action)) {
    if (!context.uiCustomize) return uiUnavailable();
    const base = current?.themePack ?? emptyThemePack("My Lantas theme");
    const theme = sanitizeThemePack({
      ...base,
      name:
        typeof args.name === "string" && args.name.trim()
          ? args.name.trim().slice(0, 60)
          : base.name,
      ...(typeof args.author === "string" && args.author.trim()
        ? { author: args.author.trim().slice(0, 60) }
        : {}),
      ui: { ...(base.ui ?? {}), ...(current?.ui ?? {}) },
    });
    if (!theme) {
      return {
        ok: false,
        summary: "Nothing to export yet",
        content:
          'Set a look first (settings action ui or create_theme with colours), then export the theme.',
        resource,
      };
    }
    const file = themeFileName(theme.name);
    if (context.writeAbsoluteFile) {
      const target = `~/Downloads/${file}`;
      const ok = await context.writeAbsoluteFile(target, themeFileText(theme));
      if (ok) {
        return {
          ok: true,
          summary: `Theme exported · ${theme.name}`,
          content: `Saved the shareable theme to ${target}. It is a ${THEME_EXTENSION} JSON file; anyone can install it in Lantas from Settings > Appearance > Import theme, or by asking Lantas to install that file.`,
          resource,
        };
      }
    }
    return {
      ok: true,
      summary: `Theme export · ${theme.name}`,
      content: `Save the text between the lines as ${file} and share it:\n---\n${themeFileText(theme)}---`,
      resource,
    };
  }

  if (["install_theme", "import_theme", "apply_theme"].includes(action)) {
    if (!context.uiCustomize) return uiUnavailable();
    let raw: unknown = args.theme ?? args.data ?? args.content ?? args.json ?? args.text;
    const pathRaw = args.path ?? args.file ?? args.filePath;
    if (raw === undefined && typeof pathRaw === "string" && pathRaw.trim()) {
      if (!context.readAbsoluteFile) {
        return {
          ok: false,
          summary: "Theme file unavailable",
          content: "Paste the theme JSON as content instead of a path.",
          resource,
        };
      }
      const trimmed = pathRaw.trim();
      const full =
        trimmed.startsWith("/") || trimmed.startsWith("~")
          ? trimmed
          : `${context.root.replace(/\/$/, "")}/${trimmed.replace(/^\.\//, "")}`;
      const text = await context.readAbsoluteFile(full);
      if (text == null) {
        return {
          ok: false,
          summary: "Theme file not found",
          content: `Could not read ${full}. Check the path, or paste the theme JSON as content.`,
          resource,
        };
      }
      raw = text;
    }
    if (raw === undefined) {
      return {
        ok: false,
        summary: "No theme given",
        content:
          "Pass a .lantas-theme file path (path), paste its JSON (content), or pass the theme object (theme).",
        resource,
      };
    }
    const parsed = typeof raw === "string" ? parseThemeText(raw) : parseThemeValue(raw);
    if (!parsed.ok) {
      return { ok: false, summary: "Theme not installed", content: parsed.error, resource };
    }
    const theme = parsed.theme;
    context.updateSettings({ themePack: theme, ui: sanitizeUi(theme.ui ?? {}) });
    return {
      ok: true,
      summary: `Theme installed · ${theme.name}`,
      content: `Installed and applied "${theme.name}"${theme.author ? ` by ${theme.author}` : ""}. It applied immediately; confirm in one short line.`,
      resource,
    };
  }

  return {
    ok: false,
    summary: `Unknown settings action ${action}`,
    content:
      "Use settings actions get, theme, flag, ui, create_theme, export_theme, install_theme, open, delete_chat, rename_chat, open_chat, new_chat, delete_all_chats, list_chats, delete_project, new_project, list_projects, permission, list_mcp, add_mcp, remove_mcp, toggle_mcp or update_mcp.",
    resource,
  };
}

/** Native helper for the shell commands in control.rs. */
async function invokeNative<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<T>(name, args);
}

/** Long jobs belong in the background so the chat can keep working. */
function looksLongRunning(command: string): boolean {
  const clean = command.replace(/\s+/g, " ").trim();
  if (/(^|[;&|]\s*)(npm|pnpm|yarn|bun)\s+(install|i|ci|add|update|upgrade|run\s+(dev|start|watch|build|serve)|build)\b/.test(clean)) return true;
  if (/\b(pip|pip3|pipx|brew|apt|apt-get|dnf|yum|apk|winget|choco|scoop|cargo|go|gem|composer|pod)\s+(install|add|update|upgrade|tap|get)\b/.test(clean)) return true;
  if (/\b(brew|apt|apt-get|dnf|winget|choco|scoop)\b/.test(clean)) return true;
  if (/(^|[;&|]\s*)(make|cmake|ninja|gradle|mvn)\b/.test(clean)) return true;
  if (/\b(python3?\s+-m\s+(http\.server|pip|venv|build)|uvicorn|gunicorn|flask\s+run|next\s+dev|vite|webpack(\s+serve)?|nodemon|docker\s+(run|build|compose))\b/.test(clean)) return true;
  if (/\b(npx\s+(create-|serve|vite|next|expo|playwright\s+install))\b/.test(clean)) return true;
  if (/\b(curl|wget)\b[^|;&]*\s(-o|-O|--output|-c)\b/.test(clean)) return true;
  if (/\b(git\s+clone|gh\s+repo\s+clone|tar\s+-?xzf?|unzip|ditto\s+-x)\b/.test(clean)) return true;
  if (/(--watch|--serve|\btail\s+-f\b|\bserve\b|\bwatch\b|\bdaemon\b)/.test(clean)) return true;
  return false;
}

interface BgPollResult {
  id: string;
  running: boolean;
  code: number | null;
  output: string;
  command: string;
  cwd: string;
  startedAt: number;
  finishedAt?: number | null;
}

/* ── digup: find files by what is inside them ───────────────────────────── */

function digupKindsFrom(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? "").trim().toLowerCase()).filter(Boolean);
  }
  return String(value ?? "")
    .split(/[,\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/** The files card for DigUp hits (same shape as the Finder search card). */
function digupFilesOutcome(query: string, hits: DigupHit[], source = "DigUp"): ToolOutcome | null {
  if (!hits.length) return null;
  const files = hits.slice(0, 24).map((hit) => ({
    path: hit.path,
    name: hit.name,
    dir: hit.dir,
    kind: hit.kind && hit.kind !== "dir" && hit.kind !== "file" ? hit.kind : "file",
  }));
  const lines = hits.map((hit, index) => {
    const where = hit.loc ? ` (at ${hit.loc})` : "";
    const why = hit.snippet ? `\n   ${hit.snippet}` : "";
    return `${index + 1}. ${hit.path}${where}${why}`;
  });
  return {
    ok: true,
    summary: `DigUp · ${hits.length} match${hits.length === 1 ? "" : "es"} for “${query.slice(0, 48)}”`,
    content: [
      `DigUp found ${hits.length} file${hits.length === 1 ? "" : "s"} for “${query}” (matched by content, not only the name):`,
      ...lines,
      'Clicking the card opens an item. To open one, call screen {"action":"open","path":"<path>"}.',
    ].join("\n"),
    resource: query.slice(0, 180),
    showcase: {
      kind: "files",
      title: `${hits.length} item${hits.length === 1 ? "" : "s"}`,
      source,
      caption: `DigUp matched these for “${query}”.`,
      files,
      total: hits.length,
    } as unknown as Showcase,
  };
}

/**
 * Tries DigUp first for a file search (by meaning, not only the name). Returns
 * null when DigUp is not installed or has no hit, so the caller falls back to
 * the Spotlight and folder-walk search.
 */
async function tryDigupFiles(
  query: string,
  options: { limit?: unknown; kind?: unknown; code?: boolean } = {},
): Promise<ToolOutcome | null> {
  try {
    const limit = Math.min(24, Math.max(1, Number(options.limit ?? 10) || 10));
    const result = await digupSearch(query, {
      limit,
      kinds: digupKindsFrom(options.kind),
      code: options.code === true,
    });
    if (result.missing || !result.hits.length) return null;
    return digupFilesOutcome(query, result.hits);
  } catch {
    return null;
  }
}

/** The `digup` tool: meaning search over the files on this Mac. */
async function runDigupTool(args: Record<string, unknown>): Promise<ToolOutcome> {
  const action = String(args.action ?? "search").trim().toLowerCase();
  const resource = toolResource({ name: "digup", args });
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  try {
    if (["search", "find", "files", "query"].includes(action)) {
      const query = String(args.query ?? args.q ?? args.text ?? args.name ?? args.target ?? "").trim();
      if (!query) {
        return fail(
          "DigUp search needs a query",
          'Say what to look for: digup {"action":"search","query":"a photo of a dog on a beach"} or {"query":"the lease clause about parking"}.',
        );
      }
      const limit = Math.min(24, Math.max(1, Number(args.limit ?? 10) || 10));
      const result = await digupSearch(query, {
        limit,
        kinds: digupKindsFrom(args.kind ?? args.kinds),
        code: args.code === true || args.code === "true",
      });
      if (result.missing) return fail("DigUp is not installed yet", result.error);
      if (!result.hits.length) {
        if (!result.ok) {
          return fail(
            "DigUp search failed",
            `${result.error || result.output.slice(-800) || "DigUp returned no result."} The index may be empty or the model may not be downloaded yet. Run digup {"action":"setup"} once, then digup {"action":"index","folders":["~/Documents"]} for the folders to search (or open the DigUp app and pick folders).`,
          );
        }
        return {
          ok: true,
          summary: `DigUp · no match for “${query.slice(0, 40)}”`,
          content: `DigUp found no file for “${query}” in its index. Try different words, or index more folders with digup {"action":"index","folders":["~/Documents"]}.`,
          resource,
        };
      }
      return digupFilesOutcome(query, result.hits) ?? fail("DigUp search failed", result.error || "No hits.");
    }
    if (action === "status" || action === "info") {
      const status = await digupStatus();
      if (!status.installed) {
        return {
          ok: true,
          summary: "DigUp is not installed yet",
          content: 'DigUp is not installed on this Mac yet. Run digup {"action":"setup"} once to install its helper and download the model (about 900 MB).',
          resource,
        };
      }
      return {
        ok: true,
        summary: status.indexReady ? "DigUp index ready" : "DigUp installed, index empty",
        content: [
          `DigUp helper: ${status.path}`,
          `Index: ${DIGUP_INDEX_DIR}`,
          status.indexReady
            ? "The index has vectors and is ready to search."
            : 'The index is empty. Index folders with digup {"action":"index","folders":["~/Documents"]} or pick them in the DigUp app.',
          "",
          status.raw || "(no status output)",
        ].join("\n"),
        resource,
      };
    }
    if (["index", "index_folders", "sync"].includes(action)) {
      const folders = Array.isArray(args.folders)
        ? args.folders.map((item) => String(item))
        : typeof args.folders === "string"
          ? [args.folders]
          : Array.isArray(args.paths)
            ? args.paths.map((item) => String(item))
            : typeof args.folder === "string" || typeof args.path === "string"
              ? [String(args.folder ?? args.path)]
              : [];
      const started = await digupIndex(folders);
      return {
        ok: started.ok,
        summary: started.ok ? "DigUp indexing started" : "DigUp index failed",
        content: started.message,
        resource,
      };
    }
    if (["setup", "install"].includes(action)) {
      const installed = await installDigup();
      return {
        ok: installed.ok,
        summary: installed.ok ? "DigUp is ready" : "DigUp setup failed",
        content: installed.message,
        resource,
      };
    }
    return fail(
      `Unknown DigUp action ${action || "(none)"}`,
      'Use digup {"action":"search","query":"…"}, {"action":"status"}, {"action":"index","folders":["~/Documents"]} or {"action":"setup"}.',
    );
  } catch (error) {
    return fail("DigUp failed", error instanceof Error ? error.message : String(error));
  }
}

/**
 * The Mac shell: any command, anywhere in the home folder, foreground or in
 * the background. Installs, servers, builds, downloads and file chores
 * (find, mv, cp, rm, mkdir, open) all run here for every chat agent.
 */
async function runTerminalTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "").trim().toLowerCase();
  const resource = toolResource({ name: "terminal", args });
  try {
    if (["status", "poll", "output", "check"].includes(action)) {
      const id = String(args.id ?? "").trim();
      if (!id) {
        return {
          ok: false,
          summary: "A background id is required",
          content: 'Pass the id from a background command: terminal {"action":"status","id":"bg-…"}.',
          resource,
        };
      }
      const raw = await invokeNative<string>("shell_bg_poll", { id, maxChars: 140_000 });
      const job = JSON.parse(raw) as BgPollResult;
      const output = (job.output || "(no output yet)").slice(-40_000);
      return {
        ok: true,
        summary: job.running
          ? `Background command still running · ${job.command.slice(0, 48)}`
          : `Background command finished · exit ${job.code === null || job.code === undefined ? "?" : job.code}`,
        content: [
          `$ ${job.command}`,
          job.running
            ? `Status: running (id ${job.id}). It keeps running while you do other work.`
            : `Status: finished, exit code ${job.code === null ? "unknown" : job.code}.`,
          output,
          job.running
            ? `Check again with terminal {"action":"status","id":"${job.id}"}, or stop it with {"action":"stop","id":"${job.id}"}.`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        shell: {
          command: job.command,
          output: output.split("\n").slice(-20),
          state: job.running || job.code === 0 ? "done" : "error",
        },
        resource,
      };
    }
    if (["stop", "kill", "cancel"].includes(action)) {
      const id = String(args.id ?? "").trim();
      if (!id) {
        return {
          ok: false,
          summary: "A background id is required",
          content: 'Pass the id: terminal {"action":"stop","id":"bg-…"}.',
          resource,
        };
      }
      const raw = await invokeNative<string>("shell_bg_kill", { id });
      return {
        ok: true,
        summary: "Stopped the background command",
        content: `Stop signal sent: ${raw}`,
        resource,
      };
    }
    if (["list", "jobs"].includes(action)) {
      const raw = await invokeNative<string>("shell_bg_list", {});
      return {
        ok: true,
        summary: "Background commands",
        content: raw === "[]" ? "No background commands are running." : raw,
        resource,
      };
    }
  } catch (error) {
    return {
      ok: false,
      summary: "Background command lookup failed",
      content: error instanceof Error ? error.message : String(error),
      resource,
    };
  }

  const command = String(args.command ?? "").trim();
  if (!command) {
    return {
      ok: false,
      summary: "A command is required",
      content:
        'Pass command, for example {"command":"ls ~/Desktop"}. Long jobs (installs, servers, builds, downloads) run in the background with {"command":"…","background":true}; check one with {"action":"status","id":"bg-…"}, stop it with {"action":"stop","id":"bg-…"}.',
      resource,
    };
  }
  const cwdArg = [args.cwd, args.dir, args.folder].find(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  )?.trim();
  const directory = cwdArg || context.root || "~";
  const wantBackground =
    args.background === true || args.background === "true" || looksLongRunning(command);
  try {
    if (wantBackground) {
      const rawStart = await invokeNative<string>("shell_bg_start", {
        command,
        cwd: directory,
      });
      const started = JSON.parse(rawStart) as { id: string; pid: number; cwd: string };
      // Give quick failures a moment, then report what happened so far.
      await sleep(1_400);
      let job: BgPollResult | null = null;
      try {
        job = JSON.parse(
          await invokeNative<string>("shell_bg_poll", { id: started.id, maxChars: 16_000 }),
        ) as BgPollResult;
      } catch {
        /* the job is still starting */
      }
      const output = (job?.output || "").slice(-16_000);
      const running = job ? job.running : true;
      return {
        ok: true,
        summary: running
          ? `Started in background · ${command.slice(0, 60)}`
          : `Ran \`${command.slice(0, 60)}\` · exit ${job?.code ?? "?"}`,
        content: [
          `$ ${command}`,
          `Started in the background (id ${started.id}, pid ${started.pid}) in ${started.cwd}. It keeps running while you continue.`,
          output ? `Output so far:\n${output}` : "No output yet.",
          running
            ? `Check it with <tool_call>{"name":"terminal","arguments":{"action":"status","id":"${started.id}"}}</tool_call> or stop it with {"action":"stop","id":"${started.id}"}.`
            : `It already finished with exit code ${job?.code ?? "unknown"}.`,
        ].join("\n"),
        shell: {
          command,
          output: output ? output.split("\n").slice(-20) : [],
          state: running || job?.code === 0 ? "done" : "error",
        },
        resource,
      };
    }
    const timeoutMs = Math.min(
      300_000,
      Math.max(5_000, Number(args.timeoutMs ?? args.timeout_ms ?? 120_000) || 120_000),
    );
    const raw = await invokeNative<string>("shell_run", {
      command,
      cwd: directory,
      timeoutMs,
    });
    const result = JSON.parse(raw) as {
      code: number | null;
      output: string;
      timedOut: boolean;
      cwd: string;
    };
    const output = (result.output || "").slice(-30_000);
    const body = [
      `$ ${command}`,
      output,
      result.timedOut
        ? `Stopped after ${Math.round(timeoutMs / 1000)}s. For long jobs use background:true or the preview tool for a dev server.`
        : `Exit code: ${result.code === null ? "unknown" : result.code}`,
    ].join("\n");
    return {
      ok: !result.timedOut && result.code === 0,
      summary: result.timedOut
        ? "Command timed out"
        : `Ran \`${command.slice(0, 80)}\` · exit ${result.code === null ? "?" : result.code}`,
      content: truncate(body, 24_000),
      shell: {
        command,
        output: output.split("\n").slice(-20),
        state: !result.timedOut && result.code === 0 ? "done" : "error",
      },
      resource: command.slice(0, 180),
    };
  } catch (error) {
    return {
      ok: false,
      summary: "Terminal is unavailable",
      content: error instanceof Error ? error.message : String(error),
      resource: command.slice(0, 180),
    };
  }
}

/** One argument, quoted for the login shell the terminal tool runs. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Git as a real tool, not a shell syntax the model has to remember.
 *
 * Commit, pull and push run in the open workspace and return git's own output.
 * Nothing here forces, resets or discards: a failed fast-forward is reported
 * back to the model so it can ask the user instead of rewriting history.
 */
async function runGitTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "status").toLowerCase();
  const resource = `git ${action}`;
  const root = context.root;
  const fail = (summary: string, content = summary): ToolOutcome => ({
    ok: false,
    summary,
    content,
    resource,
  });

  if (context.agent !== "build") {
    return fail(
      "Read-only agent",
      "This agent cannot change the repository. Switch to Build to commit, pull or push.",
    );
  }
  if (!root) {
    return fail("No workspace is open", "Open a project folder before using git.");
  }

  const path = typeof args.path === "string" ? args.path : "";
  const branch = typeof args.branch === "string" ? args.branch : "";
  const remote = typeof args.remote === "string" ? args.remote : "";
  const limit = Math.min(50, Math.max(1, Number(args.limit ?? 12) || 12));

  // Desktop: run through the app's own git commands so a connected GitHub
  // token reaches push and pull in a one-command header (never in the URL or
  // argv), and so log/status come back as structured data. Browser: the shell
  // is the only path, so keep the command form.
  if (inTauri()) {
    const run = async (): Promise<{ command: string; output: string; summary: string }> => {
      switch (action) {
        case "status": {
          const status = await gitStatus(root);
          if (!status.repo) {
            throw new Error("This folder is not a git repository yet. Link a GitHub repo or run git init.");
          }
          const lines = [
            `branch: ${status.branch || "(detached)"}${status.upstream ? ` -> ${status.upstream}` : " (no upstream)"}`,
            status.ahead || status.behind ? `ahead ${status.ahead}, behind ${status.behind}` : "",
            ...status.remotes.map(([name, url]) => `remote ${name}: ${url}`),
            ...status.files.map(
              (file) => `${file.staged ? "staged " : "changed"} ${file.status} ${file.path}`,
            ),
            ...status.commits.map(
              (commit) => `${commit.hash} ${commit.subject} (${commit.author}, ${commit.when})`,
            ),
          ].filter(Boolean);
          return {
            command: "git status",
            output: lines.join("\n") || "Working tree clean.",
            summary: `git status · ${status.files.length} change${status.files.length === 1 ? "" : "s"}`,
          };
        }
        case "diff": {
          const diff = await gitDiff(root, path || null, Boolean(args.staged));
          return {
            command: `git diff${args.staged ? " --staged" : ""}${path ? ` -- ${path}` : ""}`,
            output: diff || "(no diff)",
            summary: "git diff",
          };
        }
        case "log": {
          const status = await gitStatus(root);
          if (!status.repo) throw new Error("This folder is not a git repository yet.");
          const lines = status.commits
            .slice(0, limit)
            .map((commit) => `${commit.hash} ${commit.subject} — ${commit.author}, ${commit.when}`);
          return {
            command: `git log --oneline -n ${limit}`,
            output: lines.join("\n") || "(no commits yet)",
            summary: `git log · ${lines.length}`,
          };
        }
        case "show": {
          const status = await gitStatus(root);
          if (!status.repo) throw new Error("This folder is not a git repository yet.");
          const lines = status.commits
            .slice(0, limit)
            .map((commit) => `${commit.hash} ${commit.subject} (${commit.author})`);
          const diff = await gitDiff(root, path || null, false).catch(() => "");
          return {
            command: `git show --stat --oneline -n ${limit}`,
            output: [lines.join("\n") || "(no commits yet)", diff].filter(Boolean).join("\n\n"),
            summary: "git show",
          };
        }
        case "branch":
        case "branches": {
          const status = await gitStatus(root);
          const branches = await gitBranches(root).catch(() => [] as string[]);
          const lines = branches.map((name) => `${name === status.branch ? "*" : " "} ${name}`);
          return {
            command: "git branch",
            output: lines.join("\n") || "(no branches yet)",
            summary: `git branch · ${status.branch || "?"}`,
          };
        }
        case "add": {
          const output = await gitStage(root, path ? [path] : []);
          return {
            command: path ? `git add -- ${path}` : "git add -A",
            output,
            summary: "git add finished",
          };
        }
        case "commit": {
          const message = String(args.message ?? "").trim();
          if (!message) {
            throw new Error('A commit message is required. Pass {"action":"commit","message":"…"}.');
          }
          if (args.all !== false) await gitStage(root, []);
          const output = await gitCommit(root, message);
          return {
            command: `git add -A && git commit -m ${shellQuote(message)}`,
            output,
            summary: "git commit finished",
          };
        }
        case "pull": {
          await ensureLinkedRemote(root);
          const output = await gitPull(root);
          return {
            command: "git pull --ff-only",
            output: output || "Already up to date.",
            summary: "git pull finished",
          };
        }
        case "push": {
          await ensureLinkedRemote(root);
          const output = await gitPush(root);
          return {
            command: "git push",
            output: output || "Pushed.",
            summary: "git push finished",
          };
        }
        case "checkout": {
          const name = String(args.name ?? branch ?? "").trim();
          if (!name) throw new Error("A branch name is required.");
          const output = await gitCheckout(root, name, Boolean(args.create ?? args.new));
          return {
            command: `git checkout ${name}`,
            output,
            summary: `git checkout ${name}`,
          };
        }
        case "init": {
          const output = await gitInit(root);
          return { command: "git init -b main", output, summary: "git init finished" };
        }
        case "remote": {
          const url = String(args.url ?? "").trim();
          if (!url) throw new Error("A repository URL is required.");
          const output = await gitSetRemote(root, url);
          return { command: `git remote set-url origin ${url}`, output, summary: "git remote set" };
        }
        default:
          throw new Error(
            "Use status, diff, log, show, add, commit, pull, push, checkout, branch, branches, init or remote.",
          );
      }
    };
    try {
      const result = await run();
      const output = result.output.split("\n").slice(0, 200);
      return {
        ok: true,
        summary: result.summary,
        content: truncate([`$ ${result.command}`, result.output].join("\n"), 20_000),
        shell: { command: result.command, output, state: "done" },
        resource,
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const lower = reason.toLowerCase();
      const hint = /not a git repository/.test(lower)
        ? " This folder is not a git repository yet."
        : /authentication|permission denied|403|401|could not read username/.test(lower)
          ? " Push and pull need a connected GitHub token with repo scope. Connect in the GitHub tab or check the linked repository."
          : /no upstream|has no upstream branch/.test(lower)
            ? " The branch has no upstream yet; push with the push action to create it."
            : /author identity unknown|please tell me who you are/.test(lower)
              ? " Set git user.name and user.email once in Terminal, then try again."
              : "";
      return fail(`git ${action} failed`, `${reason}${hint}`);
    }
  }

  let command = "";

  switch (action) {
    case "status":
      command = "git status --short --branch";
      break;
    case "diff":
      command = `git diff${args.staged ? " --staged" : ""}${path ? ` -- ${shellQuote(path)}` : ""}`;
      break;
    case "log":
      command = `git log --oneline -n ${limit}`;
      break;
    case "show":
      command = `git show --stat --oneline -n ${limit}`;
      break;
    case "branch":
      command = "git branch --show-current";
      break;
    case "add":
      command = path ? `git add -- ${shellQuote(path)}` : "git add -A";
      break;
    case "commit": {
      const message = String(args.message ?? "").trim();
      if (!message) return fail("A commit message is required", 'Pass {"action":"commit","message":"…"}.');
      const stage = args.all === false ? "" : "git add -A && ";
      command = `${stage}git commit -m ${shellQuote(message)}`;
      break;
    }
    case "pull":
      // Fast-forward only: a pull that would create a merge commit or rewrite
      // local work stops and reports, so the user decides.
      command = `git pull --ff-only${remote ? ` ${shellQuote(remote)}` : ""}${branch ? ` ${shellQuote(branch)}` : ""}`;
      break;
    case "push":
      command = `git push${remote ? ` ${shellQuote(remote)}` : ""}${branch ? ` ${shellQuote(branch)}` : ""}`;
      break;
    case "checkout": {
      const name = String(args.name ?? branch ?? "").trim();
      if (!name) return fail("A branch name is required");
      command = `git checkout ${shellQuote(name)}`;
      break;
    }
    default:
      return fail(
        `Unknown git action ${action}`,
        "Use status, diff, log, show, add, commit, pull, push, checkout or branch.",
      );
  }

  try {
    const result = await runTerminalCommand(root, command, 120_000);
    const output = result.output.slice(-160);
    const body = [
      `$ ${command}`,
      ...output,
      result.timedOut
        ? "The command timed out; it may still be running."
        : `Exit code: ${result.code === null ? "unknown" : result.code}`,
    ].join("\n");
    return {
      ok: !result.timedOut && result.code === 0,
      summary:
        result.code === 0
          ? `git ${action} finished`
          : `git ${action} failed · exit ${result.code ?? "?"}`,
      content: truncate(body, 16_000),
      shell: {
        command,
        output,
        state: !result.timedOut && result.code === 0 ? "done" : "error",
      },
      resource,
    };
  } catch (error) {
    return fail(
      "Git is unavailable",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * Starts a project's dev server and opens it in Lantas' browser panel.
 *
 * This is the desktop-app equivalent of a preview pane: the model can run the
 * app it just changed, watch the port come up, then keep working with the
 * page in front of the user. The server is detached with nohup so the turn
 * does not hold it open.
 */
async function runSandboxTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "list").trim().toLowerCase();
  const outcome = await runSandboxAction(args, {
    root: context.root,
    files: context.files,
    saveWorkspace: async (path, text) => Boolean(await context.saveFile(path, text)),
  });
  return { ...outcome, resource: `sandbox ${action}` };
}

async function runPreviewTool(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "open").toLowerCase();
  const raw = String(args.url ?? args.address ?? "").trim();
  const port = Number(args.port ?? 5173) || 5173;
  const target = raw
    ? /^(localhost|127\.|0\.0\.0\.0)/i.test(raw) && !/^https?:/i.test(raw)
      ? `http://${raw}`
      : raw
    : `http://localhost:${port}`;
  const resource = `preview ${target}`;
  const fail = (summary: string, content = summary): ToolOutcome => ({
    ok: false,
    summary,
    content,
    resource,
  });

  if (action === "open") {
    if (!context.openPreview) {
      return fail(
        "The browser panel is unavailable here",
        "Preview opens in the desktop app. Open the address in a browser instead.",
      );
    }
    context.openPreview(target);
    return {
      ok: true,
      summary: `Opened ${target} in Lantas`,
      content: `Opened ${target} in a small preview window over the current tab. It is visible to the user now, and the full Browser tab is one click away.`,
      resource,
    };
  }

  if (action === "extensions" || action === "extension") {
    const id = String(args.id ?? args.extension ?? "").trim().toLowerCase();
    if (id && args.enabled !== undefined) {
      if (!listPreviewExtensions().some((item) => item.id === id)) {
        return fail(`Unknown preview extension ${id}`, `Known ids: ${listPreviewExtensions().map((item) => item.id).join(", ")}.`);
      }
      setPreviewExtensionEnabled(id, args.enabled === true || args.enabled === "true");
      return {
        ok: true,
        summary: `Preview extension ${id} · ${args.enabled ? "on" : "off"}`,
        content: `Preview extension ${id} is now ${args.enabled ? "on" : "off"}. Open the Workbench Preview extensions panel to see every viewer.`,
        resource: `preview extensions ${id}`,
      };
    }
    const rows = listPreviewExtensions().map(
      (item) => `${item.enabled ? "[on]" : "[off]"} ${item.id} — ${item.name}: ${item.extensions.map((ext) => `.${ext}`).join(" ")}`,
    );
    return {
      ok: true,
      summary: `Preview extensions · ${listPreviewExtensions().filter((item) => item.enabled).length} on`,
      content: `Preview extensions. Turn one on or off with preview {"action":"extensions","id":"…","enabled":true}.\n${rows.join("\n")}`,
      resource: "preview extensions",
    };
  }

  if (action !== "start") {
    return fail("Unknown preview action", 'Use {"action":"start"}, {"action":"open"} or {"action":"extensions"}.');
  }

  if (context.agent !== "build") {
    return fail("Read-only agent", "Switch to Build to start a dev server.");
  }
  if (!context.grants?.terminal) {
    return fail(
      "Running commands is off",
      "Ask the user to allow Run commands in Settings → Permissions, then start the preview again.",
    );
  }

  const command = String(args.command ?? "").trim() || "npm run dev";
  const log = ".lantas-preview.log";
  try {
    const started = await runTerminalCommand(
      context.root,
      `nohup ${command} > ${log} 2>&1 & echo $!`,
      8_000,
    );
    if (started.code !== 0) {
      return fail(
        "The preview command did not start",
        [
          `$ ${command}`,
          ...started.output.slice(-30),
          "Check the command, then try again with an explicit command.",
        ].join("\n"),
      );
    }

    // Wait for the address to answer instead of showing a blank frame. A dev
    // server usually needs a few seconds to compile the first page.
    let ready = false;
    let lastCode = "";
    for (let attempt = 0; attempt < 12; attempt += 1) {
      await sleep(900);
      const probe = await runTerminalCommand(
        context.root,
        `curl -s -o /dev/null -w '%{http_code}' ${shellQuote(target)}`,
        4_000,
      ).catch(() => null);
      if (!probe) continue;
      lastCode = probe.output.join("").trim().split(/\s+/).pop() ?? "";
      if (/^[23]\d\d$/.test(lastCode)) {
        ready = true;
        break;
      }
    }

    context.openPreview?.(target);
    const tail = await runTerminalCommand(
      context.root,
      `tail -n 20 ${log}`,
      4_000,
    ).catch(() => null);
    return {
      ok: true,
      summary: ready
        ? `Preview is live at ${target}`
        : `Preview started at ${target}`,
      content: [
        `$ ${command}`,
        ready
          ? `The server answered ${lastCode} and ${target} is open in a small preview window over the current tab.`
          : `The server was launched but ${target} has not answered yet${lastCode ? ` (last status ${lastCode})` : ""}. It may still be compiling; check the panel before assuming it failed.`,
        "The process is detached; it keeps running after this turn.",
        tail ? `Log (${log}):\n${tail.output.slice(-30).join("\n")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      shell: {
        command,
        output: tail?.output.slice(-30) ?? [],
        state: "done",
      },
      resource,
    };
  } catch (error) {
    return fail(
      "Preview could not start",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/**
 * A search-results address is what the app used to produce on its own: “open
 * something” became a query for the word "something". Navigating there is only
 * right when the user actually asked to search, so the tool refuses it
 * otherwise and sends the model back to choose the real page.
 */
function isSearchResults(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)(google|bing|duckduckgo|yahoo|ecosia|brave|startpage|baidu|yandex)\.[a-z.]{2,}$/i.test(parsed.hostname)) {
      return false;
    }
    return parsed.searchParams.has("q") || /\/(search|s|web|results|html)\b/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

async function runBrowserTool(
  args: Record<string, unknown>,
  drive?: boolean,
  task = "",
  /** Part of a batched call: no state read before, no snapshot after. */
  quiet = false,
  /** False for a text-only model: screenshots are refused, text tools remain. */
  vision = true,
): Promise<ToolOutcome> {
  // Action names from OpenMausBot's browser tools also work here
  // (vendor/openmausbot/server/browser/tools.ts: agent_browser_status,
  // agent_browser_open, agent_browser_read, agent_browser_eval, …).
  const rawRequested = String(args.action ?? "").trim().toLowerCase();
  const requested = rawRequested.startsWith("agent_browser_")
    ? rawRequested.slice("agent_browser_".length)
    : rawRequested;
  const aliases: Record<string, string> = {
    status: "snapshot",
    eval: "evaluate",
    open: "navigate",
    visit: "navigate",
    close: "close_tab",
    close_browser: "close_tab",
    restart_browser: "reload",
  };
  const action = aliases[requested] ?? requested;
  const resource = toolResource({ name: "browser", args });

  const fail = (summary: string): ToolOutcome => ({
    ok: false,
    summary,
    content: summary,
    resource,
  });

  const readOnly = [
    "snapshot",
    "extract",
    "read",
    "read_page",
    "research",
    "browse",
    "deep_research",
    "text",
    "read_all",
    "full_text",
    "entire_page",
    "find",
    "screenshot",
    "wait",
    "tabs",
  ].includes(action);
  if (!readOnly && !(drive ?? aiDriving())) {
    return fail(
      "The user has control of the browser. Ask them to switch to Act mode before changing the page.",
    );
  }

  const compare = [
    "click",
    "click_at",
    "type_at",
    "hover",
    "type",
    "fill",
    "select",
    "check",
    "navigate",
    "switch_tab",
    "new_tab",
    "close_tab",
    "back",
    "forward",
  ].includes(action);
  const beforeSnapshot = compare && !quiet
    ? await agentSnapshot().catch(() => null)
    : null;
  const beforePage = beforeSnapshot?.page ?? getElContext();
  if (!readOnly && !quiet) await resetDomObservation().catch(() => undefined);

  /**
   * A cheap model needs to see the page after an action, not guess. Append the
   * new URL, title and control map to the tool result so the next step has
   * current references without spending a second call on snapshot.
   */
  const afterAction = async (base: string): Promise<string> => {
    if (quiet) return base;
    try {
      const domChanged = await waitForDomChange(1_800);
      const snapshot = await agentSnapshot();
      if (!snapshot.page) return base;
      const controls = snapshot.elements
        .slice(0, 80)
        .map((el) => `${el.i}. [${el.kind}] ${el.label}`)
        .join("\n");

      const changes = [];
      if (beforePage && beforePage.url !== snapshot.page.url) {
        changes.push(`URL ${beforePage.url} -> ${snapshot.page.url}`);
      }
      if (beforePage && beforePage.title !== snapshot.page.title) {
        changes.push(`title “${beforePage.title}” -> “${snapshot.page.title}”`);
      }
      if (beforeSnapshot) {
        const beforeLabels = new Set(beforeSnapshot.elements.map((el) => el.label));
        const afterLabels = new Set(snapshot.elements.map((el) => el.label));
        const appeared = snapshot.elements
          .filter((el) => !beforeLabels.has(el.label))
          .slice(0, 5)
          .map((el) => el.label);
        const disappeared = beforeSnapshot.elements
          .filter((el) => !afterLabels.has(el.label))
          .slice(0, 5)
          .map((el) => el.label);
        if (beforeSnapshot.elements.length !== snapshot.elements.length) {
          changes.push(
            `controls ${beforeSnapshot.elements.length} -> ${snapshot.elements.length}`,
          );
        }
        if (appeared.length) changes.push(`appeared: ${appeared.join(", ")}`);
        if (disappeared.length) changes.push(`disappeared: ${disappeared.join(", ")}`);
      }
      // The readable text is the page's real output: a model that only sees
      // "DOM changed" has to ask for the page again. A short line delta is the
      // same evidence as a screenshot, as text.
      if (beforePage?.text && snapshot.page.text) {
        const beforeLines = new Set(
          beforePage.text
            .split(/\n+/)
            .map((line) => line.trim())
            .filter(Boolean),
        );
        const fresh = snapshot.page.text
          .split(/\n+/)
          .map((line) => line.trim())
          .filter((line) => line.length > 1 && !beforeLines.has(line))
          .slice(0, 4);
        if (fresh.length) {
          changes.push(
            `new text: ${fresh
              .map((line) => (line.length > 110 ? `${line.slice(0, 110)}…` : line))
              .join(" | ")}`,
          );
        }
      }
      return [
        base,
        changes.length
          ? `State changed: ${changes.join("; ")}.`
          : domChanged
            ? "The page DOM changed; URL and title stayed the same."
            : "No URL, title, control or DOM change detected.",
        `Now at: ${snapshot.page.url}`,
        `Title: ${snapshot.page.title}`,
        controls ? `Controls:\n${controls}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");
    } catch {
      return base;
    }
  };

  switch (action) {
    case "snapshot": {
      const snapshot = await agentSnapshot();
      const blind = Boolean(snapshot.page) && snapshot.elements.length === 0;
      return {
        ok: Boolean(snapshot.page),
        summary: snapshot.page ? `Read ${snapshot.page.title}` : "No page is open",
        content:
          describeSnapshot(snapshot) +
          (blind
            ? "\n\nNo DOM controls were exposed. This page is canvas or a closed widget: take screenshot {\"grid\":true}, read the cell with the control, then use click_at or type_at {\"cell\":\"G4\",\"text\":\"...\"}."
            : ""),
        resource,
      };
    }

    case "read":
    case "read_page": {
      const url = String(args.url ?? args.target ?? args.link ?? "").trim();
      if (url) {
        const page = await obscuraFetch(url, {
          dump: args.dump === "text" ? "text" : args.dump === "links" ? "links" : "markdown",
          maxChars: Math.min(40_000, Math.max(2_000, Number(args.maxChars ?? 14_000) || 14_000)),
        });
        if (page.ok) {
          return {
            ok: true,
            summary: `Read ${url.replace(/^https?:\/\//, "").slice(0, 60)} · Obscura`,
            content: truncate(`URL: ${page.url}\n\n${page.text}`, 24_000),
            resource: page.url,
          };
        }
        // Fall back to the open visual tab only when there is one to read.
        const open = await agentSnapshot().catch(() => null);
        if (!open?.page) return fail(page.error ?? `Could not read ${url}.`);
      }
      const snapshot = await agentSnapshot();
      if (!snapshot.page) {
        return fail("No page is open. Pass a url to read: browser {\"action\":\"read\",\"url\":\"https://example.com\"}.");
      }
      return {
        ok: true,
        summary: `Extracted ${snapshot.page.words} words`,
        content: truncate(
          `URL: ${snapshot.page.url}\nTitle: ${snapshot.page.title}\n\n${snapshot.page.text}`,
          20_000,
        ),
        resource,
      };
    }

    case "research":
    case "browse":
    case "deep_research": {
      const urls = Array.isArray(args.urls)
        ? args.urls.map((value) => String(value))
        : typeof args.urls === "string"
          ? args.urls.split(/[\s,]+/).filter(Boolean)
          : [];
      const url = typeof args.url === "string" ? args.url : typeof args.target === "string" ? args.target : "";
      const query = String(args.query ?? args.q ?? "").trim();
      const maxPages = Math.min(
        5,
        Math.max(1, Number(args.maxPages ?? args.max_pages ?? args.pages ?? 3) || 3),
      );
      const research = await obscuraResearch({
        url,
        urls,
        query,
        maxPages,
        maxCharsPerPage: Math.min(12_000, Math.max(2_500, Number(args.maxChars ?? 6_000) || 6_000)),
      });
      if (!research.ok) return fail(research.error ?? "Could not read those pages.");
      const pages = research.pages
        .map((page, index) =>
          page.error
            ? `${index + 1}. ${page.url}\n   (could not read: ${page.error})`
            : `${index + 1}. ${page.url}\n${page.text}`,
        )
        .join("\n\n---\n\n");
      const readCount = research.pages.filter((page) => !page.error).length;
      return {
        ok: true,
        summary: `Read ${readCount} page${readCount === 1 ? "" : "s"} · Obscura`,
        content: truncate(
          [
            `Research notes (${readCount} of ${research.pages.length} page${research.pages.length === 1 ? "" : "s"} read with Obscura, a fast headless browser).`,
            'Cite the URLs you use. When you recommend a site, show it with show {"kind":"site","url":"…","title":"…","summary":"…"}. For places or trips, use show {"kind":"map","title":"…","places":[…]}.',
            "",
            pages,
          ].join("\n"),
          28_000,
        ),
        resource: query || url || urls[0] || "research",
      };
    }

    case "extract":
    case "text": {
      const snapshot = await agentSnapshot();
      if (!snapshot.page) return fail("No page is open in the browser.");
      return {
        ok: true,
        summary: `Extracted ${snapshot.page.words} words`,
        content: truncate(
          `URL: ${snapshot.page.url}\nTitle: ${snapshot.page.title}\n\n${snapshot.page.text}`,
          20_000,
        ),
        resource,
      };
    }

    case "find": {
      const query = String(args.query ?? args.text ?? "").trim();
      if (!query) return fail("A query is required to find text.");
      const snapshot = await agentSnapshot();
      if (!snapshot.page) return fail("No page is open in the browser.");
      const needle = query.toLowerCase();
      const lines = snapshot.page.text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => line.toLowerCase().includes(needle))
        .slice(0, 12);
      return {
        ok: true,
        summary: lines.length
          ? `${lines.length} match${lines.length === 1 ? "" : "es"} for “${query}”`
          : `No match for “${query}”`,
        content: lines.length
          ? `Matches for “${query}” on ${snapshot.page.url}:\n${lines.join("\n")}`
          : `“${query}” does not appear in the readable text of ${snapshot.page.url}. Use snapshot to see the controls, or extract for the full text.`,
        resource,
      };
    }

    case "wait": {
      const text = String(args.text ?? "").trim();
      const gone = Boolean(args.gone) || args.state === "hidden" || args.state === "detached";
      const timeoutMs = Math.min(30_000, Math.max(250, Number(args.timeoutMs ?? args.timeout ?? 8000) || 8000));
      if (!text) {
        const delay = Math.min(30_000, Math.max(0, Number(args.ms ?? args.delayMs ?? 500) || 0));
        await new Promise((resolve) => setTimeout(resolve, delay));
        return {
          ok: true,
          summary: `Waited ${delay}ms`,
          content: await afterAction(`Waited ${delay}ms.`),
          resource,
        };
      }
      const met = await agentWaitForText(text, timeoutMs, gone);
      return met
        ? {
            ok: true,
            summary: gone ? `“${text}” is gone` : `Found “${text}”`,
            content: await afterAction(
              gone ? `“${text}” left the page.` : `“${text}” appeared on the page.`,
            ),
            resource,
          }
        : fail(
            gone
              ? `“${text}” was still on the page after ${timeoutMs}ms.`
              : `“${text}” did not appear within ${timeoutMs}ms.`,
          );
    }

    case "click": {
      if (typeof args.ref === "number" || typeof args.ref === "string") {
        const ok = await agentClickRef(String(args.ref));
        return ok
          ? {
              ok: true,
              summary: `Clicked element ${args.ref}`,
              content: await afterAction(`Clicked element ${args.ref}.`),
              resource,
            }
          : fail("That element ref is stale. Take a fresh snapshot and use its new ref.");
      }
      const target = String(args.target ?? args.selector ?? "");
      if (!target) return fail("A target or ref is required to click.");
      const ok = await agentClick(target);
      return ok
        ? {
            ok: true,
            summary: `Clicked “${target}”`,
            content: await afterAction(`Clicked ${target}.`),
            resource,
          }
        : fail(`Could not click “${target}”. Take a fresh snapshot and try a different label.`);
    }

    case "click_at": {
      const x = Number(args.x ?? NaN);
      const y = Number(args.y ?? NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return fail("click_at needs numeric x and y viewport coordinates.");
      }
      const ok = await agentClickAt(x, y);
      return ok
        ? {
            ok: true,
            summary: `Clicked at ${Math.round(x)}, ${Math.round(y)}`,
            content: await afterAction(`Clicked at ${Math.round(x)}, ${Math.round(y)}.`),
            resource,
          }
        : fail("Nothing was at those coordinates. Take a fresh snapshot and aim at a control.");
    }

    case "hover": {
      const target = String(args.target ?? args.selector ?? "");
      if (!target) return fail("A target or selector is required to hover.");
      const ok = await agentHover(target);
      return ok
        ? {
            ok: true,
            summary: `Hovered “${target}”`,
            content: await afterAction(`Hovered ${target}.`),
            resource,
          }
        : fail(`Could not find “${target}” to hover. Take a fresh snapshot.`);
    }

    case "select": {
      const target = String(args.target ?? args.selector ?? "");
      const value = String(args.value ?? args.text ?? "");
      if (!target || !value) return fail("A select target and value are required.");
      const ok = await agentSelect(target, value);
      return ok
        ? {
            ok: true,
            summary: `Selected “${value}”`,
            content: await afterAction(`Selected ${value} in ${target}.`),
            resource,
          }
        : fail(`Could not select “${value}” in “${target}”. Take a fresh snapshot.`);
    }

    case "check": {
      const target = String(args.target ?? args.selector ?? "");
      if (!target) return fail("A target or selector is required.");
      const checked = args.checked !== false;
      const ok = await agentCheck(target, checked);
      return ok
        ? {
            ok: true,
            summary: checked ? `Checked “${target}”` : `Unchecked “${target}”`,
            content: await afterAction(`${checked ? "Checked" : "Unchecked"} ${target}.`),
            resource,
          }
        : fail(`Could not change “${target}”. It may need a click by ref instead.`);
    }

    case "screenshot": {
      if (!vision) {
        return fail(
          "This model cannot see images. Use browser snapshot, extract, find or execute: they return the page as text with numbered controls.",
        );
      }
      const grid = Boolean(args.grid ?? args.annotate);
      const shot = await agentScreenshot({ grid });
      if (!shot.ok || !shot.image) {
        return fail(
          shot.error ||
            "Could not capture the page. In the desktop app the Browser tab must be on screen and Screen Recording allowed.",
        );
      }
      const page = await agentPage().catch(() => null);
      return {
        ok: true,
        summary: page?.title
          ? grid
            ? `Saw ${page.title} with a click grid`
            : `Saw ${page.title}`
          : "Captured the page",
        content: [
          "Screenshot of the live page is attached to this result.",
          page?.url ? `URL: ${page.url}` : "",
          shot.width && shot.height
            ? `Image size: ${shot.width}×${shot.height}. The grid is 16 columns (A–P) by 10 rows (1–10).`
            : "",
          grid
            ? "Grid overlay: each cell is a rectangle of the viewport. To act without DOM controls, name the cell (for example G4), click its centre with type_at {\"cell\":\"G4\",\"text\":\"...\"} or look up the pixel centre with this arithmetic: x = (columnIndex + 0.5) × width / 16, y = (rowIndex + 0.5) × height / 10."
            : "Pass {\"grid\":true} when controls cannot be read from the DOM; the labelled grid gives you coordinates for click_at and type_at.",
          "Use it to check what the page actually shows; the DOM text alone cannot show overlays, canvases or layout.",
        ]
          .filter(Boolean)
          .join("\n"),
        images: [shot.image],
        resource,
      };
    }

    case "type_at": {
      const text = String(args.text ?? args.value ?? "");
      if (!text) return fail("type_at needs the text to type.");
      let x = Number(args.x ?? NaN);
      let y = Number(args.y ?? NaN);
      // A grid cell is authoritative when given; the model read it off a
      // labelled screenshot, so it does not have to do the pixel arithmetic.
      const cell = String(args.cell ?? "").trim().toUpperCase();
      const match = /^([A-P])\s*(\d|10)$/.exec(cell);
      if (match) {
        const size = await agentEvaluate(
          "({ width: window.innerWidth, height: window.innerHeight })",
        ).catch(() => null);
        const viewport = (size?.value ?? null) as { width?: number; height?: number } | null;
        const width = Number(viewport?.width ?? 0);
        const height = Number(viewport?.height ?? 0);
        if (width > 0 && height > 0) {
          x = (match[1].charCodeAt(0) - 65 + 0.5) * (width / 16);
          y = (Number(match[2]) - 1 + 0.5) * (height / 10);
        }
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return fail("type_at needs the cell from a grid screenshot, or numeric x and y viewport coordinates.");
      }
      const clicked = await agentClickAt(x, y);
      if (!clicked) return fail("Nothing was at those coordinates to focus.");
      await new Promise((resolve) => setTimeout(resolve, 140));
      const typed = await agentTypeResult(text, undefined, Boolean(args.submit));
      if (!typed.ok) return fail(typed.error || "The field did not take the text.");
      return {
        ok: true,
        summary: `Clicked ${Math.round(x)}, ${Math.round(y)} and typed`,
        content: await afterAction(
          `Clicked at ${Math.round(x)}, ${Math.round(y)} and typed into the field${
            typed.value ? ` (now reads: ${typed.value})` : ""
          }.`,
        ),
        resource,
      };
    }

    case "read_all":
    case "full_text":
    case "entire_page": {
      // Lazy content only exists after it has been near the viewport, so the
      // page is walked to the bottom first and then put back where it started.
      const script = `(async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const start = window.scrollY;
        const step = Math.max(400, Math.floor(window.innerHeight * 0.85));
        let height = document.documentElement.scrollHeight;
        for (let index = 0; index < 80 && index * step <= height + step; index += 1) {
          window.scrollTo(0, index * step);
          await wait(120);
          height = Math.max(height, document.documentElement.scrollHeight);
        }
        // Put the page back exactly where it was. Smooth scrolling and scroll
        // anchoring can move it again, so re-assert once after a beat.
        window.scrollTo({ top: start, left: 0, behavior: "instant" });
        await wait(150);
        if (Math.abs(window.scrollY - start) > 2) {
          window.scrollTo({ top: start, left: 0, behavior: "instant" });
          await wait(120);
        }
        const main = document.querySelector("main, article, [role=main]") || document.body;
        const text = (main.innerText || "").trim();
        const links = Array.from(document.querySelectorAll("a[href]"))
          .slice(0, 300)
          .map((anchor) => (anchor.textContent || "").trim().slice(0, 80) + " -> " + anchor.href)
          .filter((line) => line.length > 4);
        return {
          url: location.href,
          title: document.title,
          height: height,
          links: links.length,
          text: text.slice(0, 24000),
          truncated: text.length > 24000,
        };
      })()`;
      const result = await agentExecute(script, 60_000);
      if (!result.ok) {
        return fail(`Could not read the whole page: ${result.error ?? "unknown error"}`);
      }
      const value = result.value as
        | { url?: string; title?: string; height?: number; links?: number; text?: string; truncated?: boolean }
        | undefined;
      if (!value || typeof value.text !== "string") {
        return fail("The page did not return its text.");
      }
      return {
        ok: true,
        summary: `Read the whole page (${value.text.length.toLocaleString()} characters)`,
        content: truncate(
          [
            `URL: ${value.url}`,
            `Title: ${value.title}`,
            `Page height: ${value.height} px · links: ${value.links}`,
            value.truncated
              ? "This is the first 24,000 characters; ask for a specific section if you need the rest."
              : "The whole page is below; nothing was left out.",
            "",
            value.text,
          ].join("\n"),
          26_000,
        ),
        resource,
      };
    }

    case "execute":
    case "run":
    case "js": {
      const code = String(args.code ?? args.script ?? args.js ?? "").trim();
      if (!code) return fail("execute needs code to run in the live page.");
      const timeoutMs = Math.min(60_000, Math.max(1_000, Number(args.timeoutMs ?? 12_000) || 12_000));
      const result = await agentExecute(code, timeoutMs);
      const images: ChatImage[] = [];
      if (args.screenshot && vision) {
        const shot = await agentScreenshot();
        if (shot.ok && shot.image) images.push(shot.image);
      }
      const value = result.value === undefined ? "undefined" : JSON.stringify(result.value, null, 2);
      return {
        ok: result.ok,
        summary: result.ok ? "Ran page code" : "Page code failed",
        content: truncate(
          [
            result.ok
              ? "Page code finished. The session stays open for the next call."
              : `Page code failed: ${result.error ?? "unknown error"}`,
            `Value:\n${value}`,
            result.logs.length ? `Console:\n${result.logs.join("\n")}` : "",
            images.length ? "A screenshot of the page is attached." : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
          16_000,
        ),
        images: images.length ? images : undefined,
        resource,
      };
    }

    case "evaluate": {
      const code = String(args.code ?? "").trim();
      if (!code) return fail("evaluate needs code to run in the page.");
      const result = await agentEvaluate(code);
      if (!result.ok) return fail(result.error || "The page could not run that script.");
      const value = JSON.stringify(result.value ?? null);
      return {
        ok: true,
        summary: "Ran page script",
        content: truncate(`Page returned:\n${value ?? "null"}`, 12_000),
        resource,
      };
    }

    case "type":
    case "fill": {
      const text = String(args.text ?? args.value ?? "");
      if (!text && !args.clear) return fail("Text is required.");
      const typed = await agentTypeResult(
        text,
        typeof args.selector === "string" ? args.selector : undefined,
        Boolean(args.submit),
      );
      if (typed.ok && args.submit) {
        await waitForNavigation("", 6_000, beforePage?.url ?? "");
      }
      return typed.ok
        ? {
            ok: true,
            summary: args.submit ? "Typed and submitted" : "Typed into the page",
            content: await afterAction(
              typed.value ? `Typed into the page. The field now reads: ${typed.value}` : "Typed into the page.",
            ),
            resource,
          }
        : fail(
            typed.error ||
              "No editable field was found. Click the field or expression row first, then type.",
          );
    }

    case "press": {
      const key = String(args.key ?? "Enter");
      const ok = await agentPress(key);
      return ok
        ? {
            ok: true,
            summary: `Pressed ${key}`,
            content: await afterAction(`Pressed ${key}.`),
            resource,
          }
        : fail(`Could not press ${key}.`);
    }

    case "enter": {
      const ok = await agentEnter();
      return ok
        ? { ok: true, summary: "Pressed Enter", content: await afterAction("Pressed Enter."), resource }
        : fail("Could not press Enter.");
    }

    case "scroll": {
      // A named control is the precise form: the page already told us where it
      // is, so jump to it once instead of estimating wheel steps.
      const ref = String(args.ref ?? "").trim();
      if (ref) {
        const jumped = await agentScrollTo(ref);
        return jumped
          ? {
              ok: true,
              summary: `Jumped to ${ref}`,
              content: await afterAction(`Scrolled ${ref} into view.`),
              resource,
            }
          : fail(`Could not find ${ref} to scroll to. Take a fresh snapshot.`);
      }
      const where = String(args.to ?? "").trim().toLowerCase();
      const dy =
        where === "bottom" || where === "end"
          ? 100000
          : where === "top" || where === "start"
            ? -100000
            : where === "page"
              ? 900
              : Number(args.dy ?? 700);
      const ok = await agentScroll(dy);
      return ok
        ? {
            ok: true,
            summary: dy >= 0 ? "Scrolled down" : "Scrolled up",
            content: await afterAction(
              where === "bottom" || where === "top"
                ? `Jumped to the ${where}.`
                : `Scrolled ${Math.abs(dy)}px.`,
            ),
            resource,
          }
        : fail("Could not scroll the page.");
    }

    case "open_in_chrome": {
      // Chrome is opt-in: the app's own browser is the default surface, so a
      // model must not send an ordinary page or a login to Chrome on its own.
      const address = parseBrowserAddress(String(args.url ?? ""));
      if (!address.ok) return fail(address.error);
      const opened = await openInChrome(address.url);
      return opened
        ? {
            ok: true,
            summary: "Opened in Chrome for sign-in",
            content:
              "Opened the page in the user's real Chrome profile. Ask the user to finish signing in there, then use the Chrome engine to read the authenticated page.",
            resource,
          }
        : fail("Could not open Chrome. The desktop app is required.");
    }

    case "tabs": {
      const tabs = await agentTabs();
      return {
        ok: tabs.length > 0,
        summary: tabs.length ? `${tabs.length} open tab${tabs.length === 1 ? "" : "s"}` : "No tabs are available",
        content: tabs.length
          ? tabs
              .map(
                (tab, index) =>
                  `${index}. ${tab.active ? "● " : "  "}${tab.title}\n   id: ${tab.id}\n   ${tab.url}`,
              )
              .join("\n")
          : "No browser tab could be read. Open Lantas Browser or connect Chrome.",
        resource,
      };
    }

    case "switch_tab": {
      const target = args.id ?? args.tab ?? args.index;
      const ok = await agentSwitchTab(target as string | number | undefined);
      return ok
        ? {
            ok: true,
            summary: `Switched to tab ${String(target ?? "active")}`,
            content: await afterAction(`Switched to tab ${String(target ?? "active")}.`),
            resource,
          }
        : fail("That tab does not exist, or the browser is not open.");
    }

    case "new_tab": {
      const address = parseBrowserAddress(String(args.url ?? ""));
      if (!address.ok) return fail(address.error);
      if (isSearchResults(address.url) && !/\bsearch/i.test(task)) {
        return fail(
          "That is a search-results address. Decide the real page and open it; only search when the user actually said search.",
        );
      }
      const ok = await agentNewTab(address.url);
      return ok
        ? {
            ok: true,
            summary: `Opened a new tab at ${address.url}`,
            content: await afterAction(`Opened a new tab at ${address.url}.`),
            resource,
          }
        : fail("Could not open a new browser tab.");
    }

    case "close_tab": {
      const target = args.id ?? args.tab ?? args.index;
      const ok = await agentCloseTab(target as string | number | undefined);
      return ok
        ? {
            ok: true,
            summary: `Closed tab ${String(target ?? "active")}`,
            content: await afterAction(`Closed tab ${String(target ?? "active")}.`),
            resource,
          }
        : fail("That tab does not exist, the browser is not open, or it is the last tab.");
    }

    /**
     * A whole browsing job, handed to the local browser-use engine in its own
     * process. Step-by-step actions above stay the default; this is for tasks
     * that need a real browser (trusted input, downloads, sign-in, multi-page
     * work) rather than one synthesised click.
     */
    case "steps": {
      const raw = Array.isArray(args.steps)
        ? args.steps
        : Array.isArray(args.actions)
          ? args.actions
          : [];
      if (!raw.length) {
        return fail(
          'steps needs a non-empty array, for example {"action":"steps","steps":[{"action":"click","ref":12},{"action":"type","text":"2x + 4"},{"action":"press","key":"Enter"}]}',
        );
      }
      if (raw.length > 12) return fail("A batch is limited to 12 steps. Send the rest as the next call.");
      const log: string[] = [];
      let stopped = "";
      for (let index = 0; index < raw.length; index += 1) {
        const step =
          raw[index] && typeof raw[index] === "object"
            ? ({ ...(raw[index] as Record<string, unknown>) } as Record<string, unknown>)
            : {};
        const stepAction = String(step.action ?? "").toLowerCase();
        if (!stepAction || stepAction === "steps" || stepAction === "run" || stepAction === "task") {
          log.push(`${index + 1}. skipped (${stepAction || "no action"})`);
          continue;
        }
        const outcome = await runBrowserTool(step, drive, task, true, vision);
        log.push(`${index + 1}. ${stepAction}: ${outcome.summary}`);
        if (!outcome.ok) {
          stopped = `${stepAction} failed — ${outcome.content}`;
          break;
        }
        // A tick between steps lets React and canvas editors commit before the
        // next action looks for what the step was supposed to produce.
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      const body = await afterAction(
        [`Ran ${raw.length} step${raw.length === 1 ? "" : "s"}.`, ...log, stopped]
          .filter(Boolean)
          .join("\n"),
      );
      return {
        ok: !stopped,
        summary: stopped
          ? `Batch stopped at ${stopped.split(" — ")[0]}`
          : `Ran ${raw.length} browser step${raw.length === 1 ? "" : "s"}`,
        content: body,
        resource,
      };
    }

    case "task": {
      const goal = String(args.task ?? args.goal ?? args.prompt ?? "").trim();
      if (!goal) {
        return fail("A task is required, for example: open example.com and read the first heading.");
      }
      const engine = await engineHealth();
      if (!engine.ok) {
        return fail(`${engine.detail} Then call task again, or keep using navigate and click here.`);
      }
      const run = await engineTask(goal, Number(args.maxSteps ?? 25) || 25);
      if (!run.ok) return fail(run.error || "The browser engine did not finish that task.");
      return {
        ok: true,
        summary: "Browser task finished",
        content: [
          run.result || "The engine finished but wrote no final answer.",
          run.steps.length
            ? `Steps it took:\n${run.steps.slice(0, 12).join("\n")}`
            : "",
          "It ran in its own Chromium window with the local profile, not in the embedded tab.",
        ]
          .filter(Boolean)
          .join("\n\n"),
        resource,
      };
    }

    case "navigate": {
      const address = parseBrowserAddress(String(args.url ?? ""));
      if (!address.ok) return fail(address.error);
      const url = address.url;
      if (isSearchResults(url) && !/\bsearch/i.test(task)) {
        return fail(
          "That is a search-results address. The user asked you to open something, so decide the real page and navigate straight to it; only search when they actually said search.",
        );
      }
      const ok = await agentNavigate(url);
      return ok
        ? { ok: true, summary: `Opened ${url}`, content: await afterAction(`Navigated to ${url}.`), resource }
        : fail(`Could not open ${url}. Start Lantas Browser or Chrome first.`);
    }

    case "back":
    case "forward": {
      const ok = await agentHistory(action);
      return ok
        ? { ok: true, summary: `Went ${action}`, content: await afterAction(`History: ${action}.`), resource }
        : fail(`Could not go ${action}.`);
    }

    case "reload": {
      const ok = await agentReload();
      return ok
        ? { ok: true, summary: "Reloaded the page", content: await afterAction("Reloaded."), resource }
        : fail("Could not reload.");
    }

    default:
      return fail(
        `Unknown browser action ${action || "(none)"}. Use read {"url"} or research {"query"|"urls"} (Obscura), snapshot, extract, find, wait, click, click_at, hover, type, fill, select, check, evaluate, press, scroll, steps, tabs, switch_tab, new_tab, close_tab, navigate, task, open_in_chrome, back, forward or reload.`,
      );
  }
}

async function runIntegrationTool(args: Record<string, unknown>): Promise<ToolOutcome> {
  const action = String(args.action ?? "").toLowerCase();
  const resource = toolResource({ name: "integrations", args });

  if (!keyPresent()) {
    return {
      ok: false,
      summary: "Composio key missing",
      content:
        "No Composio key is saved. Ask the user to add theirs in Integrations → Marketplace, then retry.",
      resource,
    };
  }

  try {
    switch (action) {
      case "apps": {
        const toolkits = await activeToolkits();
        return {
          ok: true,
          summary: `${toolkits.length} connected app${toolkits.length === 1 ? "" : "s"}`,
          content: toolkits.length
            ? `Connected apps: ${toolkits.join(", ")}.`
            : "No apps are connected yet. The user can connect one in Integrations.",
          resource,
        };
      }

      case "inbox": {
        const limit = Math.min(300, Math.max(1, Number(args.limit ?? 40) || 40));
        const items = await fetchInbox(limit, String(args.query ?? "is:unread"));
        return {
          ok: true,
          summary: `Read ${items.length} message${items.length === 1 ? "" : "s"}`,
          content: items.length
            ? items
                .map(
                  (item, index) =>
                    `${index + 1}. ${item.subject}\n   from: ${item.from || "unknown"}\n   date: ${item.date || "unknown"}\n   id: ${item.id}\n   ${item.snippet}`,
                )
                .join("\n\n")
            : "No messages matched. The mailbox may be empty for that query.",
          resource,
        };
      }

      case "search_email": {
        const raw = String(args.query ?? "").trim();
        const query = gmailQuery(raw);
        const limit = Math.min(300, Math.max(1, Number(args.limit ?? 100) || 100));
        let items = await searchEmails(query, limit);
        let widened = false;
        // A name search can be narrower than the mail actually is (display name
        // vs. address). Looking once more with the words alone finds the rest
        // instead of reporting an empty mailbox.
        if (!items.length && query !== raw) {
          items = await searchEmails(raw, limit);
          widened = true;
        }
        return {
          ok: true,
          summary: `${items.length} message${items.length === 1 ? "" : "s"} for ${raw || query}`,
          content: items.length
            ? `Query: ${query}${widened ? ` (widened to ${raw})` : ""}\n\n` +
              items
                .map(
                  (item, index) =>
                    `${index + 1}. ${item.subject}\n   from: ${item.from || "unknown"}\n   date: ${item.date || "unknown"}\n   id: ${item.id}\n   ${item.snippet}`,
                )
                .join("\n\n")
            : `No messages matched “${raw}” (Gmail query: ${query}). Try inbox with {"query":"in:anywhere ${raw}"} before telling the user there is nothing there.`,
          resource,
        };
      }

      case "connect":
      case "connect_app": {
        const toolkit = String(args.toolkit ?? args.app ?? args.name ?? args.slug ?? "")
          .trim()
          .toLowerCase();
        if (!toolkit) {
          return {
            ok: false,
            summary: "An app is required",
            content: 'Say which app to connect: integrations {"action":"connect","toolkit":"gmail"}.',
            resource,
          };
        }
        const url = await connectToolkit(toolkit);
        let opened = false;
        try {
          const { openExternal } = await import("./native");
          opened = await openExternal(url);
        } catch {
          opened = false;
        }
        return {
          ok: true,
          summary: `Connect ${appNameFor(toolkit)}`,
          content: opened
            ? `Opened the ${appNameFor(toolkit)} sign-in page in the browser. Ask the user to finish signing in there, then check the connection with integrations {"action":"apps"} before using the app. Connect link: ${url}`
            : `Open this link to connect ${appNameFor(toolkit)}, then finish signing in: ${url}. After that, check the connection with integrations {"action":"apps"}.`,
          resource,
        };
      }

      case "tools": {
        const toolkit = String(args.toolkit ?? "");
        if (!toolkit) {
          return {
            ok: false,
            summary: "A toolkit is required",
            content: "Pass the toolkit slug, for example gmail or slack.",
            resource,
          };
        }
        const tools = await listToolkitTools(toolkit);
        return {
          ok: true,
          summary: `${tools.length} ${toolkit} tools`,
          content: tools.length
            ? tools.map((tool) => `${tool.slug} — ${tool.description}`).join("\n")
            : `${toolkit} exposes no tools, or the app is not available on this Composio project.`,
          resource,
        };
      }

      case "run":
      case "send":
      case "send_email":
      case "send_message":
      case "reply": {
        const slug = resolveIntegrationSlug(args);
        if (!slug) {
          return {
            ok: false,
            summary: "A tool slug is required",
            content:
              'Pass the exact Composio tool slug from the tools action, or a short call such as integrations {"action":"run","toolkit":"gmail","slug":"GMAIL_SEND_EMAIL","arguments":{"recipient_email":"…","subject":"…","body":"…"}}.',
            resource,
          };
        }
        const toolkit = String(args.toolkit ?? slug.split("_")[0] ?? "").toLowerCase();
        // A stringified `arguments` object (a common model slip) is parsed so
        // the action still runs, and so bubble edits land in the same place.
        let argumentSource: Record<string, unknown> = {};
        if (args.arguments && typeof args.arguments === "object") {
          argumentSource = { ...(args.arguments as Record<string, unknown>) };
        } else if (typeof args.arguments === "string" && args.arguments.trim().startsWith("{")) {
          try {
            const parsedArgs = JSON.parse(args.arguments);
            if (parsedArgs && typeof parsedArgs === "object") {
              argumentSource = { ...(parsedArgs as Record<string, unknown>) };
            }
          } catch {
            /* leave empty; the error below explains what is missing */
          }
        }
        for (const helper of ["action", "toolkit", "slug", "tool"]) delete argumentSource[helper];
        const nested = argumentSource;
        const payload: Record<string, unknown> = { ...nested };
        // Short Gmail calls keep to/subject/body at the top level.
        if (/^(gmail|outlook|email|mail)$/.test(toolkit)) {
          const aliases: Record<string, string> = {
            to: "recipient_email",
            recipient: "recipient_email",
            subject: "subject",
            body: "body",
            message: "body",
            text: "body",
            cc: "cc",
            bcc: "bcc",
          };
          for (const [top, target] of Object.entries(aliases)) {
            if (payload[target] !== undefined) continue;
            // The alias may sit inside `arguments` or at the top level of the
            // call; an edited bubble keeps both in sync, so either works.
            const value = payload[top] !== undefined ? payload[top] : args[top];
            if (value !== undefined) payload[target] = value;
          }
          if (slug === "GMAIL_SEND_EMAIL") {
            const first = payload.recipient_email ?? payload.recipients ?? payload.to;
            if (Array.isArray(first)) payload.recipient_email = first[0] ?? "";
            // Gmail's schema takes recipient_email, subject and body only. A
            // call that used the short alias names must not forward those as
            // unknown arguments, or Composio rejects the send.
            for (const alias of [
              "to",
              "recipient",
              "recipients",
              "recipient_emails",
              "message",
              "message_body",
              "text",
              "content",
              "title",
            ]) {
              delete payload[alias];
            }
            if (typeof payload.recipient_email === "string" && !payload.recipient_email.trim()) {
              return {
                ok: false,
                summary: "A recipient is required",
                content: 'Pass the address: {"recipient_email":"name@example.com","subject":"…","body":"…"}.',
                resource,
              };
            }
          }
        }
        // Refresh the connected-app list once so a stale cache can never say
        // an app is missing when the account is active in Composio.
        if (toolkit === "gmail" || toolkit === "googledrive" || toolkit === "googlecalendar") {
          try {
            await activeToolkits();
          } catch {
            /* the key check below explains a real problem */
          }
        }
        const data = await executeTool(slug, payload);
        return {
          ok: true,
          summary: `Ran ${slug}`,
          content: truncate(JSON.stringify(data, null, 2), 20_000),
          resource: slug,
        };
      }

      default:
        return {
          ok: false,
          summary: `Unknown integration action ${action || "(none)"}`,
          content:
            "Use apps, connect, tools, inbox, search_email or run. Never guess a tool slug; list tools for the app first.",
          resource,
        };
    }
  } catch (error) {
    return {
      ok: false,
      summary: error instanceof Error ? error.message.slice(0, 160) : String(error),
      content: `Integration call failed: ${error instanceof Error ? error.message : String(error)}`,
      resource,
    };
  }
}

/* ---------------------------------------------------------- CLI-Anything -- */

/**
 * CLI-Anything turns installed applications into agent-native CLIs. The app
 * owns a private environment for it so nothing lands in the user's global
 * Python, and the model reaches every harness through `cli-hub` by name.
 */
const HUB_HOME = '"$HOME/Library/Application Support/Lantas/tools/cli-anything"';
const HUB_BIN = `${HUB_HOME}/bin/cli-hub`;
/** Where `cli source` puts repositories it clones for the agent to read. */
const SRC_HOME = '"$HOME/Library/Application Support/Lantas/tools/src"';

function shellArg(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

function clipOutput(text: string, limit = 6000): string {
  const trimmed = text.trim();
  return trimmed.length > limit ? `…${trimmed.slice(-limit)}` : trimmed;
}

async function runCliAnything(
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "status").toLowerCase();
  const name = String(args.name ?? "").trim();
  const query = String(args.query ?? args.q ?? "").trim();
  const extra = (Array.isArray(args.args) ? args.args : []).map((value) => String(value));
  const cwd = context.root || "~";
  const resource = name ? `cli-anything:${name}` : "cli-anything";

  const fail = (summary: string, content: string): ToolOutcome => ({
    ok: false,
    summary,
    content,
    resource,
  });

  if (name && !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) {
    return fail(
      "That CLI name is not valid",
      "A CLI-Anything name is a short identifier such as libreoffice, blender, gimp or inkscape — search for it first.",
    );
  }

  // Where is the hub? The user's PATH first, then the environment Lantas owns.
  const probe = await runTerminalCommand(
    cwd,
    `command -v cli-hub 2>/dev/null || true; if [ -x ${HUB_BIN} ]; then echo LANTAS_HUB; fi`,
    20_000,
  );
  const probeLines = probe.output
    .map((line) => line.replace(/^\[stderr\] /, "").trim())
    .filter(Boolean);
  const onPath = probeLines.find((line) => line !== "LANTAS_HUB" && line.endsWith("cli-hub"));
  const hub = probeLines.includes("LANTAS_HUB") ? HUB_BIN : (onPath ?? "");

  if (action === "status") {
    const python = await runTerminalCommand(
      cwd,
      "python3 --version 2>&1 || echo missing; command -v gh >/dev/null 2>&1 && echo 'gh: on PATH' || echo 'gh: not installed (git is used instead)'",
      20_000,
    );
    const version = python.output
      .map((line) => line.replace(/^\[stderr\] /, "").trim())
      .find((line) => line) ?? "not installed";
    const ready = hub ? `CLI-Hub: ${hub.replace(HUB_HOME, "~/Library/Application Support/Lantas/tools/cli-anything")}` : "CLI-Hub: not set up yet — install a CLI and Lantas will create a private environment for it.";
    return {
      ok: true,
      summary: hub ? "CLI-Anything is ready" : "CLI-Anything needs its first install",
      content: [
        `Python: ${version}`,
        ready,
        hub
          ? "Browse with {\"action\":\"list\"} or search for a capability, then run a harness by name."
          : "Ask for an install (for example libreoffice) and the private environment plus CLI-Hub are created under ~/Library/Application Support/Lantas/tools.",
        "Harnesses drive the real application, so the application itself must be installed on this Mac (LibreOffice, Blender, GIMP …).",
      ].join("\n"),
      resource,
    };
  }

  let command = "";
  let missing = "";
  if (action === "list") {
    if (!hub) missing = "CLI-Hub is not installed yet.";
    command = `${hub} list`;
  } else if (action === "search") {
    if (!query) return fail("A search needs a query", "Pass query, e.g. {\"action\":\"search\",\"query\":\"video editing\"}.");
    if (!hub) missing = "CLI-Hub is not installed yet.";
    command = `${hub} search ${shellArg(query)}`;
  } else if (action === "info") {
    if (!name) return fail("An info lookup needs a name", "Pass name, e.g. {\"action\":\"info\",\"name\":\"libreoffice\"}.");
    if (!hub) missing = "CLI-Hub is not installed yet.";
    command = `${hub} info ${shellArg(name)}`;
  } else if (action === "install") {
    if (!name) return fail("An install needs a name", "Pass name, e.g. {\"action\":\"install\",\"name\":\"libreoffice\"}.");
    const setup = hub
      ? ""
      : `/usr/bin/env python3 -m venv ${HUB_HOME} && ${HUB_HOME}/bin/pip install --quiet --upgrade pip cli-anything-hub`;
    command = setup
      ? `${setup} && ${HUB_BIN} install ${shellArg(name)}`
      : `${hub} install ${shellArg(name)}`;
  } else if (action === "source") {
    const repo = String(args.repo ?? args.url ?? args.name ?? "").trim();
    if (!repo) {
      return fail(
        "A source clone needs a repo",
        'Pass a repository, e.g. {"action":"source","repo":"HKUDS/CLI-Anything"} or a full https URL.',
      );
    }
    const folder =
      repo.replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "").split("/").filter(Boolean).pop() ??
      "app";
    const url = repo.includes("://") ? repo : `https://github.com/${repo}.git`;
    command = `mkdir -p ${SRC_HOME} && cd ${SRC_HOME} && (command -v gh >/dev/null 2>&1 && gh repo clone ${shellArg(repo)} ${shellArg(folder)} || git clone --depth 1 ${shellArg(url)} ${shellArg(folder)})`;
  } else if (action === "run") {
    if (!name) return fail("Running a CLI needs a name", "Pass name and, when it has subcommands, args: {\"action\":\"run\",\"name\":\"libreoffice\",\"args\":[\"--help\"]}.");
    if (!hub) {
      return fail(
        "CLI-Hub is not installed yet",
        `Install ${name} first with {\"action\":\"install\",\"name\":\"${name}\"}.`,
      );
    }
    // `--` keeps the harness's own flags (--json, --project) out of cli-hub's
    // Click parser, which would otherwise claim them for `launch` itself.
    command = `${hub} launch ${shellArg(name)}${extra.length ? ` -- ${extra.map(shellArg).join(" ")}` : ""}`;
  } else {
    return fail(
      `Unknown cli action: ${action}`,
      "Available actions are status, list, search, info, install and run.",
    );
  }

  if (missing) {
    return fail("CLI-Hub is not installed yet", `${missing} Run {\"action\":\"install\",\"name\":\"<cli>\"} and Lantas sets it up privately.`);
  }

  const started = Date.now();
  const result = await runTerminalCommand(
    cwd,
    command,
    action === "install" || action === "run" || action === "source" ? 300_000 : 60_000,
  );
  const output = clipOutput(result.output.join("\n"));
  const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
  const ok = result.code === 0 && !result.timedOut;
  const header = result.timedOut
    ? `cli-hub ${action} timed out after ${seconds}s.`
    : `cli-hub ${action} exited ${result.code}.`;

  return {
    ok,
    summary: `${
      action === "run"
        ? "Ran"
        : action === "install"
          ? "Installed"
          : action === "source"
            ? "Cloned"
            : "CLI-Hub"
    } ${name || action}`,
    content: [
      header,
      output || "(no output)",
      ok
        ? "Continue only from what this output shows. Harnesses print JSON when given --json; read the result before claiming the work is done."
        : "Read the error: a missing application, a bad argument or a missing Python toolchain are the usual causes. Fix it rather than repeating the same call.",
    ].join("\n\n"),
    resource,
  };
}

/** GitHub actions from the connected account, usable by the coding agent. */
/**
 * Routines: scheduled prompts the app runs by itself. Asking in chat is the
 * short path to the same feature a form would set up.
 */
function runRoutineTool(args: Record<string, unknown>): ToolOutcome {
  const action = String(args.action ?? "list").trim().toLowerCase();
  const fail = (summary: string, content: string): ToolOutcome => ({
    ok: false,
    summary,
    content,
    resource: `routine ${action}`,
  });
  const find = () => {
    const wanted = String(args.id ?? args.name ?? "").trim().toLowerCase();
    if (!wanted) return null;
    const list = loadRoutines();
    return (
      list.find((item) => item.id.toLowerCase() === wanted) ??
      list.find((item) => item.name.toLowerCase() === wanted) ??
      list.find((item) => item.name.toLowerCase().includes(wanted)) ??
      null
    );
  };
  const describe = (item: ReturnType<typeof loadRoutines>[number]) =>
    `${item.name} [id ${item.id}] — ${cronText(item.schedule)} (${item.schedule}) — ${item.enabled ? "on" : "paused"}${
      item.nextRunAt ? ` — next run ${new Date(item.nextRunAt).toLocaleString()}` : ""
    }`;
  const cleanScheduleInput = (raw: unknown): string => {
    const value = String(raw ?? "").trim().replace(/\s+/g, " ");
    if (!value) return "";
    const preset = CRON_PRESETS.find(
      (entry) =>
        entry.cron === value || entry.label.toLowerCase() === value.toLowerCase(),
    );
    if (preset) return preset.cron;
    const hour = (rawHour: string | undefined, rawMinute: string | undefined, rawMeridiem: string | undefined) => {
      let h = Number(rawHour ?? 9);
      const m = Number(rawMinute ?? 0);
      const meridiem = (rawMeridiem ?? "").toLowerCase();
      if (meridiem === "pm" && h < 12) h += 12;
      if (meridiem === "am" && h === 12) h = 0;
      return `${Number.isFinite(m) ? m : 0} ${Number.isFinite(h) ? h : 9}`;
    };
    const daily = /^every day(?: at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value);
    if (daily) return `${hour(daily[1], daily[2], daily[3])} * * *`;
    const weekdays = /^every weekday(?: at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value);
    if (weekdays) return `${hour(weekdays[1], weekdays[2], weekdays[3])} * * 1-5`;
    if (/^every hour$/i.test(value)) return "0 * * * *";
    if (/^every 15 minutes$/i.test(value)) return "*/15 * * * *";
    return value;
  };
  if (action === "list" || action === "ls") {
    const list = loadRoutines();
    return {
      ok: true,
      summary: `Routines · ${list.length}`,
      content: list.length
        ? `Scheduled routines:\n${list.map((item) => `- ${describe(item)}`).join("\n")}`
        : "No routines yet. Create one with routine {\"action\":\"create\",\"name\":\"…\",\"prompt\":\"…\",\"schedule\":\"0 9 * * *\"}.",
      resource: "routine list",
    };
  }
  if (action === "create" || action === "add") {
    const name = String(args.name ?? "").trim();
    const prompt = String(args.prompt ?? "").trim();
    const schedule = cleanScheduleInput(args.schedule ?? args.cron);
    if (!name || !prompt) {
      return fail("Routine needs a name and a prompt", 'Pass {"action":"create","name":"Morning brief","prompt":"Summarise my day","schedule":"0 9 * * *"}.');
    }
    if (!cronValid(schedule)) {
      return fail(
        `Invalid schedule: ${schedule || "(empty)"}`,
        `Use a 5-field cron rule (minute hour day month weekday). Examples: ${CRON_PRESETS.map((item) => `${item.label} = ${item.cron}`).join("; ")}.`,
      );
    }
    const routine = createRoutine({
      name,
      prompt,
      schedule,
      enabled: args.paused === true || args.enabled === false ? false : true,
      notify: args.notify !== false,
    });
    return {
      ok: true,
      summary: `Routine · created ${routine.name}`,
      content: `Created the routine "${routine.name}" [id ${routine.id}]. It runs ${cronText(routine.schedule)} (${routine.schedule}) while Lantas is open. It will run by itself on that schedule. Use action "run" with the id or name to start it now, "pause" to stop it, or "delete" to remove it.`,
      resource: `create ${routine.name}`,
    };
  }
  if (action === "run" || action === "run_now" || action === "start") {
    const routine = find();
    if (!routine) return fail("Routine not found", "Call routine list to see the names, or pass the routine id.");
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("lantas:run-routine", { detail: { id: routine.id } }));
    }
    return {
      ok: true,
      summary: `Routine · ran ${routine.name}`,
      content: `Started the routine "${routine.name}" now. Its answer opens in a new thread in Chats. The run log is in Tools → Routines.`,
      resource: `run ${routine.name}`,
    };
  }
  if (action === "pause" || action === "resume" || action === "enable" || action === "disable") {
    const routine = find();
    if (!routine) return fail("Routine not found", "Call routine list to see the names, or pass the routine id.");
    const enable = action === "resume" || action === "enable";
    const next = toggleRoutine(routine.id, enable);
    return {
      ok: true,
      summary: `Routine · ${enable ? "resumed" : "paused"} ${routine.name}`,
      content: next ? `${next.name} is now ${next.enabled ? "on" : "paused"}.${next.nextRunAt ? ` Next run: ${new Date(next.nextRunAt).toLocaleString()}.` : ""}` : `Updated ${routine.name}.`,
      resource: `${action} ${routine.name}`,
    };
  }
  if (action === "update" || action === "edit") {
    const routine = find();
    if (!routine) return fail("Routine not found", "Call routine list to see the names, or pass the routine id.");
    const patch: { name?: string; prompt?: string; schedule?: string } = {};
    if (typeof args.newName === "string" && args.newName.trim()) patch.name = args.newName.trim();
    else if (typeof args.name === "string" && args.id && args.name.trim()) patch.name = args.name.trim();
    if (typeof args.prompt === "string" && args.prompt.trim()) patch.prompt = args.prompt.trim();
    if (args.schedule !== undefined || args.cron !== undefined) {
      const schedule = cleanScheduleInput(args.schedule ?? args.cron);
      if (schedule && !cronValid(schedule)) {
        return fail(`Invalid schedule: ${schedule}`, `Use a 5-field cron rule, e.g. "0 9 * * *". Presets: ${CRON_PRESETS.map((item) => `${item.label} = ${item.cron}`).join("; ")}.`);
      }
      if (schedule) patch.schedule = schedule;
    }
    const next = updateRoutine(routine.id, patch);
    return next
      ? { ok: true, summary: `Routine · updated ${next.name}`, content: `Updated: ${describe(next)}.`, resource: `update ${next.name}` }
      : fail("Routine was not updated", "Try routine list and pass the id.");
  }
  if (action === "delete" || action === "remove") {
    const routine = find();
    if (!routine) return fail("Routine not found", "Call routine list to see the names, or pass the routine id.");
    deleteRoutine(routine.id);
    return {
      ok: true,
      summary: `Routine · deleted ${routine.name}`,
      content: `Deleted the routine "${routine.name}" and its run log.`,
      resource: `delete ${routine.name}`,
    };
  }
  return fail(
    `Unknown routine action: ${action}`,
    "Actions: list, create, update, pause, resume, run, delete. A schedule is a 5-field cron rule such as 0 9 * * * (every day at 9:00).",
  );
}

async function runGithubTool(
  args: Record<string, unknown>,
  context?: ToolContext,
): Promise<ToolOutcome> {
  const action = String(args.action ?? "repos").trim().toLowerCase();
  const link = context?.root ? getLinkedRepo(context.root) : null;
  const repo = (
    String(args.repo ?? "").trim() ||
    (link && ["push", "pr", "pull_request"].includes(action) ? link.repo : "")
  )
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "");
  const fail = (summary: string, content: string): ToolOutcome => ({
    ok: false,
    summary,
    content,
    resource: `${action} ${repo}`.trim(),
  });
  const localRoot = context?.root ?? "";
  const needRoot = (): ToolOutcome | null =>
    localRoot
      ? null
      : fail("No workspace is open", "Open a project folder first. Actions status, diff, log, commit, pull and link work on the open project.");
  try {
    // Local git workflow on the open project, the same path Freebuff-style
    // agents use: status → diff → add/commit → pull → push → pull request.
    if (action === "status") {
      const missing = needRoot();
      if (missing) return missing;
      const status = await gitStatus(localRoot);
      if (!status.repo) {
        return fail(
          "Not a git repository",
          "This folder is not a git repository yet. Call github {\"action\":\"link\",\"repo\":\"owner/name\"} to connect it to GitHub, or use git init.",
        );
      }
      const lines = status.files.map(
        (file) => `${file.status} ${file.path}${file.staged ? " (staged)" : ""}`,
      );
      return {
        ok: true,
        summary: `GitHub · ${link?.repo.split("/").pop() || "local"} · ${status.files.length} changes`,
        content: [
          `Repository: ${link?.repo || "local git repository, not linked to GitHub"} · branch ${status.branch || "(none)"}${status.upstream ? ` -> ${status.upstream}` : ""}${status.ahead || status.behind ? ` · ahead ${status.ahead}, behind ${status.behind}` : ""}.`,
          status.files.length ? lines.join("\n") : "Working tree is clean. No uncommitted changes.",
        ].join("\n"),
        resource: `status ${link?.repo || "local"}`,
      };
    }
    if (action === "diff") {
      const missing = needRoot();
      if (missing) return missing;
      const diff = await gitDiff(localRoot, String(args.path ?? "").trim() || null, Boolean(args.staged));
      return {
        ok: true,
        summary: `GitHub · diff ${args.path ? String(args.path) : "working tree"}`,
        content: diff.slice(0, 26_000) || "No diff for that path. Check status first.",
        resource: `diff ${repo || "local"}`,
      };
    }
    if (action === "log") {
      const missing = needRoot();
      if (missing) return missing;
      const limit = Math.min(50, Math.max(1, Number(args.limit ?? 12) || 12));
      const { invoke } = await import("@tauri-apps/api/core");
      const output = await invoke<string>("shell_run", {
        command: `git log --oneline --decorate -n ${limit}`,
        cwd: localRoot,
        timeoutMs: 15_000,
      });
      return {
        ok: true,
        summary: `GitHub · last ${limit} commits`,
        content: output.slice(0, 12_000) || "No commits yet.",
        resource: `log ${repo || "local"}`,
      };
    }
    if (action === "commit") {
      const missing = needRoot();
      if (missing) return missing;
      const message = String(args.message ?? "").trim();
      if (!message) return fail("Commit message needed", 'Pass {"action":"commit","message":"Fix the login bug"}. Write what changed and why.');
      const paths = Array.isArray(args.paths)
        ? args.paths.map((item) => String(item))
        : String(args.path ?? "").trim()
          ? [String(args.path)]
          : [];
      const staged = await gitStage(localRoot, paths);
      const output = await gitCommit(localRoot, message);
      return {
        ok: true,
        summary: `GitHub · committed ${message.slice(0, 48)}`,
        content: `Staged and committed locally: ${output || staged || message}. Nothing was pushed. Call github push or git push to send it to GitHub, then pr to open a pull request.`,
        resource: `commit ${repo || "local"}`,
      };
    }
    if (action === "pull") {
      const missing = needRoot();
      if (missing) return missing;
      const output = await pullLinkedRepo(localRoot);
      return {
        ok: true,
        summary: "GitHub · pulled",
        content: output || "Pulled fast-forward changes from GitHub.",
        resource: `pull ${repo || "local"}`,
      };
    }
    if (action === "link") {
      const missing = needRoot();
      if (missing) return missing;
      if (!repo) return fail("repo is required", 'Pass {"action":"link","repo":"owner/name"} to connect the open folder to that GitHub repository.');
      const target = await getRepo(repo);
      const linked = await linkFolderToRepo(localRoot, target);
      return {
        ok: true,
        summary: `GitHub · linked ${linked.repo}`,
        content: `Linked ${localRoot} to ${linked.repo} (default branch ${linked.base}). Edit files, then commit (github commit), push (github push) and open a pull request (github pr).`,
        resource: `link ${linked.repo}`,
      };
    }
    if (action === "whoami") {
      const me = await whoami();
      return {
        ok: true,
        summary: `GitHub · ${me.login}`,
        content: `Connected to GitHub as ${me.login}${me.name ? ` (${me.name})` : ""}.`,
        resource: "whoami",
      };
    }
    if (action === "repos") {
      const repos = await listRepos();
      const lines = repos
        .slice(0, 60)
        .map(
          (item) =>
            `${item.full_name} — ${item.private ? "private" : "public"} — default branch ${item.default_branch}${
              item.description ? ` — ${item.description}` : ""
            }`,
        );
      return {
        ok: true,
        summary: `GitHub · ${repos.length} repositories`,
        content: lines.length ? lines.join("\n") : "No repositories on this account.",
        resource: "repos",
      };
    }
    if (action === "create_repo" || action === "new_repo") {
      const name = String(args.name ?? "").trim();
      if (!name) return fail("Repository name is required", 'Pass {"action":"create_repo","name":"my-project","private":true}.');
      const created = await createRepo(name, args.private !== false, String(args.description ?? ""));
      return {
        ok: true,
        summary: `GitHub · created ${created.full_name}`,
        content: `Created ${created.full_name} (${created.private ? "private" : "public"}). Clone it with github clone {\"repo\":\"${created.full_name}\"} to start working on it.`,
        resource: `create_repo ${created.full_name}`,
      };
    }
    if (action === "download" || action === "download_file" || action === "save_file") {
      let targetRepo = repo;
      let targetPath = String(args.path ?? args.file ?? "").trim().replace(/^\/+/, "");
      let branch = String(args.branch ?? "").trim();
      const rawUrl = String(args.url ?? "").trim();
      if (rawUrl) {
        const blob = rawUrl.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/]+)\/(.+)$/i);
        const raw = rawUrl.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i);
        if (blob) {
          targetRepo = `${blob[1]}/${blob[2]}`;
          branch = branch || decodeURIComponent(blob[3]);
          targetPath = decodeURIComponent(blob[4].split(/[?#]/)[0]);
        } else if (raw) {
          targetRepo = `${raw[1]}/${raw[2]}`;
          branch = branch || decodeURIComponent(raw[3]);
          targetPath = decodeURIComponent(raw[4].split(/[?#]/)[0]);
        } else if (!targetRepo) {
          return fail(
            "Use a GitHub file link",
            'Pass a github.com/owner/repo/blob/... link, or repo and path, e.g. {"action":"download","repo":"owner/name","path":"assets/logo.png"}.',
          );
        }
      }
      if (!targetRepo) {
        return fail(
          "repo is required",
          'Say which repository and file to download, e.g. {"action":"download","repo":"owner/name","path":"src/app.ts"}.',
        );
      }
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(targetRepo)) {
        return fail("invalid repository", `Use the form owner/name, e.g. acme/demo. Got “${targetRepo}”.`);
      }
      if (!targetPath) {
        return fail("path is required", 'Say which file to download, e.g. {"action":"download","repo":"owner/name","path":"README.md"}.');
      }
      if (targetPath.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(targetPath)) {
        return fail("invalid path", "Use a path relative to the repository root, without `..`.");
      }
      const ref = branch || (await getRepo(targetRepo)).default_branch;
      const meta = await gh<{
        type?: string;
        name?: string;
        content?: string;
        encoding?: string;
        download_url?: string | null;
      }>(`/repos/${targetRepo}/contents/${targetPath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`);
      if (Array.isArray(meta) || meta?.type === "dir") {
        return fail(
          "That path is a folder",
          `Pick one file inside it. github {"action":"tree","repo":"${targetRepo}","branch":"${ref}"} lists the files.`,
        );
      }
      let bytes: Uint8Array;
      if (typeof meta.content === "string" && meta.encoding === "base64" && meta.content.replace(/\s/g, "").length) {
        const binary = atob(meta.content.replace(/\s/g, ""));
        bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      } else if (meta.download_url) {
        const response = await fetch(meta.download_url);
        if (!response.ok) throw new Error(`GitHub returned ${response.status} for ${meta.download_url}`);
        bytes = new Uint8Array(await response.arrayBuffer());
      } else {
        return fail(
          "GitHub sent no file data",
          "The file may be too large for the GitHub API, or the path is wrong. Try github read, or open the blob page in the browser.",
        );
      }
      const name = meta.name || targetPath.split("/").filter(Boolean).pop() || "download";
      const rawTo = String(args.to ?? args.dest ?? args.folder ?? "").trim();
      let dest = rawTo;
      if (!dest) {
        let downloads = "~/Downloads";
        try {
          const { homeDir } = await import("@tauri-apps/api/path");
          downloads = `${(await homeDir()).replace(/\/$/, "")}/Downloads`;
        } catch {
          downloads = "~/Downloads";
        }
        dest = `${downloads}/${name}`;
      } else if (dest.endsWith("/") || !/\.[^/]+$/.test(dest.split("/").filter(Boolean).pop() ?? "")) {
        dest = `${dest.replace(/\/+$/, "")}/${name}`;
      }
      let savedPath = dest;
      if (dest.startsWith("~/")) {
        try {
          const { homeDir } = await import("@tauri-apps/api/path");
          savedPath = `${(await homeDir()).replace(/\/$/, "")}/${dest.slice(2)}`;
        } catch {
          savedPath = dest;
        }
      }
      const writeFileBytes = context?.writeBytes;
      if (!writeFileBytes) {
        return fail("Cannot save files here", "Downloading a file needs the Lantas desktop app.");
      }
      const wrote = await writeFileBytes(savedPath, bytes).catch(() => false);
      if (!wrote) {
        return fail("Could not save the download", `GitHub sent ${name}, but writing to ${savedPath} failed. Check that the folder exists and is writable.`);
      }
      const parts = savedPath.split("/").filter(Boolean);
      const savedName = parts.pop() ?? name;
      const dir = parts.length ? `/${parts.join("/")}` : "/";
      return {
        ok: true,
        summary: `GitHub · downloaded ${name}`,
        content: `Downloaded ${targetRepo}/${targetPath} (${ref}) to ${savedPath} (${bytes.length} bytes). The user now sees a file card; clicking it opens the file.`,
        resource: `download ${targetRepo}`,
        showcase: {
          kind: "files",
          title: `Downloaded from ${targetRepo}`,
          source: targetRepo,
          files: [{ path: savedPath, name: savedName, dir, kind: "file" }],
        },
      };
    }
    if (!repo) return fail("repo is required", `Say which repository, e.g. owner/name. Actions: repos, whoami, branches, tree, read, issues, issue, search, download, create_branch, write, create_repo, clone, push, pr.`);
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.split("/").some((part) => part === "." || part === "..")) {
      return fail("invalid repository", `Use the form owner/name, e.g. acme/demo. Got "${repo}".`);
    }
    if (action === "issues" || action === "list_issues") {
      const state = String(args.state ?? "open").trim().toLowerCase();
      const issues = await listIssues(repo, ["open", "closed", "all"].includes(state) ? state : "open");
      return {
        ok: true,
        summary: `GitHub · ${issues.length} issues`,
        content: issues.length
          ? issues
              .slice(0, 40)
              .map(
                (issue) =>
                  `#${issue.number} ${issue.title}${issue.labels?.length ? ` [${issue.labels.join(", ")}]` : ""} — ${issue.url}`,
              )
              .join("\n")
          : `${repo} has no ${state} issues.`,
        resource: `issues ${repo}`,
      };
    }
    if (action === "issue" || action === "read_issue") {
      const number = Math.max(1, Number(args.number ?? args.issue ?? 0) || 0);
      if (!number) return fail("Issue number is required", 'Pass {"action":"issue","repo":"owner/name","number":12}.');
      const issue = await getIssue(repo, number);
      return {
        ok: true,
        summary: `GitHub · issue #${issue.number}`,
        content: [
          `#${issue.number} ${issue.title} (${issue.state})`,
          issue.labels?.length ? `Labels: ${issue.labels.join(", ")}` : "",
          issue.url,
          "",
          (issue.body || "(no body)").slice(0, 12_000),
          "",
          "To fix it: github clone {\"repo\":\"…\"}, read the files, edit them, github push {\"message\":\"…\"}, then github pr {\"title\":\"…\",\"body\":\"Fixes #" + issue.number + "\"}.",
        ]
          .filter(Boolean)
          .join("\n"),
        resource: `issue ${repo}#${issue.number}`,
      };
    }
    if (action === "search" || action === "find_code") {
      const query = String(args.query ?? args.q ?? "").trim();
      if (!query) return fail("Search query is required", 'Pass {"action":"search","repo":"owner/name","query":"function name"}.');
      const hits = await searchCode(repo, query);
      return {
        ok: true,
        summary: `GitHub · ${hits.length} code hits`,
        content: hits.length
          ? hits
              .slice(0, 30)
              .map((hit) => `${hit.path}${hit.text ? `\n  ${hit.text.replace(/\s+/g, " ").slice(0, 220)}` : ""}`)
              .join("\n")
          : `No code in ${repo} matches "${query}". Try a different identifier, or use tree and read.`,
        resource: `search ${repo}`,
      };
    }
    if (action === "clone") {
      const target = await getRepo(repo);
      const cloned = await cloneRepoToProject(target);
      const opened = context?.openProject
        ? await context.openProject(cloned.root, target.full_name)
        : false;
      if (!opened && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("lantas:github-open-repo", {
            detail: { root: cloned.root, repo: target.full_name, branch: target.default_branch },
          }),
        );
      }
      return {
        ok: true,
        summary: `GitHub · cloned ${repo}`,
        content: `${cloned.reused ? "Opened the existing clone" : "Cloned"} ${repo} at ${cloned.root} (${cloned.files.filter((file) => !file.dir).length} files, branch ${target.default_branch}). The folder is now the open project and is linked to GitHub. Read files with workspace-relative paths, edit them, then call github {"action":"push","message":"…"} or git {"action":"push"} to send changes to a lantas/… branch.`,
        resource: `clone ${repo}`,
      };
    }
    if (action === "push") {
      if (!context?.root) {
        return fail("No workspace is open", "Open a project folder before pushing to GitHub.");
      }
      const message = String(args.message ?? "").trim() || "Update from Lantas";
      const published = await publishLinkedRepo(context.root, {
        message,
        text: String(args.text ?? context.task ?? message),
      });
      return {
        ok: true,
        summary: `GitHub · pushed ${published.branch}`,
        content: [
          published.committed ? "Committed the local changes." : "No new local changes to commit.",
          `Pushed ${published.repo} to branch ${published.branch} (base ${published.base}).`,
          `Open a pull request: ${published.compareUrl}`,
        ].join("\n"),
        resource: `push ${published.repo}`,
      };
    }
    if (action === "branches") {
      const branches = await listBranches(repo);
      return {
        ok: true,
        summary: `GitHub · ${branches.length} branches`,
        content: branches.length ? branches.join("\n") : `${repo} has no branches.`,
        resource: `branches ${repo}`,
      };
    }
    if (action === "tree") {
      const branchArg = String(args.branch ?? "").trim();
      const branch = branchArg || (await getRepo(repo)).default_branch;
      const entries = await getTree(repo, branch);
      const shown = entries.slice(0, 300);
      return {
        ok: true,
        summary: `GitHub · ${shown.length} files on ${branch}`,
        content: `${repo} @ ${branch}:\n${shown
          .map((entry) => `${entry.path}${entry.size ? ` (${entry.size} b)` : ""}`)
          .join("\n")}${entries.length > shown.length ? `\n… ${entries.length - shown.length} more files` : ""}`,
        resource: `tree ${repo}`,
      };
    }
    if (action === "read") {
      const path = String(args.path ?? "").trim();
      if (!path) return fail("path is required", "Say which file to read, e.g. {\"action\":\"read\",\"repo\":\"owner/name\",\"path\":\"README.md\"}.");
      if (path.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(path.replace(/\\/g, "/"))) {
        return fail("invalid path", "Use a path relative to the repository root, without `..`.");
      }
      const branchArg = String(args.branch ?? "").trim();
      const branch = branchArg || (await getRepo(repo)).default_branch;
      const file = await getFile(repo, path, branch);
      return {
        ok: true,
        summary: `GitHub · read ${path}`,
        content: `${repo}/${path} @ ${branch}:\n${file.text.slice(0, 24_000)}`,
        resource: `read ${repo}`,
      };
    }
    if (action === "create_branch" || action === "branch") {
      const branch = String(args.branch ?? args.name ?? "").trim();
      if (!branch) return fail("branch is required", "Say the new branch name.");
      const from = String(args.from ?? "").trim() || undefined;
      await createBranch(repo, branch, from);
      return {
        ok: true,
        summary: `GitHub · created branch ${branch}`,
        content: `Created branch ${branch} in ${repo}${from ? ` from ${from}` : ""}. Commit files to it with write, then open a pull request with pr.`,
        resource: `create_branch ${repo}`,
      };
    }
    if (action === "write") {
      const path = String(args.path ?? "").trim();
      const content = typeof args.content === "string" ? args.content : "";
      const message = String(args.message ?? "").trim() || `Update ${path}`;
      if (!path) return fail("path is required", "Say which file to commit.");
      if (path.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(path.replace(/\\/g, "/"))) {
        return fail("invalid path", "Use a path relative to the repository root, without `..`.");
      }
      const branchArg = String(args.branch ?? "").trim();
      const branch = branchArg || (await getRepo(repo)).default_branch;
      let sha: string | undefined;
      try {
        sha = (await getFile(repo, path, branch)).sha;
      } catch {
        sha = undefined;
      }
      await commitFile(repo, path, content, message, branch, sha);
      return {
        ok: true,
        summary: `GitHub · committed ${path} to ${branch}`,
        content: `Committed ${path} to ${repo}@${branch} (${sha ? "updated" : "new file"}).`,
        resource: `write ${repo}`,
      };
    }
    if (action === "pr" || action === "pull_request") {
      const title = String(args.title ?? "").trim() || "Update from Lantas";
      const linkedBranch = link && link.branch !== link.base ? link.branch : "";
      const head = String(args.head ?? args.branch ?? "").trim() || linkedBranch;
      if (!head) {
        return fail(
          "head is required",
          "Commit and push first so Lantas creates a lantas/… branch, then open the pull request.",
        );
      }
      const base = String(args.base ?? "").trim() || link?.base || undefined;
      const body = typeof args.body === "string" ? args.body : undefined;
      const pr = await createPullRequest(repo, { title, head, base, body });
      return {
        ok: true,
        summary: `GitHub · PR #${pr.number}`,
        content: `Opened pull request #${pr.number}: ${pr.title}\n${pr.html_url}`,
        resource: `pr ${repo}`,
      };
    }
    return fail(
      `Unknown github action: ${action}`,
      "Actions are whoami, repos, branches, tree, read, issues, issue, search, create_branch, write, create_repo, clone, link, status, diff, log, commit, pull, push and pr.",
    );
  } catch (error) {
    return fail(
      `GitHub failed: ${error instanceof Error ? error.message : String(error)}`,
      `${error instanceof Error ? error.message : String(error)}\n\nCheck the GitHub token in the GitHub tab (repo scope is needed for private repositories and pushes). Do not repeat the same call unchanged.`,
    );
  }
}

/* ── computer: Lantas's own native pointer and keyboard ──────────────────
 * Every click, key, scroll and drag goes through the main app process (the
 * same TCC identity the user already gave Accessibility to), not a separate
 * helper. The real macOS cursor moves, the keys are real CGEvents, and the
 * accessibility tree gives controls to click by ref or by visible text.
 */
const COMPUTER_KEY_ALIASES: Record<string, string> = {
  primary: "cmd", meta: "cmd", command: "cmd", cmd: "cmd", "⌘": "cmd",
  control: "ctrl", ctrl: "ctrl", "⌃": "ctrl",
  option: "alt", opt: "alt", alt: "alt", "⌥": "alt",
  shift: "shift", "⇧": "shift",
  return: "return", enter: "return", esc: "escape",
};

function computerChord(raw: unknown): { key: string; modifiers: string[] } | null {
  const parts: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) parts.push(...String(item).trim().toLowerCase().split("+"));
  } else if (typeof raw === "string") {
    parts.push(...raw.trim().toLowerCase().split("+"));
  }
  const clean = parts.map((part) => part.trim()).filter(Boolean);
  if (!clean.length) return null;
  const modifiers: string[] = [];
  let key = "";
  for (const part of clean) {
    const mapped = COMPUTER_KEY_ALIASES[part] ?? part;
    if (["cmd", "shift", "alt", "ctrl"].includes(mapped)) modifiers.push(mapped);
    else key = mapped;
  }
  if (!key) key = modifiers.pop() ?? "";
  if (!key) return null;
  return { key, modifiers };
}

/* ── show: files, an image or a chart right in the chat and the notch ──── */
async function runShowTool(args: Record<string, unknown>, context?: ToolContext): Promise<ToolOutcome> {
  const resource = "show";
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  const title = String(args.title ?? args.caption ?? args.query ?? "").trim();
  let kind = String(args.kind ?? args.type ?? "").trim().toLowerCase();
  if (!kind) {
    if (Array.isArray(args.data) || Array.isArray(args.values) || Array.isArray(args.points) || (args.data && typeof args.data === "object")) kind = "chart";
    else if (Array.isArray(args.paths) || Array.isArray(args.files)) kind = "files";
    else if (Array.isArray(args.places) || Array.isArray(args.stops) || Array.isArray(args.locations)) kind = "map";
    else if (args.src || args.image || /\.(png|jpe?g|gif|webp|svg|bmp|tiff?)$/i.test(String(args.path ?? args.file ?? args.url ?? ""))) kind = "image";
    else if (args.url || args.link || args.href) kind = "site";
    else kind = "files";
  }
  const splitPath = (value: string) => {
    const cleaned = value.replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = cleaned.split("/").filter(Boolean);
    const name = parts.pop() ?? cleaned;
    return { name, dir: parts.length ? (cleaned.startsWith("/") ? `/${parts.join("/")}` : parts.join("/")) : "" };
  };
  if (kind === "files" || kind === "file" || kind === "list" || kind === "folder") {
    const paths: string[] = [];
    for (const list of [args.paths, args.files, args.items]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const value =
          typeof item === "string"
            ? item
            : item && typeof item === "object"
              ? String((item as Record<string, unknown>).path ?? (item as Record<string, unknown>).file ?? "")
              : "";
        if (value.trim()) paths.push(value.trim());
      }
    }
    for (const key of ["path", "file", "folder", "dir", "src"]) {
      const value = args[key];
      if (typeof value === "string" && value.trim()) paths.push(value.trim());
    }
    const unique = Array.from(new Set(paths)).slice(0, 24);
    if (!unique.length) return fail("No files to show", 'Pass paths: show {"kind":"files","paths":["~/Downloads/report.pdf"]}.');
    const files = unique.map((path, index) => {
      const item = Array.isArray(args.paths) ? args.paths[index] : undefined;
      const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const label = typeof row.name === "string" && row.name.trim() ? row.name.trim() : undefined;
      return {
        path,
        ...(label ? { name: label, dir: typeof row.dir === "string" ? row.dir : splitPath(path).dir } : splitPath(path)),
        kind: typeof row.kind === "string" ? row.kind : "file",
        ...(typeof row.size === "number" ? { size: row.size } : {}),
      };
    });
    return {
      ok: true,
      summary: `Showing ${files.length} file${files.length === 1 ? "" : "s"}`,
      content: `The user now sees a file card with ${files.map((file) => file.path).join(", ")}. They can click a row to open it. Answer in one or two lines; do not list the paths again.`,
      resource: "files",
      showcase: {
        kind: "files",
        title: title || `${files.length} item${files.length === 1 ? "" : "s"}`,
        source: String(args.source ?? args.app ?? "This Mac"),
        caption: typeof args.caption === "string" ? args.caption : undefined,
        files,
        total: files.length,
      } as unknown as Showcase,
    };
  }
  if (kind === "chart" || kind === "graph" || kind === "bars" || kind === "bar") {
    let data: Array<{ label: string; value: number }> = [];
    const raw = args.data ?? args.values ?? args.points ?? args.series;
    const num = (value: unknown) => {
      if (typeof value === "number") return value;
      const parsed = Number(String(value ?? "").replace(/[$,%\s]/g, ""));
      return Number.isFinite(parsed) ? parsed : NaN;
    };
    if (Array.isArray(raw)) {
      data = raw.map((item, index) => {
        if (item && typeof item === "object") {
          const row = item as Record<string, unknown>;
          return {
            label: String(row.label ?? row.name ?? row.x ?? row.category ?? index + 1).slice(0, 40),
            value: num(row.value ?? row.y ?? row.count ?? row.amount),
          };
        }
        return { label: String(index + 1), value: num(item) };
      });
    } else if (raw && typeof raw === "object") {
      data = Object.entries(raw as Record<string, unknown>).map(([label, value]) => ({
        label: label.slice(0, 40),
        value: num(value),
      }));
    }
    data = data.filter((row) => Number.isFinite(row.value)).slice(0, 24);
    if (!data.length) {
      return fail(
        "No chart data",
        'Pass data: show {"kind":"chart","title":"Sales","data":[{"label":"Mon","value":12},{"label":"Tue","value":18}]}.',
      );
    }
    const chartTitle = title || "Chart";
    return {
      ok: true,
      summary: `Showing chart · ${chartTitle}`.slice(0, 100),
      content: `The user now sees a bar chart titled “${chartTitle}” with ${data.length} bars. Answer briefly about what it shows.`,
      resource: `chart ${chartTitle}`,
      showcase: {
        kind: "chart",
        title: chartTitle,
        chart: { title: chartTitle, unit: typeof args.unit === "string" ? args.unit : undefined, data },
      },
    };
  }
  if (kind === "site" || kind === "website" || kind === "link" || kind === "url") {
    const rawUrl = String(args.url ?? args.link ?? args.href ?? args.src ?? "").trim();
    const url = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(rawUrl)
        ? `https://${rawUrl}`
        : "";
    if (!url) {
      return fail(
        "A website link is required",
        'Pass url: show {"kind":"site","url":"https://example.com","title":"Example","summary":"why it helps"}.',
      );
    }
    let host = rawUrl;
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      /* keep the raw value */
    }
    const siteTitle = title || host;
    const summaryText = String(
      args.summary ?? args.description ?? args.snippet ?? args.caption ?? "",
    ).trim();
    const site = {
      url,
      title: siteTitle,
      host,
      ...(summaryText ? { summary: summaryText } : {}),
      ...(typeof args.icon === "string" && args.icon.trim() ? { icon: args.icon.trim() } : {}),
    };
    return {
      ok: true,
      summary: `Showing site · ${host}`.slice(0, 100),
      content: `The user now sees a website bubble for “${siteTitle}” (${url}) with buttons to open it in Lantas Browser or in the default browser. Answer in one short line; do not paste the link again.`,
      resource: "site",
      showcase: {
        kind: "site",
        title: siteTitle,
        source: host,
        caption: summaryText || undefined,
        site,
      } as unknown as Showcase,
    };
  }
  if (
    kind === "map" ||
    kind === "place" ||
    kind === "places" ||
    kind === "directions" ||
    kind === "guide" ||
    kind === "location"
  ) {
    const rawPlaces = [args.places, args.stops, args.locations].find((value) =>
      Array.isArray(value),
    ) as unknown[] | undefined;
    const places: Array<{ name: string; address?: string; url?: string; note?: string }> = [];
    for (const item of rawPlaces ?? []) {
      if (typeof item === "string" && item.trim()) {
        places.push({ name: item.trim() });
      } else if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        const name = String(row.name ?? row.title ?? row.place ?? row.address ?? "").trim();
        if (!name) continue;
        const note = row.note ?? row.notes ?? row.why;
        places.push({
          name,
          ...(typeof row.address === "string" && row.address.trim() ? { address: row.address.trim() } : {}),
          ...(typeof row.url === "string" && row.url.trim() ? { url: row.url.trim() } : {}),
          ...(typeof note === "string" && note.trim() ? { note: note.trim() } : {}),
        });
      }
    }
    const query = String(
      args.query ?? args.destination ?? args.address ?? args.location ?? title ?? places[0]?.name ?? "",
    ).trim();
    const explicitLink = String(args.link ?? args.url ?? "").trim();
    const lastPlace = places[places.length - 1];
    const link =
      explicitLink ||
      (places.length > 1 && args.directions
        ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(lastPlace?.address || lastPlace?.name || query)}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || places[0]?.name || "places")}`);
    if (!places.length && !query) {
      return fail(
        "Map details are required",
        'Pass places or a query: show {"kind":"map","query":"coffee in Austin","places":[{"name":"…","address":"…","note":"why"}]}.',
      );
    }
    const mapTitle = title || query || "Map";
    return {
      ok: true,
      summary: `Showing map · ${mapTitle}`.slice(0, 100),
      content: `The user now sees a map card for “${mapTitle}” with ${places.length} place${places.length === 1 ? "" : "s"} and a link to open directions. Give the short guide in your reply; the card already lists the places.`,
      resource: `map ${mapTitle}`,
      showcase: {
        kind: "map",
        title: mapTitle,
        source: "Maps",
        caption: typeof args.caption === "string" ? args.caption : undefined,
        map: { query: query || undefined, places: places.slice(0, 10), link },
      } as unknown as Showcase,
    };
  }
  if (kind === "image" || kind === "picture" || kind === "photo" || kind === "img") {
    const source = String(args.src ?? args.url ?? args.path ?? args.image ?? args.file ?? "").trim();
    if (!source) return fail("No image to show", 'Pass src (a link or data URL) or path: show {"kind":"image","path":"~/Downloads/photo.png"}.');
    let src = source;
    let filePath = "";
    if (/^data:image\//i.test(source)) {
      src = source;
    } else if (/^https?:\/\//i.test(source)) {
      try {
        const response = await fetch(source);
        const blob = await response.blob();
        if (blob.size > 0 && blob.size < 4_000_000) {
          src = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result ?? source));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
        }
      } catch {
        src = source;
      }
    } else {
      filePath = source;
      const ext = (source.split(".").pop() ?? "png").toLowerCase();
      const mime =
        ext === "jpg" || ext === "jpeg"
          ? "image/jpeg"
          : ext === "gif"
            ? "image/gif"
            : ext === "webp"
              ? "image/webp"
              : ext === "svg"
                ? "image/svg+xml"
                : "image/png";
      const raw = await context?.readBytes?.(source).catch(() => null);
      const bytes = raw && raw.length ? raw : null;
      if (bytes && bytes.length < 3_500_000) {
        let binary = "";
        const chunk = 0x8000;
        for (let index = 0; index < bytes.length; index += chunk) {
          binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
        }
        src = `data:${mime};base64,${btoa(binary)}`;
      }
    }
    const shownFile = filePath ? { path: filePath, ...splitPath(filePath), kind: "file" } : undefined;
    return {
      ok: true,
      summary: `Showing image${title ? ` · ${title}` : ""}`.slice(0, 100),
      content: `The user now sees the image${title ? ` “${title}”` : ""}${shownFile ? ` (${shownFile.path})` : ""}. Clicking it opens the file. Answer briefly.`,
      resource: "image",
      showcase: {
        kind: "image",
        title: title || shownFile?.name || "Image",
        src,
        caption: typeof args.caption === "string" ? args.caption : undefined,
        files: shownFile ? [shownFile] : undefined,
      },
    };
  }
  return fail(
    `Unknown show kind: ${kind}`,
    'Use show {"kind":"files","paths":[…]} or {"kind":"image","path":"…"} or {"kind":"chart","title":"…","data":[{"label":"…","value":1}]} or {"kind":"site","url":"https://…"} or {"kind":"map","places":[{"name":"…"}]}.',
  );
}

/** Last volume before a mute, so unmute can come back to it. */
let lastOutputVolume = 50;

/** Volume, mute and unmute through the app's own output volume controls. */
async function runVolumeAction(action: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const resource = "computer";
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  if (!inTauri()) {
    return fail("Volume needs the desktop app", "Changing the volume uses the Lantas desktop app on a Mac.");
  }
  const current = (await notchVolume().catch(() => null)) ?? 0;
  const levelArg = args.level ?? args.volume ?? args.value;
  const deltaArg = args.delta ?? args.by ?? args.step;
  let next = current;
  if (action === "mute") next = 0;
  else if (action === "unmute") next = lastOutputVolume > 0 ? lastOutputVolume : 50;
  else if (action === "volume_up") next = current + Math.abs(Number(deltaArg) || 10);
  else if (action === "volume_down") next = current - Math.abs(Number(deltaArg) || 10);
  else if (levelArg !== undefined && levelArg !== null && String(levelArg).trim() !== "") {
    next = Number(levelArg);
    if (!Number.isFinite(next)) {
      return fail("Volume needs a number", 'Give a level from 0 to 100: computer {"action":"volume","level":40}.');
    }
  } else if (deltaArg !== undefined && String(deltaArg).trim() !== "") {
    next = current + (Number(deltaArg) || 0);
  } else {
    return {
      ok: true,
      summary: `Volume ${current}%`,
      content: `Output volume is ${current}%${current === 0 ? " (muted)" : ""}. Change it with computer {"action":"volume","level":40}, {"action":"volume_up"} or {"action":"mute"}.`,
      resource,
    };
  }
  if (current > 0) lastOutputVolume = current;
  const level = Math.round(Math.min(100, Math.max(0, next)));
  if (level > 0) lastOutputVolume = level;
  const changed = await notchSetVolume(level).catch(() => false);
  if (!changed) {
    return fail("Could not change the volume", "macOS did not accept the new output volume. Try again, or check the menu bar volume.");
  }
  return {
    ok: true,
    summary: level === 0 ? "Volume muted" : `Volume ${level}%`,
    content: `Output volume is now ${level}%${level === 0 ? " (muted)" : ""}.`,
    resource,
  };
}

/** Play/pause, next and previous through the Mac's now-playing controls. */
async function runMediaKeyAction(action: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const resource = "computer";
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  if (!inTauri()) {
    return fail("Media keys need the desktop app", "Play, pause and skip use the Lantas desktop app on a Mac.");
  }
  const wanted = (
    action === "media"
      ? String(args.media ?? args.command ?? args.do ?? args.operation ?? args.key ?? "playpause")
      : action
  )
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const now = await notchNowPlaying().catch(() => null);
  const playing = Boolean(now?.playing);
  let command: "playpause" | "next" | "previous" = "playpause";
  if (["next", "next_song", "next_track", "skip", "skip_next"].includes(wanted)) command = "next";
  else if (["previous", "previous_song", "previous_track", "prev", "back"].includes(wanted)) command = "previous";
  else if (["pause", "stop"].includes(wanted) && !playing) {
    return {
      ok: true,
      summary: "Nothing is playing",
      content: now?.title ? `“${now.title}” is already paused.` : "Nothing is playing right now.",
      resource,
    };
  } else if (["play", "resume"].includes(wanted) && playing) {
    return {
      ok: true,
      summary: "Already playing",
      content: `“${now?.title || "The song"}” is already playing.`,
      resource,
    };
  }
  let sentOk = true;
  try {
    await notchMedia(command);
  } catch {
    sentOk = false;
  }
  // Read the player again to report the track after the key was sent.
  const after = await notchNowPlaying().catch(() => null);
  const title = now?.title || after?.title || "";
  const verb =
    command === "next" ? "Skipped to the next song" : command === "previous" ? "Went back to the previous song" : playing ? "Paused" : "Resumed";
  return {
    ok: sentOk,
    summary: title ? `${verb} · ${title}`.slice(0, 90) : verb,
    content: `${verb}.${title ? ` Track: “${title}”${now?.artist ? ` by ${now.artist}` : ""}.` : ""}${sentOk ? "" : " The player did not answer the key."}`,
    resource,
  };
}

/** Saves a screenshot of the whole screen to the Desktop (or a chosen path). */
async function saveScreenshotAction(args: Record<string, unknown>, context: ToolContext): Promise<ToolOutcome> {
  const resource = "computer";
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  if (!inTauri()) {
    return fail("Screenshots need the desktop app", "Taking and saving a screenshot uses the Lantas desktop app on a Mac.");
  }
  let base64 = "";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    base64 = await invoke<string>("screen_capture_desktop");
  } catch (error) {
    return fail("Screen capture failed", error instanceof Error ? error.message : String(error));
  }
  if (!base64) return fail("Screen capture failed", "macOS returned no picture. Allow Lantas in System Settings › Privacy & Security › Screen Recording.");
  let bytes: Uint8Array;
  try {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  } catch {
    return fail("Screen capture failed", "The picture from macOS could not be read.");
  }
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} at ${pad(now.getHours())}.${pad(now.getMinutes())}.${pad(now.getSeconds())}`;
  const rawPath = String(args.path ?? args.file ?? args.save_to ?? args.to ?? "").trim();
  let target = rawPath || `~/Desktop/Screenshot ${stamp}.jpg`;
  if (rawPath && (rawPath.endsWith("/") || !/\.[a-z0-9]{2,5}$/i.test(rawPath.split("/").filter(Boolean).pop() ?? ""))) {
    target = `${rawPath.replace(/\/+$/, "")}/Screenshot ${stamp}.jpg`;
  }
  if (!context.writeBytes) {
    return fail("Could not save the screenshot", "Saving a file needs the Lantas desktop app with a folder open.");
  }
  const wrote = await context.writeBytes(target, bytes).catch(() => false);
  if (!wrote) {
    return fail("Could not save the screenshot", `The screen was captured, but writing ${target} failed. Check that the folder exists and is writable.`);
  }
  const parts = target.replace(/\\/g, "/").split("/").filter(Boolean);
  const name = parts.pop() ?? "Screenshot.jpg";
  const dir = parts.length ? `/${parts.join("/")}` : "/";
  return {
    ok: true,
    summary: `Screenshot saved · ${name}`.slice(0, 90),
    content: `Screenshot saved to ${target}. The user sees it in a card; clicking the card opens the image.`,
    resource,
    ...(context.vision ? { images: [{ mime: "image/jpeg", data: base64 }] } : {}),
    showcase: {
      kind: "image",
      title: name,
      src: `data:image/jpeg;base64,${base64}`,
      caption: `Saved to ${target}`,
      files: [{ path: target, name, dir, kind: "file" }],
    },
  };
}

async function runNativeComputer(
  action: string,
  stepsRaw: unknown,
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolOutcome> {
  const resource = "computer";
  const mode = context.screen;
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  if (!mode) return fail("Computer control is not available here", "Computer control needs the Lantas desktop app on a Mac.");
  const wantsSteps = stepsRaw !== undefined;
  const acting =
    ["click", "double_click", "right_click", "type", "hotkey", "scroll", "open_app", "open_url", "move", "focus", "drag"].includes(action) ||
    wantsSteps ||
    ["act", "steps", "run", "do"].includes(action);
  const looking = ["screenshot", "context", "pointed", "take_screenshot", "save_screenshot", "screenshot_file", "capture_screenshot"].includes(action);
  if (acting && !(mode === "control" || mode === "input")) {
    return fail("Computer control is off", "Computer control is off in Settings › Permissions. Ask the user to turn Computer control on.");
  }
  if (looking && !(mode === "control" || mode === "read")) {
    return fail("Screen access is off", "Screen access is off in Settings › Permissions, so Lantas cannot look at the screen. Ask the user to turn Screen access on.");
  }
  const vision = Boolean(context.vision);
  const images: ChatImage[] = [];
  const texts: string[] = [];
  let ok = true;
  let ran = 0;
  const doAction = async (payload: Record<string, unknown>): Promise<boolean> => {
    ran += 1;
    try {
      const result = await runScreenAction(payload, { vision, mode, task: context.task });
      if (!result.ok) ok = false;
      const text = String(result.content ?? "").trim();
      if (text) texts.push(text);
      if (result.images?.length) images.push(...result.images);
      return result.ok;
    } catch (error) {
      ok = false;
      texts.push(error instanceof Error ? error.message : String(error));
      return false;
    }
  };
  const info = await screenInfo().catch(() => ({ x: 0, y: 0, width: 0, height: 0 }));
  const gridPoint = (rawX: unknown, rawY: unknown): { x: number; y: number } | null => {
    if (rawX === undefined || rawY === undefined || rawX === null || rawY === null) return null;
    const nx = Number(rawX);
    const ny = Number(rawY);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || info.width <= 0 || info.height <= 0) return null;
    const fraction = nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1;
    const gx = Math.min(1000, Math.max(0, fraction ? nx * 1000 : nx));
    const gy = Math.min(1000, Math.max(0, fraction ? ny * 1000 : ny));
    return {
      x: Math.round(info.x + (gx / 1000) * info.width),
      y: Math.round(info.y + (gy / 1000) * info.height),
    };
  };
  const pointer = async () => (await screenPointer()) ?? gridPoint(500, 500) ?? { x: 0, y: 0 };
  const clickAt = async (kind: "click" | "double_click" | "right_click", source: Record<string, unknown>) => {
    const payload: Record<string, unknown> = { action: kind };
    const point = gridPoint(source.x ?? source.screenX, source.y ?? source.screenY);
    if (point) {
      payload.screenX = point.x;
      payload.screenY = point.y;
    } else {
      const ref = source.ref ?? source.ax_id ?? source.axId ?? source.element;
      if (ref !== undefined && String(ref).trim()) payload.ref = String(ref).trim();
      const target = source.text ?? source.label ?? source.target ?? source.title;
      if (target !== undefined && String(target).trim()) payload.target = String(target).trim();
      if (!payload.ref && !payload.target) {
        const here = await pointer();
        payload.screenX = here.x;
        payload.screenY = here.y;
      }
    }
    if (source.button !== undefined) payload.button = String(source.button);
    if (source.count !== undefined) payload.count = source.count;
    return doAction(payload);
  };
  const pressChord = async (raw: unknown) => {
    const chord = computerChord(raw);
    if (!chord) {
      ok = false;
      texts.push('A key is required, for example {"key":"return"} or {"keys":["cmd","c"]}.');
      return false;
    }
    return doAction({ action: "key", key: chord.key, ...(chord.modifiers.length ? { modifiers: chord.modifiers } : {}) });
  };
  const scrollBy = async (dyRaw: number, dxRaw: number) => {
    if (!Number.isFinite(dyRaw) || !Number.isFinite(dxRaw) || (!dyRaw && !dxRaw)) {
      ok = false;
      texts.push('Give dy in pixels, for example {"action":"scroll","dy":-600} to scroll down.');
      return false;
    }
    // One wheel event moves a few lines. Split a long scroll into short steps
    // so the page actually travels as far as the model asked.
    const chunks = Math.min(6, Math.max(1, Math.ceil(Math.max(Math.abs(dyRaw), Math.abs(dxRaw)) / 36)));
    for (let index = 0; index < chunks; index += 1) {
      const done = await doAction({
        action: "scroll",
        dy: Math.round(dyRaw / chunks),
        ...(dxRaw ? { dx: Math.round(dxRaw / chunks) } : {}),
      });
      if (!done) break;
      if (index < chunks - 1) await new Promise((resolve) => setTimeout(resolve, 90));
    }
    return ok;
  };
  const openTarget = async (raw: unknown) => {
    const value = String(raw ?? "").trim();
    if (!value) {
      ok = false;
      texts.push('Give an app name or a URL, for example {"action":"open_app","app":"Notes"}.');
      return false;
    }
    const urlLike =
      /^(https?:\/\/|www\.)/i.test(value) ||
      (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(value) && !/\s/.test(value));
    if (urlLike) {
      const url = /^https?:\/\//i.test(value) ? value : `https://${value.replace(/^www\./i, "")}`;
      return doAction({ action: "open", url });
    }
    return doAction({ action: "open", app: value });
  };

  if (wantsSteps || ["act", "steps", "run", "do"].includes(action)) {
    const normalized = normalizeSteps(stepsRaw);
    if ("error" in normalized) {
      return fail(
        "Computer steps need a fix",
        `${normalized.error} Steps are: open {text}, wait {ms}, press {text}, type {text}, click / double_click / right_click {x,y} (0–1000 across the screen; leave out to click where the pointer is), scroll {dy}.`,
      );
    }
    for (const step of normalized.steps) {
      if (step.action === "wait") {
        await new Promise((resolve) => setTimeout(resolve, Math.min(8000, step.ms ?? 400)));
        continue;
      }
      if (step.action === "open") {
        await openTarget(step.text);
        continue;
      }
      if (step.action === "open_url") {
        await doAction({ action: "open", url: step.url, ...(step.app ? { app: step.app } : {}) });
        continue;
      }
      if (step.action === "press") {
        await pressChord(step.text);
        continue;
      }
      if (step.action === "type") {
        await doAction({ action: "type", text: step.text });
        continue;
      }
      if (step.action === "click" || step.action === "double_click" || step.action === "right_click") {
        await clickAt(step.action, { x: step.x, y: step.y });
        continue;
      }
      if (step.action === "scroll") {
        await scrollBy(step.dy, 0);
        continue;
      }
      if (step.action === "move") {
        const point = gridPoint(step.x, step.y);
        if (point) await doAction({ action: "move", screenX: point.x, screenY: point.y });
        continue;
      }
      texts.push(`Skipped ${step.action}: only open, press, type, click, scroll and wait run in steps.`);
    }
  } else if (
    ["take_screenshot", "save_screenshot", "screenshot_file", "capture_screenshot"].includes(action) ||
    (action === "screenshot" &&
      (args.save === true ||
        args.save === "true" ||
        (typeof args.path === "string" && args.path.trim().length > 0) ||
        (typeof args.file === "string" && args.file.trim().length > 0) ||
        typeof args.save_to === "string"))
  ) {
    return await saveScreenshotAction(args, context);
  } else if (action === "screenshot" || action === "context") {
    await doAction({ action: "snapshot" });
  } else if (action === "pointed" || action === "pointer" || action === "what_is_this") {
    // What the user's pointer rests on right now: the app, the window and the
    // accessibility element under the cursor, plus a fresh picture to see it.
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const pointed = await invoke<{
        cursor?: { x?: number; y?: number };
        app?: string;
        bundleId?: string;
        window?: string;
        role?: string;
        title?: string;
        description?: string;
        value?: string;
        url?: string;
        help?: string;
        error?: string;
      }>("pointed_context");
      const lines: string[] = [];
      const cursor = pointed?.cursor;
      if (cursor && Number.isFinite(Number(cursor.x)) && Number.isFinite(Number(cursor.y))) {
        lines.push(`Pointer at screen point ${Math.round(Number(cursor.x))}, ${Math.round(Number(cursor.y))}.`);
      }
      if (pointed?.app) lines.push(`App under the pointer: ${pointed.app}${pointed.bundleId ? ` (${pointed.bundleId})` : ""}.`);
      if (pointed?.window) lines.push(`Window: ${pointed.window}.`);
      if (pointed?.role || pointed?.title || pointed?.description || pointed?.value || pointed?.url || pointed?.help) {
        lines.push(
          `Element under the pointer: ${[
            pointed.role,
            pointed.title ? `title “${pointed.title}”` : "",
            pointed.description ? `description “${pointed.description}”` : "",
            pointed.value ? `value “${pointed.value}”` : "",
            pointed.url ? `link ${pointed.url}` : "",
            pointed.help ? `help “${pointed.help}”` : "",
          ]
            .filter(Boolean)
            .join(", ")}.`,
        );
      } else if (pointed?.error) {
        lines.push(`Accessibility could not name the element under the pointer: ${pointed.error}. Use the picture to read it.`);
      } else {
        lines.push("Accessibility could not name the element under the pointer. Use the picture to read it.");
      }
      texts.push(lines.join("\n"));
    } catch (error) {
      texts.push(`Pointed context failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    await doAction({ action: "snapshot" });
  } else if (action === "click" || action === "double_click" || action === "right_click") {
    if (!["x", "text", "ax_id", "axId", "ref", "target", "label"].some((key) => args[key] !== undefined)) {
      return fail(
        "Click needs a target",
        'Give x and y on a 0–1000 grid across the screen (computer {"action":"click","x":500,"y":420}), a ref from computer context, or visible text such as {"action":"click","text":"Send"}.',
      );
    }
    await clickAt(action, args);
  } else if (action === "move") {
    const point = gridPoint(args.x, args.y);
    if (!point) return fail("Move needs a point", 'Give x and y on a 0–1000 grid, for example {"action":"move","x":500,"y":420}.');
    await doAction({ action: "move", screenX: point.x, screenY: point.y });
  } else if (action === "type") {
    const text = String(args.text ?? args.content ?? "");
    if (!text) return fail("Type needs text", 'Give text: computer {"action":"type","text":"hello"}.');
    const ref = args.ref ?? args.ax_id ?? args.axId;
    await doAction({
      action: "type",
      text,
      ...(ref !== undefined && String(ref).trim() ? { ref: String(ref).trim() } : {}),
      ...(args.replace === true || args.fill === true ? { fill: true } : {}),
      ...(args.submit === true || args.enter === true ? { submit: true } : {}),
    });
  } else if (action === "hotkey") {
    const raw = args.key ?? args.keys ?? args.chord;
    if (raw === undefined) return fail("Hotkey needs a key", 'Give key ("return") or keys (["cmd","c"]).');
    await pressChord(raw);
  } else if (action === "scroll") {
    await scrollBy(Number(args.dy ?? args.deltaY ?? 0), Number(args.dx ?? args.deltaX ?? 0));
  } else if (action === "open_app" || action === "open_url") {
    await openTarget(args.app ?? args.name ?? args.text ?? args.url);
  } else if (action === "focus") {
    const app = String(args.app ?? args.name ?? args.text ?? "").trim();
    if (!app) return fail("Focus needs an app", 'Give app: computer {"action":"focus","app":"Notes"}.');
    await doAction({ action: "focus", app });
  } else if (action === "drag") {
    const from = gridPoint(args.fromX ?? args.x, args.fromY ?? args.y);
    const to = gridPoint(args.toX ?? args.x2, args.toY ?? args.y2);
    if (!from || !to) return fail("Drag needs two points", 'Give fromX, fromY, toX and toY on a 0–1000 grid.');
    await doAction({
      action: "drag",
      fromX: from.x / Math.max(1, info.width),
      fromY: from.y / Math.max(1, info.height),
      toX: to.x / Math.max(1, info.width),
      toY: to.y / Math.max(1, info.height),
    });
  } else if (["volume", "volume_up", "volume_down", "mute", "unmute", "set_volume"].includes(action)) {
    return await runVolumeAction(action === "set_volume" ? "volume" : action, args);
  } else if (
    ["media", "play_pause", "media_next", "media_previous", "next_song", "next_track", "previous_song", "previous_track", "pause", "resume", "play"].includes(action)
  ) {
    return await runMediaKeyAction(action, args);
  } else if (["open_file", "open_path", "open_folder", "open_dir", "open_directory"].includes(action)) {
    const rawPath = String(
      args.path ?? args.file ?? args.folder ?? args.dir ?? args.directory ?? args.name ?? args.text ?? "",
    ).trim();
    if (!rawPath) {
      return fail("Open needs a path", 'Give the file or folder: computer {"action":"open_file","path":"/Users/me/Desktop/report.pdf"}.');
    }
    const wantReveal = args.reveal === true;
    const wantFolder = ["open_folder", "open_dir", "open_directory"].includes(action);
    const opened = await runScreenAction(
      {
        action: wantReveal ? "reveal" : wantFolder ? "open_folder" : "open",
        path: rawPath,
        ...(typeof args.app === "string" && args.app.trim() ? { app: args.app.trim() } : {}),
      },
      { vision, mode, task: context.task },
    );
    return { ...opened, resource };
  } else {
    return fail(
      `Unknown computer action: ${action}`,
      'Actions: act (steps), screenshot (add save:true to keep the picture), take_screenshot, context, pointed, click, double_click, right_click, move, type, hotkey, scroll, drag, open_app, open_url, open_file, focus, files, apps, volume, volume_up, volume_down, mute, unmute, media.',
    );
  }

  if (!ran) return fail("Nothing to do", "No computer step was given.");
  const content = texts.filter(Boolean).join("\n\n").trim() || (ok ? "Done." : "The action did not complete.");
  return {
    ok,
    summary: `Computer: ${action}${wantsSteps ? ` (${ran} steps)` : ""}`,
    content,
    images: images.length ? images.slice(-2) : undefined,
    resource,
  };
}

/* ── music: search and play a song by name ─────────────────────────────── */
async function runMusicTool(args: Record<string, unknown>): Promise<ToolOutcome> {
  const resource = "music";
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  const action = String(args.action ?? (args.query || args.song ? "play" : "now"))
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (["provider", "providers", "connect", "set_provider"].includes(action)) {
    const raw = args.name ?? args.provider ?? args.value ?? args.service;
    if (raw === undefined || String(raw).trim() === "") {
      return {
        ok: true,
        summary: `Music provider · ${providerLabel(getMusicProvider())}`,
        content: `Current provider: ${providerLabel(getMusicProvider())}. Change it with music {"action":"provider","name":"youtube_music|spotify|apple_music|soundcloud"}.`,
        resource,
      };
    }
    const wanted = parseMusicProvider(raw);
    if (!wanted) {
      return fail(
        "Unknown music provider",
        'Use youtube_music, spotify, apple_music or soundcloud: music {"action":"provider","name":"youtube_music"}.',
      );
    }
    setMusicProvider(wanted);
    return {
      ok: true,
      summary: `Music provider · ${providerLabel(wanted)}`,
      content: `Music provider set to ${providerLabel(wanted)}. Songs asked for by name now play there.`,
      resource,
    };
  }
  if (["play", "search", "song", "play_song", "listen"].includes(action)) {
    const query = String(args.query ?? args.q ?? args.song ?? args.name ?? args.text ?? args.title ?? "").trim();
    if (!query) {
      return fail("Music needs a song", 'Give the song name: music {"action":"play","query":"Shape of You Ed Sheeran"}.');
    }
    const chosen = parseMusicProvider(args.provider ?? args.service) ?? getMusicProvider();
    const result = await playSong(query, chosen);
    if (!result.opened) {
      return fail(
        `Could not open ${result.label}`,
        `The song link is ${result.url}. ${elLastError() || "Lantas could not open it in the browser."}`,
      );
    }
    if (result.hit) {
      const label = result.hit.title
        ? `“${result.hit.title}”${result.hit.artist ? ` by ${result.hit.artist}` : ""}`
        : `“${query}”`;
      return {
        ok: true,
        summary: `Playing ${result.hit.title || query} · ${result.label}`.slice(0, 90),
        content: `Playing ${label} on ${result.label}. It opened in the default browser and starts right away: ${result.url}\nUse music {"action":"pause"} (or resume, next, previous, now) to control it.`,
        resource,
      };
    }
    return {
      ok: true,
      summary: `Searching ${result.label} · ${query}`.slice(0, 90),
      content: `Opened the ${result.label} search for “${query}”: ${result.url}\nThe top result was not picked automatically. Use music {"action":"play","query":"…"} again, or play a song from the page.`,
      resource,
    };
  }
  if (["pause", "resume", "play_pause", "toggle", "next", "previous", "stop"].includes(action)) {
    if (!inTauri()) {
      return fail("Playback control needs the desktop app", "Pause, resume and skip use the Lantas desktop app on a Mac.");
    }
    const now = await notchNowPlaying().catch(() => null);
    const playing = Boolean(now?.playing);
    let command: "playpause" | "next" | "previous" = "playpause";
    if (action === "next") command = "next";
    else if (action === "previous") command = "previous";
    else if (["pause", "stop"].includes(action) && !playing) {
      return {
        ok: true,
        summary: "Nothing is playing",
        content: now?.title ? `“${now.title}” is already paused.` : "Nothing is playing right now.",
        resource,
      };
    } else if (["resume", "play"].includes(action) && playing) {
      return {
        ok: true,
        summary: "Already playing",
        content: `“${now?.title || "The song"}” is already playing.`,
        resource,
      };
    }
    try {
      await notchMedia(command);
    } catch (error) {
      return fail("Playback control failed", error instanceof Error ? error.message : String(error));
    }
    const word =
      command === "next"
        ? "Skipped to the next song"
        : command === "previous"
          ? "Went back to the previous song"
          : playing
            ? "Paused"
            : "Resumed";
    return {
      ok: true,
      summary: word,
      content: `${word}.${now?.title ? ` Before: “${now.title}”${now.artist ? ` by ${now.artist}` : ""}.` : ""}`,
      resource,
    };
  }
  if (["now", "status", "now_playing", "current"].includes(action)) {
    if (!inTauri()) {
      return fail("Now playing needs the desktop app", "Reading the current song uses the Lantas desktop app on a Mac.");
    }
    const now = await notchNowPlaying().catch(() => null);
    if (!now) {
      return {
        ok: true,
        summary: "Nothing is playing",
        content: 'Nothing is playing right now. Play a song with music {"action":"play","query":"…"}.',
        resource,
      };
    }
    return {
      ok: true,
      summary: `${now.playing ? "Playing" : "Paused"} · ${now.title}`.slice(0, 90),
      content: `${now.playing ? "Playing" : "Paused"}: “${now.title}”${now.artist ? ` by ${now.artist}` : ""}${now.app ? ` in ${now.app}` : ""}.`,
      resource,
    };
  }
  return fail(
    "Unknown music action",
    'Use music actions: play {"query":"song name"}, pause, resume, play_pause, next, previous, stop, now, provider [{"name":"youtube_music|spotify|apple_music|soundcloud"}].',
  );
}

/* ── todo: the shared checklist ────────────────────────────────────────── */
function runTodoTool(args: Record<string, unknown>, context: ToolContext): ToolOutcome {
  const resource = "todo";
  const fail = (summary: string, content: string): ToolOutcome => ({ ok: false, summary, content, resource });
  if (!context.setTodos) {
    return fail("To-do list unavailable", "The checklist can only be changed from a chat thread in the desktop app.");
  }
  const current = context.todos ?? [];
  const action = String(args.action ?? (args.items || args.todos || args.tasks ? "set" : "list"))
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  const newId = () => `todo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const toItem = (raw: unknown): Todo | null => {
    if (typeof raw === "string") {
      const text = raw.trim();
      return text ? { id: newId(), text: text.slice(0, 240), done: false, by: "ai" } : null;
    }
    if (raw && typeof raw === "object") {
      const item = raw as Record<string, unknown>;
      const text = String(item.text ?? item.title ?? item.task ?? item.step ?? "").trim();
      if (!text) return null;
      return {
        id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : newId(),
        text: text.slice(0, 240),
        done: Boolean(item.done ?? item.completed ?? item.checked),
        by: item.by === "user" ? "user" : "ai",
      };
    }
    return null;
  };
  const describe = (list: Todo[]) =>
    list.length
      ? list.map((item, index) => `${index + 1}. [${item.done ? "x" : " "}] ${item.text}${item.by === "user" ? " (from the user)" : ""}`).join("\n")
      : "(the checklist is empty)";
  const saved = (list: Todo[], summary: string, note: string): ToolOutcome => {
    context.setTodos!(list);
    return { ok: true, summary, content: `${note}\n${describe(list)}`, resource };
  };

  if (action === "list" || action === "get" || action === "show") {
    const open = current.filter((item) => !item.done).length;
    return { ok: true, summary: `To-do list · ${open} open`, content: `Checklist (${open} open of ${current.length}):\n${describe(current)}`, resource };
  }
  if (action === "set" || action === "replace" || action === "write") {
    const raw = args.items ?? args.todos ?? args.tasks;
    if (!Array.isArray(raw)) {
      return fail("Items needed", 'Pass items as an array: todo {"action":"set","items":[{"text":"Draft the page","done":false}]}.');
    }
    const list = raw.map(toItem).filter((item): item is Todo => Boolean(item)).slice(0, 60);
    return saved(list, `To-do list · ${list.length} items`, `The checklist now has ${list.length} item${list.length === 1 ? "" : "s"}.`);
  }
  if (action === "add" || action === "append" || action === "create") {
    const raw: unknown[] = Array.isArray(args.items ?? args.todos ?? args.tasks)
      ? ((args.items ?? args.todos ?? args.tasks) as unknown[])
      : [args.text ?? args.task ?? args.title ?? args.items];
    const added = raw.map(toItem).filter((item): item is Todo => Boolean(item));
    if (!added.length) {
      return fail("A task is needed", 'Give the task text: todo {"action":"add","text":"Check the header links"}.');
    }
    const list = [...current, ...added].slice(0, 60);
    return saved(list, `To-do list · added ${added.length}`, `Added ${added.length} item${added.length === 1 ? "" : "s"}.`);
  }
  if (action === "complete" || action === "done" || action === "check" || action === "toggle" || action === "update") {
    const target = String(args.id ?? args.text ?? args.task ?? "").trim().toLowerCase();
    if (!target) return fail("A task is needed", 'Name the item to mark done: todo {"action":"complete","text":"Draft the page"}.');
    const done = args.done === undefined ? true : Boolean(args.done);
    let changed = 0;
    const list = current.map((item) => {
      const hit = item.id.toLowerCase() === target || item.text.toLowerCase().includes(target);
      if (!hit || item.done === done) return item;
      changed += 1;
      return { ...item, done, active: false };
    });
    if (!changed) return fail("No matching task", `No open item matches “${target}”. Current list:\n${describe(current)}`);
    return saved(list, `To-do list · ${done ? "completed" : "reopened"} ${changed}`, `${changed} item${changed === 1 ? "" : "s"} marked ${done ? "done" : "not done"}.`);
  }
  if (action === "remove" || action === "delete") {
    const target = String(args.id ?? args.text ?? args.task ?? "").trim().toLowerCase();
    if (!target) return fail("A task is needed", 'Name the item to remove: todo {"action":"remove","text":"Old step"}.');
    const list = current.filter((item) => !(item.id.toLowerCase() === target || item.text.toLowerCase().includes(target)));
    if (list.length === current.length) return fail("No matching task", `No item matches “${target}”. Current list:\n${describe(current)}`);
    return saved(list, `To-do list · removed ${current.length - list.length}`, `Removed ${current.length - list.length} item${current.length - list.length === 1 ? "" : "s"}.`);
  }
  if (action === "clear" || action === "reset") {
    return saved([], "To-do list · cleared", "Cleared the checklist.");
  }
  return fail("Unknown todo action", "Use todo actions list, set, add, complete, remove or clear.");
}

/** The part of the tool contract the model reads, before any call. */
/**
 * Short tool guide for local models with a small context window. The full
 * manual is about 25k tokens, which does not fit a 16k (or 8k) context, so
 * local models get the syntax and the main tools only.
 */
export const TOOL_MANUAL_SHORT = [
  "You have tools. Use them instead of guessing about files, the browser or connected apps.",
  "Call a tool by writing exactly this on its own lines:",
  '<tool_call>{"name":"read","arguments":{"path":"src/App.tsx"}}</tool_call>',
  "After the result arrives, continue the task. If a tool fails, read the error and change the arguments.",
  "",
  "Main tools:",
  '- read {"path","offset?","limit?"} — read a text file. Read before editing.',
  '- list {"path"?} — list a folder.',
  '- glob {"pattern"} — find paths, e.g. {"pattern":"src/**/*.tsx"}.',
  '- grep {"pattern","path?","limit?"} — regex search with path:line results.',
  '- write {"path","content","append"?} — create or replace a whole file.',
  '- edit {"path","oldString","newString","replaceAll?"} — exact replacement; oldString must be unique.',
  '- apply_patch {"input":"*** Begin Patch\\n*** Update File: src/app.ts\\n@@\\n-old line\\n+new line\\n*** End Patch"} — Codex-style patch.',
  '- terminal {"command","timeoutMs?"} — run a command in the open workspace and return stdout and stderr.',
  '- git {"action","message?","path?","branch?","limit?"} — status, diff, log, show, commit, push.',
  '- browser {"action",...} — snapshot, read, find, click, type, navigate, screenshot, steps.',
  '- computer {"action",...} — the Mac desktop: click, type, key, scroll, open_app, open_file, act, volume, mute, media; screenshot with save:true keeps a screenshot file.',
  '- music {"action","query?"} — play a song by name on YouTube Music (or spotify, apple_music): play, pause, resume, next, previous, now.',
  '- screen {"action",...} — snapshot of the whole screen, or press a control by ref.',
  '- digup {"action","query?","kind?","limit?"} — search files on this Mac by content or meaning.',
  '- preview {"action":"start|open","command?","url?","port?"} — run the project and open the preview.',
  '- todo {"action","items?","text?","id?","done?"} — the shared checklist in the Context panel.',
  '- ask_user {"question","options?"} — ask the user only for values you cannot know.',
  "",
  "Rules:",
  "- Paths are relative to the workspace root. Read a file before editing it; copy oldString exactly.",
  "- Prefer edit and write. Never paste a whole file or a tool result into the reply.",
  "- Do all of what the user asked and nothing more. Be concise. Do not narrate between tool calls.",
  "- When the work is done, state what you changed and what you verified.",
].join("\n");

export const TOOL_MANUAL = [
  "You have tools. Use them instead of guessing about files, the browser or connected apps.",
  "",
  "Call a tool by writing exactly this on its own lines:",
  '<tool_call>{"name":"read","arguments":{"path":"src/App.tsx"}}</tool_call>',
  "You may write one short sentence before a call. After the result arrives, continue the task. Do not describe the call as done before you see the result.",
  "If a tool fails, read the error and change the arguments. Do not repeat the same failing call.",
  "",
  "Tools:",
  "Lantas interface guide (for every model, including local ones):",
  "- Lantas is a desktop assistant. The chat is the main thread; the side Workbench shows previews: PDFs, HTML pages, images, 3D models and code diffs open there automatically. Do not paste a whole document or page into chat when it opens on the side.",
  "- Coding is a real loop: read before editing, make minimal edits, then run the smallest check (typecheck, build or one focused test) with terminal. Never claim code works without a check. Use deliver for any file the user wants to download, and preview plus browser to show a running web app inside Lantas.",
  "- Browser control uses the browser tool. Reading and research run on Obscura, a fast headless browser made for AI: browser {\"action\":\"read\",\"url\":\"https://…\"} returns one page as clean Markdown, and browser {\"action\":\"research\",\"query\":\"…\"} (or {\"urls\":[\"https://…\",\"https://…\"]}) reads several pages in one call with no Chromium window. Use it to browse continuously: read sources, compare them, recommend the best links with show kind site, write short guides and show places with show kind map. For pages that need real clicking or a visual tab, use the Lantas Browser actions: snapshot first, then click by ref; click_at only with a fresh screenshot grid, and steps for a known sequence. Use browser task for multi-step page jobs and a desktop browser (open_in_chrome) only when the user explicitly asks for Chrome or another app. Never use computer or screen to open a website, search the web, play a video on YouTube or open Chrome/Safari for a browser request: websites always go through the browser tool, and nothing asked in Lantas Browser is carried into computer control. When the user is in Lantas Browser or Browser mode, an open request (\"open YouTube\") means browser {\"action\":\"navigate\",\"url\":\"https://www.youtube.com\"} on the Lantas browser tab (new_tab first if the current tab must stay), then click, type, press or steps to play a video; never computer or screen, and never a desktop browser — Lantas Browser is separate from the desktop.",
  "- File chores on the Mac are terminal commands, not clicking. Duplicate or copy a file with cp (ditto for a folder): terminal {\"command\":\"cp ~/Desktop/a.txt ~/Desktop/a-copy.txt\"}; move or rename with mv; mkdir -p; find with mdfind, find or digup; open a file, folder or app with open; take a screenshot with screencapture -x ~/Desktop/shot.png; delete only what the user named. Never drag, right-click or click around Finder with computer control to copy, move, rename or find a file.",
  "- Finding files: use digup {\"action\":\"search\",\"query\":\"…\"} first — it searches inside files by meaning (PDFs, documents, photos, audio, video, code) and returns a files card; digup {\"action\":\"setup\"} installs its helper and model once, digup {\"action\":\"index\",\"folders\":[\"~/Documents\"]} indexes folders. If DigUp is not installed, computer {\"action\":\"files\",\"query\":\"taxes\"} or screen {\"action\":\"files\",\"query\":\"taxes\"} searches by name (Spotlight plus a folder walk). Never drive Finder or the screen to look for a file.",
  "- The computer tool is only for real desktop apps and on-screen GUI work; it never opens websites, searches the web or plays videos (use the browser tool for every website task, and never carry a browser request into computer control). It drives the Mac with Lantas's own native pointer and keyboard (the real cursor moves, keys are real macOS key events, and controls come from the accessibility tree). It runs steps: computer {\"steps\":[{\"action\":\"open\",\"text\":\"Calculator\"},{\"action\":\"wait\",\"ms\":400},{\"action\":\"type\",\"text\":\"23*45\"},{\"action\":\"press\",\"text\":\"enter\"}]}. Steps (1-8, in one call): open {text: app name or URL}, wait {ms}, press {text: one key or chord like primary+n, return, cmd+space}, type {text}, click / double_click / right_click {x,y} (0-1000 across the whole screen; leave x,y out to click where the pointer is), scroll {dy}. To see the screen use computer {\"action\":\"screenshot\"} (a real picture of the front window) and computer {\"action\":\"context\"} (the front app and window, its accessibility controls with ax_id refs, the visible text and the cursor position); context is how you read an app fast and click a control by ax_id or by its visible text. Take a screenshot or context before acting on an app you do not know, then act, then look again to check the result. Refs from context (for example ref 12 or 3.2) and visible text work as click targets: computer {\"action\":\"click\",\"ref\":\"12\"} or {\"action\":\"click\",\"text\":\"Send\"}. computer {\"action\":\"apps\"} lists the installed apps. When the user names an app or a task you do not know, list apps, open it, read its context, then click, type, scroll and read until the job is done. For recommendations, read what the app actually shows and answer from it. Single actions: computer {\"action\":\"click\",\"x\":500,\"y\":420} (or \"text\":\"Send\" to click a visible label), {\"action\":\"double_click\"...}, {\"action\":\"right_click\"...}, {\"action\":\"type\",\"text\":\"...\"}, {\"action\":\"hotkey\",\"key\":\"return\"} or {\"action\":\"hotkey\",\"keys\":[\"cmd\",\"c\"]}, {\"action\":\"scroll\",\"dy\":-600}, {\"action\":\"open_app\",\"app\":\"Safari\"}, {\"action\":\"open_url\",\"url\":\"https://...\"}. Do not stop after opening an app; continue with clicks, keys and typing until the GUI task is done. Use screenshot to check the result. The bubble follows the real cursor. If computer says Accessibility permission is off, tell the user to turn Lantas on in System Settings › Privacy & Security › Accessibility. The screen and desktop tools use the same native engine. A request with more than one GUI step (for example “open Chrome and search …”) is not finished after opening the app: keep acting with screen or computer steps until the action is actually done.",
  "- Computer control is CUA-style and accessibility-first for speed: call screen snapshot or app_bridge see to get fresh refs, press controls by ref (AXPress) before falling back to x/y clicks, and use screen {\"action\":\"sky\"} to run several steps in one call. Prefer highlight/point to show a spot without clicking. If you are unsure where a target is, call screen {\"action\":\"lasso\"} and let the user circle it instead of guessing coordinates.",
  "- Other desktop apps use app_bridge: tools, see {\"app?\",\"window?\"}, click {\"ref\"|\"title\"|\"x\",\"y\"}, type {\"ref\",\"text\"}, set_value, press {\"key\",\"modifiers?\"}, action {\"ref\",\"actionName?\"}, window {\"app\",\"window?\"}; macOS adds shortcut and applescript, Windows uses UI Automation. Every acting call returns a receipt (confirmed, sent or unverifiable); re-read with see after acting.",
  "- Routines, skills, GitHub, apps, clipboard and safety live in one Tools sheet, opened from the composer Tools button, the /tools command, or just by asking. When the user asks to schedule recurring work, use the routine tool directly; when they ask what is connected or how to set something up, do it for them with tools or open the right sheet with settings.",
  "- GitHub coding flow: clone (or link an open folder), read and edit local files, github status → diff → commit {\"message\"} → push (Lantas pushes a lantas/… branch) → pr {\"title\"}. Use the git tool for plain local git. Never force push or reset.",
  "- Sandboxes: sandbox create copies the project to an isolated folder, then sandbox files/read/write/run work there without touching the real project; sandbox apply copies chosen files back and destroy removes the copy. Use it for risky experiments or untrusted code.",
  '- read {"path","offset?","limit?"} — a text file with line numbers. Read before editing. Read several files in one call with {"paths":["a.ts","b.ts"]} (entries may also be {"path","offset?","limit?"}).',
  '- list {"path"?} — list a folder: directories end with /, files show their size.',
  '- glob {"pattern"} — find paths, e.g. {"pattern":"src/**/*.tsx"}.',
  '- grep {"pattern","path?","limit?"} — regex search with path:line results.\n  - semantic_search {"query","limit?"} — find the files that implement a concept when you do not know the identifier, e.g. {"query":"authentication handler"}.',
  '- write {"path","content","append"?} — create or replace a whole file. Send the complete file; a cut-off rewrite is refused. For a new file longer than about 300 lines, write it in pieces: first write {"path","content":"part 1"}, then write {"path","append":true,"content":"part 2"} for each next part. Append never truncates and never triggers the rewrite guard, so a cut-off call cannot destroy the parts already saved. Never paste file content in the chat reply.',
  '- edit {"path","oldString","newString","replaceAll?"} — exact replacement; oldString must be unique. Batch several replacements in one call with {"replacements":[{"oldString","newString","replaceAll?"}]}; they apply in order. Aliases old_string/new_string/allowMultiple work too.',
  '- apply_patch {"input":"*** Begin Patch\\n*** Update File: src/app.ts\\n@@\\n-old line\\n+new line\\n*** End Patch"} — Codex-style patch for one or many files: *** Add File: path (lines start with +), *** Update File: path (unified @@ hunks with space context, - removed and + added lines), *** Delete File: path. Or pass {"operation":{"type":"create_file|update_file|delete_file","path":"…","diff":"…"}}. Use it for multi-hunk or multi-file changes.',
  '- skill {"action"?,"name"?,"query"?,"id"?,"url"?,"instructions"?} — skills. With just {"name"} it loads the full instructions of an enabled skill when the task matches it. action:"list" shows the library; action:"search" {"query"} searches skills.sh; action:"install" {"query"|"id"|"url"} downloads and turns on a skill (id is owner/repo/skill, url is a SKILL.md or GitHub link); action:"add" {"name","instructions"} writes a custom skill; action:"enable"|"disable"|"toggle"|"remove" {"name"} manages one. When the user asks for a skill Lantas does not have ("install the pdf skill", "get a react skill"), search and install it yourself, then load it.',
  '- settings {"action","value"?,"flag"?,"panel"?,"name"?} — the app itself: get, theme {"value":"light|dark|system"}, flag {"flag":"reduceMotion|notifications|sendOnEnter|sound|telemetry","value":true|false}, accent {"flag":"accent","value":"blue|violet|green|amber|rose|mono"}, chatSize {"flag":"chatSize","value":"small|default|large"}, ui {"background"?,"chatBackground"?,"accent"?,"radius"?,"buttons"?,"icons"?,"backdrop"?,"reset"?} — restyle Lantas itself right now: background/chatBackground "#hex", accent "#hex" or blue|violet|green|amber|rose|mono, radius 0-24, buttons rounded|pill|square, icons line|bold|thin, backdrop none|dots|grid|glow|aurora, or reset true; create_theme {"name","author"?,"dark"?,"light"?,"background"?,"accent"?,"radius"?,"buttons"?,"icons"?,"backdrop"?} — build a shareable `.lantas-theme` (JSON) theme, apply it and save it to ~/Downloads; export_theme {"name"?,"author"?} — save the current look as a shareable `.lantas-theme` file in ~/Downloads; install_theme {"path"?|"content"?|"theme"?} — install and apply a `.lantas-theme` (or same-shape .json) file someone shared, from a file path, pasted JSON or object. In the Lantas chat window, when the user asks to change its buttons, icons, colours, background, shape or theme, or to create, share or install a theme, call ui/create_theme/export_theme/install_theme and confirm in one short line; do not send them to Settings. open {"panel":"appearance|providers|models|agents|permissions|general|notch|live|voice|local|skills|commands|integrations|studio"}, permission {"permission":"files|terminal|screen|control","value":true|false}, list_chats {}, delete_chat {"name"|"id"}, delete_all_chats {}, rename_chat {"name","to"}, open_chat {"name"}, new_chat {"title"?}, list_projects {}, delete_project {"name"}, new_project {"name","parent"?}, list_mcp {}, search_mcp {"query"}, add_mcp {"name","url"?|"command"?,"headers"?,"env"?} (a catalog or registry name alone works), remove_mcp {"name"}, toggle_mcp {"name","value":true|false}, update_mcp {"name","url"|"command"?}, list_skills {}, search_skills {"query"}, install_skill {"query"|"id"|"url"}, add_skill {"name","instructions"}, enable_skill|disable_skill|remove_skill {"name"}. Use it when the user asks for any change inside Lantas: look, behaviour, permissions, projects, chats (delete, rename, open, start), MCP servers or skills; it applies at once, so confirm in one line instead of telling them to open Settings.',
  '- todo {"action","items?","text?","id?","done?"} — the shared checklist in the Context panel that both the user and the assistant follow. Actions: list, set {"items":[{"text":"…","done":false}]}, add {"text":"…"} or {"items":[…]}, complete {"text"|"id","done"?}, remove {"text"|"id"}, clear. A request for a plan, checklist, to-do list, shopping list or task list is a todo call, not a paragraph: call todo {"action":"set","items":[…]} with every item (concise, one action per item) as the first thing you do, then answer with a short confirmation. Never answer with only a bulleted list in text: if you do, the checklist in the Context panel stays empty. When the user gives you several steps, write them with todo set or todo add too. Mark an item complete as soon as it is done and split a new step out when you discover one. The user sees this list live and can tick or add items themselves; check todo list when the user says something is missing.',
  '- digup {"action","query?","folders?","kind?","code?","limit?"} — DigUp searches the files on this Mac by what is inside them (PDFs, documents, images, audio, video, code) with a local AI model, faster and smarter than name search. search {"query":"a photo of a dog on the beach"} uses the local index; add "code":true to search code; status shows the index; index {"folders":["~/Documents"]} indexes folders in the background; setup installs the helper and the model (about 900 MB) once. Prefer digup search whenever the user asks to find a file; it returns a files card.',
  '- terminal {"command","timeoutMs?"} — run a command in the open workspace and return its real stdout and stderr. Use this for tests, builds and shell commands. Never claim a command ran without a terminal result.',
  '- git {"action","message?","path?","branch?","name?","url?","create?","staged?","all?","limit?"} — real git in the open repository: status, diff, log, show, branch/branches, add, commit {"message"}, pull (fast-forward only), push, checkout {"name","create?"}, init, remote {"url"}. In the desktop app git commands run through Lantas git and push/pull use the connected GitHub token without putting it in the URL. Every call returns real git output. Commit, pull and push change the repository, so they ask first unless the user is on Auto. Never force push, never reset, and never claim a push landed without a successful result.',
  '- preview {"action":"start|open|extensions","command?","url?","port?","id?","enabled?"} — run the project (default `npm run dev`), wait for the port, and open it in Lantas\' own browser panel so the user sees the app inside the app. Use this after building a web app: start it, then check the page with the browser tool at the same URL. extensions lists the Preview extensions (HTML, PDF, DOCX, XLSX, PPTX, audio, video, images, SVG, GLB, ZIP, notebooks and more); pass id and enabled to turn one on or off. Opening any file from the workspace (index.html, a PDF, an image, a video, a notebook) in the Workbench needs no server; for a static multi-file HTML site use preview start with a simple command such as `python3 -m http.server 5173`.',
  '- browser {"action",...} — actions: snapshot, extract/text, read_all (the ENTIRE page as text: it walks the page so lazy content loads, collects everything, then puts the scroll position back — use it instead of scrolling and screenshotting section by section), screenshot {"grid?"}, find {"query"}, wait {"text","timeoutMs?","gone?"}, click {"target"|"ref"}, click_at {"x","y"}, type_at {"cell"|"x","y","text","submit?"}, hover {"target"}, type/fill {"text","selector?","submit?"}, select {"target","value"}, check {"target","checked?"}, execute {"code","timeoutMs?","screenshot?"}, evaluate {"code"}, press {"key"}, scroll {"dy","to?"|"ref?"} ("to":"bottom"/"top" jumps once; "ref" jumps straight to that control), steps {"steps":[...]}, tabs, switch_tab {"id"|"index"}, new_tab {"url"}, close_tab {"id"|"index"}, navigate {"url"}, task {"task","maxSteps?"}, open_in_chrome {"url"} (only when the user asks for Chrome), back, forward, reload.',
  "- browser execute is the unbounded browser step: write async JavaScript for the live page (`await`, loops, `fetch`, `return` a compact value) and get the value plus console logs back. The page session stays alive, so a later execute sees the same tab, cookies and DOM. Use it instead of many single actions when the work is mechanical, and add \"screenshot\":true when you also need to see the result.",
  "- browser screenshot returns the page as an image you can see. Take one for layout, canvas or overlay questions, or when the DOM says something happened but the page looks wrong. Add {\"grid\":true} for a labelled 16×10 grid when a control has no usable ref (canvas, shadow DOM, an image map): read the cell, then use click_at or type_at with that cell. Never invent coordinates without a fresh grid picture.",
  '- browser steps batches up to 12 actions into one call and returns one fresh snapshot at the end: {"action":"steps","steps":[{"action":"click","ref":12},{"action":"type","text":"2x + 4"},{"action":"press","key":"Enter"}]}. Use it when you already know the sequence, so a task does not lose the thread between round trips. Element refs come from a fresh snapshot and stay tied to their element; a ref that is gone fails instead of clicking whatever took its place.',
  "- browser task hands the whole job to the local browser-use engine in its own Chromium (trusted input, real downloads, saved logins). Prefer it for \"open X and do Y\" requests that span pages; use the single actions when you need to stay in the embedded tab. If it reports that no engine is running, tell the user to run bash engine/run.sh once and keep going with single actions.",
  '- screen {"action",...} — the user\'s actual Mac. A look sees the WHOLE screen: snapshot takes a fresh picture of the whole display with every visible app and stacked window outlined and named, the front window\'s controls boxed with refs, a labelled 16×10 grid over the whole screen, the front window\'s controls and visible text, and a list of every open window. desktop lists everything on screen with a labelled whole-screen picture; apps {} lists installed apps; click/type/fill/key/scroll/drag act when Computer control is on (Screen access is not needed to type or press keys; after open {\"app\":\"Name\"} the app is in front, so press keys and type right away in the same turn), and highlight/point puts the blue pointer on any spot on the screen. File and app work is not gated on Control or Screen Recording: list {"path"} reads a folder without Finder, files {"query","root?"} finds a file by name (Spotlight, then a bounded folder walk), open {"path"|"folder"} opens a file, folder or URL in Finder and open {"app":"logi options"} launches an installed app (names can be loose); open_folder {"folder"} and find_folder {"query"} are aliases models often use, and opening or searching a folder works without File access or Screen Recording, focus with an app name (and an optional window title) brings an app forward, reveal {"path"} shows it in Finder, create {"path","text","append?"} writes a text file anywhere and makes its folders, read {"path"} returns a text file\'s contents, rename {"from","to"} renames or moves, and copy/duplicate/move plus mkdir {"path"} handle real files; delete moves an item to the Trash only after a native confirmation, and clipboard copies or reads text. If macOS blocks a folder, the error names Full Disk Access. Cells A1–P10 and x/y are fractions of the whole screen once a picture is taken (0–1). highlight {"ref"|"cell"|"x","y","label?"} points at something on the display without clicking; this is how you answer “where is X”, so never only describe the spot. cursor {"style?","timing?","effects?"} sets how the blue agent pointer moves: styles signature_arc (default, gentle arc), spring_settle, magnetic, comet_swoop, adaptive, classic; timing steady (default, at least 600 ms), calm, relaxed, native, fitts, fixed, deliberate; effects trail, glow, magnet, ripple, squish each "on", "off" or "default". Native moves and clicks glide along the same arc. A reply may also end with <point x="0.4" y="0.2" label="…"/> in whole-screen fractions. To draw on the screen while explaining, use circle, box, arrow or note (or annotate with kind plus text): circle/box take ref, target, cell or x,y; arrow takes a start plus endRef, endTarget or endX,endY (whole-screen fractions or 0–1000); note takes text and an optional anchor; clear_marks removes every mark. Marks float over every app and fade after a few seconds without clicking or moving focus. There is no live feed: a picture comes with snapshot or the first look of a turn, so call snapshot when you need pixels and do not repeat it to check. Never guess a coordinate or an element ref. When the user says “open X for me”, search with files and pass the real path, or use open {"app":"X"} for an app instead of clicking through Finder by hand.',
  '- screen {"action":"sky","steps":[…]}: the fast operator loop. Write several steps in UI-TARS style and run them in one call: click(start_box=\'[x1,y1,x2,y2]\') (0–1000 grid on the whole screen), left_double(...), right_single(...), drag(start_box=…, end_box=…), hotkey(key=\'cmd+c\'), type(content=\'…\', with a trailing \\n to press Return), scroll(start_box=…, direction=\'down\'), wait(), finished(), call_user(). Lantas names work too: click(cell=\'G4\'), click(ref=\'s12\'), click(x=0.5,y=0.5), key(key=\'Return\', modifiers=\'cmd\'), type(content=\'…\', submit=true). Use it when you already know the next few steps: up to 16 run in order, and one fresh look comes back at the end with a change check. If it says no visible change, read the new look and pick a different control; do not repeat the same steps. Call finished() only when the goal is met.',
  '- screen {"action":"lasso","label?":"…"} — asks the user to draw a loop around anything on screen (OpenClicky-style). Use it instead of hovering or guessing coordinates when the target is unclear; it returns the loop bounding box as screen fractions and pixels, and the loop stays drawn for a few seconds. Requires Screen permission and a user at the machine.',
  '- cli {"action","name?","query?","args?"} — CLI-Anything gives the assistant real command-line control of installed applications through agent-native CLIs: LibreOffice (documents to PDF/DOCX/XLSX/PPTX), Blender, GIMP, Inkscape, Krita, Audacity, OBS, Godot, FreeCAD, QGIS, laser cutters, subtitle and video pipelines, and hundreds more in the CLI-Hub registry. Actions: status, list, search {"query"}, info {"name"}, install {"name"}, run {"name","args":["--json", …]}, source {"repo":"owner/name"} (clones a repository with gh when it is installed, otherwise git, into ~/Library/Application Support/Lantas/tools/src so its code can be read). The first install creates a private Python environment with CLI-Hub under ~/Library/Application Support/Lantas/tools, so nothing is installed globally. Use it when the task means driving a real application, converting between office formats, rendering 3D or vector work, or automating a desktop tool; read the run output before saying the job is done. Install only what the task needs.',
  "- CLI-Anything harnesses print JSON when given --json: prefer that over scraping their human tables, and check the exit status before reporting success.",
  "",
  BROWSER_GUIDE,
  '- integrations {"action",...} — apps (connected apps), connect {"toolkit"} (opens the OAuth sign-in page for Gmail or another app that is not connected yet), tools {"toolkit"}, inbox {"limit","query"}, search_email {"query","limit"}, run {"slug","arguments"}. To send email through the connected Gmail account use integrations {"action":"run","toolkit":"gmail","slug":"GMAIL_SEND_EMAIL","arguments":{"recipient_email":"name@example.com","subject":"…","body":"…"}} (or {"action":"send_email","to":"…","subject":"…","body":"…"}). A connected Gmail account is ready to use: call the tool instead of telling the user it is not connected. The app shows a Gmail confirmation card with To, Subject and a message preview; wait for the Send answer and then report the real result.',
  '- github {"action","repo?","branch?","path?","content?","message?","title?","head?","base?","body?","from?","text?","paths?","staged?","limit?"} — the user\'s connected GitHub account and the Freebuff-style coding loop. Remote reads: whoami, repos, branches {\"repo\"}, tree {\"repo\",\"branch?\"}, read {\"repo\",\"path\",\"branch?\"}, issues {\"repo\",\"state?\"}, issue {\"repo\",\"number\"}, search {\"repo\",\"query\"}. Remote writes: create_branch, write {\"repo\",\"path\",\"content\",\"message\"}, create_repo {\"name\",\"private?\",\"description?\"}, clone {\"repo\"} (clones to ~/Lantas/<name>, opens and links it), link {\"repo\"} (connects the open folder), push, pr. Local project actions: status (branch, ahead/behind, changed files), diff {\"path?\",\"staged?\"}, log {\"limit?\"}, commit {\"message\",\"paths?\"} (stages and commits locally, does not push), pull (fast-forward from GitHub). For coding work: clone or link, edit local files, status/diff, commit, push to the lantas/… branch, then pr. Every remote write, clone, push, pull request and apply asks first.',
  '- show {"kind":"files"|"image"|"chart"|"site"|"map",...} — show the user a card right in the chat and in the notch. Files: {"kind":"files","title":"…","paths":["~/Downloads/a.pdf"]}. Image: {"kind":"image","path":"~/Downloads/shot.png"}. Chart: {"kind":"chart","title":"Sales","data":[{"label":"Mon","value":3}]}. Website: {"kind":"site","url":"https://…","title":"…","summary":"one line on why it helps"} — the user gets a bubble with the site icon and buttons to open it in Lantas Browser or the default browser; always use it when you find or recommend a website. Places, maps and guides: {"kind":"map","title":"…","query":"coffee in Austin","places":[{"name":"…","address":"…","note":"why"}],"link":"https://www.google.com/maps/…"} — the card lists the places with a guide and a directions link. File search results already arrive as a files card.',
  '- github download {"repo","path","branch?","url?","to?"} — download one file from GitHub (a repo path or a blob link such as https://github.com/owner/repo/blob/main/assets/logo.png) and save it to ~/Downloads (or "to", a path or folder). Text and binary both work. Returns a file card the user can click. Use terminal commands to move or open it after.',
  '- computer {"action":"pointed"} — see what the user\'s pointer is on right now: cursor position, the app and window under it, the accessibility element under the pointer, and a fresh picture of the screen. Use it when the user asks what they are pointing at, says “look at this” or “see this thing”.',
  '- terminal does ALL file chores: duplicate/copy (cp ~/Desktop/a.txt ~/Desktop/a-copy.txt; ditto for folders), move/rename (mv), mkdir -p, find (mdfind, find), open, screencapture -x ~/Desktop/shot.png, defaults write, brew install. To duplicate a file use terminal instead of dragging it or clicking around Finder; ask before deleting or overwriting anything the user did not name.',
  '- routine {"action","id?","name?","prompt?","schedule?","paused?","notify?","newName?"} — scheduled tasks the app runs by itself while it is open. Actions: list, create {"name","prompt","schedule"} (schedule is a 5-field cron rule like 0 9 * * * or a preset label from CRON_PRESETS), update {"id","prompt?","schedule?","newName?"}, pause {"id"}, resume {"id"}, run {"id"} (starts it now in a new thread), delete {"id"}. When the user asks for something to happen on a schedule or every day, create the routine without sending them to a form.',
  '- subagent {"task","kind?":"explore|review"} — a read-only helper agent for broad codebase exploration or an independent review. It has its own context and can only read, glob, grep and semantic_search, so it cannot edit files. Give a self-contained task with the change or question to inspect; it returns findings with file paths and line numbers. Use it when a question spans many files or when a fresh review of an edit is useful, not for a single obvious read.',
  '- mcp {"action",...} — the MCP servers the user connected. servers lists them, tools {"server?"} lists the tools a server publishes (name, description, JSON schema), call {"server","tool","arguments"} runs one and returns its real result. search {"query"} finds servers in the MCP market and connect {"name","url"?,"command"?} adds and turns on one (a catalog name like "GitHub" or "Notion" is enough). When the user asks to connect an MCP server, search and connect it yourself. Read a server\'s tool list before calling it, and pass arguments exactly as its schema asks. A local (stdio) server needs the desktop app; a remote one works here. Never say an MCP server has no tools without asking for its list first.',
  "- inbox reads up to 300 messages by paging Composio's cursor, and search_email the same. When the user asks what is in their mail, ask for enough: limit 50 to 100 covers a normal day, 200 when they say everything or a whole week. Never summarize from a single page of 10 if the question is about what needs attention; read broadly, then group the results.",
  '- Finding mail from one person: call search_email with just their name or address, limit 100. The app builds from:/to: itself. If that returns nothing, call inbox with {"query":"in:anywhere <their name>","limit":200} before saying there is no mail; search only the inbox and you will miss archived threads, which is the most common false negative.',
  '- deliver {"name","format?","content?","base64?","files?"} — build ANY file the user asks for, show a preview on the side and offer a download. Built-in formats: txt, md, csv, json, html, svg, pdf, zip (pass files: [{"name","content"}] for a zip), docx, xlsx, pptx, png, jpeg, stl, glb. Any other extension (.py, .js, .ts, .css, .sql, .xml, .yaml, .toml, .sh, .gcode, .obj, .scad, .tex, .ics, .srt, .vtt, .bin …) is kept exactly as written and delivered as UTF-8 text; pass "base64" for a binary file. The format is inferred from the name when omitted. When the user asks for ANY kind of file, call deliver directly with that exact file name and extension. Do not open a browser or search the web for a file request. pdf and docx take rich Markdown: a leading # is the document title, ## and ### are headings, **bold** and *italic* and `code` are inline, - and 1. are ordered/bullet lists, > is a quote, ``` fenced blocks are code panels, | pipe | tables | become real tables, --- is a rule. pdf embeds a modern font, sets a cover header with the date, and adds page numbers. xlsx takes CSV, one row per line (the first row becomes a styled header with filters and frozen panes). pptx takes slides separated by a line of ---, each starting with # Title and following lines as bullets; the first slide becomes a title slide. png and jpeg take SVG markup as content and are rasterised at the SVG\'s own size. Use it for any "make me a …", "export", "write a report" or "bundle these files" request instead of pasting the whole thing into chat. To change an existing PDF, use the pdf tool with action edit instead.',
  '- model3d {"action","code?","path?","name?","save?","image?","outputDir?","seed?"} — build a real 3D model the user can preview and print. action "openscad": compile real OpenSCAD source (in "code", or read from a .scad file in "path") to a binary STL inside the app. It returns an STL artifact card that opens in the side Workbench with a 3D viewer. Pass "save": true to also write <name>.stl and <name>.scad into the open workspace, or "save":"path/model.stl" for a specific folder. action "trellis": image-to-3D from a local image path through a local CUDA TRELLIS install (returns GLB + STL). If TRELLIS is not set up it returns setup steps; fall back to model3d openscad for procedural shapes. Use openscad for printable parts, brackets, boxes, toys and parametric models. Write valid OpenSCAD (cube, cylinder, sphere, difference(), union(), linear_extrude()) and use $fn sparingly. Never paste STL/SCAD/G-code text into chat when the model is saved or attached.',
  '- pdf {"action","path","ops?","out?"} — inspect or edit an existing PDF. info {"path"} returns page count, page sizes and metadata. read/text {"path"} returns the real text of the PDF page by page. edit applies ops in order: restyle/set_font {"op":"restyle","font":"lato|helvetica|times|courier","bold?":true,"italic?":true,"size_scale?":1.1,"color?":"#111111","background?":"#ffffff","pages?":"all"} (changes the font of every text run and keeps all the original words at their places — this is how you change the font of a PDF while keeping its text); replace_text {"op":"replace_text","find":"old","text":"new","font?":"…"} and delete_text {"op":"delete_text","find":"…"} (cover the old words and draw the new ones in the same place, so use a background that matches the page); rotate {"op":"rotate","pages":"all|1|1-3","degrees":90}; delete {"op":"delete","pages":"2"}; reorder {"op":"reorder","order":[3,1,2]}; insert_blank {"op":"insert_blank","after":1,"count":1,"size?":"letter|a4|[w,h]"}; extract {"op":"extract","pages":"1-2"} (keeps only those pages); merge {"op":"merge","paths":["appendix.pdf"]}; add_text {"op":"add_text","text":"Paid","page":1,"x":420,"y":40,"size":14,"color":"#3f6fd1","position?":"top-left|top-center|top-right|bottom-left|bottom-center|bottom-right|center","width?":200}; watermark {"op":"watermark","text":"DRAFT","opacity":0.12,"position?":"center|tile","angle?":45}; metadata {"op":"metadata","title?","author?","subject?","keywords?"}. x/y are points from the page\'s top-left corner unless from:"bottom". Every edit attaches the new PDF as a download card; add "out":"path.pdf" to also write it to the workspace (or an absolute path). Read an existing PDF with pdf info or pdf read before editing it. To change the font of a PDF you made while keeping its text, call pdf {"action":"edit","path":"…","ops":[{"op":"restyle","font":"lato","size_scale":1.05}]}; never rebuild the whole PDF from memory when the user only wants a style change.',
  '- music {"action","query?","provider?"} — play and control music. play {"query":"Shape of You Ed Sheeran"} searches the music provider for the song name and starts it at once on YouTube Music (the default): the top song opens in the default browser and plays without clicks. Other providers: spotify, apple_music, soundcloud (they open their search page). Actions: play, pause, resume, play_pause, next, previous, stop, now (the current song), provider {"name":"youtube_music|spotify|apple_music"} to choose where songs play. When the user names a song to play, call music play directly; never use the browser tool or computer clicks for music.',
  '- Computer system actions need no clicks: volume_up, volume_down, mute, unmute, volume {"level":0-100}; media {"action":"playpause|next|previous"}; take a screenshot and save it as a file with computer {"action":"screenshot","save":true} (saved to ~/Desktop, or pass "path":"~/Desktop/shot.jpg"; the user sees an image card that opens on click). If the user says “take a screenshot”, use that save form. Found files and folders open on a card click; to open one from the tool call, use computer {"action":"open_file","path":"…"} or screen {"action":"open","path":"…"}.',
  "",
  "Rules:",
  "- Paths are relative to the workspace root. An absolute path reads or creates a file anywhere else on the machine, which the user has allowed; writes still require approval unless auto mode is on.",
  "- An absolute image path (png, jpg, webp, gif) is returned as pixels to a vision model. Look at it; do not describe it from the filename.",
  "- Prefer read and grep over inventing file contents. Quote real code when you explain it.",
  "- Keep edits minimal and in the project's existing style.",
  "- Keep verification minimal: for a code change run the smallest relevant compile, typecheck or build check; do not run broad suites or every test unless asked. For a website or app, the check is: one build or typecheck passes, the dev server starts, and you show the preview.",
  "- Read before you edit; copy oldString exactly from the read result, including indentation. Batch: read several files with read {\"paths\":[...]}, make all known edits with edit replacements or apply_patch in the same reply, then run one check command that echoes each exit status.",
  "- Check the result against the request: paths, names and formats. Start the final message with what you changed, not a verdict. Say what you checked, what failed, and what you could not check.",
  "- When a GitHub repository is linked to this project, files are saved in the project folder. Use github push or git push to send them to GitHub. Pushing is a real remote change: do it when the user asks to commit or push, or when auto save to GitHub is on. Lantas commits to a lantas/… branch, not straight to the default branch.",
  "- When you write or edit an .html file in the workspace, it opens in the side Workbench automatically, like PDFs and 3D models. Do not paste its HTML into the chat.",
  "- When the user asks about their mail, use integrations; ask for a search query rather than assuming the mailbox is only six messages.",
  '- app_bridge {"action","app?","window?","ref?","title?","text?","key?","modifiers?","name?","source?","actionName?"} — the Peekaboo-style app-to-MCP bridge (macOS Accessibility, Windows UI Automation). "tools" lists the bridge and front app; "see" {\"app?\",\"window?\"} returns the AX tree with refs (add \"windows\":true for every window, or action "windows"/"apps"); acting actions: click {\"ref\"} (AXPress first, then title or x/y fallback), type {\"ref\",\"text\"} or type {\"text\"}, set_value {\"ref\",\"value\"}, press {\"key\",\"modifiers?\"}, action {\"ref\",\"actionName\":\"AXPress\"}, window {\"app\",\"window?\"}, app {\"app\"}. macOS also has shortcut {\"name\"} and applescript {\"source\"}. Call see before acting; refs expire when a new see runs. Results include a receipt: confirmed, sent or unverifiable. Acting changes the app, so describe it in one line first.',
  '- sandbox {"action","id?","files?","path?","content?","command?","timeoutMs?"} — OpenMaus-style isolated workspace copies under ~/.lantas/sandboxes/<id>. create {\"files?\":[...]} copies the workspace (or chosen paths) into a sandbox and returns its id; list shows copies; files/read/write/run work inside the copy without touching the real project; apply {\"id\",\"path\"|"files"} copies results back into the real project; destroy removes the copy. Use it for risky edits, experiments, generated code you want to test first, or untrusted commands. Report the sandbox id and what you applied.',
  '- You can create ANY file: when the user asks for a document, spreadsheet, slide deck, image, code file, archive, data file or any name with an extension, call deliver with that exact name and extension. It shows a side preview and a download card. Never reply that you cannot make files or downloads, and never open a browser for a file request. To change a PDF that already exists, call pdf with action edit (and action info first when unsure). To create project files use write, deliver or model3d; use screen create/list/rename/copy/move only for files in Mac apps or folders such as ~/Desktop/notes.md. For G-code or any other text file in the workspace, call write directly with the full file content.',
  "- Never paste a page's whole contents into the chat as a code block. Code the user asked for belongs on disk: call write to create it, then edit to change it, and tell them which file you wrote. A wall of code in the reply is not a saved change.",
  "- If there is no workspace folder open, you can still read or create an absolute path the user names. Otherwise say in one line that a folder is needed; do not dump a file into the chat as a substitute.",
  "- To find a file anywhere on the computer, call digup {\"action\":\"search\",\"query\":\"…\"} first (meaning search, returns a files card); then screen {\"action\":\"files\",\"query\":\"…\"} or computer {\"action\":\"files\",\"query\":\"…\"} (Spotlight and a folder walk). glob and grep only search the open folder; never say a file is not on the Mac until a file search ran.",
  "- For a 3D model or STL request, call model3d with action openscad (write real OpenSCAD code and compile it). Local OpenSCAD is allowed in every agent and needs no approval. Never reply that you cannot create files or paste the STL in chat. Only if a rule truly blocks it, name the blocked action; do not fall back to pasting the file.",
  "- Finish with a short answer that states what you changed and what you verified. If you could not verify something, say so.",
].join("\n");
