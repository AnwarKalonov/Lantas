import { brandFromText, type BrandId } from "./brands";
import { resolveIntegrationSlug } from "./composio";
import type { Showcase, ShowcaseFile } from "./types";
import type { ToolCall } from "./tools";

/**
 * The approval bubble for a Composio tool call.
 *
 * One shape is shared by the main chat card and the native notch helper: the
 * helper reads it from `~/.lantas/notch/approval.json` and writes the answer
 * (with any edited fields) to `~/.lantas/notch/approval.response.json`.
 */
export interface NotchApprovalField {
  /** The argument key in the tool call, so an edit writes back to the right place. */
  key: string;
  label: string;
  value: string;
  multiline?: boolean;
  /** A short preview of a longer value (a mail body): show 2 lines, not a box. */
  preview?: boolean;
  /** The full, untruncated value behind a preview. Edit starts from this. */
  fullValue?: string;
}

export interface NotchApprovalBubble {
  /** Matches the approval request id in the app. */
  id: string;
  /** Epoch milliseconds. */
  at: number;
  kind: "composio";
  brand?: BrandId | string;
  /** Display name of the app: Gmail, Slack, Notion… */
  app: string;
  title: string;
  primary: string;
  /** Second button beside the primary one, such as "Edit". */
  secondary?: string;
  fields: NotchApprovalField[];
  /** The basic action, as a subtitle. */
  detail: string;
}

const APP_NAMES: Record<string, string> = {
  gmail: "Gmail",
  googledrive: "Google Drive",
  drive: "Google Drive",
  slack: "Slack",
  linear: "Linear",
  notion: "Notion",
  github: "GitHub",
  figma: "Figma",
  vercel: "Vercel",
  googlecalendar: "Google Calendar",
  calendar: "Google Calendar",
  googlesheets: "Google Sheets",
  sheets: "Google Sheets",
  google_docs: "Google Docs",
  googledocs: "Google Docs",
  docs: "Google Docs",
  discord: "Discord",
  twitter: "X",
  x: "X",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  stripe: "Stripe",
  shopify: "Shopify",
  hubspot: "HubSpot",
  salesforce: "Salesforce",
  jira: "Jira",
  trello: "Trello",
  asana: "Asana",
  dropbox: "Dropbox",
  telegram_bot: "Telegram",
  reddit: "Reddit",
  youtube: "YouTube",
  outlook: "Outlook",
};

/** Toolkit slug from a Composio tool slug: GMAIL_SEND_EMAIL → gmail. */
export function toolkitOfSlug(slug: string): string {
  const head = String(slug || "").split("_")[0] ?? "";
  return head.toLowerCase();
}

export function appNameFor(app: string): string {
  const key = String(app || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (APP_NAMES[key]) return APP_NAMES[key];
  const brand = brandFromText(app);
  if (brand && APP_NAMES[brand]) return APP_NAMES[brand];
  const raw = String(app || "").trim();
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "Connected app";
}

const FIELD_ORDER = [
  "recipient_email",
  "recipients",
  "recipient",
  "to",
  "cc",
  "bcc",
  "channel",
  "channel_name",
  "user",
  "email",
  "subject",
  "title",
  "body",
  "message",
  "message_body",
  "text",
  "content",
  "description",
  "query",
  "path",
  "repo",
  "number",
  "url",
];

const FIELD_LABELS: Record<string, string> = {
  recipient_email: "To",
  recipients: "To",
  recipient: "To",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
  channel: "Channel",
  channel_name: "Channel",
  user: "To",
  email: "To",
  subject: "Subject",
  title: "Title",
  body: "Message",
  message: "Message",
  message_body: "Message",
  text: "Message",
  content: "Content",
  description: "Description",
  query: "Query",
  path: "File",
  repo: "Repository",
  number: "Number",
  url: "Link",
};

function labelOf(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  const words = key.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
  if (!words) return key;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => valueText(item).trim())
      .filter(Boolean)
      .join(", ");
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Argument keys Gmail calls use for the same meaning at the top level. */
const TOP_LEVEL_ARG_KEYS = [
  "to",
  "recipient",
  "recipient_email",
  "recipients",
  "recipient_emails",
  "cc",
  "bcc",
  "subject",
  "title",
  "body",
  "message",
  "message_body",
  "text",
  "content",
];

/**
 * The call's arguments as one object. Models write them under `arguments`,
 * at the top level, or as a stringified JSON object; a Gmail send arrives in
 * all three shapes, and the bubble and the executor must read the same one.
 */
export function callArgumentSource(args: Record<string, unknown>): Record<string, unknown> {
  const source: Record<string, unknown> = {};
  const nested = args.arguments;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    Object.assign(source, nested as Record<string, unknown>);
  } else if (typeof nested === "string" && nested.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(nested);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        Object.assign(source, parsed as Record<string, unknown>);
      }
    } catch {
      /* not JSON: the top-level fields below still carry the message */
    }
  }
  // Short calls put the app's own fields at the top level alongside the
  // routing keys. Copy every one (not only the Gmail names) so Slack,
  // Calendar and other apps show all their fields in the card.
  for (const [key, value] of Object.entries(args)) {
    if (TOP_LEVEL_META_KEYS.has(key)) continue;
    if (source[key] === undefined && value !== undefined) source[key] = value;
  }
  return source;
}

/** Top-level keys that route an integrations call, not its arguments. */
const TOP_LEVEL_META_KEYS = new Set(["action", "toolkit", "app", "name", "slug", "tool", "arguments"]);

/** The verb in the tool slug, after the app prefix. */
function actionOfSlug(slug: string): string {
  const parts = String(slug || "").toLowerCase().split("_").filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join("_") : parts[0] ?? "";
}

function verbTitle(action: string, app: string): { title: string; primary: string; detail: string } {
  const a = action.toLowerCase();
  if (/(send|post|publish|share|reply)/.test(a)) {
    const noun = /email|mail|message/.test(a) || /gmail|outlook/.test(app.toLowerCase()) ? "message" : "this message";
    return {
      title: /reply/.test(a) ? "Send this reply?" : `Send this ${noun}?`,
      primary: "Send",
      detail: /reply/.test(a) ? "Reply" : "Send",
    };
  }
  if (/(delete|remove|trash|archive|clear)/.test(a)) {
    return { title: "Delete this?", primary: "Delete", detail: "Delete" };
  }
  if (/(update|edit|modify|change|patch|rename)/.test(a)) {
    return { title: "Apply this change?", primary: "Save", detail: "Update" };
  }
  if (/(create|add|insert|new|upload|append)/.test(a)) {
    return { title: "Create this?", primary: "Create", detail: "Create" };
  }
  if (/(schedule|invite|book|reserve)/.test(a)) {
    return { title: "Schedule this?", primary: "Schedule", detail: "Schedule" };
  }
  return { title: `Use ${app}?`, primary: "Approve", detail: action.replace(/_/g, " ") || "Run" };
}

/**
 * Full text behind a truncated preview field, so pressing Send without editing
 * never sends the shortened preview by accident.
 */
const previewFullText = new WeakMap<ToolCall, Record<string, string>>();

/**
 * Builds the bubble for a Composio call. Returns null for anything that is not
 * a Composio action, so the normal permission card is used.
 */
export function composioBubble(call: ToolCall, label?: string): NotchApprovalBubble | null {
  if (call.name !== "integrations") return null;
  const action = String(call.args.action ?? "").toLowerCase();
  if (!["run", "send", "send_email", "send_message", "reply"].includes(action)) return null;
  const slug = resolveIntegrationSlug(call.args);
  if (!slug) return null;
  const toolkit =
    String(call.args.toolkit ?? call.args.app ?? call.args.name ?? "").trim().toLowerCase() ||
    toolkitOfSlug(slug);
  const brand = brandFromText(slug, toolkit, label);
  const app = appNameFor(toolkit || brand || "app");
  const { title, primary, detail } = verbTitle(actionOfSlug(slug), app);
  // Short Gmail calls pass to/subject/body at the top level, or as a JSON
  // string; bring every shape into one object for the bubble and the call.
  const rawArgs = callArgumentSource(call.args);
  const gmailSend =
    /gmail/i.test(`${slug} ${toolkit}`) && /(send|reply)/i.test(`${slug} ${action}`);
  if (gmailSend) {
    const toKey =
      ["recipient_email", "to", "recipient", "recipients", "recipient_emails"].find((key) =>
        valueText(rawArgs[key]).trim(),
      ) ?? "recipient_email";
    const subjectKey =
      rawArgs.subject !== undefined ? "subject" : rawArgs.title !== undefined ? "title" : "subject";
    const bodyKey =
      ["body", "message", "message_body", "text", "content"].find((key) =>
        valueText(rawArgs[key]).trim(),
      ) ?? "body";
    const fullBody = valueText(rawArgs[bodyKey]);
    const flat = fullBody.replace(/\s+/g, " ").trim();
    const preview = flat.length > 140 ? `${flat.slice(0, 139).trimEnd()}…` : flat;
    const fields: NotchApprovalField[] = [
      { key: toKey, label: "To", value: valueText(rawArgs[toKey]) },
    ];
    for (const extra of ["cc", "bcc"] as const) {
      if (valueText(rawArgs[extra]).trim()) {
        fields.push({ key: extra, label: extra === "cc" ? "Cc" : "Bcc", value: valueText(rawArgs[extra]) });
      }
    }
    fields.push({ key: subjectKey, label: "Subject", value: valueText(rawArgs[subjectKey]) });
    fields.push({
      key: bodyKey,
      label: "Message Preview",
      value: preview,
      preview: true,
      multiline: true,
      fullValue: fullBody,
    });
    previewFullText.set(call, { [bodyKey]: fullBody });
    return {
      id: "",
      at: Date.now(),
      kind: "composio",
      brand: "gmail",
      app: "Gmail",
      title: /reply/.test(slug.toLowerCase()) ? "Send this reply?" : "Send this message?",
      primary: "Send",
      secondary: "Edit",
      fields,
      detail: "Gmail · Send",
    };
  }
  const keys = Object.keys(rawArgs).filter((key) => {
    const value = rawArgs[key];
    return value !== undefined && value !== null && valueText(value).trim() !== "";
  });
  keys.sort((a, b) => {
    const ia = FIELD_ORDER.indexOf(a);
    const ib = FIELD_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const fields: NotchApprovalField[] = keys.slice(0, 8).map((key) => {
    const value = valueText(rawArgs[key]);
    const lower = key.toLowerCase();
    const isBody = /(body|message|content|text|description|prompt)/.test(lower);
    const flat = value.replace(/\s+/g, " ").trim();
    if (isBody && flat.length > 160) {
      const shown = `${flat.slice(0, 139).trimEnd()}…`;
      previewFullText.set(call, { ...(previewFullText.get(call) ?? {}), [key]: value });
      return {
        key,
        label: /gmail/.test(toolkit) ? "Message Preview" : labelOf(key),
        value: shown,
        preview: true,
        multiline: true,
        fullValue: value,
      };
    }
    return {
      key,
      label: labelOf(key),
      value: value.length > 20000 ? `${value.slice(0, 20000)}…` : value,
      multiline: isBody || value.length > 70,
    };
  });
  return {
    id: "",
    at: Date.now(),
    kind: "composio",
    brand: brand ?? toolkit,
    app,
    title,
    primary,
    secondary: "Edit",
    fields,
    detail: `${app} · ${detail}`,
  };
}

/**
 * Writes edited bubble fields back into the tool call. Field keys are the
 * original argument names, so this works for every Composio app.
 */
export function applyBubbleEdits(call: ToolCall, fields: Record<string, string>): void {
  const args = callArgumentSource(call.args);
  const previews = previewFullText.get(call) ?? {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    // An untouched preview field keeps the full body, not the shortened text.
    if (previews[key] && value === previews[key].replace(/\s+/g, " ").trim().slice(0, 139).trimEnd() + "…") {
      args[key] = previews[key];
      continue;
    }
    // Keep the argument's original JSON type (number, true/false, list,
    // object) when an edited text box sends a string back.
    const original = args[key] ?? call.args[key];
    args[key] = coerceArg(original, value);
  }
  // A Gmail call may carry the recipient, subject and body at the top level,
  // inside `arguments`, or as a stringified `arguments`. Keep every place in
  // sync so the executor reads the edited value whichever shape was used.
  const next: Record<string, unknown> = { ...call.args, arguments: args };
  for (const key of TOP_LEVEL_ARG_KEYS) {
    if (call.args[key] !== undefined) next[key] = args[key] ?? call.args[key];
  }
  call.args = next;
}

/**
 * Edited fields come back from a text box as strings. Keep the original JSON
 * type of the argument (number, true/false, list, nested object) so a connected
 * app receives what it expects.
 */
function coerceArg(original: unknown, value: string): unknown {
  if (typeof original === "number") {
    const parsed = Number(value.replace(/,/g, "").trim());
    return value.trim() !== "" && Number.isFinite(parsed) ? parsed : original;
  }
  if (typeof original === "boolean") {
    const text = value.trim().toLowerCase();
    if (text === "true") return true;
    if (text === "false") return false;
    return original;
  }
  if (Array.isArray(original)) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      /* fall through to a plain comma list */
    }
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (original && typeof original === "object") {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      /* keep the original value */
    }
    return original;
  }
  return value;
}

/* ---------------------------------------------------------------- steps -- */

/** A short, icon-friendly description of one tool step for the notch. */
export interface NotchStepInfo {
  verb: string;
  target: string;
  /** App id the notch uses to draw the real app icon. */
  app?: string;
  /** SF Symbol fallback. */
  symbol?: string;
}

const APP_IDS: Array<[RegExp, string]> = [
  [/finder|files?\b|folder/i, "finder"],
  [/safari/i, "safari"],
  [/chrome|google chrome/i, "chrome"],
  [/arc\b/i, "arc"],
  [/firefox/i, "firefox"],
  [/terminal|iterm|warp/i, "terminal"],
  [/textedit/i, "textedit"],
  [/notes?\b/i, "notes"],
  [/mail\b|outlook/i, "mail"],
  [/messages?\b|imessage/i, "messages"],
  [/music\b|itunes/i, "music"],
  [/spotify/i, "spotify"],
  [/vscode|visual studio code|code\b/i, "vscode"],
  [/cursor/i, "cursor"],
  [/xcode/i, "xcode"],
  [/preview/i, "preview"],
  [/slack/i, "slack"],
  [/discord/i, "discord"],
  [/whatsapp/i, "whatsapp"],
  [/telegram/i, "telegram"],
  [/figma/i, "figma"],
  [/notion/i, "notion"],
  [/github/i, "github"],
  [/calendar/i, "calendar"],
  [/reminders?/i, "reminders"],
  [/settings|system settings/i, "settings"],
  [/calculator/i, "calculator"],
  [/photos?\b/i, "photos"],
  [/word|pages/i, "pages"],
  [/excel|numbers/i, "numbers"],
  [/powerpoint|keynote/i, "keynote"],
];

/** Best app id for a name or path, used to pick the real icon. */
export function appIdFor(...texts: Array<string | undefined>): string | undefined {
  for (const text of texts) {
    if (!text) continue;
    const base = text.split("/").filter(Boolean).pop() ?? text;
    for (const [pattern, id] of APP_IDS) {
      if (pattern.test(base)) return id;
    }
  }
  return undefined;
}

function baseName(path: string): string {
  return path.split("/").filter(Boolean).pop() || path;
}

function shortCommand(command: string): string {
  const first = command.trim().split(/\s+/).slice(0, 3).join(" ");
  return first.length > 32 ? `${first.slice(0, 30)}…` : first || "a command";
}

function actionVerb(action: string): string {
  if (/(open|launch)/.test(action)) return "Opening";
  if (/(find|search)/.test(action)) return "Searching in";
  if (/(reveal|list|ls)/.test(action)) return "Looking in";
  if (/(type|write|fill)/.test(action)) return "Typing in";
  if (/(click|tap|press|hotkey|key)/.test(action)) return "Clicking in";
  if (/(scroll)/.test(action)) return "Scrolling in";
  if (/(drag)/.test(action)) return "Dragging in";
  if (/(hold)/.test(action)) return "Holding in";
  if (/(read|see|look|snapshot|view)/.test(action)) return "Looking at";
  return "Working in";
}

/**
 * Turns a tool call into the phrase the notch shows while it runs, such as
 * "Opening TextEdit", "Searching in Finder" or "Running in Terminal", plus
 * the app id whose icon belongs beside it.
 */
export function notchStepInfo(name: string, rawArgs: Record<string, unknown> = {}): NotchStepInfo {
  const args = rawArgs ?? {};
  const action = String(args.action ?? "").trim().toLowerCase();
  const pathish = String(args.path ?? args.file ?? args.folder ?? args.dir ?? args.to ?? "").trim();
  switch (name) {
    case "show": {
      const kind = String(args.kind ?? args.type ?? "files").trim().toLowerCase();
      const title = String(args.title ?? args.query ?? args.caption ?? "").trim();
      if (kind === "image" || kind === "picture" || kind === "photo") {
        return { verb: "Showing", target: title ? baseName(title) : "an image", app: "preview", symbol: "photo" };
      }
      if (kind === "chart" || kind === "graph") {
        return { verb: "Showing", target: title || "a chart", app: "lantas", symbol: "chart.bar" };
      }
      return { verb: "Showing", target: title || "the files", app: "finder", symbol: "folder" };
    }
    case "screen": {
      const target = String(args.app ?? args.name ?? args.query ?? args.label ?? pathish ?? "").trim();
      if (["files", "find_files", "search_files", "find", "search_files", "search"].includes(action)) {
        return {
          verb: "Searching in",
          target: "Finder",
          app: "finder",
          symbol: "magnifyingglass",
        };
      }
      if (["open_folder", "open", "reveal", "focus", "activate", "switch_app", "list", "ls"].includes(action)) {
        const named = target ? baseName(target) : "Finder";
        const app = appIdFor(args.app ? String(args.app) : undefined, "finder");
        return { verb: "Opening", target: named, app: app ?? "finder", symbol: "folder" };
      }
      if (["snapshot", "see", "look", "view", "peek", "screens", "all_windows", "windows", "info", "zoom", "point", "highlight", "show"].includes(action)) {
        return { verb: "Looking at", target: "the screen", app: "screenshot", symbol: "eye" };
      }
      if (["type", "write", "fill", "paste_text"].includes(action)) {
        return { verb: "Typing in", target: target || "the app", app: appIdFor(target), symbol: "keyboard" };
      }
      if (["click", "double_click", "right_click", "press", "hotkey", "key", "scroll", "drag", "hold"].includes(action)) {
        return { verb: actionVerb(action), target: target || "the screen", app: appIdFor(target), symbol: "cursorarrow.click" };
      }
      return {
        verb: target ? "Working in" : "Working on",
        target: target || "the screen",
        app: appIdFor(target),
        symbol: "sparkles",
      };
    }
    case "computer":
    case "desktop": {
      const steps = Array.isArray(args.steps) ? (args.steps as Array<Record<string, unknown>>) : [];
      const first = steps[0] ?? {};
      const firstAction = String(first.action ?? action ?? "wait").toLowerCase();
      const text = String(first.text ?? first.app ?? "").trim();
      if (firstAction === "open") {
        return { verb: "Opening", target: text || "an app", app: appIdFor(text), symbol: "app" };
      }
      if (["files", "find", "find_files", "search_files"].includes(action)) {
        return { verb: "Searching in", target: "Finder", app: "finder", symbol: "magnifyingglass" };
      }
      if (["apps", "list_apps", "installed_apps"].includes(action)) {
        return { verb: "Looking in", target: "Applications", app: "finder", symbol: "square.grid.2x2" };
      }
      if (["screenshot", "look", "see", "snapshot", "context", "desktop_context"].includes(action)) {
        return { verb: firstAction === "open" ? "Opening" : "Looking at", target: text || "the screen", app: text ? appIdFor(text) : "screenshot", symbol: "eye" };
      }
      if (action === "pointed" || action === "pointer" || action === "what_is_this") {
        return { verb: "Looking at", target: "your pointer", app: "screenshot", symbol: "cursorarrow.rays" };
      }
      if (action === "open_app" || (action === "open" && args.app && !args.path)) {
        const named = String(args.app ?? args.text ?? args.name ?? "").trim() || "an app";
        return { verb: "Opening", target: named, app: appIdFor(named) ?? "app", symbol: "app" };
      }
      return { verb: "Working on", target: "the Mac", symbol: "cursorarrow.click" };
    }
    case "app_bridge": {
      const target = String(args.app ?? args.name ?? "").trim();
      if (["see", "ax_tree", "windows", "tools", "apps"].includes(action)) {
        return { verb: "Looking at", target: target || "the app", app: appIdFor(target), symbol: "eye" };
      }
      return { verb: "Working in", target: target || "the app", app: appIdFor(target), symbol: "hand.tap" };
    }
    case "browser": {
      const browserApp = String(args.app ?? "").toLowerCase();
      const app = browserApp.includes("safari") ? "safari" : browserApp.includes("arc") ? "arc" : "chrome";
      const label = app === "safari" ? "Safari" : app === "arc" ? "Arc" : "Chrome";
      if (["navigate", "open", "go"].includes(action)) {
        const url = String(args.url ?? args.query ?? "").replace(/^https?:\/\//, "").split("/")[0];
        return { verb: "Opening", target: url || label, app, symbol: "globe" };
      }
      return { verb: "Browsing in", target: label, app, symbol: "globe" };
    }
    case "terminal":
    case "cli": {
      const command = String(args.command ?? "").trim();
      return { verb: "Running in", target: command ? shortCommand(command) : "Terminal", app: "terminal", symbol: "terminal" };
    }
    case "digup": {
      if (["", "search", "find", "files", "query"].includes(action)) {
        return { verb: "Searching in", target: "DigUp", app: "finder", symbol: "magnifyingglass" };
      }
      if (["index", "index_folders", "sync"].includes(action)) {
        return { verb: "Indexing", target: "files", app: "finder", symbol: "folder" };
      }
      return { verb: "Setting up", target: "DigUp", app: "finder", symbol: "wrench.and.screwdriver" };
    }
    case "read":
    case "glob":
    case "grep":
    case "list":
    case "semantic_search": {
      const query = String(args.query ?? args.pattern ?? args.path ?? "").trim();
      const label = name === "glob" || name === "grep" ? "the project" : query ? baseName(query) : "files";
      return { verb: name === "glob" || name === "grep" || name === "semantic_search" ? "Searching in" : "Reading", target: label, symbol: "doc.text" };
    }
    case "write":
    case "edit":
    case "apply_patch": {
      const label = pathish ? baseName(pathish) : "a file";
      return { verb: "Editing", target: label, app: "textedit", symbol: "pencil" };
    }
    case "deliver": {
      const label = String(args.name ?? "a file").trim();
      return { verb: "Making", target: label, app: "preview", symbol: "doc.badge.plus" };
    }
    case "pdf": {
      const label = pathish ? baseName(pathish) : "a PDF";
      return { verb: action === "edit" ? "Editing" : "Reading", target: label, app: "preview", symbol: "doc.richtext" };
    }
    case "github": {
      if (action === "download") {
        return { verb: "Downloading", target: pathish ? baseName(pathish) : "from GitHub", app: "github", symbol: "arrow.down.circle" };
      }
      if (action === "clone") {
        return { verb: "Cloning", target: String(args.repo ?? "a repository"), app: "github", symbol: "arrow.down.circle" };
      }
      return { verb: "Using", target: "GitHub", app: "github", symbol: "branch" };
    }
    case "integrations": {
      const toolkit = toolkitOfSlug(String(args.slug ?? "")) || String(args.toolkit ?? "").toLowerCase();
      const app = appNameFor(toolkit || "app");
      if (action === "connect" || action === "connect_app") {
        return { verb: "Connecting", target: app, app: appIdFor(app), symbol: "plug" };
      }
      return { verb: "Using", target: app, app: appIdFor(app), symbol: "plug" };
    }
    case "settings":
    case "routine":
    case "todo":
      return { verb: "Updating", target: "Lantas", app: "lantas", symbol: "slider.horizontal.3" };
    case "mcp":
      return { verb: "Using", target: "an MCP server", symbol: "puzzlepiece" };
    default:
      return { verb: "Working", target: "", symbol: "sparkles" };
  }
}

/* ------------------------------------------------------------ showcases -- */

/** Makes a found-files showcase from absolute paths. */
export function filesShowcase(paths: string[], title?: string, source = "Finder"): Showcase | null {
  const seen = new Set<string>();
  const files: ShowcaseFile[] = [];
  for (const raw of paths) {
    const path = String(raw ?? "").trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const parts = path.split("/").filter(Boolean);
    const name = parts.pop() ?? path;
    const dir = parts.length ? `/${parts.join("/")}` : "/";
    files.push({ path, name, dir, kind: "file" });
  }
  if (!files.length) return null;
  return {
    kind: "files",
    title: title || `${files.length} file${files.length === 1 ? "" : "s"} found`,
    source,
    files: files.slice(0, 12),
  };
}

/** Reads the `folder name — /path` lines the Finder search returns. */
export function pathsFromSearchLines(content: string): string[] {
  const paths: string[] = [];
  for (const line of content.split("\n")) {
    const match = line.match(/^(?:folder|file|item)\s+.+?\s+—\s+(\/.*)$/);
    if (match) paths.push(match[1].trim());
  }
  return paths;
}
