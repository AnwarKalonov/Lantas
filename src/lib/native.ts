/** Tauri-only shell integration (window material). No-ops on the web. */
export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** The notch is a Mac feature; other desktop builds keep their own menu bars. */
export function isMacDesktop(): boolean {
  return (
    inTauri() &&
    typeof navigator !== "undefined" &&
    /Macintosh|Mac OS X/.test(navigator.userAgent)
  );
}

export interface ElBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

let lastNativeError = "";
let lastNativeOk = false;

/** The reason the last native call failed, for the diagnostics row. */
export function elLastError(): string {
  return lastNativeError;
}

async function command<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  lastNativeOk = false;
  if (!inTauri()) {
    lastNativeError = "This is the web preview, not the desktop build.";
    return null;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const value = await invoke<T>(name, args);
    lastNativeError = "";
    lastNativeOk = true;
    return value;
  } catch (error) {
    lastNativeError = error instanceof Error ? error.message : String(error);
    return null;
  }
}

/** Opens or reuses the Lantas Browser webview (a real browser engine). */
export async function elOpen(url: string, box: ElBox): Promise<boolean> {
  await command("el_open", { url, ...box });
  return lastNativeOk;
}

export async function elBounds(box: ElBox, zoom?: number): Promise<void> {
  await command("el_bounds", { ...box, zoom });
}

/** The click-through layer the assistant draws on. No-op outside the app. */
export async function overlayShow(): Promise<void> {
  await command("overlay_show", {});
}

export async function overlayHide(): Promise<void> {
  await command("overlay_hide", {});
}

/* ------------------------------------------------------------------ *
 * Notch
 * ------------------------------------------------------------------ */

export interface NotchMedia {
  app: string;
  playing: boolean;
  title: string;
  artist: string;
  position: number;
  duration: number;
  /** Spotify's album art URL; empty for Music and when nothing is playing. */
  artwork: string;
}

export interface NotchAgendaItem {
  id: string;
  kind: "event" | "reminder";
  title: string;
  /** Local ISO, e.g. "2026-12-06T09:30:00"; empty when unknown. */
  start: string;
  end: string;
  calendar: string;
  allDay: boolean;
  completed: boolean;
}

export interface NotchAgenda {
  items: NotchAgendaItem[];
  error: string | null;
}

export interface NotchWidgetFile {
  name: string;
  content: string;
}

export interface NotchStats {
  battery: number | null;
  charging: boolean;
  memoryUsed: number;
  memoryTotal: number;
  diskUsed: number;
  diskTotal: number;
  cpu: number;
  cores: number;
}

/** The physical camera housing, in points. Zero when the display has none. */
export interface NotchMetrics {
  notchWidth: number;
  topInset: number;
}

/** The real Mac behind the notch: name, model, chip, OS and uptime. */
export interface NotchSystemInfo {
  name: string;
  model: string;
  chip: string;
  os: string;
  /** Seconds since boot. */
  uptime: number;
}

/** One dropped or picked file, read from the real file system. */
export interface NotchShelfInfo {
  path: string;
  name: string;
  size: number;
  dir: boolean;
  /** Epoch milliseconds, 0 when the system does not report it. */
  added: number;
}

/** Hides or shows the top bar. No-op outside the desktop build. */
export async function notchSetEnabled(enabled: boolean): Promise<void> {
  await command("notch_set_enabled", { enabled });
}

/**
 * Copies Settings → Notch values into the notch helper's defaults and restarts
 * the helper app so the notch uses them. No-op outside macOS.
 */
export async function notchBoringApply(settings: unknown): Promise<void> {
  await command("notch_boring_apply", { settings });
}

/** What the notch helper is doing right now, for Settings → Notch. */
export interface NotchHelperStatus {
  running: boolean;
  binaryPresent: boolean;
  binary?: string | null;
  enabled: boolean;
  logPath?: string | null;
  logTail: string;
}

/**
 * Shows the notch right now, even while it is hidden for the front app or for
 * every app, and opens it. Returns false when the helper could not be reached.
 */
export async function notchReveal(): Promise<boolean> {
  if (!isMacDesktop()) return false;
  try {
    await command("notch_reveal", {});
    return true;
  } catch (error) {
    console.warn("notch_reveal failed", error);
    return false;
  }
}

/** Restarts the notch helper app and reveals the notch. */
export async function notchRestartHelper(): Promise<boolean> {
  if (!isMacDesktop()) return false;
  try {
    await command("notch_restart_helper", {});
    return true;
  } catch (error) {
    console.warn("notch_restart_helper failed", error);
    return false;
  }
}

/** Reads whether the notch helper is running, whether it ships in this build and its log. */
export async function notchHelperStatus(): Promise<NotchHelperStatus | null> {
  if (!isMacDesktop()) return null;
  try {
    return await command<NotchHelperStatus>("notch_helper_status", {});
  } catch {
    return null;
  }
}

/**
 * Shows a short bubble under the notch. While the notch is hidden for the
 * front app, this is the bubble that pops up for approvals, questions and a
 * finished turn. No-op outside macOS.
 */
export async function notchBubble(title: string, body: string): Promise<void> {
  if (!isMacDesktop()) return;
  try {
    await command("notch_bubble", { title, body });
  } catch {
    /* The bubble is best effort. */
  }
}

/**
 * Marks a finished turn inside the collapsed notch: the notch comes back with
 * a small "Done" line instead of a separate notification.
 */
export async function notchSetDone(text = "Done"): Promise<void> {
  if (!isMacDesktop()) return;
  try {
    await command("notch_set_done", { text });
  } catch {
    /* The done line is best effort. */
  }
}

/** Writes the approval bubble the notch helper draws with Send / Edit / X. */
export async function notchWriteApproval(bubble: unknown): Promise<void> {
  if (!isMacDesktop()) return;
  try {
    await command("notch_write_approval", { bubble });
  } catch {
    /* The in-app card still asks. */
  }
}

/** Removes the approval bubble and any answer the helper wrote. */
export async function notchClearApproval(): Promise<void> {
  if (!isMacDesktop()) return;
  try {
    await command("notch_clear_approval", {});
  } catch {
    /* Nothing to clear. */
  }
}

export interface NotchApprovalAnswer {
  id?: string;
  approved?: boolean;
  fields?: Record<string, string>;
  at?: number;
}

/** Takes the notch helper's answer to the approval bubble, once. */
export async function notchTakeApprovalResponse(): Promise<NotchApprovalAnswer | null> {
  if (!isMacDesktop()) return null;
  try {
    return (await command<NotchApprovalAnswer | null>("notch_take_approval_response", {})) ?? null;
  } catch {
    return null;
  }
}

/**
 * Sends the live notch state to the helper's Coucou tab: agents with their
 * steps, changed files and diffs, plus the chosen Lantas character and the
 * Characters switch. The helper reads it from ~/.lantas/notch/bridge.json.
 * No-op outside macOS.
 */
export async function notchBridgePush(state: unknown): Promise<void> {
  if (!isMacDesktop()) return;
  try {
    await command("notch_bridge_push", { state });
  } catch {
    /* The helper bridge is best effort. */
  }
}

/** Re-registers the global shortcut that opens the side chat. False when the system rejects it. */
export async function notchSetShortcut(shortcut: string): Promise<boolean> {
  await command("notch_set_shortcut", { shortcut });
  return lastNativeOk;
}

/**
 * Re-registers both global shortcuts: one opens the notch, the other toggles
 * the right-side chat panel. False when macOS refuses either combination.
 */
export async function notchSetShortcuts(
  shortcut: string,
  chatShortcut: string,
): Promise<boolean> {
  await command("notch_set_shortcuts", { shortcut, chatShortcut });
  return lastNativeOk;
}

export interface NotchCliAgent {
  id: string;
  name: string;
  found: boolean;
  version: string;
  path: string;
}

/** Which agent CLIs this Mac can run. Empty outside the desktop build. */
export async function notchCliAgents(): Promise<NotchCliAgent[]> {
  if (!inTauri()) return [];
  return (await command<NotchCliAgent[]>("notch_cli_agents", {})) ?? [];
}

/** Bring Lantas forward on one settings tab. */
export async function notchOpenSettings(tab: string): Promise<void> {
  await command("notch_open_settings", { tab });
}

/** Bring Lantas forward on a top-level view. */
export async function notchOpenView(
  view: "chats" | "skills" | "integrations",
): Promise<void> {
  await command("notch_open_view", { view });
}

export async function notchSetExpanded(expanded: boolean): Promise<void> {
  await command("notch_set_expanded", { expanded });
}

/** Sets the notch size, 0.75 to 1.35, and moves the native hit area with it. */
export async function notchSetScale(scale: number): Promise<void> {
  if (!inTauri()) return;
  await command("notch_set_scale", { scale });
}

/** Tells the notch that a file drag is on, so it keeps the drop area open. */
export async function notchSetDrag(active: boolean): Promise<void> {
  if (!inTauri()) return;
  await command("notch_set_drag", { active });
}

/** True when the pointer is over the visible notch right now. */
export async function notchPointerState(): Promise<boolean> {
  if (!inTauri()) return false;
  return Boolean(await command<boolean>("notch_pointer_state", {}));
}

/** Opens the notch window, or the side chat panel beside it. */
export async function notchOpen(mode: "notch" | "chat"): Promise<boolean> {
  await command("notch_open", { mode });
  return lastNativeOk;
}

/** Brings Lantas forward and starts a new thread, for the + button in the notch. */
export async function notchNewThread(): Promise<boolean> {
  await command("notch_new_thread", {});
  return lastNativeOk;
}

/** Shows the right-side chat and focuses it. Off unless the desktop app is running. */
export async function notchChatShow(): Promise<boolean> {
  await command("notch_chat_show", {});
  return lastNativeOk;
}

/** Toggles the right-side chat, the way the global shortcut does. */
export async function notchChatToggle(): Promise<boolean> {
  await command("notch_chat_toggle", {});
  return lastNativeOk;
}

export async function notchChatHide(): Promise<void> {
  await command("notch_chat_hide", {});
}

/** Brings the main Lantas window forward. */
export async function notchFocusMain(): Promise<void> {
  await command("notch_focus_main", {});
}

export async function notchNowPlaying(): Promise<NotchMedia | null> {
  if (!inTauri()) return null;
  return command<NotchMedia | null>("notch_now_playing", {});
}

export async function notchMedia(action: "playpause" | "next" | "previous"): Promise<void> {
  await command("notch_media", { action });
}

export async function notchMediaSeek(position: number): Promise<boolean> {
  await command("notch_media_seek", { position });
  return lastNativeOk;
}

export async function notchAgenda(): Promise<NotchAgenda | null> {
  if (!inTauri()) return null;
  return command<NotchAgenda>("notch_agenda", {});
}

export async function notchOpenApp(
  name: "Calendar" | "Reminders" | "Music" | "Spotify" | "Finder" | "System Settings",
): Promise<boolean> {
  await command("notch_open_app", { name });
  return lastNativeOk;
}

export async function notchAirDrop(): Promise<boolean> {
  await command("notch_airdrop", {});
  return lastNativeOk;
}

/**
 * Calls a native command that only reports success or failure. It returns its
 * own result instead of the shared `lastNativeOk` flag, so another native call
 * running at the same time (media, stats, the notch bridge) cannot make a
 * successful Finder reveal look like a failure.
 */
async function commandOk(name: string, args: Record<string, unknown>): Promise<boolean> {
  if (!inTauri()) {
    lastNativeError = "This is the web preview, not the desktop build.";
    return false;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke<unknown>(name, args);
    lastNativeError = "";
    return true;
  } catch (error) {
    lastNativeError = error instanceof Error ? error.message : String(error);
    return false;
  }
}

/**
 * Opens a file, folder or app on this Mac through the app's own opener
 * (`open_target`), with the notch helper as a fallback. `reveal: true` shows
 * the item in Finder instead of opening it. The error text from the last try
 * is kept in `elLastError()` so a click that fails can say why.
 */
export async function openLocalPath(
  path: string,
  options: { reveal?: boolean; app?: string } = {},
): Promise<boolean> {
  const target = path.trim();
  if (!target && !options.app) {
    lastNativeError = "No file or folder was given.";
    return false;
  }
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<string>("open_target", {
        path: target,
        reveal: Boolean(options.reveal),
        app: options.app ?? null,
      });
      lastNativeError = "";
      return true;
    } catch (error) {
      lastNativeError = error instanceof Error ? error.message : String(error);
    }
  }
  const fallback = options.reveal
    ? await notchRevealPath(target)
    : await notchOpenPath(target);
  return fallback;
}

export async function notchOpenPath(path: string): Promise<boolean> {
  return commandOk("notch_open_path", { path });
}

export async function notchRevealPath(path: string): Promise<boolean> {
  return commandOk("notch_reveal_path", { path });
}

export async function notchQuickLook(path: string): Promise<boolean> {
  return commandOk("notch_quick_look", { path });
}

export async function notchVolume(): Promise<number | null> {
  if (!inTauri()) return null;
  return command<number>("notch_volume", {});
}

export async function notchSetVolume(volume: number): Promise<boolean> {
  await command("notch_set_volume", { volume: Math.max(0, Math.min(100, Math.round(volume))) });
  return lastNativeOk;
}

export async function notchWidgetsLoad(): Promise<NotchWidgetFile[]> {
  if (!inTauri()) return [];
  return (await command<NotchWidgetFile[]>("notch_widgets_load", {})) ?? [];
}

export async function notchWidgetsSave(name: string, content: string): Promise<string | null> {
  if (!inTauri()) return null;
  return command<string>("notch_widgets_save", { name, content });
}

export async function notchWidgetsDelete(name: string): Promise<boolean> {
  await command("notch_widgets_delete", { name });
  return lastNativeOk;
}

export async function notchWidgetsOpenFolder(): Promise<boolean> {
  await command("notch_widgets_open_folder", {});
  return lastNativeOk;
}

export async function notchStats(): Promise<NotchStats | null> {
  if (!inTauri()) return null;
  return command<NotchStats>("notch_stats", {});
}

export async function notchMetrics(): Promise<NotchMetrics | null> {
  if (!inTauri()) return null;
  return command<NotchMetrics>("notch_metrics", {});
}

export async function notchSystemInfo(): Promise<NotchSystemInfo | null> {
  if (!inTauri()) return null;
  return command<NotchSystemInfo>("notch_system_info", {});
}

/** Reads name, size and kind for real paths the user dropped or picked. */
export async function notchShelfInfo(paths: string[]): Promise<NotchShelfInfo[]> {
  if (!inTauri()) return [];
  return (await command<NotchShelfInfo[]>("notch_shelf_info", { paths })) ?? [];
}

/**
 * A small preview image (data URL) for one shelf item: the real Quick Look
 * thumbnail, or the Finder icon when Quick Look has nothing for that file.
 */
export async function notchShelfPreview(path: string): Promise<string | null> {
  if (!inTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const value = await invoke<string>("notch_shelf_preview", { path });
    return value || null;
  } catch {
    return null;
  }
}

/** Starts a real macOS file drag out of the notch window. */
export async function notchDragOut(paths: string[]): Promise<boolean> {
  if (!inTauri()) return false;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("notch_drag_out", { paths });
    return true;
  } catch (error) {
    lastNativeError = error instanceof Error ? error.message : String(error);
    return false;
  }
}

/** The native file picker, for when dragging is awkward on a 34px bar. */
export async function notchPickFiles(): Promise<string[]> {
  if (!inTauri()) return [];
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: true,
      directory: false,
      title: "Add files to the shelf",
    });
    if (Array.isArray(picked)) return picked;
    return picked ? [picked] : [];
  } catch {
    return [];
  }
}

/** A real macOS notification, used when a timer ends. */
export async function notifyUser(title: string, body: string): Promise<void> {
  await command("notify_user", { title, body });
}

export async function elNavigate(url: string): Promise<void> {
  await command("el_navigate", { url });
}

export async function elVisible(visible: boolean): Promise<void> {
  await command("el_visible", { visible });
}

export async function elClose(): Promise<void> {
  await command("el_close", {});
}

export async function elEval(script: string): Promise<void> {
  await command("el_eval", { script });
}

/**
 * Runs a small expression inside the child webview and gets its value back.
 * Tauri evaluates JavaScript with a callback, so the browser tool can finally
 * read the page it just acted on instead of assuming the action landed.
 */
export async function runInPage<T>(body: string): Promise<T | null> {
  if (!inTauri()) {
    // The web preview has no child webview to script, and guessing would make
    // every click look like a page problem. Say what is actually missing.
    throw new Error(
      "Live page control needs the desktop app. This browser tab can read a page but cannot click or type in it; connect the Chrome extension to drive your own Chrome instead.",
    );
  }
  const script = `(() => { try { const value = (() => { ${body} })(); return JSON.stringify(value); } catch (error) { return JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error) }); } })()`;
  const raw = await command<string>("el_run", { script });
  if (raw == null) return null;
  const unwrap = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  };
  let parsed = unwrap(raw);
  // Some platforms serialize the returned JSON string once more.
  if (typeof parsed === "string") parsed = unwrap(parsed);
  return (parsed ?? null) as T | null;
}

/** Opens the current workspace in the real VS Code, when it is installed. */
export type PrivacyPane =
  | "screen"
  | "accessibility"
  | "files"
  | "automation"
  | "microphone"
  | "speech"
  | "camera";

/**
 * Opens the matching macOS Privacy & Security pane. macOS does not let an app
 * grant itself these permissions, so this is the closest we can get to asking:
 * the user flips the switch, and the app re-checks.
 */
export async function openPrivacySettings(pane: PrivacyPane): Promise<boolean> {
  if (!inTauri()) {
    lastNativeError = "System Settings only opens from the desktop app.";
    return false;
  }
  await command("open_privacy_settings", { pane });
  return lastNativeOk;
}

/** macOS permission state, as the system reports it without a prompt. */
export type MacPermissionState = "authorized" | "denied" | "restricted" | "notDetermined";

export interface MacPermissionsStatus {
  supported: boolean;
  screenRecording: boolean;
  accessibility: boolean;
  microphone: MacPermissionState;
  speechRecognition: MacPermissionState;
}

export type MacPermissionKind = "screen" | "accessibility" | "microphone" | "speech";

/** The live status of the macOS permissions Lantas asks for. Never prompts. */
export async function permissionsStatus(): Promise<MacPermissionsStatus | null> {
  return command<MacPermissionsStatus>("permissions_status", {});
}

/** Asks macOS for one permission so Lantas appears in that switch list. */
export async function requestMacPermission(
  kind: MacPermissionKind,
): Promise<MacPermissionsStatus | null> {
  return command<MacPermissionsStatus>("permissions_request", { kind });
}

/** Clears the old entry for this app, then asks again. */
export async function resetMacPermission(
  kind: MacPermissionKind,
): Promise<MacPermissionsStatus | null> {
  return command<MacPermissionsStatus>("permissions_reset", { kind });
}

export interface MacPermissionTestResult {
  passed: boolean;
  message: string;
  status: MacPermissionsStatus;
}

/** Runs a real check for one macOS permission (a capture, the audio engine, event posting). */
export async function testMacPermission(
  kind: MacPermissionKind,
): Promise<MacPermissionTestResult | null> {
  return command<MacPermissionTestResult>("permissions_test", { kind });
}

/** Opens Lantas Live (the voice and screen helper app built from Benson). */
export async function openLiveWindow(): Promise<boolean> {
  await command("open_live_window", {});
  return lastNativeOk;
}

/**
 * Starts dictation for Lantas Live. The native side asks for microphone and
 * speech access, then sends JSON events on `lantas:live-speech`. False when
 * the app is not running on macOS.
 */
export async function liveSpeechStart(locale = "en-US"): Promise<boolean> {
  await command("live_speech_start", { locale });
  return lastNativeOk;
}

/** Ends the utterance and waits for the recognizer's final words. */
export async function liveSpeechStop(): Promise<void> {
  await command("live_speech_stop", {});
}

/** Drops the current utterance without waiting for a result. */
export async function liveSpeechCancel(): Promise<void> {
  await command("live_speech_cancel", {});
}

/** One installed macOS voice for spoken replies. */
export interface VoiceInfo {
  /** AVSpeechSynthesisVoice identifier, e.g. "com.apple.voice.enhanced.en-US.Ava". */
  id: string;
  name: string;
  language: string;
  quality: "default" | "enhanced" | "premium";
  gender?: string;
}

/** Every voice installed on this Mac, best voices for the user's language first. */
export async function listVoices(): Promise<VoiceInfo[]> {
  const value = await command<VoiceInfo[]>("voice_list", {});
  return Array.isArray(value) ? value : [];
}

/**
 * Speaks a reply with the system voice. `voice` is an id from `listVoices()`;
 * leaving it out uses the best default voice for the user's language. `rate`
 * and `pitch` are 1.0 multipliers.
 */
export async function liveSpeechSay(
  text: string,
  options?: { voice?: string; rate?: number; pitch?: number },
): Promise<boolean> {
  await command("live_speech_say", {
    text,
    voice: options?.voice ?? null,
    rate: options?.rate ?? null,
    pitch: options?.pitch ?? null,
  });
  return lastNativeOk;
}

/** Stops a spoken reply in progress. */
export async function liveSpeechStopSpeaking(): Promise<void> {
  await command("live_speech_stop_speaking", {});
}

/** Whether macOS currently lets Lantas capture the screen. Null outside the app. */
export async function screenPermission(): Promise<boolean | null> {
  return command<boolean>("screen_permission", {});
}

/**
 * Asks macOS for Screen Recording access. This is what adds Lantas to the
 * switch list in System Settings; an app that never asks is invisible there.
 */
export async function requestScreenPermission(): Promise<boolean | null> {
  return command<boolean>("screen_request_permission", {});
}

/**
 * Clears the old Screen Recording entry for Lantas and asks macOS again.
 * Needed after an app update, when macOS keeps the switch of the old copy.
 */
export async function resetScreenPermission(): Promise<boolean | null> {
  return command<boolean>("screen_reset_permission", {});
}

/** Shows Lantas.app in Finder so it can be dragged into the permission list. */
export async function revealApp(): Promise<boolean> {
  await command("reveal_app", {});
  return lastNativeOk;
}

export async function openInVsCode(path: string): Promise<boolean> {
  await command("open_in_vscode", { path });
  return lastNativeOk;
}

export async function elClick(target: string): Promise<boolean> {
  return (await command("el_click", { target })) !== null;
}

export async function elType(selector: string, text: string): Promise<boolean> {
  return (await command("el_type", { selector, text })) !== null;
}

export async function elHistory(direction: "back" | "forward"): Promise<void> {
  await command("el_history", { direction });
}

/** Opens the page in a standalone Lantas Browser window (fallback). */
export async function elWindow(url: string): Promise<boolean> {
  return (await command("el_window", { url })) !== null;
}

export async function elReload(): Promise<void> {
  await command("el_reload", {});
}

/**
 * A still frame of the Lantas Browser page as base64 JPEG.
 *
 * Null means the capture did not happen; `elLastError()` has the reason (the
 * page is off screen, or macOS withheld Screen Recording).
 */
export async function elScreenshot(): Promise<string | null> {
  return command<string>("el_screenshot", {});
}

/** Runs a short script in the active tab of the user's Chrome or Safari. */
export async function browserJs(code: string, app?: string): Promise<string> {
  if (!inTauri()) throw new Error("Browser page scripts need the Lantas desktop app.");
  const out = await command<string>("browser_js", { code, app: app ?? null });
  if (out === null) {
    throw new Error(elLastError() || "The browser did not answer the page script.");
  }
  return out;
}

/** Types into one app without moving the user's pointer or focus. */
export async function backgroundType(app: string, text: string): Promise<void> {
  await command("screen_bg_type", { app, text });
  if (elLastError()) throw new Error(elLastError());
}

/** Sends one key or chord to one app without moving the user's pointer. */
export async function backgroundKey(
  app: string,
  key: string,
  modifiers: string[] = [],
): Promise<void> {
  await command("screen_bg_key", { app, key, modifiers });
  if (elLastError()) throw new Error(elLastError());
}

/** Presses an accessible control at a point in a background app. */
export async function backgroundClick(app: string, x: number, y: number): Promise<void> {
  await command("screen_bg_click", { app, x, y });
  if (elLastError()) throw new Error(elLastError());
}

/** Launch an app without taking focus from the user's own window. */
export async function openAppBackground(app: string): Promise<void> {
  await command("open_target", {
    path: "",
    app,
    reveal: false,
    background: true,
  });
  if (elLastError()) throw new Error(elLastError());
}

/**
 * Opens a URL outside the app. Tauri webviews swallow `target="_blank"`, so the
 * desktop build hands the URL to the OS (Chrome when asked, for OAuth).
 */
export async function openExternal(
  url: string,
  target: "default" | "chrome" = "default",
): Promise<boolean> {
  if (inTauri()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke(target === "chrome" ? "open_in_chrome" : "open_external", { url });
      return true;
    } catch (error) {
      lastNativeError = error instanceof Error ? error.message : String(error);
      // No Chrome, or a URL handler the app refused: the default browser is
      // still a valid place for the OAuth page to finish.
      if (target === "chrome") return openExternal(url, "default");
      return false;
    }
  }
  try {
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (opened) return true;
  } catch {
    /* fall through to a link click */
  }
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noreferrer";
  link.click();
  return true;
}
