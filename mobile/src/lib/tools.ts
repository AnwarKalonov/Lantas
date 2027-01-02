import * as MediaLibrary from "expo-media-library/legacy";
import { browser, formatSnapshot } from "./browser";
import { deviceRun, deviceStatus, hasNativeDevice, screenshotShowcase } from "./device";
import {
  deleteProjectPath,
  deleteSharedPath,
  formatFileList,
  listDir,
  listSharedDir,
  readProjectFile,
  readSharedFile,
  searchProjectFiles,
  sharedPath,
  writeProjectFile,
  writeSharedFile,
} from "./files";
import {
  githubCreateRepo,
  githubList,
  githubReadFile,
  githubRepos,
  githubUser,
  githubWriteFile,
} from "./github";
import { mcpAction, mcpServerList } from "./mcp";
import { parseMusicProvider, playSong, providerLabel, searchUrlFor, MUSIC_PROVIDERS } from "./music";
import { runPhoneAction } from "./phone";
import { httpFetch } from "./providers";
import type { Project, Settings, Showcase, ToolKind } from "./types";
import { uiBridge } from "./uiBridge";
import { errorText, hostOf, normalizeUrl } from "./util";
import { computerAction, mobileAdb } from "./sync";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolOutcome {
  label: string;
  tool: ToolKind;
  result: string;
  query?: string;
  sources?: Array<{ title: string; url: string }>;
  showcase?: Showcase;
  state?: "done" | "error";
}

export interface ToolContext {
  settings: Settings;
  /** True while the computer sync reached the computer recently. */
  connected: boolean;
  /** The project this chat works in, if any. */
  project?: Project;
  updateSettings: (patch: Partial<Settings>) => void;
  openSettings: () => void;
  signal?: AbortSignal;
}

export const TOOL_NAMES = [
  "browser",
  "phone",
  "music",
  "computer",
  "files",
  "github",
  "mcp",
  "mobile",
  "web_search",
  "web_fetch",
] as const;

function normalizeAction(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function toolKind(name: string): ToolKind {
  if (name === "browser") return "browser";
  if (name === "phone") return "phone";
  if (name === "music") return "music";
  if (name === "computer") return "computer";
  if (name === "files") return "files";
  if (name === "github") return "github";
  if (name === "mcp") return "mcp";
  if (name === "mobile") return "mobile";
  if (name === "web_search") return "search";
  return "web";
}

/** Short row label for a call, before it runs. */
export function toolLabel(call: ToolCall): string {
  const args = call.args ?? {};
  const action = normalizeAction(args.action);
  const short = (value: unknown, max = 40): string => {
    const text = String(value ?? "").replace(/\s+/g, " ").trim();
    return text.length > max ? `${text.slice(0, max)}…` : text;
  };
  switch (call.name) {
    case "browser": {
      if (action === "navigate" || action === "open" || action === "goto" || action === "go" || action === "visit") {
        return `Open ${hostOf(String(args.url ?? args.address ?? args.query ?? "page"))}`;
      }
      if (action === "snapshot" || action === "read" || action === "status") return "Read page";
      if (action === "click") return `Click ${short(args.text ?? args.label ?? args.ref ?? "control", 28)}`;
      if (action === "type") return `Type "${short(args.text, 24)}"`;
      if (action === "press") return `Press ${short(args.key ?? "Enter", 16)}`;
      if (action === "scroll") return `Scroll ${short(args.direction ?? "down", 10)}`;
      if (action === "back") return "Back";
      if (action === "forward") return "Forward";
      if (action === "reload") return "Reload page";
      if (action === "evaluate") return "Run page script";
      if (action === "steps") return `Browser steps (${Array.isArray(args.steps) ? args.steps.length : 0})`;
      return action ? `Browser: ${short(action, 24)}` : "Browser";
    }
    case "phone": {
      const map: Record<string, string> = {
        volume_up: "Volume up",
        volume_down: "Volume down",
        mute: "Mute",
        unmute: "Unmute",
        set_volume: "Set volume",
        volume: "Set volume",
        volume_status: "Volume level",
        screenshot: "Take screenshot",
        take_screenshot: "Take screenshot",
        capture_screen: "Take screenshot",
        flashlight: "Flashlight",
        torch: "Flashlight",
        brightness: "Set brightness",
        set_brightness: "Set brightness",
        vibrate: "Vibrate",
        haptic: "Vibrate",
        open_url: "Open link",
        open_link: "Open link",
        open_app: `Open ${short(args.app ?? args.name ?? "app", 20)}`,
        open_settings: `Open ${short(args.target ?? "settings", 16)} settings`,
        call: `Call ${short(args.number ?? args.to, 20)}`,
        dial: `Call ${short(args.number ?? args.to, 20)}`,
        sms: `Text ${short(args.number ?? args.to, 20)}`,
        text: `Text ${short(args.number ?? args.to, 20)}`,
        email: `Email ${short(args.to ?? args.email, 24)}`,
        mail: `Email ${short(args.to ?? args.email, 24)}`,
        maps: `Maps: ${short(args.query ?? args.place, 26)}`,
        clipboard_get: "Read clipboard",
        read_clipboard: "Read clipboard",
        clipboard_set: "Copy to clipboard",
        copy: "Copy to clipboard",
        speak: "Speak",
        say: "Speak",
        rotate: `Rotate ${short(args.orientation ?? args.mode ?? "screen", 12)}`,
        share: "Share",
        device_info: "Phone status",
        status: "Phone status",
        battery: "Phone status",
      };
      return map[action] ?? (action ? `Phone: ${short(action, 24)}` : "Phone");
    }
    case "music": {
      if (action === "provider" || action === "set_provider" || action === "get_provider") {
        return args.provider ? `Music provider: ${short(args.provider, 18)}` : "Music provider";
      }
      const provider = parseMusicProvider(args.provider);
      const query = short(args.query ?? args.song ?? args.text ?? args.q ?? "song", 34);
      return `${action === "search" ? "Search music" : "Play"} "${query}"${provider ? ` on ${providerLabel(provider)}` : ""}`;
    }
    case "computer": {
      const map: Record<string, string> = {
        volume_up: "Computer volume up",
        volume_down: "Computer volume down",
        mute: "Mute computer",
        unmute: "Unmute computer",
        screenshot: "Computer screenshot",
        open_url: "Open link on computer",
        play_pause: "Computer play/pause",
        next_song: "Computer next song",
        previous_song: "Computer previous song",
      };
      return map[action] ?? `Computer: ${short(action || "action", 24)}`;
    }
    case "files": {
      const map: Record<string, string> = {
        list: `List files${args.path ? ` in ${short(args.path, 24)}` : ""}`,
        read: `Read ${short(args.path ?? "file", 30)}`,
        write: `Write ${short(args.path ?? "file", 30)}`,
        delete: `Delete ${short(args.path ?? "file", 30)}`,
        search: `Search files: ${short(args.query, 28)}`,
        media: "List photos and videos",
        info: "Project files",
      };
      return map[action] ?? "Files";
    }
    case "github": {
      const map: Record<string, string> = {
        repos: "List GitHub repos",
        user: "GitHub account",
        list: `GitHub folder ${short(args.path ?? "/", 24)}`,
        read: `GitHub read ${short(args.path ?? "file", 26)}`,
        write: `GitHub write ${short(args.path ?? "file", 26)}`,
        create_repo: `Create repo ${short(args.name, 24)}`,
      };
      return map[action] ?? (action ? `GitHub: ${short(action, 24)}` : "GitHub");
    }
    case "mcp": {
      if (action === "tools") return `MCP tools on ${short(args.server ?? "server", 22)}`;
      if (action === "call") return `MCP ${short(args.tool ?? "tool", 22)} on ${short(args.server ?? "server", 18)}`;
      return "MCP servers";
    }
    case "mobile": {
      const target = args.text ?? args.target ?? args.label;
      const map: Record<string, string> = {
        screen: "Read phone screen",
        get_screen: "Read phone screen",
        read_screen: "Read phone screen",
        screenshot: "Read phone screen",
        tap:
          args.index !== undefined && args.index !== null && String(args.index) !== ""
            ? `Tap [${short(args.index, 5)}]`
            : args.x !== undefined && args.y !== undefined
              ? `Tap ${short(args.x, 6)},${short(args.y, 6)}`
              : `Tap "${short(target, 24)}"`,
        tap_text: `Tap "${short(args.text ?? args.label, 24)}"`,
        long_press: `Long-press ${args.index !== undefined ? `[${short(args.index, 5)}]` : `${short(args.x, 6)},${short(args.y, 6)}`}`,
        type: `Type "${short(args.text ?? args.value, 22)}"`,
        swipe: `Swipe ${short(args.direction ?? "", 10)}`,
        scroll: `Scroll ${short(args.direction ?? "down", 10)}`,
        key: `Press ${short(args.key ?? args.name, 14)}`,
        press_key: `Press ${short(args.key, 14)}`,
        home: "Home screen",
        back: "Back",
        recents: "Recent apps",
        open_app: `Open ${short(args.app ?? args.package ?? args.name, 20)}`,
        open_uri: `Open ${short(args.uri ?? args.url, 24)}`,
        list_apps: "List installed apps",
        timer: "Notch timer",
        wait: "Wait",
        batch: `Phone steps (${Array.isArray(args.actions) ? args.actions.length : Array.isArray(args.steps) ? args.steps.length : 0})`,
      };
      return map[action] ?? (action ? `Phone screen: ${short(action, 22)}` : "Phone screen");
    }
    case "web_search":
      return `Search: ${short(args.query ?? args.q, 34)}`;
    case "web_fetch":
      return `Read ${hostOf(String(args.url ?? ""))}`;
    default:
      return call.name;
  }
}

function toolQuery(call: ToolCall): string | undefined {
  const args = call.args ?? {};
  if (call.name === "web_search") return String(args.query ?? args.q ?? "") || undefined;
  if (call.name === "browser" && (normalizeAction(args.action) === "navigate" || normalizeAction(args.action) === "open")) {
    return normalizeUrl(String(args.url ?? args.address ?? "")) ?? undefined;
  }
  return undefined;
}

/* ------------------------------------------------------------- browser */

async function browserOne(action: string, args: Record<string, unknown>): Promise<{ text: string; label?: string }> {
  const snapshotText = async (): Promise<string> => formatSnapshot(await browser.snapshot());

  if (action === "navigate" || action === "open" || action === "goto" || action === "go" || action === "visit") {
    const raw = String(args.url ?? args.address ?? args.query ?? "").trim();
    if (!raw) throw new Error("Give a URL to open.");
    const url = await browser.navigate(raw);
    return { text: await snapshotText(), label: `Open ${hostOf(url)}` };
  }
  if (action === "snapshot" || action === "read" || action === "status" || action === "" || action === "page") {
    return { text: await snapshotText() };
  }
  if (action === "click") {
    const ref = args.ref !== undefined && args.ref !== null ? String(args.ref) : undefined;
    const text = args.text ?? args.label;
    if (!ref && !text) throw new Error("Give a ref from the snapshot or the text of a control to click.");
    const clicked = await browser.click({ ref, text: text !== undefined ? String(text) : undefined });
    return { text: `Clicked "${clicked}".\n\n${await snapshotText()}` };
  }
  if (action === "type" || action === "fill" || action === "enter_text") {
    const ref = args.ref !== undefined && args.ref !== null ? String(args.ref) : undefined;
    const text = String(args.text ?? args.value ?? "");
    if (!ref && !args.selector) throw new Error("Give the ref of the field from the snapshot.");
    const result = await browser.type({
      ref,
      selector: args.selector ? String(args.selector) : undefined,
      text,
      submit: Boolean(args.submit || args.enter),
    });
    return {
      text: `Typed "${result.typed}"${result.submitted ? " and submitted" : ""}.\n\n${await snapshotText()}`,
    };
  }
  if (action === "press" || action === "key") {
    const key = String(args.key ?? "Enter");
    await browser.press(key);
    return { text: `Pressed ${key}.\n\n${await snapshotText()}` };
  }
  if (action === "scroll") {
    const result = await browser.scroll({
      direction: args.direction ? String(args.direction) : "down",
      pixels: args.pixels !== undefined ? Number(args.pixels) : undefined,
    });
    return {
      text: `Scrolled to ${result.scrollY} of ${result.scrollHeight}px.\n\n${await snapshotText()}`,
    };
  }
  if (action === "back") {
    await browser.back();
    return { text: `Went back.\n\n${await snapshotText()}` };
  }
  if (action === "forward") {
    await browser.forward();
    return { text: `Went forward.\n\n${await snapshotText()}` };
  }
  if (action === "reload" || action === "refresh") {
    await browser.reload();
    return { text: `Reloaded.\n\n${await snapshotText()}` };
  }
  if (action === "evaluate" || action === "eval" || action === "execute" || action === "script") {
    const code = String(args.code ?? args.script ?? "").trim();
    if (!code) throw new Error("Give the JavaScript to run in the page.");
    const value = await browser.evaluate(code);
    let output: string;
    if (typeof value === "string") output = value;
    else {
      try {
        output = JSON.stringify(value, null, 2) ?? String(value);
      } catch {
        output = String(value);
      }
    }
    return { text: `Page script result:\n${output.slice(0, 7000)}` };
  }
  throw new Error(
    `Unknown browser action "${action}". Actions: navigate, snapshot, click, type, press, scroll, back, forward, reload, evaluate, steps.`,
  );
}

async function runBrowserTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = normalizeAction(args.action ?? (args.url ? "navigate" : "snapshot"));
  uiBridge.requestMode("browser");

  if (action === "steps" && Array.isArray(args.steps)) {
    const steps = args.steps as Array<Record<string, unknown>>;
    const pieces: string[] = [];
    let label = toolLabel(call);
    for (let index = 0; index < steps.length && index < 12; index += 1) {
      const step = steps[index] ?? {};
      const stepAction = normalizeAction(step.action ?? (step.url ? "navigate" : step.ref ? "click" : step.text ? "type" : "snapshot"));
      if (ctx.signal?.aborted) break;
      try {
        const done = await browserOne(stepAction, step);
        if (done.label) label = done.label;
        pieces.push(`Step ${index + 1} (${stepAction}): ${done.text}`);
      } catch (error) {
        pieces.push(`Step ${index + 1} (${stepAction}) failed: ${errorText(error)}`);
        break;
      }
    }
    const final = await browser.snapshot().catch(() => null);
    return {
      label: toolLabel(call),
      tool: "browser",
      result: `${pieces.join("\n\n")}\n\nCurrent page:\n${final ? formatSnapshot(final) : "Could not read the page."}`.slice(0, 14000),
      query: toolQuery(call),
    };
  }

  try {
    const done = await browserOne(action, args);
    const outcomeLabel = done.label ?? toolLabel(call);
    return { label: outcomeLabel, tool: "browser", result: done.text, query: toolQuery(call) };
  } catch (error) {
    return {
      label: toolLabel(call),
      tool: "browser",
      result: `Browser error: ${errorText(error)}`,
      query: toolQuery(call),
      state: "error",
    };
  }
}

/* ----------------------------------------------------------- web tools */

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&nbsp;/g, " ");
}

function stripHtml(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function htmlToText(html: string): string {
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");
  text = text.replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi, "\n");
  text = text.replace(/<[^>]*>/g, " ");
  text = decodeEntities(text);
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeResultHref(href: string): string {
  let value = href.trim();
  if (value.startsWith("//")) value = `https:${value}`;
  try {
    const url = new URL(value);
    const target = url.searchParams.get("uddg");
    if (target) return decodeURIComponent(target);
  } catch {
    /* plain link */
  }
  return value;
}

function parseSearchResults(html: string): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchor.exec(html)) && results.length < 7) {
    const attrs = match[1];
    if (!/result__a|result-link/i.test(attrs)) continue;
    const hrefMatch = /href\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!hrefMatch) continue;
    const url = decodeResultHref(hrefMatch[1]);
    if (!/^https?:\/\//i.test(url)) continue;
    const title = stripHtml(match[2]);
    if (!title) continue;
    const after = html.slice(match.index + match[0].length, match.index + match[0].length + 2500);
    const snippetMatch =
      /class=["'][^"']*result__snippet[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|td)>/i.exec(after) ??
      /class=["'][^"']*result-snippet[^"']*["'][^>]*>([\s\S]*?)<\/td>/i.exec(after);
    const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : "";
    if (results.some((item) => item.url === url)) continue;
    results.push({ title, url, snippet });
  }
  return results;
}

async function runWebSearch(call: ToolCall): Promise<ToolOutcome> {
  const query = String(call.args.query ?? call.args.q ?? call.args.text ?? "").trim();
  const label = toolLabel(call);
  if (!query) {
    return { label, tool: "search", result: "Give a search query.", state: "error" };
  }
  try {
    const headers = {
      "user-agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en-US,en;q=0.9",
    };
    let results: Array<{ title: string; url: string; snippet: string }> = [];
    for (const endpoint of [
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
      `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
    ]) {
      try {
        const response = await httpFetch(endpoint, { method: "GET", headers });
        if (!response.ok) continue;
        results = parseSearchResults(await response.text());
        if (results.length) break;
      } catch {
        /* try the next endpoint */
      }
    }
    if (!results.length) {
      return {
        label,
        tool: "search",
        query,
        result: `No search results were found for "${query}". Open a search page in the browser instead (browser navigate to https://duckduckgo.com/?q=${encodeURIComponent(query)}).`,
      };
    }
    const lines = results.map(
      (item, index) => `${index + 1}. ${item.title}\n   ${item.url}${item.snippet ? `\n   ${item.snippet}` : ""}`,
    );
    return {
      label,
      tool: "search",
      query,
      result: `Search results for "${query}":\n\n${lines.join("\n\n")}\n\nUse web_fetch or the browser to read a result.`,
      sources: results.map((item) => ({ title: item.title, url: item.url })),
    };
  } catch (error) {
    return { label, tool: "search", query, result: `The web search failed: ${errorText(error)}`, state: "error" };
  }
}

async function runWebFetch(call: ToolCall): Promise<ToolOutcome> {
  const label = toolLabel(call);
  const raw = String(call.args.url ?? "").trim();
  const target = normalizeUrl(raw);
  if (!target) {
    return { label, tool: "web", result: `"${raw}" is not a web address. Give a full https:// URL.`, state: "error" };
  }
  try {
    const response = await httpFetch(target, {
      method: "GET",
      headers: {
        "user-agent": "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
      },
    });
    if (!response.ok) throw new Error(`The page answered ${response.status}.`);
    const type = response.headers.get("content-type") ?? "";
    const body = await response.text();
    if (!/html/i.test(type) && !/^\s*<(!doctype|html)/i.test(body)) {
      return { label, tool: "web", query: target, result: `URL: ${target}\n\n${body.slice(0, 9000)}` };
    }
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body);
    const title = titleMatch ? stripHtml(titleMatch[1]) : "";
    const text = htmlToText(body);
    return {
      label: title ? `Read ${title.slice(0, 40)}` : label,
      tool: "web",
      query: target,
      result: `URL: ${target}\nTitle: ${title || "(no title)"}\n\n${text.slice(0, 9000)}${
        text.length > 9000 ? "\n\n(text was cut)" : ""
      }`,
    };
  } catch (error) {
    return {
      label,
      tool: "web",
      query: target,
      result: `Could not read ${target}: ${errorText(error)}`,
      state: "error",
    };
  }
}

/* -------------------------------------------------------------- music */

async function runMusicTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = normalizeAction(args.action ?? (args.provider && !args.query ? "provider" : "play"));
  if (action === "provider" || action === "set_provider" || action === "get_provider") {
    if (args.provider !== undefined && args.provider !== null && args.provider !== "") {
      const provider = parseMusicProvider(args.provider);
      if (!provider) {
        return {
          label: toolLabel(call),
          tool: "music",
          result: `Unknown provider "${String(args.provider)}". Use one of: ${MUSIC_PROVIDERS.join(", ")}.`,
          state: "error",
        };
      }
      ctx.updateSettings({ musicProvider: provider });
      return {
        label: `Music provider: ${providerLabel(provider)}`,
        tool: "music",
        result: `Music provider is now ${providerLabel(provider)}.`,
      };
    }
    return {
      label: "Music provider",
      tool: "music",
      result: `The music provider is ${providerLabel(ctx.settings.musicProvider)}.`,
    };
  }

  if (["pause", "resume", "play_pause", "next", "next_song", "previous", "previous_song", "stop"].includes(action)) {
    const key =
      action === "next" || action === "next_song"
        ? "media_next"
        : action === "previous" || action === "previous_song"
          ? "media_previous"
          : "media_play_pause";
    if (hasNativeDevice()) {
      const mediaAction =
        action === "next" || action === "next_song"
          ? "next"
          : action === "previous" || action === "previous_song"
            ? "previous"
            : action === "stop"
              ? "stop"
              : action === "pause"
                ? "pause"
                : action === "resume"
                  ? "resume"
                  : "play_pause";
      const out = await deviceRun("media", { action: mediaAction });
      if (out.ok) return { label: toolLabel(call), tool: "music", result: out.text, state: "done" };
    }
    if (ctx.connected && ctx.settings.screenAccess) {
      try {
        const answer = await mobileAdb(ctx.settings.sync, "key", { key });
        return {
          label: toolLabel(call),
          tool: "music",
          result: answer.text,
          state: answer.ok ? "done" : "error",
        };
      } catch (error) {
        return {
          label: toolLabel(call),
          tool: "music",
          result: `Could not send the media key to the phone: ${errorText(error)}`,
          state: "error",
        };
      }
    }
    return {
      label: toolLabel(call),
      tool: "music",
      result: `To pause or skip the song, use the music app's notification controls, or use the Lantas Android app (the APK) so Lantas can press the media keys itself. With Expo Go, pair with your computer and turn on Mobile control.`,
      state: "error",
    };
  }

  const provider = parseMusicProvider(args.provider) ?? ctx.settings.musicProvider;
  const query = String(args.query ?? args.song ?? args.text ?? args.q ?? "").trim();
  if (!query) {
    return {
      label: toolLabel(call),
      tool: "music",
      result: "Give the name of the song to play.",
      state: "error",
    };
  }
  if (action === "search") {
    const url = searchUrlFor(provider, query);
    return {
      label: toolLabel(call),
      tool: "music",
      query,
      result: `Open the ${providerLabel(provider)} search for "${query}": ${url}`,
    };
  }
  try {
    const played = await playSong(query, provider);
    if (played.hit) {
      return {
        label: `Play "${(played.hit.title || query).slice(0, 40)}"`,
        tool: "music",
        query,
        result: `Playing "${played.hit.title}"${played.hit.artist ? ` by ${played.hit.artist}` : ""} on ${played.label}. The song was opened in ${played.label}${
          played.opened ? "" : ", but the link could not be opened"
        }.`,
        state: played.opened ? "done" : "error",
      };
    }
    return {
      label: toolLabel(call),
      tool: "music",
      query,
      result: `Opened ${played.label} to play "${query}": ${played.url}${played.opened ? "" : " (the link could not be opened)"}.`,
      state: played.opened ? "done" : "error",
    };
  } catch (error) {
    return { label: toolLabel(call), tool: "music", query, result: `Could not play the song: ${errorText(error)}`, state: "error" };
  }
}

/* ----------------------------------------------------------- computer */

async function runComputerTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const label = toolLabel(call);
  const action = normalizeAction(call.args.action);
  if (!ctx.settings.sync.token) {
    return {
      label,
      tool: "computer",
      result: "This phone is not paired with the computer. In Settings → Computer on the phone, enter the address and pairing code printed by the phone server on the computer.",
      state: "error",
    };
  }
  if (!ctx.connected) {
    return {
      label,
      tool: "computer",
      result: "The computer is not reachable right now. The phone still works offline; try again when it is on the same Wi-Fi as the computer and the phone server is running.",
      state: "error",
    };
  }
  if (!action) {
    return { label, tool: "computer", result: "Give a computer action: volume_up, volume_down, mute, unmute, screenshot, open_url, play_pause, next_song, previous_song.", state: "error" };
  }
  try {
    const answer = await computerAction(ctx.settings.sync, action, call.args);
    return {
      label,
      tool: "computer",
      result: answer.text,
      showcase: answer.showcase,
      state: answer.ok ? "done" : "error",
    };
  } catch (error) {
    return { label, tool: "computer", result: `The computer action failed: ${errorText(error)}`, state: "error" };
  }
}

/* ---------------------------------------------------------------- phone */

const VOLUME_KEYS: Record<string, string> = {
  volume_up: "volume_up",
  volumeup: "volume_up",
  louder: "volume_up",
  volume_down: "volume_down",
  volumedown: "volume_down",
  quieter: "volume_down",
  mute: "mute",
  unmute: "unmute",
};

/** Phone actions, with real volume control through the computer's ADB link when it is set up. */
async function runPhoneTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = normalizeAction(args.action);
  const label = toolLabel(call);
  if (hasNativeDevice() && (VOLUME_KEYS[action] || action === "set_volume" || action === "volume" || action === "volume_status" || action === "get_volume")) {
    const key = VOLUME_KEYS[action];
    const mode =
      key === "volume_up"
        ? "up"
        : key === "volume_down"
          ? "down"
          : key === "mute"
            ? "mute"
            : key === "unmute"
              ? "unmute"
              : action === "volume_status" || action === "get_volume"
                ? "status"
                : "set";
    const raw = Number(args.level ?? args.value ?? args.percent);
    if (mode === "set" && !Number.isFinite(raw)) {
      return { label, tool: "phone", result: "Give a level from 0 to 100.", state: "error" };
    }
    const out = await deviceRun("volume", mode === "set" ? { mode, level: raw } : { mode });
    return { label, tool: "phone", result: out.text, state: out.ok ? "done" : "error" };
  }
  if ((VOLUME_KEYS[action] || action === "set_volume" || action === "volume") && ctx.connected && ctx.settings.screenAccess) {
    try {
      const key = VOLUME_KEYS[action];
      let answer;
      if (key) {
        answer = await mobileAdb(ctx.settings.sync, "key", { key });
      } else {
        const raw = Number(args.level ?? args.value ?? args.percent);
        if (!Number.isFinite(raw)) {
          return { label, tool: "phone", result: "Give a level from 0 to 100.", state: "error" };
        }
        answer = await mobileAdb(ctx.settings.sync, "volume_set", { level: Math.max(0, Math.min(100, raw)) });
      }
      if (answer.ok) {
        return { label, tool: "phone", result: answer.text, showcase: answer.showcase };
      }
      return { label, tool: "phone", result: answer.text, state: "error" };
    } catch (error) {
      return {
        label,
        tool: "phone",
        result: `Could not change the phone volume: ${errorText(error)}. Use the hardware volume keys, or try again when the phone is connected to the computer with Mobile control on.`,
        state: "error",
      };
    }
  }
  const result = await runPhoneAction(args);
  const failed = /^(Expo Go cannot|Unknown phone action|I do not know the app)/i.test(result.text);
  return {
    label,
    tool: "phone",
    result: result.text,
    showcase: result.showcase,
    state: result.showcase || !failed ? "done" : "error",
  };
}

/* ---------------------------------------------------------------- files */

async function runFilesTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = normalizeAction(args.action ?? (args.path && args.content !== undefined ? "write" : args.path ? "read" : "list"));
  const label = toolLabel(call);
  const project = ctx.project;
  const fail = (text: string): ToolOutcome => ({ label, tool: "files", result: text, state: "error" });
  if (!ctx.settings.fileAccess) {
    return fail("File access is off. Turn on File access in Settings → Permissions, then ask again.");
  }
  if (action === "media") {
    try {
      const permission = await MediaLibrary.requestPermissionsAsync();
      if (!permission.granted) return fail("Photos permission was not given. Allow it in Settings → Permissions.");
      const kind = String(args.kind ?? "photo").toLowerCase();
      const mediaType =
        kind === "video" ? MediaLibrary.MediaType.video : kind === "audio" ? MediaLibrary.MediaType.audio : MediaLibrary.MediaType.photo;
      const limit = Math.max(1, Math.min(30, Number(args.limit) || 12));
      const page = await MediaLibrary.getAssetsAsync({ first: limit, mediaType: [mediaType], sortBy: MediaLibrary.SortBy.creationTime });
      const rows = page.assets.map((asset, index) => `${index + 1}. ${asset.filename}${asset.duration ? ` (${Math.round(asset.duration)}s)` : ""} — ${asset.uri}`);
      return {
        label,
        tool: "files",
        result: rows.length ? `Recent ${kind}s (${page.totalCount} total):\n${rows.join("\n")}` : `No ${kind}s were found on the phone.`,
      };
    } catch (error) {
      return fail(`Could not list media: ${errorText(error)}`);
    }
  }
  // Phone storage: /sdcard/... and /storage/emulated/0/... are real files in
  // Downloads, Documents, DCIM and so on. They need All files access in the APK.
  const rawPath = String(args.path ?? args.file ?? "");
  let wantsShared = false;
  try {
    wantsShared = sharedPath(rawPath) !== null;
  } catch (error) {
    return fail(errorText(error));
  }
  if (wantsShared && ["list", "read", "open", "write", "create", "edit", "delete", "remove"].includes(action)) {
    if (!hasNativeDevice()) {
      return fail("Reading and writing phone storage needs the Lantas Android app (the APK). In Expo Go, files live in the open project folder.");
    }
    const status = await deviceStatus();
    if (!status.allFiles) {
      return fail(
        "All files access is off. Open Settings → Permissions → All files access, turn it on for Lantas, then ask again.",
      );
    }
    try {
      switch (action) {
        case "list": {
          const rows = listSharedDir(rawPath);
          const shown = String(args.path ?? rawPath);
          return {
            label,
            tool: "files",
            result: `Phone storage ${shown} (${rows.length}):\n${rows.map((row) => `${row.kind === "dir" ? "[dir] " : "      "}${row.path}${row.size !== undefined ? ` (${row.size} bytes)` : ""}`).join("\n") || "(empty folder)"}`,
            showcase: {
              kind: "files",
              title: shown && shown !== "" ? shown : "/sdcard",
              files: rows.slice(0, 40).map((row) => ({ path: row.path, name: row.name, kind: row.kind, size: row.size })),
              total: rows.length,
            },
          };
        }
        case "read":
        case "open": {
          const text = await readSharedFile(rawPath);
          return { label, tool: "files", result: `${rawPath}:\n\n${text}` };
        }
        case "write":
        case "create":
        case "edit": {
          const content = String(args.content ?? args.text ?? "");
          const done = await writeSharedFile(rawPath, content);
          return { label: `Write ${done.path.slice(0, 32)}`, tool: "files", result: `Saved ${done.path} on the phone (${done.bytes} characters).` };
        }
        case "delete":
        case "remove":
          return { label, tool: "files", result: deleteSharedPath(rawPath) };
      }
    } catch (error) {
      return fail(`Files error: ${errorText(error)}`);
    }
  }
  if (!project) {
    return fail("No project is open. Open the sidebar, tap Projects, and pick or create a project first.");
  }
  try {
    switch (action) {
      case "list": {
        const rel = String(args.path ?? "");
        const rows = listDir(project.id, rel);
        return {
          label,
          tool: "files",
          result: formatFileList(project.id, rel, rows),
          showcase: {
            kind: "files",
            title: project.name,
            files: rows.slice(0, 40).map((row) => ({ path: row.path, name: row.name, kind: row.kind, size: row.size })),
            total: rows.length,
          },
        };
      }
      case "read":
      case "open": {
        const path = String(args.path ?? args.file ?? "");
        const text = await readProjectFile(project.id, path);
        return { label, tool: "files", result: `${path} in ${project.name}:\n\n${text}` };
      }
      case "write":
      case "create":
      case "edit": {
        const path = String(args.path ?? args.file ?? "");
        const content = String(args.content ?? args.text ?? "");
        const done = await writeProjectFile(project.id, path, content);
        return {
          label: `Write ${done.path.slice(0, 32)}`,
          tool: "files",
          result: `Saved ${done.path} in ${project.name} (${done.bytes} characters).${project.githubRepo ? ` It is on the phone only until you push it to GitHub (${project.githubRepo}).` : ""}`,
        };
      }
      case "delete":
      case "remove": {
        const path = String(args.path ?? args.file ?? "");
        return { label, tool: "files", result: deleteProjectPath(project.id, path) };
      }
      case "search":
      case "find":
      case "grep": {
        const query = String(args.query ?? args.text ?? "");
        const hits = await searchProjectFiles(project.id, query);
        return {
          label,
          tool: "files",
          result: hits.length
            ? `Matches for "${query}" in ${project.name}:\n${hits.join("\n")}`
            : `No matches for "${query}" in ${project.name}.`,
        };
      }
      case "info":
      case "project": {
        const rows = listDir(project.id, "");
        return {
          label,
          tool: "files",
          result: `Project: ${project.name}\nFolder: projects/${project.id}\nGitHub: ${project.githubRepo ? `${project.githubRepo} (${project.githubBranch || "default branch"})` : "not linked"}\nTop level: ${rows.map((row) => row.name).join(", ") || "empty"}`,
        };
      }
      default:
        return fail(`Unknown files action "${action}". Actions: list, read, write, delete, search, media, info.`);
    }
  } catch (error) {
    return fail(`Files error: ${errorText(error)}`);
  }
}

/* --------------------------------------------------------------- github */

async function runGithubTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = normalizeAction(
    args.action ?? (args.content !== undefined ? "write" : args.name && !args.path && !args.repo ? "create_repo" : args.path ? "read" : "repos"),
  );
  const label = toolLabel(call);
  const fail = (text: string): ToolOutcome => ({ label, tool: "github", result: text, state: "error" });
  const token = ctx.settings.githubToken;
  if (!token) {
    return fail("GitHub is not connected. Open Settings → Integrations, paste a GitHub token and connect it.");
  }
  const repo = String(args.repo ?? ctx.project?.githubRepo ?? "").trim();
  try {
    switch (action) {
      case "repos":
      case "list_repos": {
        const repos = await githubRepos(token);
        return {
          label: `GitHub repos (${repos.length})`,
          tool: "github",
          result: repos.length
            ? `Your GitHub repos:\n${repos.map((item) => `- ${item.full_name}${item.private ? " (private)" : ""} · ${item.default_branch}${item.description ? ` · ${item.description}` : ""}`).join("\n")}`
            : "No GitHub repos were found for this token.",
        };
      }
      case "user":
      case "account": {
        const user = await githubUser(token);
        return { label: `GitHub: ${user.login}`, tool: "github", result: `Connected as ${user.login}${user.name ? ` (${user.name})` : ""}.` };
      }
      case "create_repo": {
        const created = await githubCreateRepo(token, String(args.name ?? ""), Boolean(args.private));
        return {
          label: `Created ${created.full_name}`,
          tool: "github",
          result: `Created GitHub repo ${created.full_name} (${created.private ? "private" : "public"}). Link it to a project in Projects so files can go there.`,
        };
      }
      default:
        break;
    }
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      return fail("No GitHub repo is linked to this project. Give repo as owner/name, or link one in Projects.");
    }
    const branch = args.branch ? String(args.branch) : ctx.project?.githubRepo === repo ? ctx.project?.githubBranch : undefined;
    switch (action) {
      case "files":
      case "ls":
      case "dir": {
        const rows = await githubList(token, repo, String(args.path ?? ""), branch || undefined);
        return {
          label,
          tool: "github",
          result: `${repo}/${String(args.path ?? "").replace(/^\/+|\/+$/g, "")}\n${rows.map((row) => `${row.type === "dir" ? "[dir] " : "      "}${row.path}${row.size !== undefined ? ` (${row.size} bytes)` : ""}`).join("\n") || "(empty folder)"}`,
        };
      }
      case "read":
      case "read_file": {
        const file = await githubReadFile(token, repo, String(args.path ?? ""), branch || undefined);
        return { label, tool: "github", result: `${repo}/${file.path} (sha ${file.sha.slice(0, 7)}):\n\n${file.content.slice(0, 60000)}` };
      }
      case "write":
      case "write_file":
      case "commit": {
        const path = String(args.path ?? "");
        const content = String(args.content ?? args.text ?? "");
        const done = await githubWriteFile(token, repo, path, content, String(args.message ?? `Update ${path} from Lantas`), branch || undefined);
        return { label, tool: "github", result: `Committed ${repo}/${done.path} to GitHub (sha ${done.sha.slice(0, 7)}).` };
      }
      default:
        return fail(`Unknown github action "${action}". Actions: repos, user, create_repo, list, read, write.`);
    }
  } catch (error) {
    return fail(`GitHub error: ${errorText(error)}`);
  }
}

/* ------------------------------------------------------------------ mcp */

async function runMcpTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = normalizeAction(args.action ?? "list");
  const label = toolLabel(call);
  if (action === "list" || action === "servers") {
    return { label, tool: "mcp", result: mcpServerList(ctx.settings.mcpServers) };
  }
  if (!ctx.connected) {
    return {
      label,
      tool: "mcp",
      result: "MCP servers run through the Lantas computer link. Pair with your computer and make sure it is reachable.",
      state: "error",
    };
  }
  const server = String(args.server ?? args.name ?? "").trim();
  if (!server) {
    return { label, tool: "mcp", result: "Say which MCP server to use. Call mcp with action list to see them.", state: "error" };
  }
  try {
    const answer =
      action === "tools" || action === "list_tools"
        ? await mcpAction(ctx.settings.sync, "tools", { server })
        : await mcpAction(ctx.settings.sync, "call", {
            server,
            tool: String(args.tool ?? args.name ?? ""),
            arguments: args.arguments && typeof args.arguments === "object" ? args.arguments : args.args ?? {},
          });
    return { label, tool: "mcp", result: answer.text, state: answer.ok ? "done" : "error" };
  } catch (error) {
    return { label, tool: "mcp", result: `MCP error: ${errorText(error)}`, state: "error" };
  }
}

/* ----------------------------------------------------- mobile screen use */

type MobileOut = { ok: boolean; text: string; showcase?: Showcase };

const MOBILE_ACTION_ALIASES: Record<string, string> = {
  screen: "screen",
  screenshot: "screen",
  read_screen: "screen",
  get_screen: "screen",
  read: "screen",
  tap: "tap",
  click: "tap",
  tap_text: "tap_text",
  click_text: "tap_text",
  type: "type",
  type_text: "type",
  fill: "type",
  input: "type",
  swipe: "swipe",
  scroll: "scroll",
  long_press: "long_press",
  longpress: "long_press",
  long_click: "long_press",
  hold: "long_press",
  key: "key",
  press_key: "key",
  press: "key",
  home: "key",
  back: "key",
  recents: "key",
  notifications: "key",
  open_app: "open_app",
  launch: "open_app",
  app: "open_app",
  open_uri: "open_uri",
  open_url: "open_uri",
  open_link: "open_uri",
  uri: "open_uri",
  list_apps: "list_apps",
  apps: "list_apps",
  installed_apps: "list_apps",
  wait: "wait",
  sleep: "wait",
  timer: "timer",
  timers: "timer",
  countdown: "timer",
  batch: "batch",
  steps: "batch",
};

function mobileAction(raw: unknown): string {
  const key = normalizeAction(raw);
  return MOBILE_ACTION_ALIASES[key] ?? key;
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Mobile control, in the spirit of OpenPhoneUse (MIT): read the screen, decide
 * one step, act, then read the new screen. The Lantas APK does this on the
 * phone with Android's accessibility service (numbered elements, index taps,
 * batch steps). In Expo Go the computer's ADB link does the steps instead.
 * Every action that changes the screen returns the fresh screen, so weak
 * models always see what happened without an extra call.
 */
async function runMobileTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const args = call.args ?? {};
  const action = mobileAction(args.action ?? args.op ?? args.command ?? args.operation ?? "screen");
  const label = toolLabel(call);
  const fail = (text: string): ToolOutcome => ({ label, tool: "mobile", result: text, state: "error" });
  if (!ctx.settings.screenAccess) return fail("Mobile control is off. Turn it on in Settings → Mobile control.");

  const native = hasNativeDevice();
  let useNative = false;
  if (native) {
    const status = await deviceStatus();
    if (status.accessibility) useNative = true;
  }
  const useAdb = !useNative && ctx.connected;
  if (!useNative && !useAdb) {
    if (native) {
      return fail(
        "Android's accessibility service for Lantas is off. Open Settings → Mobile control → Turn on accessibility, then try again.",
      );
    }
    return fail(
      "Mobile screen control needs the Lantas Android app (the APK) with Android's accessibility service, or the computer link with ADB. In Expo Go, pair with your computer and turn on Mobile control.",
    );
  }

  const callNative = async (name: string, a: Record<string, unknown>): Promise<MobileOut> => {
    switch (name) {
      case "screen": {
        const out = await deviceRun("screen", { screenshot: a.screenshot !== false });
        return { ok: out.ok, text: out.text, showcase: out.screenshot ? screenshotShowcase(out.screenshot) : undefined };
      }
      case "tap": {
        if (hasValue(a.index)) {
          const out = await deviceRun("tap", { index: Number(a.index) });
          return { ok: out.ok, text: out.text };
        }
        if (hasValue(a.x) && hasValue(a.y) && Number.isFinite(Number(a.x)) && Number.isFinite(Number(a.y))) {
          const out = await deviceRun("tap", { x: Number(a.x), y: Number(a.y) });
          return { ok: out.ok, text: out.text };
        }
        const text = a.text ?? a.label ?? a.target ?? a.name;
        if (hasValue(text)) {
          const out = await deviceRun("tap_text", { text: String(text) });
          return { ok: out.ok, text: out.text };
        }
        return { ok: false, text: "tap needs index, x and y, or the text of the control." };
      }
      case "tap_text": {
        const text = String(a.text ?? a.label ?? a.target ?? "").trim();
        if (!text) return { ok: false, text: "Give the text of the control to tap." };
        const out = await deviceRun("tap_text", { text });
        return { ok: out.ok, text: out.text };
      }
      case "long_press": {
        if (hasValue(a.index)) {
          const out = await deviceRun("long_press", { index: Number(a.index) });
          return { ok: out.ok, text: out.text };
        }
        if (hasValue(a.x) && hasValue(a.y)) {
          const out = await deviceRun("long_press", { x: Number(a.x), y: Number(a.y) });
          return { ok: out.ok, text: out.text };
        }
        return { ok: false, text: "long_press needs index, or x and y." };
      }
      case "type": {
        const text = String(a.text ?? a.value ?? a.content ?? "");
        if (!text) return { ok: false, text: "Give the text to type." };
        const out = await deviceRun("type", {
          text,
          ...(hasValue(a.index) ? { index: Number(a.index) } : {}),
          submit: Boolean(a.submit || a.enter),
        });
        return { ok: out.ok, text: out.text };
      }
      case "swipe": {
        const out = await deviceRun("swipe", {
          direction: String(a.direction ?? "up"),
          x1: hasValue(a.x1) ? Number(a.x1) : undefined,
          y1: hasValue(a.y1) ? Number(a.y1) : undefined,
          x2: hasValue(a.x2) ? Number(a.x2) : undefined,
          y2: hasValue(a.y2) ? Number(a.y2) : undefined,
          duration: hasValue(a.duration) ? Number(a.duration) : hasValue(a.duration_ms) ? Number(a.duration_ms) : undefined,
        });
        return { ok: out.ok, text: out.text };
      }
      case "scroll": {
        const out = await deviceRun("scroll", {
          direction: String(a.direction ?? "down"),
          ...(hasValue(a.index) ? { index: Number(a.index) } : {}),
        });
        return { ok: out.ok, text: out.text };
      }
      case "key": {
        let key = String(a.key ?? a.name ?? a.action ?? "enter")
          .toLowerCase()
          .replace(/[\s-]+/g, "_");
        if (["key", "press", "press_key"].includes(key)) key = "enter";
        const out = await deviceRun("key", { key });
        return { ok: out.ok, text: out.text };
      }
      case "open_app": {
        const app = String(a.app ?? a.name ?? a.package ?? "").trim();
        if (!app) return { ok: false, text: "Say which app to open." };
        const out = await deviceRun("open_app", { app, package: hasValue(a.package) ? String(a.package) : "" });
        return { ok: out.ok, text: out.text };
      }
      case "open_uri": {
        const uri = String(a.uri ?? a.url ?? a.target ?? "").trim();
        if (!uri) return { ok: false, text: "Give a link, an intent: link or a settings action." };
        const out = await deviceRun("open_uri", { uri });
        return { ok: out.ok, text: out.text };
      }
      case "list_apps": {
        const out = await deviceRun("list_apps", { query: String(a.query ?? "") });
        return { ok: out.ok, text: out.text };
      }
      case "wait": {
        const ms = Math.max(0, Math.min(5000, Number(a.ms ?? 800) || 800));
        const out = await deviceRun("wait", { ms });
        return { ok: out.ok, text: out.text };
      }
      case "timer": {
        const out = await deviceRun("timer", {
          action: String(a.action ?? "start"),
          ...(hasValue(a.minutes) ? { minutes: Number(a.minutes) } : {}),
          ...(hasValue(a.seconds) ? { seconds: Number(a.seconds) } : {}),
        });
        return { ok: out.ok, text: out.text };
      }
      default:
        return { ok: false, text: `Unknown mobile action "${name}".` };
    }
  };

  const callAdb = async (name: string, a: Record<string, unknown>): Promise<MobileOut> => {
    try {
      if (name === "screen") {
        const done = await mobileAdb(ctx.settings.sync, "screen", {});
        return { ok: done.ok, text: done.text, showcase: done.showcase };
      }
      if (name === "tap") {
        if (hasValue(a.index)) {
          return { ok: false, text: "Acting on element numbers needs the Lantas Android app (the APK). Use tap with text or x,y." };
        }
        if (hasValue(a.x) && hasValue(a.y)) {
          const done = await mobileAdb(ctx.settings.sync, "tap", { x: Number(a.x), y: Number(a.y) });
          return { ok: done.ok, text: done.text };
        }
        const text = a.text ?? a.label ?? a.target ?? a.name;
        if (hasValue(text)) {
          const done = await mobileAdb(ctx.settings.sync, "tap_text", { text: String(text) });
          return { ok: done.ok, text: done.text };
        }
        return { ok: false, text: "tap needs x and y, or the text of the control." };
      }
      if (name === "tap_text") {
        const text = String(a.text ?? a.label ?? a.target ?? "").trim();
        if (!text) return { ok: false, text: "Give the text of the control to tap." };
        const done = await mobileAdb(ctx.settings.sync, "tap_text", { text });
        return { ok: done.ok, text: done.text };
      }
      if (name === "type") {
        const text = String(a.text ?? a.value ?? "");
        if (!text) return { ok: false, text: "Give the text to type." };
        const done = await mobileAdb(ctx.settings.sync, "type", { text });
        return { ok: done.ok, text: done.text };
      }
      if (name === "swipe" || name === "scroll") {
        let direction = String(a.direction ?? (name === "scroll" ? "down" : "up"));
        if (name === "scroll") direction = direction === "down" ? "up" : direction === "up" ? "down" : direction;
        const done = await mobileAdb(ctx.settings.sync, "swipe", {
          direction,
          x1: hasValue(a.x1) ? Number(a.x1) : undefined,
          y1: hasValue(a.y1) ? Number(a.y1) : undefined,
          x2: hasValue(a.x2) ? Number(a.x2) : undefined,
          y2: hasValue(a.y2) ? Number(a.y2) : undefined,
          duration: hasValue(a.duration) ? Number(a.duration) : undefined,
        });
        return { ok: done.ok, text: done.text };
      }
      if (name === "key") {
        let key = String(a.key ?? a.name ?? a.action ?? "enter")
          .toLowerCase()
          .replace(/[\s-]+/g, "_");
        if (["key", "press", "press_key"].includes(key)) key = "enter";
        const done = await mobileAdb(ctx.settings.sync, "key", { key });
        return { ok: done.ok, text: done.text };
      }
      if (name === "open_app") {
        const app = String(a.app ?? a.name ?? a.package ?? "").trim();
        if (!app) return { ok: false, text: "Say which app to open." };
        const done = await mobileAdb(ctx.settings.sync, "open_app", {
          app,
          package: hasValue(a.package) ? String(a.package) : "",
        });
        return { ok: done.ok, text: done.text };
      }
      if (name === "wait") {
        const ms = Math.max(0, Math.min(5000, Number(a.ms ?? 800) || 800));
        const done = await mobileAdb(ctx.settings.sync, "wait", { ms });
        return { ok: done.ok, text: done.text };
      }
      if (name === "open_uri") {
        return { ok: false, text: "open_uri needs the Lantas Android app (the APK). In Expo Go use the phone tool action open_url." };
      }
      if (name === "list_apps") {
        return { ok: false, text: "Listing apps needs the Lantas Android app (the APK). Try open_app with the app name." };
      }
      if (name === "long_press") {
        return { ok: false, text: "Long-press needs the Lantas Android app (the APK)." };
      }
      if (name === "timer") {
        return { ok: false, text: "Timers need the Lantas Android app (the APK) with the notch overlay on." };
      }
      return { ok: false, text: `Unknown mobile action "${name}".` };
    } catch (error) {
      return { ok: false, text: `Mobile screen control failed: ${errorText(error)}` };
    }
  };

  const run = useNative ? callNative : callAdb;

  const freshScreen = async (): Promise<string> => {
    try {
      if (useNative) {
        const out = await deviceRun("screen", { screenshot: false });
        return out.ok ? out.text : "";
      }
      const out = await mobileAdb(ctx.settings.sync, "screen", {});
      return out.ok ? out.text : "";
    } catch {
      return "";
    }
  };

  const settleFor = (name: string): number => {
    if (name === "open_app" || name === "open_uri") return 950;
    if (name === "type" || name === "key") return 600;
    if (name === "scroll" || name === "swipe") return 450;
    return 420;
  };

  if (action === "batch") {
    const list = Array.isArray(args.actions) ? args.actions : Array.isArray(args.steps) ? args.steps : [];
    if (!list.length) return fail("batch needs an actions list.");
    const pieces: string[] = [];
    let allOk = true;
    for (let i = 0; i < list.length && i < 10; i += 1) {
      if (ctx.signal?.aborted) break;
      const raw = (list[i] ?? {}) as Record<string, unknown>;
      const nested =
        raw.args && typeof raw.args === "object" && !Array.isArray(raw.args) ? (raw.args as Record<string, unknown>) : {};
      const stepArgs: Record<string, unknown> = { ...nested };
      for (const [key, value] of Object.entries(raw)) {
        if (!["action", "tool", "name", "args"].includes(key)) stepArgs[key] = value;
      }
      const guessed =
        raw.action ??
        raw.tool ??
        raw.name ??
        (hasValue(raw.x) ? "tap" : hasValue(raw.app) ? "open_app" : hasValue(raw.text) ? "tap" : "wait");
      const stepAct = mobileAction(guessed);
      let result: MobileOut;
      if (stepAct === "batch") {
        result = { ok: false, text: "batch cannot contain batch." };
      } else if (stepAct === "screen") {
        result = await run("screen", { screenshot: false });
      } else if (
        (stepAct === "tap" || stepAct === "tap_text") &&
        !hasValue(stepArgs.index) &&
        !(hasValue(stepArgs.x) && hasValue(stepArgs.y))
      ) {
        const target = String(stepArgs.text ?? stepArgs.target ?? stepArgs.label ?? "").trim();
        if (!target) {
          result = { ok: false, text: "tap needs index, x and y, or target." };
        } else {
          result = { ok: false, text: "No control found." };
          for (let attempt = 0; attempt < 6; attempt += 1) {
            result = await run("tap_text", { text: target });
            if (result.ok) break;
            await delay(350);
          }
        }
      } else if (stepAct === "type" && hasValue(stepArgs.target) && !hasValue(stepArgs.index)) {
        const target = String(stepArgs.target).trim();
        const value = String(stepArgs.text ?? stepArgs.value ?? "");
        let found: MobileOut = { ok: false, text: "Field not found." };
        for (let attempt = 0; attempt < 6; attempt += 1) {
          found = await run("tap_text", { text: target });
          if (found.ok) break;
          await delay(350);
        }
        if (!found.ok) {
          result = { ok: false, text: `Could not find the field "${target}".` };
        } else {
          result = await run("type", { text: value, submit: stepArgs.submit || stepArgs.enter });
        }
      } else if (stepAct === "wait") {
        const waitOut = await run("wait", stepArgs);
        result = { ok: true, text: waitOut.text };
      } else {
        result = await run(stepAct, stepArgs);
      }
      pieces.push(`Step ${i + 1} (${stepAct}): ${result.text}`);
      if (!result.ok) {
        allOk = false;
        break;
      }
      if (stepAct !== "wait" && stepAct !== "screen") await delay(settleFor(stepAct));
    }
    if (allOk) await delay(400);
    const screen = await freshScreen();
    return {
      label: toolLabel(call),
      tool: "mobile",
      result: `${pieces.join("\n")}${screen ? `\n\nCurrent screen:\n${screen}` : ""}`.trim(),
      state: allOk ? "done" : "error",
    };
  }

  const result = await run(action, args);
  const mutates = ["tap", "tap_text", "long_press", "type", "swipe", "scroll", "key", "open_app", "open_uri"].includes(action);
  if (!mutates) {
    if (!result.ok && action !== "screen") {
      return { label, tool: "mobile", result: result.text, state: "error" };
    }
    return {
      label: toolLabel(call),
      tool: "mobile",
      result: result.text,
      showcase: result.showcase,
      state: result.ok ? "done" : "error",
    };
  }
  if (result.ok) await delay(settleFor(action));
  const screen = await freshScreen();
  return {
    label: toolLabel(call),
    tool: "mobile",
    result: `${result.text}${screen ? `\n\nCurrent screen:\n${screen}` : ""}`,
    showcase: result.showcase,
    state: result.ok ? "done" : "error",
  };
}

/* --------------------------------------------------------------- entry */

export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<ToolOutcome> {
  const name = String(call.name ?? "").toLowerCase();
  try {
    if (name === "browser") return await runBrowserTool(call, ctx);
    if (name === "phone") return await runPhoneTool(call, ctx);
    if (name === "files") return await runFilesTool(call, ctx);
    if (name === "github") return await runGithubTool(call, ctx);
    if (name === "mcp") return await runMcpTool(call, ctx);
    if (name === "mobile") return await runMobileTool(call, ctx);
    if (name === "music") return await runMusicTool(call, ctx);
    if (name === "computer") return await runComputerTool(call, ctx);
    if (name === "web_search") return await runWebSearch(call);
    if (name === "web_fetch") return await runWebFetch(call);
    return { label: name || "tool", tool: "terminal", result: `Unknown tool "${name}". Available tools: ${TOOL_NAMES.join(", ")}.`, state: "error" };
  } catch (error) {
    return { label: toolLabel(call), tool: toolKind(name), result: `Tool error: ${errorText(error)}`, state: "error" };
  }
}
