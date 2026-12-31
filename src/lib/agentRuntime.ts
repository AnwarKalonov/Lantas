import { recordAudit } from "./audit";
import {
  cleanRoomEnabled,
  noteWorkflowStep,
  recordAction,
  restorePiiText,
  scrubImagesForCloud,
  scrubPii,
  type PiiMapEntry,
} from "./safety";
import { decide, type PermissionEffect, type PermissionRule } from "./permissions";
import {
  canSeeImages,
  streamChat,
  type ChatImage,
  type ChatTurn,
  type StreamUsage,
} from "./providers";
import {
  TOOL_NAMES,
  runTool,
  toolLabel,
  toolResource,
  toolResources,
  type ToolCall,
  type ToolContext,
  type ToolOutcome,
} from "./tools";
import type { ProviderConfig, ProviderId } from "./types";
import { uid } from "./util";

/**
 * The agent loop.
 *
 * Tools run through a typed registry and a permission check before every call.
 * Calls travel in a small text protocol instead of a native `tool_calls` field,
 * because Ollama, LM Studio and most OpenAI-compatible gateways do not
 * implement the same schema. The loop, permissions and results stay the same;
 * only the wire format differs.
 */

const OPEN = "<tool_call>";
const CLOSE = "</tool_call>";
/** A browser call written without tags: `browsertype {`, `browsesteps {`. */
const CALL = /(?<![A-Za-z0-9_.])brows(?:er|e)?[a-z0-9_.]{0,20}[ \t]*\{/i;
/** A bare ask_user payload, which is a tool call even without its wrapper. */
const ASK = /\{\s*"question"\s*:/;
/** The same name at the end of the text, still waiting for its `{`. */
const PARTIAL = /(?<![A-Za-z0-9_.])brows(?:er|e)?[a-z0-9_.]{0,20}[ \t]*$/i;

export interface ToolLoopOptions {
  provider: ProviderId;
  config: ProviderConfig;
  model: string;
  system: string;
  messages: ChatTurn[];
  ctx: ToolContext;
  rules: PermissionRule[];
  signal: AbortSignal;
  approve: (call: ToolCall, resource: string, effect: PermissionEffect) => Promise<boolean>;
  onText: (delta: string) => void;
  /** Separate thinking stream; never mixed into the visible answer. */
  onReasoning?: (delta: string) => void;
  onToolStart: (id: string, call: ToolCall, label: string) => void;
  onToolDone: (
    id: string,
    outcome: ToolOutcome,
    state: "done" | "error",
  ) => void;
  onNote?: (text: string) => void;
  onUsage?: (usage: StreamUsage) => void;
  /** Ask whether to add more rounds when the tool budget runs out. */
  onLimit?: () => Promise<boolean>;
  maxSteps?: number;
  /** When set, only these tools may run. Used by the browser-only side panel. */
  only?: string[];
  /** Model for read-only subagents; falls back to the turn's own model. */
  subagent?: { provider: ProviderId; config: ProviderConfig; model: string };
}

export interface ToolLoopResult {
  steps: number;
  toolCalls: number;
  stopped: "answer" | "limit" | "aborted";
}

/* ------------------------------------------------------------ call parsing */

export function parseToolCalls(
  raw: string,
  options: { defaultTool?: string } = {},
): { calls: ToolCall[]; text: string; repaired: boolean } {
  const calls: ToolCall[] = [];
  // True when a call's JSON was cut off and closed by force. The call still
  // runs for small edits, but the loop refuses to run mutating calls that may
  // hold half a file.
  let repaired = false;

  /**
   * Reads the first JSON value at or after `from` and reports where it ended.
   * Scanning the braces ourselves is what makes an unclosed block work: models
   * routinely stop after the final `}` and never write `</tool_call>`.
   */
  const readJson = (
    source: string,
    from: number,
  ): { value: unknown; end: number; repaired: boolean } | null => {
    let start = -1;
    for (let index = from; index < source.length; index += 1) {
      const ch = source[index];
      if (ch === "{" || ch === "[") {
        start = index;
        break;
      }
    }
    if (start < 0) return null;

    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    for (let index = start; index < source.length; index += 1) {
      const ch = source[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") stack.push("}");
      else if (ch === "[") stack.push("]");
      else if (ch === "}" || ch === "]") {
        if (!stack.length) break;
        stack.pop();
        if (!stack.length) {
          const value = safeParse(source.slice(start, index + 1));
          return value === undefined ? null : { value, end: index + 1, repaired: false };
        }
      }
    }

    // Cut off mid-value, usually by the token limit: close what was opened and
    // keep the call instead of throwing the whole step away.
    if (stack.length) {
      const value = safeParse(source.slice(start) + stack.reverse().join(""));
      if (value !== undefined) return { value, end: source.length, repaired: true };
    }
    return null;
  };

  const blocks: Array<[number, number]> = [];
  const opener = /<(tool_call|tool|function_call)\b[^>]*>/gi;
  let tag: RegExpExecArray | null;

  const accept = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return;
    const record = entry as Record<string, unknown>;
    const fn = record.function as Record<string, unknown> | undefined;
    let name = String(record.name ?? record.tool ?? fn?.name ?? "");
    let args =
      record.arguments ?? record.args ?? record.parameters ?? fn?.arguments ?? {};
    if (typeof args === "string") args = safeJson(args);

    // A model that writes `browsertype {…}` or `browser.type {…}` means the
    // browser tool with the action glued to its name. The old parser dropped
    // that call, so "type 2x+4 into the box" typed nothing and the turn ended.
    const glued = name ? asBrowserCall(name) : null;
    if (glued) {
      name = "browser";
      args = { ...(args as Record<string, unknown>), action: glued };
    }
    // The same glued shape for the screen tool and the other tool names.
    if (name && !glued) {
      const scr = asScreenCall(name);
      if (scr) {
        name = "screen";
        args = { ...(args as Record<string, unknown>), action: scr };
      } else {
        const canonical = canonicalToolName(name);
        if (canonical) name = canonical;
      }
    }

    // A bare action object such as {"action":"see","app":"TextEdit"} or
    // {"action":"list","path":"~/lantas"} is a tool call: pick the only
    // tool that owns that action. Models drop the wrapper often, and the old
    // parser printed the JSON as the answer instead of running anything.
    if (!name && (record.action || record.type)) {
      const bare = toolForBareAction(record);
      if (bare) {
        name = bare;
        args = record;
      }
    }
    // Some models put a target in "name" but mean an action object:
    // {"name":"TextEdit","action":"open"}.
    if (name && record.action && !canonicalToolName(name)) {
      const bare = toolForBareAction(record);
      if (bare) {
        name = bare;
        args = record;
      }
    }

    // A browser call with no action still names itself by its arguments.
    if (name.toLowerCase() === "browser" && !String((args as Record<string, unknown>).action ?? "")) {
      const keys = Object.keys(args as Record<string, unknown>);
      if (keys.includes("steps")) (args as Record<string, unknown>).action = "steps";
      else if (keys.includes("task")) (args as Record<string, unknown>).action = "task";
      else if (keys.some((key) => key === "text" || key === "value")) {
        (args as Record<string, unknown>).action = "type";
      }
    }
    // Small models often drop the wrapper and send only the action object.
    // In a browser-only panel that shape is unambiguous.
    if (!name && options.defaultTool && (record.action || record.type)) {
      name = options.defaultTool;
      args = record;
    }
    // A bare action object is unambiguous in a full agent too: no other tool
    // takes an `action` key, so it can only mean the browser.
    if (!name && BROWSER_ACTIONS.has(String(record.action ?? ""))) {
      name = "browser";
      args = record;
    }
    // A model sometimes writes the ask_user arguments as the whole reply:
    // {"question":"…","fields":[…]}. That is a question card, not prose, and
    // showing it as JSON leaves the user with nothing to answer. Recognise the
    // shape and run the real tool. The record itself is the argument object
    // here, not a `name` + `arguments` wrapper.
    if (
      !name &&
      typeof record.question === "string" &&
      ("fields" in record || "options" in record || "kind" in record)
    ) {
      name = "ask_user";
      args = record;
    }
    if (!name) return;
    // Only a real tool name is a call. Plain JSON in an answer that happens
    // to have a "name" field must not start a tool step.
    if (!(TOOL_NAMES as readonly string[]).includes(name)) return;
    calls.push({ name, args: args as Record<string, unknown> });
  };

  while ((tag = opener.exec(raw))) {
    const read = readJson(raw, tag.index + tag[0].length);
    if (!read) continue;
    const entries = Array.isArray(read.value) ? read.value : [read.value];
    const before = calls.length;
    for (const entry of entries) accept(entry);
    if (calls.length === before) continue;
    if (read.repaired) repaired = true;

    // Take the closing tag only when it sits right after the JSON; prose that
    // follows the call belongs to the visible answer.
    let end = read.end;
    const rest = raw.slice(end);
    const closing = new RegExp(`</${tag[1]}>`, "i").exec(rest);
    if (closing && closing.index < 200) end += closing.index + closing[0].length;
    blocks.push([tag.index, end]);
    opener.lastIndex = end;
  }

  // Some providers strip the tags or the model forgets them. A bare object is
  // still a call when it names its tool, or when this panel has only one.
  if (!calls.length) {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
    const source = fenced && fenced.includes("{") ? fenced : raw;
    const read = readJson(source, 0);
    if (read) {
      const entries = Array.isArray(read.value) ? read.value : [read.value];
      const before = calls.length;
      for (const entry of entries) accept(entry);
      if (calls.length > before) {
        if (read.repaired) repaired = true;
        const at = raw.indexOf(source);
        // Remove only the JSON that was read. Blocking the whole reply hid a
        // second bare call that followed it on the next line.
        const length = fenced && fenced.includes("{") ? source.length : read.end;
        if (at >= 0) blocks.push([at, at + length]);
      }
    }
  }

  // A model can also put the tool name straight against its JSON with no tags
  // at all: `browsertype {"text":"2x+4"}`. That reads as prose to every rule
  // above, which is what made a browser command vanish.
  //
  // This runs even when tagged calls were found, and it does not require a
  // line break before the name: models write two calls back to back on one
  // line (`browsernavigate {…}browsesteps {…}`), and the old line-anchored scan
  // saw only the first one, so the batch never ran.
  {
    const glued = /(brows[a-z0-9_.]{0,26})[ \t]*(\{)/gi;
    let hit: RegExpExecArray | null;
    while ((hit = glued.exec(raw))) {
      const nameStart = hit.index;
      // Not the tail of a longer word or identifier.
      const before = raw[nameStart - 1] ?? "";
      if (before && /[A-Za-z0-9_.]/.test(before)) continue;
      const taken = blocks.some(([start, end]) => nameStart >= start && nameStart < end);
      if (taken) continue;
      const action = asBrowserCall(hit[1]);
      if (!action) continue;
      const braceAt = hit.index + hit[0].length - 1;
      const read = readJson(raw, braceAt);
      if (!read || !read.value || typeof read.value !== "object" || Array.isArray(read.value)) {
        continue;
      }
      if (read.repaired) repaired = true;
      calls.push({
        name: "browser",
        args: { ...(read.value as Record<string, unknown>), action },
      });
      blocks.push([nameStart, read.end]);
      // Continue after this JSON so a second call on the same line is found.
      glued.lastIndex = Math.max(hit.index + hit[0].length, read.end);
    }
  }

  // The same glued shape for the screen tool: `screenclick {"ref":"r3"}` or
  // `screensnapshot {}`. Small models build these names constantly, and an
  // unrecognised call is silently no call at all.
  {
    const gluedScreen = /(scre[a-z0-9_.]{0,26})[ \t]*(\{)/gi;
    let hit: RegExpExecArray | null;
    while ((hit = gluedScreen.exec(raw))) {
      const nameStart = hit.index;
      const before = raw[nameStart - 1] ?? "";
      if (before && /[A-Za-z0-9_.]/.test(before)) continue;
      const taken = blocks.some(([start, end]) => nameStart >= start && nameStart < end);
      if (taken) continue;
      const action = asScreenCall(hit[1]);
      if (!action) continue;
      const braceAt = hit.index + hit[0].length - 1;
      const read = readJson(raw, braceAt);
      if (!read || !read.value || typeof read.value !== "object" || Array.isArray(read.value)) {
        continue;
      }
      if (read.repaired) repaired = true;
      calls.push({
        name: "screen",
        args: { ...(read.value as Record<string, unknown>), action },
      });
      blocks.push([nameStart, read.end]);
      gluedScreen.lastIndex = Math.max(hit.index + hit[0].length, read.end);
    }
  }

  // The same glued shape for every other tool: `app_bridge {"action":"see"}`,
  // `sandbox {"action":"create"}`, `pdf {"action":"edit",...}`. Models put
  // the tool name right before the arguments with no tags, and the old parser
  // only knew the browser and screen spellings, so the JSON became the reply.
  {
    const gluedTool =
      /\b(app[ _-]?bridge|computer|sandbox|pdf|deliver|model3d|terminal|digup|integrations|github|mcp|subagent|ask_user|todo|apply_patch|write|edit|read|list|glob|grep|skill|settings|cli|preview)[ \t]*(\{)/gi;
    let hit: RegExpExecArray | null;
    while ((hit = gluedTool.exec(raw))) {
      const nameStart = hit.index;
      const taken = blocks.some(([start, end]) => nameStart >= start && nameStart < end);
      if (taken) continue;
      const canonical = canonicalToolName(hit[1] ?? "");
      if (!canonical) continue;
      const braceAt = nameStart + hit[0].length - 1;
      const read = readJson(raw, braceAt);
      if (!read || !read.value || typeof read.value !== "object" || Array.isArray(read.value)) {
        continue;
      }
      if (read.repaired) repaired = true;
      calls.push({ name: canonical, args: read.value as Record<string, unknown> });
      blocks.push([nameStart, read.end]);
      gluedTool.lastIndex = Math.max(nameStart + hit[0].length, read.end);
    }
  }

  // Bare action objects without tags or a tool name, one after another:
  // {"action":"open","app":"TextEdit"} then {"action":"see","app":"TextEdit"}.
  // Pick the tool that owns each action and run it instead of printing JSON.
  {
    const bareObject = /\{[^{}]*"action"\s*:/gi;
    let hit: RegExpExecArray | null;
    while ((hit = bareObject.exec(raw))) {
      const start = hit.index;
      const taken = blocks.some(([from, to]) => start >= from && start < to);
      if (taken) continue;
      const read = readJson(raw, start);
      if (!read || !read.value || typeof read.value !== "object" || Array.isArray(read.value)) {
        continue;
      }
      const before = calls.length;
      accept(read.value);
      if (calls.length > before) {
        if (read.repaired) repaired = true;
        blocks.push([start, read.end]);
        bareObject.lastIndex = read.end;
      } else {
        bareObject.lastIndex = start + 1;
      }
    }
  }

  // Remove every accepted block, tag and all, so raw JSON never reaches the
  // transcript even when the model wrote prose around it.
  let text = raw;
  if (blocks.length) {
    const parts: string[] = [];
    let cursor = 0;
    for (const [start, end] of blocks.sort((a, b) => a[0] - b[0])) {
      if (start > cursor) parts.push(raw.slice(cursor, start));
      cursor = Math.max(cursor, end);
    }
    if (cursor < raw.length) parts.push(raw.slice(cursor));
    text = parts.join("");
  }

  return {
    calls,
    text: text.replace(/<\/\s*(tool_call|tool|function_call)\s*>/gi, "").trim(),
    repaired,
  };
}

/**
 * `browsertype`, `browser_type`, `browser.type`, `browserclick`: the action
 * suffix of a tool name a model glued together. Returns the action, or null
 * when the name is not the browser tool.
 */
function asBrowserCall(name: string): string | null {
  const squash = name.toLowerCase().replace(/[^a-z]/g, "");
  // Models shorten the tool as well as glue the action on: `browsesteps` is
  // "browse" + "steps", `browsernavigate` is "browser" + "navigate".
  const head = /^brows(?:er|e)?(.*)$/.exec(squash);
  if (!head) return null;
  const tail = head[1];
  if (!tail) return null;
  if (BROWSER_ACTIONS.has(tail)) return tail;
  // Models build the name out of parts: `browsertypesteps`, `browserclickat`,
  // `browser_steps`. An exact match above was the only thing recognised, so a
  // batch written that way was not a call at all and the task did nothing.
  if (tail.includes("steps")) return "steps";
  let best = "";
  for (const action of BROWSER_ACTIONS) {
    const flat = action.replace(/[^a-z]/g, "");
    if (flat.length > best.length && tail.includes(flat)) best = action;
  }
  return best || null;
}

/**
 * `screenclick`, `screen_snapshot`, `screentype`: the action glued to the
 * screen tool. `screenshot` belongs to the browser tool and is refused here.
 */
function asScreenCall(name: string): string | null {
  const squash = name.toLowerCase().replace(/[^a-z]/g, "");
  if (squash.startsWith("screenshot")) return null;
  const head = /^scre(?:en)?(.*)$/.exec(squash);
  if (!head) return null;
  const tail = head[1];
  if (!tail) return null;
  if (SCREEN_ACTIONS.has(tail)) return tail;
  let best = "";
  for (const action of SCREEN_ACTIONS) {
    const flat = action.replace(/[^a-z]/g, "");
    if (flat.length > best.length && tail.includes(flat)) best = action;
  }
  return best || null;
}

/** The actions the screen tool understands. */
const SCREEN_ACTIONS = new Set([
  "info",
  "open",
  "open_file",
  "open_path",
  "open_app",
  "launch_app",
  "launch",
  "lasso",
  "draw_lasso",
  "circle_area",
  "draw_around",
  "see",
  "look",
  "view",
  "peek",
  "open_folder",
  "open_dir",
  "open_directory",
  "open_in_finder",
  "find_folder",
  "search_folders",
  "find",
  "search",
  "apps",
  "list_apps",
  "installed_apps",
  "reveal",
  "create",
  "rename",
  "list",
  "desktop",
  "windows",
  "focus",
  "wait",
  "snapshot",
  "zoom",
  "mkdir",
  "copy",
  "move",
  "duplicate",
  "read",
  "delete",
  "trash",
  "shell",
  "clipboard",
  "files",
  "find_files",
  "search_files",
  "highlight",
  "show",
  "point",
  "click",
  "double_click",
  "right_click",
  "type",
  "fill",
  "key",
  "scroll",
  "drag",
  "annotate",
  "circle",
  "box",
  "arrow",
  "note",
  "clear_marks",
  "sky",
]);

/** The actions the browser tool understands, used to recognise a bare call. */
const BROWSER_ACTIONS = new Set([
  "navigate",
  "open",
  "visit",
  "snapshot",
  "status",
  "extract",
  "read",
  "read_page",
  "find",
  "wait",
  "click",
  "click_at",
  "hover",
  "type",
  "fill",
  "select",
  "check",
  "press",
  "enter",
  "scroll",
  "tabs",
  "switch_tab",
  "new_tab",
  "close_tab",
  "back",
  "forward",
  "reload",
  "evaluate",
  "eval",
  "execute",
  "js",
  "screenshot",
  "open_in_chrome",
  "steps",
  "run",
  "task",
]);

/** Actions of the app bridge (macOS Accessibility / Windows UI Automation). */
const APP_BRIDGE_ACTIONS = new Set([
  "tools",
  "ax_tree",
  "refresh",
  "see",
  "look",
  "snapshot",
  "windows",
  "apps",
  "click",
  "ax_click",
  "ax_press",
  "type",
  "fill",
  "set_value",
  "set_text",
  "press",
  "key",
  "hotkey",
  "action",
  "ax_action",
  "window",
  "app",
  "focus",
  "activate",
  "shortcut",
  "applescript",
  "run_applescript",
  "script",
]);

/**
 * The tool that owns a bare action object, for example
 * `{"action":"see","app":"TextEdit"}` -> app_bridge. Returns null when no
 * tool has that action, so ordinary JSON in an answer is never mistaken for a
 * call.
 */
function toolForBareAction(record: Record<string, unknown>): string | null {
  const action = String(record.action ?? record.type ?? "").trim().toLowerCase();
  if (!action) return null;
  const has = (key: string) =>
    record[key] !== undefined && record[key] !== null && record[key] !== "";

  // Opening an app, a file or a folder is the screen tool, not the browser.
  if (
    ["open", "open_file", "open_path", "open_app", "launch_app", "launch"].includes(action) &&
    !has("url") &&
    (has("app") || has("application") || has("path") || has("file") || has("folder") || has("dir") || has("name"))
  ) {
    return "screen";
  }
  if (["focus", "activate", "switch_app"].includes(action)) return "screen";
  // An action that names an app or a window belongs to the app bridge, even
  // when the browser has an action with the same name (click, type, press).
  const appHint =
    has("app") || has("application") || has("window") || has("title") || has("actionName");
  if (appHint && (APP_BRIDGE_ACTIONS.has(action) || BROWSER_ACTIONS.has(action))) {
    return "app_bridge";
  }
  // A pointer action with screen coordinates is the screen tool.
  if (
    ["click", "drag", "scroll", "move"].includes(action) &&
    (has("x") || has("y") || has("cell") || has("startX"))
  ) {
    return "screen";
  }
  // An accessibility ref such as r3 or B12 is an app control, not a page ref.
  if (
    ["click", "type", "fill", "press", "set_value", "set_text"].includes(action) &&
    typeof record.ref === "string" &&
    /[a-z]/i.test(record.ref) &&
    !has("selector") &&
    !has("url") &&
    !has("target")
  ) {
    return "app_bridge";
  }
  // A shell or sandbox run carries a command; a browser run carries a page
  // step. Handle the command forms before the browser fallback.
  if (action === "run" || action === "exec") {
    if (has("id")) return "sandbox";
    if (has("command")) return "terminal";
  }
  // Reading a file by path is the file tool; a browser read uses a target.
  if (action === "read" && (has("path") || has("file")) && !has("url")) return "read";
  // File-writing verbs with the real tool's argument names.
  if (action === "write" && has("path") && (has("content") || has("text"))) return "write";
  if (
    action === "edit" &&
    has("path") &&
    (has("oldString") || has("old_string") || Array.isArray(record.replacements) || Array.isArray(record.edits))
  ) {
    return "edit";
  }
  if (BROWSER_ACTIONS.has(action)) return "browser";
  // Verbs only the app bridge has, or controls that carry a window or app.
  if (
    [
      "tools",
      "ax_tree",
      "refresh",
      "see",
      "shortcut",
      "applescript",
      "run_applescript",
      "script",
      "ax_action",
      "set_value",
      "set_text",
      "hotkey",
    ].includes(action)
  ) {
    return "app_bridge";
  }
  if (APP_BRIDGE_ACTIONS.has(action)) {
    if (has("ref") || has("app") || has("window") || has("title") || has("actionName")) {
      if (!has("x") && !has("y")) return "app_bridge";
    }
    if (SCREEN_ACTIONS.has(action)) return "screen";
    return "app_bridge";
  }
  if (
    ["openscad", "scad", "compile", "trellis", "image", "image_to_3d", "image-to-3d"].includes(action)
  ) {
    return "model3d";
  }
  if (action === "destroy" || action === "apply") return "sandbox";
  if (
    ["edit", "rotate", "watermark", "extract", "merge", "reorder", "insert_blank"].includes(action) &&
    (Array.isArray(record.ops) || (typeof record.path === "string" && /\.pdf$/i.test(record.path)))
  ) {
    return "pdf";
  }
  if (action === "info" && typeof record.path === "string" && /\.pdf$/i.test(record.path)) {
    return "pdf";
  }
  // Sandbox actions all carry the sandbox id; screen file work carries a path.
  if (["files", "write", "read", "list", "create"].includes(action)) {
    if (has("id")) return "sandbox";
    if (action === "create" && (has("files") || has("name")) && !has("path") && !has("text") && !has("content")) {
      return "sandbox";
    }
  }
  if (action === "call" && has("server")) return has("tool") ? "integrations" : "mcp";
  if (["inbox", "search_email", "search_emails", "connect", "disconnect"].includes(action)) {
    return "integrations";
  }
  if (SCREEN_ACTIONS.has(action)) return "screen";
  return null;
}

/** A real tool name, including the common aliases models use. */
function canonicalToolName(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const squash = text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string> = {
    appbridge: "app_bridge",
    applypatch: "apply_patch",
    askuser: "ask_user",
    semanticsearch: "semantic_search",
    openscad: "model3d",
  };
  if (aliases[squash]) return aliases[squash]!;
  const all = [...TOOL_NAMES, "sandbox", "todo", "screen", "browser", "app_bridge"];
  for (const known of all) {
    if (squash === known.toLowerCase().replace(/[^a-z0-9]/g, "")) return known;
  }
  return null;
}

/** Any tool name followed by its JSON arguments, for glued calls in a stream. */
const GLUED_TOOL_HOLD =
  /\b(?:brows(?:er|e)?[a-z0-9_.]{0,20}|scre(?:en)?[a-z0-9_.]{0,20}|app[ _-]?bridge|computer|sandbox|pdf|deliver|model3d|terminal|digup|integrations|github|mcp|subagent|ask_user|todo|apply_patch|write|edit|read|list|glob|grep|skill|settings|cli|preview)[ \t]*\{/i;
/** A bare action object with no tool name: `{"action":"see",...}`. */
const JSON_ACTION_HOLD = /\{[ \t]*"(?:action|type)"[ \t]*:/;
/** A tool name split at the end of a stream chunk, waiting for its `{`. */
const GLUED_TOOL_PARTIAL =
  /\b(?:brows(?:er|e)?[a-z0-9_.]{0,20}|scre(?:en)?[a-z0-9_.]{0,20}|app[ _-]?bridge|computer|sandbox|pdf|deliver|model3d|terminal|digup|integrations|github|mcp|subagent|ask_user|todo|apply_patch|write|edit|read|list|glob|grep|skill|settings|cli|preview)[ \t]*$/i;

/** JSON with one common model slip repaired: a trailing comma. */
function safeParse(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  try {
    return JSON.parse(trimmed.replace(/,\s*([}\]])/g, "$1"));
  } catch {
    return undefined;
  }
}

function safeJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Streams text to the user while withholding just enough of the tail that a
 * half-written ` <tool_call>` never flashes on screen. Complete blocks are
 * removed from the visible stream and collected for execution.
 */
/**
 * Streams the model's prose into the transcript while hiding tool calls.
 *
 * Tagged blocks were already hidden; a call written without tags was not, so
 * `browsernavigate {…}` and the batch behind it showed up in the reply as JSON
 * even when the first one had run. Anything shaped like a browser call is held
 * back until its JSON closes, then dropped.
 */
export class ToolStream {
  private buffer = "";
  /** Inside a call's JSON. */
  private inside = false;
  /** Wait for the JSON to close, then keep it only when it is not a call. */
  private decide = false;
  /** Glued tool name held back with its JSON, so it is kept too when not a call. */
  private prefix = "";
  private depth = 0;
  private inString = false;
  private escaped = false;
  private seen = 0;

  constructor(private readonly emit: (text: string) => void) {}

  push(chunk: string) {
    this.buffer += chunk;
    this.drain(false);
  }

  end() {
    this.drain(true);
  }

  /** Index of the `}`/`]` that closes the JSON we are inside, or -1. */
  private closeAt(): number {
    for (let index = this.seen; index < this.buffer.length; index += 1) {
      const ch = this.buffer[index];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (ch === "\\") this.escaped = true;
        else if (ch === '"') this.inString = false;
        continue;
      }
      if (ch === '"') {
        this.inString = true;
        continue;
      }
      if (ch === "{" || ch === "[") this.depth += 1;
      else if (ch === "}" || ch === "]") {
        this.depth -= 1;
        if (this.depth === 0) return index;
      }
    }
    this.seen = this.buffer.length;
    return -1;
  }

  private drain(final: boolean) {
    while (this.buffer) {
      if (this.inside) {
        const close = this.closeAt();
        if (close < 0) {
          // Wait for the rest of the JSON. An unterminated call at the end of a
          // reply is still a call, so the final pass drops it either way.
          if (!final) return;
          const held = this.prefix + this.buffer;
          const keepText = this.decide;
          this.buffer = "";
          this.prefix = "";
          this.inside = false;
          this.decide = false;
          if (keepText && parseToolCalls(held).calls.length === 0) this.emit(held);
          return;
        }
        const held = this.prefix + this.buffer.slice(0, close + 1);
        this.buffer = this.buffer.slice(close + 1);
        this.seen = 0;
        this.depth = 0;
        this.inString = false;
        this.escaped = false;
        this.inside = false;
        this.prefix = "";
        const keepText = this.decide;
        this.decide = false;
        // A held candidate that is not a call after all is ordinary text.
        if (keepText && parseToolCalls(held).calls.length === 0) this.emit(held);
        continue;
      }

      type Opener = {
        index: number;
        jsonAt: number;
        decide: boolean;
        prefix?: string;
      };
      const openers: Opener[] = [];
      const call = CALL.exec(this.buffer);
      if (call) {
        openers.push({ index: call.index, jsonAt: call.index + call[0].length - 1, decide: false });
      }
      const ask = ASK.exec(this.buffer);
      if (ask) {
        openers.push({ index: ask.index, jsonAt: ask.index + ask[0].length - 1, decide: false });
      }
      const anyTool = GLUED_TOOL_HOLD.exec(this.buffer);
      if (anyTool) {
        const jsonAt = anyTool.index + anyTool[0].length - 1;
        openers.push({
          index: anyTool.index,
          jsonAt,
          decide: true,
          prefix: this.buffer.slice(anyTool.index, jsonAt),
        });
      }
      const actionJson = JSON_ACTION_HOLD.exec(this.buffer);
      if (actionJson) {
        openers.push({ index: actionJson.index, jsonAt: actionJson.index, decide: true });
      }
      openers.sort((a, b) => a.index - b.index);
      const opener = openers[0];
      const tag = this.buffer.indexOf(OPEN);

      if (opener && (tag < 0 || opener.index < tag)) {
        if (opener.index > 0) this.emit(this.buffer.slice(0, opener.index));
        this.buffer = this.buffer.slice(opener.jsonAt);
        this.inside = true;
        this.decide = opener.decide;
        this.prefix = opener.prefix ?? "";
        this.seen = 0;
        this.depth = 0;
        this.inString = false;
        this.escaped = false;
        continue;
      }

      if (tag >= 0) {
        if (tag > 0) this.emit(this.buffer.slice(0, tag));
        const close = this.buffer.indexOf(CLOSE, tag);
        if (close < 0) {
          this.buffer = this.buffer.slice(tag);
          return;
        }
        this.buffer = this.buffer.slice(close + CLOSE.length);
        continue;
      }

      if (final) {
        this.emit(this.buffer);
        this.buffer = "";
        return;
      }

      // Hold back a suffix that could still turn into a tag, a call name or
      // the start of an action object split across chunks.
      let keep = 0;
      const partial = PARTIAL.exec(this.buffer);
      if (partial) keep = this.buffer.length - partial.index;
      const partialTool = GLUED_TOOL_PARTIAL.exec(this.buffer);
      if (partialTool) keep = Math.max(keep, this.buffer.length - partialTool.index);
      const lastBrace = this.buffer.lastIndexOf("{");
      if (lastBrace >= 0) {
        const tail = this.buffer.slice(lastBrace);
        if (tail.length <= 24 && /^\{\s*(?:"[A-Za-z_]*"?\s*:?\s*)?$/.test(tail)) {
          keep = Math.max(keep, this.buffer.length - lastBrace);
        }
      }
      const max = Math.min(OPEN.length - 1, this.buffer.length);
      for (let size = max; size > 0; size -= 1) {
        if (this.buffer.endsWith(OPEN.slice(0, size))) {
          keep = Math.max(keep, size);
          break;
        }
      }
      const cut = this.buffer.length - keep;
      if (cut > 0) {
        this.emit(this.buffer.slice(0, cut));
        this.buffer = this.buffer.slice(cut);
      }
      return;
    }
  }
}

/* -------------------------------------------------------- file from prose */

/**
 * Local models often write the whole document as their answer and forget the
 * deliver tool call. The loop then ended with plain text and no file. These
 * helpers turn a finished document reply into the deliver call the model
 * should have sent, so the PDF (or other file) is always built.
 */
function cleanDocumentText(text: string): string {
  let content = text.trim();
  const fence = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```\s*$/.exec(content);
  if (fence) content = fence[1].trim();
  return content;
}

function looksLikeRefusal(text: string): boolean {
  const head = text.trim().slice(0, 240);
  return /^(i('m| am)? (sorry|afraid)|sorry,? (but )?i|i (can'?t|cannot|can not|am unable|am not able|won'?t|do not have|couldn'?t|wasn'?t able|was not able)|i couldn't (find|create|make|write|build|produce|generate))/i.test(
    head,
  );
}

/**
 * True only when the user asks for a new file. "Summarize this report" or
 * "open invoice.pdf" is a question about an existing file and must stay a chat
 * answer; "make me a PDF report" or "write report.pdf" wants a deliver call.
 */
export function taskWantsArtifact(task: string): boolean {
  const wants = /\b(?:make|create|write|generate|build|produce|prepare|draft|compose|design|export|give|send|need|want|save|turn|convert)\b/i.test(
    task,
  );
  // Any explicit file name with an extension: "make notes.py", "report.docx".
  const named = /\b[a-z0-9][a-z0-9_-]{0,60}\.[a-z][a-z0-9]{1,7}\b/i.test(task);
  if (wants && named) return true;
  const known =
    /\b(pdf|document|docx|word file|report|essay|letter|resume|cv|slides?|slideshow|slide deck|presentation|pptx|spreadsheet|xlsx|excel|csv|poster|flyer|invoice|contract|proposal|ebook|worksheet|json|xml|yaml|markdown|code file|script|python file|javascript file|html page|web ?page|svg image|archive|zip file|gcode|tex|ics|srt|vtt|plain text file)\b/i;
  if (!known.test(task)) return false;
  const noun =
    "(?:pdf|document|docx|word file|report|essay|letter|resume|cv|slides?|slideshow|slide deck|presentation|pptx|spreadsheet|xlsx|excel|csv|poster|flyer|invoice|contract|proposal|ebook|worksheet|json|xml|yaml|markdown|python file|javascript file|html page|web ?page|svg image|archive|zip file|gcode|tex|ics|srt|vtt|plain text file)";
  const direct = new RegExp(
    `\\b(?:make|create|write|generate|build|produce|prepare|draft|compose|design|export|give|send|need|want)\\b` +
      `(?:\\s+(?!(?:summary|overview|explanation|analysis|review|list|description|answer|translation)\\b)[\\w'-]+){0,4}?` +
      `\\s+${noun}\\b`,
    "i",
  ).test(task);
  if (direct) return true;
  return /\b(?:turn|convert|save|export)\b[\s\S]{0,60}\b(?:into|to|as)\b[\s\S]{0,20}\b(?:pdf|docx|pptx|xlsx|csv|html|md|markdown|png|jpe?g|txt|json|py)\b/i.test(
    task,
  );
}

function deliverFormat(task: string): string {
  const lower = task.toLowerCase();
  const explicit = /\b[a-z0-9][a-z0-9_-]{0,60}\.([a-z][a-z0-9]{1,7})\b/i.exec(task)?.[1]?.toLowerCase();
  if (explicit) return explicit === "jpg" ? "jpeg" : explicit;
  if (/\bpdf\b/.test(lower)) return "pdf";
  if (/\b(docx|word (document|file|doc))\b/.test(lower)) return "docx";
  if (/\b(pptx|powerpoint|presentation|slide deck|slides?|slideshow|deck)\b/.test(lower)) return "pptx";
  if (/\b(xlsx|excel|spreadsheet)\b/.test(lower)) return "xlsx";
  if (/\bcsv\b/.test(lower)) return "csv";
  if (/\b(html|web ?page)\b/.test(lower)) return "html";
  if (/\bsvg\b/.test(lower)) return "svg";
  if (/\b(jpe?g)\b/.test(lower)) return "jpeg";
  if (/\bpng\b/.test(lower)) return "png";
  if (/\b(javascript|js file)\b/.test(lower)) return "js";
  if (/\b(python|py file)\b/.test(lower)) return "py";
  if (/\b(json)\b/.test(lower)) return "json";
  if (/\b(markdown|\.md)\b/.test(lower)) return "md";
  if (/\b(txt|plain text)\b/.test(lower)) return "txt";
  return "pdf";
}

function csvFromMarkdown(content: string): string {
  const rows: string[][] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim().replace(/\*\*|__|`/g, ""));
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    rows.push(cells);
  }
  const escape = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  return rows.map((row) => row.map(escape).join(",")).join("\n");
}

function slidesFromMarkdown(content: string): string {
  if (/^\s*---\s*$/m.test(content)) return content;
  const parts = content
    .split(/\n(?=#{1,3}\s+)/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 1 ? parts.join("\n---\n") : content;
}

function deliverName(task: string, format: string, content: string): string {
  const quoted = /["“']([^"”'\n]{1,80}\.[a-z0-9]{2,5})["”']/i.exec(task);
  if (quoted) return quoted[1];
  const explicit = /\b([a-z0-9][a-z0-9_-]{1,60}\.[a-z][a-z0-9]{1,7})\b/i.exec(task);
  if (explicit) return explicit[1];
  const heading = /^\s{0,3}#{1,3}\s+([^\n#]{1,80})/m.exec(content)?.[1] ?? "";
  const fromTask = task
    .replace(
      /\b(please|can you|could you|would you|make|create|write|generate|build|produce|give me|for me|about|on|of|in|as|to|with|using|a|an|the|me|my|i|need|want|file|document)\b/gi,
      " ",
    )
    .replace(/[^a-z0-9\s-]/gi, " ")
    .trim();
  const slug = (heading || fromTask)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  const ext = format === "jpeg" ? "jpg" : format;
  return `${slug || "lantas-document"}.${ext}`;
}

/** Builds the deliver call a model should have sent for its document reply. */
export function deliverCallFromText(
  task: string,
  rawText: string,
): { call: ToolCall; body: string } | null {
  const cleaned = cleanDocumentText(rawText);
  if (cleaned.length < 20) return null;
  if (looksLikeRefusal(cleaned) && cleaned.length < 800) return null;
  const format = deliverFormat(task);
  let content = cleaned;
  if (format === "csv" || format === "xlsx") content = csvFromMarkdown(cleaned) || cleaned;
  else if (format === "pptx") content = slidesFromMarkdown(cleaned);
  return {
    call: {
      name: "deliver",
      args: { name: deliverName(task, format, cleaned), format, content },
    },
    body: cleaned,
  };
}

/**
 * True when the user asks for a new 3D model. "Open model.stl" is a question
 * about an existing file and stays a chat answer; "make a phone stand STL" or
 * "build me a 3D printable box" wants a model3d call.
 */
export function taskWantsModel3d(task: string): boolean {
  if (
    !/\b(stl|openscad|scad|3d\s*print(?:able|ing)?|3d\s*model|3d\s*design|3d\s*object|3d\s*part|printable\s+model|3d\s+file)\b/i.test(
      task,
    )
  ) {
    return false;
  }
  const asksForExisting =
    /\b(open|view|inspect|show|explain|read|describe|print)\b[\s\S]{0,30}\b(stl|scad|3d\s*model)\b/i.test(task);
  if (asksForExisting && !/\b(make|create|build|design|generate|produce|draw)\b/i.test(task)) {
    return false;
  }
  return /\b(make|create|build|design|generate|produce|draw|print|code|model|write|convert|export)\b/i.test(task);
}

/** An OpenSCAD primitive or transform call, which prose almost never contains. */
const SCAD_CALL =
  /\b(cube|sphere|cylinder|polyhedron|linear_extrude|rotate_extrude|surface|difference|union|intersection|hull|minkowski|circle|square|polygon|translate|rotate|scale|mirror|resize|offset|projection|render|color|module)\s*\(/;

/** Pulls an OpenSCAD program out of a reply (fenced, or bare code). */
function extractScadCode(text: string): string {
  const blocks: string[] = [];
  const fence = /```(?:scad|openscad|cad|scadjs)?[ \t]*\r?\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(text))) {
    const code = match[1].trim();
    if (code) blocks.push(code);
  }
  const fenced = blocks.find((code) => SCAD_CALL.test(code));
  if (fenced) return fenced;
  const trimmed = text.trim();
  // Bare OpenSCAD with no fence: accept only when it clearly reads as code.
  if (
    trimmed.length <= 12_000 &&
    SCAD_CALL.test(trimmed) &&
    /;\s*(?:\n|$)/.test(trimmed) &&
    !/^#{1,3}\s/m.test(trimmed) &&
    !/^\s*(?:here|sure|certainly|i(?:'ll| will| made| created| built))\b/i.test(trimmed)
  ) {
    return trimmed.replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/, "").trim();
  }
  return "";
}

/** Builds the model3d openscad call a model should have sent for an STL reply. */
export function model3dCallFromText(
  task: string,
  rawText: string,
): { call: ToolCall; body: string } | null {
  if (!taskWantsModel3d(task)) return null;
  if (looksLikeRefusal(rawText) && rawText.length < 800) return null;
  const code = extractScadCode(rawText);
  if (!code) return null;
  const named =
    /["“']([^"”'\n]{1,80}\.(?:stl|scad))["”']/i.exec(task)?.[1] ??
    /\b([a-z0-9][a-z0-9_-]{1,60}\.(?:stl|scad))\b/i.exec(task)?.[1] ??
    "";
  const fromTask = task
    .replace(
      /\b(please|can you|could you|would you|make|create|build|design|generate|produce|draw|a|an|the|me|my|i|need|want|file|model|3d|stl|printable|print|openscad|scad|of|for|with|using|in|as|to)\b/gi,
      " ",
    )
    .replace(/[^a-z0-9\s-]/gi, " ")
    .trim();
  const slug = (named || fromTask || "model")
    .replace(/\.(stl|scad)$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return {
    call: {
      name: "model3d",
      args: { action: "openscad", code, name: slug || "model" },
    },
    body: code,
  };
}

/* --------------------------------------------------- goal completion -- */

/** Pulls the likely file query out of “Find my taxes.txt file in my computer”. */
function fileSearchQueryFromTask(task: string): string {
  const text = String(task ?? "").trim();
  if (!text) return "";
  if (!/\b(find|locate|search|look for|where is|where's)\b/i.test(text)) return "";
  if (
    !/\b(file|files|folder|document|doc|pdf|photo|picture|video|app|note|notes|spreadsheet|song|download|movie|image|screenshot|\.\w{2,5})\b/i.test(
      text,
    ) ||
    /\b(website|site|web|online|google|internet|email|e-mail|address|phone|number|meaning|definition|recipe|lyrics)\b/i.test(
      text,
    )
  ) {
    return "";
  }
  // A file name with an extension wins: taxes.txt, report.pdf.
  const named = text.match(/([A-Za-z0-9_-][A-Za-z0-9_.-]{0,60}\.[A-Za-z0-9]{1,5})\b/);
  if (named && !/^(https?|www)/i.test(named[1])) return named[1].trim();
  const match = text.match(
    /\b(?:find|locate|search for|look for|where is|where's)\s+(?:my\s+|the\s+|a\s+|an\s+)?(.+?)(?:\s+(?:file|files|folder|document|pdf|photo|picture|video|on my computer|on this mac|in my computer|in my mac|on the computer|anywhere|please)\b|[?.!]*$)/i,
  );
  let query = (match?.[1] ?? text).replace(/[?.!]+$/g, "").trim();
  query = query
    .replace(/\b(in|on)\s+(my|the|this)\s+(computer|mac|macbook|pc|laptop)\b/gi, " ")
    .replace(/\b(please|for me|thanks)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(computer|mac|files?|folders?|it|them|something|anything)$/i.test(query)) return "";
  return query.slice(0, 80);
}

/** What a call opened, when the call only launches something. */
function openOnlyTarget(call: ToolCall): string {
  const args = call.args ?? {};
  const action = String(args.action ?? "").trim().toLowerCase();
  if (call.name === "screen" || call.name === "computer") {
    if (["open", "open_app", "launch", "open_url"].includes(action)) {
      return String(args.app ?? args.name ?? args.url ?? args.text ?? args.path ?? "").trim() || "the app";
    }
    if (Array.isArray(args.steps) && args.steps.length) {
      const steps = args.steps as Array<Record<string, unknown>>;
      const everyOpen = steps.every((step) =>
        ["open", "wait"].includes(String(step?.action ?? "").toLowerCase()),
      );
      if (everyOpen) {
        const first = steps.find((step) => String(step?.action ?? "").toLowerCase() === "open");
        return String(first?.text ?? first?.app ?? first?.url ?? "the app").trim() || "the app";
      }
    }
    return "";
  }
  if (call.name === "app_bridge" && ["open", "launch", "activate", "focus"].includes(action)) {
    return String(args.app ?? args.name ?? args.target ?? "").trim() || "the app";
  }
  return "";
}

function isOpenOnlyCall(call: ToolCall): boolean {
  return Boolean(openOnlyTarget(call)) && !["terminal", "digup", "browser", "write", "edit", "deliver", "integrations"].includes(call.name);
}

/** A call that does something inside an app or page, not just launch it. */
function callActsOnSomething(call: ToolCall): boolean {
  if (isOpenOnlyCall(call)) return false;
  const action = String(call.args.action ?? "").trim().toLowerCase();
  if (call.name === "computer" || call.name === "screen") {
    return (
      [
        "click",
        "double_click",
        "right_click",
        "type",
        "hotkey",
        "scroll",
        "drag",
        "hold",
        "act",
        "steps",
        "run",
        "do",
        "open_folder",
      ].includes(action) || Array.isArray(call.args.steps)
    );
  }
  if (call.name === "app_bridge") {
    return ["click", "ax_click", "ax_press", "type", "fill", "set_value", "set_text", "press", "key", "hotkey", "action", "ax_action"].includes(action);
  }
  if (call.name === "browser") {
    return !["", "snapshot", "extract", "read", "read_page", "research", "browse", "find", "wait", "screenshot", "tabs", "evaluate", "scroll"].includes(action);
  }
  return ["write", "edit", "apply_patch", "terminal", "digup", "integrations", "deliver", "pdf", "model3d", "cli"].includes(call.name);
}

/** True when the request asks for more than launching an app. */
function taskNeedsActionAfterOpen(task: string): boolean {
  const text = String(task ?? "").trim();
  if (!text) return false;
  if (!/\b(open|launch|start)\b/i.test(text)) return false;
  const remaining = text.replace(/\b(open|launch|start|up|the|a|an|my|and|then|please|can|could|would|you|for|me|also|app|application)\b/gi, " ");
  return /\b(search|type|click|play|pause|find|go to|navigate|scroll|fill|send|book|order|buy|download|write|edit|read|check|look|show|turn|set|enable|disable|change|update|create|delete|move|copy|install|pick|choose|select|add|remove|sign|log ?in|reply|watch|listen|follow|enter|submit|compose|call|text|message|print|save|upload|attach|share|post|like|comment|join|leave|mute|unmute|skip|next|previous)\b/i.test(
    text,
  ) && remaining.trim().length > 0;
}

/* -------------------------------------------------------------------- loop */

/**
 * Runs one assistant turn. Returns after the model answers without a tool call,
 * or after `maxSteps` rounds. Every tool is permission-checked first; `ask`
 * blocks on the caller's approval sheet.
 */
export async function runToolLoop(options: ToolLoopOptions): Promise<ToolLoopResult> {
  const maxSteps = Math.max(1, options.maxSteps ?? 6);
  let budget = maxSteps;
  const turns: ChatTurn[] = [...options.messages];
  // Signature -> the step it ran in and what it returned. Reading the same
  // file again after an edit is legitimate; repeating an identical call inside
  // one model response, or retrying one that failed, is not.
  const seen = new Map<string, { outcome: ToolOutcome; step: number }>();
  let toolCalls = 0;
  let actionCalls = 0;
  let askedUser = false;
  let parseRetries = 0;
  let completionNudges = 0;
  const seesImages = canSeeImages(options.provider, options.model);
  // A request that names an action must end with that action, not with a
  // plan or a question. Explaining, summarising and reviewing are not here.
  const wantsWork =
    /\b(fill|type|enter|click|tap|open|go to|navigate|submit|send|book|order|buy|download|apply|sign|log ?in|create|write|edit|fix|add|remove|build|run|install|commit|push|pull|delete|rename|move|copy|upload|schedule|set|turn|enable|disable|start|stop|make|change|update)\b/i.test(
      options.ctx.task ?? "",
    );
  // A file request (PDF, document, slides, sheet) is only done once the
  // deliver tool makes the file. A prose reply alone leaves the user with
  // nothing to download.
  const wantsArtifact = taskWantsArtifact(options.ctx.task ?? "");
  let delivered = false;
  let deliverNudges = 0;
  let autoDeliverFailed = false;
  // A 3D model request must end with a compiled STL, not just SCAD prose.
  const wantsModel3d = taskWantsModel3d(options.ctx.task ?? "");
  let modelBuilt = false;
  let autoModel3dFailed = false;
  let modelNudges = 0;
  // One shared cap for every "try again" message. Before this each path had
  // its own counter, so a model that only thought or promised could be asked
  // to continue several times in a row and look stuck in a thinking loop.
  let totalNudges = 0;
  // Replies cut off by the provider's output limit. Separate from the shared
  // nudge cap: a continuation after a cut is progress, not a stall.
  let truncationNudges = 0;
  let continueAfterCut = false;
  const MAX_NUDGES = 4;
  const takeNudge = (): boolean => {
    if (totalNudges >= MAX_NUDGES) return false;
    totalNudges += 1;
    return true;
  };
  // The previous reply that had no tool call. An identical repeat after a
  // nudge means the model is stuck; stop instead of asking again.
  let lastNoCall = "";
  // Apps the turn only opened so far, and whether anything happened after.
  const openedApps: string[] = [];
  let didFollowUp = false;
  // If the model only thinks during a file search, search this Mac directly.
  const runFileSearchFallback = async (): Promise<boolean> => {
    const query = fileSearchQueryFromTask(options.ctx.task ?? "");
    if (!query) return false;
    if (options.only && !options.only.includes("computer")) return false;
    const fallbackCall: ToolCall = { name: "computer", args: { action: "files", query } };
    const fbId = uid("tool");
    options.onToolStart(fbId, fallbackCall, toolLabel(fallbackCall));
    let outcome: ToolOutcome;
    try {
      outcome = await runTool(fallbackCall, options.ctx);
    } catch (error) {
      outcome = {
        ok: false,
        summary: "File search failed",
        content: error instanceof Error ? error.message : String(error),
        resource: "computer",
      };
    }
    toolCalls += 1;
    actionCalls += 1;
    options.onToolDone(fbId, outcome, outcome.ok ? "done" : "error");
    if (!outcome.ok) return false;
    options.onNote?.("Searched this Mac directly for the file.");
    options.onText?.(`I searched this Mac for “${query}”.\n\n${outcome.content}`);
    return true;
  };

  for (let step = 0; step < budget; step += 1) {
    if (options.signal.aborted) throw new DOMException("aborted", "AbortError");

    let raw = "";
    let reasoning = "";
    // Clean-room mode masks secrets before a cloud prompt and puts the real
    // values back into the answer on this computer. Local models keep the raw
    // prompt because nothing leaves the Mac.
    const cleanRoom =
      cleanRoomEnabled() && !["ollama", "lmstudio", "lantas"].includes(String(options.provider));
    let sentTurns = turns;
    let sentSystem = options.system;
    const piiMap: PiiMapEntry[] = [];
    if (cleanRoom) {
      const scrubbedSystem = await scrubPii(options.system);
      sentSystem = scrubbedSystem.text;
      piiMap.push(...scrubbedSystem.map);
      const nextTurns: ChatTurn[] = [];
      for (const turn of turns) {
        const nextTurn: ChatTurn = { ...turn };
        if (typeof turn.content === "string") {
          const scrubbed = await scrubPii(turn.content);
          piiMap.push(...scrubbed.map);
          nextTurn.content = scrubbed.text;
        }
        // Clean-room screenshots never leave the Mac with readable pixels.
        if (turn.images?.length) {
          nextTurn.images = await scrubImagesForCloud(turn.images);
        }
        nextTurns.push(nextTurn);
      }
      sentTurns = nextTurns;
    }
    const stream = new ToolStream(options.onText);
    // Why the provider stopped this reply: "length" means it hit the output
    // limit and the reply is cut off. A 4k-token cap cuts any big file write
    // in half, so the loop must notice instead of treating it as final.
    const finishRef: { reason: "stop" | "length" | null } = { reason: null };
    await streamChat({
      provider: options.provider,
      config: options.config,
      model: options.model,
      system: sentSystem,
      messages: sentTurns,
      signal: options.signal,
      onDelta: (chunk) => {
        raw += chunk;
        if (!cleanRoom) stream.push(chunk);
      },
      onReasoning: (chunk) => {
        reasoning += chunk;
        options.onReasoning?.(chunk);
      },
      onUsage: options.onUsage,
      onFinish: (reason) => {
        finishRef.reason = reason;
      },
    });
    if (cleanRoom && raw && piiMap.length) {
      raw = restorePiiText(raw, piiMap);
      stream.push(raw);
    } else if (cleanRoom && raw) {
      stream.push(raw);
    }
    stream.end();

    if (options.signal.aborted) throw new DOMException("aborted", "AbortError");

    const parsed = parseToolCalls(raw, {
      defaultTool: options.only?.length === 1 ? options.only[0] : undefined,
    });
    const cut = finishRef.reason === "length";
    // A reply cut off mid-call was repaired by closing its JSON. Whatever it
    // holds may be half a file, so drop the call and ask for smaller pieces.
    if (cut && parsed.repaired && parsed.calls.length) {
      parsed.calls.length = 0;
      parsed.text = "";
    }
    let synthesizedDeliver = false;
    let synthesizedModel3d = false;
    if (parsed.calls.length === 0) {
      // The previous no-tool reply. An identical repeat after a nudge means the
      // model is stuck: skip every further nudge below and stop at the end with
      // what the user already sees. File synthesis still runs first, so a
      // repeated document or SCAD program is still built into an artifact.
      const noCallText = (raw.trim() || reasoning.trim()).slice(0, 2000);
      const repeated = Boolean(noCallText && noCallText === lastNoCall);
      if (noCallText) lastNoCall = noCallText;
      // The output limit cut this reply off. A cut answer is not a finished
      // answer, and a cut tool call never ran. Continue the text, or ask for
      // the work in smaller write + append calls instead of one giant call.
      if (cut && truncationNudges < 3 && !repeated) {
        truncationNudges += 1;
        const triedCall =
          /<\s*(tool_call|tool|function_call)\b/i.test(raw) ||
          /\{\s*"(?:name|arguments|tool|action)"\s*:/i.test(raw) ||
          GLUED_TOOL_HOLD.test(raw) ||
          Boolean(options.only?.length === 1 && /"name"\s*:/.test(raw));
        const prior =
          (raw || reasoning).trim().slice(0, 16_000) || "(cut off by the output limit)";
        turns.push({ role: "assistant", content: prior });
        turns.push({
          role: "user",
          content: triedCall
            ? [
                "Your reply hit the output limit in the middle of a tool call, so the call was cut off and nothing ran.",
                "Never send a whole large file in one call. Split it into pieces, each complete and well under 300 lines:",
                '1) <tool_call>{"name":"write","arguments":{"path":"…","content":"first part…"}}</tool_call>',
                '2) <tool_call>{"name":"write","arguments":{"path":"…","append":true,"content":"next part…"}}</tool_call>',
                "Repeat append until the file is complete. Keep chat text to a short progress line; do not paste the file in chat.",
                options.ctx.task ? `The user asked: ${options.ctx.task.slice(0, 500)}` : "",
              ]
                .filter(Boolean)
                .join("\n\n")
            : [
                "Your previous reply was cut off by the output limit.",
                "Continue exactly where you stopped. Do not repeat text already written.",
                "If you were about to put code or a whole file in the chat, stop: write it to disk with the write tool instead (write the first part, then write with append:true for each next part, well under 300 lines per call) and keep the chat reply to a short summary.",
                options.ctx.task ? `The user asked: ${options.ctx.task.slice(0, 500)}` : "",
              ]
                .filter(Boolean)
                .join("\n\n"),
        });
        options.onNote?.(
          triedCall
            ? "The tool call hit the output limit — asking for smaller write + append calls."
            : "The reply hit the output limit — continuing.",
        );
        reasoning = "";
        continue;
      }
      // A reasoning model can spend its whole reply in the thinking stream and
      // stop before writing an answer or a tool call. The user saw "Thought"
      // and nothing ran, which looked like the app ignored the task. Ask for
      // the next real step instead of ending the turn silently.
      if (!parsed.text.trim() && !raw.trim() && !repeated && completionNudges < 3 && takeNudge()) {
        completionNudges += 1;
        // A model that stalls twice while asked to find a file gets the real
        // answer from a direct search here instead of a third empty nudge.
        if (completionNudges >= 2 && wantsWork && (await runFileSearchFallback())) {
          return { steps: step + 1, toolCalls, stopped: "answer" };
        }
        turns.push({
          role: "assistant",
          content: reasoning.trim() ? reasoning.slice(0, 16_000) : "(no visible output)",
        });
        turns.push({
          role: "user",
          content: [
            "You wrote only private reasoning, then stopped. The user saw no answer and no tool ran.",
            wantsWork
              ? completionNudges >= 2
                ? 'Do not think further. Write exactly one complete <tool_call> block now, valid JSON, with no prose around it and no reasoning before it. Example: <tool_call>{"name":"computer","arguments":{"action":"files","query":"taxes.txt"}}</tool_call> Or for a command: <tool_call>{"name":"terminal","arguments":{"command":"ls ~/Desktop"}}</tool_call>.'
                : "Do the next real step now. If the task needs the page or the Mac, send one complete <tool_call> block and no prose around it. If it is already done, answer in visible text."
              : "Answer in visible text now.",
            wantsWork && completionNudges < 2
              ? 'Example for the Mac: <tool_call>{"name":"screen","arguments":{"action":"open","app":"TextEdit"}}</tool_call> Another app: <tool_call>{"name":"app_bridge","arguments":{"action":"see","app":"TextEdit"}}</tool_call>'
              : "",
            options.ctx.task ? `The user asked: ${options.ctx.task.slice(0, 600)}` : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        });
        options.onNote?.(
          completionNudges >= 2
            ? "The model is only thinking — asking for the tool call in one line."
            : "The model stopped before acting; asking it to continue.",
        );
        reasoning = "";
        continue;
      }
      // Every nudge is spent and the model still wrote no visible text. Try a
      // direct file search for the obvious request before giving up.
      if (!parsed.text.trim() && !raw.trim()) {
        if (wantsWork && (await runFileSearchFallback())) {
          return { steps: step + 1, toolCalls, stopped: "answer" };
        }
        options.onText?.("The model stopped after thinking without writing an answer. Ask again, or pick another model.");
        options.onNote?.("The model wrote only private reasoning and stopped.");
        return { steps: step + 1, toolCalls, stopped: "answer" };
      }
      // A reply that clearly tried to call a tool must not end the turn as if
      // it were an answer; raw JSON in the reply is not a tool call. Ask once
      // for a clean block, then let it answer.
      const tried =
        /<\s*(tool_call|tool|function_call)\b/i.test(raw) ||
        /\{\s*"(?:action|name|tool|arguments|function)"\s*:/i.test(raw) ||
        (Boolean(options.only?.length === 1) && /"name"\s*:/i.test(raw));
      if (tried && !repeated && parseRetries < 1 && takeNudge()) {
        parseRetries += 1;
        turns.push({ role: "assistant", content: raw.slice(0, 16_000) });
        turns.push({
          role: "user",
          content: [
            "That reply contained a tool call the app could not read, so nothing ran.",
            'Send exactly one complete block, valid JSON, no prose around it:',
            '<tool_call>{"name":"deliver","arguments":{"name":"document.pdf","format":"pdf","content":"# Title\\n\\nDocument text in Markdown…"}}</tool_call>',
          ].join("\n\n"),
        });
        options.onNote?.("The tool call did not read cleanly; asking the model again.");
        continue;
      }
      // A document request may come back as the finished document in prose,
      // with no deliver call. Build the file from that prose now, before the
      // generic "not finished" checks: a long report can contain words like
      // "cannot" or end with a question, and those must not rewrite it.
      if (
        wantsArtifact &&
        !delivered &&
        !autoDeliverFailed &&
        parsed.text.trim() &&
        (!options.only || options.only.includes("deliver"))
      ) {
        const candidate = deliverCallFromText(options.ctx.task ?? "", parsed.text);
        // A long reply, or one with headings, lists or tables, is already the
        // document itself. Build the file now instead of asking a slow model
        // again. Short replies get one nudge first, in case the document was
        // still coming.
        const structured = Boolean(
          candidate &&
            (candidate.body.length >= 360 ||
              /\n\s{0,3}(#{1,3}\s|[-*]\s|\d+\.\s|\||```)/.test(candidate.body)),
        );
        if (candidate && (structured || deliverNudges >= 1)) {
          parsed.calls.push(candidate.call);
          synthesizedDeliver = true;
          options.onNote?.(
            `Saving the ${String(candidate.call.args.format)} as ${String(candidate.call.args.name)}.`,
          );
        } else if (!repeated && deliverNudges < 1 && takeNudge()) {
          deliverNudges += 1;
          completionNudges += 1;
          turns.push({ role: "assistant", content: raw.slice(0, 16_000) });
          turns.push({
            role: "user",
            content: [
              "The user asked for a file. A file only exists after you call the deliver tool, so the task is not finished.",
              "Call deliver now with the complete content and the right format. Do not paste the whole document in chat.",
              'Send exactly one complete block, valid JSON, no prose around it:',
              '<tool_call>{"name":"deliver","arguments":{"name":"document.pdf","format":"pdf","content":"# Title\\n\\nFull document text in Markdown…"}}</tool_call>',
              options.ctx.task ? `The user asked: ${options.ctx.task.slice(0, 600)}` : "",
            ]
              .filter(Boolean)
              .join("\n\n"),
          });
          options.onNote?.("No file yet — asking the model to build it with deliver.");
          continue;
        }
      }
      // A 3D model request that came back as an OpenSCAD program in prose
      // (very common on local models) is built here, so the user still gets a
      // real STL card instead of a code block.
      if (
        wantsModel3d &&
        !modelBuilt &&
        !autoModel3dFailed &&
        parsed.text.trim() &&
        (!options.only || options.only.includes("model3d"))
      ) {
        const candidate = model3dCallFromText(options.ctx.task ?? "", parsed.text);
        if (candidate) {
          parsed.calls.push(candidate.call);
          synthesizedModel3d = true;
          options.onNote?.(`Building ${String(candidate.call.args.name)}.stl with OpenSCAD.`);
        } else if (!repeated && modelNudges < 1 && takeNudge()) {
          modelNudges += 1;
          completionNudges += 1;
          turns.push({ role: "assistant", content: raw.slice(0, 16_000) });
          turns.push({
            role: "user",
            content: [
              "The user asked for a 3D model. No model exists until the model3d tool compiles one from OpenSCAD source.",
              "Call model3d now with action openscad, a complete OpenSCAD script in code, and a short name. Do not paste the code in chat.",
              "Send exactly one complete block, valid JSON, no prose around it:",
              '<tool_call>{"name":"model3d","arguments":{"action":"openscad","code":"cube([30,20,10], center=true);","name":"box"}}</tool_call>',
              options.ctx.task ? `The user asked: ${options.ctx.task.slice(0, 600)}` : "",
            ]
              .filter(Boolean)
              .join("\n\n"),
          });
          options.onNote?.("No 3D model yet — asking the model to build it with OpenSCAD.");
          continue;
        }
      }
      // The “answer” is sometimes a refusal or a question the model could
      // answer itself: “You didn't fill out the form”, a bare form spec, or a
      // trailing question with no action behind it. For a request that names
      // an action, run one more round instead of ending there.
      const formSpec = /"fields"\s*:\s*\[/i.test(raw);
      // "I'll open the page" / "Let me navigate first" is a plan, not an
      // answer. The old loop accepted it and closed the turn with zero tool
      // calls, which is exactly the "thinks and does nothing" report.
      const promise =
        actionCalls === 0 &&
        /\b(i(?:'ll| will| am going to|'m going to)|let me|next,? i|first,? i|i need to|i should)\b/i.test(
          raw,
        );
      const stuck =
        formSpec ||
        promise ||
        /(you (didn'?t|did not)|please (fill|enter|provide|complete)|fill (out|in) the form|i (can'?t|cannot|couldn'?t)|unable to|need you to)/i.test(
          raw,
        ) ||
        // A trailing question with no action behind it is a stall; after real
        // work, “anything else?” is a normal sign-off and must not loop.
        (actionCalls === 0 && /[?]\s*$/.test(raw.trim()));
      if (
        parsed.calls.length === 0 &&
        wantsWork &&
        !askedUser &&
        !repeated &&
        completionNudges < 2 &&
        stuck &&
        takeNudge()
      ) {
        completionNudges += 1;
        turns.push({ role: "assistant", content: raw.slice(0, 16_000) });
        turns.push({
          role: "user",
          content: [
            actionCalls === 0
              ? "The request is not finished. No action has run yet, so do not stop here."
              : "The request is not finished. Some steps ran, but the user's goal is not done, so do not stop here.",
            formSpec
              ? 'That JSON is an ask_user question, not a visible answer. Either fill the fields from what the user already told you, or call ask_user with the complete wrapper so they get a real form: <tool_call>{"name":"ask_user","arguments":{"question":"…","fields":[…]}}</tool_call>'
              : "Take the next real tool action now. If one value is genuinely only known by the user, call ask_user once; otherwise fill in what you know and continue.",
            options.ctx.task
              ? `The user asked: ${options.ctx.task.slice(0, 600)}`
              : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        });
        options.onNote?.("Not finished — continuing the task.");
        continue;
      }
      if (parsed.calls.length === 0) {
        if (repeated) {
          options.onNote?.("The model repeated the same reply, so the turn stopped instead of looping.");
        }
        return { steps: step + 1, toolCalls, stopped: "answer" };
      }
    }

    turns.push({ role: "assistant", content: raw.slice(0, 16_000) });
    // Complete calls from a reply that then hit the limit still run; the model
    // is told the reply was cut so it resumes instead of stopping.
    continueAfterCut = cut;

    const results: string[] = [];
    const images: ChatImage[] = [];
    for (const call of parsed.calls) {
      const resources = toolResources(call);
      const resource = resources.join(", ").slice(0, 240) || toolResource(call);
      // Multi-file calls (apply_patch) take the strictest decision of every
      // path, so one approval can never quietly cover a second file.
      let decision = decide(options.rules, call.name, resources[0] ?? resource);
      const rank = { allow: 0, ask: 1, deny: 2 } as const;
      for (const extra of resources.slice(1)) {
        const next = decide(options.rules, call.name, extra);
        if (rank[next.effect] > rank[decision.effect]) decision = next;
      }
      const id = uid("tool");
      toolCalls += 1;

      if (options.only && !options.only.includes(call.name)) {
        const outcome: ToolOutcome = {
          ok: false,
          summary: `${call.name} is not available here`,
          content: `Only these tools are available in this panel: ${options.only.join(", ")}. Use one of them or answer the user.`,
          resource,
        };
        options.onToolStart(id, call, `${toolLabel(call)} · unavailable`);
        options.onToolDone(id, outcome, "error");
        results.push(encodeResult(call, outcome));
        continue;
      }

      if (decision.effect === "deny") {
        recordAudit({ tool: call.name, resource, decision: "denied" });
        const outcome: ToolOutcome = {
          ok: false,
          summary: `${call.name}${resource && resource !== "*" ? ` (${resource})` : ""} is blocked by a permission rule`,
          content: `Permission denied for ${call.name} on ${resource}. The current agent or settings do not allow it. Explain this to the user instead of retrying.`,
          resource,
        };
        options.onToolStart(id, call, `${toolLabel(call)} · blocked`);
        options.onToolDone(id, outcome, "error");
        results.push(encodeResult(call, outcome));
        continue;
      }

      if (decision.effect === "ask") {
        const allowed = await options.approve(call, resource, decision.effect);
        recordAudit({ tool: call.name, resource, decision: allowed ? "allowed" : "denied" });
        if (!allowed) {
          const outcome: ToolOutcome = {
            ok: false,
            summary: `${call.name} was not approved`,
            content: `The user declined ${call.name} on ${resource}. Do not retry it; continue without it or ask what they prefer.`,
            resource,
          };
          options.onToolStart(id, call, `${toolLabel(call)} · declined`);
          options.onToolDone(id, outcome, "error");
          results.push(encodeResult(call, outcome));
          continue;
        }
      }

      if (
        decision.effect === "allow" &&
        !["read", "glob", "grep", "semantic_search", "skill", "todo", "subagent"].includes(call.name)
      ) {
        recordAudit({ tool: call.name, resource, decision: "allowed" });
      }

      // Repeat guard: identical arguments almost always mean the model is
      // stuck, and a destructive tool should never run twice by accident.
      const signature = `${call.name}:${JSON.stringify(call.args)}`;
      const previous = seen.get(signature);
      const repeat = previous && (previous.step === step || !previous.outcome.ok);
      if (previous && repeat) {
        options.onToolStart(id, call, `${toolLabel(call)} · repeated`);
        options.onToolDone(
          id,
          {
            ...previous.outcome,
            ok: false,
            summary: `${previous.outcome.summary} (already ran)`,
            content: `This exact call already ran in this turn. Its result is above; do not repeat it. Change the arguments or answer with what you have.`,
          },
          "error",
        );
        results.push(
          encodeResult(call, {
            ok: false,
            summary: "Already ran",
            content:
              "You already ran this exact call in this turn. Use the earlier result, change the arguments, or answer.",
            resource,
          }),
        );
        continue;
      }

      options.onToolStart(id, call, toolLabel(call));
      let outcome: ToolOutcome;
      try {
        outcome =
          call.name === "subagent"
            ? await runSubagent(call, options)
            : await runTool(call, options.ctx);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          // The stop button can land while a tool is waiting on the user or
          // the browser. Close its row, then let the turn end as interrupted.
          options.onToolDone(
            id,
            { ok: true, summary: "Stopped", content: "Stopped by the user.", resource },
            "done",
          );
          throw error;
        }
        outcome = {
          ok: false,
          summary: error instanceof Error ? error.message : String(error),
          content: `Tool threw: ${error instanceof Error ? error.message : String(error)}`,
          resource,
        };
      }
      seen.set(signature, { outcome, step });
      if (
        outcome.ok &&
        ["browser", "screen", "computer", "model3d", "deliver", "write", "edit", "apply_patch", "terminal", "digup", "cli"].includes(call.name)
      ) {
        const actionArgs = JSON.stringify(call.args).slice(0, 420);
        const capture = call.name === "screen" || call.name === "browser";
        void recordAction(
          toolLabel(call),
          call.name,
          call.name === "screen" || call.name === "browser" ? `${outcome.summary} · ${actionArgs}` : resource,
          capture,
        );
        if (call.name === "browser") {
          void noteWorkflowStep("action", `Browser ${String(call.args.action ?? "step")}`, outcome.summary);
        }
      }
      if (call.name === "ask_user") askedUser = true;
      if (call.name === "deliver") {
        if (outcome.ok) delivered = true;
        else if (synthesizedDeliver) autoDeliverFailed = true;
      }
      if (call.name === "model3d") {
        if (outcome.ok) modelBuilt = true;
        else if (synthesizedModel3d) autoModel3dFailed = true;
      }
      if (isActionCall(call)) actionCalls += 1;
      if (outcome.ok && isOpenOnlyCall(call)) {
        const target = openOnlyTarget(call);
        if (target && !openedApps.includes(target)) openedApps.push(target);
      } else if (outcome.ok && callActsOnSomething(call)) {
        didFollowUp = true;
      }
      options.onToolDone(id, outcome, outcome.ok ? "done" : "error");
      results.push(encodeResult(call, outcome));
      if (outcome.images?.length && seesImages) images.push(...outcome.images.slice(0, 2));
      if (outcome.images?.length && !seesImages) {
        results.push(
          "An image was produced, but this model cannot see images. Use the text result, or browser snapshot/extract/execute instead.",
        );
      }
    }

    const needsFollowUp =
      openedApps.length > 0 &&
      !didFollowUp &&
      taskNeedsActionAfterOpen(options.ctx.task ?? "") &&
      completionNudges < 2 &&
      takeNudge();
    if (needsFollowUp) completionNudges += 1;
    turns.push({
      role: "user",
      content: [
        "Tool results:",
        ...results,
        continueAfterCut
          ? "Your previous reply was cut off by the output limit after these calls. Continue the task from where it stopped. Use the tools for any file content; do not paste files in chat. If the task is truly finished, answer in a few short lines."
          : "Continue the task. If it is finished, answer the user directly with no tool call.",
        needsFollowUp
          ? `You opened ${openedApps.slice(-2).join(" and ")}, but the user asked for an action too, not only to open it: “${(options.ctx.task ?? "").slice(0, 300)}”. Do not stop here. Take the next real step now: look with computer {"action":"context"} or screen {"action":"snapshot"}, then click, type, press keys or use the right tool, and keep going until the visible goal is done.`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      ...(images.length ? { images: images.slice(-1) } : {}),
    });
    continueAfterCut = false;

    // Screenshots are the most expensive part of the context. Keep only the
    // frame the model just received: a screen task re-attaches a fresh picture
    // after every step, and sending the previous ones back made each request
    // grow with the task instead of staying constant. That is what made a
    // simple "what's on my screen?" feel slow.
    if (images.length) {
      let kept = 0;
      for (let index = turns.length - 1; index >= 0; index -= 1) {
        if (!turns[index].images?.length) continue;
        kept += 1;
        if (kept > 1) delete turns[index].images;
      }
    }

    if (step === budget - 1 && options.onLimit && (await options.onLimit())) {
      budget += 6;
    }
  }

  options.onNote?.(
    `Stopped after ${budget} tool rounds. The work above is real; ask for a narrower next step if something is still missing.`,
  );

  return { steps: budget, toolCalls, stopped: "limit" };
}

/** Tools a helper agent may use. It never edits, runs commands or asks. */
const SUBAGENT_TOOLS = ["read", "list", "glob", "grep", "semantic_search"] as const;
/** Upper bound for parallel helper agents in one subagent call. */
const MAX_SUBAGENTS = 6;

/**
 * A read-only helper agent for exploration or a fresh review.
 *
 * It runs the same loop with its own context and only read tools, then hands
 * back a compact report. This keeps a wide search out of the parent's context
 * and gives the parent a second, independent look at a change.
 */
async function runSubagent(call: ToolCall, options: ToolLoopOptions): Promise<ToolOutcome> {
  const rawTasks = Array.isArray(call.args.tasks)
    ? call.args.tasks
    : Array.isArray(call.args.agents)
      ? call.args.agents
      : null;
  if (rawTasks && rawTasks.length > 1) {
    const tasks = rawTasks
      .slice(0, MAX_SUBAGENTS)
      .map((entry) => {
        if (typeof entry === "string") return { task: entry.trim(), kind: "explore" as const };
        const item = (entry ?? {}) as Record<string, unknown>;
        return {
          task: String(item.task ?? item.prompt ?? "").trim(),
          kind: String(item.kind ?? "explore").toLowerCase() === "review" ? ("review" as const) : ("explore" as const),
        };
      })
      .filter((entry) => entry.task);
    if (!tasks.length) {
      return {
        ok: false,
        summary: "Subagent needs a task",
        content: 'Pass {"tasks":["find the router","review the edit"]} or {"task":"…"}.',
        resource: "subagent",
      };
    }
    const reports = await Promise.all(
      tasks.map((entry) =>
        runSubagent({ name: "subagent", args: { task: entry.task, kind: entry.kind } }, options),
      ),
    );
    const okCount = reports.filter((report) => report.ok).length;
    return {
      ok: okCount > 0,
      summary: `Subagents · ${okCount}/${reports.length} done`,
      content: reports
        .map((report, index) => `## Task ${index + 1}: ${tasks[index]!.task.slice(0, 120)}\n${report.content}`)
        .join("\n\n"),
      resource: `subagent ${tasks.length} tasks`,
    };
  }
  const task = String(call.args.task ?? call.args.prompt ?? "").trim();
  const kind = String(call.args.kind ?? "explore").trim().toLowerCase() === "review" ? "review" : "explore";
  const resource = task.slice(0, 120) || "subagent";
  if (!task) {
    return {
      ok: false,
      summary: "Subagent needs a task",
      content: 'Give subagent a self-contained task, e.g. {"task":"Find where auth tokens are refreshed","kind":"explore"}.',
      resource,
    };
  }
  const files = (options.ctx.files ?? []).filter((file) => !file.dir);
  const tree = files
    .slice(0, 140)
    .map((file) => file.path)
    .join("\n");
  const system = [
    `You are a read-only ${kind} subagent inside Lantas.`,
    kind === "review"
      ? "Review the code or change in the task for real bugs, regressions and missing checks. Report only concrete findings, most important first, each with a file path and line number and a short quote. If nothing is wrong, say so plainly."
      : "Explore the workspace for what the task asks. Find the relevant files, symbols and data flow. Return a compact report with file paths, line numbers and short quotes where useful. State what you did not find.",
    "You cannot edit files or run commands. Use read, glob, grep and semantic_search. Do not ask the user questions; make a reasonable choice and note your uncertainty.",
    'Call tools as <tool_call>{"name":"read","arguments":{"path":"src/App.tsx"}}</tool_call>.',
    tree ? `Workspace paths:\n${tree}${files.length > 140 ? `\n… ${files.length - 140} more` : ""}` : "No workspace paths were provided; read only files the task names.",
  ].join("\n\n");
  const rules: PermissionRule[] = SUBAGENT_TOOLS.map((tool) => ({ tool, pattern: "*", effect: "allow" }));
  const sub = options.subagent ?? {
    provider: options.provider,
    config: options.config,
    model: options.model,
  };
  let report = "";
  const steps: string[] = [];
  const notes: string[] = [];
  let toolCalls = 0;
  try {
    const result = await runToolLoop({
      provider: sub.provider,
      config: sub.config,
      model: sub.model,
      system,
      messages: [{ role: "user", content: task }],
      ctx: { ...options.ctx, task },
      rules,
      signal: options.signal,
      onUsage: options.onUsage,
      approve: async () => false,
      onText: (chunk) => {
        report += chunk;
      },
      onToolStart: (_id, toolCall, label) => {
        toolCalls += 1;
        steps.push(label);
      },
      onToolDone: () => {},
      onNote: (note) => {
        notes.push(note);
      },
      maxSteps: kind === "review" ? 10 : 8,
      only: [...SUBAGENT_TOOLS],
    });
    if (result.stopped === "limit") {
      notes.push("Hit the step limit; the report may be incomplete.");
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return {
      ok: false,
      summary: `${kind === "review" ? "Reviewer" : "Explorer"} failed`,
      content: `Subagent failed: ${error instanceof Error ? error.message : String(error)}`,
      resource,
    };
  }
  const clean = report.trim();
  if (!clean) {
    return {
      ok: false,
      summary: `${kind === "review" ? "Reviewer" : "Explorer"} returned no report`,
      content: [
        "The subagent used tools but wrote no final report. Read the files it touched yourself, or send a narrower task.",
        steps.length ? `Steps it ran: ${Array.from(new Set(steps)).slice(-6).join(" · ")}` : "",
        notes.slice(-1).join(" "),
      ]
        .filter(Boolean)
        .join("\n"),
      resource,
    };
  }
  const body = clean.length > 10_000 ? `${clean.slice(0, 10_000)}\n… (report shortened)` : clean;
  const footer = [
    steps.length
      ? `Steps: ${toolCalls} call${toolCalls === 1 ? "" : "s"} (${Array.from(new Set(steps)).slice(-5).join(" · ")})`
      : "",
    notes.slice(-1).join(" "),
  ]
    .filter(Boolean)
    .join("\n");
  return {
    ok: true,
    summary: `${kind === "review" ? "Reviewed" : "Explored"} · ${task.slice(0, 48)}`,
    content: `Subagent (${kind}) report for "${task.slice(0, 160)}":\n\n${body}${footer ? `\n\n${footer}` : ""}`,
    resource,
  };
}

/** Tools that change something, as opposed to reading it. */
function isActionCall(call: ToolCall): boolean {
  if (
    [
      "write",
      "edit",
      "apply_patch",
      "pdf",
      "terminal",
      "cli",
      "git",
      "preview",
      "deliver",
      "screen",
      "sandbox",
      "todo",
    ].includes(call.name)
  ) {
    return call.name !== "todo";
  }
  const action = String(call.args.action ?? "");
  if (call.name === "app_bridge") {
    return !["", "tools", "ax_tree", "refresh", "see", "look", "snapshot", "windows", "apps"].includes(
      action.toLowerCase(),
    );
  }
  if (call.name !== "browser") return false;
  return ![
    "",
    "snapshot",
    "extract",
    "find",
    "wait",
    "screenshot",
    "tabs",
    "back",
    "forward",
    "reload",
  ].includes(action);
}

function encodeResult(call: ToolCall, outcome: ToolOutcome): string {
  return `<tool_result name="${call.name}" ok="${outcome.ok}">\n${outcome.content.slice(0, 24_000)}\n</tool_result>`;
}
